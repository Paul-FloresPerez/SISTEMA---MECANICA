# Pruebas de carga k6 de ZONA RACING

La rama Neon `cloud` fue creada nuevamente el 8 de diciembre de 2026 en el proyecto `mecanica-sistema`, a petición del usuario, con eliminación automática desactivada. Se clonaron esquema y datos de `production`, por lo que el contenido de esta rama debe tratarse como sensible. Las conexiones locales se actualizaron solo para `cloud`; se preservaron copias privadas de las anteriores. La tabla de migraciones no se modificó: se comprobó su número de entradas antes y después de preparar datos de prueba. El acceso de carga usa una cuenta de demostración con rol `mechanic` y una organización y taller propios que contienen cliente, motocicleta, producto y reparación ficticios. No se crearon ni modificaron registros en la rama de producción.

Los secretos de la cuenta se generaron localmente en `.env.k6.local`, ignorado por Git. También son privados `.env.cloud.local`, `.env.cloud.runtime.local`, `.env.cloud.monitor.local` y sus copias. No abrirlos en capturas ni compartirlos. Son visibles para quien tenga acceso al sistema y los administradores de Docker; protegerlos con permisos apropiados. La aplicación hace un inicio de sesión real por escenario: esto crea una sesión y actualiza el estado de autenticación en la rama cloud. Los usuarios virtuales comparten esa misma sesión; representan concurrencia, no cuentas distintas.

## Método

Para cada par de 2 o 3 réplicas y 5, 10 o 20 VU, k6 mantiene usuarios virtuales constantes durante 30 segundos. Cada iteración hace GET secuencial a `/api/health`, `/clientes`, `/inventario` y `/reparaciones`, con un segundo de espera entre iteraciones. No hay operaciones de escritura funcionales durante el escenario; la preparación de autenticación descrita arriba sí escribe una sesión. La prueba consulta exclusivamente el taller ficticio. Los cuerpos de lectura se descartan y no se exportan cookies, credenciales ni contenido de respuestas.

Antes de cada ejecución se comprueban la conexión cloud con `SELECT 1`, su separación respecto al endpoint local, la coincidencia entre archivos privados, las variables de conexión de cada réplica en ejecución y el estado de Prometheus, Loki, Nginx y PostgreSQL. Después del escalado se esperan 60 segundos de estabilización y se repiten las comprobaciones. La comparación de endpoints no sustituye la identificación manual de la rama en Neon. k6 sale al terminar; no es un servicio permanente.

Los archivos JSON guardan solo agregados en `test-results/k6`, excluido de Git. La media y p95 son los valores globales de k6 para las respuestas de las cuatro rutas medidas. La tasa de solicitudes es la calculada por k6 durante la ejecución. La cantidad de errores HTTP cuenta códigos >=400; la tasa de fallos incluye cualquier estado distinto de 200, incluidos redirecciones y fallos de conexión. Prometheus almacena las métricas k6 por intervalo de envío, etiquetadas por réplicas y VU; no promediar los p95 de intervalos para obtener el p95 global. La salida usa [Prometheus remote write de k6](https://grafana.com/docs/k6/latest/results-output/real-time/prometheus-remote-write/).

CPU y RAM son la suma de los cgroups de las réplicas de aplicación. Se consultan en Prometheus cada 10 segundos para la ventana que incluye inicio de sesión y cierre de k6; la CPU usa `rate` sobre un minuto, de modo que contiene parte del periodo de estabilización. El agregador exige datos y número esperado de réplicas saludables, exportadores accesibles y `pg_up=1` durante las muestras. Es una medición breve, con un único ensayo por combinación; no permite estimar variabilidad ni capacidad de producción.

## Ejecutar

Con la rama cloud identificada y los archivos privados preparados, desde la raíz del repositorio en PowerShell:

```powershell
node scripts/cloud-k6-preflight.mjs
pwsh -NoProfile -File scripts/cloud-k6-run.ps1 -Replicas 2 -Usuarios 5
pwsh -NoProfile -File scripts/cloud-k6-run.ps1 -Replicas 2 -Usuarios 10
pwsh -NoProfile -File scripts/cloud-k6-run.ps1 -Replicas 2 -Usuarios 20
pwsh -NoProfile -File scripts/cloud-k6-run.ps1 -Replicas 3 -Usuarios 5
pwsh -NoProfile -File scripts/cloud-k6-run.ps1 -Replicas 3 -Usuarios 10
pwsh -NoProfile -File scripts/cloud-k6-run.ps1 -Replicas 3 -Usuarios 20
```

Cada comando se detiene si falla la precomprobación, la estabilización, k6 o la recolección de recursos. El resumen incluye un identificador temporal y no se debe presentar como completo si falta `cpu_cores` o `memory_bytes`. Para seleccionar la ejecución más reciente de cada combinación y generar una tabla sin sobrescribir una existente:

```powershell
$archivos = foreach ($replicas in 2,3) {
  foreach ($usuarios in 5,10,20) {
    $f = Get-ChildItem test-results/k6 -Filter "r$replicas-v$usuarios-*.json" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $f) { throw 'Falta un escenario.' }
    "test-results/k6/$($f.Name)"
  }
}
node scripts/cloud-k6-table.mjs @archivos
Get-Content test-results/k6/comparacion.md
```

El generador rechaza filas incompletas y no sobrescribe `comparacion.md`. Para repetirlo, conserva o renombra la tabla anterior antes de generar otra. Las métricas Prometheus se retienen como máximo siete días o 500 MB; captura las gráficas mientras estén disponibles. En Grafana cambia el intervalo temporal para cada ensayo; las etiquetas indican réplicas y VU.

## Balanceador y continuidad

El 1 de diciembre se observaron 18 HTTP 502 tras recrear simultáneamente las tres réplicas; la actualización por DNS de los destinos no evitó esa ventana sin backends. El 8 de diciembre, una prueba de escalado 3→2→3 sin recreación forzada registró 59 HTTP 200 y una petición sin respuesta HTTP (`000`) en 60 sondas; no se observó ningún 502 y la causa de `000` no se identificó.

Para apuntar la aplicación a la nueva rama se añadieron temporalmente dos réplicas de transición con el alias interno `app`. Tras comprobar cinco backends y salud de las temporales, se recrearon las tres réplicas originales; 80 de 80 sondas de `/api/health` respondieron 200 durante esa operación. Las dos réplicas temporales se retiraron cuando las originales estuvieron saludables. Esto demuestra continuidad del endpoint de salud durante esa muestra, no continuidad autenticada bajo cualquier fallo. `compose.cloud.transition.yaml` conserva la configuración de transición; no usar `--remove-orphans`.

La secuencia de transición utilizada fue la siguiente. Solo debe ejecutarse si es necesario recrear las aplicaciones; antes de continuar hay que esperar los dos temporales `healthy` y comprobar que Nginx ve cinco destinos. Después de recrear las originales, esperar tres aplicaciones `healthy` y comprobar su conexión privada antes de retirar los temporales:

```powershell
docker compose -f compose.cloud.yaml -f compose.cloud.transition.yaml --profile transition up -d --no-deps --scale app-transition=2 app-transition
docker compose -f compose.cloud.yaml -f compose.cloud.transition.yaml --profile transition ps
1..40 | ForEach-Object { curl.exe -ksS --max-time 3 -o NUL -w '%{http_code} ' -D - https://127.0.0.1:8443/api/health | Select-String 'X-ZR-Upstream|^[0-9]{3}' } | Group-Object | Select-Object Name,Count
docker compose -f compose.cloud.yaml up -d --no-deps --scale app=3 app
docker compose -f compose.cloud.yaml ps app
node scripts/cloud-k6-preflight.mjs
docker compose -f compose.cloud.yaml -f compose.cloud.transition.yaml --profile transition up -d --no-deps --scale app-transition=0 app-transition
```
Con la cuenta de demostración se verificó por separado una misma sesión en las tres réplicas, con 18 solicitudes de lectura a clientes, inventario y reparaciones y todos los estados esperados. El 9 de diciembre se completó una parada controlada con tráfico y sesión autenticada; los resultados están en [cloud-fault.md](cloud-fault.md).

## Capturas para el informe

1. `docker compose -f compose.cloud.yaml ps`, con Nginx, las réplicas y los servicios de monitoreo; muestra los estados, no las variables.
2. http://localhost:9090/targets, con los objetivos de réplicas y la sonda HTTP; en Grafana mostrar por separado `pg_up=1` y salud del proceso.
3. http://localhost:3002/d/zona-racing-k6/zona-racing-pruebas-k6, con solicitudes/s, errores, latencia media y p95 por intervalo, CPU y RAM para cada par. Ajustar el intervalo temporal de Grafana.
4. La tabla comparativa global y los comandos de cada ejecución; identificar los 60 segundos de estabilización, los 30 segundos de carga y el tamaño del conjunto ficticio.
5. Los resultados de las sondas de continuidad y la limitación de la solicitud `000`, sin capturar registros generales, contraseñas, cookies, cadenas de conexión ni datos reales.

La documentación de los resultados reales se encuentra en `docs/cloud-k6-results.md`. La cuenta de demostración y los datos ficticios persisten en la rama cloud; planificar su gestión posterior sin borrar datos ajenos.

Para el ensayo de tolerancia a fallos y su estado actual, consulta [cloud-fault.md](cloud-fault.md).
