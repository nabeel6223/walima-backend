import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { once } from 'node:events';
import http from 'node:http';
import { createApp } from './create-app.js';
import { testDatabase } from '../test/database.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl6sAAAAASUVORK5CYII=', 'base64');
function fakeBucket({ fail = false } = {}) {
  const objects = [];
  return { objects, file(name) { return { createWriteStream(options) {
    const chunks = [];
    return new Writable({ write(chunk, encoding, callback) { if (fail) return callback(new Error('Storage unavailable')); chunks.push(chunk); callback(); }, final(callback) { objects.push({ name, options, body: Buffer.concat(chunks) }); callback(); } });
  } }; } };
}
async function fixture(t, options = {}) {
  const bucket = options.bucket === undefined ? fakeBucket() : options.bucket;
  const database = await testDatabase(t);
  const store = options.store === undefined ? database.store : options.store;
  const app = createApp({ bucket, store, allowedOrigins: ['http://localhost:5173'], ...options });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  const submit = (body = { name: 'A Guest', relation: '' }, headers = {}) => fetch(`${url}/api/guests`, { method: 'POST', headers: { 'content-type': 'application/json', ...(options.uploadCode ? { 'x-upload-code': options.uploadCode } : {}), ...headers }, body: JSON.stringify(body) });
  const guest = store ? await (await submit(options.guestDetails)).json() : {};
  const send = (body = png, headers = {}) => fetch(`${url}/api/uploads`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent('our day.png'), 'x-guest-id': guest.id || '', 'x-guest-token': guest.uploadToken || '', ...headers }, body });
  return { bucket, url, send, guest, submit, store, pool: database.pool };
}
test('streams a private photo with unique names and create-only precondition', async t => {
  const { bucket, send } = await fixture(t);
  const first = await send(); assert.equal(first.status, 201);
  const info = await first.json(); assert.equal(info.name, 'our day.png'); assert.equal(info.size, png.length);
  assert.equal((await send()).status, 201);
  assert.notEqual(bucket.objects[0].name, bucket.objects[1].name);
  assert.match(info.id, /^walima\/\d{4}-\d{2}-\d{2}\/[a-f0-9-]+\.png$/);
  const object = bucket.objects[0]; assert.deepEqual(object.body, png);
  assert.equal(object.options.preconditionOpts.ifGenerationMatch, 0);
  assert.equal(object.options.validation, 'crc32c');
  assert.equal(object.options.metadata.cacheControl, 'private, no-store');
  assert.equal(object.options.metadata.contentType, 'image/png');
  assert.equal(object.options.metadata.metadata.originalName, 'our%20day.png');
  assert.equal(object.options.metadata.metadata.guestName, 'A%20Guest');
  assert.equal(object.options.metadata.metadata.guestRelation, '');
});
test('accepts a detected MP4 video', async t => {
  const { send, bucket } = await fixture(t);
  const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
  const response = await send(mp4, { 'content-type': 'video/mp4', 'x-file-name': 'celebration.mp4' });
  assert.equal(response.status, 201, await response.text());
  assert.match(bucket.objects[0].name, /\.mp4$/);
});
test('rejects spoofed content and unsupported MIME without storing an object', async t => {
  const { send, bucket } = await fixture(t);
  const spoof = await send(Buffer.from('<script>hello</script>'));
  assert.equal(spoof.status, 415); assert.ok((await spoof.json()).error);
  assert.equal((await send(png, { 'content-type': 'image/jpeg' })).status, 415);
  assert.equal((await send(png, { 'content-type': 'text/html' })).status, 415);
  assert.equal(bucket.objects.length, 0);
});
test('rejects oversized and empty uploads', async t => {
  const { send } = await fixture(t, { maxBytes: 20 });
  assert.equal((await send()).status, 413);
  assert.equal((await send(Buffer.alloc(0))).status, 413);
});
test('enforces size limits on chunked requests without Content-Length', async t => {
  const { url, bucket, guest } = await fixture(t, { maxBytes: 50 });
  const response = await new Promise((resolve, reject) => {
    const req = http.request(`${url}/api/uploads`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-file-name': 'image.png', 'x-guest-id': guest.id, 'x-guest-token': guest.uploadToken, 'transfer-encoding': 'chunked' } }, res => {
      let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject); req.write(png.subarray(0, 30)); req.end(png.subarray(30));
  });
  assert.equal(response.status, 413); assert.ok(JSON.parse(response.body).error); assert.equal(bucket.objects.length, 0);
});
test('requires guest code when enabled, blocks unapproved origins, and rejects malformed filenames', async t => {
  const { send, url } = await fixture(t, { uploadCode: 'family-only' });
  const config = await (await fetch(`${url}/api/uploads/config`)).json();
  assert.equal(config.codeRequired, true); assert.equal(JSON.stringify(config).includes('family-only'), false);
  assert.equal((await send()).status, 401);
  assert.equal((await send(png, { 'x-upload-code': 'wrong' })).status, 401);
  assert.equal((await send(png, { 'x-upload-code': 'family-only', origin: 'https://other.test' })).status, 403);
  assert.equal((await send(png, { 'x-upload-code': 'family-only', 'x-file-name': '%' })).status, 400);
  assert.equal((await send(png, { 'x-upload-code': 'family-only', origin: 'http://localhost:5173' })).status, 201);
});
test('reports missing configuration and handles GCS errors without claiming success', async t => {
  const missing = await fixture(t, { bucket: null });
  assert.equal((await missing.send()).status, 503);
  assert.equal((await (await fetch(`${missing.url}/api/uploads/config`)).json()).available, false);
  const failing = await fixture(t, { bucket: fakeBucket({ fail: true }) });
  const result = await failing.send(); assert.equal(result.status, 502);
  assert.equal((await result.json()).error, 'We could not save this file. Please try again.');
});
test('rate-limits uploads', async t => {
  const { send } = await fixture(t, { rateLimitMax: 1 });
  assert.equal((await send()).status, 201);
  const response = await send(); assert.equal(response.status, 429); assert.ok((await response.json()).error);
});
test('allows cross-origin configuration and upload preflights only for approved origins', async t => {
  const { url, send } = await fixture(t);
  const origin = 'http://localhost:5173';
  const config = await fetch(`${url}/api/uploads/config`, { headers: { origin } });
  assert.equal(config.status, 200);
  assert.equal(config.headers.get('access-control-allow-origin'), origin);
  assert.match(config.headers.get('vary'), /Origin/);
  const preflight = await fetch(`${url}/api/uploads`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-file-name,x-upload-code' } });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-headers'), /X-Upload-Code/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /X-Guest-Id/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /X-Guest-Token/);
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
  const upload = await send(png, { origin });
  assert.equal(upload.status, 201);
  assert.equal(upload.headers.get('access-control-allow-origin'), origin);
  const badFile = await send(Buffer.from('invalid media'), { origin });
  assert.equal(badFile.status, 415);
  assert.equal(badFile.headers.get('access-control-allow-origin'), origin);
  const forbidden = await fetch(`${url}/api/uploads`, { method: 'OPTIONS', headers: { origin: 'https://untrusted.test' } });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(`${url}/api/uploads/config`, { headers: { origin: 'https://untrusted.test' } })).status, 403);
});
test('aborting a transfer destroys the storage stream without committing a file', async t => {
  let written, destroyed, committed = false;
  const firstWrite = new Promise(resolve => { written = resolve; });
  const storageClosed = new Promise(resolve => { destroyed = resolve; });
  const bucket = { file() { return { createWriteStream() {
    return new Writable({ write(chunk, encoding, callback) { written(); callback(); }, final(callback) { committed = true; callback(); }, destroy(error, callback) { destroyed(error); callback(error); } });
  } }; } };
  const { url, guest } = await fixture(t, { bucket });
  const req = http.request(`${url}/api/uploads`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-file-name': 'cancelled.png', 'x-guest-id': guest.id, 'x-guest-token': guest.uploadToken, 'transfer-encoding': 'chunked' } });
  req.on('error', () => {});
  req.write(Buffer.concat([png, Buffer.alloc(5000)]));
  await firstWrite;
  req.destroy();
  const error = await storageClosed;
  assert.equal(error.status, 499); assert.equal(committed, false);
});
test('saves Unicode form details and links media to the saved guest', async t => {
  const { send, bucket, guest, pool } = await fixture(t, { guestDetails: { name: '  عائشة Khan  ', relation: '  Nabeel’s cousin  ' } });
  assert.equal(guest.name, 'عائشة Khan');
  assert.equal(guest.relation, 'Nabeel’s cousin');
  const saved = (await pool.query('SELECT * FROM walima_guest_submissions WHERE id = $1', [guest.id])).rows[0];
  assert.equal(saved.token_hash.includes(guest.uploadToken), false);
  const response = await send(png, { 'x-guest-name': 'Spoofed' });
  assert.equal(response.status, 201);
  const result = await response.json();
  const media = (await pool.query('SELECT * FROM walima_media_uploads WHERE id = $1', [result.uploadId])).rows[0];
  assert.equal(media.guest_id, guest.id); assert.equal(media.status, 'uploaded');
  assert.equal(Number(media.size_bytes), png.length);
  assert.equal(bucket.objects[0].options.metadata.metadata.guestId, guest.id);
  assert.equal(decodeURIComponent(bucket.objects[0].options.metadata.metadata.guestName), 'عائشة Khan');
});
test('rejects invalid forms without saving them and accepts omitted relation', async t => {
  const { submit, pool, url } = await fixture(t);
  for (const body of [{}, { name: ' ' }, { name: 42 }, { name: 'a'.repeat(101) }, { name: 'Guest\nName' }, { name: 'Guest', relation: 42 }, { name: 'Guest', relation: 'a'.repeat(121) }, { name: 'Guest', relation: 'Friend\0' }]) {
    assert.equal((await submit(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await pool.query('SELECT * FROM walima_guest_submissions')).rows.length, 1);
  const optional = await submit({ name: "O'Connor" });
  assert.equal(optional.status, 201); assert.equal((await optional.json()).relation, '');
  const malformed = await fetch(`${url}/api/guests`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{invalid' });
  assert.equal(malformed.status, 400); assert.ok((await malformed.json()).error);
});
test('requires a saved guest and the matching secret token to upload', async t => {
  const { send, guest } = await fixture(t);
  assert.equal((await send(png, { 'x-guest-id': '' })).status, 401);
  assert.equal((await send(png, { 'x-guest-token': 'a'.repeat(43) })).status, 401);
  assert.equal((await send(png, { 'x-guest-id': 'not-a-uuid' })).status, 401);
  assert.equal((await send(png, { 'x-guest-token': guest.uploadToken })).status, 201);
});
test('database failures never report a form or upload as saved', async t => {
  const missing = await fixture(t, { store: null });
  assert.equal((await missing.submit()).status, 503);
  assert.equal((await missing.send()).status, 503);
  assert.equal((await (await fetch(`${missing.url}/api/uploads/config`)).json()).formAvailable, false);
  const working = await fixture(t);
  working.store.completeUpload = async () => { throw new Error('Database disconnected'); };
  const response = await working.send();
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /file reached storage/);
  const rows = (await working.pool.query('SELECT * FROM walima_media_uploads')).rows;
  assert.equal(rows[0].status, 'uploading');
  assert.equal(working.bucket.objects.length, 1);
});
test('failed media receives a failed database status', async t => {
  const { send, pool } = await fixture(t);
  assert.equal((await send(Buffer.from('not a photo'))).status, 415);
  assert.equal((await pool.query('SELECT status FROM walima_media_uploads')).rows[0].status, 'failed');
});
