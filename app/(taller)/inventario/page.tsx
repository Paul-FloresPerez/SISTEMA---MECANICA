import { requireRoute } from '@/src/auth/route-authorization';
import { hasPermission } from '@/src/auth/permissions';
import { listCatalog } from '@/src/catalog/service';
import { InventoryPage } from '@/src/screens/InventoryPage';

export default async function Page() {
  const session = await requireRoute('/inventario');
  const { items, categories } = await listCatalog();
  return <InventoryPage products={items} categories={categories} canWrite={hasPermission(session.role, 'inventory:write')} canSeePrice={session.role !== 'mechanic'} />;
}
