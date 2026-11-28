'use server';
import { revalidatePath } from 'next/cache';
import { registerInitialStock, type InitialStockInput } from '@/src/inventory/service';

export async function registerInitialStockAction(input: InitialStockInput) {
  try { await registerInitialStock(input); revalidatePath('/inventario'); return { error: '' }; }
  catch (error) { return { error: error instanceof Error && /^(Comprueba|Ya existe|Producto activo|Ubicación activa|El almacén principal|El valor total)/.test(error.message) ? error.message : 'No se pudo registrar el stock inicial. Comprueba tus permisos e intenta nuevamente.' }; }
}
