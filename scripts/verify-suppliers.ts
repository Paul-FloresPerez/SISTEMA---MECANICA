import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
nextEnv.loadEnvConfig(process.cwd()); neonConfig.webSocketConstructor = ws;
if (!process.env.DATABASE_URL_UNPOOLED) throw new Error('Falta DATABASE_URL_UNPOOLED');
const { listSuppliersForSession, saveSupplierForSession, setSupplierActiveForSession } = await import('../src/suppliers/service');
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const client = await pool.connect();
const org = randomUUID(), otherOrg = randomUUID(), workshop = randomUUID(), siblingWorkshop = randomUUID(), otherWorkshop = randomUUID();
const actor = (organizationId: string, workshopId: string, role: 'admin' | 'workshop_manager' | 'mechanic' | 'cashier') => ({ sessionId: randomUUID(), userId: randomUUID(), name: 'TEST SUPPLIERS', organizationId, workshopId, role, mustChangePassword: false });
const actors = [actor(org, workshop, 'admin'), actor(org, workshop, 'workshop_manager'), actor(org, workshop, 'mechanic'), actor(org, workshop, 'cashier'), actor(org, siblingWorkshop, 'workshop_manager'), actor(otherOrg, otherWorkshop, 'admin')];
let created = false;
try {
  await client.query('BEGIN');
  await client.query("INSERT INTO organizations(id,name) VALUES($1,'TEST SUPPLIERS'),($2,'TEST SUPPLIERS OTHER')", [org, otherOrg]);
  await client.query("INSERT INTO workshops(id,organization_id,name) VALUES($1,$4,'TEST A'),($2,$4,'TEST SIBLING'),($3,$5,'TEST OTHER')", [workshop, siblingWorkshop, otherWorkshop, org, otherOrg]);
  for (const a of actors) {
    await client.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)', [a.userId, a.name, `test-${a.userId}`]);
    await client.query('INSERT INTO user_credentials(user_id,password_hash) VALUES($1,$2)', [a.userId, 'test']);
    await client.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)', [a.userId, a.organizationId, a.workshopId, a.role]);
    await client.query("INSERT INTO sessions(id,user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')", [a.sessionId, a.userId, a.organizationId, a.workshopId, randomUUID()]);
  }
  await client.query('COMMIT'); created = true;
  const [admin, manager, mechanic, cashier, sibling, other] = actors;
  const values = { name: '  Proveedor prueba ', taxId: '2012-345 6789', contactName: 'Ana', phone: '987654321', email: 'TEST@example.com' };
  const saved = await saveSupplierForSession(admin, values);
  let list = await listSuppliersForSession(manager);
  assert.equal(list.length, 1); assert.equal(list[0].name, 'Proveedor prueba'); assert.equal(list[0].taxId, '20123456789'); assert.equal(list[0].email, 'test@example.com');
  assert.equal((await listSuppliersForSession(sibling)).length, 1);
  assert.equal((await listSuppliersForSession(other)).length, 0);
  await assert.rejects(listSuppliersForSession(mechanic)); await assert.rejects(listSuppliersForSession(cashier));
  await assert.rejects(saveSupplierForSession(mechanic, { ...values, taxId: 'other' }));
  await assert.rejects(saveSupplierForSession(cashier, { ...values, taxId: 'other' }));
  await assert.rejects(saveSupplierForSession(manager, { ...values, taxId: '20123456789' }));
  await assert.rejects(saveSupplierForSession(other, { ...values, id: saved.id, taxId: '' }));
  await assert.rejects(setSupplierActiveForSession(other, saved.id, false));
  await saveSupplierForSession(other, values);
  await saveSupplierForSession(manager, { ...values, taxId: '', name: 'Sin documento A' });
  await saveSupplierForSession(manager, { ...values, taxId: '', name: 'Sin documento B' });
  await saveSupplierForSession(manager, { ...values, id: saved.id, name: 'Editado' });
  await setSupplierActiveForSession(manager, saved.id, false);
  list = await listSuppliersForSession(admin); assert.equal(list.find(item => item.id === saved.id)?.active, false);
  await setSupplierActiveForSession(manager, saved.id, true);
  assert.equal((await listSuppliersForSession(admin)).find(item => item.id === saved.id)?.name, 'Editado');
  await assert.rejects(saveSupplierForSession(manager, { ...values, taxId: 'NEW', email: 'incorrecto' }));
  await assert.rejects(saveSupplierForSession(manager, { ...values, taxId: '---' }));
  const race = await Promise.allSettled([saveSupplierForSession(admin, { ...values, taxId: 'AB-123' }), saveSupplierForSession(manager, { ...values, taxId: 'ab 123' })]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
  await client.query('UPDATE sessions SET revoked_at=now() WHERE id=$1', [manager.sessionId]);
  await assert.rejects(setSupplierActiveForSession(manager, saved.id, false));
  await client.query("UPDATE memberships SET role='mechanic' WHERE user_id=$1", [admin.userId]);
  await assert.rejects(saveSupplierForSession(admin, { ...values, taxId: 'unique' }));
  const counts = await client.query(`SELECT (SELECT count(*) FROM purchases WHERE organization_id=$1)::int AS purchases, (SELECT count(*) FROM payments WHERE organization_id=$1)::int AS payments, (SELECT count(*) FROM operating_expenses WHERE organization_id=$1)::int AS expenses, (SELECT count(*) FROM inventory_movements WHERE organization_id=$1)::int AS movements`, [org]);
  assert.deepEqual(counts.rows[0], { purchases: 0, payments: 0, expenses: 0, movements: 0 });
  console.log('Proveedores: persistencia, documentos, concurrencia, roles, sesiones y aislamiento por organización verificados en Neon.');
} finally {
  if (created) {
    await client.query('BEGIN');
    try {
      await client.query('DELETE FROM suppliers WHERE organization_id IN ($1,$2)', [org, otherOrg]);
      await client.query('DELETE FROM sessions WHERE organization_id IN ($1,$2)', [org, otherOrg]);
      await client.query('DELETE FROM memberships WHERE organization_id IN ($1,$2)', [org, otherOrg]);
      await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [actors.map(a => a.userId)]);
      await client.query('DELETE FROM workshops WHERE organization_id IN ($1,$2)', [org, otherOrg]);
      await client.query("DELETE FROM organizations WHERE id IN ($1,$2) AND name IN ('TEST SUPPLIERS','TEST SUPPLIERS OTHER')", [org, otherOrg]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
  } else await client.query('ROLLBACK');
  client.release(); await pool.end();
}
