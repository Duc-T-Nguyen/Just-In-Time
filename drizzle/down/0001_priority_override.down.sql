-- Rollback for 0001_priority_override.sql
ALTER TABLE "events" DROP CONSTRAINT IF EXISTS "events_priority_override_range";--> statement-breakpoint
ALTER TABLE "events" DROP COLUMN IF EXISTS "priority_override";
