import { writeFileSync } from 'node:fs';
const panels = [];
function add(title, expr, unit) {
  const i = panels.length;
  panels.push({ id: i + 1, title, type: 'timeseries', datasource: { type: 'prometheus', uid: 'prometheus' }, gridPos: { x: i % 2 * 12, y: Math.floor(i / 2) * 8, w: 12, h: 8 }, targets: [{ refId: 'A', expr, legendFormat: '{{replicas}} réplicas / {{usuarios}} VU' }], fieldConfig: { defaults: { unit, min: 0 }, overrides: [] } });
}
add('Solicitudes por segundo (ventana 1 minuto)', 'sum by (replicas, usuarios) (rate(k6_zr_requests_total[1m]))', 'reqps');
add('Errores HTTP por segundo (ventana 1 minuto)', 'sum by (replicas, usuarios) (rate(k6_zr_http_errors_total[1m]))', 'reqps');
add('Latencia promedio por intervalo de envío', 'k6_zr_response_ms_avg', 's');
add('Latencia p95 por intervalo de envío', 'k6_zr_response_ms_p95', 's');
add('CPU total de las réplicas (núcleos)', 'sum(rate(zr_container_cpu_seconds_total[1m]))', 'short');
add('RAM total de las réplicas', 'sum(zr_container_memory_bytes)', 'bytes');
add('Réplicas accesibles', 'count(up{job="replicas"} == 1) or vector(0)', 'short');
add('Neon disponible (pg_up)', 'pg_up{job="postgres"}', 'short');
writeFileSync('infra/grafana/dashboards/zona-racing-k6.json', JSON.stringify({ uid: 'zona-racing-k6', title: 'ZONA RACING - Pruebas k6', schemaVersion: 39, version: 1, refresh: '10s', time: { from: 'now-15m', to: 'now' }, tags: ['cloud', 'k6'], panels }, null, 2) + '\n');
