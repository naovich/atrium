import type { Stage } from './model';

/** AT-274: what the Backlog page shows. « À faire » hides finished tickets, « Backlog seul » keeps only ideas never taken on. */
export const backlogFilters = ['open','backlog','all'] as const;
export type BacklogFilter = typeof backlogFilters[number];
export const backlogFilterLabels: Record<BacklogFilter,string> = {open:'À faire',backlog:'Backlog seul',all:'Tout'};
export const defaultBacklogFilter: BacklogFilter = 'open';
export const isBacklogFilter=(value:unknown):value is BacklogFilter=>(backlogFilters as readonly unknown[]).includes(value);

type Item = {status:Stage};

export function taskPasses(task:Item,filter:BacklogFilter){
  if(filter==='open')return task.status!=='done';
  if(filter==='backlog')return task.status==='backlog';
  return true;
}

/** An epic is finished when it has tickets and all of them are done; an epic marked closed but with open work stays visible. */
export const epicFinished=(tasks:readonly Item[])=>tasks.length>0&&tasks.every(t=>t.status==='done');

/** Whether an epic (or the « À classer » group) is listed under the filter, before any search. */
export function epicPasses(tasks:readonly Item[],filter:BacklogFilter){
  if(filter==='open')return !epicFinished(tasks);
  if(filter==='backlog')return tasks.some(t=>t.status==='backlog');
  return true;
}
