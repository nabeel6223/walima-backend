import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JWT } from 'google-auth-library';
import { createStorageClient } from './storage.js';

async function fixture(t, value) {
  const directory = await mkdtemp(join(tmpdir(), 'walima-auth-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'test-key.json');
  await writeFile(path, JSON.stringify(value));
  return path;
}
test('constructs explicit JWT auth without deprecated credential options', async t => {
  const path = await fixture(t, { type: 'service_account', project_id: 'test-project', client_email: 'test@example.invalid', private_key: 'FAKE-KEY-NOT-A-CREDENTIAL', private_key_id: 'test-key' });
  const storage = await createStorageClient({ credentialsPath: path, fallbackPath: null });
  const auth = storage.storageTransport.authClient;
  assert.ok(auth instanceof JWT || auth.cachedCredential instanceof JWT);
  const jwt = auth instanceof JWT ? auth : auth.cachedCredential;
  assert.equal(jwt.email, 'test@example.invalid');
  assert.deepEqual(jwt.scopes, ['https://www.googleapis.com/auth/devstorage.read_write']);
  assert.equal(storage.projectId, 'test-project');
});
test('preserves the existing key-file fallback and supports ADC without a key file', async t => {
  const path = await fixture(t, { type: 'service_account', client_email: 'test@example.invalid', private_key: 'FAKE-KEY' });
  const storage = await createStorageClient({ projectId: 'explicit-project', fallbackPath: path });
  assert.equal(storage.projectId, 'explicit-project');
  assert.equal((await createStorageClient({ projectId: 'adc-project', fallbackPath: null })).projectId, 'adc-project');
});
test('rejects untyped credentials and missing files without exposing key material', async t => {
  const path = await fixture(t, { type: 'external_account', private_key: 'SECRET-TEST-VALUE' });
  await assert.rejects(createStorageClient({ credentialsPath: path }), error => /service_account/.test(error.message) && !error.message.includes('SECRET-TEST-VALUE'));
  await assert.rejects(createStorageClient({ credentialsPath: join(path, 'missing') }), /Could not read/);
});
