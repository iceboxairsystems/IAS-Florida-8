ALTER TYPE "public"."job_event_type" ADD VALUE 'reopened' BEFORE 'note';--> statement-breakpoint
ALTER TYPE "public"."notification_key" ADD VALUE 'registration_rejected' BEFORE 'job_scheduled';