import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from './create-app.js';
import { testDatabase } from '../test/database.js';

async function fixture(t, overrides = {}) {
  const { pool, store } = await testDatabase(t);
  const app = createApp({ store, ...overrides });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const get = query => fetch(`${base}/leaderboard${query || ''}`);
  async function seed() {
    const alice = await store.createGuest({ name: 'Alice', relation: 'PRIVATE relation', tokenHash: 'a'.repeat(64) });
    const bob = await store.createGuest({ name: 'Bob', relation: 'PRIVATE relation', tokenHash: 'b'.repeat(64) });
    for (const [guest, name, status] of [[alice, 'one', 'uploaded'], [alice, 'two', 'uploaded'], [bob, 'three', 'uploaded'], [bob, 'failed', 'failed'], [bob, 'pending', 'uploading']]) {
      const id = await store.createUpload({ guestId: guest.id, objectName: `PRIVATE/${name}`, originalName: `${name}.jpg`, contentType: 'image/jpeg' });
      if (status === 'uploaded') await store.completeUpload(id, 100);
      else if (status === 'failed') await store.failUpload(id);
    }
  }
  return { pool, store, base, get, seed };
}
test('public leaderboard needs no login and returns only names and completed counts', async t => {
  const f = await fixture(t); await f.seed();
  const response = await f.get(); assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items, [{ name: 'Alice', files: 2 }, { name: 'Bob', files: 1 }]);
  assert.deepEqual(Object.keys(body).sort(), ['items', 'page', 'pageSize', 'total']);
  assert.equal(JSON.stringify(body).includes('PRIVATE'), false);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
  for (const route of ['/admin/leaderboard', '/admin/media', '/admin/uploaders']) assert.equal((await fetch(`${f.base}${route}`)).status, 401);
});
test('public pagination is bounded, deterministic, and never reveals additional fields', async t => {
  const f = await fixture(t); await f.seed();
  const first = await (await f.get('?page=1&limit=1')).json();
  const second = await (await f.get('?page=2&limit=1')).json();
  assert.equal(first.total, 2); assert.equal(second.total, 2);
  assert.equal(first.items[0].name, 'Alice'); assert.equal(second.items[0].name, 'Bob');
  assert.deepEqual((await (await f.get('?page=3&limit=1')).json()).items, []);
  for (const query of ['?page=0', '?page=1001', '?limit=51', '?page=-1', '?page=1.5', '?page=1&page=2', '?limit=1&limit=2', '?uploader=anything', '?page=%27%20OR%201%3D1', '?page=1&include=token_hash']) assert.equal((await f.get(query)).status, 400, query);
});
test('public endpoint is read-only and errors never expose database details', async t => {
  const f = await fixture(t);
  assert.deepEqual((await (await f.get()).json()).items, []);
  assert.equal((await fetch(`${f.base}/leaderboard`, { method: 'POST' })).status, 404);
  f.store.publicLeaderboard = async () => { throw new Error('PRIVATE_DATABASE_CREDENTIALS'); };
  const response = await f.get(); assert.equal(response.status, 503);
  assert.equal((await response.text()).includes('PRIVATE_DATABASE_CREDENTIALS'), false);
});
test('public requests are throttled and unknown browser origins stay blocked', async t => {
  const f = await fixture(t, { leaderboardRateLimitMax: 2 });
  assert.equal((await f.get()).status, 200); assert.equal((await f.get()).status, 200);
  const limited = await f.get(); assert.equal(limited.status, 429); assert.ok(limited.headers.get('retry-after'));
  assert.ok((await limited.json()).error);
  assert.equal((await fetch(`${f.base}/leaderboard`, { headers: { origin: 'https://untrusted.test' } })).status, 403);
});
