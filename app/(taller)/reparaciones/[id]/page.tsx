import { notFound } from 'next/navigation';
import { requireRoute } from '@/src/auth/route-authorization';
import { getRepair } from '@/src/repairs/service';
import { RepairDetail } from '@/src/screens/RealRepairs';
export default async function Page({params}:{params:Promise<{id:string}>}) { await requireRoute('/reparaciones/example'); const {id}=await params; const order=await getRepair(id); if(!order) notFound(); return <RepairDetail order={order}/>; }
