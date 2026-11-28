'use server';
import { revalidatePath } from 'next/cache';
import { saveProduct, saveCategory, type ProductInput, type CategoryInput } from '@/src/catalog/service';

export async function saveProductAction(input: ProductInput) {
  try { await saveProduct(input); revalidatePath('/inventario'); return { error: '' }; }
  catch (error) { return { error: error instanceof Error && /^(Ya existe|Selecciona|Comprueba|Producto no encontrado)/.test(error.message) ? error.message : 'No se pudo guardar el producto. Comprueba tus permisos y los datos.' }; }
}
export async function saveCategoryAction(input: CategoryInput) {
  try { await saveCategory(input); revalidatePath('/inventario'); return { error: '' }; }
  catch (error) { return { error: error instanceof Error && /^(Ya existe|Ingresa|Categoría no encontrada)/.test(error.message) ? error.message : 'No se pudo guardar la categoría. Comprueba tus permisos y los datos.' }; }
}
