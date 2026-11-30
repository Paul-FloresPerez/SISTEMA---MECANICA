ALTER TABLE "repair_orders" DROP CONSTRAINT "repair_orders_mileage_check";--> statement-breakpoint
ALTER TABLE "repair_orders" ALTER COLUMN "mileage_at_entry" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "repair_orders" ALTER COLUMN "mileage_at_entry" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "repair_orders" ADD CONSTRAINT "repair_orders_mileage_check" CHECK ("repair_orders"."mileage_at_entry" is null or "repair_orders"."mileage_at_entry" >= 0);