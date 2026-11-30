import { notFound } from 'next/navigation';
import { requireRoute } from '@/src/auth/route-authorization';
import { hasPermission } from '@/src/auth/permissions';
import { getRepair, repairMechanics, repairStockOptions } from '@/src/repairs/service';
import { RepairTracking } from '@/src/screens/RepairTracking';
export default async function Page({params}:{params:Promise<{id:string}>}) {
  const actor = await requireRoute('/reparaciones/example');
  const {id} = await params;
  const order = await getRepair(id);
  if (!order) notFound();
  const canWrite = hasPermission(actor.role,'repairs:write');
  const [mechanics, stock] = canWrite ? await Promise.all([repairMechanics(), repairStockOptions()]) : [[], []];
  return <RepairTracking order={order} canWrite={canWrite} mechanics={mechanics} stock={stock}/>;
}
