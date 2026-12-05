import { createHash } from 'node:crypto';
import { defineConfig } from '@playwright/test';

const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
const projectIds=['7bdf375d-58c5-476b-ae95-7c4c117cd4bb'];
const humanProjectIds=['8bd9b69e-af11-4667-90b6-7042e67ceaae'];
const agents=JSON.stringify([
  {name:'Alix (test)',role:'editor',projectIds,sha256:hash('atrium-test-assistant-editor-token-123')},
  {name:'Observateur (test)',role:'reader',projectIds,sha256:hash('atrium-test-assistant-reader-token-123')},
  {name:'IA (test nominatif)',role:'editor',projectIds:humanProjectIds,sha256:hash('atrium-test-human-project-agent-123')},
]);

const humans=JSON.stringify([
  {name:'Camille Dupont',role:'editor',projectIds:humanProjectIds,sha256:hash('atrium-test-human-editor-token-123')},
  {name:'Éloïse Martin',role:'reader',projectIds:humanProjectIds,sha256:hash('atrium-test-human-reader-token-123')},
]);
const postgresUrl=process.env.ATRIUM_TEST_POSTGRES_URL;
const apiPort=process.env.ATRIUM_TEST_API_PORT??'3000';
const webPort=process.env.ATRIUM_TEST_WEB_PORT??'4173';

export default defineConfig({
  testDir:'tests', fullyParallel:false, workers:1,
  use:{
    baseURL:'http://127.0.0.1:'+webPort, headless:true,
    launchOptions:process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:undefined,
  },
  webServer:[
    { command:'npm run start:api', url:'http://127.0.0.1:'+apiPort+'/api/health', timeout:35000,
      env:{PORT:apiPort,NODE_ENV:'test',ATRIUM_TEST_DB:postgresUrl?'postgres':'memory',
        ...(postgresUrl?{DATABASE_URL:postgresUrl,ATRIUM_MIGRATE_ON_START:'true'}:{}),ATRIUM_ACCESS_KEY:'atrium-pilot-test-key-not-production',ATRIUM_AGENT_CREDENTIALS:agents,ATRIUM_HUMAN_CREDENTIALS:humans,ATRIUM_DRAFT_INTAKE_SHA256:hash('atrium-test-draft-intake-token-distinct-12345'),GITHUB_WEBHOOK_SECRET:'atrium-test-webhook-secret-123456789'} },
    { command:'npm run dev:web -- --port '+webPort+' --strictPort', url:'http://127.0.0.1:'+webPort, timeout:35000,env:{ATRIUM_TEST_API_PORT:apiPort} },
  ],
});

