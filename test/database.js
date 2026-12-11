import { newDb, DataType } from 'pg-mem';
import { readFile } from 'node:fs/promises';
import { createStore } from '../src/database.js';

export async function testDatabase(t) {
  const db = newDb();
  // pg-mem omits these PostgreSQL built-ins; preserve the production constraint.
  db.public.registerFunction({ name: 'trim', args: [DataType.text], returns: DataType.text, implementation: value => value.replace(/^ +| +$/g, '') });
  db.public.registerFunction({ name: 'length', args: [DataType.text], returns: DataType.integer, implementation: value => [...value].length });
  db.public.none(await readFile(new URL('../migrations/001_guest_uploads.sql', import.meta.url), 'utf8'));
  db.public.none(await readFile(new URL('../migrations/002_admin_sessions.sql', import.meta.url), 'utf8'));
  const { Pool } = db.adapters.createPg();
  const pool = new Pool();
  t.after(() => pool.end());
  return { pool, store: createStore(pool) };
}
