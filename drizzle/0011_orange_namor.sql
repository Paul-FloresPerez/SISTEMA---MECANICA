ALTER TABLE "repair_lines" ALTER COLUMN "unit_cost_snapshot" SET DATA TYPE numeric(18, 6);--> statement-breakpoint
ALTER TABLE "repair_lines" ALTER COLUMN "unit_cost_snapshot" SET DEFAULT '0';