import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir:'tests', fullyParallel:false, workers:1,
  use:{
    baseURL:'http://127.0.0.1:4173', headless:true,
    launchOptions:process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:undefined,
  },
  webServer:[
    { command:'npm run start:api', url:'http://127.0.0.1:3000/api/projects', timeout:35000,
      env:{NODE_ENV:'test',ATRIUM_TEST_DB:'memory',ATRIUM_ACCESS_KEY:'atrium-pilot-test-key-not-production'} },
    { command:'npm run dev:web -- --port 4173 --strictPort', url:'http://127.0.0.1:4173', timeout:35000 },
  ],
});

