import 'server-only';
import { and, eq } from 'drizzle-orm';
import { dbTx } from '../db/client';
import { auditLogs, payments } from '../db/schema';

type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
type Scope = { organizationId: string; workshopId: string; userId: string };

// The caller must authenticate an administrator and lock every affected document
// before calling this helper, in the same transaction used by payment creation.
export async function voidPaymentInTransaction(tx: Tx, scope: Scope, paymentId: string, reason: string) {
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (!trimmed || trimmed.length > 2000) throw new Error('Indica un motivo de anulación de hasta 2000 caracteres.');
  const [payment] = await tx.select({ status: payments.status }).from(payments).where(and(eq(payments.id, paymentId), eq(payments.organizationId, scope.organizationId), eq(payments.workshopId, scope.workshopId))).for('update');
  if (!payment) throw new Error('Pago no encontrado.');
  if (payment.status !== 'confirmed') throw new Error('El pago ya no está confirmado.');
  await tx.update(payments).set({ status: 'voided', updatedAt: new Date() }).where(and(eq(payments.id, paymentId), eq(payments.organizationId, scope.organizationId), eq(payments.workshopId, scope.workshopId), eq(payments.status, 'confirmed')));
  await tx.insert(auditLogs).values({ organizationId: scope.organizationId, workshopId: scope.workshopId, actorUserId: scope.userId, action: 'payment.voided', entityType: 'payment', entityId: paymentId, metadata: { reason: trimmed } });
}
