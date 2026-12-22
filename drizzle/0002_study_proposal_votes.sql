CREATE TYPE "public"."proposal_vote_decision" AS ENUM('approve', 'veto');--> statement-breakpoint
CREATE TABLE "study_proposal_votes" (
	"proposal_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"window_index" integer DEFAULT 0 NOT NULL,
	"decision" "proposal_vote_decision" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "study_proposal_votes_proposal_id_user_id_pk" PRIMARY KEY("proposal_id","user_id"),
	CONSTRAINT "study_proposal_votes_window_idx_nonneg" CHECK ("study_proposal_votes"."window_index" >= 0)
);
--> statement-breakpoint
ALTER TABLE "study_proposal_votes" ADD CONSTRAINT "study_proposal_votes_proposal_id_study_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."study_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_proposal_votes" ADD CONSTRAINT "study_proposal_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;