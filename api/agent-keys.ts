import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { LocalHeaders } from './local';
import { browserOwner } from './production-session';
import { agentKeyUsage, projects } from './schema';
import { Storage } from './storage';

const uuid=z.uuid();
const name=z.string().trim().min(1).max(160);
const scopedFields=z.strictObject({
  name,role:z.enum(['reader','editor']),
  projectIds:z.array(uuid).min(1).max(100).transform(ids=>[...new Set(ids.map(id=>id.toLowerCase()))]),
});
const adminFields=z.strictObject({name,role:z.literal('admin'),projectIds:z.tuple([])});
const fields=z.union([scopedFields,adminFields]);
const metadata={id:uuid,sha256:z.string().regex(/^[a-f0-9]{64}$/),createdAt:z.string()};
const scopedEntries=z.array(scopedFields.extend(metadata)).max(100);
/** AT-271: several named universal keys, each revocable alone. */
export const maxUniversalKeys=20;
const adminEntries=z.array(adminFields.extend(metadata)).max(maxUniversalKeys);
type Entry=z.infer<typeof scopedEntries>[number]|z.infer<typeof adminEntries>[number];
const file=()=>process.env.ATRIUM_MANAGED_AGENT_KEYS_FILE;
const summarize=({id,name,role,projectIds,createdAt}:Entry)=>({id,name,role,projectIds,createdAt});
export function managedAgentKeys():Entry[]{
  const target=file();
  if(!target)return [];
  const scoped=scopedEntries.parse(JSON.parse(readFileSync(target,'utf8')));
  // Separately stored so rollback to a version that only knows scoped keys still starts.
  let global:unknown=[];
  try{global=JSON.parse(readFileSync(target+'.admins','utf8'));}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  return [...scoped,...adminEntries.parse(global)];
}
/** AT-271: key names for history and reviews; a key no longer in the file shows as revoked. */
export function keyNames(){
  let keys:Entry[]=[];
  try{keys=managedAgentKeys();}catch{keys=[];}
  const names=new Map(keys.map(key=>[key.id,key.name]));
  return <T extends {keyId?:string|null}>(row:T)=>({...row,keyName:row.keyId?names.get(row.keyId)??'Clé révoquée':null});
}
const usageWrites=new Map<string,number>();
/** AT-271: remembers when a managed key was last used, writing at most once a minute per key. Never blocks nor fails the request. */
export function recordKeyUse(storage:Storage,keyId:string,assistantName:string,now=Date.now()){
  const last=usageWrites.get(keyId);
  if(last!==undefined&&now-last<60_000)return;
  usageWrites.set(keyId,now);
  void storage.db.then(db=>db.insert(agentKeyUsage).values({keyId,lastUsedAt:new Date(now),lastAssistantName:assistantName})
    .onConflictDoUpdate({target:agentKeyUsage.keyId,set:{lastUsedAt:sql`excluded.last_used_at`,lastAssistantName:sql`excluded.last_assistant_name`}}))
    .catch(error=>{usageWrites.delete(keyId);console.warn('Dernière utilisation de clé non enregistrée',(error as Error).message);});
}
function save(items:Entry[],admin:boolean){
  const base=file();
  if(!base)throw new NotFoundException();
  const target=base+(admin?'.admins':'');
  const selected=items.filter(item=>(item.role==='admin')===admin);
  const temp=target+'.'+randomUUID();
  try{
    writeFileSync(temp,JSON.stringify((admin?adminEntries:scopedEntries).parse(selected))+'\n',{mode:0o600,flag:'wx'});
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
  @Get() async list(@Req() req:{headers:LocalHeaders},@Res({passthrough:true}) res:Headers){
    this.owner(req.headers,res,false);
    const keys=managedAgentKeys();
    const usage=keys.length?await(await this.storage.db).select().from(agentKeyUsage).where(inArray(agentKeyUsage.keyId,keys.map(key=>key.id))):[];
    const byKey=new Map(usage.map(row=>[row.keyId,row]));
    return keys.map(key=>({...summarize(key),lastUsedAt:byKey.get(key.id)?.lastUsedAt??null,lastAssistantName:byKey.get(key.id)?.lastAssistantName||null}));
  }
  @Post() async create(@Req() req:{headers:LocalHeaders},@Body() body:unknown,@Res({passthrough:true}) res:Headers){
    this.owner(req.headers,res,true);
    const parsed=fields.safeParse(body);
    if(!parsed.success)throw new BadRequestException('Nom et rôle valides requis ; sélectionne les projets pour un accès limité.');
    const {projectIds}=parsed.data;
    if(parsed.data.role!=='admin'){
      const rows=await(await this.storage.db).select({id:projects.id}).from(projects).where(inArray(projects.id,projectIds));
      if(rows.length!==projectIds.length)throw new BadRequestException('Un ou plusieurs projets sont introuvables.');
    }
    this.owner(req.headers,res,true);
    // One instance, one Node event loop: no awaits between read and atomic replace.
    const keys=managedAgentKeys();
    if(parsed.data.role==='admin'){
      const universal=keys.filter(key=>key.role==='admin');
      if(universal.some(key=>key.name.toLocaleLowerCase('fr')===parsed.data.name.toLocaleLowerCase('fr')))throw new ConflictException('Une clé universelle porte déjà ce nom. Choisis-en un autre.');
      if(universal.length>=maxUniversalKeys)throw new BadRequestException(maxUniversalKeys+' clés universelles au maximum.');
    }
    if(keys.length>=100)throw new BadRequestException('100 clés au maximum.');
    const secret='atrium_ia_'+randomBytes(32).toString('hex');
    const item={...parsed.data,id:randomUUID(),sha256:createHash('sha256').update(secret).digest('hex'),createdAt:new Date().toISOString()};
    save([...keys,item],item.role==='admin');
    return {...summarize(item),secret};
  }
  @Delete(':id') revoke(@Req() req:{headers:LocalHeaders},@Param('id') id:string,@Res({passthrough:true}) res:Headers){
    this.owner(req.headers,res,true);
    const keys=managedAgentKeys(),key=keys.find(item=>item.id===id);
    if(!key)throw new NotFoundException('Clé inconnue.');
    save(keys.filter(item=>item.id!==id),key.role==='admin');
    return {revoked:true};
  }
}
