import { requirePermission } from '@/src/auth/authorization';
import { createInitialStockTemplate } from '@/src/inventory/import';

export async function GET() {
  try { await requirePermission('inventory:write'); }
  catch { return new Response('Sin autorización.', { status: 403, headers: { 'Cache-Control': 'no-store' } }); }
  const bytes = await createInitialStockTemplate();
  return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="plantilla-stock-inicial-zona-racing.xlsx"', 'Cache-Control': 'no-store' } });
}
