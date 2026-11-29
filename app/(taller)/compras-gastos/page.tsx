import { requireRoute } from '@/src/auth/route-authorization';
import { listSuppliers } from '@/src/suppliers/service';
import { getPurchaseOptions, listPurchases } from '@/src/purchases/service';
import { SuppliersPage } from '@/src/screens/SuppliersPage';
import { listExpenses } from '@/src/expenses/service';

export default async function Page() {
  await requireRoute('/compras-gastos');
  const [suppliers, options, purchases, expenses] = await Promise.all([listSuppliers(), getPurchaseOptions(), listPurchases(), listExpenses()]);
  return <SuppliersPage suppliers={suppliers} options={options} purchases={purchases} expenses={expenses} />;
}
