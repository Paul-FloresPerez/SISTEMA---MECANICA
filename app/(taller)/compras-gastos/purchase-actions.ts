'use server';
import { revalidatePath } from 'next/cache';
import { receivePurchase, getPurchase, payPurchase, voidPurchasePayment, voidPurchase, returnPurchase, refundPurchase, type PurchaseInput, type PaymentInput, type ReturnInput } from '@/src/purchases/service';
function publicError(error: unknown) { return error instanceof Error && /^(Comprueba|El total|El pago excede|El pago ya|El reembolso excede|No se puede anular|Recepciones de compra|Esta solicitud|Proveedor activo|Producto activo|Ubicación activa|El almacén principal|El valor total|Compra (?:recibida )?no encontrada|Pago no encontrado|Indica un motivo|La fecha de pago|La compra sin importe|Partida de compra|La cantidad supera|Las existencias|Registra primero|Los créditos históricos|La orden fue actualizada|La orden no admite)/.test(error.message) ? error.message : 'No se pudo procesar la compra. Comprueba los datos y permisos.'; }
export async function receivePurchaseAction(input: PurchaseInput) {
  try { const result = await receivePurchase(input); revalidatePath('/compras-gastos'); revalidatePath('/inventario'); revalidatePath('/reparaciones'); revalidatePath('/reparaciones/[id]', 'page'); return { ...result, error: '' }; }
  catch (error) { return { id: '', code: '', error: publicError(error) }; }
}
export async function getPurchaseAction(id: string) {
  try { return { purchase: await getPurchase(id), error: '' }; }
  catch (error) { return { purchase: null, error: publicError(error) }; }
}
export async function payPurchaseAction(id: string, input: PaymentInput) {
  try { await payPurchase(id, input); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
export async function refundPurchaseAction(id: string, input: PaymentInput) {
  try { await refundPurchase(id, input); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
export async function voidPurchasePaymentAction(purchaseId: string, paymentId: string, reason: string) {
  try { await voidPurchasePayment(purchaseId, paymentId, reason); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
export async function voidPurchaseAction(purchaseId: string, reason: string, revision?:number) {
  try { await voidPurchase(purchaseId, reason, revision); revalidatePath('/compras-gastos'); revalidatePath('/inventario'); revalidatePath('/reparaciones'); revalidatePath('/reparaciones/[id]', 'page'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
export async function returnPurchaseAction(purchaseId: string, input: ReturnInput) {
  try { const result = await returnPurchase(purchaseId, input); revalidatePath('/compras-gastos'); revalidatePath('/inventario'); revalidatePath('/reparaciones'); revalidatePath('/reparaciones/[id]', 'page'); return { ...result, error: '' }; }
  catch (error) { return { id: '', code: '', error: publicError(error) }; }
}
