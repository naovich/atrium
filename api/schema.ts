import { sql } from 'drizzle-orm';
import { boolean, check, customType, index, integer, jsonb, pgEnum, pgSequence, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { epicStages, priorities, stages, type TaskAuditKind, type TaskAuditSource, type TaskChange, type MemorySnapshot, type PhaseInstructions, type ReviewKind } from '../shared/model';

import type { ProjectReport } from '../shared/report';
import type { RepositoryProvider } from '../shared/evidence';

export const priority = pgEnum('priority', priorities);
export const stage = pgEnum('task_stage', stages);
export const epicStage = pgEnum('epic_stage', epicStages);
export const verdict = pgEnum('review_verdict', ['approved','changes']);
export const memoryKind = pgEnum('memory_kind', ['decision','finding','blocker']);
const time = () => timestamp('created_at', { withTimezone:true }).defaultNow().notNull();
export const projects = pgTable('projects', {
  id:uuid('id').defaultRandom().primaryKey(), name:text('name').notNull(),
  description:text('description').notNull(), nextAction:text('next_action').default('').notNull(),
  links:text('links').default('').notNull(),
  phaseInstructions:jsonb('phase_instructions').$type<PhaseInstructions>().default({}).notNull(),
  requireReviewImage:boolean('require_review_image').default(false).notNull(), archived:boolean('archived').default(false).notNull(), createdAt:time(),
  parentId:uuid('parent_id').references(():AnyPgColumn=>projects.id,{onDelete:'set null'}),
},t=>[index('projects_parent_idx').on(t.parentId),check('project_parent_not_self',sql`${t.parentId} <> ${t.id}`)]);
export const projectDependencies = pgTable('project_dependencies',{
  projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  dependencyId:uuid('dependency_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
},t=>[primaryKey({columns:[t.projectId,t.dependencyId]}),index('project_dependency_idx').on(t.dependencyId),
  check('project_dependency_not_self',sql`${t.projectId} <> ${t.dependencyId}`)]);

export const epics = pgTable('epics', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  name:text('name').notNull(), goal:text('goal').default('').notNull(), criteria:text('criteria').default('').notNull(),
  priority:priority('priority').default('normal').notNull(), stage:epicStage('stage').default('active').notNull(), createdAt:time(),
  closedAt:timestamp('closed_at',{withTimezone:true}), completionEvidence:text('completion_evidence').default('').notNull(),
}, t=>[index('epics_project_idx').on(t.projectId)]);
export const taskCodeSeq = pgSequence('task_code_seq');
export const taskOrderSeq = pgSequence('task_order_seq');
export const tasks = pgTable('tasks', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  epicId:uuid('epic_id').references(()=>epics.id,{onDelete:'set null'}), name:text('name').notNull(),
  sortOrder:integer('sort_order').default(sql`nextval('task_order_seq')`).notNull(),
  code:text('code').default(sql`'AT-' || nextval('task_code_seq')::text`).notNull(),
  description:text('description').default('').notNull(), criteria:text('criteria').default('').notNull(),
  evidence:text('evidence').default('').notNull(), nextAction:text('next_action').default('').notNull(),
  assignee:text('assignee').default('').notNull(), version:text('version').default('').notNull(),
  priority:priority('priority').default('normal').notNull(), status:stage('status').default('todo').notNull(),
  blocked:boolean('blocked').default(false).notNull(), needsDecision:boolean('needs_decision').default(false).notNull(), createdAt:time(),
  /** AT-264: when the ticket entered its current status; the API refreshes it on each status change. */
  statusChangedAt:timestamp('status_changed_at',{withTimezone:true}).defaultNow().notNull(),
  phaseInstructions:jsonb('phase_instructions').$type<PhaseInstructions>().default({}).notNull(),
  /** AT-542: set while the ticket is in the trash. It keeps its status, epic and place, and comes back to them when restored. */
  trashedAt:timestamp('trashed_at',{withTimezone:true}), trashedBy:text('trashed_by').default('').notNull(), trashReason:text('trash_reason').default('').notNull(),
}, t=>[index('tasks_project_idx').on(t.projectId),uniqueIndex('tasks_project_code_unique').on(t.projectId,t.code)]);
/** AT-213: a task waits on each prerequisite until that one is done. Both tasks belong to the same project (checked by the API). */
export const taskDependencies = pgTable('task_dependencies',{
  taskId:uuid('task_id').notNull().references(()=>tasks.id,{onDelete:'cascade'}),
  dependsOnId:uuid('depends_on_id').notNull().references(()=>tasks.id,{onDelete:'cascade'}),
  author:text('author').notNull(), source:text('source').$type<TaskAuditSource>().notNull(), createdAt:time(),
},t=>[primaryKey({columns:[t.taskId,t.dependsOnId]}),index('task_dependencies_depends_on_idx').on(t.dependsOnId),
  check('task_dependency_not_self',sql`${t.taskId} <> ${t.dependsOnId}`)]);
export const taskAudit = pgTable('task_audit',{
  id:uuid('id').defaultRandom().primaryKey(), taskId:uuid('task_id').notNull().references(()=>tasks.id,{onDelete:'cascade'}),
  actorName:text('actor_name').notNull(), source:text('source').$type<TaskAuditSource>().notNull(),
  kind:text('kind').$type<TaskAuditKind>().notNull(),
  /** AT-271: managed AI key used for this action (null for people, automation, static credentials and rows before AT-271). */
  keyId:uuid('key_id'),
  changes:jsonb('changes').$type<Record<string,TaskChange>>().notNull(),
  createdAt:timestamp('created_at',{withTimezone:true}).default(sql`clock_timestamp()`).notNull(),
},t=>[index('task_audit_time_idx').on(t.taskId,t.createdAt)]);
export const reviews = pgTable('reviews', {
  id:uuid('id').defaultRandom().primaryKey(), taskId:uuid('task_id').notNull().references(()=>tasks.id,{onDelete:'cascade'}),
  reviewer:text('reviewer').notNull(), verdict:verdict('verdict').notNull(), version:text('version').notNull(),
  notes:text('notes').default('').notNull(), createdAt:time(),
  /** AT-232: who reviewed. `human` reviews keep the human badge; `ai` reviews are recorded by an assistant under its own name. */
  kind:text('kind').$type<ReviewKind>().default('human').notNull(),
  /** AI review recorded by the assistant that carried the ticket in its last cycle. */
  selfReview:boolean('self_review').default(false).notNull(),
  /** AT-271: managed AI key that recorded this review. */
  keyId:uuid('key_id'),
}, t=>[index('reviews_task_idx').on(t.taskId),check('reviews_kind_valid',sql`${t.kind} in ('human','ai')`)]);
const bytea=customType<{data:Buffer;driverData:Buffer|Uint8Array}>({
  dataType(){return 'bytea';},
  fromDriver(value){return Buffer.from(value);},
});
/** Images attached to a task (reviewId null) or to a human review of that task. Stored in PostgreSQL so pg_dump backs them up. */
export const attachments = pgTable('attachments', {
  id:uuid('id').defaultRandom().primaryKey(), taskId:uuid('task_id').notNull().references(()=>tasks.id,{onDelete:'cascade'}),
  reviewId:uuid('review_id').references(()=>reviews.id,{onDelete:'cascade'}),
  name:text('name').notNull(), contentType:text('content_type').notNull(), size:integer('size').notNull(),
  data:bytea('data').notNull(), author:text('author').notNull(), source:text('source').$type<TaskAuditSource>().notNull(), createdAt:time(),
  /** AT-271: managed AI key that added this image. */
  keyId:uuid('key_id'),
}, t=>[index('attachments_task_idx').on(t.taskId),index('attachments_review_idx').on(t.reviewId),
  check('attachments_type_valid',sql`${t.contentType} in ('image/png','image/jpeg','image/webp','image/gif')`),
  check('attachments_size_valid',sql`${t.size} > 0 and ${t.size} <= 5242880`)]);
/** AT-271: last use of each managed AI key, written at most once a minute per key. Keys themselves stay in the managed keys file. */
export const agentKeyUsage = pgTable('agent_key_usage', {
  keyId:uuid('key_id').primaryKey(),
  lastUsedAt:timestamp('last_used_at',{withTimezone:true}).notNull(),
  lastAssistantName:text('last_assistant_name').default('').notNull(),
});
export const projectMemory = pgTable('project_memory', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  kind:memoryKind('kind').notNull(), title:text('title').notNull(), notes:text('notes').notNull(),
  source:text('source').default('').notNull(), author:text('author').notNull(), createdAt:time(),
  revision:integer('revision').default(1).notNull(),
}, t=>[index('memory_project_idx').on(t.projectId)]);

export const memoryRevisions = pgTable('memory_revisions', {
  memoryId:uuid('memory_id').notNull().references(()=>projectMemory.id,{onDelete:'cascade'}),
  revision:integer('revision').notNull(),
  prior:jsonb('prior').$type<MemorySnapshot>().notNull(),
  editor:text('editor').notNull(), source:text('source').$type<TaskAuditSource>().notNull(),
  createdAt:timestamp('created_at',{withTimezone:true}).default(sql`clock_timestamp()`).notNull(),
},t=>[primaryKey({columns:[t.memoryId,t.revision]})]);

export const savedReports = pgTable('saved_reports', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  title:text('title').notNull(), author:text('author').notNull(),
  report:jsonb('report').$type<ProjectReport>().notNull(), createdAt:time(),
},t=>[index('saved_reports_project_date_idx').on(t.projectId,t.createdAt)]);


export const repositories = pgTable('repositories', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  provider:text('provider').$type<RepositoryProvider>().default('github').notNull(),
  name:text('name').notNull(), branch:text('branch').notNull(), private:boolean('private').default(true).notNull(),
  lastSyncAt:timestamp('last_sync_at',{withTimezone:true}),
},t=>[uniqueIndex('repo_project_provider_name_unique').on(t.projectId,t.provider,t.name),index('repo_name_idx').on(t.name),
  check('repo_provider_valid',sql`${t.provider} in ('github','gitlab')`)]);
export const gitEvents = pgTable('git_events', {
  id:uuid('id').defaultRandom().primaryKey(), repoId:uuid('repo_id').notNull().references(()=>repositories.id,{onDelete:'cascade'}),
  sourceKey:text('source_key').notNull(), kind:text('kind').notNull(), title:text('title').notNull(), link:text('link').notNull(),
  status:text('status').notNull(), ref:text('ref'), occurredAt:timestamp('occurred_at',{withTimezone:true}).notNull(),
},t=>[uniqueIndex('repo_source_key_unique').on(t.repoId,t.sourceKey),index('repo_event_time_idx').on(t.repoId,t.occurredAt)]);

export const watches = pgTable('project_watches', {
  projectId:uuid('project_id').primaryKey().references(()=>projects.id,{onDelete:'cascade'}),
  taskBlocked:boolean('task_blocked').default(false).notNull(),
  decisionNeeded:boolean('decision_needed').default(false).notNull(),
  ciFailure:boolean('ci_failure').default(false).notNull(),
},t=>[]);
export const alerts = pgTable('project_alerts', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  eventKey:text('event_key').notNull(), kind:text('kind').notNull(), title:text('title').notNull(),
  read:boolean('read').default(false).notNull(), createdAt:time(),
},t=>[uniqueIndex('alert_project_event_once').on(t.projectId,t.eventKey),index('alerts_project_time_idx').on(t.projectId,t.createdAt)]);

export const projectDrafts=pgTable('project_drafts',{
  id:uuid('id').defaultRandom().primaryKey(),title:text('title').default('').notNull(),
  notes:text('notes').default('').notNull(),revision:integer('revision').default(1).notNull(),
  intakeOwned:boolean('intake_owned').default(false).notNull(),
  projectId:uuid('project_id').references(()=>projects.id,{onDelete:'restrict'}).unique(),
  createdAt:time(),updatedAt:timestamp('updated_at',{withTimezone:true}).defaultNow().notNull(),
  convertedAt:timestamp('converted_at',{withTimezone:true}),
},t=>[index('project_drafts_updated_idx').on(t.updatedAt)]);
