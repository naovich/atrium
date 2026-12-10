ALTER TABLE "reviews" ADD COLUMN "kind" text DEFAULT 'human' NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "self_review" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_kind_valid" CHECK ("reviews"."kind" in ('human','ai'));