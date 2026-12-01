import 'server-only';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { dbQuery, dbTx } from '../db/client';
import { customers, motorcycles, repairOrders, repairStatusHistory, documentSequences, memberships, users, auditLogs, repairLines, inventoryBalances, inventoryMovements, products, stockLocations, purchaseLines, purchases, purchaseReturns, purchaseReturnLines, repairExpenses, payments, paymentAllocations } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import { hasPermission } from '../auth/permissions';
import { lockActor } from '../auth/transaction-authorization';
import { applyInventoryMovement, reverseRepairConsumption } from '../inventory/engine';
import { voidPaymentInTransaction } from '../payments/void';
import type { getSession } from '../auth/session';
import { allowedTransitions, repairStatuses, type OperationalStatus } from './policy';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type RepairInput = { requestId: string; customerId: string; motorcycleId: string; problem: string; mileage: string; mechanicId: string; estimatedDelivery: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validDate(value: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false; const d = new Date(`${value}T00:00:00Z`); return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value; }
function validate(input: RepairInput) {
  if (!input || typeof input !== 'object' || !['requestId','customerId','motorcycleId','problem','mileage','mechanicId','estimatedDelivery'].every(k => typeof input[k as keyof RepairInput] === 'string')) throw new Error('Datos inválidos.');
  if (![input.requestId,input.customerId,input.motorcycleId].every(v => uuid.test(v)) || (input.mechanicId && !uuid.test(input.mechanicId)) || input.problem.trim().length < 5 || input.problem.trim().length > 4000 || (input.mileage && (!/^\d{1,10}$/.test(input.mileage) || Number(input.mileage) > 2147483647)) || (input.estimatedDelivery && !validDate(input.estimatedDelivery))) throw new Error('Comprueba los datos de la orden.');
}
const receivedExpression = sql<string>`coalesce((select sum(a.amount) from payment_allocations a join payments p on p.id=a.payment_id where a.repair_order_id=repair_orders.id and p.organization_id=repair_orders.organization_id and p.workshop_id=repair_orders.workshop_id and p.direction='inbound' and p.status='confirmed'),0)::text`;
const refundedExpression = sql<string>`coalesce((select sum(a.amount) from payment_allocations a join payments p on p.id=a.payment_id where a.repair_order_id=repair_orders.id and p.organization_id=repair_orders.organization_id and p.workshop_id=repair_orders.workshop_id and p.direction='outbound' and p.status='confirmed'),0)::text`;
const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
function cents(value:string) { const [whole,fraction='']=value.split('.'); return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0')); }
function formatCents(value:bigint) { return `${value/100n}.${(value%100n).toString().padStart(2,'0')}`; }
function withFinancials<T extends {quotedTotal?:string|null; received?:string; refunded?:string; status?:string}>(row:T): T & {grossReceived?:string; refunded?:string; balance?:string|null; financialStatus?:string} {
  if (!('quotedTotal' in row)) return row;
  const gross=cents(row.received ?? '0'), refunded=cents(row.refunded ?? '0'), paid=gross-refunded, price=row.quotedTotal==null ? null : cents(row.quotedTotal);
  const balance=row.status==='cancelled' ? '0.00' : price===null ? null : formatCents(price-paid);
  const financialStatus=row.status==='cancelled' ? 'cancelled' : price===null ? 'undefined' : price===0n ? 'free' : paid===0n ? 'pending' : paid<price ? 'partial' : 'paid';
  return {...row,grossReceived:formatCents(gross),refunded:formatCents(refunded),received:formatCents(paid),balance,financialStatus};
}
type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
async function confirmedRepairReceipts(tx:Tx,actor:Actor,orderId:string) {
  const [result]=await tx.select({gross:sql<string>`coalesce(sum(case when ${payments.direction} = 'inbound' then ${paymentAllocations.amount} else 0 end),0)::text`,refunded:sql<string>`coalesce(sum(case when ${payments.direction} = 'outbound' then ${paymentAllocations.amount} else 0 end),0)::text`}).from(paymentAllocations).innerJoin(payments,eq(payments.id,paymentAllocations.paymentId)).where(and(eq(paymentAllocations.repairOrderId,orderId),eq(payments.organizationId,actor.organizationId),eq(payments.workshopId,actor.workshopId),eq(payments.status,'confirmed')));
  const net=cents(result.gross)-cents(result.refunded);
  if(net<0n) throw new Error('Los importes de la orden son inconsistentes.');
  return net;
}
export async function listRepairs() { return listRepairsForSession(await requirePermission('repairs:read')); }
export async function listRepairsForSession(actor: Actor) {
  if (actor.mustChangePassword || !hasPermission(actor.role, 'repairs:read')) throw new Error('Sin autorización.');
  const rows = await dbQuery.select({ id: repairOrders.id, code: repairOrders.code, customer: repairOrders.customerNameSnapshot, motorcycle: repairOrders.motorcycleSnapshot, plate: repairOrders.plateSnapshot, problem: repairOrders.reportedProblem, status: repairOrders.status, createdAt: repairOrders.createdAt, estimatedDelivery: repairOrders.estimatedDeliveryDate, mechanic: repairOrders.mechanicName, mileage: repairOrders.mileageAtEntry, ...(hasPermission(actor.role,'repairs:price:read') ? {quotedTotal:repairOrders.quotedTotal,received:receivedExpression,refunded:refundedExpression} : {}) }).from(repairOrders).where(and(eq(repairOrders.organizationId, actor.organizationId), eq(repairOrders.workshopId, actor.workshopId))).orderBy(desc(repairOrders.createdAt));
  return rows.map(withFinancials);
}
export async function getRepair(id: string) {
  const actor = await requirePermission('repairs:read');
  if (!uuid.test(id)) return null;
  const [order] = await dbQuery.select({ id: repairOrders.id, code: repairOrders.code, customer: repairOrders.customerNameSnapshot, motorcycle: repairOrders.motorcycleSnapshot, plate: repairOrders.plateSnapshot, problem: repairOrders.reportedProblem, status: repairOrders.status, createdAt: repairOrders.createdAt, estimatedDelivery: repairOrders.estimatedDeliveryDate, mechanic: repairOrders.mechanicName, mileage: repairOrders.mileageAtEntry, diagnosis: repairOrders.diagnosisNotes, deliveredAt: repairOrders.deliveredAt, cancelledAt:repairOrders.cancelledAt, cancellationReason:repairOrders.cancellationReason, revision: repairOrders.revision, ...(hasPermission(actor.role,'repairs:price:read') ? {quotedTotal:repairOrders.quotedTotal,received:receivedExpression,refunded:refundedExpression} : {}) }).from(repairOrders).where(and(eq(repairOrders.id,id),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).limit(1);
  if (!order) return null;
  const history = await dbQuery.select({id:repairStatusHistory.id, previousStatus:repairStatusHistory.previousStatus, nextStatus:repairStatusHistory.nextStatus, note:repairStatusHistory.note, createdAt:repairStatusHistory.createdAt, actor:users.fullName}).from(repairStatusHistory).leftJoin(users,eq(users.id,repairStatusHistory.changedBy)).where(eq(repairStatusHistory.repairOrderId,order.id)).orderBy(desc(repairStatusHistory.createdAt),desc(repairStatusHistory.id));
  const parts = await listRepairPartsForSession(actor, order.id);
  const directParts = await listDirectRepairPartsForSession(actor,order.id);
  const otherCosts=actor.role==='admin' ? await dbQuery.select({id:repairExpenses.id,description:repairExpenses.description,amount:repairExpenses.amount}).from(repairExpenses).where(and(eq(repairExpenses.repairOrderId,order.id),eq(repairExpenses.organizationId,actor.organizationId),eq(repairExpenses.workshopId,actor.workshopId),isNull(repairExpenses.purchaseLineId))) : undefined;
  const voidActor=alias(users,'void_actor');
  const paymentHistory = hasPermission(actor.role,'payments:read') ? await dbQuery.select({id:payments.id,amount:paymentAllocations.amount,direction:payments.direction,method:payments.method,status:payments.status,paidOn:sql<string>`to_char(${payments.paidAt} at time zone 'America/Lima','YYYY-MM-DD')`,reference:payments.externalReference,notes:payments.note,actor:users.fullName,voidReason:sql<string|null>`${auditLogs.metadata}->>'reason'`,voidedAt:sql<string|null>`to_char(${auditLogs.createdAt} at time zone 'America/Lima','YYYY-MM-DD HH24:MI')`,voidedBy:voidActor.fullName}).from(paymentAllocations).innerJoin(payments,eq(payments.id,paymentAllocations.paymentId)).leftJoin(users,eq(users.id,payments.createdBy)).leftJoin(auditLogs,and(eq(auditLogs.entityId,payments.id),eq(auditLogs.entityType,'payment'),eq(auditLogs.action,'payment.voided'),eq(auditLogs.organizationId,actor.organizationId),eq(auditLogs.workshopId,actor.workshopId))).leftJoin(voidActor,eq(voidActor.id,auditLogs.actorUserId)).where(and(eq(paymentAllocations.repairOrderId,order.id),eq(payments.organizationId,actor.organizationId),eq(payments.workshopId,actor.workshopId),inArray(payments.status,['confirmed','voided']))).orderBy(desc(payments.paidAt),desc(payments.createdAt)) : undefined;
  return { ...withFinancials(order), history, parts, directParts, ...(otherCosts ? {otherCosts} : {}), ...(paymentHistory ? {paymentHistory} : {}) };
}
export async function repairMechanics() {
  const actor = await requirePermission('repairs:write');
  return dbQuery.select({id:users.id,name:users.fullName}).from(memberships).innerJoin(users,and(eq(users.id,memberships.userId),eq(users.isActive,true))).where(and(eq(memberships.organizationId,actor.organizationId),eq(memberships.workshopId,actor.workshopId),eq(memberships.isActive,true),inArray(memberships.role,['admin','mechanic','workshop_manager']))).orderBy(users.fullName);
}
export async function repairOptions() {
  const actor = await requirePermission('repairs:write');
  const [clientRows, motoRows, mechanicRows] = await Promise.all([
    dbQuery.select({id:customers.id,name:customers.fullName}).from(customers).where(and(eq(customers.organizationId,actor.organizationId),eq(customers.workshopId,actor.workshopId),eq(customers.isActive,true))).orderBy(customers.fullName),
    dbQuery.select({id:motorcycles.id,customerId:motorcycles.customerId,brand:motorcycles.brand,model:motorcycles.model,plate:motorcycles.plate}).from(motorcycles).innerJoin(customers,and(eq(customers.id,motorcycles.customerId),eq(customers.isActive,true))).where(and(eq(motorcycles.organizationId,actor.organizationId),eq(motorcycles.workshopId,actor.workshopId))).orderBy(motorcycles.brand,motorcycles.model),
    dbQuery.select({id:users.id,name:users.fullName}).from(memberships).innerJoin(users,and(eq(users.id,memberships.userId),eq(users.isActive,true))).where(and(eq(memberships.organizationId,actor.organizationId),eq(memberships.workshopId,actor.workshopId),eq(memberships.isActive,true),inArray(memberships.role,['admin','mechanic','workshop_manager']))).orderBy(users.fullName)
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
      const [member] = await tx.select({name:users.fullName}).from(memberships).innerJoin(users,and(eq(users.id,memberships.userId),eq(users.isActive,true))).where(and(eq(memberships.userId,input.mechanicId),eq(memberships.organizationId,actor.organizationId),eq(memberships.workshopId,actor.workshopId),eq(memberships.isActive,true),inArray(memberships.role,['admin','mechanic','workshop_manager']))).limit(1);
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

export type RepairUpdate = { id: string; revision: number; diagnosis: string; mechanicId: string; estimatedDelivery: string; status: string; note: string };
export async function updateRepair(input: RepairUpdate) { return updateRepairForSession(await requirePermission('repairs:write'), input); }
export async function updateRepairForSession(actor: Actor, input: RepairUpdate) {
  if (!input || typeof input !== 'object' || typeof input.id !== 'string' || !uuid.test(input.id) || !Number.isSafeInteger(input.revision) || input.revision < 0 || !['diagnosis','mechanicId','estimatedDelivery','status','note'].every(k => typeof input[k as keyof RepairUpdate] === 'string')) throw new Error('Datos inválidos.');
  if (input.diagnosis.trim().length > 4000 || input.note.trim().length > 2000 || (input.mechanicId !== 'keep' && input.mechanicId !== '' && !uuid.test(input.mechanicId)) || (input.estimatedDelivery && !validDate(input.estimatedDelivery)) || !repairStatuses.includes(input.status as OperationalStatus)) throw new Error('Comprueba los datos del seguimiento.');
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'repairs:write');
    const [order] = await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision,diagnosis:repairOrders.diagnosisNotes,mechanic:repairOrders.mechanicName,estimatedDelivery:repairOrders.estimatedDeliveryDate}).from(repairOrders).where(and(eq(repairOrders.id,input.id),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if (!order) throw new Error('Orden no encontrada.');
    if (order.revision !== input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if (!repairStatuses.includes(order.status as OperationalStatus)) throw new Error('La orden no admite modificaciones.');
    const changingStatus = input.status !== order.status;
    if (changingStatus && !allowedTransitions(order.status).includes(input.status as OperationalStatus)) throw new Error('Transición de estado no permitida.');
    if (order.status === 'ready' && input.status === 'in_progress' && !input.note.trim()) throw new Error('Indica el motivo para regresar a En proceso.');
    let mechanic = input.mechanicId === 'keep' ? order.mechanic : null;
    if (input.mechanicId && input.mechanicId !== 'keep') {
      const [member] = await tx.select({name:users.fullName}).from(memberships).innerJoin(users,and(eq(users.id,memberships.userId),eq(users.isActive,true))).where(and(eq(memberships.userId,input.mechanicId),eq(memberships.organizationId,actor.organizationId),eq(memberships.workshopId,actor.workshopId),eq(memberships.isActive,true),inArray(memberships.role,['admin','mechanic','workshop_manager']))).limit(1);
      if (!member) throw new Error('Mecánico no válido.');
      mechanic = member.name;
    }
    const diagnosis = input.diagnosis.trim() || null, estimatedDelivery = input.estimatedDelivery || null, note = input.note.trim() || null;
    const changed = changingStatus || diagnosis !== order.diagnosis || mechanic !== order.mechanic || estimatedDelivery !== order.estimatedDelivery;
    if (!changed && !note) throw new Error('No hay cambios para guardar.');
    await tx.update(repairOrders).set({status:input.status as OperationalStatus,diagnosisNotes:diagnosis,mechanicName:mechanic,estimatedDeliveryDate:estimatedDelivery,revision:order.revision+1,updatedAt:new Date()}).where(and(eq(repairOrders.id,order.id),eq(repairOrders.revision,order.revision)));
    await tx.insert(repairStatusHistory).values({repairOrderId:order.id,previousStatus:order.status,nextStatus:input.status as OperationalStatus,note,changedBy:actor.userId});
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.updated',entityType:'repair_order',entityId:order.id,metadata:{previousStatus:order.status,nextStatus:input.status,changes:{diagnosis:diagnosis !== order.diagnosis,mechanic:mechanic !== order.mechanic,estimatedDelivery:estimatedDelivery !== order.estimatedDelivery},note}});
    return {revision:order.revision+1};
  });
}

export type RepairPartInput = { requestId:string; orderId:string; revision:number; source:'inventory'|'customer'; productId:string; locationId:string; description:string; quantity:string; notes:string };
const partQuantity = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
export async function listRepairPartsForSession(actor:Actor, orderId:string) {
  if (actor.mustChangePassword || !hasPermission(actor.role,'repairs:read') || !uuid.test(orderId)) throw new Error('Sin autorización.');
  const reversalActor=alias(users,'part_reversal_actor');
  const base = { reversedAt:auditLogs.createdAt, reversalReason:sql<string|null>`${auditLogs.metadata}->>'reason'`, reversedBy:reversalActor.fullName, id:repairLines.id, source:repairLines.source, name:repairLines.nameSnapshot, sku:repairLines.skuSnapshot, quantity:repairLines.quantity, notes:repairLines.notes, createdAt:repairLines.createdAt, location:stockLocations.name };
  const scope = and(eq(repairOrders.id,orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId));
  const makeQuery = (withCosts:boolean) => dbQuery.select(withCosts ? {...base, unitCost:inventoryMovements.unitCostApplied, totalCost:inventoryMovements.totalCostApplied, activeCost:sql<string|null>`case when ${auditLogs.id} is not null then '0.00' else ${inventoryMovements.totalCostApplied}::text end`} : base).from(repairLines).innerJoin(repairOrders,eq(repairOrders.id,repairLines.repairOrderId)).leftJoin(inventoryMovements,and(eq(inventoryMovements.id,repairLines.inventoryMovementId),eq(inventoryMovements.organizationId,actor.organizationId),eq(inventoryMovements.workshopId,actor.workshopId))).leftJoin(stockLocations,eq(stockLocations.id,inventoryMovements.stockLocationId)).leftJoin(auditLogs,and(eq(auditLogs.entityId,repairLines.id),eq(auditLogs.entityType,'repair_line'),eq(auditLogs.action,'repair.part_reversed'),eq(auditLogs.organizationId,actor.organizationId),eq(auditLogs.workshopId,actor.workshopId))).leftJoin(reversalActor,eq(reversalActor.id,auditLogs.actorUserId)).where(scope).orderBy(desc(repairLines.createdAt));
  return makeQuery(actor.role === 'admin' || actor.role === 'workshop_manager');
}
export async function repairStockOptions() {
  const actor=await requirePermission('repairs:write');
  return dbQuery.select({productId:products.id, name:products.name, sku:products.sku, locationId:stockLocations.id, location:stockLocations.name, quantity:inventoryBalances.quantityOnHand}).from(inventoryBalances).innerJoin(products,and(eq(products.id,inventoryBalances.productId),eq(products.organizationId,actor.organizationId),eq(products.workshopId,actor.workshopId),eq(products.isActive,true))).innerJoin(stockLocations,and(eq(stockLocations.id,inventoryBalances.stockLocationId),eq(stockLocations.workshopId,actor.workshopId),eq(stockLocations.isActive,true))).where(and(eq(inventoryBalances.organizationId,actor.organizationId),eq(inventoryBalances.workshopId,actor.workshopId),sql`${inventoryBalances.quantityOnHand} > 0`)).orderBy(products.name,stockLocations.name);
}
export async function addRepairPart(input:RepairPartInput) { return addRepairPartForSession(await requirePermission('repairs:write'),input); }
export async function addRepairPartForSession(actor:Actor,input:RepairPartInput) {
  if (!input || typeof input !== 'object' || !['requestId','orderId','source','productId','locationId','description','quantity','notes'].every(k=>typeof input[k as keyof RepairPartInput] === 'string') || !uuid.test(input.requestId) || !uuid.test(input.orderId) || !Number.isSafeInteger(input.revision) || input.revision<0 || !['inventory','customer'].includes(input.source) || !partQuantity.test(input.quantity) || !/[1-9]/.test(input.quantity) || input.notes.trim().length>2000 || input.description.trim().length>200) throw new Error('Comprueba los datos del repuesto.');
  if (input.source==='inventory' ? (!uuid.test(input.productId) || !uuid.test(input.locationId)) : !input.description.trim()) throw new Error('Comprueba los datos del repuesto.');
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'repairs:write');
    const [order]=await tx.select({id:repairOrders.id,code:repairOrders.code,status:repairOrders.status,revision:repairOrders.revision}).from(repairOrders).where(and(eq(repairOrders.id,input.orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if (!order) throw new Error('Orden no encontrada.');
    if (order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if (!['received','diagnosis','in_progress','waiting_parts'].includes(order.status)) throw new Error('La orden no admite repuestos.');
    const [duplicate]=await tx.select({id:repairLines.id}).from(repairLines).where(eq(repairLines.id,input.requestId)).limit(1);
    if (duplicate) throw new Error('Esta solicitud ya fue registrada.');
    if(input.source==='inventory') {
      const [product]=await tx.select({name:products.name,sku:products.sku}).from(products).where(and(eq(products.id,input.productId),eq(products.organizationId,actor.organizationId),eq(products.workshopId,actor.workshopId),eq(products.isActive,true))).limit(1);
      if (!product) throw new Error('Producto activo no encontrado.');
      const movement=await applyInventoryMovement(tx,actor,{productId:input.productId,locationId:input.locationId,quantity:input.quantity,type:'repair_consumption',referenceType:'repair_line',referenceId:input.requestId,reason:`Repuesto para ${order.code}`,requireExisting:true});
      const [cost]=await tx.select({unit:inventoryMovements.unitCostApplied}).from(inventoryMovements).where(eq(inventoryMovements.id,movement.id));
      await tx.insert(repairLines).values({id:input.requestId,repairOrderId:order.id,productId:input.productId,source:'inventory',nameSnapshot:product.name,skuSnapshot:product.sku,quantity:input.quantity,unitCostSnapshot:cost.unit,inventoryMovementId:movement.id,notes:input.notes.trim()||null});
    } else {
      await tx.insert(repairLines).values({id:input.requestId,repairOrderId:order.id,source:'customer',nameSnapshot:input.description.trim(),quantity:input.quantity,unitCostSnapshot:'0',notes:input.notes.trim()||null});
    }
    await tx.update(repairOrders).set({revision:order.revision+1,updatedAt:new Date()}).where(eq(repairOrders.id,order.id));
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.part_added',entityType:'repair_order',entityId:order.id,metadata:{lineId:input.requestId,source:input.source}});
    return {id:input.requestId};
  });
}

export type ReverseRepairPartInput = {orderId:string;lineId:string;revision:number;reason:string};
export async function reverseRepairPart(input:ReverseRepairPartInput) { return reverseRepairPartForSession(await requirePermission('settings:manage'),input); }
export async function reverseRepairPartForSession(actor:Actor,input:ReverseRepairPartInput) {
  if(!input || typeof input!=='object' || !uuid.test(input.orderId ?? '') || !uuid.test(input.lineId ?? '') || !Number.isSafeInteger(input.revision) || input.revision<0 || typeof input.reason!=='string' || !input.reason.trim() || input.reason.trim().length>2000) throw new Error('Indica un motivo de reversión de hasta 2000 caracteres.');
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'repairs:write',true);
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision}).from(repairOrders).where(and(eq(repairOrders.id,input.orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if(!['received','diagnosis','in_progress','waiting_parts'].includes(order.status)) throw new Error('La orden no admite reversiones de repuestos.');
    const [line]=await tx.select({id:repairLines.id,source:repairLines.source,movementId:repairLines.inventoryMovementId}).from(repairLines).where(and(eq(repairLines.id,input.lineId),eq(repairLines.repairOrderId,order.id))).for('update');
    if(!line || !['inventory','customer'].includes(line.source)) throw new Error('Partida no encontrada.');
    const [previous]=await tx.select({id:auditLogs.id}).from(auditLogs).where(and(eq(auditLogs.organizationId,actor.organizationId),eq(auditLogs.workshopId,actor.workshopId),eq(auditLogs.entityType,'repair_line'),eq(auditLogs.entityId,line.id),eq(auditLogs.action,'repair.part_reversed'))).limit(1);
    if(previous) throw new Error('La partida ya fue revertida.');
    if(line.source==='inventory') { if(!line.movementId) throw new Error('Movimiento de repuesto inválido.'); await reverseRepairConsumption(tx,actor,line.movementId,line.id); }
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.part_reversed',entityType:'repair_line',entityId:line.id,metadata:{repairOrderId:order.id,reason:input.reason.trim(),source:line.source}});
    await tx.update(repairOrders).set({revision:order.revision+1,updatedAt:new Date()}).where(eq(repairOrders.id,order.id));
    return {revision:order.revision+1};
  });
}

export async function listDirectRepairPartsForSession(actor:Actor,orderId:string) {
  if(actor.mustChangePassword || !hasPermission(actor.role,'repairs:read') || !uuid.test(orderId)) throw new Error('Sin autorización.');
  const withCosts=actor.role==='admin'||actor.role==='workshop_manager';
  const base={id:purchaseLines.id,name:purchaseLines.description,quantity:purchaseLines.quantity,purchasedOn:purchases.purchasedOn,status:purchases.status,voidReason:purchases.voidReason,voidedAt:purchases.voidedAt,voidedBy:users.fullName,returned:sql<string>`coalesce((select sum(prl.quantity) from purchase_return_lines prl join purchase_returns pr on pr.id=prl.purchase_return_id where prl.purchase_line_id=purchase_lines.id and pr.organization_id=purchase_lines.organization_id and pr.workshop_id=purchase_lines.workshop_id and pr.status='completed'),0)::text`};
  const scope=and(eq(purchaseLines.repairOrderId,orderId),eq(purchaseLines.organizationId,actor.organizationId),eq(purchaseLines.workshopId,actor.workshopId),eq(purchaseLines.destination,'repair_direct'));
  const credit=sql<string>`coalesce((select sum(prl.credit_amount) from purchase_return_lines prl join purchase_returns pr on pr.id=prl.purchase_return_id where prl.purchase_line_id=purchase_lines.id and pr.organization_id=purchase_lines.organization_id and pr.workshop_id=purchase_lines.workshop_id and pr.status='completed'),0)::text`;
  const parts=await dbQuery.select(withCosts ? {...base,unitCost:purchaseLines.unitCost,totalCost:repairExpenses.amount,activeCost:sql<string>`(case when ${purchases.status}='voided' then 0 else ${repairExpenses.amount} - ${credit}::numeric end)::text`} : base).from(purchaseLines).innerJoin(purchases,and(eq(purchases.id,purchaseLines.purchaseId),eq(purchases.organizationId,actor.organizationId),eq(purchases.workshopId,actor.workshopId))).innerJoin(repairExpenses,and(eq(repairExpenses.purchaseLineId,purchaseLines.id),eq(repairExpenses.repairOrderId,purchaseLines.repairOrderId),eq(repairExpenses.organizationId,actor.organizationId),eq(repairExpenses.workshopId,actor.workshopId))).leftJoin(users,eq(users.id,purchases.voidedBy)).where(scope).orderBy(desc(purchaseLines.createdAt));
  const eventBase={lineId:purchaseReturnLines.purchaseLineId,reason:purchaseReturns.reason,returnedAt:purchaseReturns.returnedAt,actor:users.fullName,quantity:purchaseReturnLines.quantity};
  const events=await dbQuery.select(withCosts ? {...eventBase,credit:purchaseReturnLines.creditAmount} : eventBase).from(purchaseReturnLines).innerJoin(purchaseReturns,and(eq(purchaseReturns.id,purchaseReturnLines.purchaseReturnId),eq(purchaseReturns.organizationId,actor.organizationId),eq(purchaseReturns.workshopId,actor.workshopId),eq(purchaseReturns.status,'completed'))).innerJoin(purchaseLines,and(eq(purchaseLines.id,purchaseReturnLines.purchaseLineId),eq(purchaseLines.purchaseId,purchaseReturns.purchaseId),eq(purchaseLines.organizationId,actor.organizationId),eq(purchaseLines.workshopId,actor.workshopId))).leftJoin(users,eq(users.id,purchaseReturns.createdBy)).where(scope).orderBy(desc(purchaseReturns.returnedAt));
  return parts.map(part=>({...part,returns:events.filter(event=>event.lineId===part.id)}));
}

export type RepairPriceInput = { id:string; revision:number; amount:string; reason:string };
export async function setRepairPrice(input:RepairPriceInput) { return setRepairPriceForSession(await requirePermission('repairs:price:write'),input); }
export async function setRepairPriceForSession(actor:Actor,input:RepairPriceInput) {
  if(!input || typeof input !== 'object' || typeof input.id !== 'string' || !uuid.test(input.id) || !Number.isSafeInteger(input.revision) || input.revision<0 || typeof input.amount !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(input.amount) || typeof input.reason !== 'string' || input.reason.trim().length>2000) throw new Error('Comprueba el importe y el motivo.');
  const [whole,fraction=''] = input.amount.split('.');
  const amount=`${whole}.${fraction.padEnd(2,'0')}`;
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'repairs:price:write');
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision,price:repairOrders.quotedTotal}).from(repairOrders).where(and(eq(repairOrders.id,input.id),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if(!['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)) throw new Error('La orden no admite cambios de precio.');
    if(cents(amount)<await confirmedRepairReceipts(tx,actor,order.id)) throw new Error('El precio no puede ser inferior al importe neto recibido.');
    if(order.price===amount) throw new Error('El precio no ha cambiado.');
    if(order.price!==null && !input.reason.trim()) throw new Error('Indica el motivo del cambio de precio.');
    await tx.update(repairOrders).set({quotedTotal:amount,revision:order.revision+1,updatedAt:new Date()}).where(and(eq(repairOrders.id,order.id),eq(repairOrders.revision,order.revision)));
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.price_changed',entityType:'repair_order',entityId:order.id,metadata:{previousAmount:order.price,newAmount:amount,reason:input.reason.trim()||null}});
    return {revision:order.revision+1};
  });
}

export type RepairPaymentInput = {requestId:string;orderId:string;revision:number;amount:string;method:'cash'|'yape'|'plin'|'bank_transfer';paidOn:string;reference:string;notes:string};
export async function collectRepairPayment(input:RepairPaymentInput) { return collectRepairPaymentForSession(await requirePermission('payments:write'),input); }
export async function collectRepairPaymentForSession(actor:Actor,input:RepairPaymentInput) {
  if(!input || typeof input!=='object' || !['requestId','orderId','amount','method','paidOn','reference','notes'].every(k=>typeof input[k as keyof RepairPaymentInput]==='string') || !uuid.test(input.requestId) || !uuid.test(input.orderId) || !Number.isSafeInteger(input.revision) || input.revision<0 || !moneyPattern.test(input.amount) || cents(input.amount)<=0n || !['cash','yape','plin','bank_transfer'].includes(input.method) || !validDate(input.paidOn) || input.reference.length>160 || input.notes.length>2000) throw new Error('Comprueba los datos del cobro.');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  if(input.paidOn>today) throw new Error('La fecha del cobro no puede ser futura.');
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'payments:write');
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision,price:repairOrders.quotedTotal}).from(repairOrders).where(and(eq(repairOrders.id,input.orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if(!['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)) throw new Error('La orden no admite cobros.');
    const [duplicate]=await tx.select({id:payments.id}).from(payments).where(and(eq(payments.workshopId,actor.workshopId),eq(payments.idempotencyKey,input.requestId))).limit(1);
    if(duplicate) throw new Error('Esta solicitud de cobro ya fue registrada.');
    const paid=await confirmedRepairReceipts(tx,actor,order.id), amount=cents(input.amount);
    if(paid+amount>99_999_999_999_999n) throw new Error('El total de cobros excede el límite permitido.');
    if(order.price!==null && paid+amount>cents(order.price)) throw new Error('El cobro excede el saldo pendiente.');
    const [payment]=await tx.insert(payments).values({organizationId:actor.organizationId,workshopId:actor.workshopId,direction:'inbound',method:input.method,amount:formatCents(amount),paidAt:new Date(`${input.paidOn}T12:00:00-05:00`),externalReference:input.reference.trim()||null,note:input.notes.trim()||null,status:'confirmed',idempotencyKey:input.requestId,createdBy:actor.userId}).returning({id:payments.id});
    await tx.insert(paymentAllocations).values({paymentId:payment.id,repairOrderId:order.id,amount:formatCents(amount)});
    await tx.update(repairOrders).set({revision:order.revision+1,updatedAt:new Date()}).where(and(eq(repairOrders.id,order.id),eq(repairOrders.revision,order.revision)));
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.payment_received',entityType:'payment',entityId:payment.id,metadata:{repairOrderId:order.id}});
    return {id:payment.id};
  });
}

export type CancelRepairInput = {id:string;revision:number;reason:string;acceptCosts:boolean;costJustification:string};
export async function cancelRepair(input:CancelRepairInput) { return cancelRepairForSession(await requirePermission('settings:manage'),input); }
export async function cancelRepairForSession(actor:Actor,input:CancelRepairInput) {
  if(!input || typeof input!=='object' || typeof input.id!=='string' || !uuid.test(input.id) || !Number.isSafeInteger(input.revision) || input.revision<0 || typeof input.reason!=='string' || !input.reason.trim() || input.reason.trim().length>2000 || typeof input.acceptCosts!=='boolean' || typeof input.costJustification!=='string' || input.costJustification.trim().length>2000) throw new Error('Comprueba el motivo y los datos de cancelación.');
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'repairs:write',true);
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision}).from(repairOrders).where(and(eq(repairOrders.id,input.id),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if(!['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)) throw new Error('La orden no admite cancelación.');
    if(await confirmedRepairReceipts(tx,actor,order.id)!==0n) throw new Error('El importe neto recibido del cliente debe ser cero.');
    const [costs]=await tx.select({
      parts:sql<string>`coalesce((select sum(m.total_cost_applied) from repair_lines l join inventory_movements m on m.id=l.inventory_movement_id and m.organization_id=repair_orders.organization_id and m.workshop_id=repair_orders.workshop_id where l.repair_order_id=repair_orders.id and l.source='inventory' and not exists(select 1 from audit_logs a where a.entity_type='repair_line' and a.entity_id=l.id and a.action='repair.part_reversed' and a.organization_id=repair_orders.organization_id and a.workshop_id=repair_orders.workshop_id)),0)::text`,
      direct:sql<string>`coalesce((select sum(e.amount-coalesce((select sum(rl.credit_amount) from purchase_return_lines rl join purchase_returns r on r.id=rl.purchase_return_id where rl.purchase_line_id=pl.id and r.status='completed' and r.organization_id=repair_orders.organization_id and r.workshop_id=repair_orders.workshop_id),0)) from repair_expenses e join purchase_lines pl on pl.id=e.purchase_line_id and pl.repair_order_id=repair_orders.id and pl.organization_id=repair_orders.organization_id and pl.workshop_id=repair_orders.workshop_id join purchases p on p.id=pl.purchase_id and p.organization_id=repair_orders.organization_id and p.workshop_id=repair_orders.workshop_id and p.status='received' where e.repair_order_id=repair_orders.id and e.organization_id=repair_orders.organization_id and e.workshop_id=repair_orders.workshop_id),0)::text`,
      other:sql<string>`coalesce((select sum(e.amount) from repair_expenses e where e.repair_order_id=repair_orders.id and e.organization_id=repair_orders.organization_id and e.workshop_id=repair_orders.workshop_id and e.purchase_line_id is null),0)::text`,
    }).from(repairOrders).where(eq(repairOrders.id,order.id));
    if([costs.parts,costs.direct,costs.other].some(value=>value.startsWith('-'))) throw new Error('Los costos de la orden son inconsistentes.');
    const parts=cents(costs.parts),direct=cents(costs.direct),other=cents(costs.other),total=parts+direct+other;
    if(parts<0n || direct<0n || other<0n) throw new Error('Los costos de la orden son inconsistentes.');
    if(total>0n && (!input.acceptCosts || !input.costJustification.trim())) throw new Error('Confirma y justifica los costos activos que se conservarán.');
    const now=new Date(),reason=input.reason.trim(),justification=total>0n ? input.costJustification.trim() : null;
    await tx.update(repairOrders).set({status:'cancelled',cancelledAt:now,cancelledBy:actor.userId,cancellationReason:reason,revision:order.revision+1,updatedAt:now}).where(and(eq(repairOrders.id,order.id),eq(repairOrders.revision,order.revision)));
    await tx.insert(repairStatusHistory).values({repairOrderId:order.id,previousStatus:order.status,nextStatus:'cancelled',note:reason,changedBy:actor.userId,createdAt:now});
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.cancelled',entityType:'repair_order',entityId:order.id,metadata:{reason,costJustification:justification,costs:{parts:formatCents(parts),direct:formatCents(direct),other:formatCents(other),total:formatCents(total)}},createdAt:now});
    return {revision:order.revision+1};
  });
}

export type DeliverRepairInput = {id:string;revision:number;notes:string};
export async function deliverRepair(input:DeliverRepairInput) { return deliverRepairForSession(await requirePermission('repairs:deliver'),input); }
export async function deliverRepairForSession(actor:Actor,input:DeliverRepairInput) {
  if(!input || typeof input!=='object' || typeof input.id!=='string' || !uuid.test(input.id) || !Number.isSafeInteger(input.revision) || input.revision<0 || typeof input.notes!=='string' || input.notes.trim().length>2000) throw new Error('Comprueba los datos de la entrega.');
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'repairs:deliver');
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision,price:repairOrders.quotedTotal}).from(repairOrders).where(and(eq(repairOrders.id,input.id),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if(order.status!=='ready') throw new Error('La orden debe estar lista para entrega.');
    if(order.price===null) throw new Error('Define el precio global antes de entregar.');
    if(await confirmedRepairReceipts(tx,actor,order.id)<cents(order.price)) throw new Error('La orden tiene un saldo pendiente.');
    const now=new Date(),note=input.notes.trim()||null;
    await tx.update(repairOrders).set({status:'delivered',deliveredAt:now,revision:order.revision+1,updatedAt:now}).where(and(eq(repairOrders.id,order.id),eq(repairOrders.revision,order.revision)));
    await tx.insert(repairStatusHistory).values({repairOrderId:order.id,previousStatus:'ready',nextStatus:'delivered',note,changedBy:actor.userId,createdAt:now});
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.delivered',entityType:'repair_order',entityId:order.id,metadata:{notes:note},createdAt:now});
    return {revision:order.revision+1};
  });
}

export type VoidRepairPaymentInput = {orderId:string;paymentId:string;revision:number;reason:string};
export async function voidRepairPayment(input:VoidRepairPaymentInput) { return voidRepairPaymentForSession(await requirePermission('settings:manage'),input); }
export async function voidRepairPaymentForSession(actor:Actor,input:VoidRepairPaymentInput) {
  if(!input || typeof input!=='object' || typeof input.orderId!=='string' || !uuid.test(input.orderId) || typeof input.paymentId!=='string' || !uuid.test(input.paymentId) || !Number.isSafeInteger(input.revision) || input.revision<0 || typeof input.reason!=='string' || !input.reason.trim() || input.reason.trim().length>2000) throw new Error('Indica un motivo de anulación de hasta 2000 caracteres.');
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'payments:write',true);
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision,price:repairOrders.quotedTotal}).from(repairOrders).where(and(eq(repairOrders.id,input.orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if(!['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)) throw new Error('La orden no admite anulaciones de cobros.');
    const [payment]=await tx.select({id:payments.id,direction:payments.direction,amount:payments.amount,status:payments.status}).from(payments).where(and(eq(payments.id,input.paymentId),eq(payments.organizationId,actor.organizationId),eq(payments.workshopId,actor.workshopId))).for('update');
    if(!payment) throw new Error('Cobro no encontrado.');
    const allocations=await tx.select({orderId:paymentAllocations.repairOrderId,amount:paymentAllocations.amount}).from(paymentAllocations).where(eq(paymentAllocations.paymentId,payment.id));
    if(allocations.length!==1 || allocations[0].orderId!==order.id || cents(allocations[0].amount)!==cents(payment.amount)) throw new Error('Cobro no encontrado.');
    if(payment.status!=='confirmed') throw new Error('El pago ya no está confirmado.');
    const net=await confirmedRepairReceipts(tx,actor,order.id), amount=cents(payment.amount);
    if(payment.direction==='inbound' && net<amount) throw new Error('No se puede anular el cobro: las devoluciones superarían los cobros.');
    if(payment.direction==='outbound' && order.price!==null && net+amount>cents(order.price)) throw new Error('No se puede anular la devolución: el importe neto superaría el precio.');
    await voidPaymentInTransaction(tx,actor,input.paymentId,input.reason);
    await tx.update(repairOrders).set({revision:order.revision+1,updatedAt:new Date()}).where(and(eq(repairOrders.id,order.id),eq(repairOrders.revision,order.revision)));
    return {revision:order.revision+1};
  });
}

export type RepairRefundInput = {requestId:string;orderId:string;revision:number;amount:string;method:'cash'|'yape'|'plin'|'bank_transfer';paidOn:string;reference:string;reason:string};
export async function refundRepairPayment(input:RepairRefundInput) { return refundRepairPaymentForSession(await requirePermission('settings:manage'),input); }
export async function refundRepairPaymentForSession(actor:Actor,input:RepairRefundInput) {
  if(!input || typeof input!=='object' || !['requestId','orderId','amount','method','paidOn','reference','reason'].every(k=>typeof input[k as keyof RepairRefundInput]==='string') || !uuid.test(input.requestId) || !uuid.test(input.orderId) || !Number.isSafeInteger(input.revision) || input.revision<0 || !moneyPattern.test(input.amount) || cents(input.amount)<=0n || !['cash','yape','plin','bank_transfer'].includes(input.method) || !validDate(input.paidOn) || input.reference.length>160 || !input.reason.trim() || input.reason.trim().length>2000) throw new Error('Comprueba los datos y el motivo de la devolución.');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  if(input.paidOn>today) throw new Error('La fecha de la devolución no puede ser futura.');
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'payments:write',true);
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision}).from(repairOrders).where(and(eq(repairOrders.id,input.orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página y vuelve a intentarlo.');
    if(!['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)) throw new Error('La orden no admite devoluciones.');
    const [duplicate]=await tx.select({id:payments.id}).from(payments).where(and(eq(payments.workshopId,actor.workshopId),eq(payments.idempotencyKey,input.requestId))).limit(1);
    if(duplicate) throw new Error('Esta solicitud de devolución ya fue registrada.');
    const net=await confirmedRepairReceipts(tx,actor,order.id),amount=cents(input.amount);
    if(amount>net) throw new Error('La devolución excede el importe neto recibido.');
    const [payment]=await tx.insert(payments).values({organizationId:actor.organizationId,workshopId:actor.workshopId,direction:'outbound',method:input.method,amount:formatCents(amount),paidAt:new Date(`${input.paidOn}T12:00:00-05:00`),externalReference:input.reference.trim()||null,note:input.reason.trim(),status:'confirmed',idempotencyKey:input.requestId,createdBy:actor.userId}).returning({id:payments.id});
    await tx.insert(paymentAllocations).values({paymentId:payment.id,repairOrderId:order.id,amount:formatCents(amount)});
    await tx.update(repairOrders).set({revision:order.revision+1,updatedAt:new Date()}).where(and(eq(repairOrders.id,order.id),eq(repairOrders.revision,order.revision)));
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.refund_issued',entityType:'payment',entityId:payment.id,metadata:{repairOrderId:order.id,reason:input.reason.trim()}});
    return {id:payment.id};
  });
}
