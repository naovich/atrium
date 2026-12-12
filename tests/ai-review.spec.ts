import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// AT-232 : une IA consigne sa revue, distincte de la revue humaine.
const projectId='8bd9b69e-af11-4667-90b6-7042e67ceaae';
const path='/api/projects/'+projectId;
const ownerKey='atrium-pilot-test-key-not-production';
const owner={Authorization:'Bearer '+ownerKey};
const human={Authorization:'Bearer atrium-test-human-editor-token-123'};
const reader={Authorization:'Bearer atrium-test-human-reader-token-123'};
const agentToken='atrium-test-human-project-agent-123';
const agent={Authorization:'Bearer '+agentToken};
const agentName='IA (test nominatif)';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
const raw=(headers:Record<string,string>,data:Buffer)=>({headers:{...headers,'Content-Type':'image/png'},data});
type Request=import('@playwright/test').APIRequestContext;

async function create(request:Request,name:string,extra:Record<string,unknown>={}){
  const res=await request.post(path+'/tasks',{headers:owner,data:{name,criteria:'1. Ça marche.',evidence:'Tests verts.',version:'v1',...extra}});
  expect(res.status()).toBe(201);
  return res.json();
}
async function patch(request:Request,headers:Record<string,string>,taskId:string,changes:Record<string,unknown>){
  const {task}=await (await request.get(path+'/tasks/'+taskId,{headers:owner})).json();
  return request.patch(path+'/tasks/'+taskId,{headers,data:{...changes,expectedRevision:task.revision}});
}
const review=(request:Request,headers:Record<string,string>,taskRef:string,data:Record<string,unknown>)=>
  request.post(path+'/tasks/'+encodeURIComponent(taskRef)+'/reviews',{headers,data});
async function patchProject(request:Request,changes:Record<string,unknown>){
  const {project}=await (await request.get(path,{headers:owner})).json();
  return request.patch(path,{headers:owner,data:{...changes,expectedRevision:project.revision}});
}

test('revue IA : type, relecteur imposé, auto-revue, images et historique',async ({request})=>{
  const task=await create(request,'Relire la carte');
  // L'IA mène le ticket : sa revue sera une auto-revue.
  expect((await patch(request,agent,task.id,{status:'doing'})).status()).toBe(200);
  expect((await patch(request,agent,task.id,{status:'ai_review'})).status()).toBe(200);

  expect((await review(request,reader,task.id,{verdict:'approved',version:'v1'})).status()).toBe(403);
  const saved=await review(request,agent,task.code,{reviewer:'Nadhoir',verdict:'approved',version:'v1',notes:'Critère 1 vérifié.'});
  expect(saved.status()).toBe(201);
  const ai=await saved.json();
  expect(ai).toMatchObject({kind:'ai',reviewer:agentName,selfReview:true,verdict:'approved',taskStatus:'ai_review'});

  // Une personne consigne toujours une revue humaine, sous son nom.
  const byHuman=await (await review(request,human,task.id,{reviewer:'Autre nom',verdict:'approved',version:'v1'})).json();
  expect(byHuman).toMatchObject({kind:'human',reviewer:'Camille Dupont',selfReview:false});

  // Images : l'IA sur sa propre revue IA seulement ; jamais sur une revue humaine.
  const image=await request.post(path+'/reviews/'+ai.id+'/attachments?name=carte.png',raw(agent,png));
  expect(image.status()).toBe(201);
  const aiImage=await image.json();
  expect(aiImage).toMatchObject({reviewId:ai.id,author:agentName,source:'assistant'});
  expect((await request.get(path+'/attachments/'+aiImage.id,{headers:agent})).status()).toBe(200);
  expect((await request.post(path+'/reviews/'+byHuman.id+'/attachments',raw(agent,png))).status()).toBe(403);
  expect((await request.post(path+'/reviews/'+ai.id+'/attachments',raw(human,png))).status()).toBe(403);
  const humanImage=await (await request.post(path+'/reviews/'+byHuman.id+'/attachments?name=h.png',raw(human,png))).json();
  expect((await request.delete(path+'/attachments/'+humanImage.id,{headers:agent})).status()).toBe(403);

  // read_task renvoie les deux revues avec leur type.
  const read=await (await request.get(path+'/tasks/'+task.id,{headers:reader})).json();
  expect(read.reviews.map((r:{kind:string})=>r.kind).sort()).toEqual(['ai','human']);

  // Historique : revue IA et revue humaine sont distinctes, avec leur auteur.
  const history=await (await request.get(path+'/tasks/'+task.id+'/history',{headers:owner})).json();
  const reviewed=history.entries.filter((e:{kind:string})=>e.kind==='reviewed');
  expect(reviewed).toContainEqual(expect.objectContaining({actorName:agentName,source:'assistant',changes:expect.objectContaining({reviewKind:{before:null,after:'ai'},selfReview:{before:null,after:true}})}));
  expect(reviewed).toContainEqual(expect.objectContaining({actorName:'Camille Dupont',changes:expect.objectContaining({reviewKind:{before:null,after:'human'}})}));

  // Ticket mené par une personne : la revue de l'IA n'est pas une auto-revue.
  const other=await create(request,'Ticket mené par une personne');
  await patch(request,human,other.id,{status:'doing'});
  await patch(request,human,other.id,{status:'ai_review'});
  expect(await (await review(request,agent,other.id,{verdict:'approved',version:'v1'})).json()).toMatchObject({kind:'ai',selfReview:false});
});

test('revue IA : passage à Terminé, changements demandés et capture exigée',async ({request})=>{
  const task=await create(request,'Terminer après revue');
  await patch(request,agent,task.id,{status:'doing'});
  await patch(request,agent,task.id,{status:'ai_review'});

  // Sans revue IA, l'IA ne termine pas ; le refus dit quoi faire.
  const refused=await patch(request,agent,task.id,{status:'done'});
  expect(refused.status()).toBe(400);
  expect((await refused.json()).message).toContain('record_ai_review');
  const guidance=(await (await request.get(path+'/tasks/'+task.id,{headers:agent})).json()).guidance;
  expect(guidance.text).toContain('record_ai_review');

  // « Changements demandés » renvoie le ticket En cours.
  const changes=await (await review(request,agent,task.id,{verdict:'changes',version:'v1',notes:'Le bouton déborde.'})).json();
  expect(changes.taskStatus).toBe('doing');
  const back=await (await request.get(path+'/tasks/'+task.id,{headers:owner})).json();
  expect(back.task.status).toBe('doing');
  const history=await (await request.get(path+'/tasks/'+task.id+'/history',{headers:owner})).json();
  expect(history.entries[0]).toMatchObject({actorName:agentName,changes:{status:{before:'ai_review',after:'doing'}}});

  // Nouvelle version : une revue approuvée de l'ancienne version ne suffit pas.
  await patch(request,agent,task.id,{status:'ai_review',version:'v2'});
  await review(request,agent,task.id,{verdict:'approved',version:'v1'});
  const stale=await patch(request,agent,task.id,{status:'done'});
  expect(stale.status()).toBe(400);
  expect((await stale.json()).message).toContain('v2');
  await review(request,agent,task.id,{verdict:'approved',version:'v2'});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(200);

  // Une personne termine sans aucune revue.
  const byHand=await create(request,'Terminé à la main');
  await patch(request,human,byHand.id,{status:'ai_review'});
  expect((await patch(request,human,byHand.id,{status:'done'})).status()).toBe(200);

  // Capture exigée : une image jointe à la revue IA compte comme capture.
  expect((await patchProject(request,{requireReviewImage:true})).status()).toBe(200);
  try{
    const captured=await create(request,'Capture dans la revue');
    await patch(request,agent,captured.id,{status:'doing'});
    await patch(request,agent,captured.id,{status:'ai_review'});
    const approved=await (await review(request,agent,captured.id,{verdict:'approved',version:'v1'})).json();
    expect((await patch(request,agent,captured.id,{status:'done'})).status()).toBe(400);
    expect((await request.post(path+'/reviews/'+approved.id+'/attachments',raw(agent,png))).status()).toBe(201);
    expect((await patch(request,agent,captured.id,{status:'done'})).status()).toBe(200);
  }finally{
    await patchProject(request,{requireReviewImage:false});
  }
});

test('pont MCP : record_ai_review avec captures',async ({request})=>{
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client=new Client({name:'atrium-ai-review-test',version:'1.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/api/mcp/main.js'],
    env:{ATRIUM_MCP_TOKEN:agentToken,ATRIUM_API_ORIGIN:'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000')}}));
  const dir=mkdtempSync(join(tmpdir(),'atrium-ai-review-'));
  try{
    const task=await create(request,'Revue par MCP');
    writeFileSync(join(dir,'ecran.png'),png);
    writeFileSync(join(dir,'secret.png'),'not an image');
    const bad=await client.callTool({name:'record_ai_review',arguments:{projectId,taskId:task.code,verdict:'approved',version:'v1',images:[{path:join(dir,'secret.png')}]}});
    expect(bad.isError).toBe(true);
    const recorded=await client.callTool({name:'record_ai_review',arguments:{projectId,taskId:task.code,verdict:'approved',version:'v1',notes:'Vérifié sur mobile.',
      images:[{path:join(dir,'ecran.png')},{dataBase64:png.toString('base64'),name:'detail.png'}]}});
    expect(recorded.isError).toBeFalsy();
    const result=JSON.parse((recorded.content as {text:string}[])[0].text);
    expect(result).toMatchObject({kind:'ai',reviewer:agentName,notes:'Vérifié sur mobile.'});
    expect(result.attachments.map((a:{name:string})=>a.name)).toEqual(['ecran.png','detail.png']);
    const read=JSON.parse(((await client.callTool({name:'read_task',arguments:{projectId,taskId:task.id}})).content as {text:string}[])[0].text);
    expect(read.reviews).toEqual([expect.objectContaining({id:result.id,kind:'ai'})]);
    expect(read.attachments.filter((a:{reviewId:string})=>a.reviewId===result.id)).toHaveLength(2);
  }finally{await client.close();rmSync(dir,{recursive:true,force:true});}
});

test('fiche : la revue IA a son badge et son étiquette, le badge humain reste vide',async ({request,page})=>{
  const task=await create(request,'Revue visible');
  await patch(request,agent,task.id,{status:'doing'});
  await patch(request,agent,task.id,{status:'ai_review'});
  await review(request,agent,task.id,{verdict:'approved',version:'v1',notes:'RAS.'});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(200);

  await page.goto('/projets/'+projectId+'/taches');
  await page.getByLabel('Clé d’accès').fill(ownerKey);
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const card=page.getByRole('region',{name:'Terminé'}).getByRole('article',{name:'Revue visible'});
  await expect(card).toContainText('Revue IA approuvée (auto-revue)');
  await expect(card).toContainText('Non relu par un humain');
  await card.getByText('Historique des revues').click();
  await expect(card.locator('details.review-log:not(.task-audit)')).toContainText('Revue IA');
  await expect(card.locator('details.review-log:not(.task-audit)')).toContainText('Auto-revue');
  await card.getByText('Historique des actions').click();
  await expect(card.getByText('Revue IA consignée')).toBeVisible();
});

test('AT-233 : une IA ne termine jamais un ticket sans revue IA approuvée, quelle que soit la phase',async ({request})=>{
  // Création directement terminée : refusée pour une IA, acceptée pour une personne.
  const direct=await request.post(path+'/tasks',{headers:agent,data:{name:'Raccourci IA',criteria:'c',evidence:'e',status:'done'}});
  expect(direct.status()).toBe(400);
  expect((await direct.json()).message).toContain('record_ai_review');
  expect((await request.post(path+'/tasks',{headers:human,data:{name:'Raccourci humain',criteria:'c',evidence:'e',status:'done'}})).status()).toBe(201);

  // Depuis À faire et depuis En cours, sans revue : refusé.
  const task=await create(request,'Terminer depuis En cours');
  const fromTodo=await patch(request,agent,task.id,{status:'done'});
  expect(fromTodo.status()).toBe(400);
  expect((await fromTodo.json()).message).toContain('record_ai_review');
  await patch(request,agent,task.id,{status:'doing'});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(400);

  // AT-265 : même avec une revue approuvée de la version actuelle, une IA ne termine pas depuis En cours.
  await review(request,agent,task.id,{verdict:'approved',version:'v1'});
  const skipped=await patch(request,agent,task.id,{status:'done'});
  expect(skipped.status()).toBe(400);
  expect((await skipped.json()).message).toContain('depuis En revue IA');

  // En revue IA : revue d'une autre version refusée ; de la version actuelle acceptée.
  await patch(request,agent,task.id,{status:'ai_review'});
  await review(request,agent,task.id,{verdict:'approved',version:'v0'});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(400);
  await review(request,agent,task.id,{verdict:'approved',version:'v1'});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(200);

  // Une revue d'un cycle précédent ne compte plus après un retour En cours puis En revue IA.
  await patch(request,human,task.id,{status:'doing'});
  await patch(request,agent,task.id,{status:'ai_review'});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(400);
  await review(request,agent,task.id,{verdict:'approved',version:'v1'});
  expect((await patch(request,agent,task.id,{status:'done'})).status()).toBe(200);

  // Une personne termine toujours sans revue, depuis En cours.
  const byHand=await create(request,'Terminé à la main depuis En cours');
  await patch(request,human,byHand.id,{status:'doing'});
  expect((await patch(request,human,byHand.id,{status:'done'})).status()).toBe(200);
});
