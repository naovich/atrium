import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, PayloadTooLargeException, Post, Query, Req, Res, StreamableFile, UnsupportedMediaTypeException, UseGuards } from '@nestjs/common';
import { and, count, eq, getTableColumns, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { attachmentMaxBytes, attachmentMaxCount, type AttachmentType } from '../shared/model';
import { sniffImage } from '../shared/image';
import { AccessGuard, auditFields, HumanEdit, notTrashed, type Actor } from './projects';
import { attachments, reviews, taskAudit, tasks } from './schema';
import { Storage } from './storage';

type Request = {actor:Actor};
type Reply = {setHeader(name:string,value:string):void};
const uuid=z.uuid().transform(value=>value.toLowerCase());
function id(value:string){
  const parsed=uuid.safeParse(value);
  if(!parsed.success)throw new BadRequestException('Identifiant invalide.');
  return parsed.data;
}
const {data:_data,...metadata}=getTableColumns(attachments);

const extensions:Record<AttachmentType,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'};
export function attachmentName(raw:unknown,type:AttachmentType){
  // Express has already decoded the query string.
  let name=typeof raw==='string'?raw:'';
  name=name.replace(/[\p{Cc}\p{Cf}\p{Cs}/\\]/gu,'').trim().slice(0,120);
  return name||'image.'+extensions[type];
}
/** Paths whose body is a raw image (see main.ts). */
export const attachmentUpload=(url:string)=>/^\/api\/projects\/[^/?]+\/(?:tasks|reviews)\/[^/?]+\/attachments(?:\?|$)/iu.test(url);

const ownAiReview=(review:{kind:string;reviewer:string},name:string)=>review.kind==='ai'&&review.reviewer===name;

@Controller('projects')
@UseGuards(AccessGuard)
export class AttachmentsController {
  constructor(private readonly storage:Storage){}
  private async upload(projectId:string,taskId:string,reviewId:string|null,body:unknown,name:unknown,req:Request){
    if(!Buffer.isBuffer(body)||!body.length)
      throw new UnsupportedMediaTypeException('Envoie l’image brute avec son type (image/png, image/jpeg, image/webp ou image/gif).');
    if(body.length>attachmentMaxBytes)throw new PayloadTooLargeException('Image trop lourde : 5 Mo maximum.');
    const type=sniffImage(body);
    if(!type)throw new UnsupportedMediaTypeException('Format refusé : seuls PNG, JPEG, WebP et GIF sont acceptés.');
    const actor=auditFields(req.actor),db=await this.storage.db;
    return db.transaction(async tx=>{
      // Lock the task so two concurrent uploads cannot exceed the limit.
      const [task]=await tx.select({id:tasks.id,code:tasks.code,trashedAt:tasks.trashedAt}).from(tasks).where(and(eq(tasks.id,taskId),eq(tasks.projectId,projectId))).for('update');
      if(!task)throw new NotFoundException('Tâche introuvable.');
      notTrashed(task);
      const scope=reviewId?eq(attachments.reviewId,reviewId):and(eq(attachments.taskId,taskId),isNull(attachments.reviewId));
      const [{total}]=await tx.select({total:count()}).from(attachments).where(scope);
      if(total>=attachmentMaxCount)throw new ConflictException(`Limite atteinte : ${attachmentMaxCount} images maximum par ${reviewId?'revue':'ticket'}.`);
      const [saved]=await tx.insert(attachments).values({taskId,reviewId,name:attachmentName(name,type),contentType:type,size:body.length,data:body,author:actor.actorName,source:actor.source,keyId:actor.keyId})
        .returning(metadata);
      await tx.insert(taskAudit).values({taskId,kind:'updated',...actor,changes:{[reviewId?'reviewImage':'image']:{before:null,after:saved.name}}});
      return saved;
    });
  }
  @HumanEdit()
  @Post(':projectId/tasks/:taskId/attachments') async addTaskImage(@Param('projectId') projectId:string,@Param('taskId') taskId:string,
    @Body() body:unknown,@Query('name') name:unknown,@Req() req:Request){
    return this.upload(id(projectId),id(taskId),null,body,name,req);
  }
  /** A person adds images to a human review; an assistant only to its own AI review (AT-232). */
  @HumanEdit()
  @Post(':projectId/reviews/:reviewId/attachments') async addReviewImage(@Param('projectId') projectId:string,@Param('reviewId') reviewId:string,
    @Body() body:unknown,@Query('name') name:unknown,@Req() req:Request){
    const [review]=await (await this.storage.db).select({taskId:reviews.taskId,kind:reviews.kind,reviewer:reviews.reviewer}).from(reviews).innerJoin(tasks,eq(tasks.id,reviews.taskId))
      .where(and(eq(reviews.id,id(reviewId)),eq(tasks.projectId,id(projectId))));
    if(!review)throw new NotFoundException('Revue introuvable.');
    if(req.actor.kind==='assistant'?!ownAiReview(review,req.actor.name):review.kind!=='human')
      throw new ForbiddenException(req.actor.kind==='assistant'?'Une IA ne peut joindre des images qu’à sa propre revue IA.':'Les images d’une revue IA sont jointes par l’IA qui l’a consignée.');
    return this.upload(id(projectId),review.taskId,id(reviewId),body,name,req);
  }
  private async find(projectId:string,attachmentId:string,withData:boolean){
    const fields=withData?{...metadata,data:attachments.data}:metadata;
    const [row]=await (await this.storage.db).select(fields).from(attachments).innerJoin(tasks,eq(tasks.id,attachments.taskId))
      .where(and(eq(attachments.id,id(attachmentId)),eq(tasks.projectId,id(projectId))));
    if(!row)throw new NotFoundException('Image introuvable.');
    return row as typeof row&{data?:Buffer};
  }
  @Get(':projectId/attachments/:attachmentId') async readImage(@Param('projectId') projectId:string,@Param('attachmentId') attachmentId:string,
    @Res({passthrough:true}) reply:Reply){
    const row=await this.find(projectId,attachmentId,true);
    reply.setHeader('X-Content-Type-Options','nosniff');
    // Cache-Control stays no-store (AccessGuard): a locked session must not leave readable images behind.
    const encoded=encodeURIComponent(row.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
    return new StreamableFile(row.data!,{type:row.contentType,length:row.size,disposition:"inline; filename*=UTF-8''"+encoded});
  }
  @HumanEdit()
  @Delete(':projectId/attachments/:attachmentId') async removeImage(@Param('projectId') projectId:string,@Param('attachmentId') attachmentId:string,@Req() req:Request){
    const row=await this.find(projectId,attachmentId,false);
    const db=await this.storage.db;
    // An assistant may manage ticket images and those of its own AI review, never the images of a human review.
    if(row.reviewId&&req.actor.kind==='assistant'){
      const [review]=await db.select({kind:reviews.kind,reviewer:reviews.reviewer}).from(reviews).where(eq(reviews.id,row.reviewId));
      if(!review||!ownAiReview(review,req.actor.name))
        throw new ForbiddenException(review?.kind==='ai'?'Une IA ne peut retirer que les images de sa propre revue IA.':'Une IA ne peut pas modifier les images d’une revue humaine.');
    }
    await db.transaction(async tx=>{
      const [removed]=await tx.delete(attachments).where(eq(attachments.id,row.id)).returning({id:attachments.id});
      if(!removed)throw new NotFoundException('Image introuvable.');
      await tx.insert(taskAudit).values({taskId:row.taskId,kind:'updated',...auditFields(req.actor),changes:{[row.reviewId?'reviewImage':'image']:{before:row.name,after:null}}});
    });
    return {deleted:true};
  }
}
