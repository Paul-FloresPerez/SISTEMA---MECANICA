import 'server-only';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { operatingExpenses, payments, paymentAllocations, auditLogs, users } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import { hasPermission } from '../auth/permissions';
import { lockActor } from '../auth/transaction-authorization';
import { voidPaymentInTransaction } from '../payments/void';
import type { getSession } from '../auth/session';
import type { PaymentInput } from '../purchases/service';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
export type ExpenseInput = { requestId: string; category: string; description: string; payee: string; amount: string; incurredOn: string; notes: string; payment?: Omit<PaymentInput, 'amount'> | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const money = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const cents = (value: string) => { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); };
const format = (value: bigint) => `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
function validDate(value: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false; const d = new Date(`${value}T00:00:00.000Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value; }
function validPayment(input: PaymentInput) {
  if (!input || typeof input !== 'object' || typeof input.requestId !== 'string' || !uuid.test(input.requestId) || typeof input.amount !== 'string' || !money.test(input.amount) || cents(input.amount) <= 0n || !['cash','yape','plin','bank_transfer'].includes(input.method) || typeof input.paidOn !== 'string' || !validDate(input.paidOn) || typeof input.reference !== 'string' || input.reference.length > 160 || typeof input.notes !== 'string' || input.notes.length > 2000) throw new Error('Comprueba los datos del pago.');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (input.paidOn > today) throw new Error('La fecha de pago no puede ser futura.');
}
function permitted(actor: Actor) { if (actor.mustChangePassword || !hasPermission(actor.role, 'purchases:read')) throw new Error('Sin autorización.'); }
const paidSql = sql<string>`coalesce((select sum(pa.amount) from payment_allocations pa join payments p on p.id = pa.payment_id where pa.operating_expense_id = operating_expenses.id and p.organization_id = operating_expenses.organization_id and p.workshop_id = operating_expenses.workshop_id and p.direction = 'outbound' and p.status = 'confirmed'), 0)::text`;
function financial<T extends { amount: string; paid: string; status: string }>(row: T) { if (row.status === 'voided') return { ...row, activeAmount: '0.00', balance: '0.00', financialStatus: 'voided' as const }; const total = cents(row.amount), paid = cents(row.paid); return { ...row, activeAmount: row.amount, balance: format(total - paid), financialStatus: paid === 0n ? 'pending' as const : paid === total ? 'paid' as const : 'partial' as const }; }

export async function listExpenses() { return listExpensesForSession(await requirePermission('purchases:read')); }
export async function listExpensesForSession(actor: Actor) {
  permitted(actor);
  const rows = await dbQuery.select({ id: operatingExpenses.id, category: operatingExpenses.category, description: operatingExpenses.description, payee: operatingExpenses.payee, amount: operatingExpenses.amount, incurredOn: operatingExpenses.incurredOn, status: operatingExpenses.status, paid: paidSql }).from(operatingExpenses).where(and(eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId))).orderBy(desc(operatingExpenses.incurredOn), desc(operatingExpenses.createdAt));
  return rows.map(financial);
}
export async function getExpense(id: string) { return getExpenseForSession(await requirePermission('purchases:read'), id); }
export async function getExpenseForSession(actor: Actor, id: string) {
  permitted(actor); if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Gasto no encontrado.');
  const [expense] = await dbQuery.select({ id: operatingExpenses.id, category: operatingExpenses.category, description: operatingExpenses.description, payee: operatingExpenses.payee, amount: operatingExpenses.amount, incurredOn: operatingExpenses.incurredOn, notes: operatingExpenses.notes, status: operatingExpenses.status, voidReason: operatingExpenses.voidReason, voidedBy: operatingExpenses.voidedBy, voidedAt: sql<string | null>`to_char(${operatingExpenses.voidedAt} at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI')`, paid: paidSql }).from(operatingExpenses).where(and(eq(operatingExpenses.id, id), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId))).limit(1);
  if (!expense) throw new Error('Gasto no encontrado.');
  const history = await dbQuery.select({ id: payments.id, amount: paymentAllocations.amount, method: payments.method, status: payments.status, paidOn: sql<string>`to_char(${payments.paidAt} at time zone 'America/Lima', 'YYYY-MM-DD')`, reference: payments.externalReference, notes: payments.note, voidReason: sql<string | null>`${auditLogs.metadata}->>'reason'`, voidedAt: sql<string | null>`to_char(${auditLogs.createdAt} at time zone 'America/Lima', 'YYYY-MM-DD HH24:MI')`, voidedBy: users.fullName }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .leftJoin(auditLogs, and(eq(auditLogs.entityId, payments.id), eq(auditLogs.entityType, 'payment'), eq(auditLogs.action, 'payment.voided'), eq(auditLogs.organizationId, actor.organizationId), eq(auditLogs.workshopId, actor.workshopId)))
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .where(and(eq(paymentAllocations.operatingExpenseId, id), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.direction, 'outbound'), inArray(payments.status, ['confirmed','voided']))).orderBy(desc(payments.paidAt), desc(payments.createdAt));
  const paid = format(history.reduce((sum, item) => sum + (item.status === 'confirmed' ? cents(item.amount) : 0n), 0n));
  const [voidActor] = expense.voidedBy ? await dbQuery.select({ name: users.fullName }).from(users).where(eq(users.id, expense.voidedBy)).limit(1) : [];
  return { ...financial({ ...expense, paid }), voidedByName: voidActor?.name ?? null, history, canVoid: actor.role === 'admin' };

}

async function insertPayment(tx: Tx, actor: Actor, expenseId: string, input: PaymentInput) {
  validPayment(input);
  const [expense] = await tx.select({ amount: operatingExpenses.amount, status: operatingExpenses.status }).from(operatingExpenses).where(and(eq(operatingExpenses.id, expenseId), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId))).for('update');
  if (!expense || !['pending','partially_paid','paid'].includes(expense.status)) throw new Error('Gasto no encontrado.');
  const [duplicate] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.workshopId, actor.workshopId), eq(payments.idempotencyKey, input.requestId))).limit(1);
  if (duplicate) throw new Error('Esta solicitud de pago ya fue registrada. Revisa el historial.');
  const [sum] = await tx.select({ paid: sql<string>`coalesce(sum(${paymentAllocations.amount}),0)::text` }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(paymentAllocations.operatingExpenseId, expenseId), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.direction, 'outbound'), eq(payments.status, 'confirmed')));
  const paid = cents(sum.paid) + cents(input.amount);
  if (paid > cents(expense.amount)) throw new Error('El pago excede el saldo pendiente.');
  const [payment] = await tx.insert(payments).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, direction: 'outbound', method: input.method, amount: input.amount, paidAt: new Date(`${input.paidOn}T12:00:00-05:00`), externalReference: input.reference.trim() || null, note: input.notes.trim() || null, status: 'confirmed', idempotencyKey: input.requestId, createdBy: actor.userId }).returning({ id: payments.id });
  await tx.insert(paymentAllocations).values({ paymentId: payment.id, operatingExpenseId: expenseId, amount: input.amount });
  await tx.update(operatingExpenses).set({ status: paid === cents(expense.amount) ? 'paid' : 'partially_paid', updatedAt: new Date() }).where(and(eq(operatingExpenses.id, expenseId), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId)));
  await tx.insert(auditLogs).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, actorUserId: actor.userId, action: 'expense.paid', entityType: 'payment', entityId: payment.id, metadata: { expenseId } });
  return payment;
}
export async function payExpense(id: string, input: PaymentInput) { return payExpenseForSession(await requirePermission('purchases:write'), id, input); }
export async function payExpenseForSession(actor: Actor, id: string, input: PaymentInput) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Gasto no encontrado.'); validPayment(input);
  return dbTx.transaction(async tx => { await lockActor(tx, actor, 'purchases:write'); return insertPayment(tx, actor, id, input); });
}
function validateReason(reason: string) { if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 2000) throw new Error('Indica un motivo de anulación de hasta 2000 caracteres.'); }
export async function voidExpensePayment(id: string, paymentId: string, reason: string) { return voidExpensePaymentForSession(await requirePermission('settings:manage'), id, paymentId, reason); }
export async function voidExpensePaymentForSession(actor: Actor, id: string, paymentId: string, reason: string) {
  if (typeof id !== 'string' || !uuid.test(id) || typeof paymentId !== 'string' || !uuid.test(paymentId)) throw new Error('Pago no encontrado.'); validateReason(reason);
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write', true);
    const [expense] = await tx.select({ amount: operatingExpenses.amount, status: operatingExpenses.status }).from(operatingExpenses).where(and(eq(operatingExpenses.id, id), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId))).for('update');
    if (!expense || !['pending','partially_paid','paid'].includes(expense.status)) throw new Error('Gasto no encontrado o anulado.');
    const allocations = await tx.select({ expenseId: paymentAllocations.operatingExpenseId }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(payments.id, paymentId), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.direction, 'outbound')));
    if (allocations.length !== 1 || allocations[0].expenseId !== id) throw new Error('Pago no encontrado.');
    await voidPaymentInTransaction(tx, actor, paymentId, reason);
    const [sum] = await tx.select({ paid: sql<string>`coalesce(sum(${paymentAllocations.amount}),0)::text` }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(paymentAllocations.operatingExpenseId, id), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.direction, 'outbound'), eq(payments.status, 'confirmed')));
    const paid = cents(sum.paid);
    if (paid > cents(expense.amount)) throw new Error('El saldo del gasto es inconsistente.');
    await tx.update(operatingExpenses).set({ status: paid === 0n ? 'pending' : paid === cents(expense.amount) ? 'paid' : 'partially_paid', updatedAt: new Date() }).where(and(eq(operatingExpenses.id, id), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId)));
  });
}
export async function voidExpense(id: string, reason: string) { return voidExpenseForSession(await requirePermission('settings:manage'), id, reason); }
export async function voidExpenseForSession(actor: Actor, id: string, reason: string) {
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Gasto no encontrado.'); validateReason(reason);
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write', true);
    const [expense] = await tx.select({ id: operatingExpenses.id, status: operatingExpenses.status }).from(operatingExpenses).where(and(eq(operatingExpenses.id, id), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId))).for('update');
    if (!expense || !['pending','partially_paid','paid'].includes(expense.status)) throw new Error('Gasto no encontrado o ya anulado.');
    const [confirmed] = await tx.select({ id: payments.id }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(paymentAllocations.operatingExpenseId, id), eq(payments.organizationId, actor.organizationId), eq(payments.workshopId, actor.workshopId), eq(payments.status, 'confirmed'))).limit(1);
    if (confirmed) throw new Error('No se puede anular: el gasto tiene pagos confirmados.');
    await tx.update(operatingExpenses).set({ status: 'voided', voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason.trim(), updatedAt: new Date() }).where(and(eq(operatingExpenses.id, id), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId)));
    await tx.insert(auditLogs).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, actorUserId: actor.userId, action: 'expense.voided', entityType: 'operating_expense', entityId: id, metadata: { reason: reason.trim() } });
  });
}
export async function createExpense(input: ExpenseInput) { return createExpenseForSession(await requirePermission('purchases:write'), input); }
export async function createExpenseForSession(actor: Actor, input: ExpenseInput) {
  if (!input || typeof input !== 'object' || typeof input.requestId !== 'string' || !uuid.test(input.requestId) || typeof input.category !== 'string' || !input.category.trim() || input.category.trim().length > 120 || typeof input.description !== 'string' || !input.description.trim() || input.description.trim().length > 240 || typeof input.payee !== 'string' || input.payee.trim().length > 160 || typeof input.amount !== 'string' || !money.test(input.amount) || cents(input.amount) <= 0n || typeof input.incurredOn !== 'string' || !validDate(input.incurredOn) || typeof input.notes !== 'string' || input.notes.length > 2000) throw new Error('Comprueba los datos del gasto.');
  return dbTx.transaction(async tx => {
    await lockActor(tx, actor, 'purchases:write');
    const [duplicate] = await tx.select({ id: operatingExpenses.id }).from(operatingExpenses).where(and(eq(operatingExpenses.id, input.requestId), eq(operatingExpenses.organizationId, actor.organizationId), eq(operatingExpenses.workshopId, actor.workshopId))).limit(1);
    if (duplicate) throw new Error('Esta solicitud de gasto ya fue registrada. Revisa el historial.');
    const [expense] = await tx.insert(operatingExpenses).values({ id: input.requestId, organizationId: actor.organizationId, workshopId: actor.workshopId, category: input.category.trim(), description: input.description.trim(), payee: input.payee.trim() || null, amount: input.amount, incurredOn: input.incurredOn, notes: input.notes.trim() || null, status: 'pending', createdBy: actor.userId }).returning({ id: operatingExpenses.id });
    if (input.payment) await insertPayment(tx, actor, expense.id, { ...input.payment, amount: input.amount });
    await tx.insert(auditLogs).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, actorUserId: actor.userId, action: 'expense.created', entityType: 'operating_expense', entityId: expense.id });
    return expense;
  });
}
