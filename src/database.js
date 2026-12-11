import pg from "pg";
import { randomUUID } from "node:crypto";
import { createAdminStore } from "./admin-store.js";
import { databaseConnectionOptions } from "./database-tls.js";

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) return null;
  const pool = new pg.Pool({
    ...databaseConnectionOptions(connectionString, process.env.DATABASE_CA_CERT),
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
  });
  pool.on("error", (error) =>
    console.error("PostgreSQL pool error:", error.code || error.name),
  );
  return pool;
}

export function createStore(pool) {
  if (!pool) return null;
  return {
    ...createAdminStore(pool),
    async publicLeaderboard({ limit, offset }) {
      const total = (
        await pool.query(
          "SELECT COUNT(DISTINCT guest_id) AS total FROM walima_media_uploads WHERE status='uploaded'",
        )
      ).rows[0].total;
      const { rows } = await pool.query(
        "SELECT g.name, COUNT(*) AS files FROM walima_media_uploads m JOIN walima_guest_submissions g ON g.id=m.guest_id WHERE m.status='uploaded' GROUP BY g.id,g.name ORDER BY files DESC,g.name ASC,g.id ASC LIMIT $1 OFFSET $2",
        [limit, offset],
      );
      return { items: rows, total: Number(total) };
    },
    async isReady() {
      await pool.query("SELECT id FROM walima_guest_submissions LIMIT 0");
      await pool.query("SELECT id FROM walima_media_uploads LIMIT 0");
      return true;
    },
    async createGuest({ name, relation, tokenHash }) {
      const { rows } = await pool.query(
        "INSERT INTO walima_guest_submissions (id, name, relation, token_hash) VALUES ($1, $2, $3, $4) RETURNING id, name, relation, created_at",
        [randomUUID(), name, relation, tokenHash],
      );
      return rows[0];
    },
    async findGuest(id, tokenHash) {
      const { rows } = await pool.query(
        "SELECT id, name, relation FROM walima_guest_submissions WHERE id = $1 AND token_hash = $2",
        [id, tokenHash],
      );
      return rows[0] || null;
    },
    async createUpload({ guestId, objectName, originalName, contentType }) {
      const id = randomUUID();
      await pool.query(
        "INSERT INTO walima_media_uploads (id, guest_id, object_name, original_name, content_type) VALUES ($1, $2, $3, $4, $5)",
        [id, guestId, objectName, originalName, contentType],
      );
      return id;
    },
    async completeUpload(id, size) {
      const result = await pool.query(
        "UPDATE walima_media_uploads SET status = 'uploaded', size_bytes = $2, updated_at = now() WHERE id = $1 AND status = 'uploading' RETURNING id",
        [id, size],
      );
      if (result.rows.length !== 1)
        throw new Error("Upload record could not be completed");
    },
    async failUpload(id, cancelled = false) {
      await pool.query(
        "UPDATE walima_media_uploads SET status = $2, updated_at = now() WHERE id = $1 AND status = 'uploading'",
        [id, cancelled ? "cancelled" : "failed"],
      );
    },
  };
}
