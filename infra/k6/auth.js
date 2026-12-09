import http from 'k6/http';
import { fail } from 'k6';

// React server actions require multipart, including hidden form metadata.
export function submitLogin(page, base, username, password) {
  const fields = [];
  const hidden = page.html('form input[type="hidden"]');
  for (let i = 0; i < hidden.size(); i++) {
    const input = hidden.eq(i);
    const name = input.attr('name');
    if (name && /^\$ACTION_[A-Za-z0-9_:$.-]+$/.test(name)) fields.push([name, input.val() || '']);
  }
  if (fields.length === 0) fail('No se encontró la acción de acceso.');
  fields.push(['username', username], ['password', password]);
  const boundary = `zr-k6-${Date.now()}-${Math.floor(Math.random() * 1000000000)}`;
  if (fields.some(([, value]) => String(value).includes(boundary))) fail('No se pudo preparar la solicitud.');
  const body = fields.map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + `--${boundary}--\r\n`;
  return http.post(`${base}/login`, body, { redirects: 0, headers: { Origin: base, 'Content-Type': `multipart/form-data; boundary=${boundary}` }, tags: { name: 'autenticacion', fase: 'preparacion' } });
}
