import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { alerts,watches,projects } from './schema';
import { Storage } from './storage';
import { TargetedWatch } from './targeted-watch';
import { BackgroundFailures } from './background-failures';

const defaults={taskBlocked:false,decisionNeeded:false,ciFailure:false};
const flags=z.strictObject({taskBlocked:z.boolean(),decisionNeeded:z.boolean(),ciFailure:z.boolean()});
const validId=(x:string)=>{if(!z.uuid().safeParse(x).success)throw new BadRequestException('Identifiant invalide.');};
type Flag=keyof typeof defaults;

@Injectable()
export class Alerts {
  private readonly logger=new Logger(Alerts.name);
  private readonly diagnostics=new BackgroundFailures(signal=>this.logger.warn(signal));
  constructor(private readonly storage:Storage,private readonly targeted:TargetedWatch){}
  observeTask(taskId:string){return this.targeted.observeTask(taskId);}
  private async exists(projectId:string){
    validId(projectId);
    const [p]=await (await this.storage.db).select({id:projects.id}).from(projects).where(eq(projects.id,projectId)).limit(1);
    if(!p)throw new NotFoundException('Projet introuvable.');
  }
  async list(projectId:string){
    await this.exists(projectId);
    const db=await this.storage.db;
    const [settings]=await db.select().from(watches).where(eq(watches.projectId,projectId)).limit(1);
    const rows=await db.select().from(alerts).where(eq(alerts.projectId,projectId)).orderBy(desc(alerts.createdAt)).limit(40);
    return {settings:settings??defaults,alerts:rows};
  }
  async settings(projectId:string,input:unknown){
    await this.exists(projectId);
    const data=flags.safeParse(input);
    if(!data.success)throw new BadRequestException('Préférences d’alerte invalides.');
    const [row]=await (await this.storage.db).insert(watches).values({projectId,...data.data})
      .onConflictDoUpdate({target:watches.projectId,set:data.data}).returning();
    return row;
  }
  async mark(projectId:string,alertId:string){
    await this.exists(projectId);validId(alertId);
    const [row]=await (await this.storage.db).update(alerts).set({read:true}).where(and(eq(alerts.id,alertId),eq(alerts.projectId,projectId))).returning();
    if(!row)throw new NotFoundException('Alerte introuvable.');
    return row;
  }
  async emitAfterTask(projectId:string,kind:Flag,eventKey:string,title:string){
    try{await this.emit(projectId,kind,eventKey,title);}
    catch(error){this.diagnostics.report('task_alert',error);}
  }
  async emit(projectId:string,kind:Flag,eventKey:string,title:string){
    const db=await this.storage.db;
    const [settings]=await db.select().from(watches).where(eq(watches.projectId,projectId)).limit(1);
    if(!settings?.[kind])return;
    await db.insert(alerts).values({projectId,kind,eventKey,title:title.slice(0,350)}).onConflictDoNothing();
  }
}

