'use server';
import { revalidatePath } from 'next/cache';
import { createExpense, getExpense, payExpense, voidExpense, voidExpensePayment, type ExpenseInput } from '@/src/expenses/service';
import type { PaymentInput } from '@/src/purchases/service';
function publicError(error: unknown) { return error instanceof Error && /^(Comprueba|La fecha de pago|Esta solicitud|El pago excede|El pago ya|Gasto no encontrado|Pago no encontrado|Indica un motivo|No se puede anular|El saldo del gasto)/.test(error.message) ? error.message : 'No se pudo procesar el gasto. Comprueba los datos y permisos.'; }
export async function createExpenseAction(input: ExpenseInput) {
  try { const result = await createExpense(input); revalidatePath('/compras-gastos'); return { ...result, error: '' }; }
  catch (error) { return { id: '', error: publicError(error) }; }
}
export async function getExpenseAction(id: string) {
  try { return { expense: await getExpense(id), error: '' }; }
  catch (error) { return { expense: null, error: publicError(error) }; }
}
export async function payExpenseAction(id: string, input: PaymentInput) {
  try { await payExpense(id, input); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
export async function voidExpensePaymentAction(id: string, paymentId: string, reason: string) {
  try { await voidExpensePayment(id, paymentId, reason); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
export async function voidExpenseAction(id: string, reason: string) {
  try { await voidExpense(id, reason); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
