ALTER TABLE "customers" ADD CONSTRAINT "customers_workshop_id_id_unique" UNIQUE("workshop_id","id");--> statement-breakpoint
ALTER TABLE "motorcycles" ADD CONSTRAINT "motorcycles_workshop_customer_id_unique" UNIQUE("workshop_id","customer_id","id");--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_workshop_repair_id_unique" UNIQUE("workshop_id","repair_order_id","id");--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_workshop_id_id_unique" UNIQUE("workshop_id","id");--> statement-breakpoint
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_workshop_id_id_unique" UNIQUE("workshop_id","id");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_product_workshop_fk" FOREIGN KEY ("workshop_id","product_id") REFERENCES "public"."products"("workshop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_location_workshop_fk" FOREIGN KEY ("workshop_id","stock_location_id") REFERENCES "public"."stock_locations"("workshop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "motorcycles" ADD CONSTRAINT "motorcycles_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "motorcycles" ADD CONSTRAINT "motorcycles_customer_workshop_fk" FOREIGN KEY ("workshop_id","customer_id") REFERENCES "public"."customers"("workshop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operating_expenses" ADD CONSTRAINT "operating_expenses_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_purchase_workshop_fk" FOREIGN KEY ("workshop_id","purchase_id") REFERENCES "public"."purchases"("workshop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_repair_workshop_fk" FOREIGN KEY ("workshop_id","repair_order_id") REFERENCES "public"."repair_orders"("workshop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_lines" ADD CONSTRAINT "purchase_lines_movement_fk" FOREIGN KEY ("inventory_movement_id") REFERENCES "public"."inventory_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_expenses" ADD CONSTRAINT "repair_expenses_repair_workshop_fk" FOREIGN KEY ("workshop_id","repair_order_id") REFERENCES "public"."repair_orders"("workshop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_expenses" ADD CONSTRAINT "repair_expenses_direct_line_fk" FOREIGN KEY ("workshop_id","repair_order_id","purchase_line_id") REFERENCES "public"."purchase_lines"("workshop_id","repair_order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_lines" ADD CONSTRAINT "repair_lines_movement_fk" FOREIGN KEY ("inventory_movement_id") REFERENCES "public"."inventory_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_motorcycle_owner_fk" FOREIGN KEY ("workshop_id","customer_id","motorcycle_id") REFERENCES "public"."motorcycles"("workshop_id","customer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_workshop_tenant_fk" FOREIGN KEY ("organization_id","workshop_id") REFERENCES "public"."workshops"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_lines_movement_unique" ON "purchase_lines" USING btree ("inventory_movement_id") WHERE "purchase_lines"."inventory_movement_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "repair_lines_movement_unique" ON "repair_lines" USING btree ("inventory_movement_id") WHERE "repair_lines"."inventory_movement_id" is not null;--> statement-breakpoint
ALTER TABLE "repair_lines" ADD CONSTRAINT "repair_lines_source_check" CHECK (("repair_lines"."source" = 'inventory' and "repair_lines"."product_id" is not null and "repair_lines"."inventory_movement_id" is not null) or ("repair_lines"."source" <> 'inventory' and "repair_lines"."inventory_movement_id" is null));--> statement-breakpoint
ALTER TABLE "repair_lines" ADD CONSTRAINT "repair_lines_customer_cost_check" CHECK ("repair_lines"."source" <> 'customer' or "repair_lines"."unit_cost_snapshot" = 0);

--> statement-breakpoint
CREATE FUNCTION repair_line_scope_valid(p_order uuid, p_product uuid, p_movement uuid, p_line uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM repair_orders r
    WHERE r.id = p_order
      AND (p_product IS NULL OR EXISTS (SELECT 1 FROM products p WHERE p.id = p_product AND p.organization_id = r.organization_id AND p.workshop_id = r.workshop_id))
      AND (p_movement IS NULL OR EXISTS (SELECT 1 FROM inventory_movements m WHERE m.id = p_movement AND m.organization_id = r.organization_id AND m.workshop_id = r.workshop_id AND m.product_id = p_product AND m.movement_type = 'repair_consumption' AND m.reference_type = 'repair_line' AND m.reference_id = p_line)))
$$;
--> statement-breakpoint
CREATE FUNCTION purchase_line_movement_valid(p_org uuid, p_workshop uuid, p_product uuid, p_movement uuid, p_line uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_movement IS NULL OR EXISTS (SELECT 1 FROM inventory_movements m WHERE m.id = p_movement AND m.organization_id = p_org AND m.workshop_id = p_workshop AND m.product_id = p_product AND m.movement_type = 'purchase_receipt' AND m.reference_type = 'purchase_line' AND m.reference_id = p_line)
$$;
--> statement-breakpoint
CREATE FUNCTION payment_allocation_scope_valid(p_payment uuid, p_repair uuid, p_sale uuid, p_purchase uuid, p_expense uuid, p_line uuid, p_repair_expense uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (SELECT 1 FROM payments p WHERE p.id = p_payment AND (
   EXISTS (SELECT 1 FROM repair_orders d WHERE d.id = p_repair AND d.organization_id = p.organization_id AND d.workshop_id = p.workshop_id) OR
   EXISTS (SELECT 1 FROM sales d WHERE d.id = p_sale AND d.organization_id = p.organization_id AND d.workshop_id = p.workshop_id) OR
   EXISTS (SELECT 1 FROM purchases d WHERE d.id = p_purchase AND d.organization_id = p.organization_id AND d.workshop_id = p.workshop_id) OR
   EXISTS (SELECT 1 FROM operating_expenses d WHERE d.id = p_expense AND d.organization_id = p.organization_id AND d.workshop_id = p.workshop_id) OR
   EXISTS (SELECT 1 FROM purchase_lines d WHERE d.id = p_line AND d.organization_id = p.organization_id AND d.workshop_id = p.workshop_id) OR
   EXISTS (SELECT 1 FROM repair_expenses d WHERE d.id = p_repair_expense AND d.organization_id = p.organization_id AND d.workshop_id = p.workshop_id)))
$$;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM repair_lines l WHERE NOT repair_line_scope_valid(l.repair_order_id, l.product_id, l.inventory_movement_id, l.id)) THEN RAISE EXCEPTION 'Existing repair lines violate workshop or movement integrity'; END IF;
 IF EXISTS (SELECT 1 FROM purchase_lines l WHERE NOT purchase_line_movement_valid(l.organization_id, l.workshop_id, l.product_id, l.inventory_movement_id, l.id)) THEN RAISE EXCEPTION 'Existing purchase lines violate movement integrity'; END IF;
 IF EXISTS (SELECT 1 FROM payment_allocations a WHERE NOT payment_allocation_scope_valid(a.payment_id, a.repair_order_id, a.sale_id, a.purchase_id, a.operating_expense_id, a.purchase_line_id, a.repair_expense_id)) THEN RAISE EXCEPTION 'Existing payment allocations violate workshop integrity'; END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION enforce_repair_line_scope() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT repair_line_scope_valid(NEW.repair_order_id, NEW.product_id, NEW.inventory_movement_id, NEW.id) THEN RAISE EXCEPTION 'Invalid repair line scope or movement' USING ERRCODE = '23514', CONSTRAINT = 'repair_lines_scope_check'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER repair_lines_scope_guard BEFORE INSERT OR UPDATE ON repair_lines FOR EACH ROW EXECUTE FUNCTION enforce_repair_line_scope();
--> statement-breakpoint
CREATE FUNCTION enforce_purchase_line_movement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT purchase_line_movement_valid(NEW.organization_id, NEW.workshop_id, NEW.product_id, NEW.inventory_movement_id, NEW.id) THEN RAISE EXCEPTION 'Invalid purchase line movement' USING ERRCODE = '23514', CONSTRAINT = 'purchase_lines_movement_check'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER purchase_lines_movement_guard BEFORE INSERT OR UPDATE ON purchase_lines FOR EACH ROW EXECUTE FUNCTION enforce_purchase_line_movement();
--> statement-breakpoint
CREATE FUNCTION enforce_payment_allocation_scope() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT payment_allocation_scope_valid(NEW.payment_id, NEW.repair_order_id, NEW.sale_id, NEW.purchase_id, NEW.operating_expense_id, NEW.purchase_line_id, NEW.repair_expense_id) THEN RAISE EXCEPTION 'Invalid payment allocation scope' USING ERRCODE = '23514', CONSTRAINT = 'payment_allocations_scope_check'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER payment_allocations_scope_guard BEFORE INSERT OR UPDATE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION enforce_payment_allocation_scope();
--> statement-breakpoint
CREATE FUNCTION prevent_scope_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (to_jsonb(OLD)->'organization_id') IS DISTINCT FROM (to_jsonb(NEW)->'organization_id') OR (to_jsonb(OLD)->'workshop_id') IS DISTINCT FROM (to_jsonb(NEW)->'workshop_id') THEN RAISE EXCEPTION 'Organization and workshop cannot be changed' USING ERRCODE = '23514', CONSTRAINT = 'immutable_scope_check'; END IF;
 IF TG_TABLE_NAME = 'inventory_movements' AND ((to_jsonb(OLD)->'product_id') IS DISTINCT FROM (to_jsonb(NEW)->'product_id') OR (to_jsonb(OLD)->'movement_type') IS DISTINCT FROM (to_jsonb(NEW)->'movement_type') OR (to_jsonb(OLD)->'reference_type') IS DISTINCT FROM (to_jsonb(NEW)->'reference_type') OR (to_jsonb(OLD)->'reference_id') IS DISTINCT FROM (to_jsonb(NEW)->'reference_id')) THEN RAISE EXCEPTION 'Inventory movement identity cannot be changed' USING ERRCODE = '23514', CONSTRAINT = 'immutable_movement_identity_check'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['workshops','products','repair_orders','inventory_movements','payments','purchase_lines','repair_expenses','purchases','operating_expenses','sales'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_scope_guard BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_scope_change()', t);
 END LOOP;
END $$;
