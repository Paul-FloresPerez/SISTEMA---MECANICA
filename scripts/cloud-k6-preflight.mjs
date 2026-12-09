import './lib/safe-errors.mjs';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { neon } from '@neondatabase/serverless';
import { spawnSync } from 'node:child_process';
try {
  const [cloud, runtime, monitor, local, account] = await Promise.all(['.env.cloud.local', '.env.cloud.runtime.local', '.env.cloud.monitor.local', '.env', '.env.k6.local'].map(async f => parseEnv(await readFile(f, 'utf8'))));
  const host = url => new URL(url).hostname.replace('-pooler.', '.');
  if (!cloud.DATABASE_URL || cloud.DATABASE_URL !== runtime.DATABASE_URL || monitor.DATA_SOURCE_NAME !== runtime.DATABASE_URL || host(cloud.DATABASE_URL) !== host(cloud.DATABASE_URL_UNPOOLED) || host(cloud.DATABASE_URL) === host(local.DATABASE_URL) || !host(cloud.DATABASE_URL).endsWith('.neon.tech') || !account.K6_USER || !account.K6_PASSWORD) throw new Error();
  await neon(cloud.DATABASE_URL)`SELECT 1`;
  const list = spawnSync('docker', ['compose', '-f', 'compose.cloud.yaml', 'ps', '-q', 'app'], { encoding: 'utf8', timeout: 10000 });
  const ids = (list.stdout || '').trim().split(/\s+/).filter(Boolean);
  if (list.status !== 0 || ids.length < 2 || ids.length > 3 || ids.some(id => !/^[a-f0-9]{12,64}$/.test(id))) throw new Error();
  for (const id of ids) {
    const match = spawnSync('docker', ['exec', '-i', id, 'node', '-e', "let expected='';process.stdin.setEncoding('utf8');process.stdin.on('data',x=>expected+=x);process.stdin.on('end',()=>process.exit(expected===process.env.DATABASE_URL?0:1))"], { input: runtime.DATABASE_URL, encoding: 'utf8', timeout: 10000 });
    if (match.status !== 0) throw new Error();
  }
  console.log('Preverificación cloud de solo lectura correcta; cuenta privada configurada.');
} catch { console.error('Preverificación fallida: comprueba en privado la rama cloud, la cuenta y los tres archivos de conexión.'); process.exitCode = 1; }
