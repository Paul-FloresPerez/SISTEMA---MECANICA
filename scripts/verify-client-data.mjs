import './lib/safe-errors.mjs';
// Execute after `npm run build`; inspect production browser chunks, not server files.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const markers = [
  'ZR-LUB-1050', 'ZR-FRN-320', 'ZR-TRN-520', 'ZR-FLT-204', 'ZR-ELC-889',
  'ZR-FRN-112', 'ZR-NEU-180', 'ZR-LUB-410', 'ZR-ELC-120', 'ZR-ACC-045',
  'Aceite Sintético Racing 10W-50', '193-8492011-0-45', 'Sofía Paredes',
];
let count = 0;
async function inspect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await inspect(path);
    else if (entry.name.endsWith('.js')) {
      const contents = await readFile(path, 'utf8');
      count++;
      for (const marker of markers) assert.ok(!contents.includes(marker), `Dato simulado encontrado en ${path}`);
      assert.ok(!/ingresos\s*:\s*3820\s*,\s*gastos\s*:\s*1940/.test(contents), `Serie simulada encontrada en ${path}`);
    }
  }
}
await inspect('.next/static');
assert.ok(count > 0, 'No se encontraron paquetes de producción');
console.log(`${count} paquetes JavaScript de producción revisados sin marcadores de datos simulados.`);
