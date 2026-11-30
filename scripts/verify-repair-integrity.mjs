import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { randomUUID as id } from 'node:crypto';
import { readFile } from 'node:fs/promises';

nextEnv.loadEnvConfig(process.cwd());
neonConfig.webSocketConstructor = ws;
const pool = new Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 1 });
const c = await pool.connect();
async function denied(sql, args, constraints) {
  await c.query('SAVEPOINT rejected');
  try { await c.query(sql, args); throw new Error('Expected an integrity violation'); }
  catch (e) { if (!constraints.includes(e.constraint)) throw e; await c.query('ROLLBACK TO SAVEPOINT rejected'); }
  await c.query('RELEASE SAVEPOINT rejected');
}
try {
 await c.query('BEGIN');
 if (process.argv.includes('--preflight')) {
   for (const file of ['drizzle/0007_parallel_golden_guardian.sql', 'drizzle/0008_cold_red_hulk.sql']) for (const sql of (await readFile(file, 'utf8')).split('--> statement-breakpoint')) if (sql.trim()) await c.query(sql);
 }
 const [org, otherOrg, w, w2, otherW, customer, customer2, motorcycle, order, order2, product, otherProduct, loc, movement, line, payment, otherPayment, purchase, directLine, expense] = Array.from({length:20}, id);
 await c.query('INSERT INTO organizations (id,name) VALUES ($1,$2),($3,$4)',[org,'Integrity test',otherOrg,'Other test']);
 await c.query('INSERT INTO workshops (id,organization_id,name) VALUES ($1,$2,$3),($4,$2,$5),($6,$7,$8)',[w,org,'One',w2,'Two',otherW,otherOrg,'Other']);
 await c.query('INSERT INTO customers (id,organization_id,workshop_id,full_name) VALUES ($1,$2,$3,$4),($5,$2,$3,$6)',[customer,org,w,'A',customer2,'B']);
 await c.query('INSERT INTO motorcycles (id,organization_id,workshop_id,customer_id,brand,model) VALUES ($1,$2,$3,$4,$5,$6)',[motorcycle,org,w,customer,'A','B']);
 const insertOrder = 'INSERT INTO repair_orders (id,organization_id,workshop_id,customer_id,motorcycle_id,code,customer_name_snapshot,motorcycle_snapshot,reported_problem) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)';
 await c.query(insertOrder,[order,org,w,customer,motorcycle,'R1','A','B','test']);
 await denied(insertOrder,[id(),org,w,customer2,motorcycle,'R2','B','B','test'],['repair_orders_motorcycle_owner_fk']);
 await denied(insertOrder,[id(),org,w2,customer,motorcycle,'R2','A','B','test'],['repair_orders_motorcycle_owner_fk']);
 await denied('UPDATE motorcycles SET customer_id=$1 WHERE id=$2',[customer2,motorcycle],['repair_orders_motorcycle_owner_fk']);
 await c.query(insertOrder,[order2,org,w,customer,motorcycle,'R2','A','B','test']);
 await c.query('INSERT INTO products (id,organization_id,workshop_id,sku,name) VALUES ($1,$2,$3,$4,$5),($6,$2,$7,$8,$9)',[product,org,w,'a','Part',otherProduct,w2,'b','Other part']);
 await c.query('INSERT INTO stock_locations (id,workshop_id,name) VALUES ($1,$2,$3)',[loc,w,'Main']);
 await c.query("INSERT INTO inventory_movements (id,organization_id,workshop_id,product_id,stock_location_id,movement_type,quantity_delta,unit_cost_applied,total_cost_applied,quantity_before,quantity_after,inventory_value_before,inventory_value_after,reason,reference_type,reference_id) VALUES ($1,$2,$3,$4,$5,'repair_consumption',-1,1,1,1,0,1,0,'test','repair_line',$6)",[movement,org,w,product,loc,line]);
 const insertLine = "INSERT INTO repair_lines (id,repair_order_id,product_id,source,name_snapshot,quantity,inventory_movement_id) VALUES ($1,$2,$3,'inventory','part',1,$4)";
 await c.query(insertLine,[line,order,product,movement]);
 await denied(insertLine,[id(),order,product,movement],['repair_lines_scope_check','repair_lines_movement_unique']);
 await denied(insertLine,[id(),order,otherProduct,movement],['repair_lines_scope_check']);
 const sale = id();
 await c.query("INSERT INTO sales (id,organization_id,workshop_id,code) VALUES ($1,$2,$3,'SALE')",[sale,org,w]);
 await denied("INSERT INTO sale_lines (id,sale_id,product_id,name_snapshot,quantity,unit_price,inventory_movement_id) VALUES ($1,$2,$3,'part',1,1,$4)",[id(),sale,product,movement],['line_movement_identity_check']);
 await denied('UPDATE inventory_movements SET reference_id=$1 WHERE id=$2',[id(),movement],['immutable_movement_identity_check']);
 await c.query("INSERT INTO payments (id,organization_id,workshop_id,direction,method,amount,idempotency_key) VALUES ($1,$2,$3,'inbound','cash',1,$4),($5,$2,$6,'inbound','cash',1,$7)",[payment,org,w,id(),otherPayment,w2,id()]);
 await c.query('INSERT INTO payment_allocations (payment_id,repair_order_id,amount) VALUES ($1,$2,1)',[payment,order]);
 await denied('INSERT INTO payment_allocations (payment_id,repair_order_id,amount) VALUES ($1,$2,1)',[otherPayment,order],['payment_allocations_scope_check']);
 await denied('UPDATE payments SET workshop_id=$1 WHERE id=$2',[w2,payment],['immutable_scope_check']);
 await c.query("INSERT INTO purchases (id,organization_id,workshop_id,code,purchased_on) VALUES ($1,$2,$3,'P1',current_date)",[purchase,org,w]);
 await c.query("INSERT INTO purchase_lines (id,organization_id,workshop_id,purchase_id,repair_order_id,destination,description,quantity,unit_cost) VALUES ($1,$2,$3,$4,$5,'repair_direct','test',1,1)",[directLine,org,w,purchase,order]);
 await c.query("INSERT INTO repair_expenses (id,organization_id,workshop_id,repair_order_id,purchase_line_id,description,category,amount,incurred_on) VALUES ($1,$2,$3,$4,$5,'test','test',1,current_date)",[expense,org,w,order,directLine]);
 await denied("INSERT INTO repair_expenses (organization_id,workshop_id,repair_order_id,purchase_line_id,description,category,amount,incurred_on) VALUES ($1,$2,$3,$4,'test','test',1,current_date)",[org,w,order2,directLine],['repair_expenses_direct_line_fk','repair_expenses_purchase_line_unique']);
 await denied('INSERT INTO payment_allocations (payment_id,repair_expense_id,amount) VALUES ($1,$2,1)',[otherPayment,expense],['payment_allocations_scope_check']);
 await denied('INSERT INTO payment_allocations (payment_id,purchase_line_id,amount) VALUES ($1,$2,1)',[otherPayment,directLine],['payment_allocations_scope_check']);
 await c.query('ROLLBACK');
 console.log('Repair integrity checks passed; all test data rolled back.');
} catch(e) { try { await c.query('ROLLBACK'); } catch {} console.error('Fallaron las comprobaciones de integridad de reparaciones.'); process.exitCode=1; }
finally { c.release(); await pool.end(); }
