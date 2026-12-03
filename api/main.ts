import 'reflect-metadata';
import 'dotenv/config';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { AtriumController, AccessGuard } from './projects';
import { Storage } from './storage';
import { GitHub, GitHubController, WebhookController } from './github';
import { Alerts } from './alerts';
import { AlertsController } from './alerts.controller';

@Controller('health')
class HealthController { @Get() ready(){return {status:'ok'};} }

@Module({ controllers:[HealthController,AtriumController,GitHubController,WebhookController,AlertsController], providers:[Storage,AccessGuard,GitHub,Alerts] })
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

