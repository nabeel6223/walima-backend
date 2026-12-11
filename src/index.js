import "dotenv/config";
import { createStorageClient } from "./storage.js";
import { createApp } from "./app.js";
import { createPool, createStore } from "./database.js";

const port = Number(process.env.PORT || 9090);
const maxMb = Number(process.env.UPLOAD_MAX_FILE_MB || 250);
if (
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  !Number.isFinite(maxMb) ||
  maxMb < 1 ||
  maxMb > 1024
)
  throw new Error("Invalid PORT or UPLOAD_MAX_FILE_MB setting.");
const prefix = process.env.GCS_UPLOAD_PREFIX || "walima";
if (!/^[a-zA-Z0-9/_-]+$/.test(prefix) || prefix.includes(".."))
  throw new Error("Invalid GCS_UPLOAD_PREFIX.");
const bucketName = process.env.GCS_BUCKET;
const storage = bucketName
  ? await createStorageClient({
      projectId: process.env.GOOGLE_CLOUD_PROJECT || undefined,
      credentialsPath: process.env.GOOGLE_APPLICATION_CREDENTIALS,
    })
  : null;
const origins = (
  process.env.APP_ORIGINS ||
  "http://localhost:5173,http://127.0.0.1:5173,http://localhost:9090,http://127.0.0.1:9090"
)
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const pool = createPool();
const app = createApp({
  admin: {
    username: process.env.ADMIN_USERNAME || '',
    passwordHash: process.env.ADMIN_PASSWORD_HASH || '',
    cookieSecure: process.env.NODE_ENV === 'production' || process.env.ADMIN_COOKIE_SECURE === 'true',
  },
  store: createStore(pool),
  bucket: storage?.bucket(bucketName),
  uploadCode: process.env.UPLOAD_CODE || "",
  maxBytes: Math.floor(maxMb * 1024 * 1024),
  prefix,
  allowedOrigins: origins,
  trustProxy: process.env.TRUST_PROXY_HOPS
    ? Number(process.env.TRUST_PROXY_HOPS)
    : false,
});
const server = app.listen(port, process.env.HOST || "127.0.0.1", () => {
  console.log(
    `Walima API listening on http://${process.env.HOST || "127.0.0.1"}:${port}`,
  );
  if (!bucketName)
    console.log(
      "Set GCS_BUCKET and Google Application Default Credentials to enable uploads.",
    );
  if (!pool)
    console.log(
      "Set DATABASE_URL and run npm run db:migrate to save guest forms.",
    );
});
server.requestTimeout = 30 * 60 * 1000;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    server.close(() => {
      pool?.end().catch(() => {
        process.exitCode = 1;
      });
    });
    server.closeAllConnections();
  });
