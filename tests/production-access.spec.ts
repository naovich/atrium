import { test,expect } from '@playwright/test';
import { execFileSync,spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { createServer as httpsServer } from 'node:https';
import { request,createServer as httpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const project='7bdf375d-58c5-476b-ae95-7c4c117cd4bb', other='8bd9b69e-af11-4667-90b6-7042e67ceaae';
test('HTTPS owner session and live scoped assistant key lifecycle',async({browser})=>{
  test.setTimeout(60_000);
  const dir=mkdtempSync(join(tmpdir(),'atrium-prod-test-'));
  const bootstrap='ab'.repeat(32);
  const digest=join(dir,'owner'),keys=join(dir,'keys');
  writeFileSync(digest,createHash('sha256').update(bootstrap).digest('hex'));
  writeFileSync(keys,'[]');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=localhost','-keyout',join(dir,'key'),'-out',join(dir,'cert')],{stdio:'ignore'});
  const spare=httpServer();
  await new Promise<void>(resolve=>spare.listen(0,'127.0.0.1',resolve));
  const port=(spare.address() as AddressInfo).port;
  await new Promise<void>(resolve=>spare.close(()=>resolve()));
  const tls=httpsServer({key:readFileSync(join(dir,'key')),cert:readFileSync(join(dir,'cert'))},(req,res)=>{
    const dst=request({host:'127.0.0.1',port,path:req.url,method:req.method,headers:req.headers},up=>{
      res.writeHead(up.statusCode??502,up.headers);up.pipe(res);
    });
    dst.on('error',()=>{res.writeHead(502);res.end();});
    req.pipe(dst);
  });
  await new Promise<void>(resolve=>tls.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+(tls.address() as AddressInfo).port;
  const child=spawn(process.execPath,['dist/api/api/main.js'],{env:{...process.env,PORT:String(port),
    NODE_ENV:'test',ATRIUM_TEST_DB:'memory',ATRIUM_ACCESS_KEY:'',ATRIUM_LOCAL_ORIGIN:'',ATRIUM_PUBLIC_ORIGIN:origin,
    ATRIUM_SERVE_WEB:'true',ATRIUM_OWNER_SHA256_FILE:digest,ATRIUM_MANAGED_AGENT_KEYS_FILE:keys,
    ATRIUM_HUMAN_CREDENTIALS:'[]',ATRIUM_AGENT_CREDENTIALS:'[]',ATRIUM_OWNER_NAME:'Nadhoir (test)'},stdio:'ignore'});
  const exited=new Promise(resolve=>child.once('exit',resolve));
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,baseURL:origin});
  const stranger=await browser.newContext({ignoreHTTPSErrors:true,baseURL:origin});
  try{
    await expect.poll(async()=>{try{return (await stranger.request.get('/api/health')).status();}catch{return 0;}},{timeout:22000}).toBe(200);
    expect((await stranger.request.get('/api/projects')).status()).toBe(401);
    expect((await stranger.request.get('/api/projects',{headers:{authorization:'Bearer '+bootstrap}})).status()).toBe(401);
    expect((await stranger.request.get('/api/agent-keys')).status()).toBe(401);
    const page=await ctx.newPage();await page.goto(origin);
    await page.getByLabel('Clé d’accès',{exact:true}).fill(bootstrap);
    await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
    await expect(page.getByRole('heading',{name:'Portefeuille de projets'})).toBeVisible();
    const cookie=(await ctx.cookies()).find(c=>c.name==='__Host-atrium-session');
    expect(cookie).toMatchObject({httpOnly:true,secure:true,sameSite:'Strict'});
    await page.reload();
    await expect(page.getByRole('heading',{name:'Portefeuille de projets'})).toBeVisible();
    await page.getByRole('button',{name:'Gérer les clés'}).click();
    await page.getByLabel('Nom de l’assistant').fill('Alix test production');
    await page.getByLabel('Droits').selectOption('editor');
    await page.getByLabel('Projet de test pour assistants',{exact:true}).check();
    await page.getByRole('button',{name:'Créer une clé IA'}).click();
    const keyField=page.getByRole('textbox',{name:'Nouvelle clé IA'});
    await expect(keyField).toHaveValue(/^atrium_ia_[a-f0-9]{64}$/);
    const secret=await keyField.inputValue();
    const headers={authorization:'Bearer '+secret};
    expect(readFileSync(keys,'utf8')).not.toContain(secret);
    const list=await ctx.request.get('/api/agent-keys',{headers:{'X-Atrium-Local':'1'}});
    expect(await list.text()).not.toContain(secret);
    expect((await stranger.request.get('/api/projects/'+other,{headers})).status()).toBe(404);
    expect((await stranger.request.get('/api/agent-keys',{headers})).status()).toBe(403);
    expect((await stranger.request.get('/api/drafts',{headers})).status()).toBe(403);
    const task=await stranger.request.post('/api/projects/'+project+'/tasks',{headers,data:{name:'Ticket de test clé IA'}});
    expect(task.status()).toBe(201);
    const taskId=(await task.json()).id;
    const workspace=await stranger.request.get('/api/projects/'+project,{headers});
    const saved=(await workspace.json()).tasks.find((value:{id:string})=>value.id===taskId);
    expect(saved).toMatchObject({name:'Ticket de test clé IA'});
    const visible=await stranger.request.get('/api/projects',{headers});
    expect((await visible.json()).map((p:{id:string})=>p.id)).toEqual([project]);
    expect((await ctx.request.post('/api/agent-keys',{headers:{'X-Atrium-Local':'1',Origin:'https://unrelated.invalid'},data:{}})).status()).toBe(401);
    const sessionHeaders={'X-Atrium-Local':'1',Origin:origin};
    const createReader=()=>ctx.request.post('/api/agent-keys',{headers:sessionHeaders,data:{name:'Lecteur de test',role:'reader',projectIds:[project]}});
    const [readerA,readerB]=await Promise.all([createReader(),createReader()]);
    expect(readerA.status()).toBe(201);expect(readerB.status()).toBe(201);
    const [a,b]=await Promise.all([readerA.json(),readerB.json()]);
    const readerHeaders={authorization:'Bearer '+a.secret};
    expect((await stranger.request.get('/api/projects/'+project,{headers:readerHeaders})).status()).toBe(200);
    expect((await stranger.request.post('/api/projects/'+project+'/tasks',{headers:readerHeaders,data:{name:'Ne doit pas passer'}})).status()).toBe(403);
    const [removed,readerC]=await Promise.all([ctx.request.delete('/api/agent-keys/'+a.id,{headers:sessionHeaders}),createReader()]);
    expect(removed.status()).toBe(200);expect(readerC.status()).toBe(201);
    expect((await stranger.request.get('/api/projects',{headers:readerHeaders})).status()).toBe(401);
    await ctx.request.delete('/api/agent-keys/'+b.id,{headers:sessionHeaders});
    await ctx.request.delete('/api/agent-keys/'+(await readerC.json()).id,{headers:sessionHeaders});
    page.once('dialog',dialog=>void dialog.accept());
    await page.getByRole('button',{name:'Révoquer'}).click();
    await expect(page.getByText('Aucune clé créée.')).toBeVisible();
    expect((await stranger.request.get('/api/projects',{headers})).status()).toBe(401);
    await page.getByRole('button',{name:'Verrouiller'}).click();
    await expect(page.getByRole('button',{name:'Ouvrir Atrium'})).toBeVisible();
    expect((await ctx.request.get('/api/projects',{headers:{'X-Atrium-Local':'1',Cookie:cookie!.name+'='+cookie!.value}})).status()).toBe(401);
  }finally{
    await ctx.close();await stranger.close();
    tls.closeAllConnections();tls.close();child.kill();await exited;
    rmSync(dir,{recursive:true,force:true});
  }
});
