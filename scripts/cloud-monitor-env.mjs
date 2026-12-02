import './lib/safe-errors.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
try {
  const { DATABASE_URL } = parseEnv(await readFile('.env.cloud.runtime.local', 'utf8'));
  const url = new URL(DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname.endsWith('.neon.tech')) throw new Error();
  await writeFile('.env.cloud.monitor.local', `DATA_SOURCE_NAME=${url.toString()}\n`, { flag: 'wx', mode: 0o600 });
  console.log('Archivo privado del exportador de PostgreSQL creado.');
} catch (error) {
  console.error(error?.code === 'EEXIST' ? 'El archivo privado de monitoreo ya existe; verifícalo en privado.' : 'No se pudo preparar el archivo privado de monitoreo.');
  process.exitCode = 1;
}
