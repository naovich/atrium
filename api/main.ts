import 'reflect-metadata';
import 'dotenv/config';
import { Controller, Get, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { AtriumController, AccessGuard } from './projects';
import { Storage } from './storage';
import { GitHub, GitHubController, WebhookController } from './github';
import { Alerts } from './alerts';
import { GitHubApp, GitHubAppController } from './github-app';
import { localBrowser, type LocalHeaders } from './local';
import { AlertsController } from './alerts.controller';

@Controller('health')
class HealthController { @Get() ready(){return {status:'ok'};} }

@Controller('session')
class SessionController {
  @Get() mode(@Req() req:{headers:LocalHeaders}){return {local:localBrowser(req.headers)};}
}
@Module({ controllers:[HealthController,SessionController,AtriumController,GitHubController,GitHubAppController,WebhookController,AlertsController], providers:[Storage,AccessGuard,GitHub,GitHubApp,Alerts] })
class AtriumModule {}

async function start() {
  const app = await NestFactory.create<NestExpressApplication>(AtriumModule, { rawBody:true });
  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  const db=await app.get(Storage).db;
  await db.execute(sql`select 1`);
  if(process.env.ATRIUM_SERVE_WEB==='true')app.useStaticAssets(resolve('./dist/web'));
  await app.listen(Number(process.env.PORT ?? 3000), process.env.ATRIUM_BIND_HOST??'127.0.0.1');
}
void start().catch((e:unknown)=>{ console.error(e); process.exitCode=1; });

