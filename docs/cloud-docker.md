# ZONA RACING: contenedor para Servicios Cloud

Esta etapa crea una imagen multi-stage de Next.js `standalone` para Docker Desktop con Linux. No modifica el despliegue de Vercel. Las credenciales se suministran al iniciar el contenedor; `.dockerignore` limita el contexto a archivos de compilación y excluye archivos de entorno. La imagen usa Node 22 sobre Debian/glibc y ejecuta el servidor como usuario sin privilegios.

## 1. Configurar la rama Neon de demostración

Utiliza una rama Neon independiente de producción. En este proyecto se usa la rama `cloud` existente, que contiene una copia de datos: trátala como sensible y utiliza exclusivamente registros temporales y ficticios para las pruebas. `.env.cloud.local` debe contener `DATABASE_URL` con pooling y `DATABASE_URL_UNPOOLED` directa, ambas para la misma base de la rama `cloud`. No compartas el archivo, sus valores ni capturas de ellos. Para una instalación nueva puedes usar `docs/cloud-env.example` como plantilla, sin sobrescribir un archivo existente.

La verificación de esta etapa confirmó identidades de rama diferentes entre `cloud` y el entorno local original. La bitácora contiene las 12 fechas de migración del repositorio, sin migraciones posteriores pendientes; las huellas de las cuatro primeras difieren. Se compararon con una instalación limpia las columnas, restricciones, índices, disparadores, funciones y enums, y coincidieron. No se reaplicaron migraciones ni se modificó la bitácora. Antes de cualquier migración futura, investiga y concilia esas diferencias; no borres ni reinicialices la base para resolverlas.

Para la demostración emplea una cuenta autorizada de la rama `cloud`. El procedimiento de primer administrador descrito en `docs/autenticacion.md` es solo para una instalación vacía y no debe utilizarse para reemplazar cuentas existentes. No uses datos reales en capturas del informe.

## 2. Construir y arrancar en Docker Desktop

Activa Docker Desktop con contenedores Linux. La construcción no necesita acceso a Neon ni debe recibir credenciales:

```powershell
docker build -t zona-racing:cloud-final .
```

Prepara un archivo privado de ejecución que contenga **solo** `DATABASE_URL`; la conexión directa no es necesaria en el contenedor. El siguiente comando lee el archivo privado, interpreta correctamente valores entre comillas y crea el archivo de ejecución sin imprimir su contenido. Si ya existe, no lo sobrescribe:

```powershell
node scripts/cloud-runtime-env.mjs
docker run -d --name zr-cloud -p 127.0.0.1:3000:3000 --env-file .env.cloud.runtime.local zona-racing:cloud-final
```

Abre `http://localhost:3000`. El puerto publicado solo escucha en el equipo local. Para detener y eliminar **este contenedor**, ejecuta `docker rm -f zr-cloud`; no elimina la base Neon. Los archivos `.env.cloud.local` y `.env.cloud.runtime.local` están ignorados por Git y excluidos del contexto Docker. Protege el archivo de ejecución con permisos NTFS apropiados y elimínalo cuando ya no lo necesites. Trata también como sensible la configuración de contenedores: los administradores de Docker pueden consultar sus variables de ejecución. No publiques resultados de `docker inspect`, volcados ni logs sin revisarlos.

La cookie de producción es `Secure` y `__Host-`: para acceso remoto se requiere HTTPS correctamente configurado; `localhost` se usa únicamente como origen confiable de prueba. No expongas el contenedor directamente a Internet. El proxy inverso y TLS pertenecen a una etapa posterior.

## 3. Comprobar funcionamiento y salud

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/health
node scripts/cloud-smoke.mjs
docker inspect --format '{{.State.Health.Status}}' zr-cloud
```

La respuesta pública es únicamente `{"status":"ok"}` con `Cache-Control: no-store`. Es una prueba de **vida del proceso**, no garantiza acceso a Neon ni ejecuta consultas; nunca expone configuración, errores ni datos del taller. El chequeo de Docker usa este endpoint. Si se necesita disponibilidad de base para un orquestador, debe implementarse una comprobación separada y privada.

Con la cuenta de demostración, verifica inicio y cierre de sesión, crea un cliente de prueba y comprueba su persistencia tras reiniciar el contenedor. Verifica también una operación transaccional de inventario sobre productos de prueba. Ninguna de estas pruebas debe utilizar datos reales. `node scripts/cloud-smoke.mjs` solo comprueba salud, la página de login y la redirección de una ruta protegida: no sustituye estas pruebas con Neon.

## 4. Preparación para réplicas

Usa **la misma imagen ya construida** para todas las réplicas y la misma base Neon aislada. Next.js genera una clave interna de Server Actions por compilación y la incluye en la salida; utilizar el mismo artefacto mantiene esa clave y el identificador de compilación consistentes entre réplicas. Trata la imagen como privada. No reconstruyas una imagen diferente para cada réplica ni configures una clave real como argumento de Docker. Las sesiones y los bloqueos de operaciones están en PostgreSQL, no en memoria de cada contenedor.

Para una comprobación local sin balanceador:

```powershell
docker run -d --name zr-cloud-2 -p 127.0.0.1:3001:3000 --env-file .env.cloud.runtime.local zona-racing:cloud-final
$env:CLOUD_SMOKE_PORT = '3001'
node scripts/cloud-smoke.mjs
Remove-Item Env:CLOUD_SMOKE_PORT
docker rm -f zr-cloud-2
```

Las páginas autenticadas usan consultas dinámicas y no se ha configurado una caché compartida. Antes de añadir ISR, `use cache`, despliegues graduales o un balanceador, habrá que resolver coordinación de caché, invalidación y versiones entre réplicas; esta etapa no implementa esa infraestructura. Dimensiona el límite total de conexiones en Neon según el número de réplicas. Cada réplica crea su propio pool.

## 5. Evidencias para el informe

Captura, sin mostrar variables de entorno, cadenas de conexión, contraseñas, cookies ni información real:

1. La rama `cloud-final` y el commit utilizado; confirma que `main` y `develop` no cambiaron.
2. El resultado de `docker build` y la imagen en Docker Desktop, sin expandir su configuración sensible.
3. El contenedor en ejecución y su estado `healthy`; muestra únicamente el estado, no el contenido completo de `docker inspect`.
4. La respuesta mínima de `/api/health` y el resultado de `cloud-smoke.mjs`.
5. La pantalla de acceso y una operación con datos ficticios persistida tras reiniciar el contenedor; oculta cualquier dato que identifique una cuenta.
6. Dos contenedores de la misma imagen, en puertos locales distintos, y sus comprobaciones de salud.
7. Un esquema propio de la arquitectura: navegador → contenedor Next.js → rama Neon de demostración. Identifica la conexión con pooling y la conexión directa de administración sin mostrar direcciones.

Pendiente para etapas posteriores: proxy y HTTPS, balanceo, coordinación de caché si se utiliza, monitorización y pruebas de carga. La ejecución de dos réplicas locales no demuestra por sí sola alta disponibilidad ni un balanceador funcional.

Para la segunda etapa y su estado de validación, consulta [Compose y Nginx](cloud-compose.md).
