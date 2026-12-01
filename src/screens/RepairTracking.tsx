'use client';
import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Bike, User, Wrench } from 'lucide-react';
import { Modal } from '../components/common/Modal';
import { RepairParts } from './RepairParts';
import { RepairPrice } from './RepairPrice';
import { RepairPayments } from './RepairPayments';
import { DeliverRepair } from './DeliverRepair';
import { CancelRepair } from './CancelRepair';
import { DirectRepairPurchases } from './DirectRepairPurchases';
import { allowedTransitions, statusLabels } from '../repairs/policy';
import type { getRepair, repairMechanics, repairStockOptions } from '../repairs/service';
import { updateRepairAction } from '@/app/(taller)/reparaciones/actions';

type Order = NonNullable<Awaited<ReturnType<typeof getRepair>>>;
type Mechanics = Awaited<ReturnType<typeof repairMechanics>>;
type Stock = Awaited<ReturnType<typeof repairStockOptions>>;
const card = 'bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-xl';
const field = 'w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0F141C] border border-slate-200 dark:border-slate-700 rounded-lg';
const dateText = (value: Date | string | null) => value ? new Intl.DateTimeFormat('es-PE', { dateStyle:'medium', timeZone:'America/Lima' }).format(typeof value === 'string' ? new Date(`${value}T12:00:00Z`) : new Date(value)) : 'Por definir';
const momentText = (value: Date) => new Intl.DateTimeFormat('es-PE', { dateStyle:'medium', timeStyle:'short', timeZone:'America/Lima' }).format(new Date(value));

export function RepairTracking({order, canWrite, mechanics, stock, canPurchase, canReadPrice, canEditPrice, canCollect, canDeliver, canVoidPayment, suppliers}:{order:Order; canWrite:boolean; mechanics:Mechanics; stock:Stock; canPurchase:boolean; canReadPrice:boolean; canEditPrice:boolean; canCollect:boolean; canDeliver:boolean; canVoidPayment:boolean; suppliers:{id:string;name:string}[]}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [open,setOpen] = useState(false), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const [diagnosis,setDiagnosis] = useState(order.diagnosis ?? ''), [mechanic,setMechanic] = useState('keep');
  const [delivery,setDelivery] = useState(order.estimatedDelivery ?? ''), [status,setStatus] = useState<string>(order.status), [note,setNote] = useState('');
  function showForm() { setDiagnosis(order.diagnosis ?? ''); setMechanic('keep'); setDelivery(order.estimatedDelivery ?? ''); setStatus(order.status); setNote(''); setError(''); setOpen(true); }
  async function submit(e:React.FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      const result = await updateRepairAction({id:order.id,revision:order.revision,diagnosis,mechanicId:mechanic,estimatedDelivery:delivery,status,note});
      if (result.error) setError(result.error); else { setOpen(false); startRefresh(() => router.refresh()); }
    } catch { setError('No se pudo guardar el seguimiento. Vuelve a intentarlo.'); }
    finally { setBusy(false); }
  }
  const editable = canWrite && ['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status);
  return <div className="space-y-5 pb-32 lg:pb-0">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><button type="button" onClick={()=>router.push('/reparaciones')} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300"><ArrowLeft className="w-4 h-4" aria-hidden="true"/>Reparaciones</button><span className="text-slate-300">/</span><span className="font-mono-num text-sm font-bold">{order.code}</span></div>{editable && <button type="button" onClick={showForm} disabled={refreshing} className="px-4 py-2 min-h-[40px] text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg">{refreshing ? 'Actualizando...' : 'Actualizar seguimiento'}</button>}</div>
    <section className={`${card} p-5 space-y-4`}>
      <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3"><span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300"><Wrench className="w-3.5 h-3.5" aria-hidden="true"/>{statusLabels[order.status] ?? order.status}</span><span className="text-xs text-slate-500">Ingreso {dateText(order.createdAt)} · Entrega est. {dateText(order.estimatedDelivery)}</span></div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div className="flex gap-3"><User className="w-5 h-5 text-slate-500" aria-hidden="true"/><div><p className="text-xs text-slate-500">Cliente</p><p className="text-sm font-bold">{order.customer}</p></div></div><div className="flex gap-3"><Bike className="w-5 h-5 text-slate-500" aria-hidden="true"/><div><p className="text-xs text-slate-500">Motocicleta</p><p className="text-sm font-bold">{order.motorcycle}</p><p className="text-xs text-slate-500">{order.plate || 'Sin placa'} · {order.mileage === null ? 'Kilometraje no indicado' : `${order.mileage.toLocaleString('es-PE')} km`}</p></div></div></div>
      <div className="border-t border-slate-100 dark:border-slate-800 pt-4 text-xs space-y-3"><div><p className="font-semibold">Problema reportado</p><p className="text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-wrap">{order.problem}</p></div><div><p className="font-semibold">Diagnóstico</p><p className="text-slate-600 dark:text-slate-300 mt-1 whitespace-pre-wrap">{order.diagnosis || 'Pendiente de diagnóstico'}</p></div><p><span className="font-semibold">Mecánico asignado: </span>{order.mechanic || 'Sin asignar'}</p></div>
    </section>
    {order.status==='cancelled' && <p className="text-xs text-rose-700 dark:text-rose-400">Cancelada {order.cancelledAt ? `el ${momentText(order.cancelledAt)}` : ''} · Motivo: {order.cancellationReason}</p>}
    {canVoidPayment && ['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status) && <CancelRepair order={order}/>}
    {order.status==='delivered' && order.deliveredAt && <p className="text-xs text-slate-500">Entregada el {momentText(order.deliveredAt)}</p>}
    {canDeliver && order.status==='ready' && <DeliverRepair orderId={order.id} revision={order.revision} price={order.quotedTotal ?? null} balance={order.balance ?? null}/>}
    {canReadPrice && <RepairPrice orderId={order.id} revision={order.revision} price={order.quotedTotal ?? null} canEdit={canEditPrice && ['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)}/>}
    {canReadPrice && <RepairPayments orderId={order.id} revision={order.revision} received={order.received ?? '0.00'} grossReceived={order.grossReceived ?? '0.00'} refunded={order.refunded ?? '0.00'} balance={order.balance ?? null} financialStatus={order.financialStatus ?? 'undefined'} history={order.paymentHistory ?? []} canVoid={canVoidPayment && ['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)} canCollect={canCollect && ['received','diagnosis','in_progress','waiting_parts','ready'].includes(order.status)}/>}
    <DirectRepairPurchases orderId={order.id} revision={order.revision} parts={order.directParts} suppliers={suppliers} canAdd={canPurchase && ['received','diagnosis','in_progress','waiting_parts'].includes(order.status)}/>
    <RepairParts canReverse={canVoidPayment && ['received','diagnosis','in_progress','waiting_parts'].includes(order.status)} orderId={order.id} revision={order.revision} parts={order.parts} stock={stock} canAdd={canWrite && ['received','diagnosis','in_progress','waiting_parts'].includes(order.status)}/>
    <section className={`${card} p-5`}><h2 className="text-sm font-bold mb-4">Historial de seguimiento</h2>{!order.history.length ? <p className="text-xs text-slate-500">Aún no hay movimientos de seguimiento.</p> : <ol className="space-y-4">{order.history.map(event=><li key={event.id} className="border-l-2 border-slate-200 dark:border-slate-700 pl-4 text-xs"><p className="font-semibold">{event.previousStatus === null ? `Ingreso · ${statusLabels[event.nextStatus]}` : event.previousStatus === event.nextStatus ? 'Seguimiento actualizado' : `${statusLabels[event.previousStatus] ?? event.previousStatus} → ${statusLabels[event.nextStatus] ?? event.nextStatus}`}</p><p className="text-slate-500 mt-1">{momentText(event.createdAt)} · {event.actor || 'Usuario no disponible'}</p>{event.note && <p className="mt-1 whitespace-pre-wrap text-slate-600 dark:text-slate-300">{event.note}</p>}</li>)}</ol>}</section>
    <Modal open={open} onClose={()=>{if(!busy)setOpen(false);}} title="Actualizar seguimiento" subtitle={order.code}>
      <form onSubmit={submit} className="space-y-4">
        <div><label htmlFor="repair-diagnosis" className="block text-xs font-semibold mb-1">Diagnóstico</label><textarea id="repair-diagnosis" rows={4} maxLength={4000} value={diagnosis} onChange={e=>setDiagnosis(e.target.value)} className={field}/></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label htmlFor="repair-mechanic" className="block text-xs font-semibold mb-1">Mecánico asignado</label><select id="repair-mechanic" value={mechanic} onChange={e=>setMechanic(e.target.value)} className={field}><option value="keep">{order.mechanic ? `Actual: ${order.mechanic}` : 'Sin asignar'}</option>{order.mechanic && <option value="">Sin asignar</option>}{mechanics.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></div><div><label htmlFor="repair-delivery" className="block text-xs font-semibold mb-1">Entrega estimada</label><input id="repair-delivery" type="date" value={delivery} onChange={e=>setDelivery(e.target.value)} className={field}/></div></div>
        <div><label htmlFor="repair-status" className="block text-xs font-semibold mb-1">Estado</label><select id="repair-status" value={status} onChange={e=>setStatus(e.target.value)} className={field}><option value={order.status}>{statusLabels[order.status]}</option>{allowedTransitions(order.status).map(s=><option key={s} value={s}>{statusLabels[s]}</option>)}</select></div>
        <div><label htmlFor="repair-note" className="block text-xs font-semibold mb-1">{order.status === 'ready' && status === 'in_progress' ? 'Motivo del regreso (obligatorio)' : 'Observaciones (opcional)'}</label><textarea id="repair-note" rows={3} maxLength={2000} required={order.status === 'ready' && status === 'in_progress'} value={note} onChange={e=>setNote(e.target.value)} className={field}/></div>
        {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" disabled={busy} onClick={()=>setOpen(false)} className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 rounded-lg">Cancelar</button><button type="submit" disabled={busy} className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg">{busy?'Guardando...':'Guardar seguimiento'}</button></div>
      </form>
    </Modal>
  </div>;
}
