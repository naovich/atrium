import { expect, test } from '@playwright/test';

const auth = { Authorization:'Bearer atrium-pilot-test-key-not-production' };

test('projet sans Git, epic, preuve de fin et revue humaine tardive', async ({page})=>{
  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:/Ajouter un projet/}).click();
  await page.getByLabel('Nom du projet').fill('Planifier une exposition');
  await page.getByLabel('Description globale').fill('Une exposition de quartier, sans dépôt Git.');
  await page.getByLabel('Prochaine action').fill('Préparer le programme');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByRole('heading',{name:'Planifier une exposition'})).toBeVisible();

  await page.getByRole('link',{name:'Backlog',exact:true}).click();
  await page.getByRole('button',{name:/Nouvel epic/}).click();
  await page.getByLabel('Nom de l’epic').fill('Programme');
  await page.getByLabel('Objectif').fill('Organiser le premier jour.');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByText('Organiser le premier jour.')).toBeVisible();
  // AT-274: the ticket below is created done, which « À faire » would hide.
  await page.getByRole('group',{name:'Afficher'}).getByText('Tout',{exact:true}).click();
  await page.getByRole('button',{name:'Ajouter une tâche'}).click();
  await page.getByLabel('Titre de la tâche').fill('Confirmer la salle');
  await page.getByLabel('Statut').selectOption('done');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByRole('alert')).toContainText('preuve de validation');
  await page.getByLabel('Critères de fin').fill('La mairie a donné son accord.');
  await page.getByLabel('Preuve de validation').fill('Lettre de confirmation du 3 décembre.');
  await page.getByLabel('Commit ou version du livrable').fill('planning-v1');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByText('Non relu par un humain')).toBeVisible();
  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  const done=page.getByRole('region',{name:'Terminé'});
  await expect(done.getByText('Confirmer la salle')).toBeVisible();
  await done.getByRole('button',{name:'Revue humaine'}).click();
  await page.getByLabel('Nom du relecteur').fill('Camille');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(done.getByText('Relu par Camille')).toBeVisible();
  await done.getByRole('button',{name:'Confirmer la salle'}).click();
  await page.getByLabel('Commit ou version du livrable').fill('planning-v2');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(done.getByText('Revue sur une version précédente')).toBeVisible();

  await page.getByRole('link',{name:'Mémoire',exact:true}).click();
  await page.getByRole('button',{name:/Ajouter une note/}).click();
  await page.getByLabel('Titre',{exact:true}).fill('Salle confirmée');
  await page.getByLabel('Contexte ou raison').fill('L’accord couvre le premier jour.');
  await page.getByLabel('Auteur').fill('Nadhoir');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByRole('heading',{name:'Salle confirmée'})).toBeVisible();

  await page.getByRole('button',{name:'Thème clair'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await expect(page.getByLabel('Clé d’accès')).toBeVisible();
});

test('API protégée et contraintes projet / epic', async ({request})=>{
  expect((await request.get('/api/projects')).status()).toBe(401);
  const make=async (name:string)=>{
    const res=await request.post('/api/projects',{headers:auth,data:{name,description:'description'}});
    expect(res.status()).toBe(201);
    return res.json() as Promise<{id:string}>;
  };
  const a=await make('Projet A'), b=await make('Projet B');
  const epic=await request.post('/api/projects/'+a.id+'/epics',{headers:auth,data:{name:'Epic A'}});
  expect(epic.status()).toBe(201);
  const e=await epic.json() as {id:string};
  const cross=await request.post('/api/projects/'+b.id+'/tasks',{headers:auth,data:{name:'Invalide',epicId:e.id}});
  expect(cross.status()).toBe(400);
  const blocked=await request.post('/api/projects/'+b.id+'/tasks',{headers:auth,data:{name:'Attente',criteria:'Conditions',evidence:'Plan',blocked:true,status:'done'}});
  expect(blocked.status()).toBe(400);
  const valid=await request.post('/api/projects/'+b.id+'/tasks',{headers:auth,data:{name:'Livrable prêt',criteria:'Conditions',evidence:'Plan validé',status:'done'}});
  expect(valid.status()).toBe(201);
  const report=await request.get('/api/projects/'+b.id+'/report',{headers:auth});
  expect(report.status()).toBe(200);
  expect(await report.json()).toMatchObject({project:'Projet B',completed:[{title:'Livrable prêt',proof:'Plan validé'}]});
});


test('passage de relais MCP et droits par projet', async ({request})=>{
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const projectId='7bdf375d-58c5-476b-ae95-7c4c117cd4bb';
  const editor='atrium-test-assistant-editor-token-123';
  const reader='atrium-test-assistant-reader-token-123';
  const hidden=await request.post('/api/projects',{headers:auth,data:{name:'Projet réservé',description:'Non partagé avec Alix.'}});
  const privateProject=await hidden.json() as {id:string};
  const client=new Client({name:'atrium-test-client',version:'1.0'});
  try {
    await client.connect(new StdioClientTransport({
      command:process.execPath,args:['dist/api/mcp/main.js'],
      env:{ATRIUM_MCP_TOKEN:editor,ATRIUM_API_ORIGIN:'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000')}
    }));
    expect((await client.listTools()).tools.map(t=>t.name)).toContain('update_task');
    const list=await client.callTool({name:'list_projects',arguments:{}});
    expect(JSON.stringify(list)).toContain('Projet de test pour assistants');
    expect(JSON.stringify(list)).not.toContain('Projet réservé');
    const forbidden=await client.callTool({name:'read_project',arguments:{projectId:privateProject.id}});
    expect(forbidden.isError).toBe(true);
    const saved=await client.callTool({name:'create_task',arguments:{projectId,task:{name:'Transmettre à un autre assistant',nextAction:'Relire les preuves'}}});
    expect(saved.isError).toBeFalsy();
    const recorded=await client.callTool({name:'record_memory',arguments:{projectId,title:'Passage de relais',kind:'finding',notes:'Tâche créée depuis MCP.'}});
    expect(recorded.isError).toBeFalsy();
    const next=await request.get('/api/projects/'+projectId,{headers:{Authorization:'Bearer '+reader}});
    expect(next.status()).toBe(200);
    expect(await next.json()).toMatchObject({
      tasks:expect.arrayContaining([expect.objectContaining({name:'Transmettre à un autre assistant',nextAction:'Relire les preuves'})]),
      memory:expect.arrayContaining([expect.objectContaining({title:'Passage de relais',author:'Alix (test)'})]),
    });
    const deny=await request.post('/api/projects/'+projectId+'/tasks',{headers:{Authorization:'Bearer '+reader},data:{name:'Interdite'}});
    expect(deny.status()).toBe(403);
  } finally { await client.close(); }
});

test('GitHub facultatif, webhook signé et timeline sans doublon', async ({page,request})=>{
  const {createHmac}=await import('node:crypto');
  const projectId='7bdf375d-58c5-476b-ae95-7c4c117cd4bb';
  const base='/api/projects/'+projectId+'/github';
  expect((await request.get(base,{headers:auth})).status()).toBe(200);
  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('link',{name:/Projet de test pour assistants/}).click();
  await page.getByRole('link',{name:'Activité Git'}).click();
  await page.getByLabel('Dépôt (espace de noms/projet)').fill('demo/atrium-test');
  await page.getByRole('button',{name:'Relier le dépôt'}).click();
  await expect(page.getByRole('link',{name:'demo/atrium-test'})).toBeVisible();

  const repo={full_name:'Demo/Atrium-Test'};
  const now='2026-12-03T12:05:00Z', old='2026-12-03T12:00:00Z';
  const send=async (event:string,payload:unknown,bad=false)=>{
    const data=JSON.stringify(payload);
    const signature=createHmac('sha256','atrium-test-webhook-secret-123456789').update(data).digest('hex');
    return request.post('/api/webhooks/github',{data,headers:{
      'content-type':'application/json','x-github-event':event,
      'x-hub-signature-256':'sha256='+(bad?'0'.repeat(64):signature),
    }});
  };
  const push={repository:repo,ref:'refs/heads/main',commits:[{id:'a'.repeat(40),message:'Premier commit',timestamp:now}]};
  expect((await send('push',push,true)).status()).toBe(401);
  expect((await send('push',push)).status()).toBe(200);
  expect((await send('push',push)).status()).toBe(200);
  expect((await send('push',{...push,ref:'refs/heads/other',commits:[{...push.commits[0],id:'b'.repeat(40)}]})).status()).toBe(200);
  expect((await send('pull_request',{repository:repo,action:'closed',pull_request:{number:39,title:'Correctif',state:'closed',updated_at:now}})).status()).toBe(200);
  expect((await send('pull_request',{repository:repo,action:'opened',pull_request:{number:39,title:'Correctif',state:'open',updated_at:old}})).status()).toBe(200);
  expect((await send('workflow_run',{repository:repo,workflow_run:{id:123,name:'Tests principaux',conclusion:'failure',updated_at:now}})).status()).toBe(200);
  const observed=await request.get(base,{headers:auth});
  const data=await observed.json();
  expect(data.events).toHaveLength(3);
  expect(data.events).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:'commit',title:'Premier commit'}),
    expect.objectContaining({kind:'pull_request',status:'closed'}),
    expect.objectContaining({kind:'ci',status:'failure'}),
  ]));
  await page.getByRole('link',{name:'Fiche projet'}).click();
  await page.getByRole('link',{name:'Activité Git'}).click();
  await expect(page.getByText('Fermée sans fusion')).toBeVisible();
  await expect(page.getByRole('link',{name:'Tests principaux'})).toHaveAttribute('href','https://github.com/demo/atrium-test/actions/runs/123');
});

test('surveillance des décisions, blocages et échecs CI sans répétition', async ({request,page})=>{
  const {createHmac}=await import('node:crypto');
  const id='7bdf375d-58c5-476b-ae95-7c4c117cd4bb',base='/api/projects/'+id;
  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('link',{name:/Projet de test pour assistants/}).click();
  await page.getByRole('link',{name:'Alertes',exact:true}).click();
  await page.getByLabel('Nouvelle tâche bloquée').check();
  await page.getByLabel('Décision demandée').check();
  await page.getByLabel('Échec CI (événement GitHub reçu)').check();
  await page.getByRole('button',{name:'Enregistrer les préférences'}).click();
  await expect(page.getByRole('status')).toContainText('Préférences enregistrées');
  const created=await request.post(base+'/tasks',{headers:auth,data:{name:'Clarifier la décision',blocked:true,needsDecision:true}});
  expect(created.status()).toBe(201);
  const task=await created.json() as {id:string};
  expect((await request.patch(base+'/tasks/'+task.id,{headers:auth,data:{blocked:true,needsDecision:true}})).status()).toBe(200);
  expect((await request.post(base+'/github',{headers:auth,data:{name:'demo/notify'}})).status()).toBe(201);
  const data=JSON.stringify({repository:{full_name:'demo/notify'},workflow_run:{id:45,name:'Contrôles',conclusion:'failure',updated_at:'2026-12-03T12:06:00Z'}});
  const signature=createHmac('sha256','atrium-test-webhook-secret-123456789').update(data).digest('hex');
  for(let i=0;i<2;i++)expect((await request.post('/api/webhooks/github',{data,headers:{
    'content-type':'application/json','x-github-event':'workflow_run','x-hub-signature-256':'sha256='+signature
  }})).status()).toBe(200);
  await page.getByRole('button',{name:'Actualiser'}).click();
  await expect(page.getByRole('button',{name:'Marquer comme lue'})).toHaveCount(3);
  await page.getByRole('button',{name:'Marquer comme lue'}).first().click();
  await expect(page.getByRole('button',{name:'Marquer comme lue'})).toHaveCount(2);
  await page.getByLabel('Nouvelle tâche bloquée').uncheck();
  await page.getByRole('button',{name:'Enregistrer les préférences'}).click();
  await expect(page.getByRole('status')).toContainText('Préférences enregistrées');
  expect((await request.post(base+'/tasks',{headers:auth,data:{name:'Bloquée sans notification',blocked:true}})).status()).toBe(201);
  const feed=await (await request.get(base+'/alerts',{headers:auth})).json();
  expect(feed.alerts).toHaveLength(3);
});

test('liens directs, historique navigateur et retour au portefeuille', async ({page,request})=>{
  const result=await request.post('/api/projects',{headers:auth,data:{name:'Projet navigation',description:'Projet de test isolé.'}});
  expect(result.status()).toBe(201);
  const {id}=await result.json() as {id:string};
  const projectUrl='/projets/'+id;
  async function login(){
    await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
    await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  }
  await page.goto('/');
  await login();
  await page.getByRole('link',{name:/Projet navigation/}).click();
  await expect(page).toHaveURL(projectUrl);
  await expect(page.getByRole('heading',{name:'Projet navigation',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Activité Git'}).click();
  await expect(page).toHaveURL(projectUrl+'/git');
  await expect(page.getByRole('heading',{name:'Dépôts Git'})).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(projectUrl);
  await expect(page.getByRole('heading',{name:'Projet navigation',exact:true})).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading',{name:'Portefeuille de projets'})).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(projectUrl);
  await page.goForward();
  await expect(page).toHaveURL(projectUrl+'/git');
  await expect(page.getByRole('heading',{name:'Dépôts Git'})).toBeVisible();
  await page.reload();
  await login();
  await expect(page).toHaveURL(projectUrl+'/git');
  await expect(page.getByRole('heading',{name:'Dépôts Git'})).toBeVisible();
  await page.getByRole('link',{name:'Retour aux projets'}).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading',{name:'Portefeuille de projets'})).toBeVisible();
});

test('un parent, une dépendance séparée et un dépôt déplacé avec son historique', async ({request,page})=>{
  const create=async (name:string,parentId?:string)=>{
    const res=await request.post('/api/projects',{headers:auth,data:{name,description:'Essai isolé.',...(parentId?{parentId}:{})}});
    expect(res.status()).toBe(201);
    return res.json() as Promise<{id:string}>;
  };
  const parent=await create('Produit parent');
  const child=await create('Module réutilisable',parent.id);
  const other=await create('Autre produit');
  const fixed='7bdf375d-58c5-476b-ae95-7c4c117cd4bb';
  const path=(p:{id:string})=>'/api/projects/'+p.id;
  const get=async (p:{id:string})=>(await request.get(path(p),{headers:auth})).json();
  expect((await request.patch(path(parent),{headers:auth,data:{parentId:child.id}})).status()).toBe(400);
  expect((await request.patch(path(parent).toUpperCase().replace('/API/PROJECTS/','/api/projects/'),{headers:auth,data:{parentId:child.id}})).status()).toBe(400);
  expect((await request.post(path(other)+'/dependencies',{headers:auth,data:{dependencyId:child.id}})).ok()).toBeTruthy();
  expect((await get(other)).children).toEqual([]);
  expect((await get(other)).dependencies).toEqual([expect.objectContaining({id:child.id})]);
  expect((await get(child)).parent.id).toBe(parent.id);
  expect((await request.get(path(child),{headers:{Authorization:'Bearer atrium-test-assistant-reader-token-123'}})).status()).toBe(404);
  await request.post('/api/projects/'+fixed+'/dependencies',{headers:auth,data:{dependencyId:child.id}});
  const allowed=(await request.get('/api/projects/'+fixed,{headers:{Authorization:'Bearer atrium-test-assistant-reader-token-123'}}));
  expect(allowed.ok()).toBeTruthy();
  expect((await allowed.json()).dependencies).toEqual([]);
  const data=await request.post(path(parent)+'/github',{headers:auth,data:{name:'demo/portable-module',branch:'main'}});
  expect(data.ok()).toBeTruthy();
  const repo=await data.json();
  const {createHmac}=await import('node:crypto');
  const push=JSON.stringify({repository:{full_name:'demo/portable-module'},ref:'refs/heads/main',commits:[{id:'c'.repeat(40),message:'Historique à conserver',timestamp:'2026-12-03T12:05:00Z'}]});
  const signature=createHmac('sha256','atrium-test-webhook-secret-123456789').update(push).digest('hex');
  expect((await request.post('/api/webhooks/github',{data:push,headers:{'content-type':'application/json','x-github-event':'push','x-hub-signature-256':'sha256='+signature}})).ok()).toBeTruthy();
  const before=await (await request.get(path(parent)+'/github',{headers:auth})).json();
  expect(before.events).toHaveLength(1);
  const moved=await request.patch(path(parent)+'/github/'+repo.id,{headers:auth,data:{targetProjectId:child.id}});
  expect(moved.ok()).toBeTruthy();
  const after=await (await request.get(path(child)+'/github',{headers:auth})).json();
  expect(after.repositories[0].id).toBe(repo.id);
  expect(after.events[0].id).toBe(before.events[0].id);

  await page.goto('/projets/'+parent.id);
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('region',{name:'Sous-projets'}).getByRole('link',{name:'Module réutilisable'}).click();
  await expect(page.getByRole('link',{name:'Retour à Produit parent'})).toBeVisible();
  await page.getByRole('link',{name:'Backlog',exact:true}).click();
  await expect(page.getByRole('button',{name:/Nouvel epic/})).toBeVisible();
  await page.getByRole('link',{name:'Retour à Produit parent'}).click();
  await expect(page.getByRole('heading',{name:'Produit parent',exact:true})).toBeVisible();
});

test('déplacement du ticket et attribution des actions dans le journal', async ({page,request})=>{
  const id='7bdf375d-58c5-476b-ae95-7c4c117cd4bb',base='/api/projects/'+id+'/tasks';
  const create=await request.post(base,{headers:auth,data:{name:'Ticket à déplacer',criteria:'Un résultat est vérifié.'}});
  expect(create.status()).toBe(201);
  const task=await create.json();
  const path=base+'/'+task.id;
  const agent={Authorization:'Bearer atrium-test-assistant-editor-token-123'};
  const reader={Authorization:'Bearer atrium-test-assistant-reader-token-123'};
  await page.goto('/projets/'+id+'/taches');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const todo=page.getByRole('region',{name:'À faire',exact:true});
  const doing=page.getByRole('region',{name:'En cours',exact:true});
  await page.setViewportSize({width:1440,height:1400});
  const handle=todo.getByRole('article',{name:'Ticket à déplacer'}).locator('.drag-handle');
  await handle.scrollIntoViewIfNeeded();
  const from=(await handle.boundingBox())!, to=(await doing.getByRole('heading').boundingBox())!;
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
  await page.mouse.down();
  await page.mouse.move(to.x+20,to.y+to.height/2,{steps:10});
  await page.mouse.move(to.x+36,to.y+to.height/2,{steps:5});
  await page.mouse.up();
  const moving=doing.getByRole('article',{name:'Ticket à déplacer'});
  await expect(moving).toBeVisible();
  await moving.getByText('Historique des actions').click();
  await expect(moving.getByText('Statut : À faire → En cours')).toBeVisible();
  await expect(moving.getByText('Clé propriétaire',{exact:true}).first()).toBeVisible();
  await moving.getByRole('combobox',{name:'Déplacer Ticket à déplacer'}).selectOption('done');
  await expect(page.getByRole('alert')).toContainText('preuve de validation');
  await expect(moving).toBeVisible();
  expect((await request.patch(path,{headers:agent,data:{status:'ai_review',actorName:'Nadhoir'}})).status()).toBe(400);
  expect((await request.patch(path,{headers:reader,data:{status:'ai_review'}})).status()).toBe(403);
  expect((await request.patch(path,{headers:agent,data:{status:'ai_review',expectedStatus:'todo'}})).status()).toBe(409);
  expect((await request.patch(path,{headers:agent,data:{status:'ai_review',expectedStatus:'doing'}})).status()).toBe(200);
  expect((await request.patch(path,{headers:agent,data:{status:'ai_review'}})).status()).toBe(200);
  const timeline=await (await request.get(path+'/history',{headers:reader})).json();
  expect(timeline.entries).toHaveLength(3);
  expect(timeline.entries[0]).toMatchObject({source:'assistant',actorName:'Alix (test)',changes:{status:{before:'doing',after:'ai_review'}}});
  expect(timeline.entries[1]).toMatchObject({source:'owner_key',changes:{status:{before:'todo',after:'doing'}}});
  expect((await request.get(path+'/history')).status()).toBe(401);

  await page.reload();
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const reviewed=page.getByRole('region',{name:'En revue IA',exact:true}).getByRole('article',{name:'Ticket à déplacer'});
  await reviewed.getByRole('combobox',{name:'Déplacer Ticket à déplacer'}).selectOption('todo');
  await expect(todo.getByRole('article',{name:'Ticket à déplacer'})).toBeVisible();
});

test('les codes des tickets restent stables et se copient depuis leur fiche', async ({page,request,context})=>{
  const id='7bdf375d-58c5-476b-ae95-7c4c117cd4bb',base='/api/projects/'+id+'/tasks';
  async function create(name:string){
    const res=await request.post(base,{headers:auth,data:{name}});
    expect(res.status()).toBe(201);
    return res.json() as Promise<{id:string;code:string}>;
  }
  const ordinary=await create('Ticket numéroté automatiquement');
  expect(ordinary.code).toMatch(/^AT-\d+$/);
  const a=await create('E7-US08 · Ticket avec code existant');
  const duplicate=await create('E7-US08 · Un second ticket');
  expect(a.code).toBe('E7-US08');
  expect(duplicate.code).toMatch(/^AT-\d+$/);
  expect(duplicate.code).not.toBe(ordinary.code);

  const changed=await request.patch(base+'/'+a.id,{headers:auth,data:{name:'Ticket renommé, code conservé'}});
  expect(changed.status()).toBe(200);
  expect((await changed.json()).code).toBe(a.code);
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await page.goto('/projets/'+id+'/taches');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:'Ticket renommé, code conservé'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText('E7-US08',{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Copier le code E7-US08'}).click();
  await expect(dialog.getByRole('status')).toHaveText('Code copié');
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('E7-US08');
});
