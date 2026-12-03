import { boolean, index, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { priorities, stages } from '../shared/model';

export const priority = pgEnum('priority', priorities);
export const stage = pgEnum('task_stage', stages);
export const verdict = pgEnum('review_verdict', ['approved','changes']);
export const memoryKind = pgEnum('memory_kind', ['decision','finding','blocker']);
const time = () => timestamp('created_at', { withTimezone:true }).defaultNow().notNull();
export const projects = pgTable('projects', {
  id:uuid('id').defaultRandom().primaryKey(), name:text('name').notNull(),
  description:text('description').notNull(), nextAction:text('next_action').default('').notNull(),
  links:text('links').default('').notNull(), archived:boolean('archived').default(false).notNull(), createdAt:time(),
});
export const epics = pgTable('epics', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  name:text('name').notNull(), goal:text('goal').default('').notNull(), criteria:text('criteria').default('').notNull(),
  priority:priority('priority').default('normal').notNull(), createdAt:time(),
}, t=>[index('epics_project_idx').on(t.projectId)]);
export const tasks = pgTable('tasks', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  epicId:uuid('epic_id').references(()=>epics.id,{onDelete:'set null'}), name:text('name').notNull(),
  description:text('description').default('').notNull(), criteria:text('criteria').default('').notNull(),
  evidence:text('evidence').default('').notNull(), nextAction:text('next_action').default('').notNull(),
  assignee:text('assignee').default('').notNull(), version:text('version').default('').notNull(),
  priority:priority('priority').default('normal').notNull(), status:stage('status').default('todo').notNull(),
  blocked:boolean('blocked').default(false).notNull(), needsDecision:boolean('needs_decision').default(false).notNull(), createdAt:time(),
}, t=>[index('tasks_project_idx').on(t.projectId)]);
export const reviews = pgTable('reviews', {
  id:uuid('id').defaultRandom().primaryKey(), taskId:uuid('task_id').notNull().references(()=>tasks.id,{onDelete:'cascade'}),
  reviewer:text('reviewer').notNull(), verdict:verdict('verdict').notNull(), version:text('version').notNull(),
  notes:text('notes').default('').notNull(), createdAt:time(),
}, t=>[index('reviews_task_idx').on(t.taskId)]);
export const projectMemory = pgTable('project_memory', {
  id:uuid('id').defaultRandom().primaryKey(), projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  kind:memoryKind('kind').notNull(), title:text('title').notNull(), notes:text('notes').notNull(),
  source:text('source').default('').notNull(), author:text('author').notNull(), createdAt:time(),
}, t=>[index('memory_project_idx').on(t.projectId)]);

