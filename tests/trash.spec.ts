import { expect, test } from '@playwright/test';

// AT-542: a ticket goes to the trash (people and AIs), comes back from it, and only a person deletes it for good.
const ownerKey='atrium-pilot-test-key-not-production';
const owner={Authorization:'Bearer '+ownerKey};
const sharedProject='8bd9b69e-af11-4667-90b6-7042e67ceaae';
const agent={Authorization:'Bearer atrium-test-human-project-agent-123'};
const human={Authorization:'Bearer atrium-test-human-editor-token-123'};
const reader={Authorization:'Bearer atrium-test-human-reader-token-123'};
type Request=import('@playwright/test').APIRequestContext;
type Made={id:string;code:string;revision:string;status:string;epicId:string|null;sortOrder:number};

async function post(request:Request,path:string,data:object){
  const r=await request.post('/api/projects'+path,{headers:owner,data});
  expect(r.status(),await r.text()).toBe(201);
  return (await r.json()) as Made;
}

test('corbeille : retirer, restaurer à sa place, liens neutralisés, suppression réservée aux personnes',async ({request})=>{
  const base='/api/projects/'+sharedProject;
  const epic=await post(request,'/'+sharedProject+'/epics',{name:'Épique corbeille',criteria:'Fin'});
  const a=await post(request,'/'+sharedProject+'/tasks',{name:'Ticket à jeter',epicId:epic.id,status:'doing'});
  const b=await post(request,'/'+sharedProject+'/tasks',{name:'Ticket qui en dépend'});
  expect((await request.post(base+'/tasks/'+b.id+'/dependencies',{headers:owner,data:{dependsOn:a.code}})).status()).toBe(201);

  // An AI puts it in the trash with a reason.
  const trashed=await request.post(base+'/tasks/'+a.code+'/trash',{headers:agent,data:{reason:'Doublon de '+b.code}});
  expect(trashed.status(),await trashed.text()).toBe(201);
  expect((await trashed.json()).task).toMatchObject({trashedBy:'IA (test nominatif)',trashReason:'Doublon de '+b.code,status:'doing'});
  // Twice changes nothing.
  expect((await request.post(base+'/tasks/'+a.id+'/trash',{headers:agent,data:{}})).status()).toBe(201);

  // It leaves every list and no longer blocks its dependent.
  const workspace=await (await request.get(base,{headers:owner})).json();
  expect(workspace.tasks.map((t:Made)=>t.id)).not.toContain(a.id);
  expect(workspace.trash.map((t:Made)=>t.id)).toContain(a.id);
  expect(workspace.taskDependencies.some((l:{taskId:string})=>l.taskId===b.id)).toBe(false);
  const tickets=await (await request.get('/api/tickets?projectId='+sharedProject+'&limit=500',{headers:owner})).json();
  expect(tickets.tickets.map((t:Made)=>t.id)).not.toContain(a.id);
  const dependent=await (await request.get(base+'/tasks/'+b.id,{headers:owner})).json();
  expect(dependent.waitingOn).toEqual([]);
  expect(dependent.dependsOn).toEqual([]);

  // A ticket in the trash is read-only.
  const {task:current}=await (await request.get(base+'/tasks/'+a.id,{headers:owner})).json();
  const edit=await request.patch(base+'/tasks/'+a.id,{headers:owner,data:{name:'Renommé',expectedRevision:current.revision}});
  expect(edit.status()).toBe(409);
  expect((await edit.json()).message).toContain('à la corbeille');
  expect((await request.post(base+'/tasks/'+a.id+'/reviews',{headers:agent,data:{verdict:'approved',version:'abc',notes:'n'}})).status()).toBe(409);

  // Nobody deletes a ticket that is not in the trash; an AI never deletes; a reader neither trashes nor restores.
  const notTrashed=await request.delete(base+'/tasks/'+b.id,{headers:owner});
  expect(notTrashed.status()).toBe(409);
  const byAgent=await request.delete(base+'/tasks/'+a.id,{headers:agent});
  expect(byAgent.status()).toBe(403);
  expect((await byAgent.json()).message).toBe('Seule une personne peut supprimer définitivement un ticket. Utilise trash_task pour le mettre à la corbeille.');
  expect((await request.post(base+'/tasks/'+a.id+'/restore',{headers:reader})).status()).toBe(403);
  expect((await request.post(base+'/tasks/'+b.id+'/trash',{headers:reader,data:{}})).status()).toBe(403);

  // A ticket in the trash does not hold back the closure of its epic; restoring it reopens the epic.
  const {epics}=await (await request.get(base,{headers:owner})).json();
  const closed=await request.patch(base+'/epics/'+epic.id+'/completion',{headers:owner,data:{closed:true,evidence:'ok',expectedRevision:epics.find((e:Made)=>e.id===epic.id).revision}});
  expect(closed.status(),await closed.text()).toBe(200);
  // An AI restores it: same status, epic and place; the link counts again.
  const restored=await request.post(base+'/tasks/'+a.id+'/restore',{headers:agent});
  expect(restored.status(),await restored.text()).toBe(201);
  expect((await restored.json()).task).toMatchObject({trashedAt:null,status:'doing',epicId:epic.id,sortOrder:a.sortOrder});
  expect((await (await request.get(base,{headers:owner})).json()).epics.find((e:Made)=>e.id===epic.id).closedAt).toBeNull();
  expect((await (await request.get(base+'/tasks/'+b.id,{headers:owner})).json()).waitingOn.map((t:Made)=>t.code)).toEqual([a.code]);
  const history=await (await request.get(base+'/tasks/'+a.id+'/history',{headers:owner})).json();
  expect(history.entries[0]).toMatchObject({kind:'restored',actorName:'IA (test nominatif)'});
  expect(history.entries[1]).toMatchObject({kind:'trashed',changes:{trash:{before:null,after:'Doublon de '+b.code}}});

  // A person deletes it for good, from the trash: gone with its links, code not reused.
  // People send the revision they saw, as for any edit.
  const {task:seen}=await (await request.get(base+'/tasks/'+a.id,{headers:human})).json();
  expect((await request.post(base+'/tasks/'+a.id+'/trash',{headers:human,data:{}})).status()).toBe(428);
  expect((await request.post(base+'/tasks/'+a.id+'/trash',{headers:human,data:{expectedRevision:seen.revision}})).status()).toBe(201);
  const deleted=await request.delete(base+'/tasks/'+a.id,{headers:human});
  expect(deleted.status(),await deleted.text()).toBe(200);
  expect(await deleted.json()).toEqual({deleted:true,id:a.id,code:a.code});
  expect((await request.get(base+'/tasks/'+a.id,{headers:owner})).status()).toBe(404);
  const after=await (await request.get(base,{headers:owner})).json();
  expect(after.trash.map((t:Made)=>t.id)).not.toContain(a.id);
  const next=await post(request,'/'+sharedProject+'/tasks',{name:'Après suppression'});
  expect(next.code).not.toBe(a.code);
});

test('pont MCP : trash_task et restore_task, aucun outil de suppression',async ({request})=>{
  const a=await post(request,'/'+sharedProject+'/tasks',{name:'Ticket MCP corbeille'});
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client=new Client({name:'atrium-trash-test',version:'1.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/api/mcp/main.js'],
    env:{ATRIUM_MCP_TOKEN:'atrium-test-human-project-agent-123',ATRIUM_API_ORIGIN:'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000')}}));
  const text=(result:unknown)=>JSON.parse(((result as {content:{text:string}[]}).content)[0].text);
  try{
    const names=(await client.listTools()).tools.map(t=>t.name);
    expect(names).toEqual(expect.arrayContaining(['trash_task','restore_task']));
    expect(names.some(n=>/delete_task$|delete_ticket/.test(n))).toBe(false);
    const trashed=text(await client.callTool({name:'trash_task',arguments:{projectId:sharedProject,taskId:a.code,reason:'Créé par erreur'}}));
    expect(trashed.task.trashReason).toBe('Créé par erreur');
    const project=text(await client.callTool({name:'read_project',arguments:{projectId:sharedProject}}));
    expect(project.trash.map((t:Made)=>t.id)).toContain(a.id);
    expect(project.tasks.map((t:Made)=>t.id)).not.toContain(a.id);
    const restored=text(await client.callTool({name:'restore_task',arguments:{projectId:sharedProject,taskId:a.id}}));
    expect(restored.task.trashedAt).toBeNull();
  }finally{await client.close();}
});

test('interface : mettre à la corbeille depuis la fiche, restaurer, supprimer définitivement',async ({page,request})=>{
  const p=await post(request,'',{name:'Projet corbeille UI',description:'Corbeille'});
  const a=await post(request,'/'+p.id+'/tasks',{name:'Ticket UI à jeter'});
  await page.goto('/projets/'+p.id+'/taches');
  await page.getByLabel('Clé d’accès').fill(ownerKey);
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:'Ticket UI à jeter'}).first().click();
  // No question asked: the ticket can come back from the trash.
  page.once('dialog',()=>{throw new Error('Aucune boîte de dialogue attendue');});
  await page.getByRole('button',{name:'Mettre à la corbeille'}).click();
  await expect(page.getByRole('status').filter({hasText:a.code+' est à la corbeille.'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Ticket UI à jeter'})).toHaveCount(0);

  await page.getByRole('link',{name:/Corbeille \(1\)/}).click();
  const card=page.locator('#task-'+a.id);
  await expect(card).toContainText('Mis à la corbeille par');
  await card.getByRole('button',{name:'Restaurer'}).click();
  await expect(page.getByText(a.code+' est restauré dans « À faire ».')).toBeVisible();
  await expect(page.getByText('La corbeille est vide.')).toBeVisible();

  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  await page.getByRole('button',{name:'Ticket UI à jeter'}).first().click();
  await page.getByRole('button',{name:'Mettre à la corbeille'}).click();
  await page.getByRole('link',{name:'Voir la corbeille'}).click();
  // Deleting asks Oui / Non in an Atrium window; Non keeps the ticket.
  await page.locator('#task-'+a.id).getByRole('button',{name:'Supprimer définitivement'}).click();
  const confirm=page.getByRole('dialog',{name:'Supprimer définitivement ?'});
  await expect(confirm).toContainText(a.code);
  await confirm.getByRole('button',{name:'Non'}).click();
  await expect(confirm).toHaveCount(0);
  await expect(page.locator('#task-'+a.id)).toBeVisible();
  await page.locator('#task-'+a.id).getByRole('button',{name:'Supprimer définitivement'}).click();
  await page.getByRole('dialog',{name:'Supprimer définitivement ?'}).getByRole('button',{name:'Oui'}).click();
  await expect(page.getByText(a.code+' est supprimé définitivement.')).toBeVisible();
  expect((await request.get('/api/projects/'+p.id+'/tasks/'+a.id,{headers:owner})).status()).toBe(404);
});
