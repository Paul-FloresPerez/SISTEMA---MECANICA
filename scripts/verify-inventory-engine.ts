import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
nextEnv.loadEnvConfig(process.cwd()); neonConfig.webSocketConstructor = ws;
if (!process.env.DATABASE_URL_UNPOOLED) throw new Error('Falta DATABASE_URL_UNPOOLED');
const { registerInitialStockForSession, registerManualAdjustmentForSession, listInventoryForSession } = await import('../src/inventory/service');
const { applyInventoryMovement } = await import('../src/inventory/engine');
const { dbTx } = await import('../src/db/client');
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const client = await pool.connect();
const org = randomUUID(), workshop = randomUUID(), otherWorkshop = randomUUID(), product = randomUUID(), fractional = randomUUID(), foreignProduct = randomUUID(), foreignLocation = randomUUID();
const roles = ['admin', 'workshop_manager', 'mechanic', 'cashier'] as const;
const actors = roles.map(role => ({ sessionId: randomUUID(), userId: randomUUID(), name: 'TEST INVENTORY ENGINE', organizationId: org, workshopId: workshop, role, mustChangePassword: false }));
let created = false;
try {
  await client.query('BEGIN');
  await client.query('INSERT INTO organizations(id,name) VALUES($1,$2)', [org, 'TEST INVENTORY ENGINE']);
  await client.query('INSERT INTO workshops(id,organization_id,name) VALUES($1,$3,$4),($2,$3,$5)', [workshop, otherWorkshop, org, 'TEST ENGINE A', 'TEST ENGINE B']);
  await client.query("INSERT INTO products(id,organization_id,workshop_id,sku,name) VALUES($1,$3,$4,'TEST-1','Test product'),($2,$3,$5,'TEST-2','Foreign product')", [product, foreignProduct, org, workshop, otherWorkshop]);
  await client.query("INSERT INTO products(id,organization_id,workshop_id,sku,name) VALUES($1,$2,$3,'TEST-3','Fractional test')", [fractional, org, workshop]);
  await client.query("INSERT INTO stock_locations(id,workshop_id,name) VALUES($1,$2,'Foreign location')", [foreignLocation, otherWorkshop]);
  for (const a of actors) {
    await client.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)', [a.userId, a.name, `test-${a.userId}`]);
    await client.query('INSERT INTO user_credentials(user_id,password_hash) VALUES($1,$2)', [a.userId, 'test']);
    await client.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)', [a.userId, org, workshop, a.role]);
    await client.query("INSERT INTO sessions(id,user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')", [a.sessionId, a.userId, org, workshop, randomUUID()]);
  }
  await client.query('COMMIT'); created = true;
  const [admin, manager, mechanic, cashier] = actors;
  await registerInitialStockForSession(admin, { productId: product, locationId: '', quantity: '10', unitCost: '2' });
  const scope = { organizationId: org, workshopId: workshop, userId: admin.userId };
  const inbound = { productId: product, locationId: '', quantity: '5', unitCost: '4', type: 'purchase_receipt' as const, referenceType: 'purchase_line', referenceId: randomUUID(), reason: 'TEST source entry' };
  await dbTx.transaction(tx => applyInventoryMovement(tx, scope, inbound));
  await assert.rejects(dbTx.transaction(tx => applyInventoryMovement(tx, scope, inbound)));
  let row = (await client.query('SELECT quantity_on_hand::text,inventory_value::text,average_unit_cost::text FROM inventory_balances WHERE product_id=$1', [product])).rows[0];
  assert.deepEqual(row, { quantity_on_hand: '15.000', inventory_value: '40.00', average_unit_cost: '2.666667' });
  const adjustment = { productId: product, locationId: '', quantity: '3', direction: 'out' as const, reason: 'Conteo físico', requestId: randomUUID() };
  await registerManualAdjustmentForSession(manager, adjustment);
  await assert.rejects(registerManualAdjustmentForSession(manager, adjustment));
  const history = await client.query("SELECT unit_cost_applied::text,total_cost_applied::text,quantity_before::text,quantity_after::text,created_by,reason FROM inventory_movements WHERE reference_id=$1", [adjustment.requestId]);
  assert.deepEqual(history.rows[0], { unit_cost_applied: '2.666667', total_cost_applied: '8.00', quantity_before: '15.000', quantity_after: '12.000', created_by: manager.userId, reason: 'Conteo físico' });
  await assert.rejects(registerManualAdjustmentForSession(mechanic, { ...adjustment, requestId: randomUUID() }));
  await assert.rejects(registerManualAdjustmentForSession(cashier, { ...adjustment, requestId: randomUUID() }));
  await assert.rejects(registerManualAdjustmentForSession(admin, { ...adjustment, productId: foreignProduct, requestId: randomUUID() }));
  await assert.rejects(registerManualAdjustmentForSession(admin, { ...adjustment, locationId: foreignLocation, requestId: randomUUID() }));
  await assert.rejects(registerManualAdjustmentForSession(admin, { ...adjustment, reason: ' ', requestId: randomUUID() }));
  await assert.rejects(registerManualAdjustmentForSession(admin, { ...adjustment, quantity: '13', requestId: randomUUID() }));
  await assert.rejects(dbTx.transaction(async tx => { await applyInventoryMovement(tx, scope, { ...inbound, referenceId: randomUUID() }); throw new Error('TEST rollback'); }));
  row = (await client.query('SELECT quantity_on_hand::text,inventory_value::text,average_unit_cost::text FROM inventory_balances WHERE product_id=$1', [product])).rows[0];
  assert.deepEqual(row, { quantity_on_hand: '12.000', inventory_value: '32.00', average_unit_cost: '2.666667' });
  await dbTx.transaction(tx => applyInventoryMovement(tx, scope, { productId: product, locationId: '', quantity: '12', type: 'sale', referenceType: 'sale_line', referenceId: randomUUID(), reason: 'TEST sale exit' }));
  row = (await client.query('SELECT quantity_on_hand::text,inventory_value::text,average_unit_cost::text FROM inventory_balances WHERE product_id=$1', [product])).rows[0];
  assert.deepEqual(row, { quantity_on_hand: '0.000', inventory_value: '0.00', average_unit_cost: '0.000000' });
  await registerManualAdjustmentForSession(admin, { ...adjustment, direction: 'in', unitCost: '1', quantity: '10', requestId: randomUUID() });
  const concurrent = await Promise.allSettled([registerManualAdjustmentForSession(admin, { ...adjustment, quantity: '6', requestId: randomUUID() }), registerManualAdjustmentForSession(manager, { ...adjustment, quantity: '6', requestId: randomUUID() })]);
  assert.equal(concurrent.filter(x => x.status === 'fulfilled').length, 1);
  const simultaneousId = randomUUID();
  const retry = await Promise.allSettled([registerManualAdjustmentForSession(admin, { ...adjustment, direction: 'in', quantity: '1', unitCost: '2', requestId: simultaneousId }), registerManualAdjustmentForSession(admin, { ...adjustment, direction: 'in', quantity: '1', unitCost: '2', requestId: simultaneousId })]);
  assert.equal(retry.filter(x => x.status === 'fulfilled').length, 1);
  await registerInitialStockForSession(admin, { productId: fractional, locationId: '', quantity: '3', unitCost: '0.333333' });
  for (let i = 0; i < 3; i++) await registerManualAdjustmentForSession(admin, { productId: fractional, locationId: '', quantity: '1', direction: 'out', reason: 'Consumo de prueba', requestId: randomUUID() });
  const exhausted = (await client.query('SELECT quantity_on_hand::text,inventory_value::text,average_unit_cost::text FROM inventory_balances WHERE product_id=$1', [fractional])).rows[0];
  assert.deepEqual(exhausted, { quantity_on_hand: '0.000', inventory_value: '0.00', average_unit_cost: '0.000000' });
  const totals = (await client.query("SELECT sum(total_cost_applied)::text AS total FROM inventory_movements WHERE product_id=$1 AND movement_type='adjustment_out'", [fractional])).rows[0];
  assert.equal(totals.total, '1.00');
  for (const actor of [mechanic, cashier]) { const view = await listInventoryForSession(actor); assert.ok(view.movements.every(m => !('unitCost' in m) && !('totalCost' in m))); }
  await client.query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [admin.sessionId]);
  await assert.rejects(registerManualAdjustmentForSession(admin, { ...adjustment, requestId: randomUUID() }));
  const docs = await client.query(`SELECT (SELECT count(*) FROM purchases WHERE workshop_id=$1)::int AS purchases,(SELECT count(*) FROM sales WHERE workshop_id=$1)::int AS sales,(SELECT count(*) FROM operating_expenses WHERE workshop_id=$1)::int AS expenses,(SELECT count(*) FROM payments WHERE workshop_id=$1)::int AS payments`, [workshop]);
  assert.deepEqual(docs.rows[0], { purchases: 0, sales: 0, expenses: 0, payments: 0 });
  console.log('Motor real: promedio ponderado, costo histórico, saldo cero, transacciones, duplicados, concurrencia y permisos verificados.');
} finally {
  if (created) {
    await client.query('BEGIN');
    try {
      await client.query('DELETE FROM inventory_movements WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM inventory_balances WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM sessions WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM memberships WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [actors.map(a => a.userId)]);
      await client.query('DELETE FROM products WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM stock_locations WHERE workshop_id IN ($1,$2)', [workshop, otherWorkshop]);
      await client.query('DELETE FROM workshops WHERE organization_id=$1', [org]);
      await client.query('DELETE FROM organizations WHERE id=$1 AND name=$2', [org, 'TEST INVENTORY ENGINE']);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; }
  } else await client.query('ROLLBACK');
  client.release(); await pool.end();
}
