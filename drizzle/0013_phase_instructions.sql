ALTER TABLE "projects" ADD COLUMN "phase_instructions" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "require_review_image" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "phase_instructions" jsonb DEFAULT '{}'::jsonb NOT NULL;