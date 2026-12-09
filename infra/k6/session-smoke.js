import http from 'k6/http';
import { check, fail } from 'k6';
import { setup as signIn } from './cloud-read.js';
export const options = { vus: 1, iterations: 1, insecureSkipTLSVerify: true, systemTags: ['status', 'method', 'name'], thresholds: { checks: ['rate==1'] } };
export function setup() { return signIn(); }
export default function (data) {
  const base = 'https://nginx:8443';
  http.cookieJar().set(base, '__Host-zr_session', data.token, {path:'/', secure:true});
  const backends = new Set();
  let valid = true;
  for (let i = 0; i < 18; i++) {
    const path = ['/clientes', '/inventario', '/reparaciones'][i % 3];
    const r = http.get(`${base}${path}`, { redirects: 0, responseType: 'none', tags: {name:path} });
    valid = valid && r.status === 200;
    if (r.headers['X-Zr-Upstream']) backends.add(r.headers['X-Zr-Upstream']);
  }
  if (!check(null, {'rutas y sesión compartida': () => valid && backends.size === 3})) fail(`No se confirmó continuidad en tres réplicas; destinos observados: ${backends.size}.`);
  console.log('Una sesión accedió a las rutas de lectura a través de tres réplicas.');
}
