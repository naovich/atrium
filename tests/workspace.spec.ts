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

  await page.getByRole('button',{name:'Backlog',exact:true}).click();
  await page.getByRole('button',{name:/Nouvel epic/}).click();
  await page.getByLabel('Nom de l’epic').fill('Programme');
  await page.getByLabel('Objectif').fill('Organiser le premier jour.');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByText('Organiser le premier jour.')).toBeVisible();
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
  await page.getByRole('button',{name:'Tâches',exact:true}).click();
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

  await page.getByRole('button',{name:'Mémoire',exact:true}).click();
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
      env:{ATRIUM_MCP_TOKEN:editor,ATRIUM_API_ORIGIN:'http://127.0.0.1:3000'}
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
      tasks:[{name:'Transmettre à un autre assistant',nextAction:'Relire les preuves'}],
      memory:[{title:'Passage de relais',author:'Alix (test)'}],
    });
    const deny=await request.post('/api/projects/'+projectId+'/tasks',{headers:{Authorization:'Bearer '+reader},data:{name:'Interdite'}});
    expect(deny.status()).toBe(403);
  } finally { await client.close(); }
});
