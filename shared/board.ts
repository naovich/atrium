import { priorities, waitingOn, type Stage, type Task, type TaskDependency } from './model';

// AT-212: in « À faire », the most urgent tickets come first; equal priorities keep the backlog order.
// AT-213: tickets that can start now come before those waiting on an unfinished prerequisite.
export function boardColumn<T extends Pick<Task,'id'|'status'|'priority'|'sortOrder'>>(tasks:T[],stage:Stage,all:readonly Pick<Task,'id'|'status'>[]=tasks,links:readonly Pick<TaskDependency,'taskId'|'dependsOnId'>[]=[]){
  const column=tasks.filter(t=>t.status===stage);
  if(stage!=='todo')return column;
  const waiting=new Set(column.filter(t=>waitingOn(t,all,links).length).map(t=>t.id));
  return column.sort((a,b)=>Number(waiting.has(a.id))-Number(waiting.has(b.id))||priorities.indexOf(a.priority)-priorities.indexOf(b.priority)||a.sortOrder-b.sortOrder||(a.id<b.id?-1:a.id>b.id?1:0));
}
