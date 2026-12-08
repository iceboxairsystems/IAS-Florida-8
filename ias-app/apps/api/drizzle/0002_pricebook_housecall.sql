ALTER TABLE "price_book_items" ADD COLUMN "subcategory" text;--> statement-breakpoint
ALTER TABLE "price_book_items" ADD COLUMN "part_number" text;--> statement-breakpoint
ALTER TABLE "price_book_items" ADD COLUMN "external_ref" text;--> statement-breakpoint
ALTER TABLE "price_book_items" ADD COLUMN "internal_notes" text;--> statement-breakpoint
CREATE UNIQUE INDEX "price_book_items_external_ref_key" ON "price_book_items" USING btree ("external_ref");