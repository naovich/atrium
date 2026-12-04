import { expect, test } from '@playwright/test';

const auth = { Authorization:'Bearer atrium-pilot-test-key-not-production' };

test('corriger une note, reprendre un projet et exporter ses preuves', async ({page,request})=>{
  const make=await request.post('/api/projects',{headers:auth,data:{name:'Étude de reprise',description:'Reprise sur preuves.'}});
  expect(make.status()).toBe(201);
  const {id}=await make.json() as {id:string};
  const base='/api/projects/'+id;
  const task=await request.post(base+'/tasks',{headers:auth,data:{name:'Valider le prototype',status:'done',criteria:'Un test suffit',evidence:'https://example.test/test\nhttps://exemple:factice@example.test/ignorer'}});
  expect(task.status()).toBe(201);
  const note=await request.post(base+'/memory',{headers:auth,data:{kind:'decision',title:'Choix initial',notes:'Ancien contexte',source:'Origine initiale',author:'Nadhoir'}});
  expect(note.status()).toBe(201);
  const {id:noteId}=await note.json() as {id:string};
  await page.goto('/projets/'+id+'/memoire');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:'Corriger la note'}).click();
  await page.getByLabel('Titre',{exact:true}).fill('Choix corrigé');
  await page.getByLabel('Contexte ou raison').fill('Nouveau contexte');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(page.getByRole('heading',{name:'Choix corrigé'})).toBeVisible();
  await page.getByText('Historique des corrections',{exact:true}).click();
  await expect(page.getByText('Ancien contexte')).toBeVisible();
  await expect(page.getByText('Correction par Clé propriétaire',{exact:false})).toBeVisible();
  const stale=await request.patch(base+'/memory/'+noteId,{headers:auth,data:{expectedRevision:1,title:'Correction obsolète'}});
  expect(stale.status()).toBe(409);

  await page.getByRole('link',{name:'Fiche projet'}).click();
  await page.getByRole('button',{name:'Compte rendu',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Résultats validés (1)'})).toBeVisible();
  await expect(page.getByRole('link',{name:'https://example.test/test'})).toHaveAttribute('href','https://example.test/test');
  await expect(page.getByText(/https:\/\/exemple:factice@example.test\/ignorer/)).toBeVisible();
  await expect(page.getByRole('link',{name:/exemple:factice/})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:/Notes et décisions/})).toBeVisible();
  await page.getByRole('link',{name:/Valider le prototype/}).click();
  await expect(page.getByRole('article',{name:'Valider le prototype'})).toBeFocused();
  await page.getByRole('link',{name:'Fiche projet'}).click();

  const downloaded=page.waitForEvent('download');
  await page.getByRole('button',{name:'Exporter en JSON'}).click();
  const dl=await downloaded;
  expect(dl.suggestedFilename()).toBe('atrium-'+id+'.json');
  const stream=await dl.createReadStream();
  let exported='';
  for await(const chunk of stream)exported+=chunk.toString();
  expect(JSON.parse(exported)).toMatchObject({schemaVersion:1,project:{id},memory:[{title:'Choix corrigé',author:'Nadhoir'}]});

  await page.getByRole('link',{name:'Retour aux projets'}).click();
  await page.getByRole('button',{name:'Compte rendu du portefeuille'}).click();
  await page.getByText('Étude de reprise · 1 terminé(s), 0 bloqué(s), 0 décision(s) attendue(s)').click();
  await expect(page.getByRole('link',{name:'Ouvrir Étude de reprise'})).toBeVisible();

  const reader={Authorization:'Bearer atrium-test-assistant-reader-token-123'};
  const editor={Authorization:'Bearer atrium-test-assistant-editor-token-123'};
  const permitted='/api/projects/7bdf375d-58c5-476b-ae95-7c4c117cd4bb';
  expect((await request.get(base+'/export',{headers:reader})).status()).toBe(404);
  expect((await request.get(base+'/memory/'+noteId+'/history',{headers:reader})).status()).toBe(404);
  expect((await request.get(permitted+'/export',{headers:reader})).status()).toBe(200);
  expect((await request.get('/api/projects/report')).status()).toBe(401);
  const scoped=await request.get('/api/projects/report',{headers:reader});
  expect(scoped.status()).toBe(200);
  expect(await scoped.json()).toMatchObject({projects:[{project:'Projet de test pour assistants'}]});
  const inserted=await request.post(permitted+'/memory',{headers:editor,data:{kind:'finding',title:'État initial',notes:'Observation à vérifier',author:'libellé non fiable'}});
  expect(inserted.status()).toBe(201);
  const insertedId=(await inserted.json()).id;
  const denied=await request.patch(permitted+'/memory/'+insertedId,{headers:reader,data:{expectedRevision:1,title:'Refusé'}});
  expect(denied.status()).toBe(403);
  const updated=await request.patch(permitted+'/memory/'+insertedId,{headers:editor,data:{expectedRevision:1,title:'État corrigé'}});
  expect(await updated.json()).toMatchObject({title:'État corrigé',author:'Alix (test)',revision:2});
  const history=await request.get(permitted+'/memory/'+insertedId+'/history',{headers:reader});
  expect(await history.json()).toMatchObject({entries:[{editor:'Alix (test)',source:'assistant',prior:{title:'État initial'}}]});
  const archive=await request.post(permitted+'/reports',{headers:editor,data:{title:'Instantané de reprise'}});
  expect(archive.status()).toBe(201);
  const archiveId=(await archive.json()).id;
  expect((await request.post(permitted+'/reports',{headers:reader,data:{title:'Interdit'}})).status()).toBe(403);
  const frozen=await request.get(permitted+'/reports/'+archiveId,{headers:reader});
  expect(await frozen.json()).toMatchObject({title:'Instantané de reprise',author:'Alix (test)',report:{project:'Projet de test pour assistants',parent:null,children:[],notes:expect.arrayContaining([expect.objectContaining({title:'État corrigé'})])}});
  expect((await request.get(base+'/reports/'+archiveId,{headers:auth})).status()).toBe(404);
  const listing=await request.get(permitted+'/reports',{headers:reader});
  expect(await listing.json()).toMatchObject({entries:[expect.objectContaining({title:'Instantané de reprise'})]});

});
