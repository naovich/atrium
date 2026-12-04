import { BadRequestException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, lte, ne } from 'drizzle-orm';
import { z } from 'zod';
import { alerts, gitEvents, projects, repositories, tasks, watches } from './schema';
import { targetedWatches, reportSchedules } from './watch-schema';
import { Storage } from './storage';
import { BackgroundFailures, tickBackoff } from './background-failures';
import type { ReportSnapshot } from '../shared/model';

const uuid=z.uuid().transform(x=>x.toLowerCase());
const title=z.string().trim().min(1).max(160);
const iso=z.iso.datetime({offset:true}).transform(s=>new Date(s));
const inputWatch=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('task'),targetId:uuid}),
  z.strictObject({kind:z.literal('pull_request'),targetId:uuid}),
  z.strictObject({kind:z.literal('ci'),targetId:uuid}),
  z.strictObject({kind:z.literal('deadline'),title,dueAt:iso}),
]);
const inputSchedule=z.strictObject({
  title,frequency:z.enum(['daily','weekly']),projectIds:z.array(uuid).min(1).max(30).transform(ids=>[...new Set(ids)]),
  nextRunAt:iso,
});
function read<T>(schema:z.ZodType<T>,input:unknown){
  const res=schema.safeParse(input);
  if(!res.success)throw new BadRequestException('Paramètres de suivi invalides.');
  return res.data;
}
const state=(t:Pick<typeof tasks.$inferSelect,'status'|'blocked'|'needsDecision'>)=>[t.status,Number(t.blocked),Number(t.needsDecision)].join(':');
const view=(w:typeof targetedWatches.$inferSelect)=>({id:w.id,kind:w.kind,title:w.title,dueAt:w.dueAt,createdAt:w.createdAt,fired:w.lastState==='notified'});
const day=86_400_000;

@Injectable()
export class TargetedWatch implements OnModuleInit,OnModuleDestroy {
  private timer?:ReturnType<typeof setInterval>;
  private active?:Promise<void>;
  private cursor='';
  private retryAt=0;
  private readonly logger=new Logger(TargetedWatch.name);
  private readonly diagnostics=new BackgroundFailures(signal=>this.logger.warn(signal));
  constructor(private readonly storage:Storage){}
  onModuleInit(){
    const interval=process.env.NODE_ENV==='test'?250:15_000;
    this.timer=setInterval(()=>{
      if(this.active||Date.now()<this.retryAt)return;
      this.active=this.tick()
        .then(()=>{this.diagnostics.recover('watch_tick');this.retryAt=0;})
        .catch(error=>{this.retryAt=Date.now()+tickBackoff(interval,this.diagnostics.report('watch_tick',error));})
        .finally(()=>{this.active=undefined;});
    },interval);
    this.timer.unref();
  }
  async onModuleDestroy(){clearInterval(this.timer);await this.active;}

  async list(projectId:string){
    const db=await this.storage.db,id=read(uuid,projectId);
    if(!(await db.select({id:projects.id}).from(projects).where(eq(projects.id,id))).length)throw new NotFoundException('Projet introuvable.');
    return (await db.select().from(targetedWatches).where(eq(targetedWatches.projectId,id)).orderBy(desc(targetedWatches.createdAt))).map(view);
  }
  async add(projectId:string,raw:unknown){
    const id=read(uuid,projectId),input=read(inputWatch,raw),db=await this.storage.db;
    return db.transaction(async tx=>{
      const [project]=await tx.select().from(projects).where(and(eq(projects.id,id),eq(projects.archived,false))).for('update');
      if(!project)throw new NotFoundException('Projet actif introuvable.');
      const current=await tx.select().from(targetedWatches).where(eq(targetedWatches.projectId,id));
      let values:typeof targetedWatches.$inferInsert;
      if(input.kind==='task'){
        const [target]=await tx.select().from(tasks).where(and(eq(tasks.id,input.targetId),eq(tasks.projectId,id)));
        if(!target)throw new NotFoundException('Tâche introuvable dans ce projet.');
        const existing=current.find(w=>w.taskId===target.id);
        if(existing)return view(existing);
        values={projectId:id,kind:'task',taskId:target.id,title:target.name,lastState:state(target)};
      }else if(input.kind==='deadline'){
        if(input.dueAt.getTime()<=Date.now())throw new BadRequestException('L’échéance doit être dans le futur.');
        const existing=current.find(w=>w.kind==='deadline'&&w.title===input.title&&w.dueAt?.getTime()===input.dueAt.getTime());
        if(existing)return view(existing);
        values={projectId:id,kind:'deadline',title:input.title,dueAt:input.dueAt,lastState:'waiting'};
      }else{
        const [target]=await tx.select({id:gitEvents.id,title:gitEvents.title,status:gitEvents.status}).from(gitEvents)
          .innerJoin(repositories,eq(gitEvents.repoId,repositories.id))
          .where(and(eq(gitEvents.id,input.targetId),eq(repositories.projectId,id),eq(gitEvents.kind,input.kind)));
        if(!target)throw new NotFoundException('Événement Git introuvable dans ce projet.');
        const existing=current.find(w=>w.gitEventId===target.id);
        if(existing)return view(existing);
        values={projectId:id,kind:input.kind,gitEventId:target.id,title:target.title,lastState:target.status};
      }
      if(current.length>=50)throw new BadRequestException('La limite de suivis ciblés par projet est atteinte.');
      const [saved]=await tx.insert(targetedWatches).values(values).returning();
      return view(saved);
    });
  }
  async remove(projectId:string,id:string){
    const db=await this.storage.db;
    await db.delete(targetedWatches).where(and(eq(targetedWatches.projectId,read(uuid,projectId)),eq(targetedWatches.id,read(uuid,id))));
    return {stopped:true};
  }

  async reports(){
    return (await this.storage.db).select().from(reportSchedules).orderBy(desc(reportSchedules.createdAt)).limit(100);
  }
  async plan(raw:unknown){
    const data=read(inputSchedule,raw),db=await this.storage.db;
    if(data.nextRunAt.getTime()<=Date.now())throw new BadRequestException('La première exécution doit être dans le futur.');
    const eligible=await db.select({id:projects.id}).from(projects).where(and(inArray(projects.id,data.projectIds),eq(projects.archived,false)));
    if(eligible.length!==data.projectIds.length)throw new BadRequestException('Un projet sélectionné est introuvable ou archivé.');
    const [saved]=await db.insert(reportSchedules).values(data).returning();
    return saved;
  }
  async stopReport(id:string){
    const [row]=await (await this.storage.db).update(reportSchedules).set({enabled:false}).where(eq(reportSchedules.id,read(uuid,id))).returning();
    if(!row)throw new NotFoundException('Rapport introuvable.');
    return row;
  }

  async observeTask(taskId:string){
    // Called after the task transaction. A notification failure must not make it appear to have rolled back.
    try{
      const db=await this.storage.db;
      const rows=await db.select({id:targetedWatches.id}).from(targetedWatches).where(eq(targetedWatches.taskId,taskId));
      this.diagnostics.recover('watch_task_lookup');
      for(const row of rows)await this.poll(row.id,new Date()).catch(error=>this.diagnostics.report('watch_task_poll',error));
    }catch(error){this.diagnostics.report('watch_task_lookup',error);}
  }

  private async tick(){
    const db=await this.storage.db,now=new Date();
    const [due,watchRows]=await Promise.all([
      db.select({id:reportSchedules.id}).from(reportSchedules).where(and(eq(reportSchedules.enabled,true),lte(reportSchedules.nextRunAt,now))).orderBy(asc(reportSchedules.nextRunAt)).limit(30),
      db.select({id:targetedWatches.id}).from(targetedWatches).innerJoin(projects,eq(projects.id,targetedWatches.projectId))
        .where(and(eq(projects.archived,false),ne(targetedWatches.lastState,'notified'),this.cursor?gt(targetedWatches.id,this.cursor):undefined))
        .orderBy(asc(targetedWatches.id)).limit(300),
    ]);
    for(const row of due)await this.runReport(row.id,now).catch(error=>this.diagnostics.report('report_run',error));
    this.cursor=watchRows.length===300?watchRows.at(-1)!.id:'';
    for(const row of watchRows)await this.poll(row.id,now).catch(error=>this.diagnostics.report('watch_poll',error));
  }

  private async poll(id:string,now:Date){
    const db=await this.storage.db;
    await db.transaction(async tx=>{
      const [w]=await tx.select().from(targetedWatches).where(eq(targetedWatches.id,id)).for('update');
      if(!w)return;
      const [p]=await tx.select({archived:projects.archived}).from(projects).where(eq(projects.id,w.projectId));
      if(!p||p.archived)return;
      let next=w.lastState,titles:string[]=[];
      let sharedKey:string|undefined;
      if(w.kind==='task'&&w.taskId){
        const [t]=await tx.select().from(tasks).where(and(eq(tasks.id,w.taskId),eq(tasks.projectId,w.projectId)));
        if(!t)return;
        next=state(t);
        const [status,blocked,decision]=w.lastState.split(':');
        const [general]=await tx.select().from(watches).where(eq(watches.projectId,w.projectId));
        if(t.status==='done'&&status!=='done')titles.push(t.name+' : vérification terminée.');
        if(t.blocked&&blocked!=='1'&&!general?.taskBlocked)titles.push(t.name+' : nouveau blocage.');
        if(t.needsDecision&&decision!=='1'&&!general?.decisionNeeded)titles.push(t.name+' : une décision est attendue.');
      }else if(w.kind==='deadline'&&w.dueAt&&w.dueAt<=now&&w.lastState!=='notified'){
        next='notified';titles=[w.title+' : échéance atteinte.'];
      }else if(w.gitEventId){
        const [event]=await tx.select({status:gitEvents.status,title:gitEvents.title,sourceKey:gitEvents.sourceKey,repoId:gitEvents.repoId}).from(gitEvents)
          .innerJoin(repositories,eq(gitEvents.repoId,repositories.id)).where(and(eq(gitEvents.id,w.gitEventId),eq(repositories.projectId,w.projectId)));
        if(!event){
          await tx.delete(targetedWatches).where(eq(targetedWatches.id,w.id));return;
        }
        next=event.status;
        if(next!==w.lastState){
          if(w.kind==='pull_request'){
            const label:Record<string,string>={open:'ouverte',draft:'brouillon',merged:'fusionnée',closed:'fermée sans fusion'};
            titles=[event.title+' : '+(label[next]??next)+'.'];
          }else if(!['queued','pending','requested','in_progress','waiting'].includes(next)){
            const label:Record<string,string>={success:'réussi',failure:'échoué',cancelled:'annulé',skipped:'ignoré',timed_out:'délai dépassé'};
            titles=[event.title+' : vérification terminée ('+(label[next]??next)+').'];
            // Share the failure alert with project-wide notifications when enabled.
            if(next==='failure'){
              const [general]=await tx.select().from(watches).where(eq(watches.projectId,w.projectId));
              if(general?.ciFailure)sharedKey='ci:'+event.repoId+':'+event.sourceKey;
            }
          }
        }
      }
      if(next===w.lastState)return;
      await tx.update(targetedWatches).set({lastState:next}).where(eq(targetedWatches.id,w.id));
      for(const [i,title] of titles.entries()){
        const eventKey=sharedKey??('targeted:'+w.id+':'+randomUUID()+':'+i);
        await tx.insert(alerts).values({projectId:w.projectId,eventKey,kind:w.kind,title:title.slice(0,350)}).onConflictDoNothing();
      }
    });
  }

  private async runReport(id:string,now:Date){
    const db=await this.storage.db;
    await db.transaction(async tx=>{
      const [config]=await tx.select().from(reportSchedules).where(and(eq(reportSchedules.id,id),eq(reportSchedules.enabled,true),lte(reportSchedules.nextRunAt,now))).for('update');
      if(!config)return;
      const scope=await tx.select().from(projects).where(and(inArray(projects.id,config.projectIds),eq(projects.archived,false))).orderBy(asc(projects.name));
      const rows=scope.length?await tx.select().from(tasks).where(inArray(tasks.projectId,scope.map(p=>p.id))):[];
      const report:ReportSnapshot={generatedAt:now.toISOString(),projects:scope.map(p=>{
        const found=rows.filter(t=>t.projectId===p.id),open=found.filter(t=>t.status!=='done');
        return {id:p.id,name:p.name,nextAction:p.nextAction,todo:open.filter(t=>t.status==='todo').length,
          active:open.filter(t=>t.status!=='todo').length,completed:found.length-open.length,
          blocked:open.filter(t=>t.blocked).map(t=>t.code+' · '+t.name).slice(0,20),
          decisions:open.filter(t=>t.needsDecision).map(t=>t.code+' · '+t.name).slice(0,20)};
      })};
      const duration=config.frequency==='daily'?day:day*7;
      const first=config.nextRunAt.getTime();
      const next=new Date(first+(Math.floor((now.getTime()-first)/duration)+1)*duration);
      await tx.update(reportSchedules).set({latest:report,nextRunAt:next}).where(eq(reportSchedules.id,id));
    });
  }
}
