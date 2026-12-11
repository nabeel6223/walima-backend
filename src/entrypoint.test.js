import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
test('Vercel entry exports a configured Express app without opening a listener or contacting services', async () => {
  const source = `
    import assert from 'node:assert/strict';
    import net from 'node:net';
    net.Server.prototype.listen = () => { throw new Error('Import must not open a listener'); };
    const { default: app } = await import('./src/app.js');
    assert.equal(typeof app, 'function');
    assert.equal(typeof app.handle, 'function');
    assert.equal(typeof app.use, 'function');
    const { app: configured, pool } = await import('./src/runtime.js');
    assert.equal(app, configured);
    assert.equal(pool, null);
    assert.ok(app.router.stack.some(layer => layer.route?.path === '/api/uploads/config'));
    console.log('Vercel entry and API route verified without a listener');
  `;
  const result = await execute(process.execPath, ['--input-type=module', '-e', source], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { ...process.env, DOTENV_CONFIG_PATH: '__entrypoint_test_no_env__', DATABASE_URL: '', DATABASE_CA_CERT: '', GCS_BUCKET: '', GOOGLE_APPLICATION_CREDENTIALS: '', GOOGLE_CLOUD_PROJECT: '', PORT: '9090', HOST: '127.0.0.1', UPLOAD_MAX_FILE_MB: '250', GCS_UPLOAD_PREFIX: 'walima', ADMIN_USERNAME: '', ADMIN_PASSWORD_HASH: '', APP_ORIGINS: 'http://localhost:5173' },
    timeout: 15000,
    windowsHide: true,
  });
  assert.match(result.stdout, /Vercel entry and API route verified/);
});
