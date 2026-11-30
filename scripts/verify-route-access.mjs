import './lib/safe-errors.mjs';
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
  await client.query("INSERT INTO suppliers(organization_id,name) VALUES($1,'TEST ROUTE SUPPLIER')", [org]);
  await client.query("INSERT INTO purchases(organization_id,workshop_id,code,purchased_on,status,subtotal,discount,total) VALUES($1,$2,'TEST-ROUTE-PURCHASE',current_date,'received',0,0,0)", [org,workshop]);
  await client.query("INSERT INTO operating_expenses(organization_id,workshop_id,category,description,amount,incurred_on) VALUES($1,$2,'TEST CATEGORY','TEST ROUTE EXPENSE',1,current_date)", [org,workshop]);
  const product = (await client.query("INSERT INTO products(organization_id,workshop_id,sku,name,sale_price) VALUES($1,$2,$3,$4,$5) RETURNING id", [org, workshop, 'TEST-ROUTE-PRIVATE', 'TEST ROUTE PRODUCT', '98765.43'])).rows[0].id;
  const location = (await client.query("INSERT INTO stock_locations(workshop_id,name,is_default) VALUES($1,'Almacén principal',true) RETURNING id", [workshop])).rows[0].id;
  await client.query("INSERT INTO inventory_balances(organization_id,workshop_id,product_id,stock_location_id,quantity_on_hand,inventory_value,average_unit_cost) VALUES($1,$2,$3,$4,1,87654.32,87654.320000)", [org, workshop, product, location]);
  await client.query("INSERT INTO inventory_movements(organization_id,workshop_id,product_id,stock_location_id,movement_type,quantity_delta,unit_cost_applied,total_cost_applied,quantity_before,quantity_after,inventory_value_before,inventory_value_after,reason,reference_type,reference_id) VALUES($1,$2,$3,$4,'adjustment_in',1,87654.321123,87654.32,0,1,0,87654.32,'Stock inicial','initial_stock',$3)", [org, workshop, product, location]);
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
    const template = await fetch('http://127.0.0.1:3109/inventario/plantilla', { headers: { cookie: `zr_session=${token}` }, redirect: 'manual' });
    assert.equal(template.status, ['admin', 'workshop_manager'].includes(role) ? 200 : 403, `${role}: descarga de plantilla`);
    if (template.status === 200) assert.match(template.headers.get('content-type') ?? '', /spreadsheetml/);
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
        if (['/reparaciones', '/reparaciones/nueva', '/reparaciones/example', '/ventas', '/reportes'].includes(path)) {
          assert.ok(body.includes('Funcionalidad pendiente'), `${role} ${path}: módulo sin estado pendiente`);
        }
      if (path === '/compras-gastos') { assert.ok(body.includes('TEST ROUTE SUPPLIER'), `${role}: proveedor ausente`); assert.ok(body.includes('TEST-ROUTE-PURCHASE'), `${role}: compra ausente`); assert.ok(body.includes('TEST ROUTE EXPENSE'), `${role}: gasto ausente`); }
        if (path === '/inventario') {
          assert.ok(body.includes('TEST ROUTE PRODUCT'), `${role}: producto ausente`);
          assert.equal(body.includes('98765.43'), role !== 'mechanic', `${role}: precio de venta en respuesta`);
          assert.equal(body.includes('Nuevo producto'), ['admin', 'workshop_manager'].includes(role), `${role}: escritura de catálogo`);
          assert.equal(body.includes('87654.321123'), ['admin', 'workshop_manager'].includes(role), `${role}: costo en respuesta`);
          assert.equal(body.includes('87654.32'), ['admin', 'workshop_manager'].includes(role), `${role}: valorización en respuesta`);
        }
      } else {
        assert.ok(denied, `${role} debería ser redirigido desde ${path} (HTTP ${response.status})`);
      if (path === '/compras-gastos') { assert.equal(body.includes('TEST ROUTE SUPPLIER'), false, `${role}: datos de proveedor expuestos`); assert.equal(body.includes('TEST-ROUTE-PURCHASE'), false, `${role}: datos de compra expuestos`); assert.equal(body.includes('TEST ROUTE EXPENSE'), false, `${role}: datos de gasto expuestos`); }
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
    await client.query('DELETE FROM purchases WHERE workshop_id=$1 AND organization_id=$2', [workshop, org]);
    await client.query('DELETE FROM operating_expenses WHERE workshop_id=$1 AND organization_id=$2', [workshop, org]);
    await client.query('DELETE FROM suppliers WHERE organization_id=$1 AND name=$2', [org, 'TEST ROUTE SUPPLIER']);
    await client.query('DELETE FROM inventory_movements WHERE workshop_id=$1 AND organization_id=$2', [workshop, org]);
    await client.query('DELETE FROM inventory_balances WHERE workshop_id=$1 AND organization_id=$2', [workshop, org]);
    await client.query('DELETE FROM products WHERE workshop_id=$1 AND organization_id=$2 AND sku=$3', [workshop, org, 'TEST-ROUTE-PRIVATE']);
    await client.query('DELETE FROM stock_locations WHERE workshop_id=$1', [workshop]);
    await client.query('DELETE FROM sessions WHERE organization_id=$1', [org]);
    await client.query('DELETE FROM memberships WHERE organization_id=$1', [org]);
    await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids.map(({ id }) => id)]);
    await client.query('DELETE FROM workshops WHERE id=$1', [workshop]);
    await client.query('DELETE FROM organizations WHERE id=$1', [org]);
  }
  client.release();
  await pool.end();
}
