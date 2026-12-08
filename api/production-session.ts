import { Body, Controller, ForbiddenException, Get, HttpException, NotFoundException, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { localBrowser, localOrigin, type LocalHeaders } from './local';

const cookie='__Host-atrium-session';
const ttl=8*60*60*1000;
const sessions=new Map<string,number>();
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
let windowStart=0, failed=0;

export function productionOrigin(){
  const raw=process.env.ATRIUM_PUBLIC_ORIGIN;
  if(!raw)return null;
  const url=new URL(raw);
  if(url.origin!==raw||url.protocol!=='https:'||localOrigin()||process.env.ATRIUM_SERVE_WEB!=='true')
    throw new Error('Production requires an HTTPS origin, integrated web and no local owner mode.');
  return url;
}

export function productionOwnerDigest(){
  const file=process.env.ATRIUM_OWNER_SHA256_FILE;
  const digest=file?readFileSync(file,'utf8').trim():'';
  if(!/^[a-f0-9]{64}$/.test(digest)||process.env.ATRIUM_ACCESS_KEY||process.env.ATRIUM_HUMAN_CREDENTIALS&&process.env.ATRIUM_HUMAN_CREDENTIALS!=='[]')
    throw new Error('Production requires an owner digest file and no legacy human keys.');
  return digest;
}

function allowed(h:LocalHeaders,write:boolean){
  const origin=productionOrigin();
  return !!origin&&h.host===origin.host&&h['x-atrium-local']==='1'
    &&(!h['sec-fetch-site']||h['sec-fetch-site']==='same-origin')
    &&(write?h.origin===origin.origin:!h.origin||h.origin===origin.origin);
}

function sessionDigest(h:LocalHeaders){
  if(typeof h.cookie!=='string')return null;
  const values=h.cookie.split(';').map(part=>part.trim()).filter(part=>part.startsWith(cookie+'='));
  if(values.length!==1)return null;
  const value=values[0].slice(cookie.length+1);
  return /^[a-f0-9]{64}$/.test(value)?hash(value):null;
}
export function browserOwner(h:LocalHeaders,write:boolean){
  if(!allowed(h,write))return false;
  const digest=sessionDigest(h);
  return !!digest&&(sessions.get(digest)??0)>Date.now();
}
type Headers={setHeader(name:string,value:string):void};

@Controller('session')
export class SessionController{
  @Get() mode(@Req() req:{headers:LocalHeaders},@Res({passthrough:true}) res:Headers){
    res.setHeader('Cache-Control','no-store');
    return {local:localBrowser(req.headers),production:!!productionOrigin(),authenticated:browserOwner(req.headers,false)};
  }
  @Post('login') login(@Req() req:{headers:LocalHeaders},@Body() body:unknown,@Res({passthrough:true}) res:Headers){
    res.setHeader('Cache-Control','no-store');
    if(!productionOrigin())throw new NotFoundException();
    if(!allowed(req.headers,true))throw new ForbiddenException();
    const now=Date.now();
    if(now-windowStart>=60_000){windowStart=now;failed=0;}
    const secret=body&&typeof body==='object'&&'key' in body?body.key:null;
    if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret)||
      !timingSafeEqual(Buffer.from(hash(secret),'hex'),Buffer.from(productionOwnerDigest(),'hex'))){
      if(failed>=12)throw new HttpException('Trop de tentatives. Réessaie dans une minute.',429);
      failed++;
      throw new UnauthorizedException('Clé d’accès invalide.');
    }
    const previous=sessionDigest(req.headers);
    if(previous)sessions.delete(previous);
    for(const [id,expiry] of sessions)if(expiry<=now)sessions.delete(id);
    if(sessions.size>=64){const oldest=sessions.keys().next().value;if(oldest)sessions.delete(oldest);}
    const token=randomBytes(32).toString('hex');
    sessions.set(hash(token),now+ttl);
    res.setHeader('Set-Cookie',cookie+'='+token+'; Path=/; Max-Age='+ttl/1000+'; Secure; HttpOnly; SameSite=Strict');
    return {authenticated:true};
  }
  @Post('logout') logout(@Req() req:{headers:LocalHeaders},@Res({passthrough:true}) res:Headers){
    res.setHeader('Cache-Control','no-store');
    if(!productionOrigin())throw new NotFoundException();
    if(!allowed(req.headers,true))throw new ForbiddenException();
    const digest=sessionDigest(req.headers);
    if(digest)sessions.delete(digest);
    res.setHeader('Set-Cookie',cookie+'=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict');
    return {authenticated:false};
  }
}
