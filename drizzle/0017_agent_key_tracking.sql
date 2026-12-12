CREATE TABLE "agent_key_usage" (
	"key_id" uuid PRIMARY KEY NOT NULL,
	"last_used_at" timestamp with time zone NOT NULL,
	"last_assistant_name" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "key_id" uuid;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "key_id" uuid;--> statement-breakpoint
ALTER TABLE "task_audit" ADD COLUMN "key_id" uuid;