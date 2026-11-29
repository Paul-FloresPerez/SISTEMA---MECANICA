import { requireRoute } from '@/src/auth/route-authorization';
import { listSuppliers } from '@/src/suppliers/service';
import { SuppliersPage } from '@/src/screens/SuppliersPage';

export default async function Page() {
  await requireRoute('/compras-gastos');
  return <SuppliersPage suppliers={await listSuppliers()} />;
}
