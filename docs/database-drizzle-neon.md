# Propuesta de base de datos: Zona Racing

## Alcance y decisiones

Esta propuesta transforma el estado local actual (clientes, motos, reparaciones, inventario, ventas, compras, gastos y configuración) en PostgreSQL con Drizzle ORM. La estructura se encuentra implementada en `src/db/schema.ts`, los clientes de servidor en `src/db/client.ts` y las migraciones se versionan en `drizzle/`. Las migraciones iniciales se aplicaron a la base Neon de desarrollo autorizada y se verificaron con pruebas PostgreSQL transaccionales cuyos datos fueron revertidos.

La primera instalación tendrá una organización y un taller. Sin embargo, las claves y las restricciones se diseñan desde el inicio para aislar negocios futuros (`organization_id`) y, después, permitir varios locales por negocio (`workshop_id`). Ninguna tabla de negocio debe depender implícitamente de un único taller global.

Principios:

- UUID para claves públicas y `timestamptz` en UTC para auditoría.
- `numeric(14,2)` para dinero en soles; nunca `float`.
- El precio final de una reparación puede ser `NULL`: pendiente de cotizar no equivale a S/ 0.00.
- Las cantidades de inventario se registran en un libro de movimientos inmutable; no se editan saldos históricos.
- Los importes, nombres y costos que llegan a un comprobante se guardan como *snapshot* para preservar la rentabilidad aunque luego cambie el catálogo.
- Toda escritura que afecte dinero, inventario y estado se realiza en una única transacción PostgreSQL.

## Conexiones Neon verificadas

El proyecto contiene, sin exponer sus valores, estas variables locales ignoradas por Git:

| Variable | Uso propuesto | No usar para |
| --- | --- | --- |
| `DATABASE_URL` | Tráfico de la aplicación Next.js, tanto consultas como transacciones operativas. Debe ser la URL con pooling. | Migraciones, `pg_dump`, replicación o cualquier operación administrativa que requiera conexión directa. |
| `DATABASE_URL_UNPOOLED` | Drizzle Kit y tareas administrativas puntuales: generar/aplicar migraciones, recuperación o mantenimiento. Debe ser la URL directa. | Tráfico normal serverless de Vercel. |

Neon recomienda el pooler para cargas serverless y conexiones por solicitud; su pool funciona en modo transaccional. Para migraciones y operaciones con estado de sesión se debe utilizar la conexión directa. Véase la documentación de [pooling de Neon](https://neon.com/docs/connect/connection-pooling) y la guía oficial de [Drizzle con Neon](https://orm.drizzle.team/docs/connect-neon).

Cuando se implemente:

```text
src/db/env.ts                -> valida DATABASE_URL sólo en el servidor
src/db/client.ts             -> dbQuery (HTTP) + dbTx (WebSocket)
src/db/schema.ts             -> tablas, enums y relaciones mediante claves foráneas de Drizzle
drizzle.config.ts            -> DATABASE_URL_UNPOOLED (Drizzle Kit)
drizzle/                     -> SQL generado y snapshots, versionados
```

### Controlador Neon: consultas y transacciones interactivas

Se utilizarán dos clientes de aplicación sobre la misma URL con pooling, con responsabilidades explícitas:

| Cliente futuro | Driver Drizzle | Uso |
| --- | --- | --- |
| `dbQuery` | `drizzle-orm/neon-http` | Lecturas, listados, reportes y escrituras simples de una sentencia. El HTTP driver es rápido para solicitudes independientes y *batch* atómico. |
| `dbTx` | `drizzle-orm/neon-serverless` con `Pool` de `@neondatabase/serverless` | Flujos interactivos `db.transaction(async (tx) => …)`: bloquear stock, emitir código, escribir varias tablas, validar pagos y confirmar/anular documentos. |

El segundo cliente es obligatorio para las operaciones críticas. El driver HTTP no mantiene sesión para una transacción interactiva; el driver WebSocket sí la mantiene. En el runtime Node de Vercel se configurará el constructor WebSocket con `ws` (y `bufferutil` si corresponde), tal como indica Drizzle. Las mutaciones que usan `dbTx` deben ejecutarse en runtime Node, no depender de estado global del proceso y liberar/administrar el pool conforme al ciclo de vida serverless.

Ejemplo **ilustrativo, no implementado**:

```ts
// src/db/transaction-client.ts — futuro
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export const dbTx = drizzle({ client: pool, schema });

await dbTx.transaction(async (tx) => {
  // secuencia, saldo, movimientos y documento: todo confirma o revierte junto
}, { isolationLevel: 'serializable', accessMode: 'read write' });
```

Los flujos de escritura críticos usarán `serializable` y reintentarán de forma limitada los conflictos transitorios (`40001`) o *deadlocks* (`40P01`), con una clave de idempotencia para que un reintento HTTP no duplique el efecto. No se harán llamadas a servicios externos, esperas de usuario ni procesamiento largo dentro de la transacción. `drizzle.config.ts` debe fallar temprano si falta `DATABASE_URL_UNPOOLED`. Ninguna variable se debe prefijar con `NEXT_PUBLIC_`, registrar en logs o incluir en ejemplos/documentación.

## Relación de módulos

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ WORKSHOPS : owns
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : belongs
  USERS ||--|| USER_CREDENTIALS : authenticates
  USERS ||--o{ SESSIONS : opens
  WORKSHOPS ||--o{ CUSTOMERS : serves
  CUSTOMERS ||--o{ MOTORCYCLES : owns
  WORKSHOPS ||--o{ PRODUCTS : catalogs
  PRODUCTS ||--o{ INVENTORY_MOVEMENTS : changes
  WORKSHOPS ||--o{ REPAIR_ORDERS : receives
  MOTORCYCLES ||--o{ REPAIR_ORDERS : enters
  REPAIR_ORDERS ||--o{ REPAIR_LINES : contains
  REPAIR_ORDERS ||--o{ REPAIR_EXPENSES : incurs
  REPAIR_ORDERS ||--o{ PAYMENT_ALLOCATIONS : collects
  REPAIR_LINES ||--o| INVENTORY_MOVEMENTS : consumes
  WORKSHOPS ||--o{ SALES : records
  SALES ||--o{ SALE_LINES : contains
  SALES ||--o{ PAYMENT_ALLOCATIONS : collects
  SALE_LINES ||--o| INVENTORY_MOVEMENTS : consumes
  WORKSHOPS ||--o{ PURCHASES : records
  PURCHASES ||--o{ PURCHASE_LINES : contains
  PURCHASE_LINES ||--o| INVENTORY_MOVEMENTS : receives
  PURCHASES ||--o{ PAYMENT_ALLOCATIONS : pays
  WORKSHOPS ||--o{ OPERATING_EXPENSES : records
  OPERATING_EXPENSES ||--o{ PAYMENT_ALLOCATIONS : pays
  WORKSHOPS ||--o{ PAYMENTS : moves_cash
  PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates
  SALES ||--o{ SALE_RETURNS : reverses
  PURCHASES ||--o{ PURCHASE_RETURNS : reverses
```

## Tablas propuestas

### Núcleo y multiempresa

| Tabla | Campos esenciales | Reglas e índices |
| --- | --- | --- |
| `organizations` | `id`, `name`, `legal_name`, `tax_id`, `default_currency='PEN'`, `timezone='America/Lima'`, auditoría | `tax_id` único cuando exista. Es el límite de tenancy. |
| `workshops` | `id`, `organization_id`, `name`, dirección, teléfono, correo, horario, `is_active` | único `(organization_id, name)`. Se crea uno para Zona Racing. |
| `users` | `id`, nombre, username normalizado, correo opcional, `is_active` | username único global; correo opcional único cuando se proporciona. |
| `user_credentials` | `user_id`, `password_hash`, `password_changed_at`, `failed_attempts`, `locked_until` | una fila por usuario local; sólo se persiste el hash Argon2id. |
| `sessions` | `id`, `user_id`, `token_hash`, taller activo, expiración, revocación, último uso | tokens opacos revocables; índice por hash y expiración. |
| `memberships` | `organization_id`, `user_id`, `role`, `workshop_id` opcional | único `(organization_id, user_id)`; roles: administrador, jefe_taller, mecánico, caja. Sustituye los miembros demo y permite aislar negocios. |
| `audit_logs` | tenant, usuario opcional, acción, entidad, `entity_id`, metadatos seguros, fecha | append-only; no contiene contraseñas, tokens ni datos de conexión. |
| `document_sequences` | `workshop_id`, `document_type`, `year`, `last_value` | único `(workshop_id, document_type, year)`. Se bloquea en la misma transacción para generar `ZR-2026-001`, ventas y compras sin colisiones. |

Los documentos operativos principales incluyen `organization_id` y `workshop_id`; las partidas y asignaciones normalizadas heredan el ámbito de sus documentos. Las fechas y el actor se guardan donde corresponda. Aunque `organization_id` sea deducible por `workshop_id`, conservarlo facilita RLS, particionado futuro y validación de tenant; se valida que ambos pertenezcan al mismo negocio.

### Clientes y motocicletas

| Tabla | Campos esenciales | Reglas |
| --- | --- | --- |
| `customers` | `id`, tenant, `full_name`, teléfono, email, tipo/documento, notas, `is_active` | índice por `(workshop_id, full_name)` y teléfono. `document_number` único por organización sólo si no es nulo. |
| `motorcycles` | `id`, tenant, `customer_id`, marca, modelo, año, placa, VIN, cilindrada, color, kilometraje actual | placa única por taller cuando exista; VIN único por organización cuando exista. Kilometraje no negativo; el cliente debe pertenecer al mismo taller. |
| `motorcycle_ownership_history` (fase posterior) | `motorcycle_id`, `customer_id`, `started_at`, `ended_at` | No es necesaria para el flujo actual, pero evita perder historial si una moto cambia de dueño. |

Una reparación toma un snapshot de cliente, motocicleta, placa y kilometraje de ingreso. Por tanto, editar al cliente o la moto después no altera una orden histórica.

### Catálogo e inventario

| Tabla | Campos esenciales | Reglas |
| --- | --- | --- |
| `product_categories` | `id`, `workshop_id`, nombre | único `(workshop_id, normalized_name)`. |
| `products` | `id`, tenant, `sku`, nombre, marca, categoría, `sale_price`, `min_stock`, `is_active` | SKU único por taller. El costo vigente no es fuente de verdad histórica. |
| `stock_locations` | `id`, `workshop_id`, nombre, `is_default` | inicialmente una ubicación “Almacén principal”; permite más almacenes después. |
| `inventory_balances` | `product_id`, `stock_location_id`, `organization_id`, `workshop_id`, `quantity_on_hand`, `inventory_value`, `average_unit_cost`, `version` | PK compuesta por producto/ubicación y FKs compuestas tenant→taller, tenant→producto y taller→ubicación impiden cruces. Proyección bloqueada por fila. |
| `inventory_movements` | `id`, tenant, producto, ubicación, `movement_type`, `quantity_delta`, `unit_cost_applied`, `total_cost_applied`, saldo/valor antes y después, referencia única por línea de origen, `reverses_movement_id` | append-only; una sola reversión por movimiento fuente. Las partidas de compra, reparación, venta y devolución tienen una referencia única al movimiento y validan su tipo y referencia; en compra y reparación también se valida producto y ámbito. Las demás reglas de ventas se implementarán en su etapa. |

`movement_type`: `purchase_receipt`, `repair_consumption`, `sale`, `sale_return`, `purchase_return`, `adjustment_in`, `adjustment_out`, `void_reversal`.

La apertura inicial se registra como `adjustment_in` con `reference_type = 'initial_stock'` y `reference_id` igual al identificador del producto. La restricción de referencia única evita repetirla para el mismo producto y ubicación. Se exige que no existan saldo ni movimientos previos en esa ubicación; la cantidad y el valor redondeado a centavos se registran con el movimiento en una transacción. El costo promedio se calcula a seis decimales como valor redondeado dividido entre cantidad. La apertura no crea compras, gastos, pagos ni movimientos de caja.

La importación de apertura utiliza una plantilla `.xlsx` descargable por administrador y jefe de taller. Admite hasta 50 filas y 512 KB; la ubicación vacía selecciona el almacén principal y las demás deben existir y estar activas en el taller. Para conservar más de 15 cifras significativas en Excel se deben ingresar los valores como texto. Se rechazan fórmulas, archivos con contenido descomprimido excesivo, SKU inactivos o ajenos, ubicaciones inválidas, repeticiones y saldos o movimientos previos. La vista previa no reserva los datos: la confirmación vuelve a validar sesión y filas bajo bloqueo y aplica todo el archivo en una transacción; los reintentos no duplican aperturas.

Para evitar inconsistencia, `quantity_on_hand` nunca se actualiza sin insertar el movimiento correspondiente. El motor `applyInventoryMovement` recibe la transacción del módulo que lo invoca y un ámbito ya autorizado; el llamador debe validar la sesión y usar una referencia estable de la operación. Bloquea el taller y el saldo `(product_id, stock_location_id)`, rechaza stock negativo y referencias duplicadas, e inserta el movimiento y actualiza el saldo en la misma transacción. Los ajustes manuales usan un identificador de solicitud y requieren una apertura previa, motivo y usuario responsable.

La entrada actualiza el costo promedio ponderado con `(valor anterior + costo recibido) / (stock anterior + cantidad recibida)`. La salida aplica el promedio anterior y conserva ese costo histórico. Los importes se redondean a centavos y el promedio a seis decimales; después de una salida parcial se reconcilia el promedio con el valor y cantidad restantes. Al salir toda la cantidad se consume el valor íntegro restante y el saldo y promedio quedan en cero. Las devoluciones futuras deberán suministrar o recuperar el costo histórico de la operación correspondiente; sus flujos aún no están implementados.

### Reparaciones

| Tabla | Campos esenciales | Reglas |
| --- | --- | --- |
| `repair_orders` | `id`, tenant, código, cliente/moto, estado, problema reportado, diagnóstico, mecánico asignado, kilometraje ingreso nullable, `quoted_total` nullable, entrega estimada nullable, fechas | único `(workshop_id, code)`. Precio `NULL` hasta cotizar. No permite `entregada` sin precio definido o con saldo pendiente, para ningún rol. |
| `repair_status_history` | `repair_order_id`, estado previo/nuevo, observación, actor, fecha | se inserta por cada cambio; el estado de la orden es la proyección actual. |
| `repair_lines` | orden, origen (`inventory`, `direct_purchase`, `customer`), producto opcional, descripción snapshot, cantidad, costo/precio unitario, `inventory_movement_id` opcional | cantidades positivas. Para `inventory`, producto y movimiento son obligatorios y el movimiento es único; para los otros orígenes no se vincula movimiento. La pieza aportada por el cliente tiene costo cero. |
| `repair_expenses` | tenant, orden, `purchase_line_id` opcional, categoría, descripción, monto, fecha | no representa ingreso. Compra directa de repuesto se reconoce como costo desde la línea de compra o su gasto vinculado, nunca por ambas rutas; `purchase_line_id` es único y enlaza los pagos correspondientes. |

La FK compuesta de la orden exige que la motocicleta pertenezca al cliente seleccionado y al mismo taller. Por ello no se puede cambiar su propietario mientras existan órdenes que referencien la relación anterior; la futura gestión de cambios de dueño requerirá un modelo histórico compatible.

El seguimiento permite actualizar diagnóstico, responsable y fecha estimada. Las transiciones operativas admiten inicio directo desde `received` a `in_progress`; para regresar de `ready` a `in_progress` se exige motivo. Cada actualización incrementa `revision`, bloquea la orden y rechaza una versión obsoleta; se guardan el historial y la auditoría en la misma transacción. El problema original no se modifica. La cancelación queda pendiente.

La recepción real registra el estado inicial y su historial junto con el correlativo por taller y año, en una única transacción. El kilometraje omitido queda en `NULL`; el precio permanece `NULL` hasta que se define explícitamente. El administrador y jefe de taller pueden establecerlo en cualquier estado operativo, incluida la orden lista; cero significa servicio gratuito. Los cambios posteriores requieren motivo y se registran con importes anterior y nuevo en auditoría, bajo bloqueo y control de revisión. Ventas/Caja puede consultarlo y el mecánico no recibe el importe. La orden puede ingresar sólo con cliente, moto y problema; repuestos, gastos, diagnóstico, precio y entrega estimada pueden añadirse después. El costo unitario histórico de `repair_lines` y del movimiento de inventario se conserva con seis decimales. El costo total histórico de una salida se obtiene de `inventory_movements.total_cost_applied`, redondeado a centavos por el motor; al agotar el saldo puede diferir de multiplicar el costo unitario por la cantidad, porque se consume el valor residual completo. Los repuestos del cliente tienen costo cero y no generan movimiento. Solo administrador y jefe de taller reciben costos en la consulta.

Las migraciones `0007` y `0008` refuerzan las claves compuestas entre organización, taller, cliente, motocicleta, orden, compra directa, gasto y producto. Una compra directa vinculada desde `repair_expenses` debe corresponder a la misma orden y taller; su vínculo es único. Los movimientos de reparación deben ser `repair_consumption`, apuntar a la propia partida mediante `reference_type = repair_line` y coincidir en producto y ámbito. Los movimientos de compra vinculados deben ser `purchase_receipt` con referencia a su propia partida. No se duplican columnas de ámbito en `repair_lines` ni `payment_allocations`: los disparadores SQL incluidos en la migración comprueban sus documentos relacionados y validan los datos preexistentes antes de instalarse. Los identificadores de organización/taller y la identidad de los movimientos vinculados son inmutables para impedir que una actualización posterior invalide esas comprobaciones. Las restricciones expresables están en Drizzle; los disparadores son SQL versionado y deben conservarse en futuras migraciones. La migración se valida transaccionalmente contra los datos existentes y aborta ante incompatibilidades; no los corrige ni los elimina.

Las compras directas de repuestos se registran desde la orden por administrador o jefe de taller, con partida `repair_direct` y un gasto de reparación vinculado de forma única. El costo histórico de la reparación es el importe de ese gasto; la partida conserva la cantidad y el costo unitario de la compra y no debe sumarse nuevamente al calcular rentabilidad. El importe se redondea a centavos una vez por partida. Los pagos y saldos corresponden al documento de compra y no son costos adicionales. Estas compras no crean movimientos de inventario ni gastos operativos. Las devoluciones de mercadería y anulaciones administrativas de compras que contengan partidas directas están bloqueadas hasta contar con procedimientos específicos.

Los adelantos y cobros de reparación se registran como `payments` confirmados de dirección `inbound` con una asignación exclusiva a la orden. El importe recibido se calcula sumando sus asignaciones confirmadas; si el precio sigue en `NULL`, el saldo y el estado financiero permanecen por definir. Con precio definido se rechazan sobrepagos y un precio inferior a los cobros confirmados. Cobro y precio bloquean y revisan la misma orden, incrementan su revisión y registran auditoría en su transacción. Un servicio con precio cero es gratuito; no admite cobros positivos. No se crea ninguna venta ni se registra un segundo ingreso por la asignación. Solo el administrador puede anular un cobro confirmado de una orden operativa, con motivo obligatorio. Se conserva el pago y su asignación, se registra auditoría y se incrementa la revisión de la orden; el saldo se recalcula sin ese cobro. No se registra devolución de dinero. Las devoluciones efectivas están pendientes.

La entrega definitiva es una operación separada autorizada para administrador, jefe de taller y Ventas/Caja. Requiere estado `ready`, precio definido y cobros confirmados que cubran el precio; se permite el importe cero y no se consulta la deuda con proveedores. La orden, fecha de entrega, historial y auditoría se actualizan en una transacción bajo bloqueo y control de revisión. Las órdenes entregadas no admiten cambios técnicos, precios, repuestos, compras directas ni nuevos cobros. Las entregas con deuda y reaperturas están pendientes.

### Ventas, compras y gastos

| Tabla | Campos esenciales | Reglas |
| --- | --- | --- |
| `sales` | tenant, código, cliente opcional, estado (`draft`, `completed`, `voided`), subtotal, descuento, total, fecha, caja/usuario, campos de anulación | único `(workshop_id, code)`. `completed` sólo se alcanza en transacción atómica. Una anulación conserva el documento y crea reversos. |
| `sale_lines` | venta, producto, SKU/nombre snapshot, cantidad, precio unitario, descuento, costo unitario snapshot | producto opcional sólo para servicios futuros; venta de inventario exige movimiento único de salida. |
| `sale_returns`, `sale_return_lines` | venta original, código, estado, motivo, fecha; línea original, cantidad, precio y costo snapshot | permiten devolución parcial. La cantidad devuelta no supera la neta vendida. Al confirmar, ingresan stock, reducen ingreso y crean/reasignan un reembolso. |
| `suppliers` | tenant, nombre, RUC opcional, contacto, activo | RUC único por organización si está presente. |
| `purchases` | tenant, código, proveedor, estado (`draft`, `ordered`, `received`, `cancelled`, `voided`), fecha, total, campos de anulación, notas | una compra puede alimentar almacén o atender una reparación. El saldo por pagar se deriva de sus asignaciones de pago. |
| `purchase_lines` | compra, producto opcional, descripción, cantidad, costo unitario, destino (`inventory`, `repair_direct`), reparación opcional | destino `inventory` genera ingreso sólo en `received`; `repair_direct` debe tener reparación y crea línea/costo de reparación, no stock general. |
| `purchase_returns`, `purchase_return_lines` | compra original, proveedor, motivo, fecha; línea original, cantidad y costo histórico | devolución parcial al proveedor. La cantidad no supera lo recibido menos lo ya devuelto; genera salida de inventario y disminuye la cuenta por pagar o habilita reembolso. |
| `operating_expenses` | tenant, categoría, beneficiario/proveedor, descripción, monto, fecha, centro de costo, estado, campos de anulación/reverso, notas | gastos generales: alquiler, nómina, servicios, herramientas. No se mezclan con compra de inventario ni costo de una reparación. |

Los gastos operativos se registran una sola vez en `operating_expenses`. Sus pagos manuales son `payments` salientes asociados mediante `payment_allocations`; el importe pagado y el saldo se derivan de pagos confirmados y no representan gastos adicionales. El registro con pago inmediato y cada abono son transaccionales, revalidan al usuario y bloquean el gasto. Solo un administrador puede anular un pago o, si no hay pagos confirmados, el gasto completo. Se conservan los registros y asignaciones, con motivo y auditoría; la anulación no registra una devolución de dinero. Los gastos anulados no forman parte de las obligaciones ni de los gastos operativos vigentes.

El directorio de proveedores se comparte entre los talleres de una misma organización. Administradores y jefes de taller pueden consultarlo y gestionarlo; las escrituras revalidan la sesión. Los documentos se guardan sin espacios ni guiones y en mayúsculas, y se comparan normalizados dentro de la organización, incluso para proveedores inactivos. El registro de compras y gastos continúa pendiente.

### Cobros y rentabilidad

| Tabla | Campos esenciales | Reglas |
| --- | --- | --- |
| `payments` | tenant, dirección (`inbound`/`outbound`), método, monto, fecha, referencia externa, estado (`pending`, `confirmed`, `voided`, `reversed`), nota, `idempotency_key` | Es el movimiento de dinero. `inbound` cobra ventas/reparaciones o recibe devolución de proveedor; `outbound` paga compras/gastos o reembolsa clientes. |
| `payment_allocations` | `payment_id`, monto aplicado, exactamente un destino: reparación, venta, compra, compra directa, gasto de reparación o gasto operativo | `CHECK` de exactamente un destino y validación del mismo taller y organización que el pago. Permite pagos parciales y repartidos. La suma confirmada debe corresponder al pago; servicios transaccionales validan saldo, dirección y pertenencia al tenant. |
| `payment_methods` | tenant, código, etiqueta, activo, referencia de cuenta | configura sólo efectivo, Yape, Plin y transferencia. El registro es manual: no hay POS, pasarela, API bancaria ni secreto de proveedor. |

La anulación de un pago registrado incorrectamente conserva el pago y sus asignaciones, cambia su estado a `voided` y registra motivo, responsable y fecha en `audit_logs` (`payment.voided`) dentro de la misma transacción. El saldo considera únicamente asignaciones confirmadas. No representa una devolución real de dinero ni crea un ingreso; esa operación requiere un flujo separado. El servicio reutilizable exige que el módulo llamante valide al administrador y bloquee previamente los documentos afectados en el mismo orden que al registrar pagos.

La devolución de mercadería conserva la compra y sus pagos. Por cada partida, el crédito nuevo es `redondear(cantidad acumulada devuelta × costo unitario histórico, 2) − créditos anteriores`; así las devoluciones parciales suman exactamente el crédito histórico de una devolución total. `purchase_return_lines.credit_amount` guarda ese importe y el movimiento vinculado guarda la salida valorizada al promedio ponderado vigente de la ubicación original. Para informes futuros, la diferencia se obtiene como crédito histórico menos costo de salida, sin registrarla como ingreso de caja. El neto es total original menos créditos. El saldo a favor no implica reembolso recibido.

Los reembolsos efectivamente recibidos se registran como pagos `inbound` asignados a la misma compra, no como ventas ni ingresos operativos. El desembolso neto es pagos `outbound` confirmados menos reembolsos `inbound` confirmados; la deuda y el saldo a favor se calculan comparándolo con el importe neto de la compra. Se impide reembolsar más que el saldo a favor y anular un pago si ello deja reembolsos confirmados sin respaldo. Anular un reembolso conserva su asignación y devuelve su importe al saldo a favor. No se compensan saldos entre compras.

La anulación administrativa de una compra exige que no tenga pagos ni reembolsos confirmados ni devoluciones previas. Cada movimiento nuevo registra la versión del saldo resultante; las recepciones de la compra deben formar el tramo final consecutivo de cada producto y ubicación. Se revierten en orden inverso, restaurando sus cantidades y valores anteriores y enlazando cada reverso con su origen. Una operación posterior impide anular incluso si devuelve el saldo al mismo valor. Para movimientos anteriores a esta versión, solo se admite la anulación cuando las recepciones son todo el historial registrado del saldo y su cadena comienza en cero; los demás casos se rechazan por no poder demostrar su orden. La compra y sus datos originales se conservan, con motivo y auditoría, y no generan deuda vigente.
| `cash_movements` (fase posterior) | caja, tipo, monto, origen de pago/gasto, fecha | necesario si se gestiona arqueo de caja; no es requisito de la primera migración. |

Las vistas de rentabilidad se derivan, no se editan:

- **Venta**: neto confirmado de `sale_lines`, menos costo snapshot de sus líneas, menos devoluciones/anulaciones efectivas del periodo.
- **Reparación**: precio cotizado o líneas facturables menos el costo total histórico del movimiento vinculado a cada partida de almacén y los demás costos elegibles, sin duplicar partidas y gastos. Si `quoted_total IS NULL`, margen y saldo deben ser `NULL`/“por definir”, no cero.
- **Resultado operativo devengado por periodo**: ingresos y costos de documentos confirmados en su fecha efectiva, menos gastos operativos confirmados; las compras de inventario no son gasto operativo al recibirlas, sino costo cuando ese inventario se consume/vende.
- **Flujo de caja por periodo**: `payments.inbound` confirmados menos `payments.outbound` confirmados. No debe confundirse con rentabilidad devengada.

## Restricciones y transacciones de negocio

1. **Aislamiento de tenant.** Cada FK de negocio debe apuntar a registros del mismo `organization_id`/`workshop_id` mediante claves únicas compuestas en padres y FKs compuestas en hijos. En SaaS, activar además RLS; los servicios verifican membership en todo caso.
2. **Estado de reparación.** Sólo se permiten las transiciones definidas: `recibida → diagnostico` o `en_proceso`, con transiciones operativas y retrocesos auditados hasta `lista`; la entrega definitiva desde `lista` requiere precio y saldo cubierto. Cancelaciones, reaperturas y reversiones de orden quedan pendientes.
3. **Pagos y cuentas por cobrar/pagar.** Un pago no puede ser negativo ni confirmarse sin que sus asignaciones sumen su importe. Los pagos de compra y gasto son `outbound`; los cobros de venta/reparación son `inbound`. El saldo de cada documento se deriva de asignaciones confirmadas, no se captura manualmente.
4. **Anulaciones y devoluciones.** Un documento confirmado nunca se elimina. `voided_at`, `voided_by`, `void_reason` y el documento/reverso relacionado son obligatorios. La anulación revierte stock y margen sólo una vez; si ya hubo pago, requiere reembolso, nota de crédito o una excepción auditada. Las devoluciones parciales sólo pueden referenciar líneas confirmadas y no superar su cantidad neta disponible.
5. **Stock.** Completar una venta o consumir una línea de reparación bloquea el balance, valida disponibilidad y genera exactamente un movimiento. Anular o devolver genera un movimiento inverso, nunca borra el original. El promedio ponderado sólo se recalcula en entradas de costo real; los costos históricos de salida permanecen inmutables.
6. **Compras.** Sólo una compra `received` afecta inventario. Una compra directa para una reparación se vincula a la orden y al costo de la línea, para evitar doble contabilidad como gasto general e inventario. Sus pagos parciales se registran en `payments` + `payment_allocations`.
7. **Gastos.** Un gasto operativo puede estar pendiente, parcialmente pagado, pagado, anulado o revertido. El pago se registra aparte y se asigna al gasto; no se usa un booleano `paid` editable.
8. **Importes.** Totales de ventas, compras y órdenes se calculan en el servidor/DB desde líneas; los valores enviados por el cliente son de referencia, no fuente de verdad.
9. **Identificadores de negocio.** Los códigos ZR/V/CG se emiten desde `document_sequences` dentro de la transacción. No derivarlos del número de filas, que falla con concurrencia y anulaciones.
10. **Auditoría.** Conservar `created_at`, `updated_at`, usuario actor e historial de estados/movimientos. Toda edición posterior a una confirmación se registra como ajuste o reversión.

### Operaciones que exigen `dbTx`

| Operación | Secuencia atómica mínima |
| --- | --- |
| Confirmar venta | bloquear balances → validar stock → emitir código → insertar venta/líneas/costo snapshot → descontar inventario → crear cobro/asignación opcional → confirmar. |
| Consumir repuesto en reparación | bloquear balance → validar disponibilidad → insertar `repair_line` → salida de inventario con costo promedio snapshot → actualizar balance. |
| Recibir compra | bloquear balances por línea → insertar recepción/movimientos → recalcular promedio ponderado → actualizar compra/saldo por pagar. |
| Registrar pago | insertar pago con `idempotency_key` → validar documento y saldo → insertar asignación → confirmar. |
| Anular/devolver | bloquear documento y línea/balance → validar saldo/cantidad no revertida → insertar reverso/devolución y movimiento inverso → crear reembolso o saldo a favor si corresponde. |

## Autenticación inicial y aislamiento simple

La primera versión puede resolver autenticación sin introducir SSO, invitaciones públicas ni una plataforma externa:

1. Login por nombre de usuario y contraseña administrado por el taller; el correo es opcional y no hay auto-registro público.
2. `users` contiene identidad y estado; `user_credentials` guarda únicamente `password_hash` Argon2id, fecha de cambio y contador/fecha de bloqueo. Nunca contraseña, token o PIN en texto plano.
3. `sessions` almacena `token_hash`, `user_id`, organización/taller activo, expiración, revocación y último uso. La cookie contiene un token opaco aleatorio, `HttpOnly`, `Secure`, `SameSite=Lax` y prefijo `__Host-` en producción.
4. El contexto de cada solicitud se obtiene en el servidor desde la sesión y su `membership`; el cliente nunca decide `organization_id`, `workshop_id` ni rol.
5. Se crea manualmente el primer administrador de Zona Racing. Los demás usuarios se crean desde una pantalla interna posterior. Incluir límite de intentos de login y `audit_logs` de acceso/acciones sensibles.

Esta estructura basta para un taller y reutiliza `memberships` cuando se agreguen otros negocios. La protección RLS de PostgreSQL puede activarse en una fase SaaS posterior; hasta entonces, los servicios de servidor aplican siempre el contexto de sesión y las FKs compuestas evitan cruzar tenants.

## Mapeo desde el frontend actual

| Estado actual | Persistencia objetivo |
| --- | --- |
| `Customer`, `Motorcycle` | `customers`, `motorcycles` |
| `Product`, `InventoryMovement` | `products`, `inventory_balances`, `inventory_movements` |
| `RepairOrder`, partes, gastos, abonos | `repair_orders`, `repair_lines`, `repair_expenses`, `payments`, `payment_allocations`, `repair_status_history` |
| `Sale`, `SaleItem` | `sales`, `sale_lines`, `sale_returns`, `payments`, `payment_allocations`, `inventory_movements` |
| `PurchaseOrExpense` | `purchases` + `purchase_lines` + `purchase_returns`, u `operating_expenses`, según origen; sus pagos usan `payments` + `payment_allocations` |
| `WorkshopSettings`, equipo, acceso y métodos de pago | `workshops`, `users`, `memberships`, `sessions`, `payment_methods` |

La migración posterior debe importar los datos demo una sola vez mediante un script idempotente de desarrollo, no al iniciar la aplicación. Los nombres de imagen pueden mantenerse como rutas de objetos/archivos; no guardar binarios en estas tablas.

## Implementación futura, en orden seguro

1. Completado: añadir Drizzle, `@neondatabase/serverless`, `ws`, Drizzle Kit, esquema, clientes `dbQuery`/`dbTx` y las migraciones iniciales. Validar con `npm run db:check`; `npm run db:generate` regenera SQL sin aplicarlo.
2. Completado: aplicar las migraciones iniciales a la rama Neon autorizada temporalmente para desarrollo; validar relaciones e invariantes con `npm run db:verify:postgres`, que usa una transacción y revierte todos los fixtures.
3. Implementar repositorios y servicios de servidor con `DATABASE_URL`; migrar primero clientes/motos y catálogo, luego inventario, reparaciones y finalmente ventas/finanzas.
4. Reemplazar el contexto demo por llamadas a servidor conservando las validaciones de interfaz; agregar pruebas transaccionales para concurrencia de stock, anulaciones, devoluciones y pagos duplicados.

## Fuentes técnicas

- [Drizzle ORM: conexión con Neon](https://orm.drizzle.team/docs/connect-neon)
- [Drizzle ORM: transacciones](https://orm.drizzle.team/docs/transactions)
- [Drizzle Kit: archivo de configuración](https://orm.drizzle.team/docs/drizzle-config-file)
- [Neon: connection pooling](https://neon.com/docs/connect/connection-pooling)


### Devoluciones de dinero en reparaciones

Una devolución efectiva al cliente es un pago confirmado `outbound` con una única asignación a la orden; no cambia el precio, el inventario ni las compras. Los cobros brutos son las asignaciones `inbound` confirmadas y las devoluciones son las `outbound` confirmadas. El importe neto recibido es la diferencia; el saldo pendiente es el precio acordado menos ese neto, o queda por definir si el precio es nulo. La entrega y el límite para nuevos cobros utilizan el neto.

Solo un administrador puede devolver dinero o anular un movimiento financiero de reparación. No se devuelve más que el neto recibido; tampoco se anula un cobro si el neto quedaría negativo, ni una devolución si el neto resultante superaría el precio definido. El bloqueo y revisión de la orden serializan estas operaciones con cobros, precio y entrega; los registros y la auditoría se conservan. La anulación corrige un registro, no realiza una transferencia de dinero.


### Reversión de repuestos de reparación

La reversión completa se registra en auditoría sobre la partida original y conserva su motivo, responsable y fecha. El bloqueo de la orden y su revisión impiden registrar dos reversiones simultáneas. La partida revertida tiene costo activo cero; su costo histórico permanece visible solo para los roles autorizados. Las piezas del cliente no generan movimientos.

Para piezas de almacén se crea un `void_reversal` vinculado por `reverses_movement_id` al consumo original. La cantidad y el costo total histórico se suman al saldo vigente, con cálculo decimal y recálculo del promedio ponderado. No se reconstruye el saldo anterior ni se alteran movimientos posteriores; el costo total histórico prevalece sobre multiplicar cantidad por costo unitario redondeado.


### Regularización de compras directas

Una compra directa solo puede devolverse o anularse por un administrador mientras la orden está operativa y no está lista. La orden se bloquea y su revisión se incrementa en la misma transacción. Las devoluciones usan el crédito acumulado redondeado por partida, sin crear movimientos de inventario; el costo activo es el costo histórico menos los créditos, o cero cuando la compra está anulada. Los documentos originales y sus historiales se conservan. Los pagos y reembolsos de compras recibidas siguen disponibles después del cierre operativo.


### Cancelación de reparaciones

Solo el administrador puede cancelar una orden no entregada. Bajo bloqueo de la orden se exige neto del cliente cero y se calculan los costos activos de repuestos, compras directas y otros gastos. Si existen costos se requiere confirmación y justificación, conservadas en auditoría con sus importes. La cancelación conserva el precio y elimina la obligación activa del cliente; no crea pagos ni movimientos de inventario. Los pagos y reembolsos a proveedores permanecen disponibles.
