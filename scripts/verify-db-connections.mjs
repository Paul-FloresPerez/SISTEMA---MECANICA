import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import { neon, neonConfig, Pool } from '@neondatabase/serverless';
import ws from 'ws';

nextEnv.loadEnvConfig(process.cwd());
if (!process.env.DATABASE_URL || !process.env.DATABASE_URL_UNPOOLED) {
  console.error('Faltan las conexiones requeridas para la comprobación.');
  process.exitCode = 1;
} else {
  neonConfig.webSocketConstructor = ws;
  let pool;
  try {
    const query = neon(process.env.DATABASE_URL);
    await query`SELECT 1`;
    pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
    pool.on('error', () => console.error('Error de conexión durante la comprobación.'));
    await pool.query('SELECT 1');
    console.log('Conexiones con y sin pooling verificadas mediante consultas de solo lectura.');
  } catch {
    console.error('No se pudieron verificar las conexiones. Revisa la configuración en privado.');
    process.exitCode = 1;
  } finally {
    if (pool) await pool.end().catch(() => { process.exitCode = 1; });
  }
}
