ALTER TABLE "equipment" ADD COLUMN "qr_token" text;--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_qr_token_key" ON "equipment" USING btree ("qr_token");