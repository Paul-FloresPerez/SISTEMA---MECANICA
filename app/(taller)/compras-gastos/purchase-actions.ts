'use server';
import { revalidatePath } from 'next/cache';
import { receivePurchase, getPurchase, payPurchase, type PurchaseInput, type PaymentInput } from '@/src/purchases/service';
function publicError(error: unknown) { return error instanceof Error && /^(Comprueba|El total|El pago excede|Esta solicitud|Proveedor activo|Producto activo|Ubicación activa|El almacén principal|El valor total|Compra (?:recibida )?no encontrada)/.test(error.message) ? error.message : 'No se pudo procesar la compra. Comprueba los datos y permisos.'; }
export async function receivePurchaseAction(input: PurchaseInput) {
  try { const result = await receivePurchase(input); revalidatePath('/compras-gastos'); revalidatePath('/inventario'); return { ...result, error: '' }; }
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
