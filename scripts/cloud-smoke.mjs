import './lib/safe-errors.mjs';
import assert from 'node:assert/strict';
const port = process.env.CLOUD_SMOKE_PORT || '3000';
if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Puerto inválido.');
const origin = `http://127.0.0.1:${port}`;
try {
  const health = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(5000) });
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await health.json(), { status: 'ok' });
  const login = await fetch(`${origin}/login`, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  assert.equal(login.status, 200);
  assert.match(await login.text(), /contrase/i);
  const protectedRoute = await fetch(`${origin}/reparaciones`, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  assert.ok([302, 303, 307, 308].includes(protectedRoute.status));
  console.log('Salud, acceso y protección de ruta verificados.');
} catch {
  console.error('No se pudo completar la comprobación HTTP.');
  process.exitCode = 1;
}
