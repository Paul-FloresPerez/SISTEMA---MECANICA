import http from 'k6/http';
import { sleep, fail } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { submitLogin } from './auth.js';

const base = 'https://nginx:8443';
const vus = Number(__ENV.VUS);
const replicas = Number(__ENV.REPLICAS);
const runId = __ENV.RUN_ID || '';
if (![5, 10, 20].includes(vus) || ![2, 3].includes(replicas) || !/^\d{14}$/.test(runId)) throw new Error('Parámetros de escenario inválidos.');
const requests = new Counter('zr_requests');
const httpErrors = new Counter('zr_http_errors');
const failures = new Rate('zr_failures');
const latency = new Trend('zr_response_ms', true);
export const options = {
  vus, duration: '30s', insecureSkipTLSVerify: true,
  systemTags: ['status', 'method', 'name', 'scenario', 'expected_response'],
  tags: { replicas: String(replicas), usuarios: String(vus) },
  thresholds: { zr_failures: ['rate<1'] },
};

export function setup() {
  if (!__ENV.K6_USER || !__ENV.K6_PASSWORD || __ENV.CLOUD_VERIFIED !== '1') fail('Faltan las condiciones privadas de la prueba.');
  const login = http.get(`${base}/login`, { redirects: 0, tags: { name: 'inicio', fase: 'preparacion' } });
  if (login.status !== 200 || !login.html('form').size()) fail('No se pudo preparar la autenticación.');
  const result = submitLogin(login, base, __ENV.K6_USER, __ENV.K6_PASSWORD);
  const cookies = http.cookieJar().cookiesForURL(base);
  const token = cookies['__Host-zr_session']?.[0];
  if (![302, 303, 307, 308].includes(result.status) || !token) fail('No se pudo iniciar sesión con la cuenta de demostración.');
  const verify = http.get(`${base}/clientes`, { redirects: 0, responseType: 'none', tags: { name: 'verificacion', fase: 'preparacion' } });
  if (verify.status !== 200) fail('La cuenta no puede consultar la ruta de demostración.');
  return { token };
}

export default function (data) {
  http.cookieJar().set(base, '__Host-zr_session', data.token, { path: '/', secure: true });
  for (const path of ['/api/health', '/clientes', '/inventario', '/reparaciones']) {
    const response = http.get(`${base}${path}`, { redirects: 0, responseType: 'none', timeout: '20s', tags: { name: path, fase: 'medicion' } });
    const failed = response.status !== 200;
    requests.add(1); httpErrors.add(response.status >= 400 ? 1 : 0); failures.add(failed);
    latency.add(response.timings.duration);
  }
  sleep(1);
}

export function handleSummary(data) {
  const v = name => data.metrics[name]?.values || {};
  const output = { replicas, vus, duration_seconds: 30, requests: v('zr_requests').count ?? 0, requests_per_second: v('zr_requests').rate ?? 0, avg_ms: v('zr_response_ms').avg ?? null, p95_ms: v('zr_response_ms')['p(95)'] ?? null, http_errors: v('zr_http_errors').count ?? 0, failure_rate: v('zr_failures').rate ?? null };
  return { [`/results/r${replicas}-v${vus}-${runId}.json`]: JSON.stringify(output, null, 2), stdout: 'Resumen agregado guardado en test-results/k6.\n' };
}
