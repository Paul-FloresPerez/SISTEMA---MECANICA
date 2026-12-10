import http from 'k6/http';
import { sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { setup as signIn } from './cloud-read.js';
const requests = new Counter('zr_fault_requests');
const failed = new Counter('zr_fault_failures');
const latency = new Trend('zr_fault_latency_ms', true);
export const options = {
  scenarios: { trafico: { executor: 'constant-vus', vus: 5, duration: __ENV.FAULT_SMOKE === '1' ? '3s' : '10m', gracefulStop: '20s' } }, insecureSkipTLSVerify: true,
  systemTags: ['status', 'method', 'name', 'scenario', 'expected_response'],
  tags: { experimento: 'fallo_replica', corrida: __ENV.RUN_ID || 'sin_id' },
};
export function setup() { return signIn(); }
export default function (data) {
  const base = 'https://nginx:8443';
  http.cookieJar().set(base, '__Host-zr_session', data.token, { path: '/', secure: true });
  for (const route of ['/api/health', '/clientes', '/inventario', '/reparaciones']) {
    const response = http.get(`${base}${route}`, { redirects: 0, responseType: 'none', timeout: '8s', tags: { name: route } });
    const status = Number(response.status);
    const upstreamHeader = response.headers['X-Zr-Upstream'] || '';
    const upstreams = (upstreamHeader.match(/\b(?:\d{1,3}\.){3}\d{1,3}:3000\b/g) || []).slice(0, 4);
    const tags = { ruta: route, estado: String(status) };
    requests.add(1, tags);
    failed.add(status === 200 ? 0 : 1, tags);
    latency.add(response.timings.duration, { ruta: route });
    console.log(`ZR_FAULT_EVENT:${JSON.stringify({t:Date.now(), route, status, ms:response.timings.duration, upstreams})}`);
  }
  sleep(0.5);
}
