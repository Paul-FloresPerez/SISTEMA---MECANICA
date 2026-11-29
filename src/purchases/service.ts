import 'server-only';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { purchases, purchaseLines, inventoryMovements, products, stockLocations, suppliers, organizations, workshops, sessions, users, userCredentials, memberships } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import { hasPermission } from '../auth/permissions';
import type { getSession } from '../auth/session';
import { applyInventoryMovement } from '../inventory/engine';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type PurchaseInput = { requestId: string; supplierId: string; locationId: string; purchasedOn: string; notes: string; lines: { productId: string; quantity: string; unitCost: string }[] };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quantity = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
const money = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
function permitted(actor: Actor, permission: 'purchases:read' | 'purchases:write') { if (actor.mustChangePassword || !hasPermission(actor.role, permission)) throw new Error('Sin autorización.'); }
function scaled(value: string, places: number) { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, '0')); }
function moneyFromCents(value: bigint) { return `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`; }
function validDate(value: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false; const date = new Date(`${value}T00:00:00.000Z`); return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value; }

export async function getPurchaseOptions() { return getPurchaseOptionsForSession(await requirePermission('purchases:read')); }
export async function getPurchaseOptionsForSession(actor: Actor) {
  permitted(actor, 'purchases:read');
  const [items, locations] = await Promise.all([
    dbQuery.select({ id: products.id, sku: products.sku, name: products.name }).from(products).where(and(eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId), eq(products.isActive, true))).orderBy(products.name),
    dbQuery.select({ id: stockLocations.id, name: stockLocations.name, isDefault: stockLocations.isDefault }).from(stockLocations).where(and(eq(stockLocations.workshopId, actor.workshopId), eq(stockLocations.isActive, true))).orderBy(stockLocations.name),
  ]);
  return { items, locations };
}
export async function listPurchases() { return listPurchasesForSession(await requirePermission('purchases:read')); }
export async function listPurchasesForSession(actor: Actor) {
  permitted(actor, 'purchases:read');
  return dbQuery.select({ id: purchases.id, code: purchases.code, purchasedOn: purchases.purchasedOn, status: purchases.status, total: purchases.total, supplierName: suppliers.name }).from(purchases)
    .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.organizationId, actor.organizationId)))
    .where(and(eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).orderBy(desc(purchases.purchasedOn), desc(purchases.createdAt));
}
export async function getPurchase(id: string) { return getPurchaseForSession(await requirePermission('purchases:read'), id); }
export async function getPurchaseForSession(actor: Actor, id: string) {
  permitted(actor, 'purchases:read');
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Compra no encontrada.');
  const [purchase] = await dbQuery.select({ id: purchases.id, code: purchases.code, purchasedOn: purchases.purchasedOn, status: purchases.status, total: purchases.total, notes: purchases.notes, supplierName: suppliers.name }).from(purchases)
    .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.organizationId, actor.organizationId)))
    .where(and(eq(purchases.id, id), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).limit(1);
  if (!purchase) throw new Error('Compra no encontrada.');
  const lines = await dbQuery.select({ id: purchaseLines.id, name: purchaseLines.description, quantity: purchaseLines.quantity, unitCost: purchaseLines.unitCost, total: inventoryMovements.totalCostApplied, location: stockLocations.name }).from(purchaseLines)
    .leftJoin(inventoryMovements, and(eq(inventoryMovements.id, purchaseLines.inventoryMovementId), eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId)))
    .leftJoin(stockLocations, and(eq(stockLocations.id, inventoryMovements.stockLocationId), eq(stockLocations.workshopId, actor.workshopId)))
    .where(and(eq(purchaseLines.purchaseId, id), eq(purchaseLines.organizationId, actor.organizationId), eq(purchaseLines.workshopId, actor.workshopId))).orderBy(purchaseLines.createdAt, purchaseLines.id);
  return { ...purchase, lines };
}

export async function receivePurchase(input: PurchaseInput) { return receivePurchaseForSession(await requirePermission('purchases:write'), input); }
export async function receivePurchaseForSession(actor: Actor, input: PurchaseInput) {
  if (!input || typeof input !== 'object' || typeof input.requestId !== 'string' || !uuid.test(input.requestId) || typeof input.supplierId !== 'string' || (input.supplierId !== '' && !uuid.test(input.supplierId)) || typeof input.locationId !== 'string' || (input.locationId !== '' && !uuid.test(input.locationId)) || typeof input.purchasedOn !== 'string' || !validDate(input.purchasedOn) || typeof input.notes !== 'string' || input.notes.length > 2000 || !Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 30) throw new Error('Comprueba los datos de la compra.');
  let cents = 0n;
  for (const line of input.lines) {
    if (!line || typeof line.productId !== 'string' || !uuid.test(line.productId) || typeof line.quantity !== 'string' || !quantity.test(line.quantity) || !/[1-9]/.test(line.quantity) || typeof line.unitCost !== 'string' || !money.test(line.unitCost)) throw new Error('Comprueba los productos, cantidades y costos.');
    cents += (scaled(line.quantity, 3) * scaled(line.unitCost, 2) + 500n) / 1000n;
  }
  if (cents > 99_999_999_999_999n) throw new Error('El total excede el límite permitido.');
  const total = moneyFromCents(cents), code = `CO-${input.requestId.replace(/-/g, '').toUpperCase()}`;
  return dbTx.transaction(async tx => {
    // Match the lock order of session revocation and inventory writes.
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, actor.organizationId)).for('update');
    const [current] = await tx.select({ role: memberships.role }).from(sessions)
      .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.isActive, true)))
      .innerJoin(userCredentials, and(eq(userCredentials.userId, users.id), eq(userCredentials.mustChangePassword, false)))
      .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.organizationId, sessions.organizationId), eq(memberships.workshopId, sessions.workshopId), eq(memberships.isActive, true)))
      .innerJoin(workshops, and(eq(workshops.id, sessions.workshopId), eq(workshops.organizationId, sessions.organizationId), eq(workshops.isActive, true)))
      .where(and(eq(sessions.id, actor.sessionId), eq(sessions.userId, actor.userId), eq(sessions.organizationId, actor.organizationId), eq(sessions.workshopId, actor.workshopId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .for('update', { of: sessions });
    if (!current || !hasPermission(current.role, 'purchases:write')) throw new Error('Sin autorización.');
    await tx.select({ id: workshops.id }).from(workshops).where(and(eq(workshops.id, actor.workshopId), eq(workshops.organizationId, actor.organizationId))).for('update');
    const [existing] = await tx.select({ id: purchases.id }).from(purchases).where(and(eq(purchases.id, input.requestId), eq(purchases.organizationId, actor.organizationId), eq(purchases.workshopId, actor.workshopId))).limit(1);
    if (existing) throw new Error('Esta solicitud ya fue registrada. Revisa el historial antes de volver a intentarlo.');
    if (input.supplierId) {
      const [supplier] = await tx.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, actor.organizationId), eq(suppliers.isActive, true))).limit(1);
      if (!supplier) throw new Error('Proveedor activo no encontrado.');
    }
    const [purchase] = await tx.insert(purchases).values({ id: input.requestId, organizationId: actor.organizationId, workshopId: actor.workshopId, supplierId: input.supplierId || null, code, status: 'received', purchasedOn: input.purchasedOn, receivedAt: new Date(), subtotal: total, discount: '0', total, notes: input.notes.trim() || null, createdBy: actor.userId }).returning({ id: purchases.id, code: purchases.code });
    for (const line of input.lines) {
      const [product] = await tx.select({ id: products.id, name: products.name }).from(products).where(and(eq(products.id, line.productId), eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId), eq(products.isActive, true))).limit(1);
      if (!product) throw new Error('Producto activo no encontrado en este taller.');
      const lineId = randomUUID();
      await tx.insert(purchaseLines).values({ id: lineId, organizationId: actor.organizationId, workshopId: actor.workshopId, purchaseId: purchase.id, productId: product.id, destination: 'inventory', description: product.name, quantity: line.quantity, unitCost: line.unitCost });
      const movement = await applyInventoryMovement(tx, actor, { productId: product.id, locationId: input.locationId, quantity: line.quantity, unitCost: line.unitCost, type: 'purchase_receipt', referenceType: 'purchase_line', referenceId: lineId, reason: `Recepción ${purchase.code}` });
      await tx.update(purchaseLines).set({ inventoryMovementId: movement.id }).where(and(eq(purchaseLines.id, lineId), eq(purchaseLines.organizationId, actor.organizationId), eq(purchaseLines.workshopId, actor.workshopId)));
    }
    return purchase;
  });
}
