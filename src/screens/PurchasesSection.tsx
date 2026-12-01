'use client';
import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { PackagePlus, Receipt, Plus, Trash2 } from 'lucide-react';
import { EmptyState } from '../components/common/EmptyState';
import { Modal } from '../components/common/Modal';
import { getTodayIso } from '../utils/calculations';
import { receivePurchaseAction, getPurchaseAction, payPurchaseAction, voidPurchasePaymentAction, returnPurchaseAction, refundPurchaseAction, voidPurchaseAction } from '@/app/(taller)/compras-gastos/purchase-actions';
import type { PaymentInput, getPurchaseForSession, getPurchaseOptionsForSession, listPurchasesForSession } from '../purchases/service';
import type { SupplierView } from '../suppliers/filter';

type Summary = Awaited<ReturnType<typeof listPurchasesForSession>>[number];
type Options = Awaited<ReturnType<typeof getPurchaseOptionsForSession>>;
type Detail = Awaited<ReturnType<typeof getPurchaseForSession>>;
type Line = { key: string; productId: string; quantity: string; unitCost: string };
const field = 'w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0F141C] border border-slate-200 dark:border-slate-700 rounded-lg';
const secondary = 'px-3 py-2 text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50';
const primary = 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-50';
const labels: Record<string, string> = { draft: 'Borrador', ordered: 'Ordenada', received: 'Recibida', cancelled: 'Cancelada', voided: 'Anulada' };
const blankLine = (): Line => ({ key: crypto.randomUUID(), productId: '', quantity: '', unitCost: '' });
const amount = (value: string | null) => value === null ? 'No disponible' : `S/ ${Number(value).toFixed(2)}`;

const methods = { cash: 'Efectivo', yape: 'Yape', plin: 'Plin', bank_transfer: 'Transferencia' } as const;
const states = { pending: 'Pendiente', partial: 'Pago parcial', paid: 'Pagada', no_payment_required: 'Sin importe', credit: 'Saldo a favor', voided: 'Anulada' } as const;
const todayInLima = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const newPayment = (): PaymentInput => ({ requestId: crypto.randomUUID(), amount: '', method: 'cash', paidOn: todayInLima(), reference: '', notes: '' });
function PaymentFields({ value, onChange, showAmount }: { value: PaymentInput; onChange: (value: PaymentInput) => void; showAmount: boolean }) {
  return <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    {showAmount && <div><label htmlFor="pay-amount" className="block text-xs font-semibold mb-1">Importe (S/)</label><input id="pay-amount" className={field} type="number" min="0.01" max="999999999999.99" step="0.01" required value={value.amount} onChange={e => onChange({ ...value, amount: e.target.value })} /></div>}
    <div><label htmlFor="pay-method" className="block text-xs font-semibold mb-1">Medio de pago</label><select id="pay-method" className={field} value={value.method} onChange={e => onChange({ ...value, method: e.target.value as PaymentInput['method'] })}>{Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
    <div><label htmlFor="pay-date" className="block text-xs font-semibold mb-1">Fecha de pago</label><input id="pay-date" className={field} type="date" max={todayInLima()} required value={value.paidOn} onChange={e => onChange({ ...value, paidOn: e.target.value })} /></div>
    <div><label htmlFor="pay-reference" className="block text-xs font-semibold mb-1">Referencia (opcional)</label><input id="pay-reference" className={field} maxLength={160} value={value.reference} onChange={e => onChange({ ...value, reference: e.target.value })} /></div>
    <div className="sm:col-span-2"><label htmlFor="pay-notes" className="block text-xs font-semibold mb-1">Observaciones del pago (opcional)</label><textarea id="pay-notes" className={field} maxLength={2000} value={value.notes} onChange={e => onChange({ ...value, notes: e.target.value })} /></div>
  </div>;
}

export function PurchasesSection({ suppliers, options, purchases }: { suppliers: SupplierView[]; options: Options; purchases: Summary[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [purchasedOn, setPurchasedOn] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [immediate, setImmediate] = useState(false);
  const [payment, setPayment] = useState<PaymentInput | null>(null);
  const [showRefund, setShowRefund] = useState(false);
  const [refundError, setRefundError] = useState('');
  const [showPayment, setShowPayment] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [paymentPending, startPayment] = useTransition();
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnId, setReturnId] = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
  const [returnError, setReturnError] = useState('');
  const [voidPurchaseOpen, setVoidPurchaseOpen] = useState(false);
  const [purchaseVoidReason, setPurchaseVoidReason] = useState('');
  const [purchaseVoidError, setPurchaseVoidError] = useState('');
  const [voidId, setVoidId] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, startTransition] = useTransition();
  const [loadingDetail, startDetail] = useTransition();
  const begin = () => { setRequestId(crypto.randomUUID()); setSupplierId(''); setLocationId(''); setPurchasedOn(getTodayIso()); setNotes(''); setLines([blankLine()]); setImmediate(false); setPayment(newPayment()); setError(''); setNotice(''); setOpen(true); };
  const updateLine = (key: string, patch: Partial<Line>) => setLines(items => items.map(item => item.key === key ? { ...item, ...patch } : item));
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    startTransition(async () => {
      const result = await receivePurchaseAction({ requestId, supplierId, locationId, purchasedOn, notes, payment: immediate && payment ? { requestId: payment.requestId, method: payment.method, paidOn: payment.paidOn, reference: payment.reference, notes: payment.notes } : null, lines: lines.map(({ productId, quantity, unitCost }) => ({ productId, quantity, unitCost })) });
      if (result.error) setError(result.error); else { setOpen(false); setNotice(`Compra ${result.code} recibida.`); router.refresh(); }
    });
  };
  const showDetail = (id: string) => {
    setDetail(null); setDetailError(''); setVoidPurchaseOpen(false); setPurchaseVoidReason(''); setPurchaseVoidError(''); setShowRefund(false); setRefundError(''); setVoidId(''); setVoidReason(''); setVoidError(''); setReturnOpen(false); setReturnId(''); setReturnReason(''); setReturnQuantities({}); setReturnError(''); setShowPayment(false); setPaymentError(''); setPayment(newPayment()); setDetailOpen(true);
    startDetail(async () => { const result = await getPurchaseAction(id); if (result.error) setDetailError(result.error); else setDetail(result.purchase); });
  };
  const submitPayment = (event: React.FormEvent) => {
    event.preventDefault(); if (!detail || !payment) return; setPaymentError('');
    startPayment(async () => {
      const result = await payPurchaseAction(detail.id, payment);
      if (result.error) { setPaymentError(result.error); return; }
      const updated = await getPurchaseAction(detail.id);
      if (updated.error) { setDetailError(updated.error); setDetail(null); } else setDetail(updated.purchase);
      setShowPayment(false); setPayment(newPayment()); router.refresh();
    });
  };
  const submitRefund = (event: React.FormEvent) => {
    event.preventDefault(); if (!detail || !payment) return; setRefundError('');
    startPayment(async () => {
      const result = await refundPurchaseAction(detail.id, payment);
      if (result.error) { setRefundError(result.error); return; }
      const updated = await getPurchaseAction(detail.id);
      if (updated.error) { setDetailError(updated.error); setDetail(null); } else setDetail(updated.purchase);
      setShowRefund(false); setPayment(newPayment()); router.refresh();
    });
  };
  const submitVoid = (event: React.FormEvent) => {
    event.preventDefault(); if (!detail || !voidId) return; setVoidError('');
    startPayment(async () => {
      const result = await voidPurchasePaymentAction(detail.id, voidId, voidReason);
      if (result.error) { setVoidError(result.error); return; }
      const updated = await getPurchaseAction(detail.id);
      if (updated.error) { setDetailError(updated.error); setDetail(null); } else setDetail(updated.purchase);
      setVoidId(''); setVoidReason(''); router.refresh();
    });
  };
  const submitPurchaseVoid = (event: React.FormEvent) => {
    event.preventDefault(); if (!detail) return; setPurchaseVoidError('');
    startPayment(async () => {
      const result = await voidPurchaseAction(detail.id, purchaseVoidReason, detail.hasDirect ? detail.lines[0]?.repairRevision ?? undefined : undefined);
      if (result.error) { setPurchaseVoidError(result.error); return; }
      const updated = await getPurchaseAction(detail.id);
      if (updated.error) { setDetailError(updated.error); setDetail(null); } else setDetail(updated.purchase);
      setVoidPurchaseOpen(false); router.refresh();
    });
  };
  const submitReturn = (event: React.FormEvent) => {
    event.preventDefault(); if (!detail) return; setReturnError('');
    const lines = Object.entries(returnQuantities).filter(([, quantity]) => quantity !== '' && Number(quantity) > 0).map(([lineId, quantity]) => ({ lineId, quantity }));
    startPayment(async () => {
      const result = await returnPurchaseAction(detail.id, { requestId: returnId, reason: returnReason, lines, revision: detail.hasDirect ? detail.lines[0]?.repairRevision ?? undefined : undefined });
      if (result.error) { setReturnError(result.error); return; }
      const updated = await getPurchaseAction(detail.id);
      if (updated.error) { setDetailError(updated.error); setDetail(null); } else setDetail(updated.purchase);
      setReturnOpen(false); setReturnReason(''); setReturnQuantities({}); router.refresh();
    });
  };
  return <div className="space-y-5">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"><p className="text-xs text-slate-500 dark:text-slate-400">Las compras de almacén actualizan el inventario; las compras directas se vinculan a una reparación. Los pagos se registran manualmente.</p><button type="button" className={primary} onClick={begin}><PackagePlus className="w-4 h-4" aria-hidden="true" />Nueva compra para almacén</button></div>
    {notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{notice}</p>}
    {purchases.length === 0 ? <EmptyState icon={Receipt} title="Aún no hay compras" description="Registra la primera recepción de productos para almacén." actionLabel="Nueva compra" onAction={begin} /> : <div className="bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="hidden md:block overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-slate-50 dark:bg-[#0F141C] text-slate-500"><tr><th className="p-3">Código</th><th className="p-3">Fecha</th><th className="p-3">Proveedor</th><th className="p-3">Estado</th><th className="p-3 text-right">Total</th><th className="p-3 text-right">Neto</th><th className="p-3 text-right">Pagado</th><th className="p-3 text-right">Saldo</th><th className="p-3">Pago</th><th className="p-3 text-right">Detalle</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{purchases.map(p => <tr key={p.id}><td className="p-3 font-mono-num break-all">{p.code}</td><td className="p-3 whitespace-nowrap">{p.purchasedOn}</td><td className="p-3">{p.supplierName ?? 'Sin proveedor identificado'}</td><td className="p-3">{labels[p.status] ?? p.status}</td><td className="p-3 text-right font-mono-num">{amount(p.total)}</td><td className="p-3 text-right font-mono-num">{amount(p.net)}</td><td className="p-3 text-right font-mono-num">{amount(p.paid)}</td><td className="p-3 text-right font-mono-num">{amount(p.balance)}</td><td className="p-3">{states[p.financialStatus]}{Number(p.favor) > 0 && ` · ${amount(p.favor)}`}</td><td className="p-3 text-right"><button className={secondary} type="button" onClick={() => showDetail(p.id)}>Ver detalle</button></td></tr>)}</tbody></table></div>
      <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">{purchases.map(p => <article key={p.id} className="p-4 space-y-2 text-xs"><p className="font-mono-num break-all font-semibold">{p.code}</p><p>{p.purchasedOn} · {labels[p.status] ?? p.status}</p><p className="text-slate-500">{p.supplierName ?? 'Sin proveedor identificado'}</p><p>Neto: {amount(p.net)} · Pagado: {amount(p.paid)} · Saldo: {amount(p.balance)} · {states[p.financialStatus]}{Number(p.favor) > 0 && ` · ${amount(p.favor)}`}</p><div className="flex items-center justify-between gap-2"><strong className="font-mono-num">{amount(p.total)}</strong><button className={secondary} type="button" onClick={() => showDetail(p.id)}>Ver detalle</button></div></article>)}</div>
    </div>}
    <Modal open={open} onClose={() => { if (!pending) setOpen(false); }} title="Compra para almacén" subtitle="La recepción incrementará las existencias." maxWidthClass="max-w-3xl"><form className="space-y-4" onSubmit={submit}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label htmlFor="purchase-supplier" className="block text-xs font-semibold mb-1">Proveedor</label><select id="purchase-supplier" className={field} value={supplierId} onChange={e => setSupplierId(e.target.value)}><option value="">Sin proveedor identificado</option>{suppliers.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div><div><label htmlFor="purchase-date" className="block text-xs font-semibold mb-1">Fecha de compra</label><input id="purchase-date" className={field} type="date" required value={purchasedOn} onChange={e => setPurchasedOn(e.target.value)} /></div><div><label htmlFor="purchase-location" className="block text-xs font-semibold mb-1">Ubicación de destino</label><select id="purchase-location" className={field} value={locationId} onChange={e => setLocationId(e.target.value)}><option value="">Almacén principal (predeterminado)</option>{options.locations.filter(l => !l.isDefault).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div></div>
      <div className="space-y-3"><div className="flex items-center justify-between gap-2"><h3 className="text-xs font-bold">Productos</h3><button type="button" className={secondary} disabled={lines.length >= 30 || pending} onClick={() => setLines(items => [...items, blankLine()])}><Plus className="w-3 h-3 inline mr-1" aria-hidden="true" />Agregar producto</button></div>{lines.map((line, index) => <div key={line.key} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0F141C]"><div className="sm:col-span-5"><label htmlFor={`purchase-product-${line.key}`} className="block text-xs font-semibold mb-1">Producto {index + 1}</label><select id={`purchase-product-${line.key}`} className={field} required value={line.productId} onChange={e => updateLine(line.key, { productId: e.target.value })}><option value="">Selecciona un producto</option>{options.items.map(p => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></div><div className="sm:col-span-3"><label htmlFor={`purchase-qty-${line.key}`} className="block text-xs font-semibold mb-1">Cantidad</label><input id={`purchase-qty-${line.key}`} className={field} type="number" required min="0.001" max="99999999999.999" step="0.001" value={line.quantity} onChange={e => updateLine(line.key, { quantity: e.target.value })} /></div><div className="sm:col-span-3"><label htmlFor={`purchase-cost-${line.key}`} className="block text-xs font-semibold mb-1">Costo unitario (S/)</label><input id={`purchase-cost-${line.key}`} className={field} type="number" required min="0" max="999999999999.99" step="0.01" value={line.unitCost} onChange={e => updateLine(line.key, { unitCost: e.target.value })} /></div><div className="sm:col-span-1 flex sm:items-end"><button type="button" className={secondary} aria-label={`Quitar producto ${index + 1}`} disabled={lines.length === 1 || pending} onClick={() => setLines(items => items.filter(item => item.key !== line.key))}><Trash2 className="w-4 h-4" aria-hidden="true" /></button></div></div>)}</div>
      <div><label htmlFor="purchase-notes" className="block text-xs font-semibold mb-1">Observaciones</label><textarea id="purchase-notes" className={field} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></div><label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={immediate} onChange={e => setImmediate(e.target.checked)} /> Pagar el total al recibir</label>{immediate && payment && <PaymentFields value={payment} onChange={setPayment} showAmount={false} />}<p className="text-xs text-slate-500 dark:text-slate-400">El total se calcula al confirmar. Una compra sin importe no requiere pago. No se registra apertura ni cierre de caja.</p>{error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={pending} onClick={() => setOpen(false)}>Cancelar</button><button type="submit" className={primary} disabled={pending}>{pending ? 'Registrando...' : 'Confirmar recepción'}</button></div>
    </form></Modal>
    <Modal open={detailOpen} onClose={() => { if (!paymentPending) setDetailOpen(false); }} title="Detalle de compra" maxWidthClass="max-w-3xl">{loadingDetail ? <p role="status" className="text-xs text-slate-500">Cargando detalle...</p> : detailError ? <p role="alert" className="text-xs text-rose-600">{detailError}</p> : detail && <div className="space-y-4 text-xs"><div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><p><strong>Código:</strong> <span className="font-mono-num break-all">{detail.code}</span></p><p><strong>Fecha:</strong> {detail.purchasedOn}</p><p><strong>Proveedor:</strong> {detail.supplierName ?? 'Sin proveedor identificado'}</p><p><strong>Estado:</strong> {labels[detail.status] ?? detail.status}</p></div><div className="overflow-x-auto"><table className="w-full min-w-[500px] text-left"><thead className="text-slate-500"><tr><th className="p-2">Producto</th><th className="p-2">Destino</th><th className="p-2 text-right">Cantidad</th><th className="p-2 text-right">Costo unitario</th><th className="p-2 text-right">Importe</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{detail.lines.map(line => <tr key={line.id}><td className="p-2">{line.name}</td><td className="p-2">{line.destination === 'repair_direct' ? `Reparación ${line.repairCode ?? ''}` : line.location ?? 'No disponible'}</td><td className="p-2 text-right font-mono-num">{line.quantity}</td><td className="p-2 text-right font-mono-num">{amount(line.unitCost)}</td><td className="p-2 text-right font-mono-num">{amount(line.total)}</td></tr>)}</tbody></table></div><p className="text-right font-semibold">Total: <span className="font-mono-num">{amount(detail.total)}</span></p>{detail.notes && <p className="whitespace-pre-wrap"><strong>Observaciones:</strong> {detail.notes}</p>}{detail.status === 'voided' && <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300"><p className="font-semibold">Anulada · {detail.voidedAt ?? 'Fecha no disponible'} · {detail.voidedByName ?? 'Usuario no disponible'}</p><p className="whitespace-pre-wrap">Motivo: {detail.voidReason}</p></div>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-lg bg-slate-50 dark:bg-[#0F141C]"><p>Devuelto: <strong>{amount(detail.credit)}</strong></p><p>Neto: <strong>{amount(detail.net)}</strong></p><p>Pagos realizados: <strong>{amount(detail.paid)}</strong></p><p>Reembolsos recibidos: <strong>{amount(detail.refunded)}</strong></p><p>Desembolso neto: <strong>{amount(detail.disbursed)}</strong></p><p>A favor: <strong>{amount(detail.favor)}</strong></p><p>Saldo: <strong>{amount(detail.balance)}</strong></p><p>Estado: <strong>{states[detail.financialStatus]}</strong></p></div>
      {detail.hasDirect && !['received','diagnosis','in_progress','waiting_parts'].includes(detail.lines[0]?.repairStatus ?? '') && <p className="text-slate-500">La reparación ya no admite devoluciones ni anulaciones de esta compra. Los pagos y reembolsos siguen disponibles.</p>}
      {detail.status === 'received' && detail.canVoid && detail.returns.length === 0 && !detail.history.some(item=>item.status === 'confirmed') && (!detail.hasDirect || ['received','diagnosis','in_progress','waiting_parts'].includes(detail.lines[0]?.repairStatus ?? '')) && !voidPurchaseOpen && <button type="button" className={secondary} disabled={paymentPending} onClick={() => { setPurchaseVoidReason(''); setPurchaseVoidError(''); setVoidPurchaseOpen(true); }}>Anular compra</button>}
      {voidPurchaseOpen && <form className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4" onSubmit={submitPurchaseVoid}><h3 className="font-bold">Anular compra</h3><p className="text-slate-500">Solo se puede anular si no existen pagos confirmados, devoluciones ni movimientos posteriores que impidan revertir la recepción.</p><label htmlFor="purchase-void-reason" className="block font-semibold">Motivo de anulación</label><textarea id="purchase-void-reason" className={field} required maxLength={2000} value={purchaseVoidReason} onChange={e => setPurchaseVoidReason(e.target.value)} />{purchaseVoidError && <p role="alert" className="text-rose-600 dark:text-rose-400">{purchaseVoidError}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={paymentPending} onClick={() => setVoidPurchaseOpen(false)}>Cancelar</button><button type="submit" className={primary} disabled={paymentPending}>{paymentPending ? 'Anulando...' : 'Confirmar anulación de compra'}</button></div></form>}
      <div className="space-y-2"><h3 className="font-bold">Devoluciones de mercadería</h3>{detail.returns.length === 0 ? <p className="text-slate-500">Aún no hay devoluciones registradas.</p> : detail.returns.map(item => <div key={`${item.id}-${item.lineId}`} className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 space-y-1"><p className="font-semibold break-all">{item.code} · {item.returnedAt}</p><p>{item.name} · Cantidad: {item.quantity} · Crédito: {amount(item.credit)}</p><p>{item.inventoryCost === null ? 'Compra directa sin movimiento de inventario' : `Salida de inventario: ${amount(item.inventoryCost)}`} · Responsable: {item.actor ?? 'No disponible'}</p><p className="whitespace-pre-wrap">Motivo: {item.reason}</p></div>)}</div>
      {detail.status === 'received' && detail.canVoid && (!detail.hasDirect || ['received','diagnosis','in_progress','waiting_parts'].includes(detail.lines[0]?.repairStatus ?? '')) && !returnOpen && detail.lines.some(line => Number(line.quantity) > Number(line.returned)) && <button type="button" className={secondary} disabled={paymentPending} onClick={() => { setReturnId(crypto.randomUUID()); setReturnReason(''); setReturnQuantities({}); setReturnError(''); setReturnOpen(true); }}>Registrar devolución</button>}
      {returnOpen && <form className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4" onSubmit={submitReturn}><h3 className="font-bold">Devolver mercadería</h3><p className="text-slate-500">{detail.hasDirect ? 'La devolución no mueve inventario. El crédito no registra un reembolso de dinero.' : 'Se descontará de la ubicación original. El crédito no registra un reembolso de dinero.'}</p>{detail.lines.filter(line => Number(line.quantity) > Number(line.returned)).map(line => <div key={line.id}><label htmlFor={`return-${line.id}`} className="block font-semibold mb-1">{line.name} · {line.destination === 'repair_direct' ? 'Reparación' : line.location ?? 'Ubicación no disponible'} · Pendiente: {(Number(line.quantity) - Number(line.returned)).toFixed(3)}</label><input id={`return-${line.id}`} className={field} type="number" min="0" max={(Number(line.quantity) - Number(line.returned)).toFixed(3)} step="0.001" value={returnQuantities[line.id] ?? ''} onChange={e => setReturnQuantities(current => ({ ...current, [line.id]: e.target.value }))} /></div>)}<div><label htmlFor="return-reason" className="block font-semibold mb-1">Motivo de devolución</label><textarea id="return-reason" className={field} required maxLength={2000} value={returnReason} onChange={e => setReturnReason(e.target.value)} /></div>{returnError && <p role="alert" className="text-rose-600 dark:text-rose-400">{returnError}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={paymentPending} onClick={() => setReturnOpen(false)}>Cancelar</button><button type="submit" className={primary} disabled={paymentPending}>{paymentPending ? 'Registrando...' : 'Confirmar devolución'}</button></div></form>}
      <div className="space-y-2"><h3 className="font-bold">Historial de pagos y reembolsos</h3>{detail.history.length === 0 ? <p className="text-slate-500">Aún no hay pagos registrados.</p> : detail.history.map(item => <div key={item.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 space-y-1"><p><strong>{item.direction === 'inbound' ? 'Reembolso recibido' : 'Pago a proveedor'}: {amount(item.amount)}</strong> · {methods[item.method]} · {item.paidOn}</p>{item.reference && <p>Referencia: {item.reference}</p>}{item.notes && <p className="whitespace-pre-wrap">{item.notes}</p>}{item.status === 'voided' ? <div className="text-rose-700 dark:text-rose-400"><p className="font-semibold">Anulado · {item.voidedAt ?? 'Fecha no disponible'} · {item.voidedBy ?? 'Usuario no disponible'}</p><p className="whitespace-pre-wrap">Motivo: {item.voidReason ?? 'No disponible'}</p></div> : detail.status === 'received' && detail.canVoid && !voidId && <button type="button" className={secondary} disabled={paymentPending} onClick={() => { setVoidId(item.id); setVoidReason(''); setVoidError(''); }}>{item.direction === 'inbound' ? 'Anular reembolso' : 'Anular pago'}</button>}
      {voidId === item.id && <form className="space-y-2 pt-2" onSubmit={submitVoid}><p>{item.direction === 'inbound' ? 'La anulación restituye el saldo a favor. No mueve dinero.' : 'La anulación recalcula el saldo de la compra. No mueve dinero.'}</p><label htmlFor={`void-reason-${item.id}`} className="block font-semibold">Motivo de anulación</label><textarea id={`void-reason-${item.id}`} className={field} required maxLength={2000} value={voidReason} onChange={e => setVoidReason(e.target.value)} />{voidError && <p role="alert" className="text-rose-600 dark:text-rose-400">{voidError}</p>}<div className="flex gap-2"><button type="button" className={secondary} disabled={paymentPending} onClick={() => setVoidId('')}>Cancelar</button><button type="submit" className={primary} disabled={paymentPending}>{paymentPending ? 'Anulando...' : 'Confirmar anulación'}</button></div></form>}</div>)}</div>
      {detail.status === 'received' && detail.financialStatus !== 'paid' && detail.financialStatus !== 'no_payment_required' && detail.financialStatus !== 'credit' && !showPayment && !showRefund && <button type="button" className={primary} onClick={() => { setPaymentError(''); setShowPayment(true); }}>Registrar pago</button>}
      {detail.status === 'received' && detail.canVoid && Number(detail.favor) > 0 && !showRefund && !showPayment && <button type="button" className={secondary} disabled={paymentPending} onClick={() => { setPayment(newPayment()); setRefundError(''); setShowRefund(true); }}>Registrar reembolso</button>}
      {showRefund && payment && <form className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4" onSubmit={submitRefund}><h3 className="font-bold">Registrar reembolso recibido</h3><p className="text-slate-500">Disponible: {amount(detail.favor)}. Se registra el dinero recibido del proveedor.</p><PaymentFields value={payment} onChange={setPayment} showAmount />{refundError && <p role="alert" className="text-rose-600 dark:text-rose-400">{refundError}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={paymentPending} onClick={() => setShowRefund(false)}>Cancelar</button><button type="submit" className={primary} disabled={paymentPending}>{paymentPending ? 'Registrando...' : 'Confirmar reembolso'}</button></div></form>}
      {showPayment && payment && <form className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-4" onSubmit={submitPayment}><h3 className="font-bold">Registrar pago</h3><PaymentFields value={payment} onChange={setPayment} showAmount />{paymentError && <p role="alert" className="text-rose-600 dark:text-rose-400">{paymentError}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={paymentPending} onClick={() => setShowPayment(false)}>Cancelar</button><button type="submit" className={primary} disabled={paymentPending}>{paymentPending ? 'Registrando...' : 'Confirmar pago'}</button></div></form>}</div>}</Modal>
  </div>;
}
