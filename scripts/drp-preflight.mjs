import './lib/safe-errors.mjs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { neon } from '@neondatabase/serverless';

// The endpoint must come from a newly created Neon schema-only branch.
try {
  const endpoint = process.argv[2];
  if (!/^ep-[a-z0-9-]+$/.test(endpoint || '')) throw new Error();
  const [cloud, production] = await Promise.all(['.env.cloud.local', '.env'].map(async p => parseEnv(await readFile(p, 'utf8'))));
  const original = new URL(cloud.DATABASE_URL_UNPOOLED);
  const source = new URL(original);
  source.hostname = original.hostname.replace(/^ep-[^.]+/, endpoint);
  if (source.hostname === original.hostname || source.hostname === new URL(production.DATABASE_URL).hostname.replace('-pooler.', '.') || !source.hostname.endsWith('.neon.tech')) throw new Error();
  const sql = neon(source.toString());
  await sql`SELECT 1`;
  const tables = await sql`SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('public','drizzle') ORDER BY 1,2`;
  if (tables.length < 10) throw new Error();
  for (const { schemaname, tablename } of tables) {
    if (!/^[a-z_][a-z0-9_]*$/.test(schemaname) || !/^[a-z_][a-z0-9_]*$/.test(tablename)) throw new Error();
    const rows = await sql.query(`SELECT EXISTS (SELECT 1 FROM "${schemaname}"."${tablename}" LIMIT 1) AS occupied`);
    if (rows[0].occupied) throw new Error();
  }
  await mkdir('test-results/drp', { recursive: true });
  await writeFile('.env.drp.source.local', `DATABASE_URL=${source.toString()}\nDRP_ENDPOINT=${endpoint}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`Rama aislada verificada: ${tables.length} tablas de aplicación vacías; conexión privada preparada.`);
} catch {
  console.error('Preverificación DRP fallida: se requiere una rama Neon nueva, solo esquema, distinta de cloud y producción, con todas las tablas vacías.');
  process.exitCode = 1;
}
