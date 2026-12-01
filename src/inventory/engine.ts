import 'server-only';
import { and, eq, sql, inArray } from 'drizzle-orm';
import { dbTx } from '../db/client';
import { inventoryBalances, inventoryMovements, products, stockLocations, workshops } from '../db/schema';

type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
export type InventoryMovementInput = {
  productId: string; locationId: string; quantity: string; unitCost?: string;
  type: 'purchase_receipt' | 'purchase_return' | 'repair_consumption' | 'sale' | 'adjustment_in' | 'adjustment_out';
  referenceType: string; referenceId: string; reason: string; initial?: boolean; requireExisting?: boolean;
};
export type InventoryScope = { organizationId: string; workshopId: string; userId: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quantityPattern = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
const costPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/;
const incoming = new Set(['purchase_receipt', 'adjustment_in']);
const outgoing = new Set(['purchase_return', 'repair_consumption', 'sale', 'adjustment_out']);

/** Execute only inside the caller's authenticated transaction. Use a stable source reference on retries. */
export async function applyInventoryMovement(tx: Tx, scope: InventoryScope, input: InventoryMovementInput) {
  const inbound = incoming.has(input?.type);
  if (!input || (!inbound && !outgoing.has(input.type)) || !uuid.test(input.productId ?? '') || (input.locationId !== '' && !uuid.test(input.locationId ?? '')) || !uuid.test(input.referenceId ?? '') || typeof input.referenceType !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(input.referenceType) || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 240 || typeof input.quantity !== 'string' || !quantityPattern.test(input.quantity) || !/[1-9]/.test(input.quantity) || (inbound && (typeof input.unitCost !== 'string' || !costPattern.test(input.unitCost)))) throw new Error('Comprueba la cantidad, el costo, el motivo y la ubicación.');
  if (input.initial && (input.type !== 'adjustment_in' || input.referenceType !== 'initial_stock' || input.referenceId !== input.productId)) throw new Error('Referencia de apertura inválida.');
  if (!input.initial && input.referenceType === 'initial_stock') throw new Error('Referencia de apertura inválida.');
  // A workshop lock protects the creation of the default location and absent balance rows.
  const [workshop] = await tx.select({ id: workshops.id }).from(workshops).where(and(eq(workshops.id, scope.workshopId), eq(workshops.organizationId, scope.organizationId), eq(workshops.isActive, true))).for('update');
  if (!workshop) throw new Error('Taller no encontrado.');
  const [product] = await tx.select({ id: products.id }).from(products).where(and(eq(products.id, input.productId), eq(products.organizationId, scope.organizationId), eq(products.workshopId, scope.workshopId), input.type === 'purchase_return' ? undefined : eq(products.isActive, true))).for('update');
  if (!product) throw new Error('Producto activo no encontrado.');
  let [location] = input.locationId
    ? await tx.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.id, input.locationId), eq(stockLocations.workshopId, scope.workshopId), input.type === 'purchase_return' ? undefined : eq(stockLocations.isActive, true))).limit(1)
    : await tx.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.workshopId, scope.workshopId), eq(stockLocations.isDefault, true), eq(stockLocations.isActive, true))).limit(1);
  if (!location && !input.locationId) {
    const [named] = await tx.select({ id: stockLocations.id, active: stockLocations.isActive }).from(stockLocations).where(and(eq(stockLocations.workshopId, scope.workshopId), eq(stockLocations.name, 'Almacén principal'))).limit(1);
    const [existingDefault] = await tx.select({ id: stockLocations.id }).from(stockLocations).where(and(eq(stockLocations.workshopId, scope.workshopId), eq(stockLocations.isDefault, true))).limit(1);
    if (existingDefault || (named && !named.active)) throw new Error('El almacén principal no está disponible.');
    if (named) [location] = await tx.update(stockLocations).set({ isDefault: true, updatedAt: new Date() }).where(eq(stockLocations.id, named.id)).returning({ id: stockLocations.id });
    else [location] = await tx.insert(stockLocations).values({ workshopId: scope.workshopId, name: 'Almacén principal', isDefault: true }).returning({ id: stockLocations.id });
  }
  if (!location) throw new Error('Ubicación activa no encontrada.');
  const key = and(eq(inventoryBalances.productId, product.id), eq(inventoryBalances.stockLocationId, location.id), eq(inventoryBalances.workshopId, scope.workshopId), eq(inventoryBalances.organizationId, scope.organizationId));
  const [balance] = await tx.select({ quantity: inventoryBalances.quantityOnHand, value: inventoryBalances.inventoryValue, average: inventoryBalances.averageUnitCost }).from(inventoryBalances).where(key).for('update');
  const [duplicate] = await tx.select({ id: inventoryMovements.id }).from(inventoryMovements).where(and(eq(inventoryMovements.referenceType, input.referenceType), eq(inventoryMovements.referenceId, input.referenceId), eq(inventoryMovements.productId, product.id), eq(inventoryMovements.stockLocationId, location.id))).limit(1);
  if (duplicate) throw new Error('Ya existe un movimiento con esta referencia.');
  if (input.initial) {
    const [previous] = await tx.select({ id: inventoryMovements.id }).from(inventoryMovements).where(and(eq(inventoryMovements.productId, product.id), eq(inventoryMovements.stockLocationId, location.id), eq(inventoryMovements.workshopId, scope.workshopId))).limit(1);
    if (balance || previous) throw new Error('Ya existe inventario o movimiento para este producto y ubicación.');
  }
  if (input.requireExisting && !balance) throw new Error('Registra primero el stock inicial en esta ubicación.');
  const beforeQty = balance?.quantity ?? '0', beforeValue = balance?.value ?? '0', beforeAverage = balance?.average ?? '0';
  const [computed] = await tx.select({
    enough: sql<boolean>`${beforeQty}::numeric >= ${input.quantity}::numeric`,
    qty: inbound ? sql<string>`(${beforeQty}::numeric + ${input.quantity}::numeric)::text` : sql<string>`(${beforeQty}::numeric - ${input.quantity}::numeric)::text`,
    cost: inbound ? sql<string>`round(${input.quantity}::numeric * ${input.unitCost!}::numeric, 2)::text` : sql<string>`(case when ${beforeQty}::numeric = ${input.quantity}::numeric then ${beforeValue}::numeric else least(${beforeValue}::numeric, round(${input.quantity}::numeric * ${beforeAverage}::numeric, 2)) end)::text`,
  }).from(products).where(eq(products.id, product.id)).limit(1);
  if (!inbound && !computed.enough) throw new Error('Las existencias son insuficientes para esta salida.');
  const [amounts] = await tx.select({
    value: inbound ? sql<string>`(${beforeValue}::numeric + ${computed.cost}::numeric)::text` : sql<string>`(${beforeValue}::numeric - ${computed.cost}::numeric)::text`,
    valid: sql<boolean>`${computed.qty}::numeric <= 99999999999.999 and ${computed.cost}::numeric <= 999999999999.99`,
  }).from(products).where(eq(products.id, product.id)).limit(1);
  const [final] = await tx.select({ average: sql<string>`(case when ${computed.qty}::numeric = 0 then 0 else round(${amounts.value}::numeric / ${computed.qty}::numeric, 6) end)::text`, valid: sql<boolean>`${amounts.value}::numeric >= 0 and ${amounts.value}::numeric <= 999999999999.99 and (case when ${computed.qty}::numeric = 0 then 0 else round(${amounts.value}::numeric / ${computed.qty}::numeric, 6) end) <= 999999999999.999999` }).from(products).where(eq(products.id, product.id)).limit(1);
  if (!amounts.valid || !final.valid) throw new Error('El valor total excede el límite permitido.');
  const [updated] = balance ? await tx.update(inventoryBalances).set({ quantityOnHand: computed.qty, inventoryValue: amounts.value, averageUnitCost: final.average, version: sql`${inventoryBalances.version} + 1`, updatedAt: new Date() }).where(key).returning({ version: inventoryBalances.version }) : await tx.insert(inventoryBalances).values({ organizationId: scope.organizationId, workshopId: scope.workshopId, productId: product.id, stockLocationId: location.id, quantityOnHand: computed.qty, inventoryValue: amounts.value, averageUnitCost: final.average, version: 1 }).returning({ version: inventoryBalances.version });
  const [movement] = await tx.insert(inventoryMovements).values({ organizationId: scope.organizationId, workshopId: scope.workshopId, productId: product.id, stockLocationId: location.id, movementType: input.type, quantityDelta: inbound ? input.quantity : `-${input.quantity}`, unitCostApplied: inbound ? input.unitCost! : beforeAverage, totalCostApplied: computed.cost, quantityBefore: beforeQty, quantityAfter: computed.qty, inventoryValueBefore: beforeValue, inventoryValueAfter: amounts.value, reason: input.reason.trim(), referenceType: input.referenceType, referenceId: input.referenceId, balanceVersion: updated.version, createdBy: scope.userId }).returning({ id: inventoryMovements.id });
  return movement;
}


function decimalUnits(value: string, scale: number) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 10n ** BigInt(scale) + BigInt(fraction.padEnd(scale, '0'));
}
function averageFromSnapshot(value: string, qty: string) {
  const q = decimalUnits(qty, 3), cents = decimalUnits(value, 2);
  const micro = q === 0n ? 0n : (cents * 10_000_000n + q / 2n) / q;
  return `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`;
}
/** Reverse a whole set of purchase receipts only if they are the unmodified tail of every affected balance. */
export async function reversePurchaseReceipts(tx: Tx, scope: InventoryScope, ids: string[], purchaseId: string) {
  if (!ids.length || new Set(ids).size !== ids.length || !ids.every(id => uuid.test(id)) || !uuid.test(purchaseId)) throw new Error('Recepciones de compra inválidas.');
  const sources = await tx.select().from(inventoryMovements).where(and(inArray(inventoryMovements.id, ids), eq(inventoryMovements.organizationId, scope.organizationId), eq(inventoryMovements.workshopId, scope.workshopId), eq(inventoryMovements.movementType, 'purchase_receipt')));
  if (sources.length !== ids.length) throw new Error('Recepciones de compra inválidas.');
  const groups = new Map<string, typeof sources>();
  for (const source of sources) { const key = `${source.productId}:${source.stockLocationId}`; const group = groups.get(key) ?? []; group.push(source); groups.set(key, group); }
  for (const group of groups.values()) {
    const first = group[0];
    const key = and(eq(inventoryBalances.productId, first.productId), eq(inventoryBalances.stockLocationId, first.stockLocationId), eq(inventoryBalances.organizationId, scope.organizationId), eq(inventoryBalances.workshopId, scope.workshopId));
    const [balance] = await tx.select().from(inventoryBalances).where(key).for('update');
    if (!balance) throw new Error('No se puede anular: falta el saldo de inventario.');
    if (group.every(m => m.balanceVersion !== null)) {
      group.sort((a,b) => b.balanceVersion! - a.balanceVersion!);
      if (group[0].balanceVersion !== balance.version || group.some((m,i) => m.balanceVersion !== balance.version - i)) throw new Error('No se puede anular: existen movimientos posteriores de inventario.');
    } else {
      // Legacy receipts are safe only when they comprise the entire recorded history of this balance.
      const all = await tx.select({ id: inventoryMovements.id }).from(inventoryMovements).where(and(eq(inventoryMovements.productId, first.productId), eq(inventoryMovements.stockLocationId, first.stockLocationId), eq(inventoryMovements.organizationId, scope.organizationId), eq(inventoryMovements.workshopId, scope.workshopId)));
      if (group.some(m => m.balanceVersion !== null) || all.length !== group.length || balance.version !== group.length || all.some(m => !ids.includes(m.id))) throw new Error('No se puede anular: el historial anterior no permite verificar el orden.');
      group.sort((a,b) => decimalUnits(a.quantityAfter,3) > decimalUnits(b.quantityAfter,3) ? -1 : 1);
      if (decimalUnits(group[group.length - 1].quantityBefore,3) !== 0n || decimalUnits(group[group.length - 1].inventoryValueBefore,2) !== 0n) throw new Error('No se puede anular: el historial anterior no permite verificar el orden.');
    }
    let qty = balance.quantityOnHand, value = balance.inventoryValue, avg = balance.averageUnitCost;
    for (const source of group) {
      if (source.reversesMovementId || source.quantityDelta.startsWith('-') || decimalUnits(source.quantityDelta,3) <= 0n || decimalUnits(source.quantityBefore,3) + decimalUnits(source.quantityDelta,3) !== decimalUnits(source.quantityAfter,3) || decimalUnits(source.inventoryValueBefore,2) + decimalUnits(source.totalCostApplied,2) !== decimalUnits(source.inventoryValueAfter,2)) throw new Error('Recepciones de compra inválidas.');
      if (decimalUnits(source.quantityAfter,3) !== decimalUnits(qty,3) || decimalUnits(source.inventoryValueAfter,2) !== decimalUnits(value,2) || decimalUnits(avg,6) !== decimalUnits(averageFromSnapshot(value,qty),6)) throw new Error('No se puede anular: el saldo no coincide con la recepción.');
      const [reversed] = await tx.select({ id: inventoryMovements.id }).from(inventoryMovements).where(eq(inventoryMovements.reversesMovementId,source.id)).limit(1);
      if (reversed) throw new Error('No se puede anular: la recepción ya fue revertida.');
      const nextAvg = averageFromSnapshot(source.inventoryValueBefore, source.quantityBefore);
      const [updated] = await tx.update(inventoryBalances).set({ quantityOnHand: source.quantityBefore, inventoryValue: source.inventoryValueBefore, averageUnitCost: nextAvg, version: sql`${inventoryBalances.version} + 1`, updatedAt: new Date() }).where(key).returning({ version: inventoryBalances.version });
      await tx.insert(inventoryMovements).values({ organizationId: scope.organizationId, workshopId: scope.workshopId, productId: source.productId, stockLocationId: source.stockLocationId, movementType: 'void_reversal', quantityDelta: `-${source.quantityDelta}`, unitCostApplied: source.unitCostApplied, totalCostApplied: source.totalCostApplied, quantityBefore: source.quantityAfter, quantityAfter: source.quantityBefore, inventoryValueBefore: source.inventoryValueAfter, inventoryValueAfter: source.inventoryValueBefore, reason: `Anulación de compra ${purchaseId}`, referenceType: 'purchase_void', referenceId: source.id, reversesMovementId: source.id, balanceVersion: updated.version, createdBy: scope.userId });
      qty = source.quantityBefore; value = source.inventoryValueBefore; avg = nextAvg;
    }
  }
}

/** Restore the exact historical value of a repair consumption to the current balance. */
export async function reverseRepairConsumption(tx:Tx,scope:InventoryScope,movementId:string,lineId:string) {
  if(!uuid.test(movementId) || !uuid.test(lineId)) throw new Error('Movimiento de repuesto inválido.');
  const [source]=await tx.select().from(inventoryMovements).where(and(eq(inventoryMovements.id,movementId),eq(inventoryMovements.organizationId,scope.organizationId),eq(inventoryMovements.workshopId,scope.workshopId),eq(inventoryMovements.movementType,'repair_consumption'),eq(inventoryMovements.referenceType,'repair_line'),eq(inventoryMovements.referenceId,lineId))).limit(1);
  if(!source || !source.quantityDelta.startsWith('-') || source.reversesMovementId) throw new Error('Movimiento de repuesto inválido.');
  const qty=source.quantityDelta.slice(1);
  if(decimalUnits(qty,3)<=0n || decimalUnits(source.quantityBefore,3)-decimalUnits(qty,3)!==decimalUnits(source.quantityAfter,3) || decimalUnits(source.inventoryValueBefore,2)-decimalUnits(source.totalCostApplied,2)!==decimalUnits(source.inventoryValueAfter,2)) throw new Error('Movimiento de repuesto inválido.');
  const [workshop]=await tx.select({id:workshops.id}).from(workshops).where(and(eq(workshops.id,scope.workshopId),eq(workshops.organizationId,scope.organizationId),eq(workshops.isActive,true))).for('update');
  if(!workshop) throw new Error('Taller no encontrado.');
  const [product]=await tx.select({id:products.id}).from(products).where(and(eq(products.id,source.productId),eq(products.organizationId,scope.organizationId),eq(products.workshopId,scope.workshopId))).for('update');
  if(!product) throw new Error('Producto no encontrado.');
  const key=and(eq(inventoryBalances.productId,source.productId),eq(inventoryBalances.stockLocationId,source.stockLocationId),eq(inventoryBalances.organizationId,scope.organizationId),eq(inventoryBalances.workshopId,scope.workshopId));
  const [balance]=await tx.select().from(inventoryBalances).where(key).for('update');
  if(!balance) throw new Error('No se encontró el saldo de inventario.');
  const [existing]=await tx.select({id:inventoryMovements.id}).from(inventoryMovements).where(eq(inventoryMovements.reversesMovementId,source.id)).limit(1);
  if(existing) throw new Error('La partida ya fue revertida.');
  const [next]=await tx.select({quantity:sql<string>`(${balance.quantityOnHand}::numeric + ${qty}::numeric)::text`,value:sql<string>`(${balance.inventoryValue}::numeric + ${source.totalCostApplied}::numeric)::text`}).from(products).where(eq(products.id,product.id));
  const quantity=decimalUnits(next.quantity,3),value=decimalUnits(next.value,2);
  if(quantity>99999999999999n || value>99999999999999n) throw new Error('El valor total excede el límite permitido.');
  const average=averageFromSnapshot(next.value,next.quantity);
  if(decimalUnits(average,6)>999999999999999999n) throw new Error('El valor total excede el límite permitido.');
  const [updated]=await tx.update(inventoryBalances).set({quantityOnHand:next.quantity,inventoryValue:next.value,averageUnitCost:average,version:sql`${inventoryBalances.version} + 1`,updatedAt:new Date()}).where(key).returning({version:inventoryBalances.version});
  await tx.insert(inventoryMovements).values({organizationId:scope.organizationId,workshopId:scope.workshopId,productId:source.productId,stockLocationId:source.stockLocationId,movementType:'void_reversal',quantityDelta:qty,unitCostApplied:source.unitCostApplied,totalCostApplied:source.totalCostApplied,quantityBefore:balance.quantityOnHand,quantityAfter:next.quantity,inventoryValueBefore:balance.inventoryValue,inventoryValueAfter:next.value,reason:'Reversión de repuesto de reparación',referenceType:'repair_part_reversal',referenceId:lineId,reversesMovementId:source.id,balanceVersion:updated.version,createdBy:scope.userId});
}
