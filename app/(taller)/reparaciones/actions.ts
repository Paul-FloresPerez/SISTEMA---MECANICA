'use server';
import { revalidatePath } from 'next/cache';
import { createRepair, updateRepair, type RepairInput, type RepairUpdate } from '@/src/repairs/service';
export async function createRepairAction(input: RepairInput) {
  try { const order = await createRepair(input); revalidatePath('/reparaciones'); return {id:order.id,error:''}; }
  catch (error) { console.error('Error al recibir motocicleta:', error instanceof Error ? error.name : 'UnknownError'); return {id:'',error:'No se pudo registrar la orden. Comprueba los datos, tus permisos y que la solicitud no se haya registrado antes.'}; }
}

export async function updateRepairAction(input: RepairUpdate) {
  try {
    await updateRepair(input);
    revalidatePath('/reparaciones');
    revalidatePath(`/reparaciones/${input.id}`);
    return { error: '' };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.startsWith('La orden fue actualizada') || message === 'Indica el motivo para regresar a En proceso.' || message === 'No hay cambios para guardar.' || message === 'Transición de estado no permitida.') return {error:message};
    return {error:'No se pudo guardar el seguimiento. Comprueba los datos y tus permisos.'};
  }
}
