ALTER TABLE "purchase_return_lines" ADD CONSTRAINT "purchase_return_lines_movement_fk" FOREIGN KEY ("inventory_movement_id") REFERENCES "public"."inventory_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_movement_fk" FOREIGN KEY ("inventory_movement_id") REFERENCES "public"."inventory_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_lines" ADD CONSTRAINT "sale_return_lines_movement_fk" FOREIGN KEY ("inventory_movement_id") REFERENCES "public"."inventory_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_lines_movement_unique" ON "purchase_return_lines" USING btree ("inventory_movement_id") WHERE "purchase_return_lines"."inventory_movement_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_lines_movement_unique" ON "sale_lines" USING btree ("inventory_movement_id") WHERE "sale_lines"."inventory_movement_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_return_lines_movement_unique" ON "sale_return_lines" USING btree ("inventory_movement_id") WHERE "sale_return_lines"."inventory_movement_id" is not null;
--> statement-breakpoint
CREATE FUNCTION line_movement_identity_valid(p_movement uuid, p_line uuid, p_type text, p_reference text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_movement IS NULL OR EXISTS (SELECT 1 FROM inventory_movements m WHERE m.id = p_movement AND m.movement_type::text = p_type AND m.reference_type = p_reference AND m.reference_id = p_line)
$$;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM sale_lines l WHERE NOT line_movement_identity_valid(l.inventory_movement_id,l.id,'sale','sale_line')) OR
    EXISTS (SELECT 1 FROM sale_return_lines l WHERE NOT line_movement_identity_valid(l.inventory_movement_id,l.id,'sale_return','sale_return_line')) OR
    EXISTS (SELECT 1 FROM purchase_return_lines l WHERE NOT line_movement_identity_valid(l.inventory_movement_id,l.id,'purchase_return','purchase_return_line')) THEN
  RAISE EXCEPTION 'Existing lines violate inventory movement identity';
 END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION enforce_line_movement_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT line_movement_identity_valid(NEW.inventory_movement_id,NEW.id,TG_ARGV[0],TG_ARGV[1]) THEN RAISE EXCEPTION 'Invalid inventory movement identity' USING ERRCODE = '23514', CONSTRAINT = 'line_movement_identity_check'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER sale_lines_movement_guard BEFORE INSERT OR UPDATE ON sale_lines FOR EACH ROW EXECUTE FUNCTION enforce_line_movement_identity('sale','sale_line');
--> statement-breakpoint
CREATE TRIGGER sale_return_lines_movement_guard BEFORE INSERT OR UPDATE ON sale_return_lines FOR EACH ROW EXECUTE FUNCTION enforce_line_movement_identity('sale_return','sale_return_line');
--> statement-breakpoint
CREATE TRIGGER purchase_return_lines_movement_guard BEFORE INSERT OR UPDATE ON purchase_return_lines FOR EACH ROW EXECUTE FUNCTION enforce_line_movement_identity('purchase_return','purchase_return_line');
