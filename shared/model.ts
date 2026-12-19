import type { EvidenceEvent, RepositoryProvider } from './evidence';

export const stages = ['backlog', 'todo', 'doing', 'ai_review', 'done'] as const;
export type Stage = typeof stages[number];
export const stageLabels: Record<Stage,string> = { backlog:'Backlog', todo:'À faire', doing:'En cours', ai_review:'En revue IA', done:'Terminé' };
/** A backlog task is an idea kept for later: it is not yet taken on as a ticket. */
export const isCommitted = (task: Pick<Task,'status'>) => task.status !== 'backlog';
export const epicStages = ['backlog', 'active'] as const;
export type EpicStage = typeof epicStages[number];
export const epicStageLabels: Record<EpicStage,string> = { backlog:'Au backlog', active:'Engagé' };
/** Instructions for the assistant, one optional text per phase. Empty phases are omitted. */
export type PhaseInstructions = Partial<Record<Stage,string>>;
export const phaseInstructionMax = 4000;
/** AT-232/AT-233/AT-265: an assistant ends a ticket only from En revue IA, with an approved AI review of the current version. */
export const aiReviewRule='Revue IA : consigne ta revue avec record_ai_review (verdict, version relue, notes, captures), pas dans la preuve. Une IA ne termine un ticket que depuis En revue IA, avec une revue IA approuvée de la version actuelle consignée depuis son entrée En revue IA ; « changements demandés » renvoie le ticket En cours.';
/** AT-265: what moves a ticket to En revue IA without anyone doing it. */
export const autoReviewRule='Fin du travail : ouvre la PR (ou MR) et mets son lien dans la preuve ; le ticket passe alors En revue IA automatiquement (Atrium le fait aussi quand il voit la PR ouverte avec le code du ticket dans son titre).';
export const automationActor='Atrium (automatique)';
/** What an assistant must do in a phase: the project instruction, then the ticket's own one as a complement. */
export interface PhaseGuidance { stage:Stage; label:string; project:string; task:string; imageRequired:boolean; text:string }
export function phaseGuidance(project:{phaseInstructions:PhaseInstructions;requireReviewImage:boolean},task:{phaseInstructions:PhaseInstructions;status:Stage},stage:Stage=task.status):PhaseGuidance{
  const fromProject=project.phaseInstructions[stage]?.trim()??'',fromTask=task.phaseInstructions[stage]?.trim()??'';
  const imageRequired=stage==='ai_review'&&project.requireReviewImage;
  const parts=[
    fromProject&&'Consigne du projet : '+fromProject,
    fromTask&&'Consigne du ticket : '+fromTask,
    imageRequired&&'Capture exigée : joins au moins une image au ticket (add_task_image) ou à ta revue (record_ai_review) pendant la revue IA ; le passage à Terminé est refusé sans elle.',
    stage==='doing'&&autoReviewRule,
    (stage==='doing'||stage==='ai_review')&&aiReviewRule,
  ].filter(Boolean);
  return {stage,label:stageLabels[stage],project:fromProject,task:fromTask,imageRequired,text:parts.join('\n\n')||'Aucune consigne pour cette phase.'};
}
export const priorities = ['high', 'normal', 'low'] as const;
export type Priority = typeof priorities[number];
export interface Project { revision:string; id:string; name:string; description:string; nextAction:string; links:string; archived:boolean; parentId:string|null; phaseInstructions:PhaseInstructions; requireReviewImage:boolean }
export interface PortfolioProject extends Project { blockedCount:number; decisionCount:number }
export interface Epic { revision:string; id:string; projectId:string; name:string; goal:string; criteria:string; priority:Priority; stage:EpicStage; closedAt:string|null; completionEvidence:string }
export interface Task { revision:string; id:string; code:string; sortOrder:number; projectId:string; epicId:string|null; name:string; description:string; criteria:string; evidence:string; nextAction:string; priority:Priority; status:Stage; blocked:boolean; needsDecision:boolean; assignee:string; version:string; phaseInstructions:PhaseInstructions; createdAt:string; statusChangedAt:string; trashedAt:string|null; trashedBy:string; trashReason:string }
export type TaskChangeValue = string | boolean | null;
export type TaskChange = {before:TaskChangeValue;after:TaskChangeValue};
/** `automation`: a change Atrium made by itself (AT-265 automatic move to En revue IA). */
export type TaskAuditSource = 'local' | 'owner_key' | 'assistant' | 'human' | 'automation';
export type TaskAuditKind = 'created' | 'updated' | 'reviewed' | 'trashed' | 'restored';
export interface TaskAuditEvent { id:string; taskId:string; actorName:string; source:TaskAuditSource; kind:TaskAuditKind; changes:Record<string,TaskChange>; createdAt:string; keyId?:string|null; keyName?:string|null }
export const reviewKinds = ['human','ai'] as const;
export type ReviewKind = typeof reviewKinds[number];
/** A human review keeps the « Relu par » badge; an AI review (AT-232) is recorded by an assistant under its own name. */
export interface Review { id:string; taskId:string; reviewer:string; verdict:'approved'|'changes'; version:string; notes:string; createdAt:string; kind:ReviewKind; selfReview:boolean; keyId?:string|null; keyName?:string|null }
export const reviewKindLabels: Record<ReviewKind,string> = { human:'Revue humaine', ai:'Revue IA' };
export const attachmentTypes = ['image/png','image/jpeg','image/webp','image/gif'] as const;
export type AttachmentType = typeof attachmentTypes[number];
export const attachmentMaxBytes = 5*1024*1024;
export const attachmentMaxCount = 10;
/** Metadata only: the image itself is read from /api/projects/{projectId}/attachments/{id}. */
export interface Attachment { id:string; taskId:string; reviewId:string|null; name:string; contentType:AttachmentType; size:number; author:string; source:TaskAuditSource; createdAt:string }
export type MemorySnapshot = Pick<Memory,'kind'|'title'|'notes'|'source'>;
export interface MemoryRevision { memoryId:string; revision:number; prior:MemorySnapshot; editor:string; source:TaskAuditSource; createdAt:string }
export interface Memory { id:string; projectId:string; kind:'decision'|'finding'|'blocker'; title:string; notes:string; source:string; author:string; createdAt:string; revision:number }
export type ProjectRef = Pick<Project,'id'|'name'|'archived'>;
/** AT-213: taskId cannot be finished before dependsOnId is done. */
export interface TaskDependency { taskId:string; dependsOnId:string; author:string; source:TaskAuditSource; createdAt:string }
/** A linked ticket, as read_task shows it. */
export type TaskLink = Pick<Task,'id'|'code'|'name'|'status'>;
/** Prerequisites of a task that are not done yet: while there is one, the task is waiting. A backlog prerequisite counts as not done. */
export function waitingOn<T extends Pick<Task,'id'|'status'>>(task:Pick<Task,'id'>,tasks:readonly T[],links:readonly Pick<TaskDependency,'taskId'|'dependsOnId'>[]):T[]{
  const prerequisites=new Set(links.filter(l=>l.taskId===task.id).map(l=>l.dependsOnId));
  return tasks.filter(t=>prerequisites.has(t.id)&&t.status!=='done');
}
export interface Workspace { project:Project; originDraftId?:string; parent:ProjectRef|null; children:ProjectRef[]; dependencies:ProjectRef[]; epics:Epic[]; tasks:Task[]; /** AT-542: tickets in the trash, most recent first; never in `tasks`. */ trash:Task[]; taskDependencies:TaskDependency[]; reviews:Review[]; attachments:Attachment[]; memory:Memory[] }


export interface Repository { id:string; projectId:string; provider:RepositoryProvider; name:string; branch:string; private:boolean; lastSyncAt:string|null }
export interface GitEvent extends EvidenceEvent { id:string; repoId:string }
export interface GitActivity { repositories:Repository[]; events:GitEvent[]; delivery:import('./git-proof').GitTicketReport[] }
export interface WatchSettings { taskBlocked:boolean; decisionNeeded:boolean; ciFailure:boolean }
export interface Alert { id:string; kind:string; title:string; read:boolean; createdAt:string }
export interface AlertFeed { settings:WatchSettings; alerts:Alert[] }

export type WatchKind='task'|'pull_request'|'ci'|'deadline';
export interface TargetedWatch { id:string; kind:WatchKind; title:string; dueAt:string|null; createdAt:string; fired:boolean }
export type ReportFrequency='daily'|'weekly';
export interface ReportSnapshot { generatedAt:string; projects:{id:string;name:string;nextAction:string;backlog?:number;todo:number;active:number;completed:number;blocked:string[];decisions:string[]}[] }
export interface ReportSchedule { id:string; title:string; frequency:ReportFrequency; projectIds:string[]; nextRunAt:string; enabled:boolean; latest:ReportSnapshot|null }
export interface Access { name:string; kind:'owner'|'human'|'assistant'; role:'reader'|'editor'|'admin' }
