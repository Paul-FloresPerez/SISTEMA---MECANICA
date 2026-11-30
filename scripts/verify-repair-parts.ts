import './lib/safe-errors.mjs';
import nextEnv from '@next/env';import {Pool,neonConfig} from '@neondatabase/serverless';import ws from 'ws';import {randomUUID as id} from 'node:crypto';import assert from 'node:assert/strict';
nextEnv.loadEnvConfig(process.cwd());neonConfig.webSocketConstructor=ws;
const {addRepairPartForSession,listRepairPartsForSession}=await import('../src/repairs/service');
const {registerInitialStockForSession}=await import('../src/inventory/service');
const pool=new Pool({connectionString:process.env.DATABASE_URL_UNPOOLED,max:1}),c=await pool.connect();
const txPool=(globalThis as typeof globalThis & {neonTransactionPool?:Pool}).neonTransactionPool;
const keep=setInterval(()=>{void c.query('SELECT 1').catch(()=>{});},15000);
const [org,shop,otherShop,customer,moto,order,order2,product,location,foreignLocation]=Array.from({length:10},id);
const roles=['admin','workshop_manager','mechanic','cashier'] as const;
const actors=roles.map(role=>({sessionId:id(),userId:id(),name:`TEST PART ${role}`,organizationId:org,workshopId:shop,role,mustChangePassword:false}));let created=false;
try{
 await c.query('BEGIN');await c.query("INSERT INTO organizations(id,name) VALUES($1,'TEST REPAIR PARTS')",[org]);
 await c.query("INSERT INTO workshops(id,organization_id,name) VALUES($1,$3,'A'),($2,$3,'B')",[shop,otherShop,org]);
 await c.query("INSERT INTO customers(id,organization_id,workshop_id,full_name) VALUES($1,$2,$3,'TEST')",[customer,org,shop]);
 await c.query("INSERT INTO motorcycles(id,organization_id,workshop_id,customer_id,brand,model) VALUES($1,$2,$3,$4,'Test','Moto')",[moto,org,shop,customer]);
 await c.query("INSERT INTO repair_orders(id,organization_id,workshop_id,customer_id,motorcycle_id,code,customer_name_snapshot,motorcycle_snapshot,reported_problem) VALUES($1,$3,$4,$5,$6,'R1','TEST','MOTO','fallo'),($2,$3,$4,$5,$6,'R2','TEST','MOTO','fallo')",[order,order2,org,shop,customer,moto]);
 await c.query("INSERT INTO products(id,organization_id,workshop_id,sku,name) VALUES($1,$2,$3,'TEST','Repuesto')",[product,org,shop]);
 await c.query("INSERT INTO stock_locations(id,workshop_id,name,is_default) VALUES($1,$3,'Principal',true),($2,$4,'Ajeno',true)",[location,foreignLocation,shop,otherShop]);
 for(const a of actors){await c.query('INSERT INTO users(id,full_name,username) VALUES($1,$2,$3)',[a.userId,a.name,`test-${a.userId}`]);await c.query("INSERT INTO user_credentials(user_id,password_hash) VALUES($1,'test')",[a.userId]);await c.query('INSERT INTO memberships(user_id,organization_id,workshop_id,role) VALUES($1,$2,$3,$4)',[a.userId,org,shop,a.role]);await c.query("INSERT INTO sessions(id,user_id,organization_id,workshop_id,token_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 day')",[a.sessionId,a.userId,org,shop,id()]);}
 await c.query('COMMIT');created=true;
 const [admin,manager,mechanic,cashier]=actors;
 await registerInitialStockForSession(admin,{productId:product,locationId:location,quantity:'3',unitCost:'3.333333'});
 const line={requestId:id(),orderId:order,revision:0,source:'inventory' as const,productId:product,locationId:location,description:'',quantity:'1',notes:'Prueba'};
 await assert.rejects(addRepairPartForSession(cashier,line));
 await assert.rejects(addRepairPartForSession(mechanic,{...line,locationId:foreignLocation}));
 await assert.rejects(addRepairPartForSession(mechanic,{...line,quantity:'4'}));
 const pair=await Promise.allSettled([addRepairPartForSession(mechanic,line),addRepairPartForSession(mechanic,line)]);assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);
 let data=await c.query('SELECT l.unit_cost_snapshot,m.unit_cost_applied,m.total_cost_applied,b.quantity_on_hand FROM repair_lines l JOIN inventory_movements m ON m.id=l.inventory_movement_id JOIN inventory_balances b ON b.product_id=m.product_id AND b.stock_location_id=m.stock_location_id WHERE l.id=$1',[line.requestId]);assert.deepEqual(data.rows[0],{unit_cost_snapshot:'3.333333',unit_cost_applied:'3.333333',total_cost_applied:'3.33',quantity_on_hand:'2.000'});
 const customerPart={...line,requestId:id(),revision:1,source:'customer' as const,productId:'',locationId:'',description:'Pieza del cliente',quantity:'0.500',notes:'Entregada por cliente'};
 await addRepairPartForSession(manager,customerPart);await assert.rejects(addRepairPartForSession(admin,{...customerPart,requestId:id()}));
 const before=await c.query('SELECT count(*)::int n FROM inventory_movements WHERE organization_id=$1',[org]);assert.equal(before.rows[0].n,2);
 const adminView=await listRepairPartsForSession(admin,order),mechanicView=await listRepairPartsForSession(mechanic,order),cashierView=await listRepairPartsForSession(cashier,order);assert.equal(adminView.length,2);assert.ok(adminView.some(x=>'unitCost' in x));for(const row of [...mechanicView,...cashierView]){assert.equal('unitCost' in row,false);assert.equal('totalCost' in row,false);}
 const race=await Promise.allSettled([addRepairPartForSession(admin,{...line,requestId:id(),orderId:order,revision:2,quantity:'2'}),addRepairPartForSession(mechanic,{...line,requestId:id(),orderId:order2,revision:0,quantity:'2'})]);assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
 data=await c.query('SELECT quantity_on_hand,inventory_value,average_unit_cost FROM inventory_balances WHERE product_id=$1',[product]);assert.deepEqual(data.rows[0],{quantity_on_hand:'0.000',inventory_value:'0.00',average_unit_cost:'0.000000'});
 await c.query("UPDATE repair_orders SET status='ready' WHERE id=$1",[order]);const rev=(await c.query('SELECT revision FROM repair_orders WHERE id=$1',[order])).rows[0].revision;await assert.rejects(addRepairPartForSession(admin,{...customerPart,requestId:id(),revision:rev}));
 await c.query('UPDATE sessions SET revoked_at=now() WHERE id=$1',[mechanic.sessionId]);await assert.rejects(addRepairPartForSession(mechanic,{...customerPart,requestId:id(),revision:rev}));
 const counts=await c.query('SELECT (SELECT count(*)::int FROM payments WHERE organization_id=$1) payments,(SELECT count(*)::int FROM operating_expenses WHERE organization_id=$1) expenses',[org]);assert.deepEqual(counts.rows[0],{payments:0,expenses:0});
 console.log('Repuestos: precisión, permisos, aislamiento, revisión, duplicados, concurrencia y atomicidad verificados en Neon.');
}finally{clearInterval(keep);if(created){await c.query('BEGIN');try{await c.query('DELETE FROM audit_logs WHERE organization_id=$1',[org]);await c.query('DELETE FROM repair_lines WHERE repair_order_id IN (SELECT id FROM repair_orders WHERE organization_id=$1)',[org]);await c.query('DELETE FROM inventory_movements WHERE organization_id=$1',[org]);await c.query('DELETE FROM inventory_balances WHERE organization_id=$1',[org]);await c.query('DELETE FROM repair_orders WHERE organization_id=$1',[org]);await c.query('DELETE FROM motorcycles WHERE organization_id=$1',[org]);await c.query('DELETE FROM customers WHERE organization_id=$1',[org]);await c.query('DELETE FROM sessions WHERE organization_id=$1',[org]);await c.query('DELETE FROM memberships WHERE organization_id=$1',[org]);await c.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[actors.map(a=>a.userId)]);await c.query('DELETE FROM products WHERE organization_id=$1',[org]);await c.query('DELETE FROM stock_locations WHERE workshop_id IN ($1,$2)',[shop,otherShop]);await c.query('DELETE FROM workshops WHERE organization_id=$1',[org]);await c.query('DELETE FROM organizations WHERE id=$1',[org]);await c.query('COMMIT')}catch(e){await c.query('ROLLBACK');throw e}}else await c.query('ROLLBACK');c.release();await pool.end();await txPool?.end();}
