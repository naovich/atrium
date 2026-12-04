CREATE SEQUENCE "public"."task_code_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "code" text DEFAULT 'AT-' || nextval('task_code_seq')::text NOT NULL;--> statement-breakpoint
-- Recover stable codes already present in imported titles, without rewriting the titles.
WITH candidates AS (
  SELECT id, project_id, created_at,
         (regexp_match(name, '^([A-Z][A-Z0-9]{0,15}(-[A-Z]{0,8}[0-9]{1,10}){1,2})[[:space:]]+[·—–:][[:space:]]+[^[:space:]]'))[1] AS imported_code
  FROM tasks
), ranked AS (
  SELECT id, imported_code, row_number() OVER (PARTITION BY project_id, imported_code ORDER BY created_at, id) AS position
  FROM candidates
  WHERE imported_code IS NOT NULL AND imported_code NOT LIKE 'AT-%'
)
UPDATE tasks AS current_task
SET code = ranked.imported_code
FROM ranked
WHERE current_task.id = ranked.id AND ranked.position = 1;--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_project_code_unique" ON "tasks" USING btree ("project_id","code");