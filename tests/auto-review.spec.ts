import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';

// AT-265 : un ticket passe tout seul En revue IA quand sa PR est ouverte.
const projectId='8bd9b69e-af11-4667-90b6-7042e67ceaae';
const path='/api/projects/'+projectId;
const owner={Authorization:'Bearer atrium-pilot-test-key-not-production'};
const agent={Authorization:'Bearer atrium-test-human-project-agent-123'};
const signingKey='atrium-test-webhook-secret-123456789';
const repo='demo/at265-auto-review';
const repoUrl='https://github.com/'+repo;
type Request=import('@playwright/test').APIRequestContext;

test.describe.configure({mode:'serial'});
let repoId='';
test.beforeAll(async ({request})=>{
  const linked=await request.post(path+'/github',{headers:owner,data:{name:repo,branch:'main'}});
  expect(linked.ok()).toBeTruthy();
  repoId=(await linked.json()).id;
});
test.afterAll(async ({request})=>{await request.delete(path+'/github/'+repoId,{headers:owner});});

async function create(request:Request,name:string,extra:Record<string,unknown>={}){
  const res=await request.post(path+'/tasks',{headers:owner,data:{name,criteria:'1. Ça marche.',version:'v1',...extra}});
  expect(res.status()).toBe(201);
  return res.json();
}
async function read(request:Request,taskId:string){
  return (await (await request.get(path+'/tasks/'+taskId,{headers:owner})).json()).task;
}
async function patch(request:Request,headers:Record<string,string>,taskId:string,changes:Record<string,unknown>){
  const task=await read(request,taskId);
  return request.patch(path+'/tasks/'+taskId,{headers,data:{...changes,expectedRevision:task.revision}});
}
async function history(request:Request,taskId:string){
  return (await (await request.get(path+'/tasks/'+taskId+'/history',{headers:owner})).json()).entries as {actorName:string;source:string;changes:Record<string,{before:unknown;after:unknown}>}[];
}
let delivery=0;
async function pullRequest(request:Request,pr:Record<string,unknown>,action='opened'){
  const body=JSON.stringify({action,repository:{full_name:repo},pull_request:{base:{ref:'main'},updated_at:new Date(Date.UTC(2026,11,12,2,0,delivery++)).toISOString(),...pr}});
  const sent=await request.post('/api/webhooks/github',{data:body,headers:{'content-type':'application/json','x-github-event':'pull_request',
    'x-hub-signature-256':'sha256='+createHmac('sha256',signingKey).update(body).digest('hex')}});
  expect(sent.ok()).toBeTruthy();
}

test('déclencheur IA : le lien de la PR dans la preuve passe le ticket En revue IA',async ({request})=>{
  const task=await create(request,'Lien de PR dans la preuve');
  expect((await patch(request,agent,task.id,{status:'doing'})).status()).toBe(200);

  // Un lien vers un dépôt non lié ne déclenche rien.
  const foreign=await (await patch(request,agent,task.id,{evidence:'https://github.com/demo/autre-depot/pull/3'})).json();
  expect(foreign.status).toBe('doing');
  expect(foreign.autoStatus).toBeUndefined();

  const res=await patch(request,agent,task.id,{evidence:'Tests verts.\n'+repoUrl+'/pull/7'});
  expect(res.status()).toBe(200);
  const moved=await res.json();
  expect(moved).toMatchObject({status:'ai_review',autoStatus:{from:'doing',to:'ai_review',reason:'PR liée',link:repoUrl+'/pull/7'},guidance:{stage:'ai_review'}});
  const [auto,byAgent]=await history(request,task.id);
  expect(auto).toMatchObject({actorName:'Atrium (automatique)',source:'automation',changes:{status:{before:'doing',after:'ai_review'},autoReason:{after:expect.stringContaining('/pull/7')}}});
  expect(byAgent).toMatchObject({actorName:'IA (test nominatif)',changes:{evidence:expect.anything()}});

  // Le statut envoyé par l'IA l'emporte.
  const kept=await create(request,'Statut choisi par l’IA');
  await patch(request,agent,kept.id,{status:'doing'});
  expect((await (await patch(request,agent,kept.id,{status:'doing',evidence:repoUrl+'/pull/8'})).json()).status).toBe('doing');
  expect((await (await patch(request,agent,kept.id,{status:'todo',evidence:repoUrl+'/pull/9'})).json()).status).toBe('todo');

  // Bloqué ou À faire : pas de déplacement. Une personne qui met le lien ne déclenche rien non plus.
  const blocked=await create(request,'Ticket bloqué');
  await patch(request,agent,blocked.id,{status:'doing',blocked:true});
  expect((await (await patch(request,agent,blocked.id,{evidence:repoUrl+'/pull/10'})).json()).status).toBe('doing');
  const todo=await create(request,'Ticket à faire');
  expect((await (await patch(request,agent,todo.id,{evidence:repoUrl+'/pull/11'})).json()).status).toBe('todo');
  const byOwner=await create(request,'Lien mis par une personne');
  await patch(request,owner,byOwner.id,{status:'doing'});
  expect((await (await patch(request,owner,byOwner.id,{evidence:repoUrl+'/pull/12'})).json()).status).toBe('doing');
});

test('déclencheur GitHub : PR ouverte, brouillon, prête, fusionnée et fermée',async ({request})=>{
  const opened=await create(request,'Ticket de la PR ouverte');
  await patch(request,agent,opened.id,{status:'doing'});
  await pullRequest(request,{number:21,title:'feat('+opened.code+'): menu',state:'open',draft:false});
  const after=await read(request,opened.id);
  expect(after.status).toBe('ai_review');
  expect(after.evidence).toContain(repoUrl+'/pull/21');
  expect((await history(request,opened.id))[0]).toMatchObject({actorName:'Atrium (automatique)',source:'automation',changes:{autoReason:{after:expect.stringContaining('PR ouverte')}}});

  // Brouillon : rien ; « prête pour revue » : En revue IA.
  const draft=await create(request,'Ticket de la PR brouillon');
  await patch(request,agent,draft.id,{status:'doing'});
  await pullRequest(request,{number:22,title:draft.code+' brouillon',state:'open',draft:true});
  expect((await read(request,draft.id)).status).toBe('doing');
  await pullRequest(request,{number:22,title:draft.code+' brouillon',state:'open',draft:false},'ready_for_review');
  expect((await read(request,draft.id)).status).toBe('ai_review');

  // Fusionnée alors que le ticket est encore En cours : En revue IA aussi.
  const merged=await create(request,'Ticket de la PR fusionnée');
  await patch(request,agent,merged.id,{status:'doing'});
  await pullRequest(request,{number:23,title:merged.code+' fusion',state:'closed',merged:true},'closed');
  expect((await read(request,merged.id)).status).toBe('ai_review');

  // Fermée sans fusion : le ticket ne bouge pas, une alerte est créée.
  const closed=await create(request,'Ticket de la PR fermée');
  await patch(request,agent,closed.id,{status:'doing'});
  await pullRequest(request,{number:24,title:closed.code+' abandon',state:'closed',merged:false},'closed');
  expect((await read(request,closed.id)).status).toBe('doing');
  const feed=await (await request.get(path+'/alerts',{headers:owner})).json();
  expect(JSON.stringify(feed)).toContain(closed.code+' · PR fermée sans fusion');

  // Un ticket À faire ou déjà En revue IA n'est pas déplacé ; une même PR redélivrée ne rejoue rien.
  const todo=await create(request,'Ticket pas commencé');
  await pullRequest(request,{number:25,title:todo.code+' trop tôt',state:'open',draft:false});
  expect((await read(request,todo.id)).status).toBe('todo');
  await patch(request,owner,opened.id,{status:'doing'});
  await pullRequest(request,{number:21,title:'feat('+opened.code+'): menu',state:'open',draft:false},'synchronize');
  expect((await read(request,opened.id)).status).toBe('doing');
});

test('cycle complet : une IA ne saute jamais la revue IA, une personne déplace librement',async ({request})=>{
  const task=await create(request,'Cycle complet');
  await patch(request,agent,task.id,{status:'doing'});
  // Revue approuvée pendant En cours : Terminé reste refusé, il faut passer par En revue IA.
  await request.post(path+'/tasks/'+task.id+'/reviews',{headers:agent,data:{verdict:'approved',version:'v1'}});
  const skipped=await patch(request,agent,task.id,{status:'done',evidence:'Tests verts.'});
  expect(skipped.status()).toBe(400);
  expect((await skipped.json()).message).toContain('depuis En revue IA');

  expect((await (await patch(request,agent,task.id,{evidence:'Tests verts.\n'+repoUrl+'/pull/31'})).json()).status).toBe('ai_review');
  const changes=await (await request.post(path+'/tasks/'+task.id+'/reviews',{headers:agent,data:{verdict:'changes',version:'v1',notes:'Bouton coupé.'}})).json();
  expect(changes.taskStatus).toBe('doing');
  // Correction : nouvelle version, la preuve mise à jour repasse le ticket En revue IA.
  expect((await (await patch(request,agent,task.id,{version:'v2',evidence:'Corrigé.\n'+repoUrl+'/pull/31'})).json()).status).toBe('ai_review');
  await request.post(path+'/tasks/'+task.id+'/reviews',{headers:agent,data:{verdict:'approved',version:'v2'}});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(200);

  // La consigne En cours annonce le passage automatique.
  const fresh=await create(request,'Consigne En cours');
  const doing=await (await patch(request,agent,fresh.id,{status:'doing'})).json();
  expect(doing.guidance.text).toContain('passe alors En revue IA automatiquement');
  // Une personne termine depuis En cours sans revue.
  expect((await patch(request,owner,fresh.id,{status:'done',evidence:'Vu.'})).status()).toBe(200);
});
