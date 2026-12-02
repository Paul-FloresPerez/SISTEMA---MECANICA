import './safe-errors.mjs';
import { spawn } from 'node:child_process';
import { readFileSync, statfsSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';

// Only fixed event messages are sent to Loki; never forward application logs.
const replica = os.hostname().replace(/[^a-zA-Z0-9_-]/g, '');
async function event(message) {
  const body = JSON.stringify({ streams: [{ stream: { service: 'zona-racing', source: 'monitor', replica }, values: [[`${BigInt(Date.now()) * 1000000n}`, message]] }] });
  try { const response = await fetch('http://loki:3100/loki/api/v1/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(2000) }); return response.ok; } catch { return false; }
}
const child = spawn('node', ['server.js'], { cwd: '/app', stdio: 'inherit' });
child.on('error', () => { console.error('No se pudo iniciar la aplicación.'); process.exit(1); });
child.on('exit', code => { event('proceso detenido'); process.exit(code || 1); });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { event('detención solicitada'); child.kill(signal); });
let alive = 0;
let previous = -1;
let lastSent = 0;
async function check() {
  try { const r = await fetch('http://127.0.0.1:3000/api/health', { signal: AbortSignal.timeout(3000) }); alive = r.status === 200 ? 1 : 0; } catch { alive = 0; }
  if ((alive !== previous || Date.now() - lastSent >= 30000) && await event(alive ? 'proceso saludable' : 'proceso no disponible')) { previous = alive; lastSent = Date.now(); }
}
setInterval(check, 10000).unref();
setTimeout(check, 3000).unref();
http.createServer((req, res) => {
  if (req.url !== '/metrics') { res.writeHead(404).end(); return; }
  try {
    const cpu = Number(readFileSync('/sys/fs/cgroup/cpu.stat', 'utf8').match(/^usage_usec (\d+)/m)?.[1]) / 1e6;
    const memory = Number(readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim());
    const limitRaw = readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim();
    const limit = limitRaw === 'max' ? 0 : Number(limitRaw);
    const fs = statfsSync('/app');
    if (![cpu, memory, limit, fs.blocks, fs.bavail, fs.bsize].every(Number.isFinite)) throw new Error();
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(`zr_process_info{replica="${replica}"} 1\n# HELP zr_container_cpu_seconds_total CPU del cgroup en segundos.\n# TYPE zr_container_cpu_seconds_total counter\nzr_container_cpu_seconds_total ${cpu}\n# HELP zr_container_memory_bytes Memoria actual del cgroup.\n# TYPE zr_container_memory_bytes gauge\nzr_container_memory_bytes ${memory}\nzr_container_memory_limit_bytes ${limit}\n# HELP zr_filesystem_available_bytes Espacio disponible del sistema de archivos de /app.\n# TYPE zr_filesystem_available_bytes gauge\nzr_filesystem_available_bytes ${fs.bavail * fs.bsize}\nzr_filesystem_size_bytes ${fs.blocks * fs.bsize}\n# HELP zr_process_healthy Salud HTTP local del proceso.\n# TYPE zr_process_healthy gauge\nzr_process_healthy ${alive}\n`);
  } catch { res.writeHead(503).end('Métricas no disponibles\n'); }
}).listen(9101, '0.0.0.0');
