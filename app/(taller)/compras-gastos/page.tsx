import { requireRoute } from '@/src/auth/route-authorization';
import { listSuppliers } from '@/src/suppliers/service';
import { getPurchaseOptions, listPurchases } from '@/src/purchases/service';
import { SuppliersPage } from '@/src/screens/SuppliersPage';

export default async function Page() {
  await requireRoute('/compras-gastos');
  const [suppliers, options, purchases] = await Promise.all([listSuppliers(), getPurchaseOptions(), listPurchases()]);
  return <SuppliersPage suppliers={suppliers} options={options} purchases={purchases} />;
}
