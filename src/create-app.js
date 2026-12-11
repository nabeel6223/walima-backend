import express from "express";
import helmet from 'helmet';
import { rateLimit } from "express-rate-limit";
import {
  randomUUID,
  randomBytes,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { pipeline } from "node:stream/promises";
import { MEDIA_TYPES, MediaGuard, UploadError } from "./media.js";
import { validateGuest } from "./guests.js";
import { createAdminRouter } from "./admin.js";
import { createPublicLeaderboardRouter } from './public-leaderboard.js';

const extensions = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};
const digest = (value) => createHash("sha256").update(value).digest();
export const tokenHash = (value) => digest(value).toString("hex");
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createApp({
  bucket,
  store,
  uploadCode = "",
  maxBytes = 250 * 1024 * 1024,
  prefix = "walima",
  allowedOrigins = [],
  trustProxy = false,
  rateLimitMax = 60,
  admin = {},
  leaderboardRateLimitMax = 120,
} = {}) {
  const app = express();
  app.disable("x-powered-by");
  if (trustProxy) app.set("trust proxy", trustProxy);
  app.use('/api', helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: { policy: 'same-site' },
    xFrameOptions: { action: 'deny' },
    strictTransportSecurity: process.env.NODE_ENV === 'production' ? { maxAge: 31536000 } : false,
  }));
  app.use("/api", (req, res, next) => {
    const origin = req.get("origin");
    res.vary("Origin");
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    if (origin && !allowedOrigins.includes(origin))
      return res
        .status(403)
        .json({ error: "This website is not allowed to upload." });
    if (origin) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Access-Control-Allow-Credentials", "true");
      res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.set(
        "Access-Control-Allow-Headers",
        "Content-Type, X-File-Name, X-Upload-Code, X-Guest-Id, X-Guest-Token",
      );
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  const databaseReady = async () => {
    if (!store) return false;
    try {
      return Boolean(await store.isReady());
    } catch {
      return false;
    }
  };
  app.get("/api/health", async (req, res) => {
    const databaseReadyValue = await databaseReady();
    res.status(databaseReadyValue ? 200 : 503).json({
      ok: databaseReadyValue,
      databaseReady: databaseReadyValue,
      storageConfigured: Boolean(bucket),
    });
  });
  app.get("/api/uploads/config", async (req, res) => {
    const formAvailable = await databaseReady();
    res.json({
      available: Boolean(bucket) && formAvailable,
      formAvailable,
      maxFileSizeBytes: maxBytes,
      maxFiles: 10,
      allowedTypes: MEDIA_TYPES,
      codeRequired: Boolean(uploadCode),
    });
  });
  const limiterOptions = {
    windowMs: 15 * 60 * 1000,
    limit: rateLimitMax,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  };
  const formLimiter = rateLimit({
    ...limiterOptions,
    message: {
      error: "Too many form submissions. Please try again in a few minutes.",
    },
  });
  const uploadLimiter = rateLimit({
    ...limiterOptions,
    message: { error: "Too many uploads. Please try again in a few minutes." },
  });
  const checkCode = (req) => {
    if (
      uploadCode &&
      !timingSafeEqual(
        digest(req.get("x-upload-code") || ""),
        digest(uploadCode),
      )
    )
      throw new UploadError(401, "Please enter the correct guest upload code.");
  };
  app.post(
    "/api/guests",
    formLimiter,
    express.json({ limit: "4kb" }),
    async (req, res) => {
      try {
        checkCode(req);
        const details = validateGuest(req.body);
        if (!store)
          throw new UploadError(
            503,
            "We cannot save your details right now. Please try again later.",
          );
        const uploadToken = randomBytes(32).toString("base64url");
        const guest = await store.createGuest({
          ...details,
          tokenHash: tokenHash(uploadToken),
        });
        res.status(201).json({
          id: guest.id,
          name: guest.name,
          relation: guest.relation,
          uploadToken,
        });
      } catch (error) {
        res.status(error instanceof UploadError ? error.status : 503).json({
          error:
            error instanceof UploadError
              ? error.message
              : "We could not save your details. Please try again.",
        });
      }
    },
  );
  app.post("/api/uploads", uploadLimiter, async (req, res) => {
    let guard,
      uploadId,
      storageComplete = false;
    const onAbort = () =>
      guard?.destroy(new UploadError(499, "Upload cancelled."));
    const onDisconnect = () => {
      if (!res.writableEnded) onAbort();
    };
    try {
      checkCode(req);
      if (!bucket || !store)
        throw new UploadError(
          503,
          "Uploads are not ready yet. Please try again later.",
        );
      const guestId = req.get("x-guest-id") || "";
      const uploadToken = req.get("x-guest-token") || "";
      if (
        !uuidPattern.test(guestId) ||
        !/^[A-Za-z0-9_-]{43}$/.test(uploadToken)
      )
        throw new UploadError(
          401,
          "Please complete the introduction form before uploading.",
        );
      let guest;
      try {
        guest = await store.findGuest(guestId, tokenHash(uploadToken));
      } catch {
        throw new UploadError(
          503,
          "We cannot confirm your saved details. Please try again.",
        );
      }
      if (!guest)
        throw new UploadError(
          401,
          "Your introduction could not be verified. Please enter your details again.",
        );
      const contentType = (req.get("content-type") || "")
        .split(";")[0]
        .toLowerCase();
      if (!MEDIA_TYPES.includes(contentType))
        throw new UploadError(415, "Please choose a supported photo or video.");
      const length = req.get("content-length");
      if (
        length !== undefined &&
        (!/^\d+$/.test(length) ||
          Number(length) < 1 ||
          Number(length) > maxBytes)
      )
        throw new UploadError(
          413,
          "This file is empty or exceeds the upload size limit.",
        );
      let originalName;
      try {
        originalName = decodeURIComponent(req.get("x-file-name") || "");
      } catch {
        throw new UploadError(400, "Invalid file name.");
      }
      if (
        !originalName ||
        originalName.length > 255 ||
        /[\x00-\x1f\x7f]/.test(originalName)
      )
        throw new UploadError(400, "Please choose a file with a valid name.");
      originalName = originalName.split(/[\\/]/).at(-1);
      if (!originalName) throw new UploadError(400, "Invalid file name.");
      const objectName = `${prefix}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${extensions[contentType]}`;
      try {
        uploadId = await store.createUpload({
          guestId,
          objectName,
          originalName,
          contentType,
        });
      } catch {
        throw new UploadError(
          503,
          "We could not prepare this upload. Please try again.",
        );
      }
      if (req.aborted || res.destroyed)
        throw new UploadError(499, "Upload cancelled.");
      const destination = bucket.file(objectName).createWriteStream({
        resumable: true,
        validation: "crc32c",
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: {
          contentType,
          cacheControl: "private, no-store",
          metadata: {
            originalName: encodeURIComponent(originalName),
            guestId,
            guestName: encodeURIComponent(guest.name),
            guestRelation: encodeURIComponent(guest.relation),
          },
        },
      });
      guard = new MediaGuard({ maxBytes, contentType });
      req.on("aborted", onAbort);
      req.on("error", onAbort);
      res.on("close", onDisconnect);
      const completion = pipeline(guard, destination);
      req.pipe(guard);
      await completion;
      storageComplete = true;
      try {
        await store.completeUpload(uploadId, guard.bytes);
      } catch {
        // GCS and PostgreSQL cannot share a transaction. Keep the object and its pending row for reconciliation.
        console.error("Upload requires database reconciliation:", uploadId);
        throw new UploadError(
          503,
          "Your file reached storage, but confirmation is delayed. Please contact the couple before uploading it again.",
        );
      }
      res.status(201).json({
        id: objectName,
        uploadId,
        guestId,
        name: originalName,
        size: guard.bytes,
        contentType,
      });
    } catch (error) {
      if (guard) req.unpipe(guard);
      req.resume();
      if (uploadId && !storageComplete) {
        try {
          await store.failUpload(uploadId, req.aborted || error.status === 499);
        } catch {
          console.error("Upload status requires reconciliation:", uploadId);
        }
      }
      if (req.aborted || res.destroyed) return;
      const status = error instanceof UploadError ? error.status : 502;
      if (status === 502)
        console.error(
          "Cloud storage upload failed:",
          error.code || error.name,
        );
      res.status(status).json({
        error:
          error instanceof UploadError
            ? error.message
            : "We could not save this file. Please try again.",
      });
    } finally {
      req.off("aborted", onAbort);
      req.off("error", onAbort);
      res.off("close", onDisconnect);
    }
  });
  app.use('/api/leaderboard', createPublicLeaderboardRouter({ store, rateLimitMax: leaderboardRateLimitMax }));
  app.use('/api/admin', createAdminRouter({ store, bucket, ...admin }));
  app.use("/api", (req, res) =>
    res.status(404).json({ error: "API route not found." }),
  );
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.type === "entity.too.large" ? 413 : 400;
    res.status(status).json({
      error:
        status === 413
          ? "The form submission is too large."
          : "Please submit a valid JSON form.",
    });
  });
  return app;
}
