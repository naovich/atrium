export const stages = ['todo', 'doing', 'ai_review', 'done'] as const;
export type Stage = typeof stages[number];
export const stageLabels: Record<Stage,string> = { todo:'À faire', doing:'En cours', ai_review:'En revue IA', done:'Terminé' };
export const priorities = ['high', 'normal', 'low'] as const;
export type Priority = typeof priorities[number];
export interface Project { id:string; name:string; description:string; nextAction:string; links:string; archived:boolean; parentId:string|null }
export interface PortfolioProject extends Project { blockedCount:number; decisionCount:number }
export interface Epic { id:string; projectId:string; name:string; goal:string; criteria:string; priority:Priority; closedAt:string|null; completionEvidence:string }
export interface Task { id:string; code:string; sortOrder:number; projectId:string; epicId:string|null; name:string; description:string; criteria:string; evidence:string; nextAction:string; priority:Priority; status:Stage; blocked:boolean; needsDecision:boolean; assignee:string; version:string }
export type TaskChangeValue = string | boolean | null;
export type TaskChange = {before:TaskChangeValue;after:TaskChangeValue};
export type TaskAuditSource = 'local' | 'owner_key' | 'assistant';
export type TaskAuditKind = 'created' | 'updated' | 'reviewed';
export interface TaskAuditEvent { id:string; taskId:string; actorName:string; source:TaskAuditSource; kind:TaskAuditKind; changes:Record<string,TaskChange>; createdAt:string }
export interface Review { id:string; taskId:string; reviewer:string; verdict:'approved'|'changes'; version:string; notes:string; createdAt:string }
export type MemorySnapshot = Pick<Memory,'kind'|'title'|'notes'|'source'>;
export interface MemoryRevision { memoryId:string; revision:number; prior:MemorySnapshot; editor:string; source:TaskAuditSource; createdAt:string }
export interface Memory { id:string; projectId:string; kind:'decision'|'finding'|'blocker'; title:string; notes:string; source:string; author:string; createdAt:string; revision:number }
export type ProjectRef = Pick<Project,'id'|'name'|'archived'>;
export interface Workspace { project:Project; parent:ProjectRef|null; children:ProjectRef[]; dependencies:ProjectRef[]; epics:Epic[]; tasks:Task[]; reviews:Review[]; memory:Memory[] }


export interface Repository { id:string; projectId:string; name:string; branch:string; private:boolean; lastSyncAt:string|null }
export interface GitEvent { id:string; repoId:string; kind:'commit'|'pull_request'|'ci'; title:string; link:string; status:string; ref:string|null; occurredAt:string }
export interface GitActivity { repositories:Repository[]; events:GitEvent[] }
export interface WatchSettings { taskBlocked:boolean; decisionNeeded:boolean; ciFailure:boolean }
export interface Alert { id:string; kind:string; title:string; read:boolean; createdAt:string }
export interface AlertFeed { settings:WatchSettings; alerts:Alert[] }
