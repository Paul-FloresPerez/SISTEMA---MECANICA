import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import ExcelJS from 'exceljs-hardened';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
nextEnv.loadEnvConfig(process.cwd()); neonConfig.webSocketConstructor = ws;
if (!process.env.DATABASE_URL_UNPOOLED) throw new Error('Falta DATABASE_URL_UNPOOLED');
const { createInitialStockTemplate, parseInitialStockWorkbook, previewInitialStockForSession, confirmInitialStockForSession } = await import('../src/inventory/import');
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const client = await pool.connect();
const org = randomUUID(), workshop = randomUUID(), otherWorkshop = randomUUID(), location = randomUUID(), foreignLocation = randomUUID();
const ids = Array.from({length: 5}, () => randomUUID());
const roles = ['admin', 'workshop_manager', 'mechanic', 'cashier'] as const;
const actors = roles.map(role => ({ sessionId: randomUUID(), userId: randomUUID(), name: 'TEST XLSX', organizationId: org, workshopId: workshop, role, mustChangePassword: false }));
let created = false;
async function file(rows: unknown[][]) {
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await createInitialStockTemplate() as never);
  const sheet = workbook.getWorksheet('Stock inicial')!; rows.forEach(row => sheet.addRow(row));
  return new File([await workbook.xlsx.writeBuffer() as never], 'test.xlsx');
}
try {
  await client.query('BEGIN');
  await client.query('INSERT INTO organizations(id,name) VALUES($1,$2)', [org, 'TEST XLSX']);
  await client.query('INSERT INTO workshops(id,organization_id,name) VALUES($1,$3,$4),($2,$3,$5)', [workshop, otherWorkshop, org, 'TEST XLSX A', 'TEST XLSX B']);
  for (let i=0;i<ids.length;i++) await client.query('INSERT INTO products(id,organization_id,workshop_id,sku,name,is_active) VALUES($1,$2,$3,$4,$5,$6)', [ids[i], org, i===4 ? otherWorkshop : workshop, `TEST-${i}`, `TEST PRODUCT ${i}`, i!==3]);
  await client.query("INSERT INTO stock_locations(id,workshop_id,name,is_default) VALUES($1,$3,'Almacén principal',true),($2,$4,'Ajena',true)", [location, foreignLocation, workshop, otherWorkshop]);
  await client.query('INSERT INTO inventory_balances(organization_id,workshop_id,product_id,stock_location_id,quantity_on_hand,inventory_value,average_unit_cost) VALUES($1,$2,$3,$4,1,1,1)', [org, workshop, ids[1], location]);
  for (const a of actors) {
    await client.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)', [a.userId, a.name, `test-${a.userId}`]);
    await client.query('INSERT INTO user_credentials(user_id,password_hash) VALUES($1,$2)', [a.userId, 'test']);
    await client.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)', [a.userId, org, workshop, a.role]);
    await client.query("INSERT INTO sessions(id,user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')", [a.sessionId, a.userId, org, workshop, randomUUID()]);
  }
  await client.query('COMMIT'); created = true;
  const [admin, manager, mechanic, cashier] = actors;
  const clean = await file([['TEST-0', '2.500', '3.123456', ''], ['TEST-2', '1', '8', 'Almacén principal']]);
  assert.equal((await previewInitialStockForSession(admin, clean)).every(row => row.errors.length === 0), true);
  await assert.rejects(previewInitialStockForSession(mechanic, clean));
  await assert.rejects(confirmInitialStockForSession(cashier, clean));
  const bad = await file([['TEST-0', '1', '2', ''], ['TEST-0', '1', '2', 'Almacén principal'], ['TEST-1', '2', '3', ''], ['TEST-3', '1', '1', ''], ['TEST-4', '1', '1', ''], ['TEST-2', '1', '1', 'Ajena'], ['UNKNOWN', '0', '-1', '']]);
  const errors = await previewInitialStockForSession(admin, bad);
  assert.equal(errors.every(row => row.errors.length > 0), true);
  assert.equal((await confirmInitialStockForSession(admin, bad)).imported, 0);
  assert.equal(Number((await client.query('SELECT count(*) AS n FROM inventory_movements WHERE organization_id=$1',[org])).rows[0].n), 0);
  await assert.rejects(parseInitialStockWorkbook(new File([Buffer.from('bad')], 'test.xlsx')));
  await assert.rejects(parseInitialStockWorkbook(new File([Buffer.alloc(512*1024+1)], 'big.xlsx')));
  await assert.rejects(parseInitialStockWorkbook(await file([['X'.repeat(2_100_000), 1, 1, '']])));
  const formula = await file([['TEST-0', { formula: '1+1', result: 2 }, '1', '']]);
  assert.ok((await parseInitialStockWorkbook(formula))[0].errors.length);
  const overflow = await file([['TEST-0', '99999999999', '999999999999', '']]);
  assert.ok((await parseInitialStockWorkbook(overflow))[0].errors.some(error => error.includes('límite')));
  await assert.rejects(parseInitialStockWorkbook(await file(Array.from({length: 51}, (_,i) => [`TEST-${i}`,1,1,'']))));
  // A preview is not a reservation: a conflicting change prevents all rows at confirmation.
  await client.query('INSERT INTO inventory_balances(organization_id,workshop_id,product_id,stock_location_id,quantity_on_hand,inventory_value,average_unit_cost) VALUES($1,$2,$3,$4,1,1,1)', [org, workshop, ids[2], location]);
  const stale = await confirmInitialStockForSession(admin, clean);
  assert.equal(stale.imported, 0); assert.ok(stale.rows[1].errors.length);
  assert.equal(Number((await client.query('SELECT count(*) AS n FROM inventory_movements WHERE organization_id=$1',[org])).rows[0].n), 0);
  await client.query('DELETE FROM inventory_balances WHERE product_id=$1',[ids[2]]);
  const race = await Promise.all([confirmInitialStockForSession(admin, clean), confirmInitialStockForSession(manager, clean)]);
  assert.deepEqual(race.map(r=>r.imported).sort(), [0,2]);
  const counts = await client.query(`SELECT (SELECT count(*) FROM inventory_movements WHERE organization_id=$1)::int AS movements,(SELECT count(*) FROM purchases WHERE workshop_id=$2)::int AS purchases,(SELECT count(*) FROM sales WHERE workshop_id=$2)::int AS sales,(SELECT count(*) FROM payments WHERE workshop_id=$2)::int AS payments,(SELECT count(*) FROM operating_expenses WHERE workshop_id=$2)::int AS expenses`, [org,workshop]);
  assert.deepEqual(counts.rows[0], {movements:2,purchases:0,sales:0,payments:0,expenses:0});
  const amounts = await client.query('SELECT quantity_on_hand::text,inventory_value::text FROM inventory_balances WHERE product_id=$1', [ids[0]]);
  assert.deepEqual(amounts.rows[0], {quantity_on_hand:'2.500',inventory_value:'7.81'});
  await client.query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [manager.sessionId]);
  await assert.rejects(confirmInitialStockForSession(manager, clean));
  console.log('Excel: plantilla, errores por fila, permisos, aislamiento, revalidación, lote atómico y concurrencia verificados en Neon.');
} finally {
  if (created) {
    await client.query('BEGIN');
    try {
      await client.query('DELETE FROM inventory_movements WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM inventory_balances WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM sessions WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM memberships WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [actors.map(a=>a.userId)]);
      await client.query('DELETE FROM products WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM stock_locations WHERE workshop_id IN ($1,$2)', [workshop,otherWorkshop]);
      await client.query('DELETE FROM workshops WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM organizations WHERE id=$1 AND name=$2', [org,'TEST XLSX']);
      await client.query('COMMIT');
    } catch(e) { await client.query('ROLLBACK'); throw e; }
  } else await client.query('ROLLBACK');
  client.release(); await pool.end();
}
