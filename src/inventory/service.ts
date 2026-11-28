import 'server-only';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { inventoryBalances, inventoryMovements, memberships, products, sessions, stockLocations, userCredentials, users, workshops, organizations } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import type { getSession } from '../auth/session';
import { hasPermission } from '../auth/permissions';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type InitialStockInput = { productId: string; locationId: string; quantity: string; unitCost: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quantityPattern = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
const costPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/;

export async function listInventory() { return listInventoryForSession(await requirePermission('inventory:read')); }
export async function listInventoryForSession(actor: Actor) {
  if (actor.mustChangePassword || !hasPermission(actor.role, 'inventory:read')) throw new Error('Sin autorización.');
  const scope = and(eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId));
  const movementFields = { id: inventoryMovements.id, productId: inventoryMovements.productId, productName: products.name, sku: products.sku, locationName: stockLocations.name, type: inventoryMovements.movementType, referenceType: inventoryMovements.referenceType, quantity: inventoryMovements.quantityDelta, date: inventoryMovements.createdAt };
  const costFields = { unitCost: inventoryMovements.unitCostApplied, totalCost: inventoryMovements.totalCostApplied };
  const joins = and(eq(products.id, inventoryMovements.productId), eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId));
  const locationJoin = and(eq(stockLocations.id, inventoryMovements.stockLocationId), eq(stockLocations.workshopId, actor.workshopId));
  const [balances, locations, movements] = await Promise.all([
    dbQuery.select({ productId: inventoryBalances.productId, quantity: sql<string>`sum(${inventoryBalances.quantityOnHand})::text` }).from(inventoryBalances).where(and(eq(inventoryBalances.organizationId, actor.organizationId), eq(inventoryBalances.workshopId, actor.workshopId))).groupBy(inventoryBalances.productId),
    dbQuery.select({ id: stockLocations.id, name: stockLocations.name, isDefault: stockLocations.isDefault }).from(stockLocations).where(and(eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.isActive, true))).orderBy(stockLocations.name),
    actor.role === 'admin' || actor.role === 'workshop_manager'
      ? dbQuery.select({ ...movementFields, ...costFields }).from(inventoryMovements).innerJoin(products, joins).innerJoin(stockLocations, locationJoin).where(scope).orderBy(desc(inventoryMovements.createdAt))
      : dbQuery.select(movementFields).from(inventoryMovements).innerJoin(products, joins).innerJoin(stockLocations, locationJoin).where(scope).orderBy(desc(inventoryMovements.createdAt)),
  ]);
  return { balances, locations, movements };
}

export async function registerInitialStock(input: InitialStockInput) { return registerInitialStockForSession(await requirePermission('inventory:write'), input); }
export async function registerInitialStockForSession(actor: Actor, input: InitialStockInput) {
  if (!input || !uuid.test(input.productId ?? '') || (input.locationId !== '' && !uuid.test(input.locationId ?? '')) || typeof input.quantity !== 'string' || !quantityPattern.test(input.quantity) || !/[1-9]/.test(input.quantity) || typeof input.unitCost !== 'string' || !costPattern.test(input.unitCost)) throw new Error('Comprueba la cantidad, el costo y la ubicación.');
  return dbTx.transaction(async tx => {
    // The user administration workflow uses the same organization-before-session lock order.
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, actor.organizationId)).for('update');
    const [current] = await tx.select({ role: memberships.role }).from(sessions)
      .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.isActive, true)))
      .innerJoin(userCredentials, and(eq(userCredentials.userId, users.id), eq(userCredentials.mustChangePassword, false)))
      .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.organizationId, sessions.organizationId), eq(memberships.workshopId, sessions.workshopId), eq(memberships.isActive, true)))
      .innerJoin(workshops, and(eq(workshops.id, sessions.workshopId), eq(workshops.organizationId, sessions.organizationId), eq(workshops.isActive, true)))
      .where(and(eq(sessions.id, actor.sessionId), eq(sessions.userId, actor.userId), eq(sessions.organizationId, actor.organizationId), eq(sessions.workshopId, actor.workshopId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .for('update', { of: sessions });
    if (!current || !hasPermission(current.role, 'inventory:write')) throw new Error('Sesión o permisos inválidos.');
    await tx.select({ id: workshops.id }).from(workshops).where(and(eq(workshops.id, actor.workshopId), eq(workshops.organizationId, actor.organizationId))).for('update');
    const [product] = await tx.select({ id: products.id }).from(products).where(and(eq(products.id, input.productId), eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId), eq(products.isActive, true))).for('update');
    if (!product) throw new Error('Producto activo no encontrado.');
    let [location] = input.locationId
      ? await tx.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.id, input.locationId), eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.isActive, true))).limit(1)
      : await tx.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.isDefault, true), eq(stockLocations.isActive, true))).limit(1);
    if (!location && !input.locationId) {
      const [named] = await tx.select({ id: stockLocations.id, active: stockLocations.isActive }).from(stockLocations).where(and(eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.name, 'Almacén principal'))).limit(1);
      const [existingDefault] = await tx.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.isDefault, true))).limit(1);
      if (existingDefault || (named && !named.active)) throw new Error('El almacén principal no está disponible.');
      if (named) { [location] = await tx.update(stockLocations).set({ isDefault: true, updatedAt: new Date() }).where(eq(stockLocations.id, named.id)).returning({ id: stockLocations.id }); }
      else { [location] = await tx.insert(stockLocations).values({ workshopId: actor.workshopId, name: 'Almacén principal', isDefault: true }).returning({ id: stockLocations.id }); }
    }
    if (!location) throw new Error('Ubicación activa no encontrada.');
    const key = and(eq(inventoryBalances.productId, product.id), eq(inventoryBalances.stockLocationId, location.id), eq(inventoryBalances.workshopId, actor.workshopId));
    const [balance] = await tx.select({ productId: inventoryBalances.productId }).from(inventoryBalances).where(key).limit(1);
    const [movement] = await tx.select({ id: inventoryMovements.id }).from(inventoryMovements).where(and(eq(inventoryMovements.productId, product.id), eq(inventoryMovements.stockLocationId, location.id), eq(inventoryMovements.workshopId, actor.workshopId))).limit(1);
    if (balance || movement) throw new Error('Ya existe inventario o movimiento para este producto y ubicación.');
    const [calculated] = await tx.select({ total: sql<string>`round(${input.quantity}::numeric * ${input.unitCost}::numeric, 2)::text`, average: sql<string>`round(round(${input.quantity}::numeric * ${input.unitCost}::numeric, 2) / ${input.quantity}::numeric, 6)::text`, valid: sql<boolean>`round(${input.quantity}::numeric * ${input.unitCost}::numeric, 2) <= 999999999999.99 and round(round(${input.quantity}::numeric * ${input.unitCost}::numeric, 2) / ${input.quantity}::numeric, 6) <= 999999999999.999999` }).from(products).where(eq(products.id, product.id)).limit(1);
    if (!calculated.valid) throw new Error('El valor total excede el límite permitido.');
    await tx.insert(inventoryBalances).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, productId: product.id, stockLocationId: location.id, quantityOnHand: input.quantity, inventoryValue: calculated.total, averageUnitCost: calculated.average, version: 1 });
    await tx.insert(inventoryMovements).values({ organizationId: actor.organizationId, workshopId: actor.workshopId, productId: product.id, stockLocationId: location.id, movementType: 'adjustment_in', quantityDelta: input.quantity, unitCostApplied: input.unitCost, totalCostApplied: calculated.total, quantityBefore: '0', quantityAfter: input.quantity, inventoryValueBefore: '0', inventoryValueAfter: calculated.total, reason: 'Stock inicial', referenceType: 'initial_stock', referenceId: product.id, createdBy: actor.userId });
    return { productId: product.id };
  });
}
