import { writeFileSync } from 'node:fs';
const panels=[];
function add(title,expr,unit,legend='{{ruta}} {{corrida}}') { const i=panels.length; panels.push({id:i+1,title,type:'timeseries',datasource:{type:'prometheus',uid:'prometheus'},gridPos:{x:i%2*12,y:Math.floor(i/2)*8,w:12,h:8},targets:[{refId:'A',expr,legendFormat:legend}],fieldConfig:{defaults:{unit,min:0},overrides:[]}}); }
add('Solicitudes autenticadas por ruta (20 s)','sum by (ruta,corrida) (rate(k6_zr_fault_requests_total[20s]))','reqps');
add('Respuestas distintas de 200 por ruta (20 s)','sum by (ruta,corrida) (rate(k6_zr_fault_failures_total[20s]))','reqps');
add('Latencia p95 por intervalo de envío','k6_zr_fault_latency_ms_p95','s');
add('Réplicas descubiertas y accesibles','count(up{job="replicas"} == 1) or vector(0)','short','Réplicas');
add('Salud HTTP por Nginx','probe_success{job="http"}','short','Sonda');
add('PostgreSQL cloud','pg_up{job="postgres"}','short','PostgreSQL');
add('CPU de réplicas','sum(rate(zr_container_cpu_seconds_total[1m]))','short','Núcleos');
add('RAM de réplicas','sum(zr_container_memory_bytes)','bytes','RAM');
writeFileSync('infra/grafana/dashboards/zona-racing-fallo.json',JSON.stringify({uid:'zona-racing-fallo',title:'ZONA RACING - Tolerancia a fallos',schemaVersion:39,version:1,refresh:'10s',time:{from:'now-15m',to:'now'},tags:['cloud','k6','fallos'],panels},null,2)+'\n');
