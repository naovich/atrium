import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, Injectable, NotFoundException, Param, Patch, Post, Req, ServiceUnavailableException, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { EvidenceObservation, EvidenceSnapshot } from './evidence-source';
import { gitLabEvidence, gitLabRepoName } from './gitlab';
import { AccessGuard,managesPortfolio,type Actor } from './projects';
import { gitEvents, projects, repositories, tasks } from './schema';
import { Storage } from './storage';
import { targetedWatches } from './watch-schema';
import { Alerts } from './alerts';
import { GitHubApp } from './github-app';
import { autoReviewFromPullRequest } from './auto-review';
import { explicitGitProofLinks, gitProofReport } from '../shared/git-proof';
import type { GitEvent } from '../shared/model';

const uuid=z.uuid();
const repoName=z.string().trim().min(3).max(140).regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/).refine(v=>!['.','..'].includes(v.split('/')[1]));
const branchInput=z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_.\/-]+$/);
const moveInput=z.strictObject({targetProjectId:uuid});
const linkInput=z.strictObject({name:z.string(),provider:z.enum(['github','gitlab']).default('github'),branch:branchInput.default('main')});
type Repo=typeof repositories.$inferSelect;
type Event=EvidenceObservation;
type GitHubSnapshot=EvidenceSnapshot&{issueStatus:'disabled'|'unavailable'|'synced'};
type ActorRequest={actor:Actor,rawBody?:Buffer};
const shape=z.looseObject({}).nullish().transform(x=>x??{});
const obj=(value:unknown):Record<string,unknown>=>{const r=shape.safeParse(value);return r.success?r.data:{};};
const str=(v:unknown)=>typeof v==='string'?v:'';
const label=(v:unknown,fallback:string)=>str(v).split(/\r?\n/,1)[0].trim().slice(0,240)||fallback;
const date=(v:unknown)=>{const d=new Date(str(v));return Number.isNaN(d.getTime())?null:d;};
const positive=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0?v:0;
const sha=(v:unknown)=>/^[a-f0-9]{7,64}$/i.test(str(v))?str(v):'';
const href=(name:string)=>'https://github.com/'+name;
const array=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
function read<T>(schema:z.ZodType<T>,input:unknown):T {
  const result=schema.safeParse(input);
  if(!result.success) throw new BadRequestException('Nom de dépôt, branche ou identifiant invalide.');
  return result.data;
}

function fromCommit(raw:unknown,name:string,branch:string):Event|null {
  const c=obj(raw), detail=obj(c.commit);
  const h=sha(c.sha??c.id), when=date(obj(detail.committer).date??obj(detail.author).date??c.timestamp);
  return h&&when?{sourceKey:'commit:'+h,kind:'commit',title:label(detail.message??c.message,'Commit '+h.slice(0,7)),
    link:href(name)+'/commit/'+h,status:'pushed',ref:branch,occurredAt:when}:null;
}
function fromPull(raw:unknown,name:string,action=''):Event|null {
  const p=obj(raw),number=positive(p.number);
  const when=date(p.updated_at??p.created_at);
  if(!number||!when)return null;
  const status=p.merged===true||str(p.merged_at)?'merged':p.state==='closed'||action==='closed'?'closed':p.draft===true?'draft':'open';
  return {sourceKey:'pull:'+number,kind:'pull_request',title:'#'+number+' '+label(p.title,'Pull request'),
    link:href(name)+'/pull/'+number,status,ref:str(obj(p.base).ref)||null,occurredAt:when};
}
function fromIssue(raw:unknown,name:string):Event|null {
  const i=obj(raw),number=positive(i.number),when=date(i.updated_at??i.created_at);
  // GitHub's issues API also returns pull requests; avoid duplicating them.
  if(i.pull_request||!number||!when||!['open','closed'].includes(str(i.state)))return null;
  return {sourceKey:'issue:'+number,kind:'issue',title:'#'+number+' '+label(i.title,'Issue'),
    link:href(name)+'/issues/'+number,status:i.state==='closed'?'closed':'open',ref:null,occurredAt:when};
}
function fromRun(raw:unknown,name:string,kind:'workflow'|'check'):Event|null {
  const r=obj(raw),number=positive(r.id),when=date(r.updated_at??r.completed_at??r.started_at??r.created_at);
  if(!number||!when)return null;
  return {sourceKey:kind+':'+number,kind:'ci',title:label(r.name,'Vérification CI'),
    link:href(name)+(kind==='workflow'?'/actions/runs/'+number:'/commit/'+(sha(r.head_sha)||'')+'/checks'),
    status:str(r.conclusion)||str(r.status)||'queued',ref:str(r.head_branch)||sha(r.head_sha)||null,occurredAt:when};
}

@Injectable()
export class GitHub {
  constructor(private readonly storage:Storage,private readonly alerts:Alerts,private readonly githubApp:GitHubApp){}
  private async persist(repo:Repo,records:(Event|null)[],webhook=false){
    const unique=new Map<string,Event>();
    for(const e of records)if(e){
      const seen=unique.get(e.sourceKey);
      if(!seen||seen.occurredAt<=e.occurredAt)unique.set(e.sourceKey,e);
    }
    const items=[...unique.values()];
    if(!items.length)return 0;
    const db=await this.storage.db;
    return db.transaction(async tx=>{
      // Serialize accepted snapshots for this repository without locking unrelated projects.
      const [current]=await tx.select({projectId:repositories.projectId,name:repositories.name}).from(repositories).where(eq(repositories.id,repo.id)).for('update');
      if(!current)return 0;
      const watched=items.filter(e=>e.kind==='pull_request'||e.kind==='ci');
      const previous=new Map((watched.length?await tx.select({source:gitEvents.sourceKey,status:gitEvents.status}).from(gitEvents)
        .where(and(eq(gitEvents.repoId,repo.id),inArray(gitEvents.sourceKey,watched.map(e=>e.sourceKey)))):[]).map(r=>[r.source,r.status]));
      const accepted=await tx.insert(gitEvents).values(items.map(e=>({...e,repoId:repo.id}))).onConflictDoUpdate({
        target:[gitEvents.repoId,gitEvents.sourceKey],
        set:{kind:sql`excluded.kind`,title:sql`excluded.title`,link:sql`excluded.link`,status:sql`excluded.status`,ref:sql`excluded.ref`,occurredAt:sql`excluded.occurred_at`},
        setWhere:sql`excluded.occurred_at >= ${gitEvents.occurredAt}`,
      }).returning();
      for(const event of accepted){
        await this.alerts.recordGit(tx,current.projectId,current.name,event,previous.get(event.sourceKey),webhook);
        // AT-265: an opened (or merged) pull request moves the tickets it names to En revue IA.
        await autoReviewFromPullRequest(tx,this.alerts,current.projectId,event,previous.get(event.sourceKey));
      }
      return accepted.length;
    });
  }
  async ensureProject(id:string){
    const [p]=await (await this.storage.db).select({id:projects.id}).from(projects).where(eq(projects.id,read(uuid,id))).limit(1);
    if(!p)throw new NotFoundException('Projet introuvable.');
  }
  async list(id:string){
    await this.ensureProject(id);
    const db=await this.storage.db;
    const rows=await db.select().from(repositories).where(eq(repositories.projectId,id)).orderBy(repositories.name);
    const tickets=await db.select({id:tasks.id,code:tasks.code,name:tasks.name,evidence:tasks.evidence}).from(tasks).where(and(eq(tasks.projectId,id),isNull(tasks.trashedAt))).orderBy(tasks.code,tasks.id);
    // Keep serving a short timeline, but retrieve matching proof beyond that window.
    // Scope both lookups to current project ownership (including concurrent moves).
    const ownRepos=db.select({id:repositories.id}).from(repositories).where(eq(repositories.projectId,id));
    const validCodes=tickets.map(t=>t.code).filter(code=>/^[A-Z0-9_-]{1,60}$/i.test(code)).slice(0,500);
    const explicit=explicitGitProofLinks(tickets,rows);
    const [events,linked,byCode]=await Promise.all([
      rows.length?db.select().from(gitEvents).where(inArray(gitEvents.repoId,ownRepos)).orderBy(desc(gitEvents.occurredAt),desc(gitEvents.id)).limit(100):[],
      explicit.length?db.select().from(gitEvents)
        .where(and(inArray(gitEvents.repoId,ownRepos),inArray(gitEvents.link,explicit)))
        .orderBy(sql`case when ${gitEvents.kind} = 'ci' and ${gitEvents.status} in ('failure','timed_out','action_required') then 0 else 1 end`,desc(gitEvents.occurredAt),desc(gitEvents.id)).limit(750):[],
      rows.length&&validCodes.length?db.select().from(gitEvents).where(and(
        inArray(gitEvents.repoId,ownRepos),inArray(gitEvents.kind,['commit','pull_request']),
        sql`${gitEvents.title} ~* ${'(^|[^A-Z0-9_-])('+validCodes.join('|')+')([^A-Z0-9_-]|$)'}`,
      )).orderBy(desc(gitEvents.occurredAt),desc(gitEvents.id)).limit(750):[],
    ]);
    const serialize=(event:typeof gitEvents.$inferSelect)=>({...event,occurredAt:event.occurredAt.toISOString()}) as GitEvent;
    const activity=events.map(serialize);
    const matched=[...new Map([...events,...linked,...byCode].map(e=>[e.id,e])).values()].map(serialize);
    return {repositories:rows,events:activity,delivery:gitProofReport(tickets,rows,matched)};
  }
  async attach(id:string,body:unknown){
    await this.ensureProject(id);
    const input=read(linkInput,body),name=read(input.provider==='gitlab'?gitLabRepoName:repoName,input.name).toLowerCase();
    const db=await this.storage.db;
    const [row]=await db.insert(repositories).values({projectId:id,name,provider:input.provider,branch:input.branch}).onConflictDoUpdate({
      target:[repositories.projectId,repositories.provider,repositories.name],set:{branch:input.branch},
    }).returning();
    return row;
  }
  private async get(id:string,repoId:string){
    await this.ensureProject(id);
    const [row]=await (await this.storage.db).select().from(repositories)
      .where(and(eq(repositories.projectId,id),eq(repositories.id,read(uuid,repoId)))).limit(1);
    if(!row)throw new NotFoundException('Dépôt introuvable.');
    return row;
  }
  async move(id:string,repoId:string,body:unknown){
    const {targetProjectId}=read(moveInput,body),db=await this.storage.db;
    return db.transaction(async tx=>{
      const [target]=await tx.select({id:projects.id,parentId:projects.parentId}).from(projects).where(eq(projects.id,targetProjectId)).for('update');
      if(!target||target.parentId!==read(uuid,id).toLowerCase())throw new BadRequestException('Le dépôt ne peut être déplacé que vers un sous-projet direct.');
      const [repo]=await tx.select().from(repositories).where(and(eq(repositories.projectId,id),eq(repositories.id,read(uuid,repoId)))).for('update');
      if(!repo)throw new NotFoundException('Dépôt introuvable.');
      const [duplicate]=await tx.select({id:repositories.id}).from(repositories).where(and(eq(repositories.projectId,target.id),eq(repositories.provider,repo.provider),eq(repositories.name,repo.name)));
      if(duplicate)throw new ConflictException('Ce dépôt est déjà lié au sous-projet.');
      // Do not move an owner's original watch with its repository to another project.
      await tx.delete(targetedWatches).where(and(eq(targetedWatches.projectId,repo.projectId),
        inArray(targetedWatches.gitEventId,tx.select({id:gitEvents.id}).from(gitEvents).where(eq(gitEvents.repoId,repo.id)))));
      const [moved]=await tx.update(repositories).set({projectId:target.id}).where(eq(repositories.id,repo.id)).returning();
      return moved;
    });
  }
  async detach(id:string,repoId:string){
    const row=await this.get(id,repoId);
    await (await this.storage.db).delete(repositories).where(eq(repositories.id,row.id));
    return {detached:true};
  }
  async sync(id:string,repoId:string){
    const repo=await this.get(id,repoId);
    const snapshot:EvidenceSnapshot&Partial<Pick<GitHubSnapshot,'issueStatus'>>=repo.provider==='gitlab'
      ?await gitLabEvidence(process.env.GITLAB_READ_TOKEN?.trim()).read(repo)
      :await this.readGitHub(repo);
    const imported=await this.persist(repo,snapshot.events);
    await (await this.storage.db).update(repositories).set({private:snapshot.private,lastSyncAt:new Date()}).where(eq(repositories.id,repo.id));
    return {imported,...(snapshot.issueStatus?{issueStatus:snapshot.issueStatus}:{}),...(snapshot.unavailable?.length?{unavailable:snapshot.unavailable}:{})};
  }
  private async readGitHub(repo:Repo):Promise<GitHubSnapshot>{
    const token=await this.githubApp.tokenFor(repo.name);
    const name=repo.name.split('/').map(encodeURIComponent).join('/');
    const base='https://api.github.com/repos/'+name;
    const headers:Record<string,string>={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Atrium'};
    if(token)headers.Authorization='Bearer '+token;
    async function request(path:string,optional=false){
      try{
        const r=await fetch(base+path,{headers,signal:AbortSignal.timeout(7000),redirect:'error'});
        if(optional&&[403,404,410].includes(r.status))return null;
        if(!r.ok)throw new Error('HTTP '+r.status);
        return await r.json() as unknown;
      }catch(e){throw new BadGatewayException(token?'Lecture GitHub impossible. Vérifie la branche et les droits de lecture.':'Lecture GitHub impossible. Pour un dépôt privé, utilise « Connecter GitHub ».');}
    }
    const meta=obj(await request(''));
    const [commits,pulls,runs,issues] = await Promise.all([
      request('/commits?per_page=10&sha='+encodeURIComponent(repo.branch)),
      request('/pulls?per_page=10&state=all&sort=updated'),
      request('/actions/runs?per_page=10'),
      meta.has_issues===false?Promise.resolve(null):request('/issues?per_page=20&state=all&sort=updated',true),
    ]);
    const events=[
      ...array(commits).map(x=>fromCommit(x,repo.name,repo.branch)),
      ...array(issues).map(x=>fromIssue(x,repo.name)),
      ...array(pulls).map(x=>fromPull(x,repo.name)),
      ...array(obj(runs).workflow_runs).map(x=>fromRun(x,repo.name,'workflow')),
    ];
    const issueStatus=meta.has_issues===false?'disabled':issues===null?'unavailable':'synced';
    return {private:meta.private!==false,events:events.flatMap(event=>event?[event]:[]),issueStatus};
  }
  async receive(raw:Buffer|undefined,signature:string|undefined,event:string|undefined,body:unknown){
    const secret=process.env.GITHUB_WEBHOOK_SECRET;
    if(!secret||Buffer.byteLength(secret)<32)throw new ServiceUnavailableException('Webhook GitHub non configuré.');
    if(!raw||!signature||!/^sha256=[0-9a-f]{64}$/.test(signature))throw new UnauthorizedException('Signature GitHub invalide.');
    const expected=createHmac('sha256',secret).update(raw).digest();
    if(!timingSafeEqual(expected,Buffer.from(signature.slice(7),'hex')))throw new UnauthorizedException('Signature GitHub invalide.');
    const payload=obj(body);
    const repo=repoName.safeParse(obj(payload.repository).full_name);
    if(!repo.success)return {processed:0};
    const name=repo.data.toLowerCase();
    const subscriptions=await (await this.storage.db).select().from(repositories).where(and(eq(repositories.provider,'github'),eq(repositories.name,name)));
    let processed=0;
    for(const sub of subscriptions){
      if(event==='push'&&payload.ref==='refs/heads/'+sub.branch) {
        processed+=await this.persist(sub,array(payload.commits).slice(0,250).map(c=>fromCommit(c,name,sub.branch)));
      } else if(event==='pull_request'){
        processed+=await this.persist(sub,[fromPull(payload.pull_request,name,str(payload.action))]);
      } else if(event==='issues'){
        processed+=await this.persist(sub,[fromIssue(payload.issue,name)]);
      } else if(event==='workflow_run'){
        processed+=await this.persist(sub,[fromRun(payload.workflow_run,name,'workflow')],true);
      } else if(event==='check_run'){
        processed+=await this.persist(sub,[fromRun(payload.check_run,name,'check')],true);
      }
    }
    return {processed};
  }
}

@Controller('projects/:projectId/github')
@UseGuards(AccessGuard)
export class GitHubController{
  constructor(private readonly github:GitHub){}
  private owner(req:ActorRequest){if(!managesPortfolio(req.actor))throw new ForbiddenException('Droit de gestion du portefeuille requis.');}
  @Get() list(@Param('projectId') id:string){return this.github.list(id);}
  @Post() attach(@Req() req:ActorRequest,@Param('projectId') id:string,@Body() data:unknown){this.owner(req);return this.github.attach(id,data);}
  @Post(':repoId/sync') sync(@Req() req:ActorRequest,@Param('projectId') id:string,@Param('repoId') repoId:string){this.owner(req);return this.github.sync(id,repoId);}
  @Patch(':repoId') move(@Req() req:ActorRequest,@Param('projectId') id:string,@Param('repoId') repoId:string,@Body() data:unknown){this.owner(req);return this.github.move(id,repoId,data);}
  @Delete(':repoId') detach(@Req() req:ActorRequest,@Param('projectId') id:string,@Param('repoId') repoId:string){this.owner(req);return this.github.detach(id,repoId);}
}

@Controller('webhooks/github')
export class WebhookController{
  constructor(private readonly github:GitHub){}
  @Post() @HttpCode(200) receive(@Req() req:RawBodyRequest<ActorRequest>,@Headers('x-hub-signature-256') signature:string|undefined,
    @Headers('x-github-event') event:string|undefined,@Body() body:unknown){
    return this.github.receive(req.rawBody,signature,event,body);
  }
}

