import 'server-only';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { inventoryBalances, inventoryMovements, memberships, products, sessions, stockLocations, userCredentials, users, workshops, organizations } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import type { getSession } from '../auth/session';
import { hasPermission } from '../auth/permissions';
import { applyInventoryMovement } from './engine';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type InitialStockInput = { productId: string; locationId: string; quantity: string; unitCost: string };
export type ManualAdjustmentInput = { productId: string; locationId: string; quantity: string; unitCost?: string; direction: 'in' | 'out'; reason: string; requestId: string };

export async function listInventory() { return listInventoryForSession(await requirePermission('inventory:read')); }
export async function listInventoryForSession(actor: Actor) {
  if (actor.mustChangePassword || !hasPermission(actor.role, 'inventory:read')) throw new Error('Sin autorización.');
  const scope = and(eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId));
  const movementFields = { id: inventoryMovements.id, productId: inventoryMovements.productId, productName: products.name, sku: products.sku, locationName: stockLocations.name, type: inventoryMovements.movementType, referenceType: inventoryMovements.referenceType, quantity: inventoryMovements.quantityDelta, date: inventoryMovements.createdAt, reason: inventoryMovements.reason, responsible: users.fullName };
  const costFields = { unitCost: inventoryMovements.unitCostApplied, totalCost: inventoryMovements.totalCostApplied };
  const joins = and(eq(products.id, inventoryMovements.productId), eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId));
  const locationJoin = and(eq(stockLocations.id, inventoryMovements.stockLocationId), eq(stockLocations.workshopId, actor.workshopId));
  const [balances, locations, movements] = await Promise.all([
    dbQuery.select({ productId: inventoryBalances.productId, quantity: sql<string>`sum(${inventoryBalances.quantityOnHand})::text` }).from(inventoryBalances).where(and(eq(inventoryBalances.organizationId, actor.organizationId), eq(inventoryBalances.workshopId, actor.workshopId))).groupBy(inventoryBalances.productId),
    dbQuery.select({ id: stockLocations.id, name: stockLocations.name, isDefault: stockLocations.isDefault }).from(stockLocations).where(and(eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.isActive, true))).orderBy(stockLocations.name),
    actor.role === 'admin' || actor.role === 'workshop_manager'
      ? dbQuery.select({ ...movementFields, ...costFields }).from(inventoryMovements).innerJoin(products, joins).innerJoin(stockLocations, locationJoin).leftJoin(users, eq(users.id, inventoryMovements.createdBy)).where(scope).orderBy(desc(inventoryMovements.createdAt))
      : dbQuery.select(movementFields).from(inventoryMovements).innerJoin(products, joins).innerJoin(stockLocations, locationJoin).leftJoin(users, eq(users.id, inventoryMovements.createdBy)).where(scope).orderBy(desc(inventoryMovements.createdAt)),
  ]);
  return { balances, locations, movements };
}

type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
export async function withAuthorizedInventoryWrite<T>(actor: Actor, work: (tx: Tx) => Promise<T>) {
  return dbTx.transaction(async tx => {
    // Match the user administration lock order, so role changes and revocation serialize with the write.
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, actor.organizationId)).for('update');
    const [current] = await tx.select({ role: memberships.role }).from(sessions)
      .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.isActive, true)))
      .innerJoin(userCredentials, and(eq(userCredentials.userId, users.id), eq(userCredentials.mustChangePassword, false)))
      .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.organizationId, sessions.organizationId), eq(memberships.workshopId, sessions.workshopId), eq(memberships.isActive, true)))
      .innerJoin(workshops, and(eq(workshops.id, sessions.workshopId), eq(workshops.organizationId, sessions.organizationId), eq(workshops.isActive, true)))
      .where(and(eq(sessions.id, actor.sessionId), eq(sessions.userId, actor.userId), eq(sessions.organizationId, actor.organizationId), eq(sessions.workshopId, actor.workshopId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .for('update', { of: sessions });
    if (!current || !hasPermission(current.role, 'inventory:write')) throw new Error('Sesión o permisos inválidos.');
    return work(tx);
  });
}

export async function registerInitialStock(input: InitialStockInput) { return registerInitialStockForSession(await requirePermission('inventory:write'), input); }
export async function registerInitialStockForSession(actor: Actor, input: InitialStockInput) {
  if (!input || typeof input !== 'object') throw new Error('Comprueba la cantidad, el costo, el motivo y la ubicación.');
  return withAuthorizedInventoryWrite(actor, tx => applyInventoryMovement(tx, actor, { ...input, type: 'adjustment_in', reason: 'Stock inicial', referenceType: 'initial_stock', referenceId: input.productId, initial: true }));
}

export async function registerManualAdjustment(input: ManualAdjustmentInput) { return registerManualAdjustmentForSession(await requirePermission('inventory:write'), input); }
export async function registerManualAdjustmentForSession(actor: Actor, input: ManualAdjustmentInput) {
  if (!input || (input.direction !== 'in' && input.direction !== 'out')) throw new Error('Comprueba la cantidad, el costo, el motivo y la ubicación.');
  return withAuthorizedInventoryWrite(actor, tx => applyInventoryMovement(tx, actor, { productId: input.productId, locationId: input.locationId, quantity: input.quantity, unitCost: input.unitCost, type: input.direction === 'in' ? 'adjustment_in' : 'adjustment_out', reason: input.reason, referenceType: 'manual_adjustment', referenceId: input.requestId, requireExisting: true }));
}
