import "dotenv/config";
import { createStorageClient } from "./storage.js";
import { createApp } from "./create-app.js";
import { createPool, createStore } from "./database.js";
import { resolveTrustProxy } from './proxy-config.js';

export const port = Number(process.env.PORT || 9090);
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
export const bucketName = process.env.GCS_BUCKET;
const storage = bucketName
  ? await createStorageClient({
      projectId: process.env.GOOGLE_CLOUD_PROJECT || undefined,
      credentialsJson: process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON,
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
export const pool = createPool();
export const app = createApp({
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
  trustProxy: resolveTrustProxy(),
});

export const host = process.env.HOST || '127.0.0.1';
