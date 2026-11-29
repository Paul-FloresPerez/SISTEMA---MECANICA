'use client';
import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { PackagePlus, Receipt, Plus, Trash2 } from 'lucide-react';
import { EmptyState } from '../components/common/EmptyState';
import { Modal } from '../components/common/Modal';
import { getTodayIso } from '../utils/calculations';
import { receivePurchaseAction, getPurchaseAction } from '@/app/(taller)/compras-gastos/purchase-actions';
import type { getPurchaseForSession, getPurchaseOptionsForSession, listPurchasesForSession } from '../purchases/service';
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

export function PurchasesSection({ suppliers, options, purchases }: { suppliers: SupplierView[]; options: Options; purchases: Summary[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [requestId, setRequestId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [purchasedOn, setPurchasedOn] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, startTransition] = useTransition();
  const [loadingDetail, startDetail] = useTransition();
  const begin = () => { setRequestId(crypto.randomUUID()); setSupplierId(''); setLocationId(''); setPurchasedOn(getTodayIso()); setNotes(''); setLines([blankLine()]); setError(''); setNotice(''); setOpen(true); };
  const updateLine = (key: string, patch: Partial<Line>) => setLines(items => items.map(item => item.key === key ? { ...item, ...patch } : item));
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    startTransition(async () => {
      const result = await receivePurchaseAction({ requestId, supplierId, locationId, purchasedOn, notes, lines: lines.map(({ productId, quantity, unitCost }) => ({ productId, quantity, unitCost })) });
      if (result.error) setError(result.error); else { setOpen(false); setNotice(`Compra ${result.code} recibida.`); router.refresh(); }
    });
  };
  const showDetail = (id: string) => {
    setDetail(null); setDetailError(''); setDetailOpen(true);
    startDetail(async () => { const result = await getPurchaseAction(id); if (result.error) setDetailError(result.error); else setDetail(result.purchase); });
  };
  return <div className="space-y-5">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"><p className="text-xs text-slate-500 dark:text-slate-400">Las compras recibidas actualizan el inventario. Los pagos y gastos están pendientes.</p><button type="button" className={primary} onClick={begin}><PackagePlus className="w-4 h-4" aria-hidden="true" />Nueva compra para almacén</button></div>
    {notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{notice}</p>}
    {purchases.length === 0 ? <EmptyState icon={Receipt} title="Aún no hay compras" description="Registra la primera recepción de productos para almacén." actionLabel="Nueva compra" onAction={begin} /> : <div className="bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="hidden md:block overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-slate-50 dark:bg-[#0F141C] text-slate-500"><tr><th className="p-3">Código</th><th className="p-3">Fecha</th><th className="p-3">Proveedor</th><th className="p-3">Estado</th><th className="p-3 text-right">Total</th><th className="p-3 text-right">Detalle</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{purchases.map(p => <tr key={p.id}><td className="p-3 font-mono-num break-all">{p.code}</td><td className="p-3 whitespace-nowrap">{p.purchasedOn}</td><td className="p-3">{p.supplierName ?? 'Sin proveedor identificado'}</td><td className="p-3">{labels[p.status] ?? p.status}</td><td className="p-3 text-right font-mono-num">{amount(p.total)}</td><td className="p-3 text-right"><button className={secondary} type="button" onClick={() => showDetail(p.id)}>Ver detalle</button></td></tr>)}</tbody></table></div>
      <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">{purchases.map(p => <article key={p.id} className="p-4 space-y-2 text-xs"><p className="font-mono-num break-all font-semibold">{p.code}</p><p>{p.purchasedOn} · {labels[p.status] ?? p.status}</p><p className="text-slate-500">{p.supplierName ?? 'Sin proveedor identificado'}</p><div className="flex items-center justify-between gap-2"><strong className="font-mono-num">{amount(p.total)}</strong><button className={secondary} type="button" onClick={() => showDetail(p.id)}>Ver detalle</button></div></article>)}</div>
    </div>}
    <Modal open={open} onClose={() => { if (!pending) setOpen(false); }} title="Compra para almacén" subtitle="La recepción incrementará las existencias." maxWidthClass="max-w-3xl"><form className="space-y-4" onSubmit={submit}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label htmlFor="purchase-supplier" className="block text-xs font-semibold mb-1">Proveedor</label><select id="purchase-supplier" className={field} value={supplierId} onChange={e => setSupplierId(e.target.value)}><option value="">Sin proveedor identificado</option>{suppliers.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div><div><label htmlFor="purchase-date" className="block text-xs font-semibold mb-1">Fecha de compra</label><input id="purchase-date" className={field} type="date" required value={purchasedOn} onChange={e => setPurchasedOn(e.target.value)} /></div><div><label htmlFor="purchase-location" className="block text-xs font-semibold mb-1">Ubicación de destino</label><select id="purchase-location" className={field} value={locationId} onChange={e => setLocationId(e.target.value)}><option value="">Almacén principal (predeterminado)</option>{options.locations.filter(l => !l.isDefault).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div></div>
      <div className="space-y-3"><div className="flex items-center justify-between gap-2"><h3 className="text-xs font-bold">Productos</h3><button type="button" className={secondary} disabled={lines.length >= 30 || pending} onClick={() => setLines(items => [...items, blankLine()])}><Plus className="w-3 h-3 inline mr-1" aria-hidden="true" />Agregar producto</button></div>{lines.map((line, index) => <div key={line.key} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0F141C]"><div className="sm:col-span-5"><label htmlFor={`purchase-product-${line.key}`} className="block text-xs font-semibold mb-1">Producto {index + 1}</label><select id={`purchase-product-${line.key}`} className={field} required value={line.productId} onChange={e => updateLine(line.key, { productId: e.target.value })}><option value="">Selecciona un producto</option>{options.items.map(p => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}</select></div><div className="sm:col-span-3"><label htmlFor={`purchase-qty-${line.key}`} className="block text-xs font-semibold mb-1">Cantidad</label><input id={`purchase-qty-${line.key}`} className={field} type="number" required min="0.001" max="99999999999.999" step="0.001" value={line.quantity} onChange={e => updateLine(line.key, { quantity: e.target.value })} /></div><div className="sm:col-span-3"><label htmlFor={`purchase-cost-${line.key}`} className="block text-xs font-semibold mb-1">Costo unitario (S/)</label><input id={`purchase-cost-${line.key}`} className={field} type="number" required min="0" max="999999999999.99" step="0.01" value={line.unitCost} onChange={e => updateLine(line.key, { unitCost: e.target.value })} /></div><div className="sm:col-span-1 flex sm:items-end"><button type="button" className={secondary} aria-label={`Quitar producto ${index + 1}`} disabled={lines.length === 1 || pending} onClick={() => setLines(items => items.filter(item => item.key !== line.key))}><Trash2 className="w-4 h-4" aria-hidden="true" /></button></div></div>)}</div>
      <div><label htmlFor="purchase-notes" className="block text-xs font-semibold mb-1">Observaciones</label><textarea id="purchase-notes" className={field} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></div><p className="text-xs text-slate-500 dark:text-slate-400">El total se calcula al confirmar. No se registran pagos ni movimientos de caja.</p>{error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={pending} onClick={() => setOpen(false)}>Cancelar</button><button type="submit" className={primary} disabled={pending}>{pending ? 'Registrando...' : 'Confirmar recepción'}</button></div>
    </form></Modal>
    <Modal open={detailOpen} onClose={() => setDetailOpen(false)} title="Detalle de compra" maxWidthClass="max-w-3xl">{loadingDetail ? <p role="status" className="text-xs text-slate-500">Cargando detalle...</p> : detailError ? <p role="alert" className="text-xs text-rose-600">{detailError}</p> : detail && <div className="space-y-4 text-xs"><div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><p><strong>Código:</strong> <span className="font-mono-num break-all">{detail.code}</span></p><p><strong>Fecha:</strong> {detail.purchasedOn}</p><p><strong>Proveedor:</strong> {detail.supplierName ?? 'Sin proveedor identificado'}</p><p><strong>Estado:</strong> {labels[detail.status] ?? detail.status}</p></div><div className="overflow-x-auto"><table className="w-full min-w-[500px] text-left"><thead className="text-slate-500"><tr><th className="p-2">Producto</th><th className="p-2">Ubicación</th><th className="p-2 text-right">Cantidad</th><th className="p-2 text-right">Costo unitario</th><th className="p-2 text-right">Importe</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{detail.lines.map(line => <tr key={line.id}><td className="p-2">{line.name}</td><td className="p-2">{line.location ?? 'No disponible'}</td><td className="p-2 text-right font-mono-num">{line.quantity}</td><td className="p-2 text-right font-mono-num">{amount(line.unitCost)}</td><td className="p-2 text-right font-mono-num">{amount(line.total)}</td></tr>)}</tbody></table></div><p className="text-right font-semibold">Total: <span className="font-mono-num">{amount(detail.total)}</span></p>{detail.notes && <p className="whitespace-pre-wrap"><strong>Observaciones:</strong> {detail.notes}</p>}</div>}</Modal>
  </div>;
}
