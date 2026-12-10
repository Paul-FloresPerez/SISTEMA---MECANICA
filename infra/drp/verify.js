import http from 'k6/http';
import { check, fail } from 'k6';
import { submitLogin } from './auth.js';
export const options = { vus: 1, iterations: 1, insecureSkipTLSVerify: true, thresholds: { checks: ['rate==1'] } };
export default function () {
  const base = 'https://nginx:8443';
  const login = http.get(`${base}/login`, { redirects: 0 });
  if (login.status !== 200) fail('Formulario no disponible.');
  const result = submitLogin(login, base, __ENV.K6_USER, __ENV.K6_PASSWORD);
  if (!check(result, { 'acceso aceptado': r => r.status === 303 || r.status === 302 })) fail('Acceso no disponible.');
  for (const path of ['/clientes', '/inventario', '/reparaciones']) {
    const response = http.get(`${base}${path}`, { redirects: 0 });
    const ok = check(response, { [`ruta ${path}`]: r => r.status === 200 });
    if (!ok) fail('Ruta funcional no disponible.');
    if (path === '/clientes' && !check(response, { 'cliente ficticio restaurado visible': r => r.body.includes('CLIENTE DRP FICTICIO') })) fail('No se encontró el registro ficticio.');
  }
}
