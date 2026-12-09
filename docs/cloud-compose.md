# Segunda etapa: Compose y Nginx (validación parcial)

Estado: infraestructura iniciada y comprobada en local. El 8 de diciembre se verificó una misma sesión de demostración a través de tres réplicas; la caída y recuperación con sesión sigue pendiente. Consulta [Pruebas k6](cloud-k6.md).

Arquitectura: navegador → Nginx (HTTPS local) → réplicas Next.js → Neon cloud. `backend` es una red interna compartida por Nginx y las aplicaciones; `egress` permite a las aplicaciones contactar Neon; `ingress` permite publicar solo Nginx en localhost. Las aplicaciones no publican puertos. No se implementa caché compartida: mantener páginas autenticadas dinámicas y usar la misma imagen para todas las réplicas, por su clave de Server Actions y build ID. Cada réplica usa su propio pool de conexiones. Nginx usa DNS de Docker con actualización periódica y reintenta errores de conexión; no sustituye una comprobación activa de Neon. El healthcheck es de vida, no de base de datos. Las sesiones se almacenan en PostgreSQL; esto no demuestra por sí solo continuidad real durante una caída.

Nginx usa un certificado autofirmado local, sin instalar una CA de confianza. El navegador mostrará un aviso; el certificado privado y el archivo de entorno permanecen fuera de Git. Los administradores de Docker pueden leer las variables del contenedor. El encabezado `X-ZR-Upstream` muestra la dirección interna elegida para facilitar evidencias locales. No exponer este entorno a Internet. Los logs de acceso de Nginx están desactivados.

## Inicio en PowerShell 7

Desde la raíz del repositorio, con Docker Desktop activo y la imagen previa disponible:

```powershell
node scripts/cloud-runtime-env.mjs # solo si no existe .env.cloud.runtime.local
pwsh -NoProfile -File scripts/cloud-tls.ps1 # solo si no existe .cloud-tls
docker compose -f compose.cloud.yaml config --quiet
docker compose -f compose.cloud.yaml up -d --scale app=2
docker compose -f compose.cloud.yaml ps
```

El generador no sobrescribe archivos TLS existentes. Acceso: https://localhost:8443/login ; http://localhost:8080 redirige a HTTPS. Para escalar y volver a dos:

```powershell
docker compose -f compose.cloud.yaml up -d --scale app=3
docker compose -f compose.cloud.yaml ps
docker compose -f compose.cloud.yaml up -d --scale app=2
```

El cambio de escala puede recrear Nginx y provocar una interrupción breve. Docker Compose no garantiza alta disponibilidad del balanceador único. No se eliminan contenedores ni redes de otros proyectos.

## Evidencias de balanceo y estado

En PowerShell, este comando envía 18 peticiones sin credenciales y muestra solo códigos y destinos internos; `-k` se limita al certificado local autofirmado:

```powershell
1..18 | ForEach-Object { curl.exe -ksS --max-time 4 -o NUL -w '%{http_code} ' -D - https://127.0.0.1:8443/api/health | Select-String 'X-ZR-Upstream|^200' } | Group-Object | Select-Object Name,Count
docker compose -f compose.cloud.yaml ps
docker compose -f compose.cloud.yaml exec -T nginx nginx -t
curl.exe -ksS https://127.0.0.1:8443/api/health
```

Capturar los estados `healthy`, la distribución con dos y tres réplicas, el certificado local y la página de acceso sin datos reales. No capturar configuración de contenedores, variables, cookies, contraseñas ni registros sensibles. Los resultados pueden diferir en ejecuciones posteriores.

## Pruebas pendientes de autenticación y caída

Con una cuenta de demostración autorizada de la rama cloud, iniciar sesión en HTTPS. Repetir accesos a una página protegida verificando que permanezca autenticada mientras `X-ZR-Upstream` muestra distintas réplicas; no mostrar la cookie ni datos reales. Tras el inicio de sesión, probar la caída de la tercera réplica, registrar códigos y destinos antes, durante y después, y comprobar que la sesión sigue activa. Comandos para la réplica de este proyecto (una parada manual no activa la política de reinicio):

```powershell
docker stop zona-racing-cloud-app-3
1..18 | ForEach-Object { curl.exe -ksS --max-time 4 -o NUL -w '%{http_code} ' -D - https://127.0.0.1:8443/api/health | Select-String 'X-ZR-Upstream|^[0-9]{3}' } | Group-Object | Select-Object Name,Count
docker start zona-racing-cloud-app-3
docker compose -f compose.cloud.yaml ps
```

Esperar a `healthy`, repetir el reparto y comprobar sesión. Para demostrar reinicio automático se necesita además una caída del proceso distinta de `docker stop`; registrarla por separado. La prueba controlada de caída y recuperación sigue pendiente. La sesión entre las tres réplicas se verificó el 8 de diciembre; consulta [Pruebas k6](cloud-k6.md).

## Resultados observados el 1 de diciembre de 2026 (Lima)

- Compose validó la configuración y `nginx -t` pasó. Tres aplicaciones y Nginx aparecieron `healthy`.
- Dos réplicas: 12 respuestas HTTP 200, repartidas 6 y 6. Tres réplicas: 18 respuestas HTTP 200, repartidas 6, 6 y 6.
- `/login`: 200; ruta protegida sin sesión: 307; HTTP: 308. Consulta `SELECT 1` de solo lectura a la conexión cloud con pooling: correcta; el archivo de ejecución coincide con el archivo cloud.
- `npm test`: 14 pruebas aprobadas; `npm run lint` y `npm run build`: correctos.
- La ejecución de `docker stop` fue rechazada por la política de la plataforma, antes de ejecutar el comando. No hay resultados reales de caída o recuperación. No se verificó una sesión autenticada entre réplicas.

Para la etapa de monitoreo y sus limitaciones, consulta [Monitoreo académico](cloud-monitoring.md).
