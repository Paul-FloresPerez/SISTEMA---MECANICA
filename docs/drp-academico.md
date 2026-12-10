# Ensayo académico de recuperación ante desastres

Este ensayo usa únicamente datos ficticios. No es un respaldo de producción ni de la rama cloud y no demuestra la recuperación de sus datos. El respaldo contiene una credencial de demostración en forma de hash y por ello se trata como sensible: queda en `test-results/drp/`, ignorado por Git. Las conexiones y la contraseña generada también quedan en archivos `.env.drp.*.local`, ignorados por Git. No se deben mostrar esos archivos, el respaldo, las cadenas de conexión ni los registros de clientes de base de datos en capturas o commits.

## Entorno y salvaguardas

La aplicación existente utiliza el transporte HTTP/WebSocket de Neon; por ello se creó una rama Neon independiente, `drp-academico-20261209`, a partir del **esquema solamente** de `cloud`, sin copiar sus registros. Neon indicó caducidad el **16 de diciembre de 2026 a las 22:19, hora de Lima**. La comprobación inicial consultó las 33 tablas de aplicación y exigió que estuvieran vacías. El script compara el endpoint con los de `cloud` y producción y se detiene si coinciden. El origen es la base de la rama académica; el destino es una base nueva `drp_restore_<identificador>` en esa misma rama. Se usa `CREATE DATABASE` sin eliminar ni reemplazar una base existente. No se aplican migraciones.

El proyecto Compose `zona-racing-drp` es independiente de `zona-racing-cloud`. Inicia la misma imagen de la aplicación, con su base restaurada, y un Nginx local en el puerto 9443. Los contenedores originales y los resultados k6 anteriores no se recrean ni se eliminan. La rama de prueba y sus datos dejarán de estar disponibles cuando Neon la elimine; el resumen local seguirá disponible. No es almacenamiento de respaldos a largo plazo.

El proxy DRP transmite el `Host` público original, incluido el puerto 9443, para que Next.js pueda contrastarlo con `Origin`. Además traduce la cookie de sesión del proxy a `__Host-zr_drp_session`; la aplicación sigue utilizando internamente su nombre original. Así una sesión de `localhost:8443` no se confunde con una de `localhost:9443`, ya que las cookies no se aíslan por puerto. El proxy DRP solo reenvía la cookie de sesión necesaria para esta aplicación; si se agregan nuevas cookies o varias cabeceras `Set-Cookie`, habrá que revisar esa traducción. Este aislamiento no altera la configuración del proxy cloud.

## Procedimiento reproducible

Requisitos: Docker Desktop, imagen `zona-racing:cloud-final`, certificado local existente en `.cloud-tls`, Node.js con dependencias instaladas y herramientas de cliente PostgreSQL 18 en `C:\Program Files\PostgreSQL\18\bin`. También se requiere que `.env.cloud.local` y `.env` existan para verificar que los endpoints sean distintos; no se imprimen sus valores. `DRP_PG_BIN` permite usar otro directorio que contenga las herramientas PostgreSQL 18.

1. En Neon, crear una rama nueva con padre `cloud` y seleccionar **Branch schema only**; confirmar explícitamente que no se copian datos. Identificar en **Computes** el identificador `ep-...` de esa nueva rama. No utilizar el identificador de `cloud` ni de producción. La rama necesita permiso para crear bases y acceso de red; seleccionar una caducidad adecuada.
2. Para una repetición, conservar los archivos privados anteriores fuera de Git moviéndolos a un directorio privado diferente, sin sobrescribirlos. El script se niega a sobrescribirlos. No reutilizar una rama con tablas pobladas: crear otra rama solo-esquema. La ejecución original permanece documentada más abajo.
3. En PowerShell, desde la raíz del proyecto, sustituir el identificador de ejemplo por el de la rama nueva:

```powershell
Set-Location 'C:\Users\alexi\OneDrive\Escritorio\PaulDev\zona-racing'
node scripts/drp-preflight.mjs ep-identificador-de-la-rama-nueva
if ($LASTEXITCODE -ne 0) { throw 'La precomprobación falló; no iniciar el ensayo.' }
node scripts/drp-run.mjs
```

La precomprobación verifica conectividad y tablas vacías en modo de solo lectura antes de preparar la configuración privada. La ejecución carga registros ficticios, ejecuta `pg_dump --format=custom --no-owner --no-privileges`, agrega un evento ficticio posterior al respaldo, crea una base vacía y ejecuta `pg_restore --exit-on-error --no-owner --no-privileges`. Después compara columnas, restricciones e índices, verifica los registros y prueba restricciones única, de clave foránea y `CHECK`. Finalmente inicia la aplicación aislada, autentica la cuenta ficticia y comprueba las rutas y el cliente restaurado. Si falla, conserva un resumen parcial con la fase fallida; no lo presenta como éxito.

Los archivos se guardan con un identificador por ejecución y no se sobrescriben:

```powershell
Get-ChildItem test-results\drp\*-resumen.json
Get-Content test-results\drp\<identificador>-resumen.json
node scripts/drp-evidence.mjs <identificador>
Get-Content test-results\drp\<identificador>-validacion.json
docker compose -f compose.drp.yaml ps
docker compose -f compose.cloud.yaml ps
docker compose -f compose.drp.yaml --profile verify run --rm verify run --quiet /scripts/browser-regression.js
```

La última orden comprueba el acceso por el puerto publicado, que una cookie cloud ficticia no autentique DRP ni sea sobrescrita y que se muestre el cliente ficticio restaurado. La prueba utiliza Docker Desktop y `host.docker.internal` y no muestra las credenciales. Para aplicar únicamente cambios en el proxy DRP existente, se puede comprobar y recargar sin recrear bases ni aplicaciones:

```powershell
docker compose -f compose.drp.yaml exec -T nginx nginx -t
if ($LASTEXITCODE -ne 0) { throw 'Configuración Nginx inválida; no recargar.' }
docker compose -f compose.drp.yaml exec -T nginx nginx -s reload
```

La validación adicional es de solo lectura y compara los eventos en ambas bases. Para evitar sobrescribir evidencias, solo puede crear una vez su archivo de validación por ejecución. `drp-run.mjs` también registra los resultados sin mostrar credenciales ni errores originales de PostgreSQL. La ejecución requiere una rama nueva por ensayo: no intentar reiniciar el guion sobre una rama poblada o un destino parcialmente restaurado.

## Resultado real: 9 de diciembre de 2026, hora de Lima

Ejecución `20261210032247337b16`, inicio 22:22:47 y final 22:24:36. Resultados originales en `test-results/drp/20261210032247337b16-resumen.json`; la validación posterior se conservó por separado en `test-results/drp/20261210032247337b16-validacion.json`.

| Indicador | Resultado observado |
| --- | --- |
| Tablas vacías comprobadas inicialmente | 33 |
| `pg_dump` en formato custom | 18,983 s |
| `pg_restore` | 61,867 s |
| RTO del escenario | 81,003 s |
| RPO observado mediante las marcas temporales | 20,646 s |
| Eventos ficticios de control antes / restaurados | 2 / 1 |
| Pérdida observada | 1 evento ficticio escrito después del respaldo |
| Esquema comparado | Columnas, restricciones e índices coinciden |
| Integridad | Rechazo de duplicado, clave foránea inexistente y valor contrario a `CHECK` |
| Aplicación | Acceso correcto; `/clientes`, `/inventario` y `/reparaciones` HTTP 200; cliente ficticio visible |

La organización, taller, usuario, credencial, membresía, cliente, motocicleta, producto y orden de reparación se verificaron con 1 registro de origen y 1 restaurado por tabla. Las pruebas de restricciones esperaban respectivamente SQLSTATE `23505`, `23503` y `23514`.

El RTO mide desde la declaración de falla posterior al evento no respaldado hasta completar el acceso y las tres consultas funcionales; incluye crear la base, restaurar, verificar e iniciar contenedores. No mide detección automática ni recuperación de infraestructura o DNS. El RPO observado se calculó entre la marca del último evento restaurado registrada por PostgreSQL y la hora del fallo registrada por el equipo; depende de la sincronización de ambos relojes. El resumen original contiene un cálculo preliminar de 19,657 s desde un punto posterior a la escritura del evento; la validación separada de 20,646 s usa la marca real del evento y es la cifra que corresponde al informe. Un único ensayo con datos pequeños y Neon remoto no establece garantías, objetivos contractuales, periodicidad de respaldos, pérdida máxima real ni capacidad de recuperación de producción. El formato custom no respalda roles globales, configuración de Neon, archivos externos ni secretos; se usaron `--no-owner` y `--no-privileges`.

## Capturas para el informe

1. En la consola Neon, la rama `drp-academico-20261209` y su relación con `cloud`; evitar abrir la ventana de conexión o mostrar datos de acceso. La selección de solo esquema se comprueba al crear otra rama; el resumen existente muestra la verificación de tablas vacías.
2. En PowerShell, `Get-Content test-results\drp\20261210032247337b16-resumen.json` y `Get-Content test-results\drp\20261210032247337b16-validacion.json`, mostrando tiempos, conteos, restricciones, RPO y pérdida.
3. `docker compose -f compose.drp.yaml ps` y `docker compose -f compose.cloud.yaml ps`, mostrando ambos entornos operativos.
4. Abrir [la aplicación restaurada](https://localhost:9443). Para entrar, abrir en privado `.env.drp.verify.local` con un editor local y usar la cuenta ficticia; no fotografiar ni compartir el archivo ni las credenciales. Mostrar la página de clientes con `CLIENTE DRP FICTICIO` y, si se desea, las páginas de inventario y reparaciones. El certificado es local y puede requerir aceptación manual del navegador.
5. Como contexto de la infraestructura previa, [Grafana](http://localhost:3002) y [Prometheus](http://localhost:9090) siguen disponibles. Sus métricas históricas corresponden al entorno cloud y no deben presentarse como mediciones del respaldo DRP.
