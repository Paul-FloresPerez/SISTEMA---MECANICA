'use server';
import { revalidatePath } from 'next/cache';
import { createRepair, type RepairInput } from '@/src/repairs/service';
export async function createRepairAction(input: RepairInput) {
  try { const order = await createRepair(input); revalidatePath('/reparaciones'); return {id:order.id,error:''}; }
  catch (error) { console.error('Error al recibir motocicleta:', error instanceof Error ? error.name : 'UnknownError'); return {id:'',error:'No se pudo registrar la orden. Comprueba los datos, tus permisos y que la solicitud no se haya registrado antes.'}; }
}
