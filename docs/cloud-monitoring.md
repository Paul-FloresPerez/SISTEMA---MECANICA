# Monitoreo académico de ZONA RACING

Arquitectura local: Prometheus descubre cada réplica por DNS de Docker y obtiene sus métricas internas; Blackbox consulta HTTPS a través de Nginx; postgres-exporter verifica la conexión a Neon; Grafana consulta Prometheus y Loki. El monitor integrado en cada contenedor arranca la misma imagen existente y lee exclusivamente su cgroup y `/app`. No se monta el socket Docker ni se recopilan métricas de otros proyectos. La red `monitoring` es interna; solo Grafana y Prometheus se publican en loopback. La aplicación conserva su salida a Neon por la red `egress`.

Grafana es de lectura anónima en localhost para la demostración; Prometheus tampoco exige contraseña. No publicar sus puertos fuera del equipo. Las herramientas y los archivos de entorno contienen o pueden consultar información privada: no compartirlos ni capturar la configuración completa. Las imágenes están fijadas por versión. Requiere Docker Desktop Linux con cgroup v2, PowerShell 7 para generar el certificado y la imagen `zona-racing:cloud-final` ya construida.

## Preparar y arrancar

Desde la raíz del proyecto, con Docker Desktop activo y `.env.cloud.local` apuntando a la rama Neon `cloud`:

```powershell
node scripts/cloud-runtime-env.mjs    # solo si no existe .env.cloud.runtime.local
pwsh -NoProfile -File scripts/cloud-tls.ps1  # solo si no existe .cloud-tls
node scripts/cloud-monitor-env.mjs    # solo si no existe .env.cloud.monitor.local
docker compose -f compose.cloud.yaml config --quiet
docker compose -f compose.cloud.yaml up -d --scale app=2
docker compose -f compose.cloud.yaml ps
```

El último generador copia la URL con pooling al archivo privado del exportador sin imprimirla y no sobrescribe archivos existentes. Si se rota la credencial, actualizar el archivo de ejecución y regenerar de forma privada el archivo del exportador; proteger ambos con permisos adecuados. La conexión se realiza en modo consulta de disponibilidad y no ejecuta migraciones. El dashboard JSON está aprovisionado automáticamente; se puede regenerar con `node scripts/build-cloud-dashboard.mjs`.

URLs locales:

- Grafana: http://localhost:3002/d/zona-racing-cloud/zona-racing-servicios-cloud
- Prometheus, objetivos: http://localhost:9090/targets
- Aplicación: https://localhost:8443/login ; el certificado autofirmado produce un aviso de navegador.
- Salud HTTP: https://localhost:8443/api/health

## Qué significan las mediciones

- CPU: tasa de `cpu.stat` del cgroup, en núcleos consumidos por contenedor (aplicación y monitor), no porcentaje del equipo. La gráfica necesita al menos dos muestras.
- RAM: `memory.current` del cgroup y `memory.max`, en bytes, por réplica.
- Almacenamiento: tamaño y espacio disponible del filesystem que contiene `/app`, a través de `statfs`. Las réplicas pueden mostrar el mismo valor porque comparten el filesystem de Docker; no es consumo individual de cada contenedor ni espacio de Neon.
- Salud de proceso: respuesta HTTP local de `/api/health` de cada réplica (`zr_process_healthy`). `up{job="replicas"}` indica si Prometheus pudo leer su exportador. El descubrimiento DNS elimina réplicas detenidas, por lo que su serie puede desaparecer; el contador indica las descubiertas y accesibles, no el número deseado declarado.
- Disponibilidad y latencia: `probe_success` y `probe_duration_seconds` miden la petición HTTPS de Blackbox a Nginx y la aplicación, no todas las rutas. Como el certificado es local y autofirmado, la sonda no valida su cadena ni nombre; no usar esta configuración para producción.
- PostgreSQL: `pg_up` es la disponibilidad de la conexión Neon observada por postgres-exporter. `up{job="postgres"}` es la accesibilidad del exportador y puede valer 1 aunque `pg_up` sea 0. Una respuesta saludable del proceso no garantiza conexión a PostgreSQL. No se realiza una prueba de desconexión de Neon en esta ejecución.

Prometheus guarda hasta siete días o 500 MB de datos, lo que se alcance primero. Grafana y Loki usan configuración aprovisionada y no requieren editarse en la interfaz. Loki almacena datos en un tmpfs de hasta 128 MB: los eventos se pierden al recrear o reiniciar Loki, independientemente del límite temporal de 24 horas.

## Logs seguros

Solo se envían a Loki mensajes constantes del monitor: `proceso saludable`, `proceso no disponible`, `proceso detenido` y `detención solicitada`, identificados con el ID efímero de la réplica. Se reintenta el envío y se emite periódicamente el estado. No se recolectan stdout/stderr de Next.js, Nginx, Docker o postgres-exporter; no incluye peticiones, variables, errores originales, cookies ni credenciales. Por ello estos eventos **no sustituyen logs de aplicación**. No incluir mensajes arbitrarios ni conectar logs generales sin un tratamiento específico de datos sensibles. Para consultarlos, desplázate al panel de eventos del dashboard o usa Explore con la fuente Loki y la consulta:

```logql
{service="zona-racing",source="monitor"}
```

## Verificar y capturar

Permite 20–40 segundos para descubrimiento y muestras; tras recrear Loki, espera sus eventos. Desde PowerShell:

```powershell
docker compose -f compose.cloud.yaml up -d --no-deps --scale app=2 app
node scripts/cloud-monitor-check.mjs 2
docker compose -f compose.cloud.yaml ps
```

Captura los dos objetivos de `replicas` en Prometheus, las curvas de CPU y RAM, los paneles de disco, salud HTTP, latencia, PostgreSQL y eventos en Grafana. Luego:

```powershell
docker compose -f compose.cloud.yaml up -d --no-deps --scale app=3 app
node scripts/cloud-monitor-check.mjs 3
docker compose -f compose.cloud.yaml ps
1..18 | ForEach-Object { curl.exe -ksS --max-time 5 -o NUL -w '%{http_code} ' -D - https://127.0.0.1:8443/api/health | Select-String 'X-ZR-Upstream|^[0-9]{3}' } | Group-Object | Select-Object Name,Count
```

Captura tres objetivos, tres series y el reparto de Nginx. Si el chequeo se ejecuta antes de la siguiente muestra puede fallar temporalmente: espera y repítelo. La salida solo informa de comprobaciones, nunca de valores sensibles. La consulta de eventos comprueba mensajes permitidos para las réplicas descubiertas. No fotografiar terminales que muestren variables, cookies, valores de conexión o logs generales.

## Resultados reales (1 de diciembre de 2026, Lima)

- Con dos y tres réplicas se comprobaron CPU, memoria, filesystem, salud de proceso, sonda HTTPS, latencia, `pg_up`, el dashboard de 12 paneles y mensajes permitidos correspondientes a las réplicas.
- En una muestra con tres réplicas se observaron aproximadamente 0,0325 / 0,0346 / 0,0324 núcleos, 61,0 / 61,1 / 61,0 MB de memoria, `pg_up=1`, tres procesos saludables y latencia HTTPS de 0,0068 s. Son valores puntuales, no una prueba de carga.
- Después de recrear simultáneamente las tres aplicaciones se observaron 18 respuestas 502 durante la actualización del DNS de Nginx; en la siguiente medición hubo 18 respuestas 200, seis por réplica. La recreación simultánea puede interrumpir el servicio; no se demuestra alta disponibilidad continua.
- Pasaron las 14 pruebas existentes, la comprobación de tipos, la compilación y `nginx -t`. Las pruebas pendientes de sesión autenticada y caída/recuperación de la etapa anterior siguen pendientes.

Para la prueba de carga y sus resultados, consulta [Pruebas k6](cloud-k6.md).
