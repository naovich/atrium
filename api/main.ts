import 'reflect-metadata';
import 'dotenv/config';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AtriumController, AccessGuard } from './projects';
import { Storage } from './storage';

@Module({ controllers:[AtriumController], providers:[Storage, AccessGuard] })
class AtriumModule {}

async function start() {
  const app = await NestFactory.create(AtriumModule, { bodyParser:true });
  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  await app.get(Storage).db;
  await app.listen(Number(process.env.PORT ?? 3000), '127.0.0.1');
}
void start().catch((e:unknown)=>{ console.error(e); process.exitCode=1; });

