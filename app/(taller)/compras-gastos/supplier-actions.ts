'use server';
import { revalidatePath } from 'next/cache';
import { saveSupplier, setSupplierActive, type SupplierInput } from '@/src/suppliers/service';

function safeError(error: unknown) {
  return error instanceof Error && /^(Ya existe|Comprueba|Proveedor no encontrado)/.test(error.message) ? error.message : 'No se pudo guardar. Comprueba los datos y tus permisos.';
}
export async function saveSupplierAction(input: SupplierInput) {
  try { await saveSupplier(input); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: safeError(error) }; }
}
export async function setSupplierActiveAction(id: string, active: boolean) {
  try { await setSupplierActive(id, active); revalidatePath('/compras-gastos'); return { error: '' }; }
  catch (error) { return { error: safeError(error) }; }
}
