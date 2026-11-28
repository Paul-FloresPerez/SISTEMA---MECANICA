import 'server-only';
import ExcelJS from 'exceljs-hardened';
import { fromBufferPromise } from 'yauzl';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { inventoryBalances, inventoryMovements, products, stockLocations, workshops } from '../db/schema';
import { requirePermission } from '../auth/authorization';
import type { getSession } from '../auth/session';
import { withAuthorizedInventoryWrite } from './service';
import { applyInventoryMovement } from './engine';

const MAX_BYTES = 512 * 1024, MAX_EXPANDED = 8 * 1024 * 1024, MAX_ENTRY = 2 * 1024 * 1024, MAX_ROWS = 50;
type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
type Row = { row: number; sku: string; quantity: string; unitCost: string; location: string; errors: string[]; productId?: string; locationId?: string };
const qty = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,3})?$/;
const cost = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/;
const key = (s: string) => s.trim().toLocaleLowerCase('es-PE');
const columns = ['SKU', 'Cantidad', 'Costo unitario', 'Ubicación'];
function scaled(value: string, places: number) {
  const [whole, fractional = ''] = value.split('.');
  return BigInt(whole) * 10n ** BigInt(places) + BigInt(fractional.padEnd(places, '0'));
}
function valuesFit(quantity: string, unitCost: string) {
  const q = scaled(quantity, 3), c = scaled(unitCost, 6);
  const cents = (q * c + 5_000_000n) / 10_000_000n;
  const average = (cents * 10_000_000n + q / 2n) / q;
  return cents <= 99_999_999_999_999n && average <= 999_999_999_999_999_999n;
}

async function inspectArchive(buffer: Buffer) {
  const zip = await fromBufferPromise(buffer, { lazyEntries: true, autoClose: false, validateEntrySizes: true });
  let count = 0, total = 0;
  const names = new Set<string>();
  try {
    for await (const entry of zip.eachEntry()) {
      count++;
      if (count > 128 || entry.isEncrypted() || entry.uncompressedSize > MAX_ENTRY || names.has(entry.fileName) || /(?:vbaProject|externalLinks)/i.test(entry.fileName) || (/xl\/worksheets\/sheet\d+\.xml/i.test(entry.fileName) && !/^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.fileName))) throw new Error('El archivo contiene elementos no admitidos.');
      names.add(entry.fileName);
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of stream) {
        size += chunk.length; total += chunk.length;
        if (size > MAX_ENTRY || total > MAX_EXPANDED) { stream.destroy(); throw new Error('El contenido descomprimido excede el límite permitido.'); }
        if (entry.fileName === 'xl/workbook.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.fileName)) chunks.push(chunk);
      }
      if (chunks.length) {
        const xml = Buffer.concat(chunks).toString('utf8');
        if (/<!DOCTYPE|<!ENTITY/i.test(xml) || (entry.fileName === 'xl/workbook.xml' && /<(?:\w+:)?definedNames\b/i.test(xml))) throw new Error('El archivo contiene rangos o contenido no admitido.');
        if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.fileName)) {
          let cells = 0;
          for (const match of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>/gi)) {
            const ref = match[1].match(/\br\s*=\s*["']([^"']+)["']/i)?.[1];
            if (ref && (!/^\d+$/.test(ref) || Number(ref) > MAX_ROWS + 1)) throw new Error(`Máximo ${MAX_ROWS} filas por archivo.`);
          }
          for (const match of xml.matchAll(/<(?:\w+:)?c\b([^>]*)>/gi)) {
            const ref = match[1].match(/\br\s*=\s*["']([^"']+)["']/i)?.[1];
            const address = ref?.match(/^([A-D])(\d+)$/i);
            if (++cells > 256 || (ref && (!address || Number(address[2]) > MAX_ROWS + 1))) throw new Error('El archivo contiene celdas fuera de la plantilla.');
          }
        }
      }
    }
    if (!names.has('xl/workbook.xml') || !names.has('[Content_Types].xml')) throw new Error('El archivo no es un Excel válido.');
  } finally { zip.close(); }
}

export async function parseInitialStockWorkbook(file: File): Promise<Row[]> {
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith('.xlsx') || file.size < 1 || file.size > MAX_BYTES) throw new Error('Selecciona un archivo .xlsx de hasta 512 KB.');
  const buffer = Buffer.from(await file.arrayBuffer());
  try { await inspectArchive(buffer); } catch (error) { if (error instanceof Error && /^(El archivo|Máximo|El contenido)/.test(error.message)) throw error; throw new Error('El archivo no es un Excel válido.'); }
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(buffer as never, { maxEntryUncompressedSize: MAX_ENTRY, maxTotalUncompressedSize: MAX_EXPANDED, maxDefinedNameCells: 100, maxMergeCells: 100, maxDataValidationCells: 100, ignoreNodes: ['dataValidations', 'mergeCells', 'hyperlinks', 'drawing', 'conditionalFormatting'] }); }
  catch { throw new Error('No se pudo leer el archivo Excel. Usa la plantilla oficial.'); }
  const sheet = workbook.getWorksheet('Stock inicial');
  if (!sheet || workbook.worksheets.length > 2 || sheet.rowCount > MAX_ROWS + 1 || sheet.columnCount > 4) throw new Error(`Usa la hoja Stock inicial de la plantilla, con máximo ${MAX_ROWS} filas.`);
  if (columns.some((title, index) => sheet.getRow(1).getCell(index + 1).value !== title)) throw new Error('Las columnas de la plantilla no coinciden.');
  const rows: Row[] = [];
  for (let number = 2; number <= sheet.rowCount; number++) {
    const cells = [1, 2, 3, 4].map(column => sheet.getRow(number).getCell(column).value);
    if (cells.every(value => value === null || value === '')) continue;
    const errors: string[] = [];
    const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    if (cells.some(value => value !== null && typeof value !== 'string' && typeof value !== 'number')) errors.push('No se admiten fórmulas, fechas ni celdas especiales.');
    const [sku, quantity, unitCost, location] = cells.map(text);
    if (!sku || sku.length > 80) errors.push('SKU obligatorio y válido.');
    if (!qty.test(quantity) || !/[1-9]/.test(quantity)) errors.push('Cantidad positiva con hasta 3 decimales.');
    if (!cost.test(unitCost)) errors.push('Costo no negativo con hasta 6 decimales.');
    if ([cells[1], cells[2]].some(value => typeof value === 'number' && String(value).replace(/\D/g, '').replace(/^0+/, '').length > 15)) errors.push('Para conservar la precisión, ingresa valores extensos como texto.');
    if (qty.test(quantity) && /[1-9]/.test(quantity) && cost.test(unitCost) && !valuesFit(quantity, unitCost)) errors.push('El valor o costo promedio excede el límite permitido.');
    if (location.length > 120) errors.push('Ubicación demasiado larga.');
    rows.push({ row: number, sku, quantity, unitCost, location, errors });
  }
  if (!rows.length) throw new Error('La plantilla no contiene filas para importar.');
  return rows;
}

export async function createInitialStockTemplate() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Stock inicial');
  sheet.columns = [{ header: 'SKU', width: 28 }, { header: 'Cantidad', width: 18 }, { header: 'Costo unitario', width: 22 }, { header: 'Ubicación', width: 30 }];
  sheet.getRow(1).font = { bold: true };
  const guide = workbook.addWorksheet('Instrucciones');
  guide.getColumn(1).width = 100;
  ['Plantilla de stock inicial — ZONA RACING', 'Usa productos activos existentes y su SKU.', 'Cantidad positiva con hasta 3 decimales; costo unitario no negativo con hasta 6 decimales.', 'Para valores de más de 15 cifras significativas, usa formato de texto en Excel.', 'Deja Ubicación vacía para utilizar el almacén principal; para otras usa su nombre exacto.', 'No repitas SKU y ubicación. Cada producto solo puede tener apertura donde no exista inventario previo.', 'Máximo 50 filas y 512 KB. No uses fórmulas ni cambies los encabezados.', 'La importación no crea compras, gastos, pagos ni movimientos de caja.'].forEach(line => guide.addRow([line]));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

type Tx = Parameters<Parameters<typeof withAuthorizedInventoryWrite>[1]>[0];
async function validateRows(tx: Tx, actor: Actor, parsed: Row[]) {
  // Keep default-location creation and validation serialized with other inventory operations.
  await tx.select({ id: workshops.id }).from(workshops).where(and(eq(workshops.id, actor.workshopId), eq(workshops.organizationId, actor.organizationId))).for('update');
  const skuKeys = [...new Set(parsed.map(row => key(row.sku)).filter(Boolean))];
  const allProducts = skuKeys.length ? await tx.select({ id: products.id, sku: products.sku, name: products.name, active: products.isActive }).from(products).where(and(eq(products.organizationId, actor.organizationId), eq(products.workshopId, actor.workshopId), inArray(sql`lower(${products.sku})`, skuKeys))) : [];
  const allLocations = await tx.select({ id: stockLocations.id, name: stockLocations.name, active: stockLocations.isActive, isDefault: stockLocations.isDefault }).from(stockLocations).where(eq(stockLocations.workshopId, actor.workshopId));
  const productIds = allProducts.map(p => p.id);
  const [balances, movements] = productIds.length ? await Promise.all([
    tx.select({ productId: inventoryBalances.productId, locationId: inventoryBalances.stockLocationId }).from(inventoryBalances).where(and(eq(inventoryBalances.organizationId, actor.organizationId), eq(inventoryBalances.workshopId, actor.workshopId), inArray(inventoryBalances.productId, productIds))),
    tx.select({ productId: inventoryMovements.productId, locationId: inventoryMovements.stockLocationId }).from(inventoryMovements).where(and(eq(inventoryMovements.organizationId, actor.organizationId), eq(inventoryMovements.workshopId, actor.workshopId), inArray(inventoryMovements.productId, productIds))),
  ]) : [[], []];
  const occupied = new Set([...balances, ...movements].map(v => `${v.productId}:${v.locationId}`));
  const defaultLoc = allLocations.find(l => l.isDefault);
  const namedMain = allLocations.find(l => l.name === 'Almacén principal');
  const main = defaultLoc ?? namedMain;
  const seen = new Map<string, Row>();
  const results = parsed.map(row => ({ ...row, errors: [...row.errors], name: '' }));
  for (const row of results) {
    const matches = allProducts.filter(p => key(p.sku) === key(row.sku));
    const product = matches.length === 1 ? matches[0] : undefined;
    if (!product || !product.active) row.errors.push('SKU desconocido o producto inactivo en este taller.');
    else { row.productId = product.id; row.name = product.name; }
    const matchesLocation = row.location ? allLocations.filter(l => key(l.name) === key(row.location)) : [];
    const matched = row.location ? (matchesLocation.length === 1 ? matchesLocation[0] : undefined) : main;
    if ((row.location && !matched) || (matched && !matched.active)) row.errors.push('Ubicación desconocida, ambigua o inactiva en este taller.');
    else row.locationId = row.location ? matched!.id : '';
    const resolvedKey = matched?.id ?? '__default__';
    if (!row.location && defaultLoc && !defaultLoc.active) row.errors.push('El almacén principal está inactivo.');
    if (product && matched && occupied.has(`${product.id}:${matched.id}`)) row.errors.push('Ya existe inventario o movimiento en esta ubicación.');
    if (product && (matched || !row.location)) {
      const duplicateKey = `${product.id}:${resolvedKey}`;
      const prior = seen.get(duplicateKey);
      if (prior) { row.errors.push('SKU y ubicación repetidos en el archivo.'); if (!prior.errors.includes('SKU y ubicación repetidos en el archivo.')) prior.errors.push('SKU y ubicación repetidos en el archivo.'); }
      else seen.set(duplicateKey, row);
    }
  }
  return results;
}

export async function previewInitialStockImport(file: File) {
  const actor = await requirePermission('inventory:write');
  return previewInitialStockForSession(actor, file);
}
export async function previewInitialStockForSession(actor: Actor, file: File) {
  const rows = await parseInitialStockWorkbook(file);
  return withAuthorizedInventoryWrite(actor, tx => validateRows(tx, actor, rows));
}
export async function confirmInitialStockImport(file: File) {
  const actor = await requirePermission('inventory:write');
  return confirmInitialStockForSession(actor, file);
}
export async function confirmInitialStockForSession(actor: Actor, file: File) {
  const rows = await parseInitialStockWorkbook(file);
  return withAuthorizedInventoryWrite(actor, async tx => {
    const checked = await validateRows(tx, actor, rows);
    if (checked.some(row => row.errors.length)) return { imported: 0, rows: checked };
    for (const row of checked) {
      try { await applyInventoryMovement(tx, actor, { productId: row.productId!, locationId: row.locationId!, quantity: row.quantity, unitCost: row.unitCost, type: 'adjustment_in', reason: 'Stock inicial', referenceType: 'initial_stock', referenceId: row.productId!, initial: true }); }
      catch (error) { throw new Error(`Fila ${row.row}: ${error instanceof Error && /^(Ya existe|Producto activo|Ubicación activa|El almacén principal|El valor total)/.test(error.message) ? error.message : 'No se pudo registrar la fila.'}`); }
    }
    return { imported: checked.length, rows: checked };
  });
}
