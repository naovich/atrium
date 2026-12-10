CREATE TYPE "public"."epic_stage" AS ENUM('backlog', 'active');--> statement-breakpoint
ALTER TYPE "public"."task_stage" ADD VALUE 'backlog' BEFORE 'todo';--> statement-breakpoint
ALTER TABLE "epics" ADD COLUMN "stage" "epic_stage" DEFAULT 'active' NOT NULL;