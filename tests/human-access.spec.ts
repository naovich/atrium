import { expect,test } from '@playwright/test';

const humanToken='atrium-test-human-editor-token-123';
const readerToken='atrium-test-human-reader-token-123';
const agent={Authorization:'Bearer atrium-test-human-project-agent-123'};
const owner={Authorization:'Bearer atrium-pilot-test-key-not-production'};
const human={Authorization:'Bearer '+humanToken};
const reader={Authorization:'Bearer '+readerToken};
const id='8bd9b69e-af11-4667-90b6-7042e67ceaae';
const path='/api/projects/'+id;

test('comptes humains limités et attribution des changements',async ({request})=>{
  expect((await request.get('/api/projects/access')).status()).toBe(401);
  expect(await (await request.get('/api/projects/access',{headers:human})).json()).toEqual({kind:'human',name:'Camille Dupont',role:'editor'});
  expect(await (await request.get('/api/projects',{headers:reader})).json()).toMatchObject([{id}]);
  const privateProject=await (await request.post('/api/projects',{headers:owner,data:{name:'Privé',description:'Non partagé'}})).json();
  expect((await request.get('/api/projects/'+privateProject.id,{headers:human})).status()).toBe(404);
  expect((await request.post('/api/projects',{headers:human,data:{name:'Interdit',description:'Sans privilège'}})).status()).toBe(403);
  expect((await request.post(path+'/github',{headers:human,data:{name:'demo/repo',branch:'main'}})).status()).toBe(403);

  const taskData={name:'Révision simultanée',version:'test-v1'};
  expect((await request.post(path+'/tasks',{headers:reader,data:taskData})).status()).toBe(403);
  const created=await request.post(path+'/tasks',{headers:human,data:taskData});
  expect(created.status()).toBe(201);
  const t=await created.json();
  expect(t.revision).toMatch(/^[a-f0-9]{64}$/);
  const task=path+'/tasks/'+t.id;

  expect((await request.patch(task,{headers:human,data:{description:'Non protégée'}})).status()).toBe(428);
  const first=await request.patch(task,{headers:human,data:{description:'Première modification',expectedRevision:t.revision}});
  expect(first.status()).toBe(200);
  expect((await request.patch(task,{headers:human,data:{description:'Périmée',expectedRevision:t.revision}})).status()).toBe(409);
  expect((await request.patch(task,{headers:agent,data:{description:'Modification IA périmée',expectedRevision:t.revision}})).status()).toBe(409);

  const review={reviewer:'Nom déclaré mais ignoré',version:'test-v1',verdict:'approved'};
  expect((await request.post(task+'/reviews',{headers:agent,data:review})).status()).toBe(403);
  expect((await request.post(task+'/reviews',{headers:reader,data:review})).status()).toBe(403);
  const reviewed=await request.post(task+'/reviews',{headers:human,data:review});
  expect(reviewed.status()).toBe(201);
  expect(await reviewed.json()).toMatchObject({reviewer:'Camille Dupont'});
  const audit=await (await request.get(task+'/history',{headers:reader})).json();
  expect(audit.entries).toHaveLength(3);
  expect(audit.entries.map((e:{actorName:string;source:string})=>[e.actorName,e.source])).toEqual(Array(3).fill(['Camille Dupont','human']));
  const found=await (await request.get(path,{headers:human})).json();
  expect(found.tasks).toContainEqual(expect.objectContaining({id:t.id,description:'Première modification'}));

  expect((await request.patch(path,{headers:human,data:{nextAction:'Priorité',expectedRevision:found.project.revision}})).status()).toBe(200);
  expect((await request.patch(path,{headers:human,data:{nextAction:'Obsolète',expectedRevision:found.project.revision}})).status()).toBe(409);
  const epic=await (await request.post(path+'/epics',{headers:human,data:{name:'Concurrence épique'}})).json();
  const concurrent=await Promise.all(['Option A','Option B'].map(goal=>request.patch(path+'/epics/'+epic.id,{headers:human,data:{goal,expectedRevision:epic.revision}})));
  expect(concurrent.map(response=>response.status()).sort()).toEqual([200,409]);
});

test('la fiche protège les modifications concurrentes et reste consultable en lecture seule',async ({page,request})=>{
  const task=await (await request.post(path+'/tasks',{headers:owner,data:{name:'Ticket du dialogue concurrent',description:'Version originale'}})).json();
  await page.goto('/projets/'+id+'/backlog');
  await page.getByLabel('Clé d’accès').fill(humanToken);
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await expect(page.getByText('Camille Dupont',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ticket du dialogue concurrent',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Description',exact:true})).toHaveValue('Version originale');
  await expect(await request.patch(path+'/tasks/'+task.id,{headers:agent,data:{description:'Changement de l’IA',expectedRevision:task.revision}})).toBeOK();
  await page.getByRole('textbox',{name:'Description',exact:true}).fill('Texte local à conserver');
  await page.getByRole('button',{name:'Enregistrer',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('modifiée entre-temps');
  await expect(page.getByRole('textbox',{name:'Description',exact:true})).toHaveValue('Texte local à conserver');
  await page.getByRole('button',{name:'Annuler'}).click();
  await page.getByRole('button',{name:'Ticket du dialogue concurrent',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Description',exact:true})).toHaveValue('Changement de l’IA');
  await page.getByRole('button',{name:'Annuler'}).click();

  await page.getByRole('button',{name:'Verrouiller'}).click();
  await page.getByLabel('Clé d’accès').fill(readerToken);
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await expect(page.getByText('Éloïse Martin · Lecture seule',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Nouvelle tâche'})).toHaveCount(0);
  await page.getByRole('button',{name:'Ticket du dialogue concurrent',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('textbox',{name:'Description',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Enregistrer',exact:true})).toHaveCount(0);
});
