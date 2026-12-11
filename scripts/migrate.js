import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import { createPool } from '../src/database.js';

const pool = createPool();
if (!pool) throw new Error('Set DATABASE_URL before running migrations.');
let client;
try {
  client = await pool.connect();
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(719092028)');
  await client.query('CREATE TABLE IF NOT EXISTS walima_schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const directory = new URL('../migrations/', import.meta.url);
  for (const name of (await readdir(directory)).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
    const applied = await client.query('SELECT name FROM walima_schema_migrations WHERE name = $1', [name]);
    if (applied.rows.length) continue;
    await client.query(await readFile(new URL(name, directory), 'utf8'));
    await client.query('INSERT INTO walima_schema_migrations (name) VALUES ($1)', [name]);
    console.log(`Applied ${name}`);
  }
  await client.query('COMMIT');
} catch (error) {
  if (client) await client.query('ROLLBACK').catch(() => {});
  console.error('Database migration failed:', error.code || error.name);
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}
