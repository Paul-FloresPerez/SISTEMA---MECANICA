# Revisión de exposición de credenciales de Neon

## Hallazgo prioritario: error del controlador WebSocket

Un fallo de conexión emitido sin manejar por el pool de Neon terminó en la salida automática de Node. El objeto de error contenía un cliente con su configuración de conexión, incluida una credencial. La salida de la ejecución anterior debe considerarse comprometida aunque no se haya encontrado esa credencial en Git. Rotar la credencial, actualizar las variables locales y de Vercel y revisar los accesos a los registros externos correspondientes. Esta revisión no verifica por sí misma que la rotación haya ocurrido.

El pool de la aplicación registra un mensaje fijo para errores de conexión sin imprimir el objeto. Los scripts ejecutables instalan un manejador para excepciones y rechazos no controlados que emite un mensaje fijo y termina con error; los registros explícitos revisados ya no imprimen objetos o nombres de error arbitrarios. Las pruebas cubren excepciones, rechazos, emisores de eventos y conexiones inválidas con valores ficticios.

## Alcance y límites de la revisión

Se examinaron los archivos versionados, el historial alcanzable y 457 objetos Git locales de hasta 30 MB, los archivos de trabajo y los artefactos `.next`, además de los registros locales y temporales identificables de esta tarea. No se encontraron coincidencias con los valores configurados en archivos versionados o su historial. Los patrones genéricos detectados en artefactos generados correspondían a código o plantillas del controlador, sin coincidencias con los valores configurados. La búsqueda es heurística y no demuestra la ausencia de todos los secretos posibles.

La salida expuesta permanece en el contexto de la ejecución anterior; esta revisión no puede comprobar ni borrar copias de registros de terceros o de Vercel. No se verificaron registros remotos de Vercel ni la rotación efectiva de la credencial. Se recomienda restringir el acceso a esos registros y revisar los eventos de acceso de Neon.

La comprobación `node scripts/verify-db-connections.mjs` realiza consultas de solo lectura usando las conexiones configuradas y no ejecuta migraciones. Su éxito demuestra conectividad, no que la credencial anterior esté revocada.
