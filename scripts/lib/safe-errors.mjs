// Never print error objects: database drivers can attach credentials and environment data.
export function reportSafeFailure() {
  process.stderr.write('La operación falló. Revisa la configuración y la conectividad en un entorno privado.\n');
}

process.on('uncaughtException', () => {
  reportSafeFailure();
  process.exit(1);
});
process.on('unhandledRejection', () => {
  reportSafeFailure();
  process.exit(1);
});
