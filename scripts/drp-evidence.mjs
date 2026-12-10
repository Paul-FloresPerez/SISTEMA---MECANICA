import './lib/safe-errors.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { neon } from '@neondatabase/serverless';

try {
  const id = process.argv[2];
  if (!/^\d{14}[a-f0-9]{6}$/.test(id || '')) throw new Error();
  const [cfg, runtime, original] = await Promise.all([
    readFile('.env.drp.source.local','utf8').then(parseEnv),
    readFile('.env.drp.runtime.local','utf8').then(parseEnv),
    readFile(`test-results/drp/${id}-resumen.json`,'utf8').then(JSON.parse),
  ]);
  const src = new URL(cfg.DATABASE_URL), dst = new URL(runtime.DATABASE_URL);
  if (src.hostname !== dst.hostname.replace('-pooler.', '.') || !src.hostname.startsWith(`${cfg.DRP_ENDPOINT}.`) || dst.pathname !== `/drp_restore_${id}` || original.status !== 'completado') throw new Error();
  const source = neon(src.toString()), target = neon(dst.toString());
  const sourceRows = await source`SELECT id,created_at FROM public.drp_events ORDER BY id`;
  const targetRows = await target`SELECT id,created_at FROM public.drp_events ORDER BY id`;
  const restored = new Set(targetRows.map(x => x.id));
  const included = targetRows.find(x => x.id === 'included');
  if (!included) throw new Error();
  const evidence = {
    runId: id,
    method: 'Diferencia entre la hora del fallo registrada en el equipo y la marca temporal del último evento ficticio restaurado registrada por PostgreSQL; depende de la sincronización de relojes.',
    rpoObservedSeconds: Number(((new Date(original.disasterAt).getTime() - new Date(included.created_at).getTime()) / 1000).toFixed(3)),
    sourceEvents: sourceRows.length,
    restoredEvents: targetRows.length,
    lostEvents: sourceRows.filter(x => !restored.has(x.id)).length,
  };
  if (evidence.rpoObservedSeconds < 0) throw new Error();
  await writeFile(`test-results/drp/${id}-validacion.json`, JSON.stringify(evidence, null, 2), { flag: 'wx' });
  console.log(`RPO observado: ${evidence.rpoObservedSeconds} s; eventos ficticios perdidos: ${evidence.lostEvents}.`);
} catch {
  console.error('No se pudo validar la evidencia DRP de solo lectura.');
  process.exitCode = 1;
}
