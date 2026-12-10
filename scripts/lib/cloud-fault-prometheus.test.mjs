import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectFaultSeries} from './cloud-fault-prometheus.mjs';
test('conserva series correctas si una consulta falla sin publicar errores originales',async()=>{
 const request=async u=>{const q=u.searchParams.get('query');if(q.includes('probe_success'))throw new Error('mensaje privado');return {ok:true,json:async()=>({status:'success',data:{result:[{metric:{ruta:'/clientes',irrelevante:'oculto'},values:[[1,'2']]}]}})};};
 const r=await collectFaultSeries({runId:'20261210000000',start:1,end:5,request});
 assert.equal(r.errors.http,'NO_DISPONIBLE');assert.equal(r.series.http.length,0);
 assert.equal(r.series.p95[0].ruta,'/clientes');assert.equal(r.series.p95[0].irrelevante,undefined);
 assert.ok(!JSON.stringify(r).includes('mensaje privado'));
});
test('un servidor inaccesible produce evidencia con errores constantes',async()=>{
 const r=await collectFaultSeries({runId:'20261210000000',start:1,end:1,request:async()=>{throw new Error('privado')}});
 assert.equal(Object.keys(r.errors).length,9);assert.equal(r.end,2);assert.ok(!JSON.stringify(r).includes('privado'));
});
