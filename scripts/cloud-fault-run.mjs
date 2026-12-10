import './lib/safe-errors.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { partitionEvents, findRejoined } from './lib/cloud-fault-stats.mjs';

const target = 'zona-racing-cloud-app-3';
const runId = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const base = `test-results/k6/fallo-${runId}`;
const allowed = new Set(['/api/health','/clientes','/inventario','/reparaciones']);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, stream, stopped = false, restarted = false, exited = false, exitCode = null;
const events = [];
const markers = { run_id: runId, target, status: 'incompleto', started_at: Date.now() };
function run(exe, args, timeout = 15000) {
  const r = spawnSync(exe, args, { encoding: 'utf8', timeout, windowsHide: true });
  if (r.status !== 0) throw new Error();
  return (r.stdout || '').trim();
}
function inspect(template) { return run('docker', ['inspect', '--format', template, target]); }
function state() { return inspect('{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{.State.FinishedAt}}'); }
function address() { return inspect('{{(index .NetworkSettings.Networks "zona-racing-cloud_backend").IPAddress}}'); }
try {
  await mkdir('test-results/k6', {recursive:true});
  run('node', ['scripts/cloud-k6-preflight.mjs'], 20000);
  run('node', ['scripts/cloud-monitor-check.mjs','3'], 20000);
  if (inspect('{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.service"}}') !== 'zona-racing-cloud|app' || !state().startsWith('running|healthy|')) throw new Error();
  markers.backend_before = address();
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(markers.backend_before)) throw new Error();
  stream = createWriteStream(`${base}-solicitudes.jsonl`, {flags:'wx'});
  await new Promise((resolve,reject)=>{stream.once('open',resolve);stream.once('error',reject)});
  const args=['compose','-f','compose.cloud.yaml','--profile','loadtest','run','--rm','--no-deps','-e','VUS=5','-e','REPLICAS=3','-e',`RUN_ID=${runId}`,'-e','CLOUD_VERIFIED=1','k6','run','--include-system-env-vars','--quiet','--no-summary','--log-format','raw','-o','experimental-prometheus-rw','/scripts/fault-read.js'];
  child=spawn('docker',args,{windowsHide:true,stdio:['ignore','ignore','pipe']});
  child.on('error',()=>{exited=true;exitCode=1});
  child.on('close',code=>{exited=true;exitCode=code});
  const lines=createInterface({input:child.stderr});
  lines.on('line',line=>{
    if (!line.startsWith('ZR_FAULT_EVENT:')) return;
    try { const x=JSON.parse(line.slice('ZR_FAULT_EVENT:'.length));
      if (!allowed.has(x.route) || !Number.isInteger(x.status) || x.status<0 || x.status>599 || !Number.isFinite(x.t) || !Number.isFinite(x.ms) || x.ms<0 || !Array.isArray(x.upstreams)) return;
      const safe={t:x.t,route:x.route,status:x.status,ms:x.ms,upstreams:x.upstreams.filter(y=>typeof y==='string' && /^(\d{1,3}\.){3}\d{1,3}:3000$/.test(y)).slice(0,4)};
      events.push(safe); stream.write(JSON.stringify(safe)+'\n');
    } catch { /* never expose third-party output */ }
  });
  let deadline=Date.now()+60000;
  while (!exited && Date.now()<deadline && (!events.length || Date.now()-events[0].t<20000)) { if (!state().startsWith('running|')) throw new Error(); await sleep(1000); }
  if (exited || !events.length || Date.now()-events[0].t<20000) throw new Error();
  markers.baseline_ready_at=Date.now();
  console.log(`LISTO: detén manualmente ${target} en Docker Desktop; el reinicio será automático después de 25 segundos.`);
  deadline=Date.now()+135000;
  while (!exited && Date.now()<deadline) {
    const s=state();
    if (s.startsWith('exited|') || s.startsWith('dead|')) {
      stopped=true; markers.stop_observed_at=Date.now();
      const stamp=Date.parse(s.split('|')[2]); markers.stopped_at=Number.isFinite(stamp)?stamp:markers.stop_observed_at;
      console.log('Parada detectada; registrando tráfico con dos réplicas.'); break;
    }
    await sleep(500);
  }
  if (!stopped) throw new Error();
  await sleep(25000);
  markers.restart_requested_at=Date.now();
  run('docker',['start',target]); restarted=true;
  console.log('Reinicio solicitado; esperando salud y reincorporación.');
  deadline=Date.now()+60000;
  while (Date.now()<deadline) {
    const s=state();
    if (!markers.running_observed_at && s.startsWith('running|')) { markers.running_observed_at=Date.now(); markers.backend_after=address(); }
    if (s.startsWith('running|healthy|')) { markers.healthy_observed_at=Date.now(); break; }
    await sleep(500);
  }
  if (!markers.healthy_observed_at) throw new Error();
  console.log('Réplica saludable; continúa la observación posterior.');
  while (!exited && Date.now()<markers.healthy_observed_at+20000) await sleep(1000);
  if (exited && exitCode !== 0) throw new Error();
  markers.observation_complete_at=Date.now();
  console.log('Observación posterior completada; esperando el cierre natural de k6.');
  while (!exited) await sleep(1000);
  if (exitCode !== 0) throw new Error();
  markers.status='completo';
} catch {
  console.error('La prueba terminó sin completar todas las fases; se conservarán los datos disponibles.');
  process.exitCode=1;
} finally {
  if (stopped && !restarted) { try { markers.recovery_fallback_at=Date.now(); run('docker',['start',target]); restarted=true; } catch { console.error('No se pudo reiniciar la réplica; requiere atención manual.'); process.exitCode=1; } }
  if (child && !exited) {
    console.log('Esperando el cierre natural de k6 para conservar los datos.');
    while (!exited) {
      if (!stopped && !restarted) {
        try {
          if (state().startsWith('exited|')) { markers.late_stop_observed_at=Date.now(); run('docker',['start',target]); restarted=true; console.log('Se detectó una parada tardía y se reinició la réplica.'); }
        } catch { console.error('No se pudo comprobar o recuperar la réplica.'); process.exitCode=1; }
      }
      await sleep(1000);
    }
  }
  if (stream) await new Promise(resolve=>stream.end(resolve));
  markers.phases=partitionEvents(events, markers);
  const rejoined=findRejoined(events, markers);
  if (rejoined) markers.first_rejoined_at=rejoined.t;
  markers.recovery={to_running_ms:markers.running_observed_at&&markers.restart_requested_at?markers.running_observed_at-markers.restart_requested_at:null,to_healthy_ms:markers.healthy_observed_at&&markers.restart_requested_at?markers.healthy_observed_at-markers.restart_requested_at:null,to_functional_rejoin_ms:markers.first_rejoined_at&&markers.restart_requested_at?markers.first_rejoined_at-markers.restart_requested_at:null};
  markers.event_count=events.length; markers.finished_at=Date.now();
  if (markers.status === 'completo' && (!markers.first_rejoined_at || !markers.phases.durante.functional_requests || !markers.phases.despues.functional_requests)) { markers.status='ejecutado_sin_reincorporacion_verificada'; process.exitCode=1; }
  try {
    const queries={solicitudes:`sum by (ruta) (rate(k6_zr_fault_requests_total{corrida="${runId}"}[20s]))`,fallos:`sum by (ruta) (rate(k6_zr_fault_failures_total{corrida="${runId}"}[20s]))`,p95:`k6_zr_fault_latency_ms_p95{corrida="${runId}"}`,replicas:'count(up{job="replicas"} == 1) or vector(0)',procesos:'count(zr_process_healthy == 1) or vector(0)',http:'probe_success{job="http"}',postgres:'pg_up{job="postgres"}',cpu:'sum(rate(zr_container_cpu_seconds_total[1m]))',ram:'sum(zr_container_memory_bytes)'};
    const evidence={run_id:runId,start:Math.floor(markers.started_at/1000),end:Math.ceil(markers.finished_at/1000),step:5,series:{}};
    for (const [key, query] of Object.entries(queries)) {
      const url=new URL('http://127.0.0.1:9090/api/v1/query_range');
      for (const [k,v] of Object.entries({query,start:evidence.start,end:evidence.end,step:evidence.step})) url.searchParams.set(k,String(v));
      const response=await fetch(url,{signal:AbortSignal.timeout(10000)}); const data=await response.json();
      if (!response.ok || data.status !== 'success') throw new Error();
      evidence.series[key]=data.data.result.map(x=>({ruta:allowed.has(x.metric.ruta)?x.metric.ruta:null,values:x.values.filter(v=>Array.isArray(v)&&Number.isFinite(Number(v[0]))&&Number.isFinite(Number(v[1])))}));
    }
    await writeFile(`${base}-prometheus.json`,JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
    markers.prometheus_saved=true;
  } catch { markers.prometheus_saved=false; console.error('No se pudieron guardar todas las series de Prometheus.'); process.exitCode=1; }
  try { await writeFile(`${base}-resumen.json`,JSON.stringify(markers,null,2)+'\n',{flag:'wx'}); console.log(`Evidencia agregada: ${base}-resumen.json`); } catch { console.error('No se pudo guardar el resumen; conserva el archivo de solicitudes.'); process.exitCode=1; }
}
