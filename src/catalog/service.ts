import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import { dbQuery, dbTx } from '../db/client';
import { productCategories, products, workshops } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import { hasPermission, type Role } from '../auth/permissions';
import type { getSession } from '../auth/session';

type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
export type ProductInput = { id?: string; sku: string; name: string; brand: string; categoryId: string; salePrice: string; minStock: string; active: boolean };
export type CategoryInput = { id?: string; name: string; active: boolean };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const money = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;
const quantity = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
function permitted(actor: Actor, permission: 'inventory:read' | 'inventory:write') {
  if (actor.mustChangePassword || !hasPermission(actor.role as Role, permission)) throw new Error('Sin autorización.');
}
function validateId(id: unknown) { return typeof id === 'string' && uuid.test(id); }

export async function listCatalog() { return listCatalogForSession(await requirePermission('inventory:read')); }
export async function listCatalogForSession(actor: Actor) {
  permitted(actor, 'inventory:read');
  const common = { id: products.id, sku: products.sku, name: products.name, brand: products.brand, categoryId: products.categoryId, categoryName: productCategories.name, minStock: products.minStock, active: products.isActive };
  const scope = and(eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId));
  const join = and(eq(products.categoryId, productCategories.id), eq(productCategories.workshopId, actor.workshopId));
  const [items, categories] = await Promise.all([
    actor.role === 'mechanic'
      ? dbQuery.select(common).from(products).leftJoin(productCategories, join).where(scope).orderBy(products.name)
      : dbQuery.select({ ...common, salePrice: products.salePrice }).from(products).leftJoin(productCategories, join).where(scope).orderBy(products.name),
    dbQuery.select({ id: productCategories.id, name: productCategories.name, active: productCategories.isActive }).from(productCategories).where(eq(productCategories.workshopId, actor.workshopId)).orderBy(productCategories.name),
  ]);
  return { items, categories };
}

export async function saveProduct(input: ProductInput) { return saveProductForSession(await requirePermission('inventory:write'), input); }
export async function saveProductForSession(actor: Actor, input: ProductInput) {
  permitted(actor, 'inventory:write');
  if (!input || (input.id !== undefined && !validateId(input.id)) || typeof input.sku !== 'string' || typeof input.name !== 'string' || typeof input.brand !== 'string' || typeof input.categoryId !== 'string' || typeof input.salePrice !== 'string' || typeof input.minStock !== 'string' || typeof input.active !== 'boolean') throw new Error('Datos inválidos.');
  const sku = input.sku.trim().toUpperCase(), name = input.name.trim(), brand = input.brand.trim();
  if (!sku || sku.length > 80 || !name || name.length > 200 || brand.length > 120 || (input.categoryId && !validateId(input.categoryId)) || !money.test(input.salePrice) || !quantity.test(input.minStock)) throw new Error('Comprueba los campos y los valores ingresados.');
  return dbTx.transaction(async tx => {
    // Serialize SKU checks and category changes for this workshop.
    const [workshop] = await tx.select({ id: workshops.id }).from(workshops).where(and(eq(workshops.id, actor.workshopId), eq(workshops.organizationId, actor.organizationId))).for('update');
    if (!workshop) throw new Error('Taller no encontrado.');
    const [existing] = input.id ? await tx.select({ categoryId: products.categoryId }).from(products).where(and(eq(products.id, input.id), eq(products.workshopId, actor.workshopId), eq(products.organizationId, actor.organizationId))).limit(1) : [];
    if (input.id && !existing) throw new Error('Producto no encontrado.');
    const duplicate = await tx.select({ id: products.id }).from(products).where(and(eq(products.workshopId, actor.workshopId), sql`lower(${products.sku}) = lower(${sku})`)).limit(1);
    if (duplicate[0] && duplicate[0].id !== input.id) throw new Error('Ya existe un producto con ese SKU en este taller.');
    if (input.categoryId) {
      const [category] = await tx.select({ active: productCategories.isActive }).from(productCategories).where(and(eq(productCategories.id, input.categoryId), eq(productCategories.workshopId, actor.workshopId))).limit(1);
      if (!category || (!category.active && existing?.categoryId !== input.categoryId)) throw new Error('Selecciona una categoría activa del taller.');
    }
    const values = { sku, name, brand: brand || null, categoryId: input.categoryId || null, salePrice: input.salePrice, minStock: input.minStock, isActive: input.active, updatedAt: new Date() };
    if (input.id) {
      const [item] = await tx.update(products).set(values).where(and(eq(products.id, input.id), eq(products.workshopId, actor.workshopId), eq(products.organizationId, actor.organizationId))).returning({ id: products.id });
      if (!item) throw new Error('Producto no encontrado.');
      return item;
    }
    const [item] = await tx.insert(products).values({ ...values, organizationId: actor.organizationId, workshopId: actor.workshopId }).returning({ id: products.id });
    return item;
  });
}

export async function saveCategory(input: CategoryInput) { return saveCategoryForSession(await requirePermission('inventory:write'), input); }
export async function saveCategoryForSession(actor: Actor, input: CategoryInput) {
  permitted(actor, 'inventory:write');
  if (!input || (input.id !== undefined && !validateId(input.id)) || typeof input.name !== 'string' || typeof input.active !== 'boolean') throw new Error('Datos inválidos.');
  const name = input.name.trim();
  if (!name || name.length > 120) throw new Error('Ingresa un nombre de categoría válido.');
  return dbTx.transaction(async tx => {
    const [workshop] = await tx.select({ id: workshops.id }).from(workshops).where(and(eq(workshops.id, actor.workshopId), eq(workshops.organizationId, actor.organizationId))).for('update');
    if (!workshop) throw new Error('Taller no encontrado.');
    const duplicate = await tx.select({ id: productCategories.id }).from(productCategories).where(and(eq(productCategories.workshopId, actor.workshopId), sql`lower(${productCategories.name}) = lower(${name})`)).limit(1);
    if (duplicate[0] && duplicate[0].id !== input.id) throw new Error('Ya existe una categoría con ese nombre.');
    if (input.id) {
      const [category] = await tx.update(productCategories).set({ name, isActive: input.active, updatedAt: new Date() }).where(and(eq(productCategories.id, input.id), eq(productCategories.workshopId, actor.workshopId))).returning({ id: productCategories.id });
      if (!category) throw new Error('Categoría no encontrada.');
      return category;
    }
    const [category] = await tx.insert(productCategories).values({ workshopId: actor.workshopId, name, isActive: input.active }).returning({ id: productCategories.id });
    return category;
  });
}
