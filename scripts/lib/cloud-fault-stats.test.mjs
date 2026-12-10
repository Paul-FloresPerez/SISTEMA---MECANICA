import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile, phaseStats, partitionEvents, findRejoined } from './cloud-fault-stats.mjs';
test('phase boundaries preserve errors and distinguish authenticated routes', () => {
  const e = [
    {t:9,route:'/clientes',status:200,ms:10,upstreams:['172.19.0.2:3000']},
    {t:10,route:'/api/health',status:502,ms:20,upstreams:[]},
    {t:15,route:'/reparaciones',status:307,ms:30,upstreams:[]},
    {t:20,route:'/inventario',status:200,ms:40,upstreams:['172.19.0.2:3000']},
    {t:30,route:'/clientes',status:200,ms:50,upstreams:['172.19.0.2:3000']},
  ];
  const marks={stopped_at:10,restart_requested_at:20,healthy_observed_at:30,backend_after:'172.19.0.2'};
  const p=partitionEvents(e,marks);
  assert.equal(p.antes.requests,1); assert.equal(p.durante.requests,2); assert.equal(p.durante.failed,2);
  assert.equal(p.durante.functional_requests,1); assert.equal(p.durante.functional_ok,0);
  assert.equal(p.recuperacion.requests,1); assert.equal(p.despues.requests,1);
  assert.equal(findRejoined(e,marks).t,30);
});
test('empty phases remain empty and p95 is interpolated', () => {
  assert.equal(percentile([],0.95),null); assert.equal(percentile([0,100],0.95),95);
  assert.deepEqual(phaseStats([]).statuses,{});
  const p=partitionEvents([{t:1,route:'/clientes',status:200,ms:3,upstreams:[]}],{});
  assert.equal(p.antes.requests,1); assert.equal(p.durante.requests,0); assert.equal(p.despues.requests,0);
  assert.equal(findRejoined([],{}),undefined);
});
test('reincorporación toma la primera respuesta por tiempo aun si llegan desordenadas', () => {
  const e=[{t:40,route:'/clientes',status:200,ms:1,upstreams:['172.19.0.2:3000']},{t:31,route:'/inventario',status:200,ms:1,upstreams:['172.19.0.2:3000']}];
  assert.equal(findRejoined(e,{healthy_observed_at:30,backend_after:'172.19.0.2'}).t,31);
});
