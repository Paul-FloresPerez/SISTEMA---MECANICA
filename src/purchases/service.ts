import 'server-only';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql, inArray } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { purchases, purchaseLines, inventoryMovements, products, stockLocations, suppliers, users, payments, paymentAllocations, auditLogs, purchaseReturns, purchaseReturnLines, repairOrders, repairExpenses } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import { hasPermission } from '../auth/permissions';
import { lockActor } from '../auth/transaction-authorization';
import type { getSession } from '../auth/session';
import { applyInventoryMovement, reversePurchaseReceipts } from '../inventory/engine';
import { voidPaymentInTransaction } from '../payments/void';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type PaymentInput = { requestId: string; amount: string; method: 'cash' | 'yape' | 'plin' | 'bank_transfer'; paidOn: string; reference: string; notes: string };
export type ReturnInput = { requestId: string; reason: string; revision?: number; lines: { lineId: string; quantity: string }[] };
export type PurchaseInput = { payment?: Omit<PaymentInput, 'amount'> | null; requestId: string; supplierId: string; locationId: string; purchasedOn: string; notes: string; lines: { productId: string; quantity: string; unitCost: string }[] };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quantity = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
const money = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
function permitted(actor: Actor, permission: 'purchases:read' | 'purchases:write') { if (actor.mustChangePassword || !hasPermission(actor.role, permission)) throw new Error('Sin autorización.'); }
function scaled(value: string, places: number) { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, '0')); }
function moneyFromCents(value: bigint) { return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`; }
function validDate(value: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false; const date = new Date(`${value}T00:00:00.000Z`); return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value; }


const paidExpression = sql<string>`coalesce((select sum(${paymentAllocations.amount}) from ${paymentAllocations} join ${payments} on ${payments.id} = ${paymentAllocations.paymentId} where ${paymentAllocations.purchaseId} = ${purchases.id} and ${payments.organizationId} = ${purchases.organizationId} and ${payments.workshopId} = ${purchases.workshopId} and ${payments.direction} = 'outbound' and ${payments.status} = 'confirmed'), 0)::text`;
const refundExpression = sql<string>`coalesce((select sum(${paymentAllocations.amount}) from ${paymentAllocations} join ${payments} on ${payments.id} = ${paymentAllocations.paymentId} where ${paymentAllocations.purchaseId} = ${purchases.id} and ${payments.organizationId} = ${purchases.organizationId} and ${payments.workshopId} = ${purchases.workshopId} and ${payments.direction} = 'inbound' and ${payments.status} = 'confirmed'), 0)::text`;
const creditExpression = sql<string>`coalesce((select sum(${purchaseReturnLines.creditAmount}) from ${purchaseReturnLines} join ${purchaseReturns} on ${purchaseReturns.id} = ${purchaseReturnLines.purchaseReturnId} where ${purchaseReturns.purchaseId} = ${purchases.id} and ${purchaseReturns.organizationId} = ${purchases.organizationId} and ${purchaseReturns.workshopId} = ${purchases.workshopId} and ${purchaseReturns.status} = 'completed'), 0)::text`;
function financial<T extends { total: string; paid: string; refunded: string; credit: string; status: string }>(row: T) {
  if (row.status === 'voided') return { ...row, net: '0.00', disbursed: '0.00', balance: '0.00', favor: '0.00', financialStatus: 'voided' as const };
  const total = scaled(row.total, 2), paid = scaled(row.paid, 2), credit = scaled(row.credit, 2), net = total - credit, refunded = scaled(row.refunded, 2), disbursed = paid - refunded;
  const balance = net > disbursed ? net - disbursed : 0n, favor = disbursed > net ? disbursed - net : 0n;
  return { ...row, net: moneyFromCents(net), disbursed: moneyFromCents(disbursed), balance: moneyFromCents(balance), favor: moneyFromCents(favor), financialStatus: favor > 0n ? 'credit' as const : net === 0n ? 'no_payment_required' as const : balance === 0n ? 'paid' as const : disbursed > 0n ? 'partial' as const : 'pending' as const };
}
function todayInLima() { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function validatePayment(input: PaymentInput) {
  if (!input || typeof input !== 'object' || typeof input.requestId !== 'string' || !uuid.test(input.requestId) || typeof input.amount !== 'string' || !money.test(input.amount) || scaled(input.amount, 2) <= 0n || !['cash', 'yape', 'plin', 'bank_transfer'].includes(input.method) || typeof input.paidOn !== 'string' || !validDate(input.paidOn) || typeof input.reference !== 'string' || input.reference.length > 160 || typeof input.notes !== 'string' || input.notes.length > 2000) throw new Error('Comprueba los datos del pago.');
  if (input.paidOn > todayInLima()) throw new Error('La fecha de pago no puede ser futura.');
}
type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];

async function insertPayment(tx: Tx, actor: Actor, purchaseId: string, input: PaymentInput) {
  validatePayment(input);
  const [purchase] = await tx.select({ total: purchases.total, status: purchases.status }).from(purchases).where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).for('update');
  if (!purchase || purchase.status !== 'received') throw new Error('Compra recibida no encontrada.');
  const [duplicate] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.workshopId, actor.workshopId), eq(payments.idempotencyKey, input.requestId))).limit(1);
  if (duplicate) throw new Error('Esta solicitud de pago ya fue registrada. Revisa el historial.');
  const [sum] = await tx.select({ paid: sql<string>`coalesce(sum(${paymentAllocations.amount}),0)::text` }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(paymentAllocations.purchaseId, purchaseId), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.direction, 'outbound'), eq(payments.status, 'confirmed')));
  const [returned] = await tx.select({ credit: sql<string>`coalesce(sum(${purchaseReturnLines.creditAmount}),0)::text` }).from(purchaseReturnLines).innerJoin(purchaseReturns, eq(purchaseReturns.id, purchaseReturnLines.purchaseReturnId)).where(and(eq(purchaseReturns.purchaseId, purchaseId), eq(purchaseReturns.organizationId, actor.organizationId), eq(purchaseReturns.workshopId, actor.workshopId), eq(purchaseReturns.status, 'completed')));
  const [refunds] = await tx.select({ amount: sql<string>`coalesce(sum(${paymentAllocations.amount}),0)::text` }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(paymentAllocations.purchaseId, purchaseId), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.direction, 'inbound'), eq(payments.status, 'confirmed')));
  if (scaled(input.amount, 2) > scaled(purchase.total, 2) - scaled(returned.credit, 2) - scaled(sum.paid, 2) + scaled(refunds.amount, 2)) throw new Error('El pago excede el saldo pendiente.');
  const [payment] = await tx.insert(payments).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, direction: 'outbound', method: input.method, amount: input.amount, paidAt: new Date(`${input.paidOn}T12:00:00-05:00`), externalReference: input.reference.trim() || null, note: input.notes.trim() || null, status: 'confirmed', idempotencyKey: input.requestId, createdBy: actor.userId }).returning({ id: payments.id });
  await tx.insert(paymentAllocations).values({ paymentId: payment.id, purchaseId, amount: input.amount });
  return payment;
}
export async function payPurchase(purchaseId: string, input: PaymentInput) { return payPurchaseForSession(await requirePermission('purchases:write'), purchaseId, input); }
export async function payPurchaseForSession(actor: Actor, purchaseId: string, input: PaymentInput) {
  if (typeof purchaseId !== 'string' || !uuid.test(purchaseId)) throw new Error('Compra recibida no encontrada.');
  validatePayment(input);
  return dbTx.transaction(async tx => { await lockActor(tx, actor, 'purchases:write'); return insertPayment(tx, actor, purchaseId, input); });
}

async function purchaseAmounts(tx: Tx, actor: Actor, purchaseId: string) {
  const [movement] = await tx.select({ paid: sql<string>`coalesce(sum(case when ${payments.direction} = 'outbound' then ${paymentAllocations.amount} else 0 end),0)::text`, refunded: sql<string>`coalesce(sum(case when ${payments.direction} = 'inbound' then ${paymentAllocations.amount} else 0 end),0)::text` }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(paymentAllocations.purchaseId, purchaseId), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.status, 'confirmed')));
  const [returned] = await tx.select({ credit: sql<string>`coalesce(sum(${purchaseReturnLines.creditAmount}),0)::text` }).from(purchaseReturnLines).innerJoin(purchaseReturns, eq(purchaseReturns.id, purchaseReturnLines.purchaseReturnId)).where(and(eq(purchaseReturns.purchaseId, purchaseId), eq(purchaseReturns.organizationId, actor.organizationId), eq(purchaseReturns.workshopId, actor.workshopId), eq(purchaseReturns.status, 'completed')));
  return { ...movement, credit: returned.credit };
}
export async function refundPurchase(purchaseId: string, input: PaymentInput) { return refundPurchaseForSession(await requirePermission('settings:manage'), purchaseId, input); }
export async function refundPurchaseForSession(actor: Actor, purchaseId: string, input: PaymentInput) {
  if (typeof purchaseId !== 'string' || !uuid.test(purchaseId)) throw new Error('Compra recibida no encontrada.');
  validatePayment(input);
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write', true);
    const [purchase] = await tx.select({ total: purchases.total }).from(purchases).where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId), eq(purchases.status, 'received'))).for('update');
    if (!purchase) throw new Error('Compra recibida no encontrada.');
    const [duplicate] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.workshopId, actor.workshopId), eq(payments.idempotencyKey, input.requestId))).limit(1);
    if (duplicate) throw new Error('Esta solicitud de reembolso ya fue registrada. Revisa el historial.');
    const amounts = await purchaseAmounts(tx, actor, purchaseId);
    const available = scaled(amounts.paid, 2) - scaled(amounts.refunded, 2) - (scaled(purchase.total, 2) - scaled(amounts.credit, 2));
    if (scaled(input.amount, 2) > available) throw new Error('El reembolso excede el saldo a favor.');
    const [payment] = await tx.insert(payments).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, direction: 'inbound', method: input.method, amount: input.amount, paidAt: new Date(`${input.paidOn}T12:00:00-05:00`), externalReference: input.reference.trim() || null, note: input.notes.trim() || null, status: 'confirmed', idempotencyKey: input.requestId, createdBy: actor.userId }).returning({ id: payments.id });
    await tx.insert(paymentAllocations).values({ paymentId: payment.id, purchaseId, amount: input.amount });
    await tx.insert(auditLogs).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, actorUserId: actor.userId, action: 'purchase.refunded', entityType: 'payment', entityId: payment.id, metadata: { purchaseId } });
    return payment;
  });
}

export async function voidPurchasePayment(purchaseId: string, paymentId: string, reason: string) { return voidPurchasePaymentForSession(await requirePermission('settings:manage'), purchaseId, paymentId, reason); }
export async function voidPurchasePaymentForSession(actor: Actor, purchaseId: string, paymentId: string, reason: string) {
  if (typeof purchaseId !== 'string' || !uuid.test(purchaseId) || typeof paymentId !== 'string' || !uuid.test(paymentId)) throw new Error('Pago no encontrado.');
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 2000) throw new Error('Indica un motivo de anulación de hasta 2000 caracteres.');
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write', true);
    const [purchase] = await tx.select({ id: purchases.id, total: purchases.total }).from(purchases).where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId), eq(purchases.status, 'received'))).for('update');
    if (!purchase) throw new Error('Compra recibida no encontrada.');
    const allocations = await tx.select({ purchaseId: paymentAllocations.purchaseId, direction: payments.direction, amount: paymentAllocations.amount, status: payments.status }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(payments.id, paymentId), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId)));
    if (allocations.length !== 1 || allocations[0].purchaseId !== purchaseId) throw new Error('Pago no encontrado.');
    if (allocations[0].direction === 'outbound' && allocations[0].status === 'confirmed') {
      const amounts = await purchaseAmounts(tx, actor, purchaseId);
      if (scaled(amounts.refunded, 2) > 0n && scaled(amounts.paid, 2) - scaled(allocations[0].amount, 2) - scaled(amounts.refunded, 2) < scaled(purchase.total, 2) - scaled(amounts.credit, 2)) throw new Error('No se puede anular el pago: existen reembolsos que dependen de él.');
    }
    await voidPaymentInTransaction(tx, actor, paymentId, reason);
  });
}

async function lockDirectOrder(tx:Tx,actor:Actor,purchaseId:string,revision?:number) {
  const lines=await tx.select({destination:purchaseLines.destination,orderId:purchaseLines.repairOrderId}).from(purchaseLines).where(and(eq(purchaseLines.purchaseId,purchaseId),eq(purchaseLines.organizationId,actor.organizationId),eq(purchaseLines.workshopId,actor.workshopId)));
  const direct=lines.filter(line=>line.destination==='repair_direct');
  if(!direct.length) return null;
  const orderId=direct[0].orderId;
  if(!orderId || lines.some(line=>line.destination!=='repair_direct' || line.orderId!==orderId) || typeof revision!=='number' || !Number.isSafeInteger(revision) || revision<0) throw new Error('Comprueba la revisión de la reparación.');
  const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision}).from(repairOrders).where(and(eq(repairOrders.id,orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
  if(!order) throw new Error('Compra recibida no encontrada.');
  if(order.revision!==revision) throw new Error('La orden fue actualizada por otra persona. Actualiza el detalle y vuelve a intentarlo.');
  if(!['received','diagnosis','in_progress','waiting_parts'].includes(order.status)) throw new Error('La orden no admite devoluciones ni anulaciones de compras directas.');
  return order;
}

export async function voidPurchase(purchaseId: string, reason: string, revision?:number) { return voidPurchaseForSession(await requirePermission('settings:manage'), purchaseId, reason, revision); }
export async function voidPurchaseForSession(actor: Actor, purchaseId: string, reason: string, revision?:number) {
  if (typeof purchaseId !== 'string' || !uuid.test(purchaseId)) throw new Error('Compra recibida no encontrada.');
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 2000) throw new Error('Indica un motivo de anulación de hasta 2000 caracteres.');
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write', true);
    const [purchase] = await tx.select({ id: purchases.id, status: purchases.status }).from(purchases).where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).for('update');
    if (!purchase || purchase.status !== 'received') throw new Error('Compra recibida no encontrada o ya anulada.');
    const directOrder = await lockDirectOrder(tx,actor,purchaseId,revision);
    const [payment] = await tx.select({ id: payments.id }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(paymentAllocations.purchaseId, purchaseId), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.status, 'confirmed'))).limit(1);
    if (payment) throw new Error('No se puede anular: la compra tiene pagos o reembolsos confirmados.');
    const [priorReturn] = await tx.select({ id: purchaseReturns.id }).from(purchaseReturns).where(and(eq(purchaseReturns.purchaseId, purchaseId), eq(purchaseReturns.organizationId, actor.organizationId), eq(purchaseReturns.workshopId, actor.workshopId))).limit(1);
    if (priorReturn) throw new Error('No se puede anular: la compra tiene devoluciones previas.');
    const lines = await tx.select({ lineId: purchaseLines.id, productId: purchaseLines.productId, destination: purchaseLines.destination, movementId: purchaseLines.inventoryMovementId, linkedId: inventoryMovements.id, movementProduct: inventoryMovements.productId, referenceType: inventoryMovements.referenceType, referenceId: inventoryMovements.referenceId, type: inventoryMovements.movementType }).from(purchaseLines)
      .leftJoin(inventoryMovements, and(eq(inventoryMovements.id, purchaseLines.inventoryMovementId), eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId)))
      .where(and(eq(purchaseLines.purchaseId, purchaseId), eq(purchaseLines.organizationId, actor.organizationId), eq(purchaseLines.workshopId, actor.workshopId)));
    if (!lines.length) throw new Error('Recepciones de compra inválidas.');
    if (!directOrder) {
      if (lines.some(line => !line.movementId || line.linkedId !== line.movementId || !line.productId || line.productId !== line.movementProduct || line.destination !== 'inventory' || line.type !== 'purchase_receipt' || line.referenceType !== 'purchase_line' || line.referenceId !== line.lineId)) throw new Error('Recepciones de compra inválidas.');
      await reversePurchaseReceipts(tx, actor, lines.map(line => line.movementId!), purchaseId);
    } else if (lines.some(line=>line.destination!=='repair_direct' || line.movementId)) throw new Error('Recepciones de compra inválidas.');
    await tx.update(purchases).set({ status: 'voided', voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason.trim(), updatedAt: new Date() }).where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId), eq(purchases.status, 'received')));
    if(directOrder) await tx.update(repairOrders).set({revision:directOrder.revision+1,updatedAt:new Date()}).where(eq(repairOrders.id,directOrder.id));
    await tx.insert(auditLogs).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, actorUserId: actor.userId, action: 'purchase.voided', entityType: 'purchase', entityId: purchaseId, metadata: { reason: reason.trim() } });
  });
}

export async function returnPurchase(purchaseId: string, input: ReturnInput) { return returnPurchaseForSession(await requirePermission('settings:manage'), purchaseId, input); }
export async function returnPurchaseForSession(actor: Actor, purchaseId: string, input: ReturnInput) {
  if (typeof purchaseId !== 'string' || !uuid.test(purchaseId) || !input || typeof input.requestId !== 'string' || !uuid.test(input.requestId) || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 2000 || !Array.isArray(input.lines) || !input.lines.length || input.lines.length > 30) throw new Error('Comprueba las partidas y el motivo de la devolución.');
  const ids = new Set<string>();
  for (const line of input.lines) {
    if (!line || typeof line.lineId !== 'string' || !uuid.test(line.lineId) || ids.has(line.lineId) || typeof line.quantity !== 'string' || !quantity.test(line.quantity) || scaled(line.quantity, 3) <= 0n) throw new Error('Comprueba las cantidades y evita partidas duplicadas.');
    ids.add(line.lineId);
  }
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write', true);
    const [purchase] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId), eq(purchases.status, 'received'))).for('update');
    if (!purchase) throw new Error('Compra recibida no encontrada.');
    const directOrder = await lockDirectOrder(tx,actor,purchaseId,input.revision);
    const [previous] = await tx.select({ id: purchaseReturns.id }).from(purchaseReturns).where(eq(purchaseReturns.id, input.requestId));
    if (previous) throw new Error('Esta solicitud de devolución ya fue registrada. Revisa el historial.');
    const code = `DEV-${input.requestId.replace(/-/g, '').toUpperCase()}`;
    await tx.insert(purchaseReturns).values({ id: input.requestId, organizationId: actor.organizationId, workshopId: actor.workshopId, purchaseId, code, status: 'completed', reason: input.reason.trim(), createdBy: actor.userId });
    for (const request of input.lines) {
      const [line] = await tx.select({ id: purchaseLines.id, productId: purchaseLines.productId, quantity: purchaseLines.quantity, cost: purchaseLines.unitCost, destination:purchaseLines.destination, repairOrderId:purchaseLines.repairOrderId, locationId: inventoryMovements.stockLocationId }).from(purchaseLines).leftJoin(inventoryMovements, and(eq(inventoryMovements.id, purchaseLines.inventoryMovementId), eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId), eq(inventoryMovements.movementType, 'purchase_receipt'), eq(inventoryMovements.referenceType, 'purchase_line'), eq(inventoryMovements.referenceId, purchaseLines.id))).where(and(eq(purchaseLines.id, request.lineId), eq(purchaseLines.purchaseId, purchaseId), eq(purchaseLines.organizationId, actor.organizationId), eq(purchaseLines.workshopId, actor.workshopId))).limit(1);
      if (!line || (directOrder ? line.destination!=='repair_direct' || line.repairOrderId!==directOrder.id : line.destination!=='inventory' || !line.productId || !line.locationId)) throw new Error('Partida de compra no encontrada.');
      const [prior] = await tx.select({ quantity: sql<string>`coalesce(sum(${purchaseReturnLines.quantity}),0)::text`, credit: sql<string>`coalesce(sum(${purchaseReturnLines.creditAmount}),0)::text` }).from(purchaseReturnLines).innerJoin(purchaseReturns, eq(purchaseReturns.id, purchaseReturnLines.purchaseReturnId)).where(and(eq(purchaseReturnLines.purchaseLineId, line.id), eq(purchaseReturns.organizationId, actor.organizationId), eq(purchaseReturns.workshopId, actor.workshopId), eq(purchaseReturns.status, 'completed')));
      const totalQty = scaled(prior.quantity, 3) + scaled(request.quantity, 3);
      if (totalQty > scaled(line.quantity, 3)) throw new Error('La cantidad supera lo pendiente de devolución.');
      const credit = (totalQty * scaled(line.cost, 2) + 500n) / 1000n - scaled(prior.credit, 2);
      if (credit < 0n) throw new Error('Los créditos históricos de esta partida son inconsistentes.');
      const lineId = randomUUID();
      await tx.insert(purchaseReturnLines).values({ id: lineId, purchaseReturnId: input.requestId, purchaseLineId: line.id, quantity: request.quantity, unitCostSnapshot: line.cost, creditAmount: moneyFromCents(credit) });
      if (!directOrder && line.productId && line.locationId) {
        const movement = await applyInventoryMovement(tx, actor, { productId: line.productId, locationId: line.locationId, quantity: request.quantity, type: 'purchase_return', referenceType: 'purchase_return_line', referenceId: lineId, reason: `Devolución ${code}`, requireExisting: true });
        await tx.update(purchaseReturnLines).set({ inventoryMovementId: movement.id }).where(eq(purchaseReturnLines.id, lineId));
      }
    }
    if(directOrder) await tx.update(repairOrders).set({revision:directOrder.revision+1,updatedAt:new Date()}).where(eq(repairOrders.id,directOrder.id));
    await tx.insert(auditLogs).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, actorUserId: actor.userId, action: 'purchase.returned', entityType: 'purchase_return', entityId: input.requestId, metadata: { purchaseId, reason: input.reason.trim() } });
    return { id: input.requestId, code };
  });
}

export async function getPurchaseOptions() { return getPurchaseOptionsForSession(await requirePermission('purchases:read')); }
export async function getPurchaseOptionsForSession(actor: Actor) {
  permitted(actor, 'purchases:read');
  const [items, locations] = await Promise.all([
    dbQuery.select({ id: products.id, sku: products.sku, name: products.name }).from(products).where(and(eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId), eq(products.isActive, true))).orderBy(products.name),
    dbQuery.select({ id: stockLocations.id, name: stockLocations.name, isDefault: stockLocations.isDefault }).from(stockLocations).where(and(eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.isActive, true))).orderBy(stockLocations.name),
  ]);
  return { items, locations };
}
export async function listPurchases() { return listPurchasesForSession(await requirePermission('purchases:read')); }
export async function listPurchasesForSession(actor: Actor) {
  permitted(actor, 'purchases:read');
  const rows = await dbQuery.select({ id: purchases.id, code: purchases.code, purchasedOn: purchases.purchasedOn, status: purchases.status, total: purchases.total, paid: paidExpression, refunded: refundExpression, credit: creditExpression, supplierName: suppliers.name }).from(purchases)
    .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.organizationId, actor.organizationId)))
    .where(and(eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).orderBy(desc(purchases.purchasedOn), desc(purchases.createdAt));
  return rows.map(financial);
}
export async function getPurchase(id: string) { return getPurchaseForSession(await requirePermission('purchases:read'), id); }
export async function getPurchaseForSession(actor: Actor, id: string) {
  permitted(actor, 'purchases:read');
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Compra no encontrada.');
  const [purchase] = await dbQuery.select({ id: purchases.id, code: purchases.code, purchasedOn: purchases.purchasedOn, status: purchases.status, total: purchases.total, paid: paidExpression, refunded: refundExpression, credit: creditExpression, notes: purchases.notes, voidReason: purchases.voidReason, voidedBy: purchases.voidedBy, voidedAt: sql<string | null>`to_char(${purchases.voidedAt} at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI')`, supplierName: suppliers.name }).from(purchases)
    .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.organizationId, actor.organizationId)))
    .where(and(eq(purchases.id, id), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).limit(1);
  if (!purchase) throw new Error('Compra no encontrada.');
  const lines = await dbQuery.select({ id: purchaseLines.id, name: purchaseLines.description, quantity: purchaseLines.quantity, unitCost: purchaseLines.unitCost, destination: purchaseLines.destination, repairCode: repairOrders.code, repairStatus:repairOrders.status, repairRevision:repairOrders.revision, total: sql<string | null>`coalesce(${inventoryMovements.totalCostApplied}, ${repairExpenses.amount})`, returned: sql<string>`coalesce((select sum(${purchaseReturnLines.quantity}) from ${purchaseReturnLines} join ${purchaseReturns} on ${purchaseReturns.id} = ${purchaseReturnLines.purchaseReturnId} where ${purchaseReturnLines.purchaseLineId} = ${purchaseLines.id} and ${purchaseReturns.status} = 'completed' and ${purchaseReturns.organizationId} = ${purchaseLines.organizationId} and ${purchaseReturns.workshopId} = ${purchaseLines.workshopId}), 0)::text`, location: stockLocations.name }).from(purchaseLines)
    .leftJoin(inventoryMovements, and(eq(inventoryMovements.id, purchaseLines.inventoryMovementId), eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId)))
    .leftJoin(stockLocations, and(eq(stockLocations.id, inventoryMovements.stockLocationId), eq(stockLocations.workshopId, actor.workshopId)))
    .leftJoin(repairOrders, and(eq(repairOrders.id,purchaseLines.repairOrderId),eq(repairOrders.workshopId,actor.workshopId)))
    .leftJoin(repairExpenses, and(eq(repairExpenses.purchaseLineId,purchaseLines.id),eq(repairExpenses.workshopId,actor.workshopId),eq(repairExpenses.repairOrderId,purchaseLines.repairOrderId)))
    .where(and(eq(purchaseLines.purchaseId, id), eq(purchaseLines.organizationId, actor.organizationId), eq(purchaseLines.workshopId, actor.workshopId))).orderBy(purchaseLines.createdAt, purchaseLines.id);
  const history = await dbQuery.select({ id: payments.id, amount: paymentAllocations.amount, method: payments.method, direction: payments.direction, status: payments.status, paidOn: sql<string>`to_char(${payments.paidAt} at time zone 'America/Lima', 'YYYY-MM-DD')`, reference: payments.externalReference, notes: payments.note, voidReason: sql<string | null>`${auditLogs.metadata}->>'reason'`, voidedAt: sql<string | null>`to_char(${auditLogs.createdAt} at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI')`, voidedBy: users.fullName }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .leftJoin(auditLogs, and(eq(auditLogs.entityId, payments.id), eq(auditLogs.entityType, 'payment'), eq(auditLogs.action, 'payment.voided'), eq(auditLogs.organizationId, actor.organizationId), eq(auditLogs.workshopId, actor.workshopId)))
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .where(and(eq(paymentAllocations.purchaseId, id), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), inArray(payments.status, ['confirmed', 'voided']))).orderBy(desc(payments.paidAt), desc(payments.createdAt));
  const returns = await dbQuery.select({ id: purchaseReturns.id, code: purchaseReturns.code, reason: purchaseReturns.reason, returnedAt: sql<string>`to_char(${purchaseReturns.returnedAt} at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI')`, actor: users.fullName, lineId: purchaseReturnLines.purchaseLineId, name: purchaseLines.description, quantity: purchaseReturnLines.quantity, credit: purchaseReturnLines.creditAmount, inventoryCost: inventoryMovements.totalCostApplied }).from(purchaseReturns).innerJoin(purchaseReturnLines, eq(purchaseReturnLines.purchaseReturnId, purchaseReturns.id)).innerJoin(purchaseLines, and(eq(purchaseLines.id, purchaseReturnLines.purchaseLineId), eq(purchaseLines.purchaseId, purchaseReturns.purchaseId), eq(purchaseLines.organizationId, actor.organizationId), eq(purchaseLines.workshopId, actor.workshopId))).leftJoin(inventoryMovements, and(eq(inventoryMovements.id, purchaseReturnLines.inventoryMovementId), eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId))).leftJoin(users, eq(users.id, purchaseReturns.createdBy)).where(and(eq(purchaseReturns.purchaseId, id), eq(purchaseReturns.organizationId, actor.organizationId), eq(purchaseReturns.workshopId, actor.workshopId), eq(purchaseReturns.status, 'completed'))).orderBy(desc(purchaseReturns.returnedAt), purchaseReturnLines.id);
  const credit = moneyFromCents(returns.reduce((sum, entry) => sum + scaled(entry.credit, 2), 0n));
  const paid = moneyFromCents(history.reduce((sum, entry) => sum + (entry.status === 'confirmed' && entry.direction === 'outbound' ? scaled(entry.amount, 2) : 0n), 0n));
  const refunded = moneyFromCents(history.reduce((sum, entry) => sum + (entry.status === 'confirmed' && entry.direction === 'inbound' ? scaled(entry.amount, 2) : 0n), 0n));
  const [voidActor] = purchase.voidedBy ? await dbQuery.select({ name: users.fullName }).from(users).where(eq(users.id, purchase.voidedBy)).limit(1) : [];
  return { ...financial({ ...purchase, paid, refunded, credit }), voidedByName: voidActor?.name ?? null, lines, returns, history, hasDirect: lines.some(line => line.destination === 'repair_direct'), canVoid: actor.role === 'admin' };

}

export async function receivePurchase(input: PurchaseInput) { return receivePurchaseForSession(await requirePermission('purchases:write'), input); }
export async function receivePurchaseForSession(actor: Actor, input: PurchaseInput) {
  if (!input || typeof input !== 'object' || typeof input.requestId !== 'string' || !uuid.test(input.requestId) || typeof input.supplierId !== 'string' || (input.supplierId !== '' && !uuid.test(input.supplierId)) || typeof input.locationId !== 'string' || (input.locationId !== '' && !uuid.test(input.locationId)) || typeof input.purchasedOn !== 'string' || !validDate(input.purchasedOn) || typeof input.notes !== 'string' || input.notes.length > 2000 || !Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 30) throw new Error('Comprueba los datos de la compra.');
  let cents = 0n;
  for (const line of input.lines) {
    if (!line || typeof line.productId !== 'string' || !uuid.test(line.productId) || typeof line.quantity !== 'string' || !quantity.test(line.quantity) || !/[1-9]/.test(line.quantity) || typeof line.unitCost !== 'string' || !money.test(line.unitCost)) throw new Error('Comprueba los productos, cantidades y costos.');
    cents += (scaled(line.quantity, 3) * scaled(line.unitCost, 2) + 500n) / 1000n;
  }
  if (cents > 99_999_999_999_999n) throw new Error('El total excede el límite permitido.');
  if (cents === 0n && input.payment) throw new Error('La compra sin importe no requiere pago.');
  const total = moneyFromCents(cents), code = `CO-${input.requestId.replace(/-/g, '').toUpperCase()}`;
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write');
    const [existing] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.id, input.requestId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).limit(1);
    if (existing) throw new Error('Esta solicitud ya fue registrada. Revisa el historial antes de volver a intentarlo.');
    if (input.supplierId) {
      const [supplier] = await tx.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, actor.organizationId), eq(suppliers.isActive, true))).limit(1);
      if (!supplier) throw new Error('Proveedor activo no encontrado.');
    }
    const [purchase] = await tx.insert(purchases).values({ id: input.requestId, organizationId: actor.organizationId, workshopId: actor.workshopId, supplierId: input.supplierId || null, code, status: 'received', purchasedOn: input.purchasedOn, receivedAt: new Date(), subtotal: total, discount: '0', total, notes: input.notes.trim() || null, createdBy: actor.userId }).returning({ id: purchases.id, code: purchases.code });
    for (const line of input.lines) {
      const [product] = await tx.select({ id: products.id, name: products.name }).from(products).where(and(eq(products.id, line.productId), eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId), eq(products.isActive, true))).limit(1);
      if (!product) throw new Error('Producto activo no encontrado en este taller.');
      const lineId = randomUUID();
      await tx.insert(purchaseLines).values({ id: lineId, organizationId: actor.organizationId, workshopId: actor.workshopId, purchaseId: purchase.id, productId: product.id, destination: 'inventory', description: product.name, quantity: line.quantity, unitCost: line.unitCost });
      const movement = await applyInventoryMovement(tx, actor, { productId: product.id, locationId: input.locationId, quantity: line.quantity, unitCost: line.unitCost, type: 'purchase_receipt', referenceType: 'purchase_line', referenceId: lineId, reason: `Recepción ${purchase.code}` });
      await tx.update(purchaseLines).set({ inventoryMovementId: movement.id }).where(and(eq(purchaseLines.id, lineId), eq(purchaseLines.organizationId, actor.organizationId), eq(purchaseLines.workshopId, actor.workshopId)));
    }
    if (input.payment) await insertPayment(tx, actor, purchase.id, { ...input.payment, amount: total });
    return purchase;
  });
}

export type DirectPurchaseInput = { requestId:string; orderId:string; revision:number; supplierId:string; description:string; quantity:string; unitCost:string; purchasedOn:string; notes:string; payment?:Omit<PaymentInput,'amount'> | null };
export async function receiveDirectPurchase(input:DirectPurchaseInput) { return receiveDirectPurchaseForSession(await requirePermission('purchases:write'),input); }
export async function receiveDirectPurchaseForSession(actor:Actor,input:DirectPurchaseInput) {
  if (!input || typeof input !== 'object' || !['requestId','orderId','supplierId','description','quantity','unitCost','purchasedOn','notes'].every(k=>typeof input[k as keyof DirectPurchaseInput]==='string') || !uuid.test(input.requestId) || !uuid.test(input.orderId) || !Number.isSafeInteger(input.revision) || input.revision<0 || (input.supplierId && !uuid.test(input.supplierId)) || !input.description.trim() || input.description.trim().length>200 || input.notes.length>2000 || !quantity.test(input.quantity) || !/[1-9]/.test(input.quantity) || !money.test(input.unitCost) || !validDate(input.purchasedOn)) throw new Error('Comprueba los datos de la compra.');
  const cents=(scaled(input.quantity,3)*scaled(input.unitCost,2)+500n)/1000n;
  if(cents>99_999_999_999_999n) throw new Error('El total excede el límite permitido.');
  if(cents===0n && input.payment) throw new Error('La compra sin importe no requiere pago.');
  const total=moneyFromCents(cents),code=`CO-${input.requestId.replace(/-/g,'').toUpperCase()}`;
  return dbTx.transaction(async tx=>{
    await lockActor(tx,actor,'purchases:write');
    const [order]=await tx.select({id:repairOrders.id,status:repairOrders.status,revision:repairOrders.revision}).from(repairOrders).where(and(eq(repairOrders.id,input.orderId),eq(repairOrders.organizationId,actor.organizationId),eq(repairOrders.workshopId,actor.workshopId))).for('update');
    if(!order) throw new Error('Orden no encontrada.');
    if(order.revision!==input.revision) throw new Error('La orden fue actualizada por otra persona. Actualiza la página.');
    if(!['received','diagnosis','in_progress','waiting_parts'].includes(order.status)) throw new Error('La orden no admite compras directas.');
    const [existing]=await tx.select({id:purchases.id}).from(purchases).where(eq(purchases.id,input.requestId)).limit(1);
    if(existing) throw new Error('Esta solicitud ya fue registrada.');
    if(input.supplierId){const [supplier]=await tx.select({id:suppliers.id}).from(suppliers).where(and(eq(suppliers.id,input.supplierId),eq(suppliers.organizationId,actor.organizationId),eq(suppliers.isActive,true))).limit(1);if(!supplier)throw new Error('Proveedor activo no encontrado.');}
    await tx.insert(purchases).values({id:input.requestId,organizationId:actor.organizationId,workshopId:actor.workshopId,supplierId:input.supplierId||null,code,status:'received',purchasedOn:input.purchasedOn,receivedAt:new Date(),subtotal:total,discount:'0',total,notes:input.notes.trim()||null,createdBy:actor.userId});
    const lineId=randomUUID();
    await tx.insert(purchaseLines).values({id:lineId,organizationId:actor.organizationId,workshopId:actor.workshopId,purchaseId:input.requestId,repairOrderId:order.id,destination:'repair_direct',description:input.description.trim(),quantity:input.quantity,unitCost:input.unitCost});
    await tx.insert(repairExpenses).values({organizationId:actor.organizationId,workshopId:actor.workshopId,repairOrderId:order.id,purchaseLineId:lineId,description:input.description.trim(),category:'Repuesto de compra directa',amount:total,incurredOn:input.purchasedOn});
    if(input.payment) await insertPayment(tx,actor,input.requestId,{...input.payment,amount:total});
    await tx.update(repairOrders).set({revision:order.revision+1,updatedAt:new Date()}).where(eq(repairOrders.id,order.id));
    await tx.insert(auditLogs).values({organizationId:actor.organizationId,workshopId:actor.workshopId,actorUserId:actor.userId,action:'repair.direct_purchase',entityType:'repair_order',entityId:order.id,metadata:{purchaseId:input.requestId,lineId}});
    return {id:input.requestId,code};
  });
}
