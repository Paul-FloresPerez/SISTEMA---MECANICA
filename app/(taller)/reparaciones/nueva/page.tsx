import { requireRoute } from '@/src/auth/route-authorization';
import { repairOptions } from '@/src/repairs/service';
import { NewRepair } from '@/src/screens/RealRepairs';
export default async function Page() { await requireRoute('/reparaciones/nueva'); return <NewRepair options={await repairOptions()}/>; }
