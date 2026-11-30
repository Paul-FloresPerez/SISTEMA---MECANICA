import { requireRoute } from '@/src/auth/route-authorization';
import { hasPermission } from '@/src/auth/permissions';
import { listRepairs } from '@/src/repairs/service';
import { RepairsList } from '@/src/screens/RealRepairs';
export default async function Page() { const actor = await requireRoute('/reparaciones'); const orders = await listRepairs(); return <RepairsList orders={orders} canCreate={hasPermission(actor.role,'repairs:write')} canReadPrice={hasPermission(actor.role,'repairs:price:read')}/>; }
