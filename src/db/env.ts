import 'server-only';

function requiredServerEnv(name: 'DATABASE_URL'): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required server environment variable: ${name}`);
  }

  try {
    const parsed = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname) throw new Error();
  } catch {
    throw new Error('Configuración de conexión de base de datos inválida.');
  }
  return value;
}

export const databaseUrl = requiredServerEnv('DATABASE_URL');
