'use server';
import { revalidatePath } from 'next/cache';
import { registerInitialStock, registerManualAdjustment, type InitialStockInput, type ManualAdjustmentInput } from '@/src/inventory/service';

function publicError(error: unknown) {
  return error instanceof Error && /^(Comprueba|Ya existe|Producto activo|Ubicación activa|El almacén principal|El valor total|Las existencias|Registra primero)/.test(error.message) ? error.message : 'No se pudo registrar el movimiento. Comprueba tus permisos e intenta nuevamente.';
}
export async function registerInitialStockAction(input: InitialStockInput) {
  try { await registerInitialStock(input); revalidatePath('/inventario'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
export async function registerManualAdjustmentAction(input: ManualAdjustmentInput) {
  try { await registerManualAdjustment(input); revalidatePath('/inventario'); return { error: '' }; }
  catch (error) { return { error: publicError(error) }; }
}
