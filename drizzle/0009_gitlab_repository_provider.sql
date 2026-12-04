DROP INDEX "repo_project_name_unique";--> statement-breakpoint
ALTER TABLE "repositories" ADD COLUMN "provider" text DEFAULT 'github' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "repo_project_provider_name_unique" ON "repositories" USING btree ("project_id","provider","name");--> statement-breakpoint
ALTER TABLE "repositories" ADD CONSTRAINT "repo_provider_valid" CHECK ("repositories"."provider" in ('github','gitlab'));