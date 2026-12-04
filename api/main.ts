import 'reflect-metadata';
import 'dotenv/config';
import { Controller, Get, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { projectRoute } from '../shared/navigation';
import { AtriumController, AccessGuard } from './projects';
import { Storage } from './storage';
import { GitHub, GitHubController, WebhookController } from './github';
import { Alerts } from './alerts';
import { GitHubApp, GitHubAppController } from './github-app';
import { localBrowser, type LocalHeaders } from './local';
import { ReportScheduleController, TargetedWatchController } from './targeted-watch.controller';
import { TargetedWatch } from './targeted-watch';
import { AlertsController } from './alerts.controller';

@Controller('health')
class HealthController { @Get() ready(){return {status:'ok'};} }

@Controller('session')
class SessionController {
  @Get() mode(@Req() req:{headers:LocalHeaders}){return {local:localBrowser(req.headers)};}
}
@Module({ controllers:[HealthController,SessionController,AtriumController,GitHubController,GitHubAppController,WebhookController,AlertsController,TargetedWatchController,ReportScheduleController], providers:[Storage,AccessGuard,GitHub,GitHubApp,Alerts,TargetedWatch] })
class AtriumModule {}

async function start() {
  const app = await NestFactory.create<NestExpressApplication>(AtriumModule, { rawBody:true });
  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  const db=await app.get(Storage).db;
  await db.execute(sql`select 1`);
  if(process.env.ATRIUM_SERVE_WEB==='true'){
    const webRoot=resolve('./dist/web');
    app.useStaticAssets(webRoot);
    // Serve the SPA for known project screens without swallowing unknown API/assets URLs.
    app.use((req:{method:string;path:string},res:{sendFile:(file:string)=>void},next:()=>void)=>{
      if(req.method==='GET'&&projectRoute.test(req.path))res.sendFile(resolve(webRoot,'index.html'));
      else next();
    });
  }
  await app.listen(Number(process.env.PORT ?? 3000), process.env.ATRIUM_BIND_HOST??'127.0.0.1');
}
void start().catch((e:unknown)=>{ console.error(e); process.exitCode=1; });

