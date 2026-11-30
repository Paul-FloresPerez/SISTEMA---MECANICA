import nextEnv from '@next/env'; import {Pool,neonConfig} from '@neondatabase/serverless'; import ws from 'ws'; import {randomUUID} from 'node:crypto'; import assert from 'node:assert/strict';
nextEnv.loadEnvConfig(process.cwd()); neonConfig.webSocketConstructor=ws;
const {createRepairForSession,listRepairsForSession}=await import('../src/repairs/service');
const pool=new Pool({connectionString:process.env.DATABASE_URL_UNPOOLED,max:1}); const c=await pool.connect();
const org=randomUUID(), workshop=randomUUID(), otherWorkshop=randomUUID(),customer=randomUUID(),otherCustomer=randomUUID(),moto=randomUUID();
const roles=['admin','workshop_manager','mechanic','cashier'] as const;
const actors=roles.map(role=>({sessionId:randomUUID(),userId:randomUUID(),name:`TEST REPAIR ${role}`,organizationId:org,workshopId:workshop,role,mustChangePassword:false}));
let created=false;
try {
 await c.query('BEGIN');
 await c.query("INSERT INTO organizations(id,name) VALUES($1,'TEST REPAIR')",[org]);
 await c.query("INSERT INTO workshops(id,organization_id,name) VALUES($1,$3,'TEST A'),($2,$3,'TEST B')",[workshop,otherWorkshop,org]);
 await c.query("INSERT INTO customers(id,organization_id,workshop_id,full_name) VALUES($1,$3,$4,'Cliente original'),($2,$3,$4,'Otro cliente')",[customer,otherCustomer,org,workshop]);
 await c.query("INSERT INTO motorcycles(id,organization_id,workshop_id,customer_id,brand,model,plate) VALUES($1,$2,$3,$4,'Marca','Modelo',NULL)",[moto,org,workshop,customer]);
 for(const a of actors) {await c.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)',[a.userId,a.name,`test-${a.userId}`]); await c.query("INSERT INTO user_credentials(user_id,password_hash) VALUES($1,'test')",[a.userId]); await c.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)',[a.userId,org,workshop,a.role]); await c.query("INSERT INTO sessions(id,user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')",[a.sessionId,a.userId,org,workshop,randomUUID()]); }
 await c.query('COMMIT'); created=true;
 const [admin,manager,mechanic,cashier]=actors;
 const base={requestId:randomUUID(),customerId:customer,motorcycleId:moto,problem:'Falla al encender',mileage:'',mechanicId:mechanic.userId,estimatedDelivery:''};
 await assert.rejects(createRepairForSession(cashier,base));
 await assert.rejects(createRepairForSession(admin,{...base,customerId:otherCustomer}));
 await assert.rejects(createRepairForSession(admin,{...base,estimatedDelivery:'2026-02-30'}));
 const pair=await Promise.allSettled([createRepairForSession(admin,base),createRepairForSession(admin,base)]); assert.equal(pair.filter(r=>r.status==='fulfilled').length,1);
 const [managerOrder,mechanicOrder]=await Promise.all([createRepairForSession(manager,{...base,requestId:randomUUID()}),createRepairForSession(mechanic,{...base,requestId:randomUUID(),mileage:'42'})]);
 assert.notEqual(managerOrder.code,mechanicOrder.code);
 const rows=await c.query('SELECT id,code,status,quoted_total,customer_name_snapshot,motorcycle_snapshot,plate_snapshot,mileage_at_entry FROM repair_orders WHERE workshop_id=$1 ORDER BY code',[workshop]);
 assert.equal(rows.rowCount,3); assert.equal(new Set(rows.rows.map(x=>x.code)).size,3); assert.ok(rows.rows.every(x=>x.status==='received' && x.quoted_total===null && x.customer_name_snapshot==='Cliente original' && x.motorcycle_snapshot==='Marca Modelo' && x.plate_snapshot===null));
 assert.equal(rows.rows.filter(x=>x.mileage_at_entry===null).length,2); assert.equal(rows.rows.filter(x=>x.mileage_at_entry===42).length,1);
 const history=await c.query("SELECT count(*)::int n FROM repair_status_history h JOIN repair_orders r ON r.id=h.repair_order_id WHERE r.workshop_id=$1 AND h.previous_status IS NULL AND h.next_status='received'",[workshop]); assert.equal(history.rows[0].n,3);
 await c.query("UPDATE customers SET full_name='Nombre editado' WHERE id=$1",[customer]); await c.query("UPDATE motorcycles SET model='Modelo editado' WHERE id=$1",[moto]);
 const listed=await listRepairsForSession(cashier); assert.equal(listed.length,3); assert.ok(listed.every(x=>x.customer==='Cliente original' && x.motorcycle==='Marca Modelo' && !('quotedTotal' in x)));
 assert.equal((await listRepairsForSession({...cashier,workshopId:otherWorkshop})).length,0);
 await c.query('UPDATE sessions SET revoked_at=now() WHERE id=$1',[mechanic.sessionId]); await assert.rejects(createRepairForSession(mechanic,{...base,requestId:randomUUID()}));
 await c.query("UPDATE memberships SET role='cashier' WHERE user_id=$1",[manager.userId]); await assert.rejects(createRepairForSession(manager,{...base,requestId:randomUUID()}));
 console.log('Recepción real: roles, concurrencia, duplicados, consecutivos, historial, snapshots, aislamiento y revocación comprobados.');
} finally {
 if(created) {await c.query('BEGIN'); try {
  await c.query('DELETE FROM repair_status_history WHERE repair_order_id IN (SELECT id FROM repair_orders WHERE organization_id=$1)',[org]);
  await c.query('DELETE FROM repair_orders WHERE organization_id=$1',[org]); await c.query('DELETE FROM document_sequences WHERE workshop_id IN ($1,$2)',[workshop,otherWorkshop]);
  await c.query('DELETE FROM motorcycles WHERE organization_id=$1',[org]); await c.query('DELETE FROM customers WHERE organization_id=$1',[org]);
  await c.query('DELETE FROM sessions WHERE organization_id=$1',[org]); await c.query('DELETE FROM memberships WHERE organization_id=$1',[org]);
  await c.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[actors.map(a=>a.userId)]); await c.query('DELETE FROM workshops WHERE organization_id=$1',[org]); await c.query("DELETE FROM organizations WHERE id=$1 AND name='TEST REPAIR'",[org]); await c.query('COMMIT');
 } catch(e) {await c.query('ROLLBACK');throw e;} } else await c.query('ROLLBACK');
 c.release(); await pool.end();
}
