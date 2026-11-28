// Run against a local development server and the authorized development database.
import env from '@next/env';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

env.loadEnvConfig(process.cwd());
if (!process.env.DATABASE_URL_UNPOOLED) throw new Error('Falta DATABASE_URL_UNPOOLED');
neonConfig.webSocketConstructor = ws;
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const client = await pool.connect();
const org = randomUUID(), workshop = randomUUID();
const ids = [];
const paths = ['/', '/mi-cuenta', '/clientes', '/reparaciones', '/reparaciones/nueva', '/reparaciones/example', '/inventario', '/ventas', '/compras-gastos', '/reportes', '/configuracion'];
const allowed = {
  admin: paths,
  workshop_manager: paths.filter(p => !['/reportes', '/configuracion'].includes(p)),
  mechanic: paths.filter(p => !['/ventas', '/compras-gastos', '/reportes', '/configuracion'].includes(p)),
  cashier: paths.filter(p => !['/reparaciones/nueva', '/compras-gastos', '/reportes', '/configuracion'].includes(p)),
};
let created = false;
try {
  await client.query('BEGIN');
  await client.query('INSERT INTO organizations(id,name) VALUES($1,$2)', [org, 'TEST ROUTE ACCESS']);
  await client.query('INSERT INTO workshops(id,organization_id,name) VALUES($1,$2,$3)', [workshop, org, 'TEST ROUTE ACCESS']);
  await client.query("INSERT INTO products(organization_id,workshop_id,sku,name,sale_price) VALUES($1,$2,$3,$4,$5)", [org, workshop, 'TEST-ROUTE-PRIVATE', 'TEST ROUTE PRODUCT', '98765.43']);
  for (const role of Object.keys(allowed)) {
    const id = randomUUID(), token = randomBytes(32).toString('hex');
    ids.push({ id, role, token });
    await client.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)', [id, 'TEST ROUTE ACCESS', `test-${id}`]);
    await client.query('INSERT INTO user_credentials(user_id,password_hash) VALUES($1,$2)', [id, 'not-used']);
    await client.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)', [id, org, workshop, role]);
    await client.query("INSERT INTO sessions(user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 day')", [id, org, workshop, createHash('sha256').update(token).digest('hex')]);
  }
  await client.query('COMMIT');
  created = true;
  for (const { role, token } of ids) {
    for (const path of paths) {
      const response = await fetch(`http://127.0.0.1:3109${path}`, { headers: { cookie: `zr_session=${token}` }, redirect: 'manual' });
      const body = await response.text();
      const denied = response.headers.get('location')?.includes('/mi-cuenta') || body.includes('NEXT_REDIRECT;replace;/mi-cuenta;');
      if (allowed[role].includes(path)) {
        assert.equal(denied, false, `${role} debería acceder a ${path}`);
        assert.ok(response.status < 400, `${role} ${path}: HTTP ${response.status}`);
        if (path === '/') {
          const sidebar = body.match(/<aside aria-label="Navegación principal"[\s\S]*?<\/aside>/)?.[0];
          const mobile = body.match(/<nav aria-label="Navegación móvil inferior"[\s\S]*?<\/nav>/)?.[0];
          assert.ok(sidebar && mobile, 'Deben existir ambas navegaciones');
          for (const destination of ['/ventas', '/compras-gastos', '/reportes', '/configuracion']) {
            const link = `href="${destination}"`;
            assert.equal(sidebar.includes(link), allowed[role].includes(destination), `${role}: menú de escritorio ${destination}`);
            if (!allowed[role].includes(destination)) assert.equal(mobile.includes(link), false, `${role}: menú móvil ${destination}`);
          }
          assert.equal(body.includes('Registrar gasto'), false, `${role}: no ofrecer operaciones pendientes`);
          if (role !== 'admin') assert.equal(body.includes('Resultado estimado'), false, `${role}: rentabilidad en el resumen`);
        }
        if (['/reparaciones', '/reparaciones/nueva', '/reparaciones/example', '/ventas', '/compras-gastos', '/reportes'].includes(path)) {
          assert.ok(body.includes('Funcionalidad pendiente'), `${role} ${path}: módulo sin estado pendiente`);
        }
        if (path === '/inventario') {
          assert.ok(body.includes('TEST ROUTE PRODUCT'), `${role}: producto ausente`);
          assert.equal(body.includes('98765.43'), role !== 'mechanic', `${role}: precio de venta en respuesta`);
          assert.equal(body.includes('Nuevo producto'), ['admin', 'workshop_manager'].includes(role), `${role}: escritura de catálogo`);
        }
      } else {
        assert.ok(denied, `${role} debería ser redirigido desde ${path} (HTTP ${response.status})`);
      }
      for (const marker of ['ZR-LUB-1050', 'Aceite Sintético Racing 10W-50', 'Sofía Paredes', '3820', '1940']) {
        assert.equal(body.includes(marker), false, `${role} ${path}: dato simulado presente`);
      }
    }
  }
  console.log('Accesos HTTP permitidos y denegados verificados para los cuatro roles.');
} catch (error) {
  if (!created) await client.query('ROLLBACK');
  throw error;
} finally {
  if (created) {
    await client.query('DELETE FROM products WHERE workshop_id=$1 AND organization_id=$2 AND sku=$3', [workshop, org, 'TEST-ROUTE-PRIVATE']);
    await client.query('DELETE FROM sessions WHERE organization_id=$1', [org]);
    await client.query('DELETE FROM memberships WHERE organization_id=$1', [org]);
    await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids.map(({ id }) => id)]);
    await client.query('DELETE FROM workshops WHERE id=$1', [workshop]);
    await client.query('DELETE FROM organizations WHERE id=$1', [org]);
  }
  client.release();
  await pool.end();
}
