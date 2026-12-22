-- Rollback for 0000_core_schema.sql
DROP TABLE IF EXISTS "messages" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "study_proposals" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "study_group_members" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "study_groups" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "connections" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "activity_stream" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "conflicts" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "events" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "calendar_sources" CASCADE;--> statement-breakpoint
DROP TABLE IF EXISTS "users" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."activity_category";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."calendar_source_type";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."conflict_severity";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."conflict_state";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."conflict_type";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."connection_status";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."event_status";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."event_type";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."group_role";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."proposal_status";--> statement-breakpoint
DROP TYPE IF EXISTS "public"."sync_status";
