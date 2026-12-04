import { sql } from 'drizzle-orm';
import { boolean, check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { ReportSnapshot, WatchKind, ReportFrequency } from '../shared/model';
import { gitEvents, projects, tasks } from './schema';

export const targetedWatches=pgTable('targeted_watches',{
  id:uuid('id').defaultRandom().primaryKey(),
  projectId:uuid('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),
  kind:text('kind').$type<WatchKind>().notNull(),
  taskId:uuid('task_id').references(()=>tasks.id,{onDelete:'cascade'}),
  gitEventId:uuid('git_event_id').references(()=>gitEvents.id,{onDelete:'cascade'}),
  title:text('title').notNull(),
  dueAt:timestamp('due_at',{withTimezone:true}),
  lastState:text('last_state').notNull(),
  createdAt:timestamp('created_at',{withTimezone:true}).defaultNow().notNull(),
},t=>[index('targeted_watch_project_idx').on(t.projectId),
  check('targeted_watch_target_valid',sql`
    (${t.kind} = 'task' AND ${t.taskId} IS NOT NULL AND ${t.gitEventId} IS NULL AND ${t.dueAt} IS NULL)
    OR (${t.kind} IN ('pull_request', 'ci') AND ${t.taskId} IS NULL AND ${t.gitEventId} IS NOT NULL AND ${t.dueAt} IS NULL)
    OR (${t.kind} = 'deadline' AND ${t.taskId} IS NULL AND ${t.gitEventId} IS NULL AND ${t.dueAt} IS NOT NULL)`)]);

export const reportSchedules=pgTable('report_schedules',{
  id:uuid('id').defaultRandom().primaryKey(),
  title:text('title').notNull(),
  frequency:text('frequency').$type<ReportFrequency>().notNull(),
  projectIds:jsonb('project_ids').$type<string[]>().notNull(),
  nextRunAt:timestamp('next_run_at',{withTimezone:true}).notNull(),
  enabled:boolean('enabled').default(true).notNull(),
  latest:jsonb('latest').$type<ReportSnapshot>(),
  createdAt:timestamp('created_at',{withTimezone:true}).defaultNow().notNull(),
},t=>[index('report_schedule_due_idx').on(t.enabled,t.nextRunAt),check('report_schedule_frequency_valid',sql`${t.frequency} IN ('daily','weekly')`)]);
