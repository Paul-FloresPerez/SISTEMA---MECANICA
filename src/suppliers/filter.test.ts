import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { filterSuppliers, type SupplierView } from './filter';
const suppliers: SupplierView[] = [
  { id: 'a', name: 'Repuestos Lima', taxId: '20123456789', contactName: 'Ana', phone: '999111222', email: 'ventas@example.test', active: true },
  { id: 'b', name: 'Taller Norte', taxId: null, contactName: null, phone: null, email: null, active: false },
];
test('supplier search handles status, case and optional fields', () => {
  assert.deepEqual(filterSuppliers(suppliers, ' LIMA ', 'active').map(item => item.id), ['a']);
  assert.deepEqual(filterSuppliers(suppliers, '4567', 'active').map(item => item.id), ['a']);
  assert.deepEqual(filterSuppliers(suppliers, 'ventas@', 'all').map(item => item.id), ['a']);
  assert.deepEqual(filterSuppliers(suppliers, 'norte', 'inactive').map(item => item.id), ['b']);
  assert.equal(filterSuppliers(suppliers, 'norte', 'active').length, 0);
});
