'use server';
import { revalidatePath } from 'next/cache';
import { receiveDirectPurchase, type DirectPurchaseInput } from '@/src/purchases/service';
import { createRepair, updateRepair, addRepairPart, setRepairPrice, collectRepairPayment, deliverRepair, voidRepairPayment, refundRepairPayment, reverseRepairPart, cancelRepair, type CancelRepairInput, type ReverseRepairPartInput, type RepairRefundInput, type VoidRepairPaymentInput, type DeliverRepairInput, type RepairPaymentInput, type RepairPriceInput, type RepairInput, type RepairUpdate, type RepairPartInput } from '@/src/repairs/service';
export async function createRepairAction(input: RepairInput) {
  try { const order = await createRepair(input); revalidatePath('/reparaciones'); return {id:order.id,error:''}; }
  catch (error) { console.error('Error al recibir motocicleta.'); return {id:'',error:'No se pudo registrar la orden. Comprueba los datos, tus permisos y que la solicitud no se haya registrado antes.'}; }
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

export async function addRepairPartAction(input:RepairPartInput) {
  try { await addRepairPart(input); revalidatePath('/reparaciones'); revalidatePath(`/reparaciones/${input.orderId}`); revalidatePath('/inventario'); return {error:''}; }
  catch(error) { const message=error instanceof Error ? error.message : ''; if (message.startsWith('La orden fue actualizada') || message==='La orden no admite repuestos.' || message==='Esta solicitud ya fue registrada.' || message==='Las existencias son insuficientes para esta salida.') return {error:message}; return {error:'No se pudo registrar el repuesto. Verifica los datos, las existencias y tus permisos.'}; }
}

export async function receiveDirectPurchaseAction(input:DirectPurchaseInput) {
  try { const result=await receiveDirectPurchase(input); revalidatePath('/compras-gastos'); revalidatePath(`/reparaciones/${input.orderId}`); return {...result,error:''}; }
  catch(error) { const message=error instanceof Error ? error.message : ''; if(message.startsWith('La orden fue actualizada') || message==='La orden no admite compras directas.' || message==='Esta solicitud ya fue registrada.' || message==='La compra sin importe no requiere pago.') return {id:'',code:'',error:message}; return {id:'',code:'',error:'No se pudo registrar la compra. Comprueba los datos y tus permisos.'}; }
}

export async function setRepairPriceAction(input:RepairPriceInput) {
  try { await setRepairPrice(input); revalidatePath('/reparaciones'); revalidatePath(`/reparaciones/${input.id}`); return {error:''}; }
  catch(error) { const message=error instanceof Error ? error.message : ''; if(message.startsWith('La orden fue actualizada') || message==='La orden no admite cambios de precio.' || message==='El precio no ha cambiado.' || message==='Indica el motivo del cambio de precio.' || message==='Comprueba el importe y el motivo.' || message==='El precio no puede ser inferior al importe neto recibido.') return {error:message}; return {error:'No se pudo guardar el precio. Comprueba los datos y tus permisos.'}; }
}

export async function collectRepairPaymentAction(input:RepairPaymentInput) {
  try {await collectRepairPayment(input);revalidatePath('/reparaciones');revalidatePath(`/reparaciones/${input.orderId}`);return {error:''};}
  catch(error) {const message=error instanceof Error ? error.message : '';if(message.startsWith('La orden fue actualizada') || message==='La orden no admite cobros.' || message==='Esta solicitud de cobro ya fue registrada.' || message==='El cobro excede el saldo pendiente.' || message==='La fecha del cobro no puede ser futura.' || message==='Comprueba los datos del cobro.') return {error:message};return {error:'No se pudo registrar el cobro. Comprueba los datos y tus permisos.'};}
}

export async function deliverRepairAction(input:DeliverRepairInput) {
  try {await deliverRepair(input);revalidatePath('/reparaciones');revalidatePath(`/reparaciones/${input.id}`);return {error:''};}
  catch(error) {const message=error instanceof Error ? error.message : '';if(message.startsWith('La orden fue actualizada') || message==='La orden debe estar lista para entrega.' || message==='Define el precio global antes de entregar.' || message==='La orden tiene un saldo pendiente.' || message==='Comprueba los datos de la entrega.') return {error:message};return {error:'No se pudo registrar la entrega. Comprueba tus permisos y vuelve a intentarlo.'};}
}

export async function voidRepairPaymentAction(input:VoidRepairPaymentInput) {
  try {await voidRepairPayment(input);revalidatePath('/reparaciones');revalidatePath(`/reparaciones/${input.orderId}`);return {error:''};}
  catch(error) {const message=error instanceof Error ? error.message : '';if(message.startsWith('La orden fue actualizada') || message==='La orden no admite anulaciones de cobros.' || message==='El pago ya no está confirmado.' || message==='No se puede anular el cobro: las devoluciones superarían los cobros.' || message==='No se puede anular la devolución: el importe neto superaría el precio.' || message==='Indica un motivo de anulación de hasta 2000 caracteres.') return {error:message};return {error:'No se pudo anular el cobro. Comprueba los datos y tus permisos.'};}
}

export async function refundRepairPaymentAction(input:RepairRefundInput) {
  try {await refundRepairPayment(input);revalidatePath('/reparaciones');revalidatePath(`/reparaciones/${input.orderId}`);return {error:''};}
  catch(error) {const message=error instanceof Error ? error.message : '';if(message.startsWith('La orden fue actualizada') || ['La orden no admite devoluciones.','Esta solicitud de devolución ya fue registrada.','La devolución excede el importe neto recibido.','La fecha de la devolución no puede ser futura.','Comprueba los datos y el motivo de la devolución.'].includes(message)) return {error:message};return {error:'No se pudo registrar la devolución. Comprueba los datos y tus permisos.'};}
}

export async function reverseRepairPartAction(input:ReverseRepairPartInput) {
  try {await reverseRepairPart(input);revalidatePath('/reparaciones');revalidatePath(`/reparaciones/${input.orderId}`);revalidatePath('/inventario');return {error:''};}
  catch(error) {const message=error instanceof Error ? error.message : '';if(message.startsWith('La orden fue actualizada') || ['La orden no admite reversiones de repuestos.','La partida ya fue revertida.','Indica un motivo de reversión de hasta 2000 caracteres.','El valor total excede el límite permitido.'].includes(message)) return {error:message};return {error:'No se pudo revertir el repuesto. Comprueba los datos y tus permisos.'};}
}

export async function cancelRepairAction(input:CancelRepairInput) {
  try {await cancelRepair(input);revalidatePath('/reparaciones');revalidatePath(`/reparaciones/${input.id}`);return {error:''};}
  catch(error) {const message=error instanceof Error ? error.message : '';if(message.startsWith('La orden fue actualizada') || ['La orden no admite cancelación.','El importe neto recibido del cliente debe ser cero.','Confirma y justifica los costos activos que se conservarán.','Comprueba el motivo y los datos de cancelación.'].includes(message)) return {error:message};return {error:'No se pudo cancelar la orden. Comprueba los datos y tus permisos.'};}
}
