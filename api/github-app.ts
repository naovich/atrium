import { BadGatewayException, BadRequestException, ConflictException, Controller, ForbiddenException, Get, Injectable, Post, Query, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { createPrivateKey, randomBytes, randomUUID, sign, timingSafeEqual } from 'node:crypto';
import { link, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { localBrowser, localHost, localOrigin, type LocalHeaders } from './local';
import { AccessGuard } from './projects';

const credentials=z.object({id:z.number().int().positive(),slug:z.string().regex(/^[a-z0-9][a-z0-9-]*$/),pem:z.string().min(1)});
const installation=z.object({id:z.number().int().positive(),repository_selection:z.enum(['all','selected']),suspended_at:z.string().nullable().optional(),account:z.object({login:z.string()}),permissions:z.object({contents:z.literal('read'),pull_requests:z.literal('read'),actions:z.literal('read'),issues:z.enum(['read','write']).optional()})});
const perms={contents:'read',pull_requests:'read',actions:'read'} as const;
const newAppPerms={...perms,issues:'read'} as const;
type Credentials=z.infer<typeof credentials>;
type ResponseHandle={setHeader:(key:string,value:string)=>void;redirect:(status:number,path:string)=>void};
const cookie='atrium_gh_registration';
const timeout=600;
const path='/api/github-app/registered';
const owner=(req:{headers:LocalHeaders;actor?:{kind:string}})=>{
  if(req.actor?.kind!=='owner'||!localBrowser(req.headers))throw new ForbiddenException('Cette opération est réservée au pilote local.');
};
class GitHubResponseError extends Error{constructor(readonly status:number){super('GitHub HTTP '+status);}}
async function gh(path:string,token?:string,body?:object):Promise<unknown>{
  const response=await fetch('https://api.github.com'+path,{
    method:body===undefined?'GET':'POST',
    headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'Atrium',
      ...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8000)
  });
  if(!response.ok)throw new GitHubResponseError(response.status);
  return response.json();
}
function jwt(app:Credentials){
  const now=Math.floor(Date.now()/1000);
  const enc=(x:object)=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const data=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iat:now-30,exp:now+540,iss:String(app.id)});
  return data+'.'+sign('RSA-SHA256',Buffer.from(data),app.pem).toString('base64url');
}
export const githubManifest=(origin:string)=>({
  name:'Atrium Pilot '+randomBytes(3).toString('hex'),url:origin,redirect_url:origin+path,setup_url:origin+'/?github=installed',
  // GitHub validates reachability even for a disabled webhook. Use GitHub's own public URL
  // as a placeholder, never open a tunnel or enable webhook delivery for this local pilot.
  public:false,hook_attributes:{url:'https://github.com/',active:false},default_permissions:newAppPerms,default_events:[],request_oauth_on_install:false,
  description:'Synchronisation en lecture seule des commits, pull requests, issues et vérifications CI.'
});
@Injectable()
export class GitHubApp{
  private readonly dir=process.env.ATRIUM_GITHUB_APP_DIR;
  private async read():Promise<Credentials|null>{
    if(!this.dir)return null;
    try{return credentials.parse(JSON.parse(await readFile(join(this.dir,'github-app.json'),'utf8')));}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw new ServiceUnavailableException('Configuration GitHub App locale illisible.');}
  }
  async status(){
    if(!this.dir||!localOrigin())return {state:'unavailable'};
    const app=await this.read();
    if(!app)return {state:'unregistered'};
    const installUrl='https://github.com/apps/'+app.slug+'/installations/new';
    try{
      const data=z.array(z.unknown()).parse(await gh('/app/installations?per_page=100',jwt(app)));
      const active=data.flatMap(x=>{const r=installation.safeParse(x);return r.success&&!r.data.suspended_at?[r.data]:[];});
      return active.length?{state:'connected',accounts:active.map(i=>({login:i.account.login,selection:i.repository_selection})),installUrl}:{state:'uninstalled',installUrl};
    }catch{throw new BadGatewayException('Impossible de vérifier l’installation GitHub App.');}
  }
  async begin(){
    const origin=localOrigin();
    if(!origin||!this.dir)throw new ServiceUnavailableException('La connexion GitHub App n’est pas configurée pour ce pilote.');
    if(await this.read())throw new ConflictException('Une GitHub App est déjà enregistrée.');
    const state=randomBytes(32).toString('hex');
    return {state,action:'https://github.com/settings/apps/new?state='+state,manifest:githubManifest(origin.origin)};
  }
  async register(code:string){
    if(!this.dir)throw new ServiceUnavailableException();
    if(await this.read())throw new ConflictException('Une GitHub App est déjà enregistrée.');
    const file=join(this.dir,'github-app.json'),temp=join(this.dir,'.'+randomUUID());
    try{
      const app=credentials.parse(await gh('/app-manifests/'+encodeURIComponent(code)+'/conversions',undefined,{}));
      if(createPrivateKey(app.pem).asymmetricKeyType!=='rsa')throw new Error('Clé GitHub invalide');
      await writeFile(temp,JSON.stringify(app),{mode:0o600,flag:'wx'});
      await link(temp,file);
    }catch{throw new BadGatewayException('Enregistrement GitHub impossible. Relance la connexion depuis Atrium.');}
    finally{await unlink(temp).catch(()=>undefined);}
  }
  async tokenFor(name:string):Promise<string|undefined>{
    const app=await this.read();
    if(!app)return process.env.GITHUB_READ_TOKEN||undefined;
    const token=jwt(app);
    const repo=name.split('/').map(encodeURIComponent);
    try{
      const inst=installation.parse(await gh('/repos/'+repo.join('/')+'/installation',token));
      if(inst.suspended_at)throw new Error('Installation suspendue');
      return z.object({token:z.string().min(1)}).parse(await gh('/app/installations/'+inst.id+'/access_tokens',token,{
        repositories:[repo[1]],permissions:inst.permissions.issues?newAppPerms:perms
      })).token;
    }catch{throw new BadGatewayException('Ce dépôt n’est pas accessible à Atrium. Vérifie l’installation GitHub et ses droits de lecture.');}
  }
}
@Controller('github-app')
export class GitHubAppController{
  constructor(private readonly app:GitHubApp){}
  @Get() @UseGuards(AccessGuard)
  status(@Req() req:{headers:LocalHeaders;actor?:{kind:string}}){
    owner(req);return this.app.status();
  }
  @Post('register') @UseGuards(AccessGuard)
  async begin(@Req() req:{headers:LocalHeaders;actor?:{kind:string}},@Res({passthrough:true}) res:ResponseHandle){
    owner(req);
    const next=await this.app.begin();
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Set-Cookie',cookie+'='+next.state+'; Path='+path+'; Max-Age='+timeout+'; HttpOnly; SameSite=Lax');
    return {action:next.action,manifest:next.manifest};
  }
  @Get('registered')
  async registered(@Req() req:{headers:LocalHeaders},@Res() res:ResponseHandle,@Query('state') state:unknown,@Query('code') code:unknown){
    if(!localHost(req.headers))throw new ForbiddenException();
    const raw=req.headers.cookie;
    const stored=typeof raw==='string'?raw.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1):undefined;
    if(typeof state!=='string'||!/^[a-f0-9]{64}$/.test(state)||!stored||!/^[a-f0-9]{64}$/.test(stored)
      ||!timingSafeEqual(Buffer.from(state),Buffer.from(stored))||typeof code!=='string'||!/^[A-Za-z0-9_-]{10,256}$/.test(code)){
      throw new BadRequestException('Retour GitHub invalide. Relance la connexion depuis Atrium.');
    }
    res.setHeader('Set-Cookie',cookie+'=; Path='+path+'; Max-Age=0; HttpOnly; SameSite=Lax');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    try{await this.app.register(code);res.redirect(303,'/?github=registered');}
    catch{res.redirect(303,'/?github=error');}
  }
}
