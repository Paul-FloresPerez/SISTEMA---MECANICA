import { fail, check } from 'k6';
import { handleSummary } from './cloud-read.js';
export const options = { vus: 1, iterations: 1, thresholds: { checks: ['rate==1'] } };
export default function () {
  const data = { metrics: { zr_requests: { values: { count: 20, rate: 2 } }, zr_http_errors: { values: { count: 1 } }, zr_failures: { values: { rate: 0.05 } }, zr_response_ms: { values: { avg: 10, 'p(95)': 15 } } } };
  const output = handleSummary(data);
  const keys = Object.keys(output).filter(k => k !== 'stdout');
  const result = JSON.parse(output[keys[0]]);
  if (!check(result, { 'resumen agregado': x => x.requests === 20 && x.p95_ms === 15 && x.http_errors === 1 && x.vus === 5 })) fail('No se pudo validar el resumen agregado.');
}
