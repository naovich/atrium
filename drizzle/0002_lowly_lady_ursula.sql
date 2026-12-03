CREATE TABLE "project_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_watches" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"task_blocked" boolean DEFAULT false NOT NULL,
	"decision_needed" boolean DEFAULT false NOT NULL,
	"ci_failure" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_alerts" ADD CONSTRAINT "project_alerts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_watches" ADD CONSTRAINT "project_watches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alert_project_event_once" ON "project_alerts" USING btree ("project_id","event_key");--> statement-breakpoint
CREATE INDEX "alerts_project_time_idx" ON "project_alerts" USING btree ("project_id","created_at");