import http from 'k6/http';
import { check, fail } from 'k6';
import { submitLogin } from './auth.js';
export const options = { vus: 1, iterations: 1, insecureSkipTLSVerify: true, systemTags: ['status', 'method', 'name'], thresholds: { checks: ['rate==1'] } };
export default function () {
  const base = 'https://nginx:8443';
  const page = http.get(`${base}/login`, { redirects: 0, tags: { name: 'login' } });
  if (page.status !== 200) fail('Formulario no disponible.');
  const result = submitLogin(page, base, '', '');
  if (!check(result, { 'validación de formulario vacío': r => r.status === 200 && r.body.includes('Usuario o contraseña incorrectos') })) fail('El formulario no devolvió la validación esperada.');
  console.log('El formulario rechaza una entrada vacía sin consultar la base.');
}
