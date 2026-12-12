import 'reflect-metadata';
import 'dotenv/config';
import { Controller, Get, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { localOrigin } from './local';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { draftRoute, projectRoute } from '../shared/navigation';
import { AtriumController, AccessGuard } from './projects';
import { AttachmentsController, attachmentUpload } from './attachments';
import { Storage } from './storage';
import { GitHub, GitHubController, WebhookController } from './github';
import { Alerts } from './alerts';
import { GitHubApp, GitHubAppController } from './github-app';
import { AgentKeysController } from './agent-keys';
import { SessionController } from './production-session';
import { ReportScheduleController, TargetedWatchController } from './targeted-watch.controller';
import { TargetedWatch } from './targeted-watch';
import { DraftAccessGuard, DraftsController } from './drafts';
import { AlertsController } from './alerts.controller';
import { TicketsController } from './tickets';

@Controller('health')
class HealthController { @Get() ready(){return {status:'ok'};} }

@Module({ controllers:[TicketsController,AttachmentsController,AgentKeysController,DraftsController,HealthController,SessionController,AtriumController,GitHubController,GitHubAppController,WebhookController,AlertsController,TargetedWatchController,ReportScheduleController], providers:[Storage,AccessGuard,DraftAccessGuard,GitHub,GitHubApp,Alerts,TargetedWatch] })
class AtriumModule {}

async function start() {
  const app = await NestFactory.create<NestExpressApplication>(AtriumModule, { rawBody:true });
  app.enableShutdownHooks();
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  const acceptsGitHubForm = localOrigin() !== null;
  const contentSecurityPolicy = [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' blob:",
    "connect-src 'self'", "object-src 'none'", "frame-ancestors 'none'",
    "base-uri 'self'", "form-action 'self'" + (acceptsGitHubForm ? ' https://github.com' : ''),
  ].join('; ');
  app.use((_request:unknown, reply:{setHeader(name:string,value:string):void}, next:()=>void)=>{
    reply.setHeader('Content-Security-Policy',contentSecurityPolicy);
    next();
  });
  app.setGlobalPrefix('api');
  // Allow long Unicode dictation on draft routes without raising the shared request limit.
  const draftRequest=(req:{url?:string})=>/^\/api\/drafts(?:\/|\?|$)/iu.test(req.url??'');
  const jsonRequest=(req:{headers:{'content-type'?:string}})=>/^application\/json(?:\s*;|$)/iu.test(req.headers['content-type']??'');
  app.useBodyParser('json',{limit:'1mb',type:req=>draftRequest(req)&&jsonRequest(req)});
  app.useBodyParser('json',{limit:'100kb',type:req=>!draftRequest(req)&&jsonRequest(req)});
  // Images are sent raw (not JSON); the controller checks their real format and the 5 Mo limit.
  // Only buffer up to 5 Mo for requests that carry credentials; the others are refused by AccessGuard.
  app.useBodyParser('raw',{limit:'5mb',type:req=>attachmentUpload(req.url??'')&&!!(req.headers.authorization||req.headers.cookie)});
  const db=await app.get(Storage).db;
  await db.execute(sql`select 1`);
  if(process.env.ATRIUM_SERVE_WEB==='true'){
    const webRoot=resolve('./dist/web');
    app.useStaticAssets(webRoot);
    // Serve the SPA for known project screens without swallowing unknown API/assets URLs.
    app.use((req:{method:string;path:string},res:{sendFile:(file:string)=>void},next:()=>void)=>{
      if(req.method==='GET'&&(projectRoute.test(req.path)||draftRoute.test(req.path)))res.sendFile(resolve(webRoot,'index.html'));
      else next();
    });
  }
  await app.listen(Number(process.env.PORT ?? 3000), process.env.ATRIUM_BIND_HOST??'127.0.0.1');
}
void start().catch((e:unknown)=>{ console.error(e); process.exitCode=1; });

