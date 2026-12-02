CREATE TYPE "public"."building_shape" AS ENUM('house', 'townhouse', 'condo', 'office', 'tower', 'store', 'warehouse');--> statement-breakpoint
CREATE TYPE "public"."equipment_spot" AS ENUM('inside', 'attic', 'outside', 'roof');--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "spot" "equipment_spot";--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "floor" integer;--> statement-breakpoint
ALTER TABLE "equipment" ADD COLUMN "qr_token" text;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "building_shape" "building_shape";--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "floors" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_qr_token_key" ON "equipment" USING btree ("qr_token");--> statement-breakpoint
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_floor_range" CHECK ("equipment"."floor" between 1 and 60);--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_floors_range" CHECK ("properties"."floors" between 1 and 60);