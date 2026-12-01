import { notFound } from 'next/navigation';
import { requireRoute } from '@/src/auth/route-authorization';
import { hasPermission } from '@/src/auth/permissions';
import { getRepair, repairMechanics, repairStockOptions } from '@/src/repairs/service';
import { listSuppliers } from '@/src/suppliers/service';
import { RepairTracking } from '@/src/screens/RepairTracking';
export default async function Page({params}:{params:Promise<{id:string}>}) {
  const actor = await requireRoute('/reparaciones/example');
  const {id} = await params;
  const order = await getRepair(id);
  if (!order) notFound();
  const canWrite = hasPermission(actor.role,'repairs:write');
  const canPurchase = hasPermission(actor.role,'purchases:write');
  const [mechanics, stock, suppliers] = await Promise.all([canWrite ? repairMechanics() : [], canWrite ? repairStockOptions() : [], canPurchase ? listSuppliers() : []]);
  return <RepairTracking order={order} canWrite={canWrite} mechanics={mechanics} stock={stock} canPurchase={canPurchase} canReadPrice={hasPermission(actor.role,'repairs:price:read')} canEditPrice={hasPermission(actor.role,'repairs:price:write')} canCollect={hasPermission(actor.role,'payments:write')} canVoidPayment={actor.role==='admin'} canDeliver={hasPermission(actor.role,'repairs:deliver')} suppliers={suppliers.filter(s=>s.active).map(({id,name})=>({id,name}))}/>;
}
