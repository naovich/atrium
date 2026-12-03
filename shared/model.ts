export const stages = ['todo', 'doing', 'ai_review', 'done'] as const;
export type Stage = typeof stages[number];
export const stageLabels: Record<Stage,string> = { todo:'À faire', doing:'En cours', ai_review:'En revue IA', done:'Terminé' };
export const priorities = ['high', 'normal', 'low'] as const;
export type Priority = typeof priorities[number];
export interface Project { id:string; name:string; description:string; nextAction:string; links:string; archived:boolean }
export interface Epic { id:string; projectId:string; name:string; goal:string; criteria:string; priority:Priority }
export interface Task { id:string; projectId:string; epicId:string|null; name:string; description:string; criteria:string; evidence:string; nextAction:string; priority:Priority; status:Stage; blocked:boolean; needsDecision:boolean; assignee:string; version:string }
export interface Review { id:string; taskId:string; reviewer:string; verdict:'approved'|'changes'; version:string; notes:string; createdAt:string }
export interface Memory { id:string; projectId:string; kind:'decision'|'finding'|'blocker'; title:string; notes:string; source:string; author:string; createdAt:string }
export interface Workspace { project:Project; epics:Epic[]; tasks:Task[]; reviews:Review[]; memory:Memory[] }

