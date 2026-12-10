import './lib/safe-errors.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { partitionEvents, findRejoined } from './lib/cloud-fault-stats.mjs';
import { collectFaultSeries } from './lib/cloud-fault-prometheus.mjs';

const target = 'zona-racing-cloud-app-3';
const runId = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const base = `test-results/k6/fallo-${runId}`;
const workload = `zona-racing-cloud-k6-fallo-${runId}`;
const allowed = new Set(['/api/health','/clientes','/inventario','/reparaciones']);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const explanations = {
  docker: 'Docker no está disponible. Abre Docker Desktop y espera a que el motor esté iniciado.',
  prometheus_grafana: 'Prometheus o Grafana no están listos. Comprueba los servicios del proyecto y vuelve a intentar.',
  neon_o_configuracion: 'No se pudo verificar Neon cloud, la cuenta o la configuración de las réplicas. Revisa los archivos privados sin mostrarlos.',
  monitoreo_o_replicas: 'Las tres réplicas o sus métricas no alcanzaron el estado esperado.',
  identidad_replica: 'No se pudo identificar una réplica saludable del proyecto ZONA RACING.',
  linea_base_k6: 'k6 no estableció una línea base autenticada o se detuvo antes de tiempo.',
  espera_parada_manual: 'No se detectó la parada dentro de la ventana. No detengas la réplica después del aviso.',
  reinicio_replica: 'La réplica no se reinició o no alcanzó el estado healthy en el plazo previsto.',
  cierre_k6: 'k6 no finalizó de la forma esperada.',
};
let child, stream, stopped = false, restarted = false, exited = false, exitCode = null, intentionalStop = false, signalConfirmed = false;
let stage = 'inicio';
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
async function ready(url) { try { const r=await fetch(url,{signal:AbortSignal.timeout(3000)}); return r.ok; } catch { return false; } }
function stopWorkload() {
  if (!child || exited || intentionalStop) return;
  intentionalStop=true; markers.workload_stop_requested_at=Date.now();
  try { run('docker',['kill','--signal=INT',workload]); } catch { intentionalStop=false; console.error('No se pudo cerrar k6 anticipadamente; se esperará su cierre natural.'); }
}
try {
  await mkdir('test-results/k6', {recursive:true});
  stage='docker';
  run('docker',['info','--format','{{.ServerVersion}}']);
  console.log('Docker disponible. Verificando Prometheus y Grafana; se esperará hasta 90 segundos si están arrancando.');
  stage='prometheus_grafana';
  const servicesDeadline=Date.now()+90000;
  let servicesReady=false;
  while (Date.now()<servicesDeadline) {
    if (await ready('http://127.0.0.1:9090/-/ready') && await ready('http://127.0.0.1:3002/api/health')) { servicesReady=true; break; }
    await sleep(3000);
  }
  if (!servicesReady) throw new Error();
  console.log('Prometheus y Grafana disponibles. Esperando hasta 90 segundos a Neon, la configuración y las tres réplicas.');
  stage='neon_o_configuracion';
  const preflightDeadline=Date.now()+90000;
  let preflightReady=false;
  while (Date.now()<preflightDeadline) {
    try { run('node', ['scripts/cloud-k6-preflight.mjs'], 20000); preflightReady=true; break; } catch { await sleep(5000); }
  }
  if (!preflightReady) throw new Error();
  stage='monitoreo_o_replicas';
  const metricsDeadline=Date.now()+90000;
  let metricsReady=false;
  while (Date.now()<metricsDeadline) {
    try { run('node', ['scripts/cloud-monitor-check.mjs','3'], 20000); metricsReady=true; break; } catch { await sleep(5000); }
  }
  if (!metricsReady) throw new Error();
  stage='identidad_replica';
  if (inspect('{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.service"}}') !== 'zona-racing-cloud|app' || !state().startsWith('running|healthy|')) throw new Error();
  markers.backend_before = address();
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(markers.backend_before)) throw new Error();
  stream = createWriteStream(`${base}-solicitudes.jsonl`, {flags:'wx'});
  await new Promise((resolve,reject)=>{stream.once('open',resolve);stream.once('error',reject)});
  const args=['compose','-f','compose.cloud.yaml','--profile','loadtest','run','--name',workload,'--rm','--no-deps','-e','VUS=5','-e','REPLICAS=3','-e',`RUN_ID=${runId}`,'-e','CLOUD_VERIFIED=1','k6','run','--include-system-env-vars','--quiet','--no-summary','--log-format','raw','-o','experimental-prometheus-rw','/scripts/fault-read.js'];
  child=spawn('docker',args,{windowsHide:true,stdio:['ignore','ignore','pipe']});
  child.on('error',()=>{exited=true;exitCode=1});
  child.on('close',code=>{exited=true;exitCode=code});
  const lines=createInterface({input:child.stderr});
  lines.on('line',line=>{
    if (line.includes("received a 'interrupt' signal")) signalConfirmed=true;
    if (!line.startsWith('ZR_FAULT_EVENT:')) return;
    try { const x=JSON.parse(line.slice('ZR_FAULT_EVENT:'.length));
      if (!allowed.has(x.route) || !Number.isInteger(x.status) || x.status<0 || x.status>599 || !Number.isFinite(x.t) || !Number.isFinite(x.ms) || x.ms<0 || !Array.isArray(x.upstreams)) return;
      const safe={t:x.t,route:x.route,status:x.status,ms:x.ms,upstreams:x.upstreams.filter(y=>typeof y==='string' && /^(\d{1,3}\.){3}\d{1,3}:3000$/.test(y)).slice(0,4)};
      events.push(safe); stream.write(JSON.stringify(safe)+'\n');
    } catch { /* never expose third-party output */ }
  });
  console.log('Neon y tres réplicas verificadas. Iniciando k6 y recopilando al menos 20 segundos de línea base.');
  stage='linea_base_k6';
  let deadline=Date.now()+60000;
  while (!exited && Date.now()<deadline && (!events.length || Date.now()-events[0].t<20000)) { if (!state().startsWith('running|')) throw new Error(); await sleep(1000); }
  if (exited || !events.length || Date.now()-events[0].t<20000) throw new Error();
  markers.baseline_ready_at=Date.now();
  console.log(`LISTO: durante los próximos 7 minutos, detén únicamente ${target} en Docker Desktop. No lo borres. Se reiniciará automáticamente 25 segundos después de la parada.`);
  stage='espera_parada_manual';
  deadline=Date.now()+420000;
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
  stage='reinicio_replica';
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
  console.log('Observación posterior completada; cerrando k6 de forma controlada.');
  stage='cierre_k6';
  stopWorkload();
  while (!exited) await sleep(1000);
  if (exitCode !== 0 && !(intentionalStop && signalConfirmed)) throw new Error();
  markers.status='completo';
} catch {
  markers.failure_stage=stage;
  console.error(explanations[stage] || 'La prueba no completó todas las fases.');
  console.error('Se conservarán los datos disponibles sin mostrar errores originales.');
  process.exitCode=1;
} finally {
  if (stopped && !restarted) { try { markers.recovery_fallback_at=Date.now(); run('docker',['start',target]); restarted=true; } catch { console.error('No se pudo reiniciar la réplica; requiere atención manual.'); process.exitCode=1; } }
  if (child && !exited) {
    stopWorkload();
    console.log('Esperando a que k6 cierre y conserve los datos.');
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
    const evidence=await collectFaultSeries({runId,start:Math.floor(markers.started_at/1000),end:Math.ceil(markers.finished_at/1000)});
    const requiredSeries = events.length ? Object.keys(evidence.series) : ['replicas','procesos','http','postgres','cpu','ram'];
    for (const key of requiredSeries) if (!evidence.series[key].some(s => s.values.length) && !evidence.errors[key]) evidence.errors[key]='SIN_DATOS';
    await writeFile(`${base}-prometheus.json`,JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
    markers.prometheus_saved=true;
    markers.prometheus_errors=Object.keys(evidence.errors);
    markers.prometheus_complete=markers.prometheus_errors.length===0;
    if (markers.prometheus_errors.length) { if (markers.status==='completo') markers.status='completo_con_metricas_parciales'; console.error('Se guardaron las series disponibles; algunas consultas fallaron o no tenían datos.'); process.exitCode=1; }
  } catch { markers.prometheus_saved=false; console.error('No se pudo escribir el archivo de evidencia de Prometheus.'); process.exitCode=1; }
  try { await writeFile(`${base}-resumen.json`,JSON.stringify(markers,null,2)+'\n',{flag:'wx'}); console.log(`Evidencia agregada: ${base}-resumen.json`); } catch { console.error('No se pudo guardar el resumen; conserva el archivo de solicitudes.'); process.exitCode=1; }
}
