# Zona Racing

Aplicación web en desarrollo para un taller de motocicletas. Presenta interfaces de reparaciones, ventas, inventario, compras, clientes y reportes.

## Estado

El repositorio incluye autenticación, un esquema PostgreSQL y migraciones con Drizzle. Según la documentación del proyecto, los módulos operativos todavía utilizan datos locales de demostración y su conexión a servicios de servidor está pendiente. Los gráficos mensuales también incluyen datos de ejemplo. La existencia de pantallas y tablas no implica que todos los flujos estén conectados o listos para producción.

## Tecnologías

Next.js, React, TypeScript, PostgreSQL, Drizzle ORM y Recharts.

## Arquitectura

Las rutas de Next.js organizan las pantallas del taller. El repositorio separa componentes, estado, datos de demostración y modelos en src/; incluye un esquema y migraciones Drizzle para PostgreSQL. La autenticación se verifica en el servidor, mientras la conexión de las operaciones del taller a la base sigue pendiente.

## Desarrollo local

Requiere Node.js 20.9 o superior y npm. Para la autenticación y el acceso a datos se necesita una base de desarrollo configurada; consulta [la guía de base de datos](docs/database-drizzle-neon.md) y [la guía de acceso](docs/autenticacion.md). El código usa DATABASE_URL para la aplicación y DATABASE_URL_UNPOOLED para Drizzle Kit. Mantén las conexiones y contraseñas fuera de Git.

~~~bash
npm install
npm run dev
~~~

La aplicación se sirve en http://localhost:3000. El acceso requiere configurar la base y crear un administrador conforme a la guía; no se incluyen credenciales. No se ha probado esta instalación de extremo a extremo. Las migraciones y scripts que escriben en la base deben revisarse y ejecutarse únicamente en un entorno de desarrollo aislado.

## Participación

Proyecto desarrollado por Paul Flores.
