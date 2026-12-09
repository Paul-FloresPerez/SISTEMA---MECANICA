import './lib/safe-errors.mjs';
import { readFile, writeFile } from 'node:fs/promises';
const [file, startString, endString] = process.argv.slice(2);
const start = Number(startString), end = Number(endString);
if (!/^test-results\/k6\/r[23]-v(5|10|20)-\d{14}\.json$/.test(file || '') || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 600) throw new Error('Parámetros inválidos.');
try {
  const results = JSON.parse(await readFile(file, 'utf8'));
  async function sample(query) {
    const url = new URL('http://127.0.0.1:9090/api/v1/query_range');
    for (const [key, value] of Object.entries({ query, start, end, step: 10 })) url.searchParams.set(key, String(value));
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    const body = await response.json();
    if (body.status !== 'success' || body.data.result.length !== 1) throw new Error();
    const values = body.data.result[0].values.map(v => Number(v[1]));
    if (values.length < 2 || values.some(v => !Number.isFinite(v))) throw new Error();
    return { average: values.reduce((a, b) => a + b, 0) / values.length, peak: Math.max(...values), samples: values.length };
  }
  const cpu = await sample('sum(rate(zr_container_cpu_seconds_total[1m]))');
  const memory = await sample('sum(zr_container_memory_bytes)');
  const healthy = await sample('count(zr_process_healthy == 1) or vector(0)');
  const accessible = await sample('count(up{job="replicas"} == 1) or vector(0)');
  const database = await sample('max(pg_up{job="postgres"}) or vector(0)');
  if (healthy.average !== results.replicas || healthy.peak !== results.replicas || accessible.average !== results.replicas || accessible.peak !== results.replicas || database.average !== 1 || database.peak !== 1) throw new Error();
  await writeFile(file, JSON.stringify({ ...results, resources_window: { start, end, includes_setup: true, step_seconds: 10 }, cpu_cores: cpu, memory_bytes: memory }, null, 2) + '\n');
  console.log('Resumen agregado y recursos guardados.');
} catch { console.error('No se pudieron asociar recursos; conserva el resultado de k6 y no lo presentes como completo.'); process.exitCode = 1; }
