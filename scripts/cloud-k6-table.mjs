import './lib/safe-errors.mjs';
import { readFile, writeFile } from 'node:fs/promises';
const paths = process.argv.slice(2);
if (paths.length !== 6 || new Set(paths).size !== 6 || paths.some(p => !/^test-results\/k6\/r[23]-v(5|10|20)-\d{14}\.json$/.test(p))) throw new Error('Indica los seis archivos agregados de una comparación.');
try {
  const rows = await Promise.all(paths.map(async p => JSON.parse(await readFile(p, 'utf8'))));
  const combinations = new Set(rows.map(r => `${r.replicas}-${r.vus}`));
  if (combinations.size !== 6 || rows.some(r => ![2, 3].includes(r.replicas) || ![5, 10, 20].includes(r.vus) || !r.cpu_cores || !r.memory_bytes || ![r.requests, r.requests_per_second, r.avg_ms, r.p95_ms, r.http_errors, r.failure_rate, r.cpu_cores.average, r.cpu_cores.peak, r.memory_bytes.average, r.memory_bytes.peak].every(Number.isFinite))) throw new Error();
  rows.sort((a, b) => a.replicas - b.replicas || a.vus - b.vus);
  const header = '| Réplicas | VU | Solicitudes | Req/s | Media ms | p95 ms | Errores HTTP | Fallos % | CPU media núcleos | CPU pico | RAM media MiB | RAM pico MiB |';
  const table = [header, '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|', ...rows.map(r => `| ${r.replicas} | ${r.vus} | ${r.requests} | ${r.requests_per_second.toFixed(2)} | ${r.avg_ms.toFixed(2)} | ${r.p95_ms.toFixed(2)} | ${r.http_errors} | ${(r.failure_rate * 100).toFixed(2)} | ${r.cpu_cores.average.toFixed(3)} | ${r.cpu_cores.peak.toFixed(3)} | ${(r.memory_bytes.average / 1048576).toFixed(1)} | ${(r.memory_bytes.peak / 1048576).toFixed(1)} |`)].join('\n');
  const output = `# Comparación k6\n\n${table}\n\nCada ejecución usa 30 s de VU constantes. CPU/RAM son sumas de réplicas, muestreadas cada 10 s en la ventana que incluye preparación y finalización; CPU usa rate de un minuto. Media y p95 son latencias agregadas por k6, no promedios de percentiles. Errores HTTP cuentan códigos >=400; fallos incluyen cualquier respuesta distinta de 200.\n`;
  await writeFile('test-results/k6/comparacion.md', output, { flag: 'wx' });
  console.log('Tabla generada en test-results/k6/comparacion.md.');
} catch { console.error('No se pudo generar una comparación completa; revisa los seis resúmenes sin mostrar datos privados.'); process.exitCode = 1; }
