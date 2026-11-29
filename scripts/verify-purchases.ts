import nextEnv from '@next/env';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
nextEnv.loadEnvConfig(process.cwd()); neonConfig.webSocketConstructor = ws;
if (!process.env.DATABASE_URL_UNPOOLED) throw new Error('Falta DATABASE_URL_UNPOOLED');
const { receivePurchaseForSession, listPurchasesForSession, getPurchaseForSession, getPurchaseOptionsForSession } = await import('../src/purchases/service');
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const client = await pool.connect();
const org = randomUUID(), otherOrg = randomUUID(), workshop = randomUUID(), otherWorkshop = randomUUID(), foreignWorkshop = randomUUID(), p1 = randomUUID(), p2 = randomUUID(), foreignProduct = randomUUID(), supplier = randomUUID(), foreignSupplier = randomUUID(), inactiveSupplier = randomUUID(), foreignLocation = randomUUID();
const actor = (organizationId: string, workshopId: string, role: 'admin' | 'workshop_manager' | 'mechanic' | 'cashier') => ({ sessionId: randomUUID(), userId: randomUUID(), name: 'TEST PURCHASE', organizationId, workshopId, role, mustChangePassword: false });
const actors = [actor(org, workshop, 'admin'), actor(org, workshop, 'workshop_manager'), actor(org, workshop, 'mechanic'), actor(org, workshop, 'cashier'), actor(org, otherWorkshop, 'admin'), actor(otherOrg, foreignWorkshop, 'admin')];
let created = false;
try {
  await client.query('BEGIN');
  await client.query("INSERT INTO organizations(id,name) VALUES($1,'TEST PURCHASE'),($2,'TEST PURCHASE OTHER')", [org, otherOrg]);
  await client.query("INSERT INTO workshops(id,organization_id,name) VALUES($1,$4,'TEST A'),($2,$4,'TEST B'),($3,$5,'TEST OTHER')", [workshop, otherWorkshop, foreignWorkshop, org, otherOrg]);
  await client.query("INSERT INTO products(id,organization_id,workshop_id,sku,name) VALUES($1,$4,$5,'TEST-1','Producto A'),($2,$4,$5,'TEST-2','Producto B'),($3,$4,$6,'TEST-3','Producto ajeno')", [p1,p2,foreignProduct,org,workshop,otherWorkshop]);
  await client.query("INSERT INTO suppliers(id,organization_id,name,is_active) VALUES($1,$4,'Proveedor activo',true),($2,$5,'Proveedor ajeno',true),($3,$4,'Proveedor inactivo',false)", [supplier,foreignSupplier,inactiveSupplier,org,otherOrg]);
  await client.query("INSERT INTO stock_locations(id,workshop_id,name,is_default) VALUES($1,$2,'Almacén ajeno',true)", [foreignLocation,otherWorkshop]);
  for (const a of actors) {
    await client.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)', [a.userId,a.name,`test-${a.userId}`]);
    await client.query('INSERT INTO user_credentials(user_id,password_hash) VALUES($1,$2)', [a.userId,'test']);
    await client.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)', [a.userId,a.organizationId,a.workshopId,a.role]);
    await client.query("INSERT INTO sessions(id,user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')", [a.sessionId,a.userId,a.organizationId,a.workshopId,randomUUID()]);
  }
  await client.query('COMMIT'); created = true;
  const [admin, manager, mechanic, cashier, sibling, other] = actors;
  const input = { requestId: randomUUID(), supplierId: supplier, locationId: '', purchasedOn: '2026-11-29', notes: 'Compra temporal', lines: [{productId:p1,quantity:'2.500',unitCost:'3.25'},{productId:p1,quantity:'3',unitCost:'0.10'},{productId:p2,quantity:'1',unitCost:'4.25'}] };
  await assert.rejects(receivePurchaseForSession(mechanic, input)); await assert.rejects(receivePurchaseForSession(cashier, input));
  await assert.rejects(listPurchasesForSession(mechanic)); await assert.rejects(listPurchasesForSession(cashier));
  await assert.rejects(receivePurchaseForSession(admin, {...input, requestId:randomUUID(),supplierId:foreignSupplier}));
  await assert.rejects(receivePurchaseForSession(admin, {...input, requestId:randomUUID(),supplierId:inactiveSupplier}));
  await assert.rejects(receivePurchaseForSession(admin, {...input, requestId:randomUUID(),locationId:foreignLocation}));
  await assert.rejects(receivePurchaseForSession(admin, {...input, requestId:randomUUID(),purchasedOn:'2026-02-30'}));
  await assert.rejects(receivePurchaseForSession(admin, {...input, requestId:randomUUID(),lines:[{productId:p1,quantity:'1',unitCost:'-1'}]}));
  const failedId = randomUUID();
  await assert.rejects(receivePurchaseForSession(admin, {...input, requestId:failedId, lines:[input.lines[0],{productId:foreignProduct,quantity:'1',unitCost:'2'}]}));
  let counts = await client.query(`SELECT (SELECT count(*) FROM purchases WHERE organization_id=$1)::int AS purchases,(SELECT count(*) FROM purchase_lines WHERE organization_id=$1)::int AS lines,(SELECT count(*) FROM inventory_movements WHERE organization_id=$1)::int AS movements,(SELECT count(*) FROM inventory_balances WHERE organization_id=$1)::int AS balances`,[org]);
  assert.deepEqual(counts.rows[0],{purchases:0,lines:0,movements:0,balances:0});
  const race = await Promise.allSettled([receivePurchaseForSession(admin,input),receivePurchaseForSession(manager,input)]);
  assert.equal(race.filter(result=>result.status === 'fulfilled').length,1);
  const history = await listPurchasesForSession(manager); assert.equal(history.length,1); assert.equal(history[0].total,'12.68');
  assert.equal((await listPurchasesForSession(sibling)).length,0); assert.equal((await listPurchasesForSession(other)).length,0);
  await assert.rejects(getPurchaseForSession(sibling,input.requestId)); await assert.rejects(getPurchaseForSession(other,input.requestId));
  const detail = await getPurchaseForSession(admin,input.requestId); assert.equal(detail.lines.length,3); assert.equal(detail.supplierName,'Proveedor activo');
  assert.equal(detail.lines.map(line=>line.total).sort().join(','),'0.30,4.25,8.13'); assert.ok(detail.lines.every(line=>line.location==='Almacén principal'));
  const links = await client.query("SELECT count(*)::int AS n FROM purchase_lines l JOIN inventory_movements m ON m.id=l.inventory_movement_id AND m.reference_type='purchase_line' AND m.reference_id=l.id AND m.movement_type='purchase_receipt' WHERE l.purchase_id=$1",[input.requestId]); assert.equal(links.rows[0].n,3);
  const balance = await client.query('SELECT quantity_on_hand::text,inventory_value::text,average_unit_cost::text FROM inventory_balances WHERE product_id=$1',[p1]);
  assert.deepEqual(balance.rows[0],{quantity_on_hand:'5.500',inventory_value:'8.43',average_unit_cost:'1.532727'});
  const noSupplier = await receivePurchaseForSession(manager,{...input,requestId:randomUUID(),supplierId:'',lines:[{productId:p2,quantity:'1',unitCost:'0'}]}); assert.ok(noSupplier.id);
  const noSupplierDetail = await getPurchaseForSession(admin,noSupplier.id); assert.equal(noSupplierDetail.supplierName,null);
  assert.equal((await getPurchaseOptionsForSession(admin)).items.length,2);
  await client.query('UPDATE sessions SET revoked_at=now() WHERE id=$1',[manager.sessionId]); await assert.rejects(receivePurchaseForSession(manager,{...input,requestId:randomUUID()}));
  await client.query("UPDATE memberships SET role='mechanic' WHERE user_id=$1",[admin.userId]); await assert.rejects(receivePurchaseForSession(admin,{...input,requestId:randomUUID()}));
  counts = await client.query(`SELECT (SELECT count(*) FROM payments WHERE organization_id=$1)::int AS payments,(SELECT count(*) FROM sales WHERE organization_id=$1)::int AS sales,(SELECT count(*) FROM operating_expenses WHERE organization_id=$1)::int AS expenses`,[org]);
  assert.deepEqual(counts.rows[0],{payments:0,sales:0,expenses:0});
  console.log('Compras: recepción atómica, costos, reintentos, concurrencia, permisos y aislamiento verificados en Neon.');
} finally {
  if (created) {
    await client.query('BEGIN');
    try {
      await client.query('DELETE FROM purchase_lines WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM inventory_movements WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM inventory_balances WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM purchases WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM suppliers WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM sessions WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM memberships WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[actors.map(a=>a.userId)]);
      await client.query('DELETE FROM products WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query('DELETE FROM stock_locations WHERE workshop_id IN ($1,$2,$3)',[workshop,otherWorkshop,foreignWorkshop]);
      await client.query('DELETE FROM workshops WHERE organization_id IN ($1,$2)',[org,otherOrg]);
      await client.query("DELETE FROM organizations WHERE id IN ($1,$2) AND name IN ('TEST PURCHASE','TEST PURCHASE OTHER')",[org,otherOrg]);
      await client.query('COMMIT');
    } catch(e) { await client.query('ROLLBACK'); throw e; }
  } else await client.query('ROLLBACK');
  client.release(); await pool.end();
}
