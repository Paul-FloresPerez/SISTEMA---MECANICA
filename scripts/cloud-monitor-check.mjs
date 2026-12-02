import './lib/safe-errors.mjs';
import assert from 'node:assert/strict';
const expected = Number(process.argv[2]);
if (![2, 3].includes(expected)) throw new Error('Cantidad esperada inválida.');
async function json(url) { const r = await fetch(url, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error(); return r.json(); }
async function query(expr) { const u = new URL('http://127.0.0.1:9090/api/v1/query'); u.searchParams.set('query', expr); const result = await json(u); if (result.status !== 'success') throw new Error(); return result.data.result; }
let stage = 'métricas de réplicas';
try {
  for (const expr of ['up{job="replicas"} == 1', 'zr_process_healthy']) {
    const values = await query(expr); assert.equal(values.length, expected); assert.ok(values.every(v => Number(v.value[1]) === 1));
  }
  for (const expr of ['zr_container_memory_bytes', 'zr_container_cpu_seconds_total', 'zr_filesystem_available_bytes', 'zr_filesystem_size_bytes']) {
    const values = await query(expr); assert.equal(values.length, expected); assert.ok(values.every(v => Number(v.value[1]) > 0));
  }
  for (const expr of ['up{job="postgres"}', 'pg_up', 'probe_success']) { const values = await query(expr); assert.equal(values.length, 1); assert.equal(Number(values[0].value[1]), 1); }
  const latency = await query('probe_duration_seconds'); assert.equal(latency.length, 1); assert.ok(Number(latency[0].value[1]) > 0);
  stage = 'dashboard';
  const dashboard = await json('http://127.0.0.1:3002/api/dashboards/uid/zona-racing-cloud'); assert.equal(dashboard.dashboard.uid, 'zona-racing-cloud'); assert.equal(dashboard.dashboard.panels.length, 12);
  stage = 'eventos';
  const logs = new URL('http://127.0.0.1:3002/api/datasources/proxy/uid/loki/loki/api/v1/query_range');
  logs.searchParams.set('query', '{service="zona-racing",source="monitor"}');
  logs.searchParams.set('limit', '500');
  logs.searchParams.set('start', `${BigInt(Date.now() - 120000) * 1000000n}`);
  logs.searchParams.set('end', `${BigInt(Date.now()) * 1000000n}`);
  const result = await json(logs); assert.ok(result.data.result.length >= expected);
  const replicas = await query('zr_process_info');
  assert.equal(replicas.length, expected);
  for (const replica of replicas) assert.ok(result.data.result.some(s => s.stream.replica === replica.metric.replica));
  const allowed = new Set(['proceso saludable', 'proceso no disponible', 'proceso detenido', 'detención solicitada']);
  assert.ok(result.data.result.every(s => s.values.every(v => allowed.has(v[1]))));
  console.log(`Verificado: ${expected} réplicas, CPU/RAM/almacenamiento, HTTPS/latencia, PostgreSQL, dashboard y eventos permitidos.`);
} catch { console.error(`Falló la comprobación de ${stage}; no se muestran detalles sensibles.`); process.exitCode = 1; }
