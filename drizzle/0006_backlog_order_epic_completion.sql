CREATE SEQUENCE "public"."task_order_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
ALTER TABLE "epics" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "epics" ADD COLUMN "completion_evidence" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "sort_order" integer;--> statement-breakpoint
WITH ordered AS (
  SELECT "id", row_number() OVER (ORDER BY "created_at", "id")::integer AS "position" FROM "tasks"
)
UPDATE "tasks" SET "sort_order" = ordered."position" FROM ordered WHERE "tasks"."id" = ordered."id";--> statement-breakpoint
SELECT setval('task_order_seq', COALESCE((SELECT max("sort_order") + 1 FROM "tasks"), 1), false);--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "sort_order" SET DEFAULT nextval('task_order_seq');--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "sort_order" SET NOT NULL;
