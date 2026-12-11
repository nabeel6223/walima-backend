import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { testDatabase } from '../test/database.js';
import { createApp } from './create-app.js';
import { hashPassword, hashToken, verifyPassword } from './admin-auth.js';
import { adminFilters, parseRange } from './admin.js';

const password = 'test-admin-password-2026';
const passwordHash = await hashPassword(password);
const photo = Buffer.from('private-photo-contents');
async function fixture(t, adminOverrides = {}) {
  const { pool, store } = await testDatabase(t);
  const files = new Map();
  const bucket = { file(name) { return { createReadStream({ start = 0, end } = {}) {
    if (!files.has(name)) { const stream = new Readable({ read() { this.destroy(Object.assign(new Error('Missing object'), { code: 404 })); } }); return stream; }
    return Readable.from([files.get(name).subarray(start, end === undefined ? undefined : end + 1)]);
  } }; } };
  const admin = { username: 'admin', passwordHash, ...adminOverrides };
  const app = createApp({ bucket, store, admin, allowedOrigins: ['http://127.0.0.1:5173'] });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}/api/admin`;
  const login = (body = { username: 'admin', password }) => fetch(`${url}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const loginResponse = await login();
  const cookie = loginResponse.headers.get('set-cookie')?.split(';')[0];
  const get = path => fetch(`${url}${path}`, { headers: { cookie: cookie || '' } });
  async function seed() {
    const alice = await store.createGuest({ name: 'Alice', relation: 'Cousin', tokenHash: hashToken('alice') });
    const bob = await store.createGuest({ name: 'Bob', relation: 'Friend', tokenHash: hashToken('bob') });
    const idle = await store.createGuest({ name: 'No uploads', relation: '', tokenHash: hashToken('idle') });
    async function add(guest, name, type, date) {
      const id = await store.createUpload({ guestId: guest.id, objectName: `walima/${name}`, originalName: name, contentType: type });
      await store.completeUpload(id, photo.length);
      await pool.query('UPDATE walima_media_uploads SET created_at=$2 WHERE id=$1', [id, new Date(date)]);
      files.set(`walima/${name}`, photo); return id;
    }
    const first = await add(alice, 'first photo.png', 'image/png', '2026-12-10T20:00:00Z');
    const second = await add(alice, 'film.mp4', 'video/mp4', '2026-12-11T20:00:00Z');
    const third = await add(bob, 'other.png', 'image/png', '2026-12-12T08:00:00Z');
    const failed = await store.createUpload({ guestId: idle.id, objectName: 'walima/failed.png', originalName: 'failed.png', contentType: 'image/png' });
    await store.failUpload(failed);
    return { alice, bob, idle, first, second, third, failed };
  }
  return { pool, store, files, url, cookie, login, loginResponse, get, seed };
}
test('password hashing verifies correct passwords and rejects incorrect or malformed credentials', async () => {
  assert.notEqual(passwordHash, password);
  assert.equal(await verifyPassword(password, passwordHash), true);
  assert.equal(await verifyPassword('wrong', passwordHash), false);
  assert.equal(await verifyPassword(password, 'invalid'), false);
  await assert.rejects(hashPassword('short'));
});
test('login persists hashed sessions, issues HTTP-only cookies, and protects every admin route', async t => {
  const f = await fixture(t);
  assert.equal(f.loginResponse.status, 200);
  assert.match(f.loginResponse.headers.get('set-cookie'), /HttpOnly/);
  assert.match(f.loginResponse.headers.get('set-cookie'), /SameSite=Lax/);
  const sessions = (await f.pool.query('SELECT * FROM walima_admin_sessions')).rows;
  assert.equal(sessions.length, 1); assert.equal(sessions[0].token_hash, hashToken(f.cookie.split('=')[1]));
  assert.equal((await f.get('/session')).status, 200);
  for (const path of ['/summary', '/leaderboard', '/uploaders', '/media', '/media/123/content']) assert.equal((await fetch(`${f.url}${path}`)).status, 401);
  assert.equal((await f.login({ username: 'admin', password: 'incorrect' })).status, 401);
  assert.equal((await f.login({ username: 'someone-else', password })).status, 401);
});
test('logout invalidates persisted sessions and expired sessions are rejected', async t => {
  const f = await fixture(t);
  assert.equal((await fetch(`${f.url}/logout`, { method: 'POST', headers: { cookie: f.cookie } })).status, 200);
  assert.equal((await f.get('/session')).status, 401);
  const next = await f.login(); const cookie = next.headers.get('set-cookie').split(';')[0];
  await f.pool.query('UPDATE walima_admin_sessions SET expires_at=$1', [new Date(Date.now() - 10000)]);
  assert.equal((await fetch(`${f.url}/session`, { headers: { cookie } })).status, 401);
});
test('admin login is disabled without configured password hash and cookies support secure mode', async t => {
  const disabled = await fixture(t, { passwordHash: '' }); assert.equal(disabled.loginResponse.status, 503);
  const secure = await fixture(t, { cookieSecure: true }); assert.match(secure.loginResponse.headers.get('set-cookie'), /; Secure/);
});
test('leaderboard, summary, uploader dropdown, and gallery count completed uploads only', async t => {
  const f = await fixture(t); const seeded = await f.seed();
  const summary = await (await f.get('/summary')).json();
  assert.deepEqual(summary, { files: 3, uploaders: 2, bytes: photo.length * 3, photos: 2, videos: 1 });
  const board = await (await f.get('/leaderboard?limit=1&page=1')).json();
  assert.equal(board.total, 2); assert.equal(board.items[0].name, 'Alice'); assert.equal(board.items[0].files, 2);
  assert.equal((await (await f.get('/leaderboard?limit=1&page=2')).json()).items[0].name, 'Bob');
  const uploaders = await (await f.get('/uploaders')).json(); assert.equal(uploaders.items.length, 2);
  const media = await (await f.get('/media?limit=2&page=1')).json(); assert.equal(media.total, 3); assert.equal(media.items.length, 2);
  const nextPage = await (await f.get('/media?limit=2&page=2')).json();
  assert.equal(nextPage.total, 3); assert.equal(nextPage.items.length, 1);
  assert.equal(media.items.some(first => first.id === nextPage.items[0].id), false);
  const beyondLast = await (await f.get('/media?limit=2&page=3')).json();
  assert.equal(beyondLast.total, 3); assert.deepEqual(beyondLast.items, []);
  const filteredPage = await (await f.get(`/media?uploader=${seeded.alice.id}&limit=1&page=2`)).json();
  assert.equal(filteredPage.total, 2); assert.equal(filteredPage.items.length, 1);
  assert.equal(filteredPage.items[0].guest_id, seeded.alice.id);
  assert.equal(media.items.some(row => row.id === seeded.failed), false);
  assert.equal(JSON.stringify(media).includes('token_hash'), false); assert.equal(JSON.stringify(media).includes('object_name'), false);
});
test('uploader and inclusive IST date filters apply to both gallery and leaderboard', async t => {
  const f = await fixture(t); const { alice } = await f.seed();
  const onlyAlice = await (await f.get(`/media?uploader=${alice.id}`)).json(); assert.equal(onlyAlice.total, 2);
  const december11 = await (await f.get('/media?from=2026-12-11&to=2026-12-11')).json(); assert.equal(december11.total, 1); assert.equal(december11.items[0].original_name, 'first photo.png');
  const december12 = await (await f.get(`/leaderboard?uploader=${alice.id}&from=2026-12-12&to=2026-12-12`)).json(); assert.equal(december12.items[0].files, 1);
  const empty = await (await f.get('/media?from=2027-01-01')).json(); assert.equal(empty.total, 0);
  for (const query of ['uploader=invalid', 'from=2026-02-30', 'from=2026-12-12&to=2026-12-11', 'page=0', 'limit=10000', 'uploader=%27%20OR%201%3D1']) assert.equal((await f.get(`/media?${query}`)).status, 400);
});
test('private downloads and range previews stream only authorized completed files', async t => {
  const f = await fixture(t); const { first, failed } = await f.seed();
  const download = await f.get(`/media/${first}/content?download=1`);
  assert.equal(download.status, 200); assert.match(download.headers.get('content-disposition'), /^attachment/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), photo);
  const range = await fetch(`${f.url}/media/${first}/content`, { headers: { cookie: f.cookie, range: 'bytes=2-5' } });
  assert.equal(range.status, 206); assert.equal(range.headers.get('content-range'), `bytes 2-5/${photo.length}`); assert.deepEqual(Buffer.from(await range.arrayBuffer()), photo.subarray(2, 6));
  assert.equal((await f.get(`/media/${failed}/content`)).status, 404);
  assert.equal((await fetch(`${f.url}/media/${first}/content`, { headers: { cookie: f.cookie, range: 'bytes=9999-' } })).status, 416);
  assert.equal((await fetch(`${f.url}/media/${first}/content`)).status, 401);
  f.files.clear();
  const missing = await f.get(`/media/${first}/content`);
  assert.equal(missing.status, 404); assert.match(missing.headers.get('content-type'), /application\/json/); assert.ok((await missing.json()).error);
});
test('admin responses support credentialed CORS only for allowlisted origins', async t => {
  const f = await fixture(t);
  const ok = await fetch(`${f.url}/session`, { headers: { cookie: f.cookie, origin: 'http://127.0.0.1:5173' } });
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
  assert.equal((await fetch(`${f.url}/session`, { headers: { cookie: f.cookie, origin: 'https://untrusted.test' } })).status, 403);
});
test('range and date parsing reject malformed input', () => {
  assert.deepEqual(parseRange('bytes=-4', 10), { start: 6, end: 9 });
  assert.equal(parseRange('bytes=0-1,3-4', 10), null);
  assert.equal(parseRange('bytes=-0', 10), null);
  assert.equal(adminFilters({ from: '2026-12-11', to: '2026-12-11' }).from.toISOString(), '2026-12-10T18:30:00.000Z');
});
test('login attempts are rate limited and changed credentials invalidate old sessions', async t => {
  const f = await fixture(t);
  assert.equal(await f.store.findAdminSession(hashToken(f.cookie.split('=')[1]), 'admin', hashToken('changed-password')), null);
  for (let attempt = 0; attempt < 9; attempt++) assert.equal((await f.login({ username: 'admin', password: 'wrong' })).status, 401);
  assert.equal((await f.login()).status, 429);
});
