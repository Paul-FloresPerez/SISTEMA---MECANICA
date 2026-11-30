import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const guard = pathToFileURL(resolve('scripts/lib/safe-errors.mjs')).href;
for (const failure of ['throw', 'rejection', 'emitter']) {
  test(`fatal ${failure} does not expose sensitive values`, () => {
    const secret = 'FAKE_SECRET_SHOULD_NOT_APPEAR_9ba7';
    const trigger = failure === 'throw' ? `throw Object.assign(new Error('${secret}'), { client: { connectionString: '${secret}' } });` : failure === 'rejection' ? `Promise.reject({ password: '${secret}' });` : `new (await import('node:events')).EventEmitter().emit('error', { token: '${secret}' });`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `import '${guard}'; ${trigger}`], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(secret));
    assert.match(result.stderr, /operación falló/i);
  });
}

 test('connection check failure does not print configuration values', () => {
  const secret = 'FAKE_PASSWORD_SHOULD_NOT_APPEAR_f41c';
  const connection = `invalid-scheme://user:${secret}@example.invalid/db`;
  const result = spawnSync(process.execPath, ['scripts/verify-db-connections.mjs'], {
    encoding: 'utf8', env: { ...process.env, DATABASE_URL: connection, DATABASE_URL_UNPOOLED: connection },
  });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout + result.stderr, new RegExp(secret));
  assert.doesNotMatch(result.stdout + result.stderr, /invalid-scheme:\/\//);
 });
