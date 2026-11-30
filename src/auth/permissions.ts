export type Role = 'admin' | 'workshop_manager' | 'mechanic' | 'cashier';
export type Permission = 'customers:read' | 'customers:write' | 'motorcycles:read' | 'motorcycles:write' | 'repairs:read' | 'repairs:write' | 'repairs:price:read' | 'repairs:price:write' | 'inventory:read' | 'inventory:write' | 'sales:read' | 'sales:write' | 'payments:read' | 'payments:write' | 'cash:read' | 'cash:write' | 'purchases:read' | 'purchases:write' | 'profitability:read' | 'settings:manage';

const grants: Record<Exclude<Role, 'admin'>, readonly Permission[]> = {
  workshop_manager: ['repairs:price:read', 'repairs:price:write', 'customers:read', 'customers:write', 'motorcycles:read', 'motorcycles:write', 'repairs:read', 'repairs:write', 'inventory:read', 'inventory:write', 'sales:read', 'sales:write', 'payments:read', 'payments:write', 'purchases:read', 'purchases:write', 'cash:read', 'cash:write'],
  mechanic: ['customers:read', 'customers:write', 'motorcycles:read', 'motorcycles:write', 'repairs:read', 'repairs:write', 'inventory:read'],
  cashier: ['repairs:price:read', 'customers:read', 'customers:write', 'motorcycles:read', 'motorcycles:write', 'sales:read', 'sales:write', 'payments:read', 'payments:write', 'cash:read', 'cash:write', 'inventory:read', 'repairs:read'],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return role === 'admin' || (grants[role]?.includes(permission) ?? false);
}
