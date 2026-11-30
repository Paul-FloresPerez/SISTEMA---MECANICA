import 'server-only';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { customers, motorcycles, repairOrders, repairStatusHistory, documentSequences, memberships, users } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import { hasPermission } from '../auth/permissions';
import { lockActor } from '../auth/transaction-authorization';
import type { getSession } from '../auth/session';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type RepairInput = { requestId: string; customerId: string; motorcycleId: string; problem: string; mileage: string; mechanicId: string; estimatedDelivery: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validDate(value: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false; const d = new Date(`${value}T00:00:00Z`); return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value; }
function validate(input: RepairInput) {
  if (!input || typeof input !== 'object' || !['requestId','customerId','motorcycleId','problem','mileage','mechanicId','estimatedDelivery'].every(k => typeof input[k as keyof RepairInput] === 'string')) throw new Error('Datos inválidos.');
  if (![input.requestId,input.customerId,input.motorcycleId].every(v => uuid.test(v)) || (input.mechanicId && !uuid.test(input.mechanicId)) || input.problem.trim().length < 5 || input.problem.trim().length > 4000 || (input.mileage && (!/^\d{1,10}$/.test(input.mileage) || Number(input.mileage) > 2147483647)) || (input.estimatedDelivery && !validDate(input.estimatedDelivery))) throw new Error('Comprueba los datos de la orden.');
}
export async function listRepairs() { return listRepairsForSession(await requirePermission('repairs:read')); }
export async function listRepairsForSession(actor: Actor) {
  if (actor.mustChangePassword || !hasPermission(actor.role, 'repairs:read')) throw new Error('Sin autorización.');
  return dbQuery.select({ id: repairOrders.id, code: repairOrders.code, customer: repairOrders.customerNameSnapshot, motorcycle: repairOrders.motorcycleSnapshot, plate: repairOrders.plateSnapshot, problem: repairOrders.reportedProblem, status: repairOrders.status, createdAt: repairOrders.createdAt, estimatedDelivery: repairOrders.estimatedDeliveryDate, mechanic: repairOrders.mechanicName, mileage: repairOrders.mileageAtEntry }).from(repairOrders).where(and(eq(repairOrders.organizationId, actor.organizationId), eq(repairOrders.workshopId, actor.workshopId))).orderBy(desc(repairOrders.createdAt));
}
export async function getRepair(id: string) {
  const actor = await requirePermission('repairs:read');
  if (!uuid.test(id)) return null;
  return (await dbQuery.select({ id: repairOrders.id, code: repairOrders.code, customer: repairOrders.customerNameSnapshot, motorcycle: repairOrders.motorcycleSnapshot, plate: repairOrders.plateSnapshot, problem: repairOrders.reportedProblem, status: repairOrders.status, createdAt: repairOrders.createdAt, estimatedDelivery: repairOrders.estimatedDeliveryDate, mechanic: repairOrders.mechanicName, mileage: repairOrders.mileageAtEntry }).from(repairOrders).where(and(eq(repairOrders.id,id),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).limit(1))[0] ?? null;
}
export async function repairOptions() {
  const actor = await requirePermission('repairs:write');
  const [clientRows, motoRows, mechanicRows] = await Promise.all([
    dbQuery.select({id:customers.id,name:customers.fullName}).from(customers).where(and(eq(customers.organizationId,actor.organizationId),eq(customers.workshopId,actor.workshopId),eq(customers.isActive,true))).orderBy(customers.fullName),
    dbQuery.select({id:motorcycles.id,customerId:motorcycles.customerId,brand:motorcycles.brand,model:motorcycles.model,plate:motorcycles.plate}).from(motorcycles).innerJoin(customers,and(eq(customers.id,motorcycles.customerId),eq(customers.isActive,true))).where(and(eq(motorcycles.organizationId,actor.organizationId),eq(motorcycles.workshopId,actor.workshopId))).orderBy(motorcycles.brand,motorcycles.model),
    dbQuery.select({id:users.id,name:users.fullName}).from(memberships).innerJoin(users,and(eq(users.id,memberships.userId),eq(users.isActive,true))).where(and(eq(memberships.organizationId,actor.organizationId),eq(memberships.workshopId,actor.workshopId),eq(memberships.isActive,true),inArray(memberships.role,['mechanic','workshop_manager']))).orderBy(users.fullName)
  ]);
  return {customers:clientRows,motorcycles:motoRows,mechanics:mechanicRows};
}
export async function createRepair(input: RepairInput) { return createRepairForSession(await requirePermission('repairs:write'),input); }
export async function createRepairForSession(actor: Actor, input: RepairInput) {
  validate(input);
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'repairs:write');
    const [existing] = await tx.select({id:repairOrders.id}).from(repairOrders).where(eq(repairOrders.id,input.requestId)).limit(1);
    if (existing) throw new Error('Esta solicitud ya fue registrada. Revisa el listado.');
    const [vehicle] = await tx.select({customer:customers.fullName,brand:motorcycles.brand,model:motorcycles.model,year:motorcycles.year,plate:motorcycles.plate}).from(motorcycles).innerJoin(customers,and(eq(customers.id,motorcycles.customerId),eq(customers.organizationId,motorcycles.organizationId),eq(customers.workshopId,motorcycles.workshopId),eq(customers.isActive,true))).where(and(eq(motorcycles.id,input.motorcycleId),eq(motorcycles.customerId,input.customerId),eq(motorcycles.organizationId,actor.organizationId),eq(motorcycles.workshopId,actor.workshopId))).for('update', {of:motorcycles});
    if (!vehicle) throw new Error('Cliente o motocicleta no válidos.');
    let mechanic: string | null = null;
    if (input.mechanicId) {
      const [member] = await tx.select({name:users.fullName}).from(memberships).innerJoin(users,and(eq(users.id,memberships.userId),eq(users.isActive,true))).where(and(eq(memberships.userId,input.mechanicId),eq(memberships.organizationId,actor.organizationId),eq(memberships.workshopId,actor.workshopId),eq(memberships.isActive,true),inArray(memberships.role,['mechanic','workshop_manager']))).limit(1);
      if (!member) throw new Error('Mecánico no válido.'); mechanic = member.name;
    }
    const year = Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Lima',year:'numeric'}).format(new Date()));
    const [sequence] = await tx.insert(documentSequences).values({workshopId:actor.workshopId,documentType:'repair',year,lastValue:1}).onConflictDoUpdate({target:[documentSequences.workshopId,documentSequences.documentType,documentSequences.year],set:{lastValue:sql`${documentSequences.lastValue} + 1`,updatedAt:new Date()}}).returning({value:documentSequences.lastValue});
    const code = `ZR-${year}-${String(sequence.value).padStart(3,'0')}`;
    const motorcycle = `${vehicle.brand} ${vehicle.model}${vehicle.year ? ` (${vehicle.year})` : ''}`;
    await tx.insert(repairOrders).values({id:input.requestId,organizationId:actor.organizationId,workshopId:actor.workshopId,customerId:input.customerId,motorcycleId:input.motorcycleId,code,status:'received',customerNameSnapshot:vehicle.customer,motorcycleSnapshot:motorcycle,plateSnapshot:vehicle.plate,reportedProblem:input.problem.trim(),mileageAtEntry:input.mileage ? Number(input.mileage) : null,mechanicName:mechanic,estimatedDeliveryDate:input.estimatedDelivery || null,quotedTotal:null,createdBy:actor.userId});
    await tx.insert(repairStatusHistory).values({repairOrderId:input.requestId,nextStatus:'received',changedBy:actor.userId});
    return {id:input.requestId,code};
  });
}
