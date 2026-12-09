# Resultados reales: k6 sobre ZONA RACING

Fecha: 8 de diciembre de 2026, hora de Lima. La nueva rama Neon `cloud` se identificó en consola y pasó consultas `SELECT 1` antes de cada ensayo. Las seis ejecuciones usaron la misma imagen, base, cuenta y registros ficticios; 60 s de estabilización y 30 s de VU constantes por escenario. Es un único ensayo por combinación, no una prueba estadística ni una estimación de capacidad de producción. Se comparan respuestas de `/api/health`, `/clientes`, `/inventario` y `/reparaciones`, con la misma sesión compartida entre VU.

| Réplicas | VU | Solicitudes | Req/s | Media ms | p95 ms | Errores HTTP | Fallos % | CPU media núcleos | CPU pico | RAM media MiB | RAM pico MiB |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 | 5 | 224 | 6.43 | 439.75 | 923.89 | 0 | 0.00 | 0.100 | 0.177 | 202.7 | 216.1 |
| 2 | 10 | 456 | 12.97 | 437.27 | 981.51 | 0 | 0.00 | 0.120 | 0.241 | 225.6 | 234.0 |
| 2 | 20 | 1020 | 29.48 | 367.87 | 821.28 | 0 | 0.00 | 0.188 | 0.412 | 233.8 | 261.0 |
| 3 | 5 | 216 | 6.31 | 469.29 | 1100.26 | 0 | 0.00 | 0.095 | 0.168 | 296.0 | 321.1 |
| 3 | 10 | 456 | 12.58 | 431.58 | 910.47 | 0 | 0.00 | 0.176 | 0.341 | 324.8 | 341.0 |
| 3 | 20 | 1036 | 29.55 | 353.60 | 769.02 | 0 | 0.00 | 0.214 | 0.432 | 350.4 | 366.1 |

La media y el p95 son agregados por k6 sobre las cuatro rutas, sin incluir las solicitudes de preparación. Los errores HTTP son códigos >=400 y los fallos incluyen cualquier estado distinto de 200. La tasa de solicitudes es la que calcula k6 para la ejecución. CPU y RAM son la suma de todas las réplicas, con cuatro muestras de Prometheus por escenario; la ventana incluye la preparación y el cierre, y la CPU usa `rate` de un minuto. El p95 de un intervalo en Grafana no equivale al p95 global de esta tabla.

Ventanas de recolección de recursos (hora de Lima, inicio–fin):

| Réplicas | VU | Intervalo |
|---:|---:|---|
| 2 | 5 | 20:16:14–20:16:50 |
| 2 | 10 | 20:18:00–20:18:36 |
| 2 | 20 | 20:19:46–20:20:21 |
| 3 | 5 | 20:21:47–20:22:23 |
| 3 | 10 | 20:23:33–20:24:11 |
| 3 | 20 | 20:25:21–20:25:57 |

En esta muestra, con 20 VU, tres réplicas registraron p95 de 769,02 ms frente a 821,28 ms con dos, y RAM media total de 350,4 MiB frente a 233,8 MiB. Con 5 VU el p95 fue mayor con tres. Una sola ejecución por combinación no permite atribuir las diferencias exclusivamente al número de réplicas.

La ejecución preliminar de 2 réplicas y 5 VU quedó fuera de la tabla: terminó con cero errores HTTP, pero el primer agregador rechazó su consulta de PostgreSQL por una serie adicional; se corrigió la consulta y se repitió el escenario. Las métricas sintéticas de comprobación de remote write tampoco forman parte de la tabla.

Los resúmenes agregados con ventanas y muestras se conservan localmente en `test-results/k6`, excluidos de Git. Las instrucciones de reproducción, consulta y capturas están en [cloud-k6.md](cloud-k6.md).
