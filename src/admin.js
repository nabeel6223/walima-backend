import express from "express";
import { rateLimit } from "express-rate-limit";
import { randomBytes } from "node:crypto";
import { hashToken, validPasswordHash, verifyPassword } from "./admin-auth.js";
import { MEDIA_TYPES } from "./media.js";

const COOKIE = "walima_admin_session";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sessionToken = (req) =>
  (req.headers.cookie || "")
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1) || "";
function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}
function dateValue(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw badRequest("Use valid calendar dates.");
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw badRequest("Use valid calendar dates.");
  return new Date(`${value}T00:00:00+05:30`);
}
export function adminFilters(query) {
  const filters = {};
  if (query.uploader) {
    if (typeof query.uploader !== "string" || !uuid.test(query.uploader))
      throw badRequest("Select a valid uploader.");
    filters.guestId = query.uploader;
  }
  if (query.from) filters.from = dateValue(query.from);
  if (query.to)
    filters.until = new Date(dateValue(query.to).getTime() + 86400000);
  if (filters.from && filters.until && filters.from >= filters.until)
    throw badRequest("The start date must be on or before the end date.");
  const page = query.page ?? "1",
    limit = query.limit ?? "24";
  if (
    typeof page !== "string" ||
    !/^\d+$/.test(page) ||
    Number(page) < 1 ||
    Number(page) > 100000 ||
    typeof limit !== "string" ||
    !/^\d+$/.test(limit) ||
    Number(limit) < 1 ||
    Number(limit) > 60
  )
    throw badRequest("Invalid page or page size.");
  return {
    ...filters,
    limit: Number(limit),
    offset: (Number(page) - 1) * Number(limit),
  };
}
export function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!match || (!match[1] && !match[2])) return null;
  let start, end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix < 1) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  return Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start < size &&
    end >= start
    ? { start, end }
    : null;
}

export function createAdminRouter({
  store,
  bucket,
  username = "",
  passwordHash = "",
  cookieSecure = false,
  sessionDurationMs = 8 * 60 * 60 * 1000,
} = {}) {
  const router = express.Router();
  const configured = Boolean(
    username && username.length <= 100 && validPasswordHash(passwordHash),
  );
  const version = hashToken(`${username}\n${passwordHash}`);
  const cookieOptions = {
    httpOnly: true,
    secure: cookieSecure,
    sameSite: "lax",
    path: "/api/admin",
  };
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many login attempts. Try again in 15 minutes." },
  });
  router.post(
    "/login",
    loginLimiter,
    express.json({ limit: "2kb" }),
    async (req, res, next) => {
      try {
        if (!configured || !store)
          return res
            .status(503)
            .json({ error: "Admin login has not been configured yet." });
        const valid = await verifyPassword(req.body?.password, passwordHash);
        if (!valid || req.body?.username !== username)
          return res
            .status(401)
            .json({ error: "Incorrect username or password." });
        const token = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + sessionDurationMs);
        const existing = sessionToken(req);
        if (/^[A-Za-z0-9_-]{43}$/.test(existing))
          await store.deleteAdminSession(hashToken(existing));
        await store.createAdminSession({
          tokenHash: hashToken(token),
          username,
          credentialVersion: version,
          expiresAt,
        });
        res
          .cookie(COOKIE, token, {
            ...cookieOptions,
            maxAge: sessionDurationMs,
          })
          .json({ username, expiresAt });
      } catch (error) {
        next(error);
      }
    },
  );
  router.use(async (req, res, next) => {
    try {
      const token = sessionToken(req);
      if (!configured || !store || !/^[A-Za-z0-9_-]{43}$/.test(token))
        return res.status(401).json({ error: "Please log in to continue." });
      const session = await store.findAdminSession(
        hashToken(token),
        username,
        version,
      );
      if (!session) {
        res.clearCookie(COOKIE, cookieOptions);
        return res
          .status(401)
          .json({ error: "Your session has expired. Please log in again." });
      }
      req.adminSession = { tokenHash: hashToken(token), ...session };
      next();
    } catch (error) {
      next(error);
    }
  });
  router.get("/session", (req, res) =>
    res.json({
      username: req.adminSession.username,
      expiresAt: req.adminSession.expires_at,
    }),
  );
  router.post("/logout", async (req, res, next) => {
    try {
      await store.deleteAdminSession(req.adminSession.tokenHash);
      res.clearCookie(COOKIE, cookieOptions).json({ ok: true });
    } catch (error) {
      next(error);
    }
  });
  router.get("/uploaders", async (req, res, next) => {
    try {
      res.json({ items: await store.adminUploaders() });
    } catch (error) {
      next(error);
    }
  });
  router.get("/summary", async (req, res, next) => {
    try {
      res.json(await store.adminSummary(adminFilters(req.query)));
    } catch (error) {
      next(error);
    }
  });
  router.get("/leaderboard", async (req, res, next) => {
    try {
      res.json(await store.adminLeaderboard(adminFilters(req.query)));
    } catch (error) {
      next(error);
    }
  });
  router.get("/media", async (req, res, next) => {
    try {
      res.json(await store.adminMedia(adminFilters(req.query)));
    } catch (error) {
      next(error);
    }
  });
  router.get("/media/:id/content", async (req, res, next) => {
    try {
      if (!uuid.test(req.params.id))
        return res.status(400).json({ error: "Invalid media ID." });
      if (!bucket)
        return res.status(503).json({ error: "Media storage is unavailable." });
      const media = await store.adminMediaFile(req.params.id);
      if (!media)
        return res.status(404).json({ error: "This file was not found." });
      const size = Number(media.size_bytes);
      if (!Number.isSafeInteger(size) || size < 1)
        return res
          .status(409)
          .json({ error: "This file is not ready to download." });
      const download = req.query.download === "1";
      const range =
        req.get("range") && !download
          ? parseRange(req.get("range"), size)
          : undefined;
      res.set("Accept-Ranges", "bytes");
      if (range === null) {
        res.set("Content-Range", `bytes */${size}`);
        return res.sendStatus(416);
      }
      if (range) {
        res
          .status(206)
          .set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
      }
      res.set(
        "Content-Type",
        MEDIA_TYPES.includes(media.content_type)
          ? media.content_type
          : "application/octet-stream",
      );
      const filename = encodeURIComponent(media.original_name).replace(
        /['()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16)}`,
      );
      res.set(
        "Content-Disposition",
        `${download ? "attachment" : "inline"}; filename*=UTF-8''${filename}`,
      );
      res.set(
        "Content-Length",
        String(range ? range.end - range.start + 1 : size),
      );
      if (req.method === "HEAD") return res.end();
      const source = bucket
        .file(media.object_name)
        .createReadStream(range || {});
      source.on("error", (error) => {
        console.error("Admin media read failed:", error.code || error.name);
        if (res.headersSent) res.destroy();
        else {
          res.removeHeader("Content-Length");
          res.removeHeader("Content-Range");
          res.removeHeader("Content-Type");
          res.removeHeader("Content-Disposition");
          res
            .status(error.code === 404 ? 404 : 502)
            .json({ error: "Could not load this file from storage." });
        }
      });
      res.on("close", () => source.destroy());
      source.pipe(res);
    } catch (error) {
      next(error);
    }
  });
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status =
      error.status === 400
        ? 400
        : error.type === "entity.too.large"
          ? 413
          : error.type === "entity.parse.failed"
            ? 400
            : 503;
    res
      .status(status)
      .json({
        error:
          status === 400
            ? error.type
              ? "Submit a valid login form."
              : error.message
            : status === 413
              ? "The login form is too large."
              : "The admin service is temporarily unavailable. Please try again.",
      });
  });
  return router;
}
