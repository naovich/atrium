import { expect, test } from '@playwright/test';

// AT-213: a ticket can depend on other tickets of the same project.
const ownerKey='atrium-pilot-test-key-not-production';
const owner={Authorization:'Bearer '+ownerKey};
const agentProject='8bd9b69e-af11-4667-90b6-7042e67ceaae';
type Request=import('@playwright/test').APIRequestContext;
type Made={id:string;code:string;revision:string;status:string};

async function post(request:Request,path:string,data:object){
  const r=await request.post('/api/projects'+path,{headers:owner,data});
  expect(r.status(),await r.text()).toBe(201);
  return (await r.json()) as Made;
}
async function move(request:Request,projectId:string,task:{id:string},changes:object){
  const {task:current}=await (await request.get('/api/projects/'+projectId+'/tasks/'+task.id,{headers:owner})).json();
  return request.patch('/api/projects/'+projectId+'/tasks/'+task.id,{headers:owner,data:{...changes,expectedRevision:current.revision}});
}

test('lier des tickets : prérequis, boucle, autre projet, terminé refusé, historique et compte rendu',async ({request})=>{
  const p=await post(request,'',{name:'Projet liens',description:'Dépendances entre tickets'});
  const other=await post(request,'',{name:'Autre projet',description:'Pour le refus'});
  const base='/api/projects/'+p.id;
  const a=await post(request,'/'+p.id+'/tasks',{name:'Prérequis A',criteria:'c'});
  const b=await post(request,'/'+p.id+'/tasks',{name:'Dépendant B',criteria:'c',evidence:'e'});
  const c=await post(request,'/'+p.id+'/tasks',{name:'Dépendant C'});
  const foreign=await post(request,'/'+other.id+'/tasks',{name:'Ticket ailleurs'});

  // Link by code, then by id; linking twice changes nothing.
  const linked=await request.post(base+'/tasks/'+b.id+'/dependencies',{headers:owner,data:{dependsOn:a.code.toLowerCase()}});
  expect(linked.status()).toBe(201);
  expect((await linked.json()).dependsOn.map((t:Made)=>t.code)).toEqual([a.code]);
  expect((await request.post(base+'/tasks/'+b.id+'/dependencies',{headers:owner,data:{dependsOn:a.id}})).status()).toBe(201);
  expect((await request.post(base+'/tasks/'+c.code+'/dependencies',{headers:owner,data:{dependsOn:b.code}})).status()).toBe(201);

  const read=await (await request.get(base+'/tasks/'+b.id,{headers:owner})).json();
  expect(read.dependsOn).toEqual([{id:a.id,code:a.code,name:'Prérequis A',status:'todo'}]);
  expect(read.blocks.map((t:Made)=>t.code)).toEqual([c.code]);
  expect(read.waitingOn.map((t:Made)=>t.code)).toEqual([a.code]);
  expect(read.guidance.text).toContain('Ce ticket attend encore '+a.code+' (À faire)');

  // Loops, self links and other projects are refused.
  const loop=await request.post(base+'/tasks/'+a.id+'/dependencies',{headers:owner,data:{dependsOn:c.code}});
  expect(loop.status()).toBe(409);
  expect((await loop.json()).message).toBe('Ce lien créerait une boucle : '+[a.code,c.code,b.code,a.code].join(' attend ')+'.');
  expect((await request.post(base+'/tasks/'+a.id+'/dependencies',{headers:owner,data:{dependsOn:a.code}})).status()).toBe(400);
  const elsewhere=await request.post(base+'/tasks/'+a.id+'/dependencies',{headers:owner,data:{dependsOn:foreign.id}});
  expect(elsewhere.status()).toBe(404);
  expect((await elsewhere.json()).message).toContain('même projet');

  // A waiting ticket may start but cannot be finished.
  const started=await move(request,p.id,b,{status:'doing'});
  expect(started.status()).toBe(200);
  expect((await started.json()).waitingOn.map((t:Made)=>t.code)).toEqual([a.code]);
  const finish=await move(request,p.id,b,{status:'done'});
  expect(finish.status()).toBe(400);
  expect((await finish.json()).message).toBe('Termine d’abord '+a.code+' : ce ticket en dépend.');

  // The workspace and the report show who waits.
  const workspace=await (await request.get(base,{headers:owner})).json();
  expect(workspace.taskDependencies).toHaveLength(2);
  let report=await (await request.get(base+'/report',{headers:owner})).json();
  expect(report.waiting.map((t:{code:string;waitingOn:string[]})=>[t.code,t.waitingOn])).toEqual([[c.code,[b.code]],[b.code,[a.code]]]);
  expect(report.upcoming.map((t:Made)=>t.code)).toEqual([a.code]);

  // Once the prerequisite is done, the wait is lifted without any other action.
  expect((await move(request,p.id,a,{status:'done',evidence:'Test'})).status()).toBe(200);
  expect((await (await request.get(base+'/tasks/'+b.id,{headers:owner})).json()).waitingOn).toEqual([]);
  expect((await move(request,p.id,b,{status:'done'})).status()).toBe(200);
  report=await (await request.get(base+'/report',{headers:owner})).json();
  expect(report.waiting).toEqual([]);

  // A done ticket cannot start waiting on an unfinished one.
  expect((await request.post(base+'/tasks/'+b.id+'/dependencies',{headers:owner,data:{dependsOn:c.id}})).status()).toBe(409);

  // Unlinking is logged on both tickets, with the author.
  expect((await request.delete(base+'/tasks/'+c.id+'/dependencies/'+b.code,{headers:owner})).status()).toBe(200);
  const history=async(t:Made)=>(await (await request.get(base+'/tasks/'+t.id+'/history',{headers:owner})).json()).entries as {actorName:string;changes:Record<string,{before:string|null;after:string|null}>}[];
  const ofC=await history(c),ofB=await history(b);
  expect(ofC[0].changes.dependsOn).toEqual({before:b.code+' · Dépendant B',after:null});
  expect(ofC[1].changes.dependsOn).toEqual({before:null,after:b.code+' · Dépendant B'});
  expect(ofB.find(e=>e.changes.blocks?.before)?.changes.blocks).toEqual({before:c.code+' · Dépendant C',after:null});
  expect(ofC[0].actorName).toBe('Clé propriétaire');
});

test('pont MCP : link_tasks, read_task et unlink_tasks',async ({request})=>{
  const a=await post(request,'/'+agentProject+'/tasks',{name:'Prérequis MCP'});
  const b=await post(request,'/'+agentProject+'/tasks',{name:'Dépendant MCP'});
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client=new Client({name:'atrium-links-test',version:'1.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/api/mcp/main.js'],
    env:{ATRIUM_MCP_TOKEN:'atrium-test-human-project-agent-123',ATRIUM_API_ORIGIN:'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000')}}));
  const text=(result:unknown)=>JSON.parse(((result as {content:{text:string}[]}).content)[0].text);
  try{
    const linked=await client.callTool({name:'link_tasks',arguments:{projectId:agentProject,taskId:b.code,dependsOn:a.code}});
    expect(linked.isError).toBeFalsy();
    const read=text(await client.callTool({name:'read_task',arguments:{projectId:agentProject,taskId:b.id}}));
    expect(read.waitingOn.map((t:Made)=>t.code)).toEqual([a.code]);
    expect(read.guidance.waitingOn).toEqual([a.code]);
    const history=await (await request.get('/api/projects/'+agentProject+'/tasks/'+b.id+'/history',{headers:owner})).json();
    expect(history.entries[0].actorName).toBe('IA (test nominatif)');
    const unlinked=text(await client.callTool({name:'unlink_tasks',arguments:{projectId:agentProject,taskId:b.id,dependsOn:a.id}}));
    expect(unlinked.dependsOn).toEqual([]);
  }finally{await client.close();}
});

test('« À faire » montre les tickets en attente, en bas de la colonne, et la fiche permet de lier',async ({request,page})=>{
  const p=await post(request,'',{name:'Projet tableau liens',description:'Badges'});
  const prerequisite=await post(request,'/'+p.id+'/tasks',{name:'Socle',priority:'low'});
  const waiting=await post(request,'/'+p.id+'/tasks',{name:'Urgent mais en attente',priority:'high'});
  await post(request,'/'+p.id+'/tasks',{name:'Normal prêt',priority:'normal'});
  expect((await request.post('/api/projects/'+p.id+'/tasks/'+waiting.id+'/dependencies',{headers:owner,data:{dependsOn:prerequisite.code}})).status()).toBe(201);

  await page.goto('/projets/'+p.id+'/taches');
  await page.getByLabel('Clé d’accès').fill(ownerKey);
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const todo=page.getByRole('region',{name:'À faire'});
  await expect(todo.locator('.task-title')).toHaveText(['Normal prêt','Socle','Urgent mais en attente']);
  await expect(todo.getByRole('article',{name:'Urgent mais en attente'})).toContainText('En attente de '+prerequisite.code);
  await expect(todo.getByRole('article',{name:'Socle'})).toContainText('Débloque 1 ticket');

  // Starting a waiting ticket is allowed, with a warning.
  await page.getByLabel('Déplacer Urgent mais en attente').selectOption('doing');
  await expect(page.getByRole('status').filter({hasText:'attend encore '+prerequisite.code})).toBeVisible();

  // From the form: unlink, then link again.
  await page.getByRole('button',{name:'Urgent mais en attente',exact:true}).click();
  const links=page.getByRole('region',{name:'Tickets liés'});
  await expect(links).toContainText(prerequisite.code);
  await links.getByRole('button',{name:'Retirer le prérequis '+prerequisite.code}).click();
  await expect(links).toContainText('Aucun prérequis');
  await links.getByLabel('Prérequis à ajouter').selectOption({label:prerequisite.code+' · Socle'});
  await links.getByRole('button',{name:'Lier'}).click();
  await expect(links.getByRole('listitem')).toContainText(prerequisite.code);
  await page.getByRole('button',{name:'Annuler'}).click();

  // Finishing the prerequisite removes the badge.
  await page.getByRole('button',{name:'Socle',exact:true}).click();
  await page.getByLabel('Critères de fin').fill('Socle prêt');
  await page.getByLabel('Preuve de validation').fill('Test');
  await page.getByRole('combobox',{name:'Statut'}).selectOption('done');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByRole('region',{name:'Terminé'}).locator('.task-title')).toHaveText(['Socle']);
  await expect(page.getByRole('article',{name:'Urgent mais en attente'})).not.toContainText('En attente de');
});
