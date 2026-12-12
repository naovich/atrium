import { priorities, waitingOn, type Stage, type Task, type TaskDependency } from './model';

/** AT-264: columns sorted by when tickets entered them, newest first unless the person flips the column's arrow. */
export const recencyStages = ['doing','ai_review','done'] as const satisfies readonly Stage[];
export type RecencyStage = typeof recencyStages[number];
export type ColumnOrder = 'newest' | 'oldest';
export const isRecencyStage=(stage:Stage):stage is RecencyStage=>(recencyStages as readonly Stage[]).includes(stage);

// AT-212: in « À faire », the most urgent tickets come first; equal priorities keep the backlog order.
// AT-213: tickets that can start now come before those waiting on an unfinished prerequisite.
// AT-264: « En cours », « En revue IA » and « Terminé » list the ticket that entered the column last first, or first last with order 'oldest'.
export function boardColumn<T extends Pick<Task,'id'|'code'|'status'|'priority'|'sortOrder'|'statusChangedAt'>>(tasks:T[],stage:Stage,all:readonly Pick<Task,'id'|'status'>[]=tasks,links:readonly Pick<TaskDependency,'taskId'|'dependsOnId'>[]=[],order:ColumnOrder='newest'){
  const column=tasks.filter(t=>t.status===stage);
  if(isRecencyStage(stage)){
    const sign=order==='newest'?-1:1;
    return column.sort((a,b)=>sign*(Date.parse(a.statusChangedAt)-Date.parse(b.statusChangedAt))||sign*a.code.localeCompare(b.code,'fr',{numeric:true})||(a.id<b.id?-1:a.id>b.id?1:0));
  }
  if(stage!=='todo')return column;
  const waiting=new Set(column.filter(t=>waitingOn(t,all,links).length).map(t=>t.id));
  return column.sort((a,b)=>Number(waiting.has(a.id))-Number(waiting.has(b.id))||priorities.indexOf(a.priority)-priorities.indexOf(b.priority)||a.sortOrder-b.sortOrder||(a.id<b.id?-1:a.id>b.id?1:0));
}
