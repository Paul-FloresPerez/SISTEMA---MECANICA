import { requireRoute } from '@/src/auth/route-authorization';
import { hasPermission } from '@/src/auth/permissions';
import { listCatalog } from '@/src/catalog/service';
import { listInventory } from '@/src/inventory/service';
import { InventoryPage } from '@/src/screens/InventoryPage';

export default async function Page() {
  const session = await requireRoute('/inventario');
  const [{ items, categories }, inventory] = await Promise.all([listCatalog(), listInventory()]);
  const quantities = new Map(inventory.balances.map(balance => [balance.productId, balance.quantity]));
  return <InventoryPage products={items.map(item => ({ ...item, stock: quantities.get(item.id) ?? '0.000' }))} categories={categories} locations={inventory.locations} movements={inventory.movements} canWrite={hasPermission(session.role, 'inventory:write')} canSeePrice={session.role !== 'mechanic'} canSeeCosts={session.role === 'admin' || session.role === 'workshop_manager'} />;
}
