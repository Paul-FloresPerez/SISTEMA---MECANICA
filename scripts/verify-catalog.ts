import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

nextEnv.loadEnvConfig(process.cwd());
if (!process.env.DATABASE_URL_UNPOOLED) throw new Error('Falta DATABASE_URL_UNPOOLED');
neonConfig.webSocketConstructor = ws;
const { listCatalogForSession, saveProductForSession, saveCategoryForSession } = await import('../src/catalog/service');
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const client = await pool.connect();
const org = randomUUID(), first = randomUUID(), second = randomUUID();
const actor = (workshopId: string, role: 'admin' | 'workshop_manager' | 'mechanic' | 'cashier') => ({ sessionId: randomUUID(), userId: randomUUID(), name: 'TEST CATALOG', organizationId: org, workshopId, role, mustChangePassword: false });
const admin = actor(first, 'admin'), manager = actor(first, 'workshop_manager'), mechanic = actor(first, 'mechanic'), cashier = actor(first, 'cashier'), other = actor(second, 'admin');
let created = false;
try {
  await client.query('BEGIN');
  await client.query('INSERT INTO organizations(id,name) VALUES($1,$2)', [org, 'TEST CATALOG']);
  await client.query('INSERT INTO workshops(id,organization_id,name) VALUES($1,$3,$4),($2,$3,$5)', [first, second, org, 'TEST CATALOG A', 'TEST CATALOG B']);
  await client.query('COMMIT'); created = true;
  const cat = await saveCategoryForSession(admin, { name: ' Frenos ', active: true });
  const foreign = await saveCategoryForSession(other, { name: 'Frenos', active: true });
  await assert.rejects(saveCategoryForSession(admin, { name: 'frenos', active: true }));
  const input = { sku: 'zr-test-1', name: 'Repuesto de prueba', brand: 'Marca', categoryId: cat.id, salePrice: '98765.43', minStock: '2.500', active: true };
  const product = await saveProductForSession(admin, input);
  await assert.rejects(saveProductForSession(manager, { ...input, sku: ' ZR-TEST-1 ' }));
  await saveProductForSession(other, { ...input, categoryId: foreign.id });
  await assert.rejects(saveProductForSession(admin, { ...input, sku: 'OTHER', categoryId: foreign.id }));
  await assert.rejects(saveProductForSession(mechanic, { ...input, sku: 'MECH' }));
  await assert.rejects(saveProductForSession(cashier, { ...input, sku: 'CASH' }));
  await assert.rejects(saveCategoryForSession(mechanic, { name: 'No permitido', active: true }));
  await assert.rejects(saveCategoryForSession(cashier, { name: 'No permitido', active: true }));
  await assert.rejects(saveProductForSession(other, { ...input, id: product.id, categoryId: foreign.id }));
  await assert.rejects(saveCategoryForSession(other, { id: cat.id, name: 'Ajena', active: false }));
  const mechanicCatalog = await listCatalogForSession(mechanic);
  assert.equal(mechanicCatalog.items.length, 1);
  assert.equal('salePrice' in mechanicCatalog.items[0], false);
  assert.equal(mechanicCatalog.categories.length, 1);
  const cashCatalog = await listCatalogForSession(cashier);
  assert.equal('salePrice' in cashCatalog.items[0] && cashCatalog.items[0].salePrice, '98765.43');
  await saveCategoryForSession(manager, { id: cat.id, name: 'Frenos editados', active: false });
  await saveProductForSession(manager, { ...input, id: product.id, name: 'Repuesto editado', active: false });
  await assert.rejects(saveProductForSession(manager, { ...input, sku: 'NEW', categoryId: cat.id }));
  await saveCategoryForSession(manager, { id: cat.id, name: 'Frenos editados', active: true });
  await saveProductForSession(manager, { ...input, id: product.id, name: 'Repuesto editado', active: true });
  const changed = await listCatalogForSession(admin);
  assert.equal(changed.items[0].name, 'Repuesto editado');
  assert.equal(changed.items[0].active, true);
  assert.equal(changed.categories[0].name, 'Frenos editados');
  const race = await Promise.allSettled([saveProductForSession(admin, { ...input, sku: 'DUPLICATE' }), saveProductForSession(manager, { ...input, sku: 'duplicate' })]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  const stock = await client.query('SELECT (SELECT count(*) FROM inventory_balances WHERE workshop_id=$1)::int AS balances, (SELECT count(*) FROM inventory_movements WHERE workshop_id=$1)::int AS movements', [first]);
  assert.equal(stock.rows[0].balances, 0); assert.equal(stock.rows[0].movements, 0);
  console.log('Catálogo: permisos, aislamiento, duplicados concurrentes, edición, estados, categorías y ausencia de existencias verificados en PostgreSQL.');
} finally {
  if (created) {
    await client.query('BEGIN');
    try {
      await client.query('DELETE FROM products WHERE workshop_id IN ($1,$2) AND organization_id=$3', [first, second, org]);
      await client.query('DELETE FROM product_categories WHERE workshop_id IN ($1,$2)', [first, second]);
      await client.query('DELETE FROM workshops WHERE id IN ($1,$2) AND organization_id=$3', [first, second, org]);
      await client.query('DELETE FROM organizations WHERE id=$1 AND name=$2', [org, 'TEST CATALOG']);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
  } else await client.query('ROLLBACK');
  client.release(); await pool.end();
}
