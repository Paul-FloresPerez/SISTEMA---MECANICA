import http from 'k6/http';
import { check, fail } from 'k6';
import { submitLogin } from './auth.js';

export const options = { vus: 1, iterations: 1, insecureSkipTLSVerify: true, thresholds: { checks: ['rate==1'] } };
export default function () {
  // The published port reproduces the browser's external Origin and Host.
  const base = 'https://host.docker.internal:9443';
  const jar = http.cookieJar();
  const cloudFixture = 'a'.repeat(64);
  jar.set(base, '__Host-zr_session', cloudFixture, { path: '/', secure: true });
  const beforeLogin = http.get(`${base}/clientes`, { redirects: 0 });
  if (!check(beforeLogin, { 'sesión cloud no autentica DRP': r => r.status === 302 || r.status === 303 || r.status === 307 || r.status === 308 })) fail('Se encontró una sesión ajena.');
  const page = http.get(`${base}/login`, { redirects: 0 });
  if (!check(page, { 'formulario accesible': r => r.status === 200 })) fail('Formulario no disponible.');
  const login = submitLogin(page, base, __ENV.K6_USER, __ENV.K6_PASSWORD);
  if (!check(login, { 'acción desde puerto público aceptada': r => r.status === 302 || r.status === 303 })) fail('La acción de acceso no se completó.');
  const cookies = jar.cookiesForURL(base);
  if (!check(cookies, {
    'cookie cloud conservada': c => c['__Host-zr_session']?.[0] === cloudFixture,
    'cookie DRP independiente': c => Boolean(c['__Host-zr_drp_session']?.[0]),
  })) fail('Las sesiones no están aisladas.');
  const customers = http.get(`${base}/clientes`, { redirects: 0 });
  if (!check(customers, { 'cliente ficticio restaurado visible': r => r.status === 200 && r.body.includes('CLIENTE DRP FICTICIO') })) fail('No se puede consultar el cliente.');
}
