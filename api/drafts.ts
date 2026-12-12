import { BadRequestException,Body,CanActivate,ConflictException,Controller,Delete,ExecutionContext,ForbiddenException,Get,Injectable,NotFoundException,Param,Patch,Post,Query,Req,UseGuards } from '@nestjs/common';
import { createHash,timingSafeEqual } from 'node:crypto';
import { and,desc,eq,isNull,sql } from 'drizzle-orm';
import { z } from 'zod';
import { draftEpicLimit,draftNotesLimit,draftTaskLimit,draftTitleLimit } from '../shared/drafts';
import { AccessGuard,auditFields,managesPortfolio,type Actor } from './projects';
import { epics,projectDrafts,projects,taskAudit,tasks } from './schema';
import { Storage } from './storage';

const uuid=z.uuid().transform(value=>value.toLowerCase());
const wellFormed=(value:string)=>!/[\u0000\ud800-\udfff]/u.test(value);
const title=z.string().trim().max(draftTitleLimit).refine(wellFormed);
const name=z.string().trim().min(1).max(draftTitleLimit).refine(wellFormed);
const notes=z.string().max(draftNotesLimit).refine(wellFormed);
const revision=z.number().int().min(1).max(2147483646);
const create=z.strictObject({title:title.optional(),notes:notes.optional()});
const patch=z.strictObject({title:title.optional(),notes:notes.optional(),expectedRevision:revision})
  .refine(value=>value.title!==undefined||value.notes!==undefined);
const append=z.strictObject({text:notes.min(1),expectedRevision:revision});
const convert=z.strictObject({expectedRevision:revision,name,description:z.string().trim().min(1).max(12000).refine(wellFormed),
  epics:z.array(z.strictObject({name,tasks:z.array(name).max(draftTaskLimit).optional()})).max(draftEpicLimit).optional(),
  tasks:z.array(name).max(draftTaskLimit).optional(),
}).refine(value=>(value.tasks?.length??0)+(value.epics??[]).reduce((sum,epic)=>sum+(epic.tasks?.length??0),0)<=draftTaskLimit,'50 tâches initiales au maximum.');
const pagination=z.coerce.number().int().min(0).max(1000).default(0);
const missing=()=>new NotFoundException('Brouillon introuvable.');
const stale=()=>new ConflictException('Le brouillon a changé ailleurs. Recharge-le avant de réessayer.');
const converted=()=>new ConflictException('Ce brouillon a été converti. Ses notes d’origine sont conservées en lecture seule.');
function parse<T>(schema:z.ZodType<T>,input:unknown){
  const result=schema.safeParse(input);
  if(!result.success)throw new BadRequestException(result.error.issues.map(issue=>issue.path.join('.')+': '+issue.message));
  return result.data;
}

type Request={headers:{authorization?:string};actor:Actor;draftIntake?:true};
@Injectable()
export class DraftAccessGuard implements CanActivate {
  private readonly digest=process.env.ATRIUM_DRAFT_INTAKE_SHA256??'';
  constructor(private readonly existing:AccessGuard){
    if(this.digest&&(!/^[a-f0-9]{64}$/.test(this.digest)||this.existing.usesCredentialDigest(this.digest)))throw new Error('ATRIUM_DRAFT_INTAKE_SHA256 doit être un SHA-256 hexadécimal distinct des comptes Atrium.');
  }
  canActivate(ctx:ExecutionContext){
    const req=ctx.switchToHttp().getRequest<Request>();
    ctx.switchToHttp().getResponse<{setHeader(name:string,value:string):void}>().setHeader('Cache-Control','no-store');
    const header=req.headers.authorization;
    const token=typeof header==='string'&&header.startsWith('Bearer ')?header.slice(7):'';
    const intakeHandler=['createDraft','appendDraft'].includes(ctx.getHandler().name);
    if(this.digest&&token.length>=32&&timingSafeEqual(createHash('sha256').update(token).digest(),Buffer.from(this.digest,'hex'))){
      if(!intakeHandler)throw new ForbiddenException('Cette clé peut seulement déposer ou compléter ses brouillons.');
      req.draftIntake=true;return true;
    }
    this.existing.canActivate(ctx);
    if(!managesPortfolio(req.actor))throw new ForbiddenException('Droit de gestion du portefeuille requis.');
    return true;
  }
}

const listFields={id:projectDrafts.id,title:projectDrafts.title,revision:projectDrafts.revision,projectId:projectDrafts.projectId,
  createdAt:projectDrafts.createdAt,updatedAt:projectDrafts.updatedAt,convertedAt:projectDrafts.convertedAt,projectName:projects.name};
type Transaction=Parameters<Parameters<Awaited<Storage['db']>['transaction']>[0]>[0];

@Controller('drafts')
@UseGuards(DraftAccessGuard)
export class DraftsController {
  constructor(private readonly storage:Storage){}
  private async locked(tx:Transaction,id:string){
    const [row]=await tx.select().from(projectDrafts).where(eq(projectDrafts.id,id)).limit(1).for('update');
    if(!row)throw missing();
    return row;
  }

  @Get() async list(@Query('page') query:unknown){
    const page=parse(pagination,query),size=30;
    const rows=await(await this.storage.db).select(listFields).from(projectDrafts).leftJoin(projects,eq(projects.id,projectDrafts.projectId))
      .orderBy(desc(projectDrafts.updatedAt),desc(projectDrafts.id)).limit(size+1).offset(page*size);
    return {drafts:rows.slice(0,size),hasMore:rows.length>size};
  }
  @Get(':draftId') async read(@Param('draftId') raw:string){
    const id=parse(uuid,raw);
    const [draft]=await(await this.storage.db).select({...listFields,notes:projectDrafts.notes}).from(projectDrafts)
      .leftJoin(projects,eq(projects.id,projectDrafts.projectId)).where(eq(projectDrafts.id,id)).limit(1);
    if(!draft)throw missing();
    return draft;
  }
  @Post() async createDraft(@Body() body:unknown,@Req() req:Request){
    const data=parse(create,body),intakeOwned=req.draftIntake===true;
    const [draft]=await(await this.storage.db).insert(projectDrafts).values({...data,intakeOwned}).returning({id:projectDrafts.id,revision:projectDrafts.revision});
    return draft;
  }
  @Patch(':draftId') async edit(@Param('draftId') raw:string,@Body() body:unknown){
    const id=parse(uuid,raw),{expectedRevision,...data}=parse(patch,body);
    return (await this.storage.db).transaction(async tx=>{
      const row=await this.locked(tx,id);
      if(row.projectId)throw converted();
      if(row.revision!==expectedRevision)throw stale();
      const [saved]=await tx.update(projectDrafts).set({...data,revision:row.revision+1,updatedAt:sql`clock_timestamp()`}).where(eq(projectDrafts.id,id))
        .returning({id:projectDrafts.id,revision:projectDrafts.revision,updatedAt:projectDrafts.updatedAt});
      return saved;
    });
  }
  @Post(':draftId/append') async appendDraft(@Param('draftId') raw:string,@Body() body:unknown,@Req() req:Request){
    const id=parse(uuid,raw),data=parse(append,body);
    return (await this.storage.db).transaction(async tx=>{
      const row=await this.locked(tx,id);
      if(req.draftIntake&&!row.intakeOwned)throw missing();
      if(row.projectId)throw converted();
      if(row.revision!==data.expectedRevision)throw stale();
      const combined=row.notes+data.text;
      if(combined.length>draftNotesLimit)throw new BadRequestException('Le brouillon dépasse 120 000 caractères.');
      const [saved]=await tx.update(projectDrafts).set({notes:combined,revision:row.revision+1,updatedAt:sql`clock_timestamp()`}).where(eq(projectDrafts.id,id))
        .returning({id:projectDrafts.id,revision:projectDrafts.revision});
      return saved;
    });
  }
  @Delete(':draftId') async deleteDraft(@Param('draftId') raw:string){
    const id=parse(uuid,raw);
    const [deleted]=await(await this.storage.db).delete(projectDrafts).where(eq(projectDrafts.id,id))
      .returning({id:projectDrafts.id,projectId:projectDrafts.projectId});
    if(!deleted)throw missing();
    return {deleted:true,id:deleted.id,projectId:deleted.projectId};
  }
  @Post(':draftId/convert') async convertDraft(@Param('draftId') raw:string,@Body() body:unknown,@Req() req:Request){
    const id=parse(uuid,raw),data=parse(convert,body);
    return (await this.storage.db).transaction(async tx=>{
      const row=await this.locked(tx,id);
      if(row.projectId)return {id:row.projectId,alreadyConverted:true};
      if(row.revision!==data.expectedRevision)throw stale();
      const [project]=await tx.insert(projects).values({name:data.name,description:data.description}).returning({id:projects.id});
      const addTasks=async(names:string[],epicId:string|null)=>{
        if(!names.length)return;
        const added=await tx.insert(tasks).values(names.map(name=>({projectId:project.id,epicId,name}))).returning();
        await tx.insert(taskAudit).values(added.map(task=>({taskId:task.id,kind:'created' as const,...auditFields(req.actor),
          changes:{name:{before:null,after:task.name},epicId:{before:null,after:task.epicId},status:{before:null,after:task.status}}})));
      };
      for(const entry of data.epics??[]){
        const [epic]=await tx.insert(epics).values({projectId:project.id,name:entry.name}).returning({id:epics.id});
        await addTasks(entry.tasks??[],epic.id);
      }
      await addTasks(data.tasks??[],null);
      await tx.update(projectDrafts).set({projectId:project.id,convertedAt:sql`clock_timestamp()`,updatedAt:sql`clock_timestamp()`,revision:row.revision+1})
        .where(and(eq(projectDrafts.id,id),isNull(projectDrafts.projectId)));
      return {id:project.id,alreadyConverted:false};
    });
  }
}
