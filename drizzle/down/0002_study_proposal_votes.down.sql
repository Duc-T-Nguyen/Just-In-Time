-- Rollback for 0002_study_proposal_votes.sql
DROP TABLE IF EXISTS "study_proposal_votes" CASCADE;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."proposal_vote_decision";
