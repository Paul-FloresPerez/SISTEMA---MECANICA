'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Search, Truck, Edit3 } from 'lucide-react';
import { Modal } from '../components/common/Modal';
import { EmptyState } from '../components/common/EmptyState';
import { saveSupplierAction, setSupplierActiveAction } from '@/app/(taller)/compras-gastos/supplier-actions';
import { filterSuppliers, type SupplierView as Supplier } from '../suppliers/filter';
import { PurchasesSection } from './PurchasesSection';
import { ExpensesSection } from './ExpensesSection';
import type { listExpensesForSession } from '../expenses/service';
import type { getPurchaseOptionsForSession, listPurchasesForSession } from '../purchases/service';

type Fields = { name: string; taxId: string; contactName: string; phone: string; email: string };
const blank: Fields = { name: '', taxId: '', contactName: '', phone: '', email: '' };
const field = 'w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0F141C] border border-slate-200 dark:border-slate-700 rounded-lg';
const secondary = 'px-3 py-2 text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg disabled:opacity-50';
const primary = 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-50';

export function SuppliersPage({ suppliers, options, purchases, expenses }: { suppliers: Supplier[]; options: Awaited<ReturnType<typeof getPurchaseOptionsForSession>>; purchases: Awaited<ReturnType<typeof listPurchasesForSession>>; expenses: Awaited<ReturnType<typeof listExpensesForSession>> }) {
  const router = useRouter();
  const [tab, setTab] = useState<'suppliers' | 'purchases' | 'expenses'>('suppliers');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState<Fields>(blank);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<Supplier | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, startTransition] = useTransition();
  const filtered = useMemo(() => filterSuppliers(suppliers, search, status), [suppliers, search, status]);
  const openForm = (item?: Supplier) => {
    setEditing(item ?? null); setForm(item ? { name: item.name, taxId: item.taxId ?? '', contactName: item.contactName ?? '', phone: item.phone ?? '', email: item.email ?? '' } : blank);
    setError(''); setNotice(''); setOpen(true);
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    startTransition(async () => {
      const result = await saveSupplierAction({ ...form, ...(editing ? { id: editing.id } : {}) });
      if (result.error) setError(result.error); else { setOpen(false); setNotice(editing ? 'Proveedor actualizado.' : 'Proveedor registrado.'); router.refresh(); }
    });
  };
  const changeStatus = () => {
    if (!confirm) return; setError('');
    startTransition(async () => {
      const result = await setSupplierActiveAction(confirm.id, !confirm.active);
      if (result.error) setError(result.error); else { setNotice(confirm.active ? 'Proveedor desactivado.' : 'Proveedor activado.'); setConfirm(null); router.refresh(); }
    });
  };
  return <div className="space-y-5">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div role="tablist" aria-label="Secciones de compras y gastos" className="inline-flex items-center p-1 bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-lg self-start max-w-full overflow-x-auto">
        {([['suppliers', 'Proveedores'], ['purchases', 'Compras y gastos'], ['expenses', 'Gastos']] as const).map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${tab === value ? 'bg-slate-900 text-white dark:bg-rose-600' : 'text-slate-600 dark:text-slate-300'}`}>{label}</button>)}
      </div>
      {tab === 'suppliers' && <button type="button" className={primary} onClick={() => openForm()}><Plus className="w-4 h-4" aria-hidden="true" />Nuevo proveedor</button>}
    </div>
    {tab === 'purchases' ? <PurchasesSection suppliers={suppliers} options={options} purchases={purchases} /> : tab === 'expenses' ? <ExpensesSection expenses={expenses} /> : <>
      {notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{notice}</p>}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1 max-w-md"><label htmlFor="supplier-search" className="sr-only">Buscar proveedor</label><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" /><input id="supplier-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre, documento o contacto..." className={`${field} pl-9`} /></div>
        <label htmlFor="supplier-status" className="sr-only">Filtrar por estado</label><select id="supplier-status" value={status} onChange={e => setStatus(e.target.value)} className={`${field} md:w-auto`}><option value="active">Activos</option><option value="inactive">Inactivos</option><option value="all">Todos</option></select>
      </div>
      {filtered.length === 0 ? <EmptyState icon={Truck} title={suppliers.length ? 'No se encontraron proveedores' : 'Aún no hay proveedores'} description={suppliers.length ? 'Prueba otra búsqueda o cambia el filtro de estado.' : 'Registra el primer proveedor de la organización.'} {...(!suppliers.length ? { actionLabel: 'Nuevo proveedor', onAction: () => openForm() } : {})} /> : <div className="bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="hidden lg:block overflow-x-auto"><table className="w-full text-left border-collapse"><thead><tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0F141C] text-[11px] font-semibold text-slate-500 dark:text-slate-400"><th className="py-3 px-5">Proveedor / documento</th><th className="py-3 px-4">Contacto</th><th className="py-3 px-4">Teléfono / correo</th><th className="py-3 px-4">Estado</th><th className="py-3 px-5 text-right">Acciones</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">{filtered.map(item => <tr key={item.id}><td className="py-3 px-5"><p className="font-semibold text-slate-900 dark:text-white">{item.name}</p><p className="text-[11px] font-mono-num text-slate-500">{item.taxId || 'Sin documento'}</p></td><td className="py-3 px-4">{item.contactName || 'No registrado'}</td><td className="py-3 px-4"><p>{item.phone || 'Sin teléfono'}</p><p className="text-[11px] text-slate-500">{item.email || 'Sin correo'}</p></td><td className="py-3 px-4">{item.active ? 'Activo' : 'Inactivo'}</td><td className="py-3 px-5 text-right whitespace-nowrap space-x-2"><button type="button" className={secondary} onClick={() => openForm(item)}><Edit3 className="w-3 h-3 inline mr-1" aria-hidden="true" />Editar</button><button type="button" className={secondary} onClick={() => { setError(''); setConfirm(item); }}>{item.active ? 'Desactivar' : 'Activar'}</button></td></tr>)}</tbody></table></div>
        <div className="lg:hidden divide-y divide-slate-100 dark:divide-slate-800">{filtered.map(item => <article key={item.id} className="p-4 space-y-2.5"><div><p className="text-[11px] font-mono-num text-slate-500">{item.taxId || 'Sin documento'} · {item.active ? 'Activo' : 'Inactivo'}</p><p className="text-sm font-bold">{item.name}</p><p className="text-xs text-slate-500">{item.contactName || 'Sin contacto'} · {item.phone || 'Sin teléfono'}</p>{item.email && <p className="text-xs text-slate-500 break-all">{item.email}</p>}</div><div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/70"><button type="button" className={secondary} onClick={() => openForm(item)}>Editar</button><button type="button" className={secondary} onClick={() => { setError(''); setConfirm(item); }}>{item.active ? 'Desactivar' : 'Activar'}</button></div></article>)}</div>
      </div>}
    </>}
    <Modal open={open} onClose={() => { if (!pending) setOpen(false); }} title={editing ? 'Editar proveedor' : 'Nuevo proveedor'}><form onSubmit={submit} className="space-y-4"><div><label htmlFor="supplier-name" className="block text-xs font-semibold mb-1">Nombre o razón social</label><input id="supplier-name" required maxLength={160} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={field} /></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label htmlFor="supplier-tax" className="block text-xs font-semibold mb-1">RUC o documento (opcional)</label><input id="supplier-tax" maxLength={40} value={form.taxId} onChange={e => setForm({ ...form, taxId: e.target.value })} className={field} /></div><div><label htmlFor="supplier-contact" className="block text-xs font-semibold mb-1">Persona de contacto</label><input id="supplier-contact" maxLength={160} value={form.contactName} onChange={e => setForm({ ...form, contactName: e.target.value })} className={field} /></div><div><label htmlFor="supplier-phone" className="block text-xs font-semibold mb-1">Teléfono</label><input id="supplier-phone" type="tel" maxLength={32} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} className={field} /></div><div><label htmlFor="supplier-email" className="block text-xs font-semibold mb-1">Correo electrónico</label><input id="supplier-email" type="email" maxLength={320} value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={field} /></div></div>{error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}<div className="flex justify-end gap-2 pt-2"><button type="button" className={secondary} disabled={pending} onClick={() => setOpen(false)}>Cancelar</button><button type="submit" className={primary} disabled={pending}>{pending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Registrar proveedor'}</button></div></form></Modal>
    <Modal open={!!confirm} onClose={() => { if (!pending) setConfirm(null); }} title={confirm?.active ? 'Desactivar proveedor' : 'Activar proveedor'}><div className="space-y-4"><p className="text-sm text-slate-600 dark:text-slate-300">¿Deseas {confirm?.active ? 'desactivar' : 'activar'} a <strong>{confirm?.name}</strong>?</p>{error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={pending} onClick={() => setConfirm(null)}>Cancelar</button><button type="button" className={primary} disabled={pending} onClick={changeStatus}>{pending ? 'Guardando...' : confirm?.active ? 'Desactivar' : 'Activar'}</button></div></div></Modal>
  </div>;
}
