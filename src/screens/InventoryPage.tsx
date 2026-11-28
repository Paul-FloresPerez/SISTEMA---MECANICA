'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Search, Plus, Edit3, Package, Tags } from 'lucide-react';
import { Modal } from '../components/common/Modal';
import { EmptyState } from '../components/common/EmptyState';
import { saveProductAction, saveCategoryAction } from '@/app/(taller)/inventario/actions';
import { registerInitialStockAction, registerManualAdjustmentAction } from '@/app/(taller)/inventario/stock-actions';

type Product = { id: string; sku: string; name: string; brand: string | null; categoryId: string | null; categoryName: string | null; salePrice?: string; minStock: string; active: boolean; stock: string };
type Category = { id: string; name: string; active: boolean };
type Location = { id: string; name: string; isDefault: boolean };
type Movement = { id: string; productId: string; productName: string; sku: string; locationName: string; type: string; referenceType: string; quantity: string; date: Date; reason: string; responsible: string | null; unitCost?: string; totalCost?: string };
type Props = { products: Product[]; categories: Category[]; locations: Location[]; movements: Movement[]; canWrite: boolean; canSeePrice: boolean; canSeeCosts: boolean };
const field = 'w-full px-3 py-2 text-sm bg-slate-50 dark:bg-[#0F141C] border border-slate-200 dark:border-slate-700 rounded-lg';
const secondary = 'px-3 py-2 text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg';
const primary = 'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-50';
const emptyProduct = { sku: '', name: '', brand: '', categoryId: '', salePrice: '', minStock: '0', active: true };

export function InventoryPage({ products, categories, locations, movements, canWrite, canSeePrice, canSeeCosts }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<'catalog' | 'movements'>('catalog');
  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [adjustDirection, setAdjustDirection] = useState<'in' | 'out'>('in');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustRequestId, setAdjustRequestId] = useState('');
  const [stockProduct, setStockProduct] = useState<Product | null>(null);
  const [stockLocation, setStockLocation] = useState('');
  const [stockQuantity, setStockQuantity] = useState('');
  const [stockCost, setStockCost] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('active');
  const [modal, setModal] = useState(false);
  const [categoryModal, setCategoryModal] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState(emptyProduct);
  const [categoryEdit, setCategoryEdit] = useState<Category | null>(null);
  const [categoryName, setCategoryName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, startTransition] = useTransition();
  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('es-PE');
    return products.filter(p => (!category || p.categoryId === category) && (status === 'all' || p.active === (status === 'active')) && (!q || [p.sku, p.name, p.brand ?? ''].some(v => v.toLocaleLowerCase('es-PE').includes(q))));
  }, [products, search, category, status]);
  const openProduct = (product?: Product) => {
    setEditing(product ?? null); setError(''); setNotice('');
    setForm(product ? { sku: product.sku, name: product.name, brand: product.brand ?? '', categoryId: product.categoryId ?? '', salePrice: product.salePrice ?? '', minStock: product.minStock, active: product.active } : emptyProduct);
    setModal(true);
  };
  const saveProduct = (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    startTransition(async () => {
      const result = await saveProductAction({ ...form, ...(editing ? { id: editing.id } : {}) });
      if (result.error) setError(result.error); else { setModal(false); setNotice(editing ? 'Producto actualizado.' : 'Producto creado.'); router.refresh(); }
    });
  };
  const toggleProduct = (product: Product) => {
    setError(''); setNotice('');
    startTransition(async () => {
      const result = await saveProductAction({ id: product.id, sku: product.sku, name: product.name, brand: product.brand ?? '', categoryId: product.categoryId ?? '', salePrice: product.salePrice ?? '', minStock: product.minStock, active: !product.active });
      if (result.error) setError(result.error); else { setNotice(product.active ? 'Producto desactivado.' : 'Producto activado.'); router.refresh(); }
    });
  };
  const saveCategory = (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    startTransition(async () => {
      const result = await saveCategoryAction({ ...(categoryEdit ? { id: categoryEdit.id } : {}), name: categoryName, active: categoryEdit?.active ?? true });
      if (result.error) setError(result.error); else { setCategoryName(''); setCategoryEdit(null); setNotice('Categoría guardada.'); router.refresh(); }
    });
  };
  const toggleCategory = (item: Category) => {
    setError('');
    startTransition(async () => {
      const result = await saveCategoryAction({ id: item.id, name: item.name, active: !item.active });
      if (result.error) setError(result.error); else { setNotice(item.active ? 'Categoría desactivada.' : 'Categoría activada.'); router.refresh(); }
    });
  };
  const openStock = (product: Product) => {
    setStockProduct(product); setStockLocation(''); setStockQuantity(''); setStockCost(''); setError(''); setNotice('');
  };
  const saveStock = (event: React.FormEvent) => {
    event.preventDefault(); if (!stockProduct) return; setError('');
    startTransition(async () => {
      const result = await registerInitialStockAction({ productId: stockProduct.id, locationId: stockLocation, quantity: stockQuantity, unitCost: stockCost });
      if (result.error) setError(result.error); else { setStockProduct(null); setNotice('Stock inicial registrado.'); router.refresh(); }
    });
  };
  const openAdjustment = (product: Product) => {
    setAdjustProduct(product); setAdjustDirection('in'); setAdjustReason(''); setAdjustRequestId(crypto.randomUUID()); setStockLocation(''); setStockQuantity(''); setStockCost(''); setError(''); setNotice('');
  };
  const saveAdjustment = (event: React.FormEvent) => {
    event.preventDefault(); if (!adjustProduct) return; setError('');
    startTransition(async () => {
      const result = await registerManualAdjustmentAction({ productId: adjustProduct.id, locationId: stockLocation, quantity: stockQuantity, unitCost: adjustDirection === 'in' ? stockCost : undefined, direction: adjustDirection, reason: adjustReason, requestId: adjustRequestId });
      if (result.error) setError(result.error); else { setAdjustProduct(null); setNotice('Ajuste de inventario registrado.'); router.refresh(); }
    });
  };
  const price = (value?: string) => value === undefined ? '' : `S/ ${Number(value).toFixed(2)}`;
  return <div className="space-y-5">
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div role="tablist" aria-label="Vistas de inventario" className="inline-flex items-center p-1 bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-lg self-start">{([['catalog', `Catálogo (${products.length})`], ['movements', `Movimientos (${movements.length})`]] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${tab === id ? 'bg-slate-900 text-white dark:bg-rose-600' : 'text-slate-600 dark:text-slate-300'}`}>{label}</button>)}</div>
      {canWrite && <div className="flex flex-wrap items-center gap-2"><button type="button" className={secondary} onClick={() => { setCategoryModal(true); setError(''); setNotice(''); }}><Tags className="w-3.5 h-3.5 inline mr-1.5" aria-hidden="true" />Categorías</button><button type="button" className={primary} onClick={() => openProduct()}><Plus className="w-4 h-4" aria-hidden="true" />Nuevo producto</button></div>}
    </div>
    <p className="text-xs text-slate-500 dark:text-slate-400">Consulta las existencias y registra aperturas o ajustes manuales por ubicación.</p>
    {notice && !modal && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{notice}</p>}
    {error && !modal && !categoryModal && !stockProduct && !adjustProduct && <p role="alert" className="text-xs text-rose-600">{error}</p>}
    {tab === 'catalog' ? <><div className="flex flex-col md:flex-row md:items-center gap-3">
      <div className="relative flex-1 max-w-md"><label htmlFor="inv-search" className="sr-only">Buscar producto</label><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" /><input id="inv-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por nombre, SKU o marca..." className={`${field} pl-9`} /></div>
      <label className="sr-only" htmlFor="inv-category">Filtrar por categoría</label><select id="inv-category" value={category} onChange={e => setCategory(e.target.value)} className={`${field} md:w-auto`}><option value="">Todas las categorías</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (inactiva)'}</option>)}</select>
      <label className="sr-only" htmlFor="inv-status">Filtrar por estado</label><select id="inv-status" value={status} onChange={e => setStatus(e.target.value)} className={`${field} md:w-auto`}><option value="active">Activos</option><option value="inactive">Inactivos</option><option value="all">Todos</option></select>
    </div>
    {filtered.length === 0 ? <EmptyState icon={Package} title={products.length ? 'No se encontraron productos' : 'Aún no hay productos'} description={products.length ? 'Prueba otra búsqueda o cambia los filtros.' : 'El catálogo del taller todavía está vacío.'} {...(canWrite && !products.length ? { actionLabel: 'Nuevo producto', onAction: () => openProduct() } : {})} /> : <div className="bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="hidden lg:block overflow-x-auto"><table className="w-full text-left border-collapse"><thead><tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0F141C] text-[11px] font-semibold text-slate-500 dark:text-slate-400"><th className="py-3 px-5">Producto / SKU</th><th className="py-3 px-4">Categoría</th>{canSeePrice && <th className="py-3 px-4 text-right">Precio de venta</th>}<th className="py-3 px-4 text-right">Existencias</th><th className="py-3 px-4 text-right">Stock mínimo</th><th className="py-3 px-4">Estado</th>{canWrite && <th className="py-3 px-5 text-right">Acciones</th>}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">{filtered.map(p => <tr key={p.id}><td className="py-3 px-5"><p className="font-semibold text-slate-900 dark:text-white">{p.name}</p><p className="text-[11px] text-slate-500"><span className="font-mono-num">{p.sku}</span>{p.brand ? ` · ${p.brand}` : ''}</p></td><td className="py-3 px-4">{p.categoryName ?? 'Sin categoría'}</td>{canSeePrice && <td className="py-3 px-4 text-right font-mono-num">{price(p.salePrice)}</td>}<td className="py-3 px-4 text-right font-mono-num">{p.stock}</td><td className="py-3 px-4 text-right font-mono-num">{p.minStock}</td><td className="py-3 px-4">{p.active ? 'Activo' : 'Inactivo'}</td>{canWrite && <td className="py-3 px-5 text-right whitespace-nowrap space-x-2">{p.active && <><button type="button" className={secondary} onClick={() => openStock(p)}>Stock inicial</button><button type="button" className={secondary} onClick={() => openAdjustment(p)}>Ajustar</button></>}<button type="button" className={secondary} onClick={() => openProduct(p)}><Edit3 className="w-3 h-3 inline mr-1" aria-hidden="true" />Editar</button><button type="button" className={secondary} disabled={pending} onClick={() => toggleProduct(p)}>{p.active ? 'Desactivar' : 'Activar'}</button></td>}</tr>)}</tbody></table></div>
      <div className="lg:hidden divide-y divide-slate-100 dark:divide-slate-800">{filtered.map(p => <div key={p.id} className="p-4 space-y-2.5"><div className="flex justify-between gap-3"><div><p className="text-[11px] font-mono-num text-slate-500">{p.sku} · {p.categoryName ?? 'Sin categoría'}</p><p className="text-sm font-bold">{p.name}</p><p className="text-xs text-slate-500">{p.brand || 'Sin marca'} · {p.active ? 'Activo' : 'Inactivo'}</p></div></div><div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-100 dark:border-slate-800/70"><span>{canSeePrice && <>Venta: <strong className="font-mono-num">{price(p.salePrice)}</strong> · </>}Stock: {p.stock} · Mín. {p.minStock}</span>{canWrite && <div className="flex gap-2">{p.active && <><button type="button" className={secondary} onClick={() => openStock(p)}>Stock inicial</button><button type="button" className={secondary} onClick={() => openAdjustment(p)}>Ajustar</button></>}<button type="button" className={secondary} onClick={() => openProduct(p)}>Editar</button><button type="button" className={secondary} disabled={pending} onClick={() => toggleProduct(p)}>{p.active ? 'Desactivar' : 'Activar'}</button></div>}</div></div>)}</div>
    </div>}
    </> : <section aria-label="Historial de movimientos">{movements.length === 0 ? <EmptyState icon={Package} title="Sin movimientos" description="Los movimientos de inventario aparecerán aquí." /> : <div className="bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"><div className="hidden md:block overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs"><thead className="bg-slate-50 dark:bg-[#0F141C] text-slate-500"><tr><th className="p-3">Fecha</th><th className="p-3">Producto</th><th className="p-3">Tipo</th><th className="p-3">Ubicación</th><th className="p-3">Motivo / responsable</th><th className="p-3 text-right">Cantidad</th>{canSeeCosts && <><th className="p-3 text-right">Costo unitario</th><th className="p-3 text-right">Valor</th></>}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{movements.map(m => <tr key={m.id}><td className="p-3 whitespace-nowrap">{new Date(m.date).toLocaleDateString('es-PE', { timeZone: 'America/Lima' })}</td><td className="p-3"><strong>{m.productName}</strong><span className="block text-slate-500">{m.sku}</span></td><td className="p-3">{m.referenceType === 'initial_stock' ? 'Stock inicial' : m.type === 'adjustment_in' ? 'Ajuste de entrada' : m.type === 'adjustment_out' ? 'Ajuste de salida' : m.type}</td><td className="p-3">{m.locationName}</td><td className="p-3">{m.reason}<span className="block text-slate-500">{m.responsible ?? 'Usuario no disponible'}</span></td><td className="p-3 text-right font-mono-num">{m.quantity}</td>{canSeeCosts && <><td className="p-3 text-right font-mono-num">S/ {m.unitCost}</td><td className="p-3 text-right font-mono-num">S/ {m.totalCost}</td></>}</tr>)}</tbody></table></div><div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">{movements.map(m => <article key={m.id} className="p-4 space-y-2 text-xs"><div className="flex justify-between gap-3"><strong>{m.productName}</strong><span className="text-slate-500">{new Date(m.date).toLocaleDateString('es-PE', { timeZone: 'America/Lima' })}</span></div><p className="text-slate-500">{m.sku} · {m.referenceType === 'initial_stock' ? 'Stock inicial' : m.type === 'adjustment_in' ? 'Ajuste de entrada' : m.type === 'adjustment_out' ? 'Ajuste de salida' : m.type}</p><p>{m.reason} · {m.responsible ?? 'Usuario no disponible'}</p><p>{m.locationName} · Cantidad: <strong className="font-mono-num">{m.quantity}</strong></p>{canSeeCosts && <p>Costo unitario: <span className="font-mono-num">S/ {m.unitCost}</span> · Valor: <span className="font-mono-num">S/ {m.totalCost}</span></p>}</article>)}</div></div>}</section>}
    <Modal open={!!adjustProduct} onClose={() => { if (!pending) setAdjustProduct(null); }} title="Ajuste manual" subtitle={adjustProduct?.name}><form onSubmit={saveAdjustment} className="space-y-4"><p className="text-xs text-slate-500 dark:text-slate-400">El responsable será el usuario de la sesión. El ajuste no registra compras ni pagos.</p><div><label htmlFor="adjust-direction" className="block text-xs font-semibold mb-1">Tipo de ajuste</label><select id="adjust-direction" value={adjustDirection} onChange={e => setAdjustDirection(e.target.value as 'in' | 'out')} className={field}><option value="in">Entrada</option><option value="out">Salida</option></select></div><div><label htmlFor="adjust-location" className="block text-xs font-semibold mb-1">Ubicación</label><select id="adjust-location" value={stockLocation} onChange={e => setStockLocation(e.target.value)} className={field}><option value="">Almacén principal (predeterminado)</option>{locations.filter(l => !l.isDefault).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label htmlFor="adjust-quantity" className="block text-xs font-semibold mb-1">Cantidad</label><input id="adjust-quantity" type="number" required min="0.001" max="99999999999.999" step="0.001" value={stockQuantity} onChange={e => setStockQuantity(e.target.value)} className={field} /></div>{adjustDirection === 'in' && <div><label htmlFor="adjust-cost" className="block text-xs font-semibold mb-1">Costo unitario (S/)</label><input id="adjust-cost" type="number" required min="0" max="999999999999.999999" step="0.000001" value={stockCost} onChange={e => setStockCost(e.target.value)} className={field} /></div>}</div><div><label htmlFor="adjust-reason" className="block text-xs font-semibold mb-1">Motivo</label><textarea id="adjust-reason" required maxLength={240} value={adjustReason} onChange={e => setAdjustReason(e.target.value)} className={field} /></div>{error && <p role="alert" className="text-xs text-rose-600">{error}</p>}<div className="flex justify-end gap-2 pt-2"><button type="button" className={secondary} disabled={pending} onClick={() => setAdjustProduct(null)}>Cancelar</button><button type="submit" className={primary} disabled={pending}>{pending ? 'Registrando...' : 'Registrar ajuste'}</button></div></form></Modal>
    <Modal open={!!stockProduct} onClose={() => { if (!pending) setStockProduct(null); }} title="Registrar stock inicial" subtitle={stockProduct?.name}><form onSubmit={saveStock} className="space-y-4"><p className="text-xs text-slate-500 dark:text-slate-400">Esta apertura no registra una compra ni afecta la caja. Solo se permite una apertura por producto y ubicación.</p><div><label htmlFor="stock-location" className="block text-xs font-semibold mb-1">Ubicación</label><select id="stock-location" value={stockLocation} onChange={e => setStockLocation(e.target.value)} className={field}><option value="">Almacén principal (predeterminado)</option>{locations.filter(l => !l.isDefault).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label htmlFor="stock-quantity" className="block text-xs font-semibold mb-1">Cantidad</label><input id="stock-quantity" type="number" required min="0.001" max="99999999999.999" step="0.001" value={stockQuantity} onChange={e => setStockQuantity(e.target.value)} className={field} /></div><div><label htmlFor="stock-cost" className="block text-xs font-semibold mb-1">Costo unitario (S/)</label><input id="stock-cost" type="number" required min="0" max="999999999999.999999" step="0.000001" value={stockCost} onChange={e => setStockCost(e.target.value)} className={field} /></div></div>{error && <p role="alert" className="text-xs text-rose-600">{error}</p>}<div className="flex justify-end gap-2 pt-2"><button type="button" className={secondary} disabled={pending} onClick={() => setStockProduct(null)}>Cancelar</button><button type="submit" className={primary} disabled={pending}>{pending ? 'Registrando...' : 'Registrar stock inicial'}</button></div></form></Modal>
    <Modal open={modal} onClose={() => { if (!pending) setModal(false); }} title={editing ? 'Editar repuesto' : 'Nuevo producto en inventario'}><form onSubmit={saveProduct} className="space-y-4"><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label htmlFor="prod-sku" className="block text-xs font-semibold mb-1">Código SKU</label><input id="prod-sku" required maxLength={80} value={form.sku} onChange={e => setForm({ ...form, sku: e.target.value })} className={field} /></div><div><label htmlFor="prod-cat" className="block text-xs font-semibold mb-1">Categoría</label><select id="prod-cat" value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })} className={field}><option value="">Sin categoría</option>{categories.filter(c => c.active || c.id === form.categoryId).map(c => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (inactiva)'}</option>)}</select></div></div><div><label htmlFor="prod-name" className="block text-xs font-semibold mb-1">Nombre del repuesto</label><input id="prod-name" required maxLength={200} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={field} /></div><div><label htmlFor="prod-brand" className="block text-xs font-semibold mb-1">Marca</label><input id="prod-brand" maxLength={120} value={form.brand} onChange={e => setForm({ ...form, brand: e.target.value })} className={field} /></div><div className="grid grid-cols-2 gap-3"><div><label htmlFor="prod-price" className="block text-xs font-semibold mb-1">Venta (S/)</label><input id="prod-price" type="number" min="0" max="999999999999.99" step="0.01" required value={form.salePrice} onChange={e => setForm({ ...form, salePrice: e.target.value })} className={field} /></div><div><label htmlFor="prod-min" className="block text-xs font-semibold mb-1">Stock mínimo</label><input id="prod-min" type="number" min="0" max="99999999999.999" step="0.001" required value={form.minStock} onChange={e => setForm({ ...form, minStock: e.target.value })} className={field} /></div></div>{error && <p role="alert" className="text-xs text-rose-600">{error}</p>}<div className="flex justify-end gap-2 pt-2"><button type="button" className={secondary} disabled={pending} onClick={() => setModal(false)}>Cancelar</button><button type="submit" className={primary} disabled={pending}>{pending ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear producto'}</button></div></form></Modal>
    <Modal open={categoryModal} onClose={() => { if (!pending) { setCategoryModal(false); setCategoryEdit(null); setCategoryName(''); } }} title="Categorías"><form onSubmit={saveCategory} className="space-y-3"><label htmlFor="category-name" className="block text-xs font-semibold">{categoryEdit ? 'Editar categoría' : 'Nueva categoría'}</label><div className="flex gap-2"><input id="category-name" maxLength={120} required value={categoryName} onChange={e => setCategoryName(e.target.value)} className={field} /><button className={primary} type="submit" disabled={pending}>{pending ? 'Guardando...' : categoryEdit ? 'Guardar' : 'Agregar'}</button></div>{categoryEdit && <button type="button" className="text-xs text-slate-500" onClick={() => { setCategoryEdit(null); setCategoryName(''); }}>Cancelar edición</button>}</form>{error && <p role="alert" className="text-xs text-rose-600 mt-3">{error}</p>}{notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400 mt-3">{notice}</p>}{categories.length === 0 ? <p className="text-xs text-slate-500 mt-4">Todavía no hay categorías.</p> : <ul className="divide-y divide-slate-100 dark:divide-slate-800 mt-4">{categories.map(c => <li key={c.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs"><span className="font-semibold">{c.name} <span className="font-normal text-slate-500">· {c.active ? 'Activa' : 'Inactiva'}</span></span><span className="flex gap-2"><button type="button" className={secondary} onClick={() => { setCategoryEdit(c); setCategoryName(c.name); setError(''); }}>Editar</button><button type="button" className={secondary} disabled={pending} onClick={() => toggleCategory(c)}>{c.active ? 'Desactivar' : 'Activar'}</button></span></li>)}</ul>}</Modal>
  </div>;
}
