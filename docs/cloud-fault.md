# Ensayo de tolerancia a fallos: preparación y ejecución incompleta

Estado al 9 de diciembre de 2026: la infraestructura se restableció y Neon `cloud` pasó la comprobación de solo lectura. Las tres réplicas, Nginx y el monitoreo estaban activos. Los seis resúmenes k6 y la tabla del 8 de diciembre permanecen en `test-results/k6`; las series históricas accesibles de Prometheus se exportaron en `test-results/k6/prometheus-historico-20261208.json`, sin variables, cookies ni cuerpos. Prometheus se configuró para conservar hasta siete días o 500 MB, lo que se alcance primero. Loki usa almacenamiento temporal: sus eventos anteriores al apagado no se conservaron.

## Ejecución observada

Se inició una prueba de cuatro minutos con cinco VU y tráfico autenticado a través de Nginx. No se detectó la parada manual en la ventana de 135 segundos: **no hubo una falla controlada ni se midió recuperación o reincorporación**. Esta ejecución no demuestra tolerancia a fallos. Durante la ejecución sin caída se registraron 2.212 respuestas HTTP 200, incluidas 1.659 solicitudes a rutas funcionales, sin fallos; latencia media 418,53 ms y p95 836,15 ms. La misma sesión de demostración se utilizó para las peticiones autenticadas; no se imprimieron cookies ni cuerpos.

Los datos se conservaron localmente, excluidos de Git:

- `test-results/k6/fallo-20261210004812-solicitudes.jsonl`: hora, ruta permitida, código, latencia y dirección interna elegida para cada solicitud, sin credenciales ni datos de respuestas.
- `test-results/k6/fallo-20261210004812-resumen.json`: estado `incompleto` y agregados; las fases de caída y recuperación están vacías.
- `test-results/k6/fallo-20261210004812-prometheus.json`: series filtradas de la ejecución.

El usuario fue avisado al expirar la ventana de que no debía detener el contenedor en ese momento. Las tres réplicas quedaron `healthy`. El dashboard de fallos está en http://localhost:3002/d/zona-racing-fallo/zona-racing-tolerancia-a-fallos y la [ventana de la ejecución incompleta](http://localhost:3002/d/zona-racing-fallo/zona-racing-tolerancia-a-fallos?from=1796863692021&to=1796863941598) muestra solo tráfico sin caída.

## Completar el ensayo con intervención manual

**El flujo de parada y arranque todavía no se ha validado de extremo a extremo.** No presentar el script ni la prueba como verificados hasta observar y registrar una ejecución completa.

En la raíz del repositorio, con Docker Desktop abierto y la cuenta privada `.env.k6.local` preparada, ejecuta:

```powershell
node scripts/cloud-k6-preflight.mjs
node scripts/cloud-monitor-check.mjs 3
node scripts/cloud-fault-run.mjs
```

No detengas nada hasta que el tercer comando muestre `LISTO`. Después, en Docker Desktop → Containers → proyecto `zona-racing-cloud`, pulsa **Stop** únicamente en `zona-racing-cloud-app-3`; no borres el contenedor. El proceso detecta la parada, mantiene aproximadamente 25 segundos de tráfico con dos réplicas y ejecuta `docker start` solo para esa réplica. Espera a que esté `healthy`, registra al menos 20 segundos posteriores y deja finalizar k6 de forma natural. Si no detecta la parada a tiempo, registra el intento incompleto; no detengas la réplica después de que expire la ventana. Una parada tardía detectada mientras k6 aún corre se intenta recuperar, pero no convierte el intento en válido.

Cada intento crea archivos nuevos con identificador temporal bajo `test-results/k6`, sin sobrescribir mediciones anteriores. El resumen distingue las solicitudes antes de la parada, con la réplica detenida, durante el arranque y después de `healthy`. Incluye códigos, fallos, latencia media y p95 de cada fase, rutas funcionales y tiempos desde la solicitud de reinicio hasta `running`, `healthy` y la primera respuesta funcional 200 servida por el backend reincorporado. La hora de parada proviene de Docker y la detección se sondea: no mide el instante exacto en que se pulsó el botón. Una parada manual no prueba la política de reinicio automático ante un fallo inesperado.

Las métricas k6 se envían a Prometheus y se consultan en Grafana junto a salud HTTP, `pg_up`, número de réplicas, CPU y RAM. Las tasas y percentiles de los paneles son por intervalo y no equivalen a los p95 globales calculados con las solicitudes individuales. El archivo de series se guarda también localmente. Aunque se produzcan errores o la prueba quede incompleta, se conservan los eventos y el resumen disponibles. El archivo de salida y la tabla **no** deben contener cookies, contraseñas, variables ni contenido de respuestas.

Para el informe, tras completar una nueva ejecución, captura: estado inicial con tres réplicas; el momento `LISTO` y la réplica seleccionada; las gráficas con caída a dos y recuperación a tres y los intervalos marcados; los códigos y p95 de las cuatro fases; la primera respuesta funcional de la réplica reincorporada; y el estado final. No presentar el intento del 9 de diciembre como una prueba de caída completada.
