ALTER TABLE "tasks" ADD COLUMN "status_changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- AT-264: existing tickets take the time of their last move into their current status, as recorded in task_audit; otherwise their creation time.
UPDATE "tasks" SET "status_changed_at" = coalesce(
  (SELECT max("task_audit"."created_at") FROM "task_audit"
    WHERE "task_audit"."task_id" = "tasks"."id" AND "task_audit"."changes"->'status'->>'after' = "tasks"."status"::text),
  "tasks"."created_at");
