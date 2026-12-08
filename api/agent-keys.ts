import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { LocalHeaders } from './local';
import { browserOwner } from './production-session';
import { projects } from './schema';
import { Storage } from './storage';

const uuid=z.uuid();
const fields=z.strictObject({
  name:z.string().trim().min(1).max(160),role:z.enum(['reader','editor']),
  projectIds:z.array(uuid).min(1).max(100).transform(ids=>[...new Set(ids.map(id=>id.toLowerCase()))]),
});
const entry=fields.extend({id:uuid,sha256:z.string().regex(/^[a-f0-9]{64}$/),createdAt:z.string()});
const entries=z.array(entry).max(100);
type Entry=z.infer<typeof entry>;
const file=()=>process.env.ATRIUM_MANAGED_AGENT_KEYS_FILE;
const summarize=({id,name,role,projectIds,createdAt}:Entry)=>({id,name,role,projectIds,createdAt});
export function managedAgentKeys(){
  const target=file();
  return target?entries.parse(JSON.parse(readFileSync(target,'utf8'))):[];
}
function save(items:Entry[]){
  const target=file();
  if(!target)throw new NotFoundException();
  const temp=target+'.'+randomUUID();
  try{
    writeFileSync(temp,JSON.stringify(entries.parse(items))+'\n',{mode:0o600,flag:'wx'});
    renameSync(temp,target);
  }finally{rmSync(temp,{force:true});}
}

type Headers={setHeader(name:string,value:string):void};
@Controller('agent-keys')
export class AgentKeysController{
  constructor(private readonly storage:Storage){}
  private owner(headers:LocalHeaders,res:Headers,write:boolean){
    res.setHeader('Cache-Control','no-store');
    if(!file())throw new NotFoundException();
    if(headers.authorization)throw new ForbiddenException('Session propriétaire requise.');
    if(!browserOwner(headers,write))throw new UnauthorizedException('Session propriétaire requise.');
  }
  @Get() list(@Req() req:{headers:LocalHeaders},@Res({passthrough:true}) res:Headers){
    this.owner(req.headers,res,false);
    return managedAgentKeys().map(summarize);
  }
  @Post() async create(@Req() req:{headers:LocalHeaders},@Body() body:unknown,@Res({passthrough:true}) res:Headers){
    this.owner(req.headers,res,true);
    const parsed=fields.safeParse(body);
    if(!parsed.success)throw new BadRequestException('Nom, rôle et projets autorisés requis.');
    const {projectIds}=parsed.data;
    const rows=await(await this.storage.db).select({id:projects.id}).from(projects).where(inArray(projects.id,projectIds));
    if(rows.length!==projectIds.length)throw new BadRequestException('Un ou plusieurs projets sont introuvables.');
    this.owner(req.headers,res,true);
    // One instance, one Node event loop: no awaits between read and atomic replace.
    const keys=managedAgentKeys();
    if(keys.length>=100)throw new BadRequestException('100 clés au maximum.');
    const secret='atrium_ia_'+randomBytes(32).toString('hex');
    const item={...parsed.data,id:randomUUID(),sha256:createHash('sha256').update(secret).digest('hex'),createdAt:new Date().toISOString()};
    save([...keys,item]);
    return {...summarize(item),secret};
  }
  @Delete(':id') revoke(@Req() req:{headers:LocalHeaders},@Param('id') id:string,@Res({passthrough:true}) res:Headers){
    this.owner(req.headers,res,true);
    const keys=managedAgentKeys(),remaining=keys.filter(key=>key.id!==id);
    if(remaining.length===keys.length)throw new NotFoundException('Clé inconnue.');
    save(remaining);
    return {revoked:true};
  }
}
