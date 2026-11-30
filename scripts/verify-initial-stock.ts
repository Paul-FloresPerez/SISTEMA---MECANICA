import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
nextEnv.loadEnvConfig(process.cwd()); neonConfig.webSocketConstructor = ws;
if (!process.env.DATABASE_URL_UNPOOLED) throw new Error('Falta DATABASE_URL_UNPOOLED');
const { registerInitialStockForSession, listInventoryForSession } = await import('../src/inventory/service');
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const client = await pool.connect();
const org = randomUUID(), workshop = randomUUID(), otherWorkshop = randomUUID(), product = randomUUID(), product2 = randomUUID(), foreignProduct = randomUUID(), foreignLocation = randomUUID(), secondLocation = randomUUID();
const roles = ['admin', 'workshop_manager', 'mechanic', 'cashier'] as const;
const actors = roles.map(role => ({ sessionId: randomUUID(), userId: randomUUID(), name: 'TEST INITIAL STOCK', organizationId: org, workshopId: workshop, role, mustChangePassword: false }));
let created = false;
try {
  await client.query('BEGIN');
  await client.query('INSERT INTO organizations(id,name) VALUES($1,$2)', [org, 'TEST INITIAL STOCK']);
  await client.query('INSERT INTO workshops(id,organization_id,name) VALUES($1,$3,$4),($2,$3,$5)', [workshop, otherWorkshop, org, 'TEST STOCK A', 'TEST STOCK B']);
  await client.query("INSERT INTO products(id,organization_id,workshop_id,sku,name) VALUES($1,$4,$5,'TEST-A','Test A'),($2,$4,$5,'TEST-B','Test B'),($3,$4,$6,'TEST-C','Test C')", [product, product2, foreignProduct, org, workshop, otherWorkshop]);
  await client.query("INSERT INTO stock_locations(id,workshop_id,name) VALUES($1,$2,'Foreign')", [foreignLocation, otherWorkshop]);
  await client.query("INSERT INTO stock_locations(id,workshop_id,name) VALUES($1,$2,'TEST second')", [secondLocation, workshop]);
  for (const a of actors) {
    await client.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)', [a.userId, a.name, `test-${a.userId}`]);
    await client.query('INSERT INTO user_credentials(user_id,password_hash) VALUES($1,$2)', [a.userId, 'test']);
    await client.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)', [a.userId, org, workshop, a.role]);
    await client.query("INSERT INTO sessions(id,user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')", [a.sessionId, a.userId, org, workshop, randomUUID()]);
  }
  await client.query('COMMIT'); created = true;
  const [admin, manager, mechanic, cashier] = actors;
  const input = { productId: product, locationId: '', quantity: '3.333', unitCost: '2.345678' };
  await assert.rejects(registerInitialStockForSession(mechanic, input));
  await assert.rejects(registerInitialStockForSession(cashier, input));
  await assert.rejects(registerInitialStockForSession(admin, { ...input, productId: foreignProduct }));
  await assert.rejects(registerInitialStockForSession(admin, { ...input, locationId: foreignLocation }));
  await assert.rejects(registerInitialStockForSession(admin, { ...input, quantity: '0' }));
  await assert.rejects(registerInitialStockForSession(admin, { ...input, quantity: '99999999999', unitCost: '999999999999' }));
  const results = await Promise.allSettled([registerInitialStockForSession(admin, input), registerInitialStockForSession(manager, input)]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  await assert.rejects(registerInitialStockForSession(admin, input));
  const result = await client.query(`SELECT b.quantity_on_hand::text, b.inventory_value::text, b.average_unit_cost::text, m.reference_type, m.movement_type, m.unit_cost_applied::text, m.total_cost_applied::text, l.is_default FROM inventory_balances b JOIN inventory_movements m ON m.product_id=b.product_id AND m.stock_location_id=b.stock_location_id JOIN stock_locations l ON l.id=b.stock_location_id WHERE b.product_id=$1`, [product]);
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.rows[0], { quantity_on_hand: '3.333', inventory_value: '7.82', average_unit_cost: '2.346235', reference_type: 'initial_stock', movement_type: 'adjustment_in', unit_cost_applied: '2.345678', total_cost_applied: '7.82', is_default: true });
  for (const actor of [mechanic, cashier]) {
    const view = await listInventoryForSession(actor);
    assert.equal(view.movements.length, 1);
    assert.equal('unitCost' in view.movements[0], false); assert.equal('totalCost' in view.movements[0], false);
    assert.equal(view.balances[0].quantity, '3.333');
  }
  assert.equal('unitCost' in (await listInventoryForSession(admin)).movements[0], true);
  await registerInitialStockForSession(manager, { ...input, locationId: secondLocation, quantity: '2', unitCost: '4' });
  await assert.rejects(registerInitialStockForSession(manager, { ...input, locationId: secondLocation }));
  assert.equal((await listInventoryForSession(mechanic)).balances[0].quantity, '5.333');
  await client.query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [admin.sessionId]);
  await assert.rejects(registerInitialStockForSession(admin, { ...input, productId: product2 }));
  await client.query("UPDATE memberships SET role='mechanic' WHERE user_id=$1", [manager.userId]);
  await assert.rejects(registerInitialStockForSession(manager, { ...input, productId: product2 }));
  const counts = await client.query(`SELECT (SELECT count(*) FROM inventory_balances WHERE workshop_id=$1)::int AS balances, (SELECT count(*) FROM inventory_movements WHERE workshop_id=$1)::int AS movements, (SELECT count(*) FROM purchases WHERE workshop_id=$1)::int AS purchases, (SELECT count(*) FROM sales WHERE workshop_id=$1)::int AS sales, (SELECT count(*) FROM operating_expenses WHERE workshop_id=$1)::int AS expenses, (SELECT count(*) FROM payments WHERE workshop_id=$1)::int AS payments`, [workshop]);
  assert.deepEqual(counts.rows[0], { balances: 2, movements: 2, purchases: 0, sales: 0, expenses: 0, payments: 0 });
  console.log('Stock inicial: concurrencia, precisión, aislamiento, revocación, permisos, privacidad y ausencia de compras/pagos verificados.');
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
      await client.query('DELETE FROM organizations WHERE id=$1 AND name=$2', [org, 'TEST INITIAL STOCK']);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; }
  } else await client.query('ROLLBACK');
  client.release(); await pool.end();
}
