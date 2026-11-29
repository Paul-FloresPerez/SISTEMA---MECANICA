export type SupplierView = { id: string; name: string; taxId: string | null; contactName: string | null; phone: string | null; email: string | null; active: boolean };
export function filterSuppliers(suppliers: SupplierView[], search: string, status: string) {
  const q = search.trim().toLocaleLowerCase('es-PE');
  return suppliers.filter(item => (status === 'all' || item.active === (status === 'active')) && (!q || [item.name, item.taxId ?? '', item.contactName ?? '', item.phone ?? '', item.email ?? ''].some(value => value.toLocaleLowerCase('es-PE').includes(q))));
}
