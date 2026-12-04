CREATE TABLE "git_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repo_id" uuid NOT NULL,
	"source_key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"link" text NOT NULL,
	"status" text NOT NULL,
	"ref" text,
	"occurred_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repositories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"branch" text NOT NULL,
	"private" boolean DEFAULT true NOT NULL,
	"last_sync_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "git_events" ADD CONSTRAINT "git_events_repo_id_repositories_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repositories" ADD CONSTRAINT "repositories_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repo_source_key_unique" ON "git_events" USING btree ("repo_id","source_key");--> statement-breakpoint
CREATE INDEX "repo_event_time_idx" ON "git_events" USING btree ("repo_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "repo_project_name_unique" ON "repositories" USING btree ("project_id","name");--> statement-breakpoint
CREATE INDEX "repo_name_idx" ON "repositories" USING btree ("name");