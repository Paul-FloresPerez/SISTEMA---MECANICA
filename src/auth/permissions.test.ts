import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { hasPermission } from './permissions';

test('roles grant only their intended permissions', () => {
  assert.equal(hasPermission('admin', 'profitability:read'), true);
  assert.equal(hasPermission('workshop_manager', 'profitability:read'), false);
  assert.equal(hasPermission('workshop_manager', 'repairs:write'), true);
  assert.equal(hasPermission('mechanic', 'repairs:write'), true);
  for (const role of ['admin', 'workshop_manager', 'cashier'] as const) assert.equal(hasPermission(role, 'repairs:price:read'), true);
  for (const role of ['admin', 'workshop_manager'] as const) assert.equal(hasPermission(role, 'repairs:price:write'), true);
  assert.equal(hasPermission('mechanic', 'repairs:price:read'), false);
  assert.equal(hasPermission('mechanic', 'repairs:price:write'), false);
  assert.equal(hasPermission('cashier', 'repairs:price:write'), false);
  assert.equal(hasPermission('mechanic', 'payments:write'), false);
  assert.equal(hasPermission('cashier', 'cash:write'), true);
  assert.equal(hasPermission('cashier', 'repairs:write'), false);
  for (const role of ['admin', 'workshop_manager', 'cashier'] as const) assert.equal(hasPermission(role, 'repairs:deliver'), true);
  assert.equal(hasPermission('mechanic', 'repairs:deliver'), false);
  assert.equal(hasPermission('mechanic', 'customers:write'), true);
  assert.equal(hasPermission('mechanic', 'motorcycles:write'), true);
  assert.equal(hasPermission('cashier', 'inventory:read'), true);
  assert.equal(hasPermission('cashier', 'repairs:read'), true);
  assert.equal(hasPermission('workshop_manager', 'cash:write'), true);
});
