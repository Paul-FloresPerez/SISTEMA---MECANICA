import './lib/safe-errors.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

// Keep the direct Neon connection out of the application container.
try {
  const values = parseEnv(await readFile('.env.cloud.local', 'utf8'));
  const url = new URL(values.DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname.endsWith('.neon.tech')) throw new Error('invalid');
  await writeFile('.env.cloud.runtime.local', `DATABASE_URL=${url.toString()}\n`, { flag: 'wx', mode: 0o600 });
  console.log('Archivo privado de ejecución preparado.');
} catch (error) {
  console.error(error?.code === 'EEXIST' ? 'El archivo de ejecución ya existe; revísalo de forma privada.' : 'No se pudo preparar el archivo de ejecución.');
  process.exitCode = 1;
}
