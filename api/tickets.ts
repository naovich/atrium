import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { priorities, stages } from '../shared/model';
import { AccessGuard, visibleProjects, type Actor } from './projects';
import { epics, projects, tasks } from './schema';
import { Storage } from './storage';

/** AT-272: one call lists tickets by status across every accessible project,
 * instead of opening each project and sorting its tickets on the client. */

const uuid = z.uuid().transform(value=>value.toLowerCase());
/** `?status=doing,ai_review`, `?status=doing&status=ai_review`, or both. */
const listOf=<T extends readonly [string,...string[]]>(values:T)=>z.union([z.string(),z.array(z.string())])
  .transform(value=>[...new Set((Array.isArray(value)?value:[value]).flatMap(item=>item.split(',')).map(item=>item.trim()).filter(Boolean))])
  .pipe(z.array(z.enum(values)).min(1).max(values.length));
const flag=z.enum(['true','false']).transform(value=>value==='true');
const ticketsQuery=z.strictObject({
  status:listOf(stages).optional(),
  projectId:uuid.optional(),
  priority:listOf(priorities).optional(),
  assignee:z.string().trim().min(1).max(250).optional(),
  blocked:flag.optional(),
  needsDecision:flag.optional(),
  includeArchived:flag.optional(),
  limit:z.coerce.number().int().min(1).max(500).default(100),
  offset:z.coerce.number().int().min(0).max(100000).default(0),
});
export type TicketsQuery=z.infer<typeof ticketsQuery>;
export function parseTicketsQuery(query:unknown):TicketsQuery{
  const result=ticketsQuery.safeParse(query);
  if(!result.success)throw new BadRequestException(result.error.issues.map(i=>i.path.join('.')+': '+i.message));
  return result.data;
}

@Controller('tickets')
@UseGuards(AccessGuard)
export class TicketsController{
  constructor(private readonly storage:Storage){}
  @Get() async list(@Query() query:unknown,@Req() req:{actor:Actor}){
    const {status,projectId,priority,assignee,blocked,needsDecision,includeArchived,limit,offset}=parseTicketsQuery(query);
    const db=await this.storage.db;
    const where=and(
      // Same perimeter as GET /api/projects: a scoped account only sees its projects.
      visibleProjects(req.actor),
      includeArchived?undefined:eq(projects.archived,false),
      // AT-542: tickets in the trash are not listed.
      isNull(tasks.trashedAt),
      status?inArray(tasks.status,status):undefined,
      projectId?eq(tasks.projectId,projectId):undefined,
      priority?inArray(tasks.priority,priority):undefined,
      assignee!==undefined?eq(tasks.assignee,assignee):undefined,
      blocked!==undefined?eq(tasks.blocked,blocked):undefined,
      needsDecision!==undefined?eq(tasks.needsDecision,needsDecision):undefined,
    );
    const [rows,[count]]=await Promise.all([
      db.select({
        id:tasks.id,code:tasks.code,name:tasks.name,status:tasks.status,priority:tasks.priority,
        assignee:tasks.assignee,blocked:tasks.blocked,needsDecision:tasks.needsDecision,
        createdAt:tasks.createdAt,statusChangedAt:tasks.statusChangedAt,
        project:{id:projects.id,name:projects.name},
        epic:{id:epics.id,name:epics.name},
      }).from(tasks)
        .innerJoin(projects,eq(projects.id,tasks.projectId))
        .leftJoin(epics,eq(epics.id,tasks.epicId))
        .where(where)
        // No updatedAt on tasks: statusChangedAt is when the ticket entered its current status.
        .orderBy(desc(tasks.statusChangedAt),desc(tasks.createdAt),asc(tasks.id))
        .limit(limit).offset(offset),
      db.select({total:sql<number>`count(*)`.mapWith(Number)}).from(tasks)
        .innerJoin(projects,eq(projects.id,tasks.projectId)).where(where),
    ]);
    return {
      tickets:rows.map(row=>({...row,epic:row.epic?.id?row.epic:null})),
      total:count?.total??0,limit,offset,
    };
  }
}
