'use server';
import { revalidatePath } from 'next/cache';
import { receivePurchase, getPurchase, type PurchaseInput } from '@/src/purchases/service';
function publicError(error: unknown) { return error instanceof Error && /^(Comprueba|El total|Esta solicitud|Proveedor activo|Producto activo|Ubicación activa|El almacén principal|El valor total|Compra no encontrada)/.test(error.message) ? error.message : 'No se pudo procesar la compra. Comprueba los datos y permisos.'; }
export async function receivePurchaseAction(input: PurchaseInput) {
  try { const result = await receivePurchase(input); revalidatePath('/compras-gastos'); revalidatePath('/inventario'); return { ...result, error: '' }; }
  catch (error) { return { id: '', code: '', error: publicError(error) }; }
}
export async function getPurchaseAction(id: string) {
  try { return { purchase: await getPurchase(id), error: '' }; }
  catch (error) { return { purchase: null, error: publicError(error) }; }
}
