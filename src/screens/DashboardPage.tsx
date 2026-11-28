import Link from 'next/link';
import { Users, Wrench, Package, ShoppingCart, Receipt } from 'lucide-react';
import { canAccessRoute } from '../auth/route-policy';
import { hasPermission, type Role } from '../auth/permissions';
import { EmptyState } from '../components/common/EmptyState';

export function DashboardPage({ role }: { role: Role }) {
  const links = [
    { href: '/clientes', label: 'Clientes y motocicletas', Icon: Users },
    { href: '/reparaciones', label: 'Reparaciones', Icon: Wrench },
    { href: '/inventario', label: 'Inventario', Icon: Package },
    { href: '/ventas', label: 'Ventas', Icon: ShoppingCart },
    { href: '/compras-gastos', label: 'Compras y gastos', Icon: Receipt },
  ].filter(({ href }) => canAccessRoute(role, href));
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center gap-2">
      {links.map(({ href, label, Icon }) => <Link key={href} href={href} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-rose-500/50 transition-colors"><Icon className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />{label}</Link>)}
    </div>
    {hasPermission(role, 'profitability:read') && <section aria-label="Indicadores principales" className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
      {['Ventas del día', 'Ventas del mes', 'Gastos del mes', 'Resultado estimado'].map(label => <div key={label} className="bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 rounded-xl p-4 lg:p-5"><p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p><p className="text-sm font-semibold text-slate-500 mt-1.5">Pendiente</p></div>)}
    </section>}
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
      <section className="lg:col-span-2"><EmptyState title="Resumen pendiente" description="Los indicadores estarán disponibles cuando se conecten los módulos operativos." /></section>
      <section><EmptyState icon={Wrench} title="Estado del taller" description="Estará disponible al conectar reparaciones e inventario." /></section>
    </div>
    <section><EmptyState icon={Wrench} title="Reparaciones recientes" description="El historial estará disponible al conectar el módulo de reparaciones." /></section>
  </div>;
}
