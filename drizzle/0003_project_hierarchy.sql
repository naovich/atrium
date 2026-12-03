CREATE TABLE "project_dependencies" (
	"project_id" uuid NOT NULL,
	"dependency_id" uuid NOT NULL,
	CONSTRAINT "project_dependencies_project_id_dependency_id_pk" PRIMARY KEY("project_id","dependency_id"),
	CONSTRAINT "project_dependency_not_self" CHECK ("project_dependencies"."project_id" <> "project_dependencies"."dependency_id")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "project_dependencies" ADD CONSTRAINT "project_dependencies_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_dependencies" ADD CONSTRAINT "project_dependencies_dependency_id_projects_id_fk" FOREIGN KEY ("dependency_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_dependency_idx" ON "project_dependencies" USING btree ("dependency_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_parent_id_projects_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "projects_parent_idx" ON "projects" USING btree ("parent_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "project_parent_not_self" CHECK ("projects"."parent_id" <> "projects"."id");