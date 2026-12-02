import { writeFileSync } from 'node:fs';
const p = [];
function panel(title, expr, unit, type = 'timeseries', datasource = 'prometheus', width = 12, options = {}) {
  const i = p.length;
  p.push({ id: i + 1, title, type, datasource: { type: datasource, uid: datasource }, gridPos: { x: (i % 2) * 12, y: Math.floor(i / 2) * 8, w: width, h: 8 }, targets: [{ refId: 'A', expr, datasource: { type: datasource, uid: datasource }, ...(datasource === 'loki' ? { queryType: 'range' } : { legendFormat: '{{instance}}' }) }], fieldConfig: { defaults: { unit, min: 0 }, overrides: [] }, options });
}
panel('CPU por réplica (núcleos)', 'rate(zr_container_cpu_seconds_total[1m])', 'short');
panel('RAM por réplica / límite', 'zr_container_memory_bytes', 'bytes');
p[1].targets[0].legendFormat = 'uso {{instance}}';
p[1].targets.push({ refId: 'B', expr: 'zr_container_memory_limit_bytes', legendFormat: 'límite {{instance}}', datasource: { type: 'prometheus', uid: 'prometheus' } });
panel('Espacio disponible del filesystem de /app', 'zr_filesystem_available_bytes', 'bytes');
panel('Espacio total del filesystem de /app', 'zr_filesystem_size_bytes', 'bytes');
panel('Disponibilidad HTTPS a través de Nginx (1 = disponible)', 'probe_success{job="http"}', 'short');
panel('Latencia total de la sonda HTTPS', 'probe_duration_seconds{job="http"}', 's');
panel('Salud HTTP de cada proceso (1 = saludable)', 'zr_process_healthy', 'short');
panel('Exportador de cada réplica accesible (1 = sí)', 'up{job="replicas"}', 'short');
panel('PostgreSQL accesible (1 = sí)', 'pg_up{job="postgres"}', 'short');
panel('Exportador PostgreSQL accesible (1 = sí)', 'up{job="postgres"}', 'short');
panel('Cantidad de réplicas monitorizadas', 'count(up{job="replicas"} == 1) or vector(0)', 'short');
panel('Eventos permitidos del monitor (sin logs de aplicación)', '{service="zona-racing",source="monitor"}', 'short', 'logs', 'loki');
writeFileSync('infra/grafana/dashboards/zona-racing.json', JSON.stringify({ uid: 'zona-racing-cloud', title: 'ZONA RACING - Servicios Cloud', schemaVersion: 39, version: 1, refresh: '10s', time: { from: 'now-15m', to: 'now' }, tags: ['cloud', 'zona-racing'], panels: p }, null, 2) + '\n');
