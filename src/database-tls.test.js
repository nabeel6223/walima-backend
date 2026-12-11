import test from 'node:test';
import assert from 'node:assert/strict';
import { rootCertificates } from 'node:tls';
import { databaseConnectionOptions } from './database-tls.js';

const connectionString = 'postgresql://app:example@127.0.0.1:5432/walima';
const certificate = rootCertificates[0];
test('uses a complete multiline certificate with verification enabled', () => {
  const options = databaseConnectionOptions(connectionString, certificate);
  assert.equal(options.connectionString, connectionString);
  assert.equal(options.ssl.ca, certificate.trim());
  assert.equal(options.ssl.rejectUnauthorized, true);
});
test('normalizes literal newline escapes', () => {
  const options = databaseConnectionOptions(connectionString, certificate.replace(/\n/g, '\\n'));
  assert.equal(options.ssl.ca, certificate.trim());
});
test('reports truncated and malformed PEM values before connecting', () => {
  assert.throws(() => databaseConnectionOptions(connectionString, '-----BEGIN CERTIFICATE-----'), /complete PEM certificate/);
  assert.throws(() => databaseConnectionOptions(connectionString, '-----BEGIN CERTIFICATE-----\ninvalid\n-----END CERTIFICATE-----'), /complete PEM certificate/);
});
test('prevents URL SSL settings overriding the trusted certificate', () => {
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) {
    assert.throws(() => databaseConnectionOptions(`${connectionString}?${key}=example`, certificate), /override the trusted certificate/);
  }
});
test('preserves driver defaults and URL TLS settings without an explicit CA', () => {
  assert.deepEqual(databaseConnectionOptions(connectionString, undefined), { connectionString });
  const url = `${connectionString}?sslmode=verify-full`;
  assert.deepEqual(databaseConnectionOptions(url, ''), { connectionString: url });
});
