import './lib/safe-errors.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Pool, neonConfig } from '@neondatabase/serverless';
import WebSocket from 'ws';
import { hash } from '@node-rs/argon2';

neonConfig.webSocketConstructor = WebSocket;
const outputDir = 'test-results/drp';
const runId = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + randomBytes(3).toString('hex');
const result = { runId, status: 'iniciado', stages: [] };
let stage = 'preparación';
let sourcePool, targetPool;
const save = async () => { await mkdir(outputDir, { recursive: true }); await writeFile(`${outputDir}/${runId}-resumen.json`, JSON.stringify(result, null, 2)); };
const mark = async name => { stage = name; result.stages.push({ name, at: new Date().toISOString() }); await save(); console.log(`DRP: ${name}`); };
const run = (exe, args, options = {}) => {
  const p = spawnSync(exe, args, { encoding: 'utf8', timeout: 240000, windowsHide: true, ...options });
  if (p.status !== 0) throw new Error();
  return p;
};
const pgEnv = url => {
  const u = new URL(url);
  const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGSSLMODE: 'require', PGCHANNELBINDING: 'require', PGCONNECT_TIMEOUT: '15' };
  for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS', 'PGPASSFILE']) delete env[key];
  return env;
};
const schemaQuery = `SELECT 'column' AS kind, table_schema AS s, table_name AS n, column_name AS item, concat_ws('|',ordinal_position::text,data_type,udt_name,is_nullable,column_default) AS definition FROM information_schema.columns WHERE table_schema IN ('public','drizzle')
 UNION ALL SELECT 'constraint', n.nspname, c.relname, con.conname, pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','drizzle')
 UNION ALL SELECT 'index', schemaname, tablename, indexname, indexdef FROM pg_indexes WHERE schemaname IN ('public','drizzle') ORDER BY 1,2,3,4`;
try {
  await save();
  const [cfg, cloud, production] = await Promise.all(['.env.drp.source.local', '.env.cloud.local', '.env'].map(async f => parseEnv(await readFile(f, 'utf8'))));
  const src = new URL(cfg.DATABASE_URL);
  const canonical = u => new URL(u).hostname.replace('-pooler.', '.');
  if (!/^ep-[a-z0-9-]+$/.test(cfg.DRP_ENDPOINT || '') || !src.hostname.startsWith(`${cfg.DRP_ENDPOINT}.`) || !src.hostname.endsWith('.neon.tech') || canonical(cfg.DATABASE_URL) === canonical(cloud.DATABASE_URL) || canonical(cfg.DATABASE_URL) === canonical(production.DATABASE_URL) || src.pathname !== '/neondb') throw new Error();
  sourcePool = new Pool({ connectionString: src.toString() });
  const tables = (await sourcePool.query("SELECT schemaname,tablename FROM pg_tables WHERE schemaname IN ('public','drizzle') ORDER BY 1,2")).rows;
  if (tables.length < 10) throw new Error();
  for (const t of tables) {
    if (!/^[a-z_][a-z0-9_]*$/.test(t.schemaname) || !/^[a-z_][a-z0-9_]*$/.test(t.tablename)) throw new Error();
    if ((await sourcePool.query(`SELECT EXISTS (SELECT 1 FROM "${t.schemaname}"."${t.tablename}" LIMIT 1) AS occupied`)).rows[0].occupied) throw new Error();
  }
  result.initialEmptyTables = tables.length;
  await mark('carga de datos ficticios');
  const org = randomUUID(), shop = randomUUID(), user = randomUUID(), customer = randomUUID(), bike = randomUUID(), product = randomUUID();
  const username = `drp-${randomBytes(5).toString('hex')}`;
  const password = randomBytes(24).toString('base64url');
  const client = await sourcePool.connect();
  try {
    await client.query('BEGIN');
    await client.query("INSERT INTO organizations(id,name) VALUES($1,'ORGANIZACION DRP FICTICIA')", [org]);
    await client.query("INSERT INTO workshops(id,organization_id,name) VALUES($1,$2,'TALLER DRP FICTICIO')", [shop, org]);
    await client.query("INSERT INTO users(id,full_name,username) VALUES($1,'USUARIO DRP FICTICIO',$2)", [user, username]);
    await client.query('INSERT INTO user_credentials(user_id,password_hash) VALUES($1,$2)', [user, await hash(password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 })]);
    await client.query("INSERT INTO memberships(organization_id,workshop_id,user_id,role) VALUES($1,$2,$3,'admin')", [org, shop, user]);
    await client.query("INSERT INTO customers(id,organization_id,workshop_id,full_name,created_by) VALUES($1,$2,$3,'CLIENTE DRP FICTICIO',$4)", [customer, org, shop, user]);
    await client.query("INSERT INTO motorcycles(id,organization_id,workshop_id,customer_id,brand,model) VALUES($1,$2,$3,$4,'MARCA FICTICIA','MODELO DRP')", [bike, org, shop, customer]);
    await client.query("INSERT INTO products(id,organization_id,workshop_id,sku,name,sale_price) VALUES($1,$2,$3,'DRP-001','PRODUCTO DRP FICTICIO',10)", [product, org, shop]);
    await client.query("INSERT INTO repair_orders(organization_id,workshop_id,customer_id,motorcycle_id,code,customer_name_snapshot,motorcycle_snapshot,reported_problem) VALUES($1,$2,$3,$4,'DRP-001','CLIENTE DRP FICTICIO','MOTO FICTICIA','ENSAYO ACADEMICO')", [org, shop, customer, bike]);
    await client.query('CREATE TABLE public.drp_events (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp())');
    await client.query("INSERT INTO public.drp_events(id) VALUES('included')");
    await client.query('COMMIT');
  } catch { try { await client.query('ROLLBACK'); } catch {} throw new Error(); } finally { client.release(); }
  await writeFile('.env.drp.verify.local', `K6_USER=${username}\nK6_PASSWORD=${password}\n`, { mode: 0o600, flag: 'wx' });
  // Use the database timestamp of the last included synthetic event.
  const checkpoint = new Date((await sourcePool.query("SELECT created_at FROM public.drp_events WHERE id='included'")).rows[0].created_at).getTime();
  const schemaSource = (await sourcePool.query(schemaQuery)).rows;
  const backup = `${outputDir}/${runId}-ficticio.dump`;
  const pgBin = process.env.DRP_PG_BIN || 'C:\\Program Files\\PostgreSQL\\18\\bin';
  await mark('respaldo pg_dump');
  let start = performance.now();
  run(`${pgBin}\\pg_dump.exe`, ['--format=custom', '--no-owner', '--no-privileges', '--file', backup], { env: pgEnv(src) });
  result.backupSeconds = Number(((performance.now() - start) / 1000).toFixed(3));
  await sourcePool.query("INSERT INTO public.drp_events(id) VALUES('after_backup')");
  const disaster = Date.now();
  result.rpoSeconds = Number(((disaster - checkpoint) / 1000).toFixed(3));
  result.disasterAt = new Date(disaster).toISOString();
  await mark('creación de base vacía de recuperación');
  const dbname = `drp_restore_${runId.toLowerCase()}`;
  if (!/^drp_restore_[a-z0-9]+$/.test(dbname)) throw new Error();
  await sourcePool.query(`CREATE DATABASE "${dbname}"`);
  const dest = new URL(src); dest.pathname = `/${dbname}`;
  await mark('restauración pg_restore');
  start = performance.now();
  run(`${pgBin}\\pg_restore.exe`, ['--exit-on-error', '--no-owner', '--no-privileges', '--dbname', dbname, backup], { env: pgEnv(dest) });
  result.restoreSeconds = Number(((performance.now() - start) / 1000).toFixed(3));
  await mark('comparación de esquema y registros');
  targetPool = new Pool({ connectionString: dest.toString() });
  const schemaTarget = (await targetPool.query(schemaQuery)).rows;
  result.schemaEqual = JSON.stringify(schemaSource) === JSON.stringify(schemaTarget);
  const counts = {};
  for (const name of ['organizations','workshops','users','user_credentials','memberships','customers','motorcycles','products','repair_orders']) {
    const a = Number((await sourcePool.query(`SELECT count(*) AS n FROM public.${name}`)).rows[0].n);
    const b = Number((await targetPool.query(`SELECT count(*) AS n FROM public.${name}`)).rows[0].n);
    counts[name] = { source: a, restored: b };
  }
  result.recordCounts = counts;
  const events = (await targetPool.query('SELECT id FROM public.drp_events ORDER BY id')).rows.map(x => x.id);
  const sourceEvents = (await sourcePool.query('SELECT id FROM public.drp_events ORDER BY id')).rows.map(x => x.id);
  result.events = { includedRestored: events.includes('included'), postBackupLost: !events.includes('after_backup'), lostRecords: sourceEvents.filter(x => !events.includes(x)).length };
  if (!result.schemaEqual || Object.values(counts).some(x => x.source !== 1 || x.restored !== 1) || !result.events.includedRestored || !result.events.postBackupLost) throw new Error();
  await mark('comprobación de restricciones');
  const tests = [
    ['unique', "INSERT INTO public.users(full_name,username) SELECT 'DUPLICADO',username FROM public.users LIMIT 1", '23505'],
    ['foreignKey', "INSERT INTO public.workshops(organization_id,name) VALUES('00000000-0000-0000-0000-000000000000','INEXISTENTE')", '23503'],
    ['check', 'UPDATE public.products SET sale_price=-1', '23514'],
  ];
  result.integrity = {};
  for (const [name, query, code] of tests) {
    try { await targetPool.query(query); result.integrity[name] = false; }
    catch (error) { result.integrity[name] = error?.code === code; }
    if (!result.integrity[name]) throw new Error();
  }
  await mark('inicio de aplicación restaurada');
  const pooled = new URL(dest); pooled.hostname = pooled.hostname.replace('.', '-pooler.');
  await writeFile('.env.drp.runtime.local', `DATABASE_URL=${pooled.toString()}\n`, { mode: 0o600, flag: 'wx' });
  run('docker', ['compose', '-f', 'compose.drp.yaml', 'up', '-d', '--wait', 'app', 'nginx']);
  await mark('acceso y rutas funcionales');
  run('docker', ['compose', '-f', 'compose.drp.yaml', '--profile', 'verify', 'run', '--rm', 'verify', 'run', '/scripts/verify.js']);
  result.rtoSeconds = Number(((Date.now() - disaster) / 1000).toFixed(3));
  result.application = { login: true, functionalRoutes: ['/clientes','/inventario','/reparaciones'], syntheticCustomerVisible: true };
  result.status = 'completado';
  result.completedAt = new Date().toISOString();
  await save();
  console.log(`DRP completado. Resumen: ${outputDir}/${runId}-resumen.json`);
} catch {
  result.status = 'fallido'; result.failedStage = stage;
  try { await save(); } catch {}
  console.error(`DRP interrumpido en la fase: ${stage}. Se conservó el resumen parcial; revisa la configuración en privado.`);
  process.exitCode = 1;
} finally {
  if (sourcePool) await sourcePool.end().catch(() => {});
  if (targetPool) await targetPool.end().catch(() => {});
}
