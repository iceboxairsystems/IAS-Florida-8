CREATE TYPE "public"."action_token_purpose" AS ENUM('staff_invite', 'staff_password_reset');--> statement-breakpoint
CREATE TYPE "public"."billing_interval" AS ENUM('month', 'quarter', 'year');--> statement-breakpoint
CREATE TYPE "public"."client_platform" AS ENUM('web', 'ios', 'android');--> statement-breakpoint
CREATE TYPE "public"."payment_channel" AS ENUM('portal', 'team', 'autopay', 'offline', 'membership');--> statement-breakpoint
CREATE TYPE "public"."push_platform" AS ENUM('ios', 'android');--> statement-breakpoint
ALTER TABLE "memberships" ALTER COLUMN "billing_interval" SET DEFAULT 'month'::"public"."billing_interval";--> statement-breakpoint
ALTER TABLE "memberships" ALTER COLUMN "billing_interval" SET DATA TYPE "public"."billing_interval" USING "billing_interval"::"public"."billing_interval";--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "channel" SET DEFAULT 'offline'::"public"."payment_channel";--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "channel" SET DATA TYPE "public"."payment_channel" USING "channel"::"public"."payment_channel";--> statement-breakpoint
ALTER TABLE "action_tokens" ALTER COLUMN "purpose" SET DATA TYPE "public"."action_token_purpose" USING "purpose"::"public"."action_token_purpose";--> statement-breakpoint
ALTER TABLE "push_devices" ALTER COLUMN "platform" SET DATA TYPE "public"."push_platform" USING "platform"::"public"."push_platform";--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "platform" SET DATA TYPE "public"."client_platform" USING "platform"::"public"."client_platform";--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estimates" ADD CONSTRAINT "estimates_signature_attachment_id_attachments_id_fk" FOREIGN KEY ("signature_attachment_id") REFERENCES "public"."attachments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_tokens" ADD CONSTRAINT "action_tokens_staff_user_id_staff_users_id_fk" FOREIGN KEY ("staff_user_id") REFERENCES "public"."staff_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_users_email_lower_key" ON "staff_users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "customer_contacts_phone_idx" ON "customer_contacts" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "customer_contacts_email_idx" ON "customer_contacts" USING btree ("email");--> statement-breakpoint
CREATE INDEX "attachments_equipment_idx" ON "attachments" USING btree ("equipment_id");--> statement-breakpoint
CREATE INDEX "jobs_property_idx" ON "jobs" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "jobs_membership_idx" ON "jobs" USING btree ("membership_id");--> statement-breakpoint
CREATE INDEX "service_requests_job_idx" ON "service_requests" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "estimates_signature_attachment_idx" ON "estimates" USING btree ("signature_attachment_id");--> statement-breakpoint
CREATE INDEX "invoices_property_idx" ON "invoices" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "invoices_membership_idx" ON "invoices" USING btree ("membership_id");--> statement-breakpoint
CREATE INDEX "payments_stripe_charge_idx" ON "payments" USING btree ("stripe_charge_id");--> statement-breakpoint
CREATE INDEX "payments_membership_idx" ON "payments" USING btree ("membership_id");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_estimated_minutes_check" CHECK ("jobs"."estimated_minutes" > 0);--> statement-breakpoint
ALTER TABLE "estimate_lines" ADD CONSTRAINT "estimate_lines_quantity_check" CHECK ("estimate_lines"."quantity" > 0);--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_quantity_check" CHECK ("invoice_lines"."quantity" > 0);--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tax_rate_check" CHECK ("invoices"."tax_rate_bps" between 0 and 10000);--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_amounts_check" CHECK ("memberships"."price_cents" >= 0 and "memberships"."visits_per_year" > 0);--> statement-breakpoint
ALTER TABLE "saved_payment_methods" ADD CONSTRAINT "saved_payment_methods_exp_month_check" CHECK ("saved_payment_methods"."exp_month" is null or "saved_payment_methods"."exp_month" between 1 and 12);--> statement-breakpoint
ALTER TABLE "business_settings" ADD CONSTRAINT "business_settings_single_row_check" CHECK ("business_settings"."id" = 1);