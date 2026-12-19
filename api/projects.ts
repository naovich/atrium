import { BadRequestException, Body, CanActivate, ConflictException, Controller, Delete, ExecutionContext, ForbiddenException, Get, Injectable, NotFoundException, Param, Patch, Post, Query, Req, SetMetadata, UnauthorizedException, UseGuards } from '@nestjs/common';
import { keyNames, managedAgentKeys, recordKeyUse } from './agent-keys';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { stageLabels, epicStages, phaseGuidance, waitingOn, type PhaseGuidance, type TaskLink, phaseInstructionMax, priorities, stages, type PhaseInstructions, type Stage, type TaskChange, type TaskAuditSource } from '../shared/model';
import { importedTaskCode } from '../shared/task-code';
import { attachments, epics, memoryRevisions, projectDependencies, projectDrafts, projectMemory, projects, repositories, reviews, savedReports, taskAudit, taskDependencies, tasks } from './schema';
import { autoMoveToAiReview, canAutoReview } from './auto-review';
import { linkedPullRequests } from '../shared/git-proof';
import { makeProjectReport } from './project-report';
import { Storage } from './storage';
import { Alerts } from './alerts';
import { localBrowser, localOrigin, type LocalHeaders } from './local';
import { browserOwner, productionOrigin, productionOwnerDigest } from './production-session';
import { checkRevision, revisionInput, withRevision } from './revisions';

const uuid = z.uuid().transform(value=>value.toLowerCase());
const title = z.string().trim().min(1).max(160);
const details = z.string().trim().max(12000);
const short = z.string().trim().max(250);
/** One optional text per phase. On an edit, only the phases sent change and an empty text removes that phase's instruction. */
const phaseInstructionsInput=z.strictObject(Object.fromEntries(stages.map(stage=>[stage,z.string().trim().max(phaseInstructionMax).optional()])) as Record<Stage,z.ZodOptional<z.ZodString>>);
function mergeInstructions(current:PhaseInstructions,changes:Partial<Record<Stage,string|undefined>>|undefined):PhaseInstructions{
  const merged:PhaseInstructions={...current};
  for(const stage of stages){
    const value=changes?.[stage];
    if(value===undefined)continue;
    if(value)merged[stage]=value;else delete merged[stage];
  }
  // Keep a stable key order so an unchanged edit is detected and revisions stay comparable.
  return Object.fromEntries(stages.filter(stage=>merged[stage]).map(stage=>[stage,merged[stage]]));
}
const sameInstructions=(a:PhaseInstructions,b:PhaseInstructions)=>stages.every(stage=>(a[stage]??'')===(b[stage]??''));
const projectInput = z.strictObject({ name:title, description:details.min(1), nextAction:details.optional(), links:details.optional(), archived:z.boolean().optional(), parentId:uuid.nullable().optional(),
  phaseInstructions:phaseInstructionsInput.optional(), requireReviewImage:z.boolean().optional() });
const dependencyInput = z.strictObject({ dependencyId:uuid });
/** A ticket named by its id or by its code (AT-208). */
const taskRef = z.string().trim().min(1).max(160);
const taskDependencyInput = z.strictObject({ dependsOn:taskRef });
const linkOf=(t:Pick<typeof tasks.$inferSelect,'id'|'code'|'name'|'status'>):TaskLink=>({id:t.id,code:t.code,name:t.name,status:t.status});
/** Tells the assistant, before the phase instruction, which prerequisites are still open. */
function withWaiting(guidance:PhaseGuidance,waiting:TaskLink[]):PhaseGuidance&{waitingOn:string[]}{
  if(!waiting.length||guidance.stage==='done')return {...guidance,waitingOn:waiting.map(t=>t.code)};
  const note='Ce ticket attend encore '+waiting.map(t=>t.code+' ('+stageLabels[t.status]+')').join(', ')+' : il ne pourra pas passer à Terminé avant.';
  return {...guidance,waitingOn:waiting.map(t=>t.code),text:guidance.text==='Aucune consigne pour cette phase.'?note:note+'\n\n'+guidance.text};
}
type Db=Pick<Awaited<Storage['db']>,'select'>;
async function dependencyLinks(db:Db,projectId:string){
  return db.select({taskId:taskDependencies.taskId,dependsOnId:taskDependencies.dependsOnId,author:taskDependencies.author,source:taskDependencies.source,createdAt:taskDependencies.createdAt})
    .from(taskDependencies).innerJoin(tasks,eq(tasks.id,taskDependencies.taskId))
    // AT-542: a link to or from a ticket in the trash is kept for a restore but no longer counts.
    .where(and(eq(tasks.projectId,projectId),isNull(tasks.trashedAt),sql`not exists (select 1 from ${tasks} as other where other.id = ${taskDependencies.dependsOnId} and other.trashed_at is not null)`))
    .orderBy(asc(taskDependencies.createdAt),asc(taskDependencies.taskId),asc(taskDependencies.dependsOnId));
}
/** Prerequisites (dependsOn) and dependents (blocks) of one task, with their current status. */
async function linksOf(db:Db,taskId:string){
  const fields={id:tasks.id,code:tasks.code,name:tasks.name,status:tasks.status};
  const [dependsOn,blocks]=await Promise.all([
    db.select(fields).from(taskDependencies).innerJoin(tasks,eq(tasks.id,taskDependencies.dependsOnId)).where(and(eq(taskDependencies.taskId,taskId),isNull(tasks.trashedAt))).orderBy(asc(tasks.sortOrder),asc(tasks.id)),
    db.select(fields).from(taskDependencies).innerJoin(tasks,eq(tasks.id,taskDependencies.taskId)).where(and(eq(taskDependencies.dependsOnId,taskId),isNull(tasks.trashedAt))).orderBy(asc(tasks.sortOrder),asc(tasks.id)),
  ]);
  return {dependsOn:dependsOn.map(linkOf),blocks:blocks.map(linkOf),waitingOn:dependsOn.filter(t=>t.status!=='done').map(linkOf)};
}
/** AT-542: a ticket in the trash is read-only until someone restores it. */
export function notTrashed(task:{trashedAt:Date|null;code:string}){
  if(task.trashedAt)throw new ConflictException(task.code+' est à la corbeille : restaure-le d’abord (restore_task).');
}
const trashInput=z.strictObject({reason:z.string().trim().max(2000).optional(),expectedRevision:revisionInput.optional()});
const refFields={id:projects.id,name:projects.name,archived:projects.archived};
const epicInput = z.strictObject({ name:title, goal:details.optional(), criteria:details.optional(), priority:z.enum(priorities).optional(), stage:z.enum(epicStages).optional() });
const epicCompletion=z.discriminatedUnion('closed',[
  z.strictObject({closed:z.literal(true),evidence:details.min(1),expectedRevision:revisionInput.optional()}),
  z.strictObject({closed:z.literal(false),expectedRevision:revisionInput.optional()}),
]);
const taskOrder=z.strictObject({neighborId:uuid,direction:z.enum(['up','down']),expectedRevision:revisionInput.optional(),expectedNeighborRevision:revisionInput.optional()});
const taskInput = z.strictObject({
  name:title, epicId:uuid.nullable().optional(), description:details.optional(), criteria:details.optional(), evidence:details.optional(),
  nextAction:details.optional(), status:z.enum(stages).optional(), priority:z.enum(priorities).optional(), assignee:short.optional(),
  version:short.optional(), blocked:z.boolean().optional(), needsDecision:z.boolean().optional(), phaseInstructions:phaseInstructionsInput.optional(),
});
const taskPatch=taskInput.partial().extend({expectedStatus:z.enum(stages).optional(),expectedRevision:revisionInput.optional()});
const revisionPatch={expectedRevision:revisionInput.optional()};
const historyPage=z.coerce.number().int().min(0).max(1000).default(0);
const reviewInput = z.strictObject({ reviewer:title.optional(), verdict:z.enum(['approved','changes']), version:short.min(1), notes:details.optional() });
const memoryInput = z.strictObject({ kind:z.enum(['decision','finding','blocker']), title, notes:details.min(1), source:details.optional(), author:title });
const memoryPatch = memoryInput.omit({author:true}).partial().extend({expectedRevision:z.number().int().positive()});
function parse<T>(schema:z.ZodType<T>, input:unknown):T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException(result.error.issues.map(i=>i.path.join('.') + ': ' + i.message));
  return result.data;
}

const credentials = z.array(z.strictObject({
  name:title, sha256:z.string().regex(/^[a-f0-9]{64}$/),
  projectIds:z.array(uuid).min(1), role:z.enum(['reader','editor']),
})).max(100);
export type Actor = {kind:'owner';name:string;source:'local'|'owner_key'} | {kind:'assistant'|'human';name:string;projectIds:string[];role:'reader'|'editor'|'admin';
  /** AT-271: managed AI key used for the request, and its name. */
  keyId?:string;keyName?:string};
const HUMAN_EDIT=Symbol('atrium:human-editor');
export const HumanEdit=()=>SetMetadata(HUMAN_EDIT,true);
const HUMAN_ONLY=Symbol('atrium:human-only');
/** Writes reserved to people (owner or named human accounts): assistants are refused. */
export const HumanOnly=()=>SetMetadata(HUMAN_ONLY,true);
const assistantNameHeader='x-atrium-assistant-name';
function declaredAssistantName(value:LocalHeaders[string]){
  const error=()=>new BadRequestException('Nom IA requis dans X-Atrium-Assistant-Name (encodé pour une URL).');
  if(typeof value!=='string'||value.length>1920||value.includes(','))throw error();
  let decoded:string;
  try{decoded=decodeURIComponent(value).trim();}catch{throw error();}
  if(!decoded||decoded.length>160||/[\p{Cc}\p{Cf}\p{Cs}]/u.test(decoded))throw error();
  return decoded;
}
export const managesPortfolio=(actor:Actor)=>actor.kind==='owner'||(actor.kind==='assistant'&&actor.role==='admin');
export const visibleProjects=(actor:Actor)=>actor.kind==='owner'||managesPortfolio(actor)?undefined:inArray(projects.id,actor.projectIds);
const allowed=(actor:Actor,id:string)=>actor.kind==='owner'||managesPortfolio(actor)||actor.projectIds.includes(id);
type AtriumRequest = {headers:LocalHeaders;params:{projectId?:string};method:string;path:string;actor:Actor};
export const auditFields=(actor:Actor):{actorName:string;source:TaskAuditSource;keyId:string|null}=>({
  actorName:actor.name,source:actor.kind==='owner'?actor.source:actor.kind,keyId:actor.kind==='owner'?null:actor.keyId??null,
});
function changesOf(before:Partial<typeof tasks.$inferSelect>,after:typeof tasks.$inferSelect,keys:ReadonlyArray<keyof z.infer<typeof taskInput>>){
  const changes:Record<string,TaskChange>={};
  for(const key of keys){
    if(key==='phaseInstructions'){
      // One history line per phase, so the journal keeps plain text values.
      for(const stage of stages){
        const prior=before.phaseInstructions?.[stage]??'',next=after.phaseInstructions[stage]??'';
        if(prior!==next)changes['phaseInstructions.'+stage]={before:prior||null,after:next||null};
      }
      continue;
    }
    if(before[key]!==after[key])changes[key]={before:before[key]??null,after:after[key]??null};
  }
  return changes;
}


@Injectable()
export class AccessGuard implements CanActivate {
  private readonly key = Buffer.from(process.env.ATRIUM_ACCESS_KEY ?? '');
  private readonly production = !!productionOrigin();
  private readonly ownerDigest = this.production?productionOwnerDigest():null;
  private readonly agents = credentials.parse(JSON.parse(process.env.ATRIUM_AGENT_CREDENTIALS ?? '[]'));
  private readonly humans = credentials.parse(JSON.parse(process.env.ATRIUM_HUMAN_CREDENTIALS ?? '[]'));
  constructor(private readonly storage:Storage) {
    // At least one real login path must be available unless the loopback pilot is enabled.
    if (!this.production && !localOrigin() && this.key.length < 24 && !this.humans.length)
      throw new Error('Configure an owner key or named human credentials.');
    const digests=[...this.agents,...this.humans,...(this.production?managedAgentKeys():[])].map(credential=>credential.sha256);
    if(this.ownerDigest)digests.push(this.ownerDigest);
    if(this.key.length>=24)digests.push(createHash('sha256').update(this.key).digest('hex'));
    if(new Set(digests).size!==digests.length)throw new Error('Duplicate credential across Atrium accounts.');
    if(new Set(this.humans.map(h=>h.name.toLowerCase())).size!==this.humans.length)
      throw new Error('Human account names must be unique.');
  }
  usesCredentialDigest(digest:string){
    return this.ownerDigest===digest||[...this.agents,...this.humans,...(this.production?managedAgentKeys():[])].some(item=>item.sha256===digest)||
      (this.key.length>=24&&createHash('sha256').update(this.key).digest('hex')===digest);
  }
  canActivate(ctx:ExecutionContext) {
    const http=ctx.switchToHttp();
    http.getResponse<{setHeader(name:string,value:string):void}>().setHeader('Cache-Control','no-store');
    const req = http.getRequest<AtriumRequest>();
    const header = req.headers.authorization;
    if(!header&&this.production&&browserOwner(req.headers,!['GET','HEAD'].includes(req.method))){
      req.actor={kind:'owner',source:'owner_key',name:(process.env.ATRIUM_OWNER_NAME?.trim()||'Propriétaire').slice(0,160)};
      return true;
    }
    if(!header&&!this.production&&localBrowser(req.headers)){
      req.actor={kind:'owner',source:'local',name:(process.env.ATRIUM_LOCAL_OWNER_NAME?.trim()||'Utilisateur local').slice(0,160)};
      return true;
    }
    const token = Buffer.from(typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '');
    if (!this.production && this.key.length>=24 && token.length===this.key.length && timingSafeEqual(token,this.key)) {
      req.actor={kind:'owner',source:'owner_key',name:'Clé propriétaire'};
      return true;
    }
    const digest=createHash('sha256').update(token).digest();
    const match=(principal:{sha256:string})=>timingSafeEqual(digest,Buffer.from(principal.sha256,'hex'));
    const human=token.length>=32 ? this.humans.find(match) : undefined;
    const managed=!human&&token.length>=32&&this.production&&!this.agents.some(match)?managedAgentKeys().find(match):undefined;
    const user=human ?? (token.length>=32 ? this.agents.find(match)??managed : undefined);
    if(!user) throw new UnauthorizedException('Clé d’accès invalide.');
    const projectId=req.params.projectId;
    const assistantAdmin=!human&&user.role==='admin';
    if(projectId&&user.role!=='admin'&&!user.projectIds.includes(projectId)) throw new NotFoundException('Projet introuvable.');
    if(req.method!=='GET'&&(
      (human?!Reflect.getMetadata(HUMAN_EDIT,ctx.getHandler()):Reflect.getMetadata(HUMAN_ONLY,ctx.getHandler()))||
      (!assistantAdmin&&(user.role!=='editor'||!projectId))
    )) throw new ForbiddenException('Cette action n’est pas autorisée pour ce compte.');
    req.actor={kind:human?'human':'assistant',name:assistantAdmin?declaredAssistantName(req.headers[assistantNameHeader]):user.name,projectIds:user.projectIds,role:user.role,
      ...(managed?{keyId:managed.id,keyName:managed.name}:{})};
    if(managed)recordKeyUse(this.storage,managed.id,req.actor.name);
    return true;
  }
}

type ProjectTransaction=Parameters<Parameters<Awaited<Storage['db']>['transaction']>[0]>[0];

/** Path of prerequisites from start to target (both included), or null when target cannot be reached. */
export function dependencyPath(links:readonly {taskId:string;dependsOnId:string}[],start:string,target:string):string[]|null{
  const next=new Map<string,string[]>();
  for(const l of links)next.set(l.taskId,[...(next.get(l.taskId)??[]),l.dependsOnId]);
  const previous=new Map<string,string>([[start,start]]),queue=[start];
  while(queue.length){
    const current=queue.shift()!;
    if(current===target){
      const path=[current];
      for(let at=current;at!==start;){at=previous.get(at)!;path.unshift(at);}
      return path;
    }
    for(const n of next.get(current)??[])if(!previous.has(n)){previous.set(n,current);queue.push(n);}
  }
  return null;
}

@Controller('projects')
@UseGuards(AccessGuard)
export class AtriumController {
  constructor(private readonly storage:Storage,private readonly alerts:Alerts) {}
  private get db() { return this.storage.db; }
  private async loadProject(id:string) {
    const [project] = await (await this.db).select().from(projects).where(eq(projects.id,parse(uuid,id))).limit(1);
    if (!project) throw new NotFoundException('Projet introuvable.');
    return project;
  }
  private async loadTask(projectId:string,id:string) {
    const [task] = await (await this.db).select().from(tasks)
      .where(and(eq(tasks.id,parse(uuid,id)),eq(tasks.projectId,projectId))).limit(1);
    if (!task) throw new NotFoundException('Tâche introuvable.');
    return task;
  }
  private async checkEpic(projectId:string,id?:string|null) {
    if (!id) return;
    const [epic] = await (await this.db).select({ id:epics.id }).from(epics)
      .where(and(eq(epics.id,id),eq(epics.projectId,projectId))).limit(1);
    if (!epic) throw new BadRequestException('Cet epic ne fait pas partie du projet.');
  }
  private async lockBacklog(tx:ProjectTransaction,id:string){
    const [row]=await tx.select().from(projects).where(eq(projects.id,id)).for('update');
    if(!row)throw new NotFoundException('Projet introuvable.');
    return row;
  }

  private async reopenEpicFor(tx:ProjectTransaction,projectId:string,epicId:string|null|undefined,status?:string){
    // Backlog ideas neither reopen a closed epic nor take on a backlog epic.
    if(!epicId||status==='done'||status==='backlog')return;
    await tx.update(epics).set({closedAt:null,completionEvidence:''}).where(and(eq(epics.id,epicId),eq(epics.projectId,projectId),isNotNull(epics.closedAt)));
    await tx.update(epics).set({stage:'active'}).where(and(eq(epics.id,epicId),eq(epics.projectId,projectId),eq(epics.stage,'backlog')));
  }
  private async checkEpicBacklog(tx:ProjectTransaction,projectId:string,epicId:string){
    const [committed]=await tx.select({id:tasks.id}).from(tasks)
      .where(and(eq(tasks.projectId,projectId),eq(tasks.epicId,epicId),notInArray(tasks.status,['backlog','done']),isNull(tasks.trashedAt))).limit(1);
    if(committed)throw new ConflictException('Remets d’abord au backlog les tickets engagés de cet épic, ou termine-les.');
  }

  private checkDone(task:{status?:string;criteria?:string;evidence?:string;blocked?:boolean;needsDecision?:boolean}) {
    if (task.status==='done' && (!task.criteria?.trim() || !task.evidence?.trim() || task.blocked || task.needsDecision)) {
      throw new BadRequestException('Pour terminer la tâche, indique ses critères et une preuve de validation, puis lève tout blocage ou décision en attente.');
    }
  }

  /** With « Capture exigée », an assistant ends a ticket only from the AI review, once it has attached an image during that review. */
  private async checkReviewImage(tx:ProjectTransaction,project:typeof projects.$inferSelect,actor:Actor,current:{id:string;status:Stage;phaseInstructions:PhaseInstructions}|null,status:Stage|undefined){
    if(!project.requireReviewImage||actor.kind!=='assistant'||status!=='done'||current?.status==='done')return;
    const guidance=phaseGuidance(project,current??{status:'ai_review',phaseInstructions:{}},'ai_review');
    const reminder=guidance.project||guidance.task?' Consigne de la revue IA : '+[guidance.project,guidance.task].filter(Boolean).join(' '):'';
    if(!current||current.status!=='ai_review')
      throw new BadRequestException('Ce projet exige une capture en revue IA : passe d’abord le ticket En revue IA, joins une image au ticket ou à ta revue IA, puis termine-le.'+reminder);
    // Compared in SQL to keep the microsecond precision; a ticket without a logged entry (before the journal) accepts any image.
    const entered=sql`(select max(${taskAudit.createdAt}) from ${taskAudit} where ${taskAudit.taskId} = ${current.id} and ${taskAudit.changes}->'status'->>'after' = 'ai_review')`;
    const [image]=await tx.select({id:attachments.id}).from(attachments)
      .where(and(eq(attachments.taskId,current.id),or(isNull(attachments.reviewId),inArray(attachments.reviewId,tx.select({id:reviews.id}).from(reviews).where(eq(reviews.kind,'ai')))),sql`${attachments.createdAt} >= coalesce(${entered}, '-infinity'::timestamptz)`)).limit(1);
    if(!image)throw new BadRequestException('Ce projet exige une capture en revue IA : joins au moins une image au ticket ou à ta revue IA depuis son passage En revue IA avant de le terminer.'+reminder);
  }
  private owner(req:AtriumRequest){
    if(!managesPortfolio(req.actor))throw new ForbiddenException('Droit de gestion du portefeuille requis.');
  }
  private async checkParent(db:Pick<Awaited<Storage['db']>,'select'>,id:string,parentId:string|null){
    const checked=new Set([parse(uuid,id)]);
    for(let current=parentId;current;){
      if(checked.has(current))throw new BadRequestException('La hiérarchie des projets ne peut pas contenir de boucle.');
      checked.add(current);
      const [parent]=await db.select({id:projects.id,parentId:projects.parentId}).from(projects).where(eq(projects.id,current));
      if(!parent)throw new NotFoundException('Projet parent introuvable.');
      current=parent.parentId;
    }
  }
  @Get('access') access(@Req() {actor}:AtriumRequest){
    return {name:actor.name,kind:actor.kind,role:actor.kind==='owner'?'editor':actor.role};
  }
  @Get() async list(@Req() req:AtriumRequest) {
    const db=await this.db;
    const visible=visibleProjects(req.actor);
    const rows=await db.select({
      project:projects,
      blockedCount:sql<number>`count(${tasks.id}) filter (where ${tasks.blocked} and ${tasks.status} <> 'backlog')`.mapWith(Number),
      decisionCount:sql<number>`count(${tasks.id}) filter (where ${tasks.needsDecision})`.mapWith(Number),
    }).from(projects).leftJoin(tasks,and(eq(tasks.projectId,projects.id),sql`${tasks.status} <> 'done'`,isNull(tasks.trashedAt)))
      .where(visible).groupBy(projects.id).orderBy(asc(projects.archived),desc(projects.createdAt),asc(projects.name));
    return rows.map(({project:p,...counts})=>({...withRevision(p),...counts,parentId:p.parentId&&allowed(req.actor,p.parentId)?p.parentId:null}));
  }
  @Post() async create(@Body() body:unknown) {
    const input=parse(projectInput,body),id=randomUUID(),db=await this.db;
    return db.transaction(async tx=>{
      if(input.parentId){
        await tx.execute(sql`lock table projects in share row exclusive mode`);
        await this.checkParent(tx,id,input.parentId);
      }
      const [saved]=await tx.insert(projects).values({...input,phaseInstructions:mergeInstructions({},input.phaseInstructions),id}).returning();
      return withRevision(saved);
    });
  }
  @HumanEdit()
  @Patch(':projectId') async update(@Param('projectId') id:string,@Body() body:unknown,@Req() req:AtriumRequest) {
    await this.loadProject(id);
    const {expectedRevision,...input}=parse(projectInput.partial().extend(revisionPatch),body),db=await this.db;
    if(input.archived!==undefined||input.parentId!==undefined)this.owner(req);
    // The capture rule binds assistants: only a person may switch it.
    if(input.requireReviewImage!==undefined&&req.actor.kind==='assistant')throw new ForbiddenException('Seule une personne peut activer ou retirer « Capture exigée ».');
    if (!Object.keys(input).length) throw new BadRequestException('Aucune modification.');
    const saved=await db.transaction(async tx=>{
      if(input.parentId!==undefined){
        await tx.execute(sql`lock table projects in share row exclusive mode`);
        await this.checkParent(tx,id,input.parentId);
      }
      const [current]=await tx.select().from(projects).where(eq(projects.id,id)).for('update');
      if(!current)throw new NotFoundException('Projet introuvable.');
      checkRevision(current,expectedRevision,req.actor.kind==='human');
      const values={...input,...(input.phaseInstructions?{phaseInstructions:mergeInstructions(current.phaseInstructions,input.phaseInstructions)}:{})};
      const [row]=await tx.update(projects).set(values).where(eq(projects.id,id)).returning();
      return row;
    });
    return {...withRevision(saved),parentId:saved.parentId&&allowed(req.actor,saved.parentId)?saved.parentId:null};
  }
  @Post(':projectId/dependencies') async addDependency(@Param('projectId') id:string,@Body() body:unknown,@Req() req:AtriumRequest){
    this.owner(req);const {dependencyId}=parse(dependencyInput,body);
    if(parse(uuid,id)===dependencyId)throw new BadRequestException('Un projet ne peut pas se référencer lui-même.');
    await Promise.all([this.loadProject(id),this.loadProject(dependencyId)]);
    await (await this.db).insert(projectDependencies).values({projectId:id,dependencyId}).onConflictDoNothing();
    return {linked:true};
  }
  @Delete(':projectId/dependencies/:dependencyId') async removeDependency(@Param('projectId') id:string,@Param('dependencyId') dependencyId:string,@Req() req:AtriumRequest){
    this.owner(req);await this.loadProject(id);
    await (await this.db).delete(projectDependencies).where(and(eq(projectDependencies.projectId,id),eq(projectDependencies.dependencyId,parse(uuid,dependencyId))));
    return {linked:false};
  }
  @Get('report') async portfolioReport(@Req() req:AtriumRequest) {
    const visible=(await this.list(req)).filter(p=>!p.archived);
    // Keep connection and memory pressure bounded for a large portfolio.
    const reports=[];
    for(const p of visible)reports.push(await this.report(p.id,req));
    return {projects:reports};
  }
  @Get(':projectId') async read(@Param('projectId') id:string,@Req() req:AtriumRequest) {
    const project=await this.loadProject(id),db=await this.db;
    const visible=visibleProjects(req.actor);
    const parentId=project.parentId&&allowed(req.actor,project.parentId)?project.parentId:null;
    const [epicRows,allRows,memory,parentRows,children,dependencies,taskLinks]=await Promise.all([
      db.select().from(epics).where(eq(epics.projectId,id)).orderBy(asc(epics.createdAt),asc(epics.id)),
      db.select().from(tasks).where(eq(tasks.projectId,id)).orderBy(asc(tasks.sortOrder),asc(tasks.id)),
      db.select().from(projectMemory).where(eq(projectMemory.projectId,id)).orderBy(desc(projectMemory.createdAt)),
      parentId?db.select(refFields).from(projects).where(eq(projects.id,parentId)):[],
      db.select(refFields).from(projects).where(and(eq(projects.parentId,id),visible)).orderBy(asc(projects.name)),
      db.select(refFields).from(projectDependencies).innerJoin(projects,eq(projects.id,projectDependencies.dependencyId))
        .where(and(eq(projectDependencies.projectId,id),visible)).orderBy(asc(projects.name)),
      dependencyLinks(db,id),
    ]);
    // AT-542: tickets in the trash leave every list; they are only returned under `trash`.
    const trash=allRows.filter(t=>t.trashedAt).sort((a,b)=>+b.trashedAt!-+a.trashedAt!),taskRows=allRows.filter(t=>!t.trashedAt);
    const reviewRows=taskRows.length ? await db.select().from(reviews).where(inArray(reviews.taskId,taskRows.map(t=>t.id))).orderBy(desc(reviews.createdAt)) : [];
    const {data:_data,...attachmentFields}=getTableColumns(attachments);
    const attachmentRows=taskRows.length ? await db.select(attachmentFields).from(attachments).where(inArray(attachments.taskId,taskRows.map(t=>t.id))).orderBy(asc(attachments.createdAt),asc(attachments.id)) : [];
    const [origin]=managesPortfolio(req.actor)?await (await this.db).select({id:projectDrafts.id}).from(projectDrafts)
      .where(eq(projectDrafts.projectId,project.id)).limit(1):[];
    return { ...(origin?{originDraftId:origin.id}:{}), project:{...withRevision(project),parentId}, parent:parentRows[0]??null, children, dependencies, epics:epicRows.map(withRevision), tasks:taskRows.map(withRevision), trash:trash.map(withRevision), taskDependencies:taskLinks, reviews:reviewRows.map(keyNames()), attachments:attachmentRows, memory };
  }
  @Get(':projectId/report') async report(@Param('projectId') id:string,@Req() req:AtriumRequest) {
    const workspace=await this.read(id,req),db=await this.db;
    const [activity]=await db.select({taskId:taskAudit.taskId,kind:taskAudit.kind,createdAt:taskAudit.createdAt,actorName:taskAudit.actorName})
      .from(taskAudit).innerJoin(tasks,eq(tasks.id,taskAudit.taskId)).where(eq(tasks.projectId,workspace.project.id))
      .orderBy(desc(taskAudit.createdAt),desc(taskAudit.id)).limit(1);
    const [correction]=await db.select({memoryId:memoryRevisions.memoryId,createdAt:memoryRevisions.createdAt,editor:memoryRevisions.editor})
      .from(memoryRevisions).innerJoin(projectMemory,eq(projectMemory.id,memoryRevisions.memoryId)).where(eq(projectMemory.projectId,workspace.project.id))
      .orderBy(desc(memoryRevisions.createdAt)).limit(1);
    return makeProjectReport(workspace,activity,correction);
  }
  @Get(':projectId/reports') async listSavedReports(@Param('projectId') id:string,@Query('page') query:unknown){
    await this.loadProject(id);
    const db=await this.db,page=parse(historyPage,query),size=30;
    const entries=await db.select({id:savedReports.id,title:savedReports.title,author:savedReports.author,createdAt:savedReports.createdAt})
      .from(savedReports).where(eq(savedReports.projectId,id)).orderBy(desc(savedReports.createdAt),desc(savedReports.id)).limit(size+1).offset(page*size);
    return {entries:entries.slice(0,size),hasMore:entries.length>size};
  }
  @Get(':projectId/reports/:reportId') async readSavedReport(@Param('projectId') id:string,@Param('reportId') reportId:string){
    await this.loadProject(id);
    const [saved]=await (await this.db).select().from(savedReports).where(and(eq(savedReports.projectId,id),eq(savedReports.id,parse(uuid,reportId))));
    if(!saved)throw new NotFoundException('Compte rendu introuvable.');
    return saved;
  }
  @HumanEdit()
  @Post(':projectId/reports') async saveReport(@Param('projectId') id:string,@Body() body:unknown,@Req() req:AtriumRequest){
    const data=parse(z.strictObject({title}),body);
    // Always compute a fresh snapshot server-side, with the current actor’s scope.
    const report=await this.report(id,req);
    // Related project details can be shared independently from the report's project.
    // Avoid persisting cross-project visibility; a later reader may have fewer rights.
    const sanitized={...report,parent:null,children:[],dependencies:[]};
    const [saved]=await (await this.db).insert(savedReports).values({...data,projectId:report.id,author:auditFields(req.actor).actorName,report:sanitized}).returning();
    return saved;
  }
  @Get(':projectId/export') async exportProject(@Param('projectId') id:string,@Req() req:AtriumRequest) {
    const workspace=await this.read(id,req);
    // Export only authenticated, project-scoped application data (no credentials or webhooks).
    return {schemaVersion:1,exportedAt:new Date().toISOString(),...workspace};
  }
  @HumanEdit()
  @Post(':projectId/epics') async createEpic(@Param('projectId') id:string,@Body() body:unknown) {
    await this.loadProject(id);
    const [saved]=await (await this.db).insert(epics).values({ ...parse(epicInput,body), projectId:id }).returning();
    return withRevision(saved);
  }
  @HumanEdit()
  @Patch(':projectId/epics/:epicId') async updateEpic(@Param('projectId') id:string,@Param('epicId') epicId:string,@Body() body:unknown,@Req() req:AtriumRequest) {
    await this.loadProject(id);
    const {expectedRevision,...input}=parse(epicInput.partial().extend(revisionPatch),body);
    if (!Object.keys(input).length) throw new BadRequestException('Aucune modification.');
    const where=and(eq(epics.id,parse(uuid,epicId)),eq(epics.projectId,id));
    return (await this.db).transaction(async tx=>{
      await this.lockBacklog(tx,id);
      const [current]=await tx.select().from(epics).where(where);
      if(!current)throw new NotFoundException('Epic introuvable.');
      checkRevision(current,expectedRevision,req.actor.kind==='human');
      if(current.closedAt&&input.criteria!==undefined&&input.criteria!==current.criteria)throw new ConflictException('Rouvre l’épic avant de changer ses critères de fin.');
      if(input.stage==='backlog'&&current.stage!=='backlog')await this.checkEpicBacklog(tx,id,current.id);
      const [saved]=await tx.update(epics).set(input).where(where).returning();
      return withRevision(saved);
    });
  }
  @HumanEdit()
  @Patch(':projectId/epics/:epicId/completion') async completeEpic(@Param('projectId') id:string,@Param('epicId') epicId:string,@Body() body:unknown,@Req() req:AtriumRequest){
    await this.loadProject(id);
    const input=parse(epicCompletion,body),where=and(eq(epics.id,parse(uuid,epicId)),eq(epics.projectId,id));
    return (await this.db).transaction(async tx=>{
      await this.lockBacklog(tx,id);
      const [current]=await tx.select().from(epics).where(where);
      if(!current)throw new NotFoundException('Epic introuvable.');
      checkRevision(current,input.expectedRevision,req.actor.kind==='human');
      if(input.closed){
        if(!current.criteria.trim())throw new BadRequestException('Renseigne les critères de fin de l’épic avant de le terminer.');
        // Backlog ideas stay attached for later and do not hold back the closure.
        const [open]=await tx.select({id:tasks.id}).from(tasks).where(and(eq(tasks.projectId,id),eq(tasks.epicId,current.id),notInArray(tasks.status,['done','backlog']),isNull(tasks.trashedAt))).limit(1);
        if(open)throw new ConflictException('Termine les tâches de l’épic avant de clôturer ses critères.');
      }
      const [saved]=await tx.update(epics).set(input.closed?{closedAt:current.closedAt??new Date(),completionEvidence:input.evidence}:{closedAt:null,completionEvidence:''}).where(where).returning();
      return withRevision(saved);
    });
  }
  @HumanEdit()
  @Post(':projectId/tasks') async createTask(@Param('projectId') id:string,@Body() body:unknown,@Req() req:AtriumRequest) {
    await this.loadProject(id);
    const {phaseInstructions,...input}=parse(taskInput,body),db=await this.db;
    const data={...input,...(phaseInstructions?{phaseInstructions:mergeInstructions({},phaseInstructions)}:{})};
    await this.checkEpic(id,data.epicId); this.checkDone(data);
    const [saved,project]=await db.transaction(async tx=>{
      const project=await this.lockBacklog(tx,id);
      await this.checkReviewImage(tx,project,req.actor,null,data.status);
      if(req.actor.kind==='assistant'&&data.status==='done')
        throw new BadRequestException('Une IA ne crée pas un ticket déjà terminé : crée-le, consigne une revue IA approuvée (record_ai_review), puis termine-le.');
      const code=importedTaskCode(data.name);
      if(data.status===undefined&&data.epicId){
        const [epic]=await tx.select({stage:epics.stage}).from(epics).where(and(eq(epics.id,data.epicId),eq(epics.projectId,id)));
        if(epic?.stage==='backlog')data.status='backlog';
      }
      const values={...data,projectId:id};
      const [preserved]=code
        ? await tx.insert(tasks).values({...values,code}).onConflictDoNothing({target:[tasks.projectId,tasks.code]}).returning()
        : [];
      const row=preserved ?? (await tx.insert(tasks).values(values).returning())[0];
      if(!row)throw new Error('Task insertion did not return a row.');
      await this.reopenEpicFor(tx,id,row.epicId,row.status);
      const keys=[...new Set<keyof typeof data>([...(Object.keys(data) as (keyof typeof data)[]),'status'])];
      await tx.insert(taskAudit).values({taskId:row.id,kind:'created',...auditFields(req.actor),changes:changesOf({},row,keys)});
      await this.alerts.recordTask(tx,row);
      return [row,project] as const;
    });
    return {...withRevision(saved),guidance:phaseGuidance(project,saved)};
  }
  @HumanEdit()
  @Patch(':projectId/tasks/:taskId') async updateTask(@Param('projectId') id:string,@Param('taskId') taskId:string,@Body() body:unknown,@Req() req:AtriumRequest) {
    const {expectedStatus,expectedRevision,phaseInstructions,...input}=parse(taskPatch,body),db=await this.db;
    const where=and(eq(tasks.id,parse(uuid,taskId)),eq(tasks.projectId,parse(uuid,id)));
    if (!Object.keys(input).length&&!phaseInstructions) throw new BadRequestException('Aucune modification.');
    await this.checkEpic(id,input.epicId);
    const [saved,project,autoStatus]=await db.transaction(async tx=>{
      const project=await this.lockBacklog(tx,id);
      const [current]=await tx.select().from(tasks).where(where).for('update');
      if(!current)throw new NotFoundException('Tâche introuvable.');
      notTrashed(current);
      if(expectedStatus&&current.status!==expectedStatus)throw new ConflictException('Le statut a changé entre-temps. Le tableau va être actualisé.');
      checkRevision(current,expectedRevision,req.actor.kind==='human');
      const merged=phaseInstructions&&mergeInstructions(current.phaseInstructions,phaseInstructions);
      const data={...input,...(merged&&!sameInstructions(merged,current.phaseInstructions)?{phaseInstructions:merged}:{})};
      this.checkDone({...current,...data});
      if(Object.entries(data).every(([key,value])=>current[key as keyof typeof data]===value))return [current,project,null] as const;
      if(data.status==='done'&&current.status!=='done'){
        const {waitingOn:open}=await linksOf(tx,current.id);
        if(open.length)throw new BadRequestException('Termine d’abord '+open.map(t=>t.code).join(', ')+' : ce ticket en dépend.');
      }
      await this.checkReviewImage(tx,project,req.actor,current,data.status);
      await this.checkAiReview(tx,req.actor,current,data);
      const movingEpic=data.epicId!==undefined&&data.epicId!==current.epicId;
      const movingStatus=data.status!==undefined&&data.status!==current.status;
      const [saved]=await tx.update(tasks).set({...data,...(movingEpic?{sortOrder:sql`nextval('task_order_seq')`}:{}),...(movingStatus?{statusChangedAt:sql`clock_timestamp()`}:{})}).where(where).returning();
      await this.reopenEpicFor(tx,id,saved.epicId,saved.status);
      const changes=changesOf(current,saved,Object.keys(data) as (keyof typeof data)[]);
      await tx.insert(taskAudit).values({taskId:saved.id,kind:'updated',...auditFields(req.actor),changes});
      await this.alerts.recordTask(tx,saved,current);
      // AT-265: an assistant that puts its pull request in the evidence of a ticket in progress has finished: Atrium moves it to En revue IA.
      if(req.actor.kind==='assistant'&&data.status===undefined&&data.evidence!==undefined&&canAutoReview(saved)){
        const repos=await tx.select({name:repositories.name,provider:repositories.provider}).from(repositories).where(eq(repositories.projectId,id));
        const [pr]=linkedPullRequests(saved.evidence,repos);
        const moved=pr&&await autoMoveToAiReview(tx,this.alerts,saved,'PR liée dans la preuve : '+pr);
        if(moved)return [moved,project,{from:saved.status,to:moved.status,reason:'PR liée',link:pr}] as const;
      }
      return [saved,project,null] as const;
    });
    // The assistant learns what the (possibly new) phase expects, and what it still waits on, without another call.
    const {waitingOn:open}=await linksOf(db,saved.id);
    return {...withRevision(saved),waitingOn:open,guidance:withWaiting(phaseGuidance(project,saved),open),...(autoStatus?{autoStatus}:{})};
  }
  @HumanEdit()
  @Patch(':projectId/tasks/:taskId/order') async reorderTask(@Param('projectId') id:string,@Param('taskId') taskId:string,@Body() body:unknown,@Req() req:AtriumRequest){
    await this.loadProject(id);
    const {neighborId,direction,expectedRevision,expectedNeighborRevision}=parse(taskOrder,body),target=parse(uuid,taskId);
    return (await this.db).transaction(async tx=>{
      await this.lockBacklog(tx,id);
      const scope=eq(tasks.projectId,id);
      const [current]=await tx.select().from(tasks).where(and(scope,eq(tasks.id,target)));
      if(!current)throw new NotFoundException('Tâche introuvable.');
      notTrashed(current);
      checkRevision(current,expectedRevision,req.actor.kind==='human');
      const sibling=current.epicId?eq(tasks.epicId,current.epicId):isNull(tasks.epicId);
      const comparison=direction==='up'?sql`${tasks.sortOrder} < ${current.sortOrder}`:sql`${tasks.sortOrder} > ${current.sortOrder}`;
      // AT-274: the neighbour is the next sibling the person sees, which may skip tickets hidden by the backlog filter;
      // swapping with it keeps the hidden tickets where they are.
      const [neighbor]=await tx.select().from(tasks).where(and(scope,sibling,comparison,eq(tasks.id,neighborId),isNull(tasks.trashedAt)));
      if(!neighbor)throw new ConflictException('L’ordre a changé entre-temps. Actualise le backlog.');
      checkRevision(neighbor,expectedNeighborRevision,req.actor.kind==='human');
      const swap=async (a:typeof current,b:typeof current)=>{
        const [row]=await tx.update(tasks).set({sortOrder:b.sortOrder}).where(and(scope,eq(tasks.id,a.id))).returning();
        await tx.insert(taskAudit).values({taskId:a.id,kind:'updated',...auditFields(req.actor),
          changes:{sortOrder:{before:String(a.sortOrder),after:String(row.sortOrder)}}});
        return row;
      };
      return {task:withRevision(await swap(current,neighbor)),neighbor:withRevision(await swap(neighbor,current))};
    });
  }
  @Get(':projectId/tasks/:taskId') async readTask(@Param('projectId') id:string,@Param('taskId') taskId:string){
    const project=await this.loadProject(id),task=await this.loadTask(id,taskId),db=await this.db;
    const {data:_data,...attachmentFields}=getTableColumns(attachments);
    const [epicRows,reviewRows,attachmentRows]=await Promise.all([
      task.epicId?db.select({id:epics.id,name:epics.name,goal:epics.goal}).from(epics).where(eq(epics.id,task.epicId)):[],
      db.select().from(reviews).where(eq(reviews.taskId,task.id)).orderBy(desc(reviews.createdAt)),
      db.select(attachmentFields).from(attachments).where(eq(attachments.taskId,task.id)).orderBy(asc(attachments.createdAt),asc(attachments.id)),
    ]);
    const links=await linksOf(db,task.id);
    return {task:withRevision(task),epic:epicRows[0]??null,guidance:withWaiting(phaseGuidance(project,task),links.waitingOn),...links,reviews:reviewRows.map(keyNames()),attachments:attachmentRows};
  }
  /** Finds a ticket of this project by id or code; a ticket of another project is never matched. */
  private async findTask(db:Db,projectId:string,ref:string){
    const id=uuid.safeParse(ref);
    const [task]=await db.select().from(tasks)
      .where(and(eq(tasks.projectId,projectId),id.success?eq(tasks.id,id.data):sql`upper(${tasks.code}) = ${ref.toUpperCase()}`)).limit(1);
    if(!task)throw new NotFoundException('Ticket introuvable dans ce projet : '+ref+'. Un ticket ne peut dépendre que d’un ticket du même projet.');
    return task;
  }
  @HumanEdit()
  @Post(':projectId/tasks/:taskId/dependencies') async linkTask(@Param('projectId') id:string,@Param('taskId') taskId:string,@Body() body:unknown,@Req() req:AtriumRequest){
    const projectId=parse(uuid,id),{dependsOn}=parse(taskDependencyInput,body),ref=parse(taskRef,taskId);
    await this.loadProject(projectId);
    return (await this.db).transaction(async tx=>{
      // The project row lock serializes link changes, so two concurrent links cannot close a loop together.
      await this.lockBacklog(tx,projectId);
      const [task,prerequisite]=[await this.findTask(tx,projectId,ref),await this.findTask(tx,projectId,dependsOn)];
      notTrashed(task);notTrashed(prerequisite);
      if(task.id===prerequisite.id)throw new BadRequestException('Un ticket ne peut pas dépendre de lui-même.');
      const links=await dependencyLinks(tx,projectId);
      if(links.some(l=>l.taskId===task.id&&l.dependsOnId===prerequisite.id))return {linked:true,...await linksOf(tx,task.id)};
      if(task.status==='done'&&prerequisite.status!=='done')
        throw new ConflictException(task.code+' est déjà terminé : rouvre-le avant de le faire dépendre de '+prerequisite.code+', qui ne l’est pas.');
      const loop=dependencyPath(links,prerequisite.id,task.id);
      if(loop){
        const codes=await tx.select({id:tasks.id,code:tasks.code}).from(tasks).where(inArray(tasks.id,loop));
        const code=(tid:string)=>codes.find(c=>c.id===tid)?.code??tid;
        throw new ConflictException('Ce lien créerait une boucle : '+[task.id,...loop].map(code).join(' attend ')+'.');
      }
      const actor=auditFields(req.actor);
      await tx.insert(taskDependencies).values({taskId:task.id,dependsOnId:prerequisite.id,author:actor.actorName,source:actor.source});
      await tx.insert(taskAudit).values([
        {taskId:task.id,kind:'updated',...actor,changes:{dependsOn:{before:null,after:prerequisite.code+' · '+prerequisite.name}}},
        {taskId:prerequisite.id,kind:'updated',...actor,changes:{blocks:{before:null,after:task.code+' · '+task.name}}},
      ]);
      return {linked:true,...await linksOf(tx,task.id)};
    });
  }
  @HumanEdit()
  @Delete(':projectId/tasks/:taskId/dependencies/:dependsOn') async unlinkTask(@Param('projectId') id:string,@Param('taskId') taskId:string,@Param('dependsOn') dependsOn:string,@Req() req:AtriumRequest){
    const projectId=parse(uuid,id),ref=parse(taskRef,dependsOn),target=parse(taskRef,taskId);
    await this.loadProject(projectId);
    return (await this.db).transaction(async tx=>{
      await this.lockBacklog(tx,projectId);
      const [task,prerequisite]=[await this.findTask(tx,projectId,target),await this.findTask(tx,projectId,ref)];
      const removed=await tx.delete(taskDependencies).where(and(eq(taskDependencies.taskId,task.id),eq(taskDependencies.dependsOnId,prerequisite.id))).returning();
      if(removed.length){
        const actor=auditFields(req.actor);
        await tx.insert(taskAudit).values([
          {taskId:task.id,kind:'updated',...actor,changes:{dependsOn:{before:prerequisite.code+' · '+prerequisite.name,after:null}}},
          {taskId:prerequisite.id,kind:'updated',...actor,changes:{blocks:{before:task.code+' · '+task.name,after:null}}},
        ]);
      }
      return {linked:false,...await linksOf(tx,task.id)};
    });
  }
  /** AT-542: people and assistants put a ticket in the trash; it keeps its status, epic and place for a restore. */
  @HumanEdit()
  @Post(':projectId/tasks/:taskId/trash') async trashTask(@Param('projectId') id:string,@Param('taskId') taskId:string,@Body() body:unknown,@Req() req:AtriumRequest){
    const projectId=parse(uuid,id),ref=parse(taskRef,taskId),{reason,expectedRevision}=parse(trashInput,body??{});
    await this.loadProject(projectId);
    return (await this.db).transaction(async tx=>{
      await this.lockBacklog(tx,projectId);
      const found=await this.findTask(tx,projectId,ref);
      const [current]=await tx.select().from(tasks).where(eq(tasks.id,found.id)).for('update');
      if(current.trashedAt)return {trashed:true,task:withRevision(current)};
      checkRevision(current,expectedRevision,req.actor.kind==='human');
      const actor=auditFields(req.actor);
      const [saved]=await tx.update(tasks).set({trashedAt:sql`clock_timestamp()`,trashedBy:actor.actorName,trashReason:reason??''}).where(eq(tasks.id,current.id)).returning();
      await tx.insert(taskAudit).values({taskId:saved.id,kind:'trashed',...actor,changes:{trash:{before:null,after:reason||'Mis à la corbeille'}}});
      return {trashed:true,task:withRevision(saved)};
    });
  }
  @HumanEdit()
  @Post(':projectId/tasks/:taskId/restore') async restoreTask(@Param('projectId') id:string,@Param('taskId') taskId:string,@Req() req:AtriumRequest){
    const projectId=parse(uuid,id),ref=parse(taskRef,taskId);
    await this.loadProject(projectId);
    return (await this.db).transaction(async tx=>{
      await this.lockBacklog(tx,projectId);
      const found=await this.findTask(tx,projectId,ref);
      const [current]=await tx.select().from(tasks).where(eq(tasks.id,found.id)).for('update');
      if(!current.trashedAt)return {trashed:false,task:withRevision(current)};
      const [saved]=await tx.update(tasks).set({trashedAt:null,trashedBy:'',trashReason:''}).where(eq(tasks.id,current.id)).returning();
      // Back in an epic closed (or put back to the backlog) meanwhile: an open ticket reopens it, as when one is added.
      await this.reopenEpicFor(tx,projectId,saved.epicId,saved.status);
      await tx.insert(taskAudit).values({taskId:saved.id,kind:'restored',...auditFields(req.actor),changes:{trash:{before:current.trashReason||'Mis à la corbeille',after:null}}});
      return {trashed:false,task:withRevision(saved)};
    });
  }
  /** AT-542: only a person deletes a ticket for good, and only from the trash. Reviews, history, images and links go with it; its code is never reused. */
  @HumanEdit()
  @Delete(':projectId/tasks/:taskId') async deleteTask(@Param('projectId') id:string,@Param('taskId') taskId:string,@Req() req:AtriumRequest){
    if(req.actor.kind==='assistant')throw new ForbiddenException('Seule une personne peut supprimer définitivement un ticket. Utilise trash_task pour le mettre à la corbeille.');
    const projectId=parse(uuid,id),ref=parse(taskRef,taskId);
    await this.loadProject(projectId);
    return (await this.db).transaction(async tx=>{
      await this.lockBacklog(tx,projectId);
      const found=await this.findTask(tx,projectId,ref);
      if(!found.trashedAt)throw new ConflictException('Mets d’abord '+found.code+' à la corbeille : la suppression définitive se fait depuis la corbeille.');
      await tx.delete(tasks).where(eq(tasks.id,found.id));
      return {deleted:true,id:found.id,code:found.code};
    });
  }
  @Get(':projectId/tasks/:taskId/history') async taskHistory(@Param('projectId') id:string,@Param('taskId') taskId:string,@Query('page') query:unknown){
    const task=await this.loadTask(id,taskId),page=parse(historyPage,query),size=30;
    const entries=await (await this.db).select().from(taskAudit).where(eq(taskAudit.taskId,task.id))
      .orderBy(desc(taskAudit.createdAt),desc(taskAudit.id)).limit(size+1).offset(page*size);
    return {entries:entries.slice(0,size).map(keyNames()),hasMore:entries.length>size};
  }
  /** People record a human review; an assistant records an AI review under its own name (AT-232), never a human one. */
  @HumanEdit()
  @Post(':projectId/tasks/:taskId/reviews') async review(@Param('projectId') id:string,@Param('taskId') taskId:string,@Body() body:unknown,@Req() req:AtriumRequest) {
    const projectId=parse(uuid,id),ref=parse(taskRef,taskId),data=parse(reviewInput,body),actor=req.actor;
    if(actor.kind==='owner'&&!data.reviewer)throw new BadRequestException('reviewer: indique le nom du relecteur.');
    await this.loadProject(projectId);
    return (await this.db).transaction(async tx=>{
      const found=await this.findTask(tx,projectId,ref);
      const [current]=await tx.select().from(tasks).where(eq(tasks.id,found.id)).for('update');
      notTrashed(current);
      const kind=actor.kind==='assistant'?'ai' as const:'human' as const;
      const reviewer=actor.kind==='owner'?data.reviewer!:actor.name;
      const selfReview=kind==='ai'&&(await this.cycleActors(tx,current.id)).includes(reviewer);
      const [saved]=await tx.insert(reviews).values({...data,reviewer,kind,selfReview,taskId:current.id,keyId:auditFields(actor).keyId}).returning();
      await tx.insert(taskAudit).values({taskId:current.id,kind:'reviewed',...auditFields(actor),changes:{
        reviewKind:{before:null,after:kind},reviewer:{before:null,after:saved.reviewer},verdict:{before:null,after:saved.verdict},version:{before:null,after:saved.version},
        ...(selfReview?{selfReview:{before:null,after:true}}:{}),
      }});
      // Changes requested during the AI review send the ticket back to work, with the review in its history.
      if(kind==='ai'&&saved.verdict==='changes'&&current.status==='ai_review'){
        const [moved]=await tx.update(tasks).set({status:'doing',statusChangedAt:sql`clock_timestamp()`}).where(eq(tasks.id,current.id)).returning();
        await tx.insert(taskAudit).values({taskId:moved.id,kind:'updated',...auditFields(actor),changes:{status:{before:current.status,after:moved.status}}});
        await this.alerts.recordTask(tx,moved,current);
        return {...saved,taskStatus:moved.status};
      }
      return {...saved,taskStatus:current.status};
    });
  }
  /** Names of who moved the ticket to En cours or En revue IA since it last entered En cours: they carried this cycle. */
  private async cycleActors(tx:ProjectTransaction,taskId:string){
    const started=sql`(select max(${taskAudit.createdAt}) from ${taskAudit} where ${taskAudit.taskId} = ${taskId} and ${taskAudit.changes}->'status'->>'after' = 'doing')`;
    const rows=await tx.selectDistinct({name:taskAudit.actorName}).from(taskAudit).where(and(eq(taskAudit.taskId,taskId),
      sql`${taskAudit.changes}->'status'->>'after' in ('doing','ai_review')`,sql`${taskAudit.createdAt} >= coalesce(${started}, '-infinity'::timestamptz)`));
    return rows.map(r=>r.name);
  }
  /** AT-232/AT-233: an assistant ends a ticket, from any phase, only with an approved AI review of the current version recorded in this work cycle. */
  private async checkAiReview(tx:ProjectTransaction,actor:Actor,current:typeof tasks.$inferSelect,next:{status?:Stage;version?:string}){
    if(actor.kind!=='assistant'||next.status!=='done'||current.status==='done')return;
    // AT-265: the AI review is a phase of its own; an assistant never skips it.
    if(current.status!=='ai_review')throw new BadRequestException('Une IA ne termine un ticket que depuis En revue IA : passe-le En revue IA (ou mets le lien de la PR dans la preuve), consigne une revue IA approuvée (record_ai_review), puis termine-le.');
    const version=next.version??current.version;
    // The cycle starts when the ticket last went back to En cours, or entered En revue IA if that is later.
    const started=sql`(select max(${taskAudit.createdAt}) from ${taskAudit} where ${taskAudit.taskId} = ${current.id} and ${taskAudit.changes}->'status'->>'after' in ('doing','ai_review'))`;
    const [latest]=await tx.select({verdict:reviews.verdict,version:reviews.version}).from(reviews)
      .where(and(eq(reviews.taskId,current.id),eq(reviews.kind,'ai'),sql`${reviews.createdAt} >= coalesce(${started}, '-infinity'::timestamptz)`))
      .orderBy(desc(reviews.createdAt)).limit(1);
    const what=version?'la version '+version:'la version actuelle';
    if(!latest)throw new BadRequestException('Pour terminer ce ticket, une IA doit d’abord consigner une revue IA approuvée de '+what+' (record_ai_review), pas seulement une preuve.');
    if(latest.verdict!=='approved')throw new BadRequestException('La dernière revue IA demande des changements : corrige, puis consigne une nouvelle revue IA approuvée avant de terminer.');
    if(version&&latest.version!==version)throw new BadRequestException('La revue IA approuvée porte sur la version '+latest.version+' et le ticket est en '+version+' : relis la version actuelle avant de terminer.');
  }
  @HumanEdit()
  @Post(':projectId/memory') async saveMemory(@Param('projectId') id:string,@Body() body:unknown,@Req() req:AtriumRequest) {
    await this.loadProject(id);
    const data=parse(memoryInput,body);
    const [saved]=await (await this.db).insert(projectMemory).values({...data,author:req.actor.kind==='owner'?data.author:req.actor.name,projectId:id}).returning();
    return saved;
  }
  @Get(':projectId/memory/:memoryId/history') async memoryHistory(@Param('projectId') id:string,@Param('memoryId') memoryId:string,@Query('page') query:unknown){
    await this.loadProject(id);
    const db=await this.db,page=parse(historyPage,query),size=30;
    const where=and(eq(projectMemory.id,parse(uuid,memoryId)),eq(projectMemory.projectId,id));
    if(!(await db.select({id:projectMemory.id}).from(projectMemory).where(where).limit(1)).length)
      throw new NotFoundException('Note introuvable.');
    const entries=await db.select().from(memoryRevisions).where(eq(memoryRevisions.memoryId,memoryId.toLowerCase()))
      .orderBy(desc(memoryRevisions.revision)).limit(size+1).offset(page*size);
    return {entries:entries.slice(0,size),hasMore:entries.length>size};
  }
  @HumanEdit()
  @Patch(':projectId/memory/:memoryId') async updateMemory(@Param('projectId') id:string,@Param('memoryId') memoryId:string,@Body() body:unknown,@Req() req:AtriumRequest){
    await this.loadProject(id);
    const {expectedRevision,...changes}=parse(memoryPatch,body);
    if(!Object.keys(changes).length)throw new BadRequestException('Aucune correction.');
    const db=await this.db,where=and(eq(projectMemory.id,parse(uuid,memoryId)),eq(projectMemory.projectId,id));
    return db.transaction(async tx=>{
      const [current]=await tx.select().from(projectMemory).where(where).for('update');
      if(!current)throw new NotFoundException('Note introuvable.');
      if(current.revision!==expectedRevision)throw new ConflictException('Cette note a changé. Recharge-la avant de corriger.');
      if(Object.entries(changes).every(([key,value])=>current[key as keyof typeof changes]===value))return current;
      const {kind,title,notes,source}=current;
      const actor=auditFields(req.actor);
      await tx.insert(memoryRevisions).values({memoryId:current.id,revision:current.revision,prior:{kind,title,notes,source},editor:actor.actorName,source:actor.source});
      const [saved]=await tx.update(projectMemory).set({...changes,revision:current.revision+1}).where(where).returning();
      return saved;
    });
  }

}

