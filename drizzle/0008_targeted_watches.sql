CREATE TABLE "report_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"frequency" text NOT NULL,
	"project_ids" jsonb NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"latest" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_schedule_frequency_valid" CHECK ("report_schedules"."frequency" IN ('daily','weekly'))
);
--> statement-breakpoint
CREATE TABLE "targeted_watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"task_id" uuid,
	"git_event_id" uuid,
	"title" text NOT NULL,
	"due_at" timestamp with time zone,
	"last_state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "targeted_watch_target_valid" CHECK (
    ("targeted_watches"."kind" = 'task' AND "targeted_watches"."task_id" IS NOT NULL AND "targeted_watches"."git_event_id" IS NULL AND "targeted_watches"."due_at" IS NULL)
    OR ("targeted_watches"."kind" IN ('pull_request', 'ci') AND "targeted_watches"."task_id" IS NULL AND "targeted_watches"."git_event_id" IS NOT NULL AND "targeted_watches"."due_at" IS NULL)
    OR ("targeted_watches"."kind" = 'deadline' AND "targeted_watches"."task_id" IS NULL AND "targeted_watches"."git_event_id" IS NULL AND "targeted_watches"."due_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "targeted_watches" ADD CONSTRAINT "targeted_watches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "targeted_watches" ADD CONSTRAINT "targeted_watches_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "targeted_watches" ADD CONSTRAINT "targeted_watches_git_event_id_git_events_id_fk" FOREIGN KEY ("git_event_id") REFERENCES "public"."git_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_schedule_due_idx" ON "report_schedules" USING btree ("enabled","next_run_at");--> statement-breakpoint
CREATE INDEX "targeted_watch_project_idx" ON "targeted_watches" USING btree ("project_id");