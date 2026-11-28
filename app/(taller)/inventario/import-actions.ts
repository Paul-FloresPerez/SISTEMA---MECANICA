'use server';
import { revalidatePath } from 'next/cache';
import { previewInitialStockImport, confirmInitialStockImport } from '@/src/inventory/import';

function message(error: unknown) {
  return error instanceof Error && /^(Selecciona|El archivo|El contenido|Máximo|No se pudo leer|Usa la hoja|Las columnas|La plantilla|Fila )/.test(error.message) ? error.message : 'No se pudo procesar el archivo. Comprueba tus permisos e inténtalo nuevamente.';
}
export async function previewImportAction(data: FormData) {
  try { return { rows: await previewInitialStockImport(data.get('file') as File), error: '' }; }
  catch (error) { return { rows: [], error: message(error) }; }
}
export async function confirmImportAction(data: FormData) {
  try { const result = await confirmInitialStockImport(data.get('file') as File); if (result.imported) revalidatePath('/inventario'); return { ...result, error: '' }; }
  catch (error) { return { imported: 0, rows: [], error: message(error) }; }
}
