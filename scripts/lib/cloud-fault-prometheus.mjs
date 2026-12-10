const routes = new Set(['/api/health', '/clientes', '/inventario', '/reparaciones']);
export async function collectFaultSeries({runId, start, end, request = fetch}) {
  if (!/^\d{14}$/.test(runId) || !Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error('Parámetros inválidos.');
  const queries={solicitudes:`sum by (ruta) (rate(k6_zr_fault_requests_total{corrida="${runId}"}[20s]))`,fallos:`sum by (ruta) (rate(k6_zr_fault_failures_total{corrida="${runId}"}[20s]))`,p95:`k6_zr_fault_latency_ms_p95{corrida="${runId}"}`,replicas:'count(up{job="replicas"} == 1) or vector(0)',procesos:'count(zr_process_healthy == 1) or vector(0)',http:'probe_success{job="http"}',postgres:'pg_up{job="postgres"}',cpu:'sum(rate(zr_container_cpu_seconds_total[1m]))',ram:'sum(zr_container_memory_bytes)'};
  const evidence={run_id:runId,start,end:Math.max(start+1,end),step:5,series:{},errors:{}};
  const results=await Promise.all(Object.entries(queries).map(async ([key,query])=>{
    try {
      const url=new URL('http://127.0.0.1:9090/api/v1/query_range');
      for(const [k,v] of Object.entries({query,start:evidence.start,end:evidence.end,step:evidence.step})) url.searchParams.set(k,String(v));
      const response=await request(url,{signal:AbortSignal.timeout(5000)});
      if(!response.ok)return [key,[], 'HTTP'];
      const data=await response.json();
      if(data.status!=='success'||!Array.isArray(data.data?.result))return [key,[], 'RESPUESTA'];
      const values=data.data.result.map(x=>({ruta:routes.has(x.metric?.ruta)?x.metric.ruta:null,values:(Array.isArray(x.values)?x.values:[]).filter(v=>Array.isArray(v)&&Number.isFinite(Number(v[0]))&&Number.isFinite(Number(v[1])))}));
      return [key,values,null];
    } catch { return [key,[], 'NO_DISPONIBLE']; }
  }));
  for(const [key,series,error] of results){evidence.series[key]=series;if(error)evidence.errors[key]=error;}
  return evidence;
}
