import 'server-only';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { suppliers, organizations, workshops, users, userCredentials, memberships, sessions } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import { hasPermission } from '../auth/permissions';
import type { getSession } from '../auth/session';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type SupplierInput = { id?: string; name: string; taxId: string; contactName: string; phone: string; email: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listSuppliers() { return listSuppliersForSession(await requirePermission('purchases:read')); }
export async function listSuppliersForSession(actor: Actor) {
  if (actor.mustChangePassword || !hasPermission(actor.role, 'purchases:read')) throw new Error('Sin autorización.');
  return dbQuery.select({ id: suppliers.id, name: suppliers.name, taxId: suppliers.taxId, contactName: suppliers.contactName, phone: suppliers.phone, email: suppliers.email, active: suppliers.isActive }).from(suppliers).where(eq(suppliers.organizationId, actor.organizationId)).orderBy(suppliers.name);
}

type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
async function withAuthorizedSupplierWrite<T>(actor: Actor, operation: (tx: Tx) => Promise<T>) {
  return dbTx.transaction(async tx => {
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, actor.organizationId)).for('update');
    const [current] = await tx.select({ role: memberships.role }).from(sessions)
      .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.isActive, true)))
      .innerJoin(userCredentials, and(eq(userCredentials.userId, users.id), eq(userCredentials.mustChangePassword, false)))
      .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.organizationId, sessions.organizationId), eq(memberships.workshopId, sessions.workshopId), eq(memberships.isActive, true)))
      .innerJoin(workshops, and(eq(workshops.id, sessions.workshopId), eq(workshops.organizationId, sessions.organizationId), eq(workshops.isActive, true)))
      .where(and(eq(sessions.id, actor.sessionId), eq(sessions.userId, actor.userId), eq(sessions.organizationId, actor.organizationId), eq(sessions.workshopId, actor.workshopId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .for('update', { of: sessions });
    if (!current || !hasPermission(current.role, 'purchases:write')) throw new Error('Sin autorización.');
    return operation(tx);
  });
}

export async function saveSupplier(input: SupplierInput) { return saveSupplierForSession(await requirePermission('purchases:write'), input); }
export async function saveSupplierForSession(actor: Actor, input: SupplierInput) {
  if (!input || typeof input !== 'object' || (input.id !== undefined && (typeof input.id !== 'string' || !uuid.test(input.id))) || (['name', 'taxId', 'contactName', 'phone', 'email'] as const).some(field => typeof input[field] !== 'string')) throw new Error('Comprueba los datos ingresados.');
  const name = input.name.trim(), rawTaxId = input.taxId.trim(), taxId = rawTaxId.replace(/[\s-]+/g, '').toUpperCase(), contactName = input.contactName.trim(), phone = input.phone.trim(), email = input.email.trim().toLowerCase();
  if (!name || name.length > 160 || taxId.length > 32 || (rawTaxId && !/^[A-Z0-9]+$/.test(taxId)) || contactName.length > 160 || phone.length > 32 || email.length > 320 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Comprueba los datos ingresados.');
  return withAuthorizedSupplierWrite(actor, async tx => {
    if (taxId) {
      const found = await tx.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.organizationId, actor.organizationId), sql`regexp_replace(upper(${suppliers.taxId}), '[[:space:]-]', '', 'g') = ${taxId}`)).limit(2);
      if (found.some(row => row.id !== input.id)) throw new Error('Ya existe un proveedor con ese documento.');
    }
    const values = { name, taxId: taxId || null, contactName: contactName || null, phone: phone || null, email: email || null, updatedAt: new Date() };
    if (input.id) {
      const [updated] = await tx.update(suppliers).set(values).where(and(eq(suppliers.id, input.id), eq(suppliers.organizationId, actor.organizationId))).returning({ id: suppliers.id });
      if (!updated) throw new Error('Proveedor no encontrado.');
      return updated;
    }
    const [created] = await tx.insert(suppliers).values({ ...values, organizationId: actor.organizationId }).returning({ id: suppliers.id });
    return created;
  });
}
export async function setSupplierActive(id: string, active: boolean) { return setSupplierActiveForSession(await requirePermission('purchases:write'), id, active); }
export async function setSupplierActiveForSession(actor: Actor, id: string, active: boolean) {
  if (typeof id !== 'string' || !uuid.test(id) || typeof active !== 'boolean') throw new Error('Comprueba los datos ingresados.');
  return withAuthorizedSupplierWrite(actor, async tx => {
    const [updated] = await tx.update(suppliers).set({ isActive: active, updatedAt: new Date() }).where(and(eq(suppliers.id, id), eq(suppliers.organizationId, actor.organizationId))).returning({ id: suppliers.id });
    if (!updated) throw new Error('Proveedor no encontrado.');
    return updated;
  });
}
