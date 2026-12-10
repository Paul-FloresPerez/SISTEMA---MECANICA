# Tolerancia a fallos con tráfico autenticado

## Diagnóstico del intento 20261210021317

El resumen de las 21:13:17–21:13:21 del 9 de diciembre no contiene `backend_before`, solicitudes ni fases: el proceso terminó antes de iniciar k6 y antes de detener ninguna réplica. Los eventos de Docker muestran que Prometheus y las aplicaciones se iniciaron alrededor de las 21:13:40, después de ese intento. Por tanto, la causa operativa observable fue iniciar la prueba antes de que los servicios estuvieran disponibles; Prometheus tampoco estaba disponible para guardar sus series. El código anterior suprimía el error interno y no guardaba la etapa fallida, de modo que no es posible afirmar cuál comprobación interna concreta lanzó la excepción. El resumen original se conserva sin modificar.

El procedimiento nuevo informa la fase, espera servicios y réplicas antes de generar carga, deja siete minutos para intervenir y conserva las consultas de Prometheus que sí respondan aunque otra falle. Sus errores son códigos constantes sin detalles sensibles. El exportador PostgreSQL se configuró sin el colector `stat_bgwriter` de esa versión, incompatible con el esquema de PostgreSQL 18; se sigue verificando `pg_up` por separado. Antes de repetir se verificaron tres réplicas `healthy`, Nginx, Prometheus, Grafana y un `SELECT 1` a Neon cloud.

## Resultado real completado: 9 de diciembre de 2026

Se usó una única sesión de demostración compartida por cinco VU, con solicitudes a `/api/health`, `/clientes`, `/inventario` y `/reparaciones`. Se detuvo únicamente `zona-racing-cloud-app-3` desde su ficha de Docker Desktop y se reinició después del intervalo controlado. La clasificación usa la hora de finalización de cada solicitud; una solicitud que cruza un límite puede clasificarse en la fase siguiente.

| Fase | Solicitudes | HTTP 200 | Otros estados | Funcionales 200 / total | Media ms | p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| Antes de detener | 454 | 454 | 0 | 339 / 339 | 324,07 | 670,67 |
| Réplica detenida | 289 | 289 | 0 | 217 / 217 | 311,74 | 443,80 |
| Desde reinicio hasta `healthy` | 67 | 67 | 0 | 49 / 49 | 298,11 | 411,01 |
| Después de `healthy` | 227 | 227 | 0 | 171 / 171 | 322,08 | 652,51 |
| **Total** | **1.037** | **1.037** | **0** | **776 / 776** | — | — |

Las rutas protegidas continuaron respondiendo 200 con la misma sesión durante la parada y después; esto verifica continuidad en esta muestra. Una solicitud completada en el intervalo de parada incluyó dos destinos internos y respondió 200, lo que es consistente con un reintento de Nginx. No prueba ausencia de interrupciones para todos los usuarios o fallos posibles.

Horas en Lima:

| Evento | Hora |
|---|---|
| Inicio del ensayo | 21:29:50,073 |
| Réplica detenida, hora informada por Docker | 21:30:35,811 |
| Reinicio solicitado | 21:31:01,195 |
| Detectada `healthy` | 21:31:07,011 |
| Primera respuesta funcional 200 de la réplica reincorporada | 21:31:07,621 |
| Fin del registro | 21:31:28,214 |

La réplica estuvo detenida **25,384 s** antes de solicitar el reinicio. Desde esa solicitud se observó `running` en **0,428 s**, `healthy` en **5,816 s** y una respuesta funcional 200 desde la réplica reincorporada en **6,426 s**. El intervalo desde la parada hasta esa respuesta fue **31,810 s**, que incluye los 25 s de parada deliberada. Los estados `running` y `healthy` se sondean aproximadamente cada 0,5 s; no representan el instante exacto interno. La primera respuesta funcional se identifica por el encabezado de destino de Nginx. La parada manual seguida de `docker start` no demuestra reinicio automático de Docker tras una caída inesperada.

Prometheus registró el paso visible **3 → 2 → 3** réplicas; durante algunos puntos limítrofes aún aparecía el valor anterior debido al intervalo de muestreo. `probe_success` y `pg_up` fueron 1 en las muestras exportadas. CPU media total del cgroup: 0,148 / 0,286 / 0,273 / 0,284 núcleos; RAM media total: 387,3 / 319,3 / 289,9 / 364,0 MiB, respectivamente para las cuatro fases. Hay 9 / 5 / 1 / 4 puntos por fase; la CPU usa `rate` de un minuto, por lo que incluye actividad anterior. Son indicadores de esta prueba breve, no estimaciones de capacidad.

## Evidencias conservadas

- `test-results/k6/fallo-20261210021317-resumen.json`: intento original sin solicitudes; no sobrescrito.
- `test-results/k6/fallo-20261210022950-resumen.json`: marcas y agregados del ensayo completado.
- `test-results/k6/fallo-20261210022950-solicitudes.jsonl`: ruta permitida, código, latencia y destinos internos, sin cuerpos ni cookies.
- `test-results/k6/fallo-20261210022950-prometheus.json`: series y errores de consulta; en este ensayo no hubo consultas fallidas.
- `test-results/k6/prometheus-historico-20261208.json`: copia agregada de las series de la comparación anterior; también se conservaron sus resúmenes y tabla.

Estos archivos permanecen locales e ignorados por Git. Prometheus conserva hasta siete días o 500 MB, lo que se alcance primero. Los eventos de Loki anteriores al apagado no sobrevivieron porque utilizaban almacenamiento temporal. No se deben capturar variables, cookies, contraseñas, conexiones ni registros generales.

## Repetir la demostración

Desde PowerShell, con Docker Desktop abierto y la cuenta privada ya configurada:

```powershell
node scripts/cloud-k6-preflight.mjs
node scripts/cloud-monitor-check.mjs 3
node scripts/cloud-fault-run.mjs
```

El último comando verifica Docker, Prometheus, Grafana, Neon y las tres réplicas; espera su arranque si es necesario. Después inicia cinco VU y muestra `LISTO` tras recopilar al menos 20 segundos de línea base. Hay **siete minutos** para intervenir. En Docker Desktop → Containers → grupo `zona-racing-cloud`, la fila puede mostrarse abreviada como **`app-3`**. Abre su detalle y confirma que el título completo sea `zona-racing-cloud-app-3`; pulsa **Stop** solo en esa ficha, sin borrarla. No uses el botón Stop del grupo.

Al detectar la parada, el proceso espera 25 segundos, solicita el reinicio de esa réplica, observa `healthy` y una fase posterior de al menos 20 segundos. A continuación interrumpe únicamente el generador k6 de forma controlada y guarda los archivos. Si no detecta la parada dentro de la ventana, el intento queda incompleto: no detengas el contenedor después. Si el reinicio falla, comprueba el estado y recupera únicamente ese contenedor:

```powershell
docker start zona-racing-cloud-app-3
docker compose -f compose.cloud.yaml ps
```

Las series de Prometheus se guardan individualmente: si alguna consulta falla, las demás se conservan y el archivo indica cuáles faltan. Los resultados previos no se sobrescriben. El dashboard muestra tasas y p95 **por intervalo**; el resumen calcula los valores globales por fase sobre los eventos individuales. Una interrupción intencional de k6 se diferencia de un fallo inesperado del generador.

## Capturas para el informe

1. `docker compose -f compose.cloud.yaml ps`: tres aplicaciones saludables y los servicios de monitoreo. No abras la vista de variables ni la consola de logs para la captura.
2. [Dashboard del ensayo completado](http://localhost:3002/d/zona-racing-fallo/zona-racing-tolerancia-a-fallos?from=1796869790073&to=1796869888214): solicitudes y fallos por ruta, p95 por intervalo, número de réplicas, salud HTTP, PostgreSQL, CPU y RAM. Señala las horas de la tabla anterior.
3. El resumen local con las cuatro fases y tiempos. Para mostrar solo el resumen agregado:

```powershell
Get-Content test-results/k6/fallo-20261210022950-resumen.json
```

4. [Dashboard de carga anterior](http://localhost:3002/d/zona-racing-k6/zona-racing-pruebas-k6?from=1796778900000&to=1796779620000) y la tabla histórica: `Get-Content test-results/k6/comparacion.md`.
5. La ficha de `zona-racing-cloud-app-3` antes y después de una nueva demostración, sin mostrar logs ni configuración sensible.
