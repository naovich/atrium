import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

test('le backlog masque les terminés par défaut et peut n’afficher que le backlog',async({request,page})=>{
  const create=async(suffix:string,data:object)=>{
    const r=await request.post('/api/projects'+suffix,{headers:auth,data});
    expect(r.status()).toBe(201);return (await r.json()) as {id:string;code:string};
  };
  const p=await create('',{name:'Projet filtre backlog',description:'Terminés et idées'});
  const finished=await create('/'+p.id+'/epics',{name:'US livrée'});
  for(const name of ['Livré un','Livré deux'])await create('/'+p.id+'/tasks',{name,epicId:finished.id,status:'done',criteria:'OK',evidence:'CI'});
  const current=await create('/'+p.id+'/epics',{name:'US en route'});
  const first=await create('/'+p.id+'/tasks',{name:'Premier à faire',epicId:current.id});
  await create('/'+p.id+'/tasks',{name:'Fait au milieu',epicId:current.id,status:'done',criteria:'OK',evidence:'CI'});
  const second=await create('/'+p.id+'/tasks',{name:'Second en cours',epicId:current.id,status:'doing'});
  await create('/'+p.id+'/tasks',{name:'Idée à creuser',epicId:current.id,status:'backlog'});
  await create('/'+p.id+'/epics',{name:'US vide'});
  await create('/'+p.id+'/tasks',{name:'Sans épic livré',status:'done',criteria:'OK',evidence:'CI'});
  await create('/'+p.id+'/tasks',{name:'Sans épic idée',status:'backlog'});

  async function login(){
    await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
    await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  }
  await page.goto('/projets/'+p.id+'/backlog');
  await login();
  const epic=(name:string)=>page.locator('details.epic').filter({has:page.locator('summary',{hasText:name})});
  const filter=page.getByRole('group',{name:'Afficher'});

  // Default: « À faire », no finished ticket, finished epics hidden, empty epics kept.
  await expect(filter.getByRole('radio',{name:'À faire'})).toBeChecked();
  await expect(epic('US livrée')).toHaveCount(0);
  await expect(epic('US vide')).toBeVisible();
  const route=epic('US en route');
  await expect(route.getByText('1 / 3 terminées')).toBeVisible();
  await expect(route.locator('.task-list').first().locator('.task-title')).toHaveText(['Premier à faire','Second en cours']);
  await expect(page.getByText('Fait au milieu')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Sans épic idée'})).toBeVisible(); // no ticket left there, so ideas open
  await expect(page.getByText('Sans épic livré')).toHaveCount(0);
  await expect(page.getByText('Masqués par le filtre : 1 épic terminé, 1 ticket sans épic terminé')).toBeVisible();

  // Moving a ticket past a hidden one keeps the hidden ticket in place.
  await page.getByRole('button',{name:'Monter '+second.code}).click();
  await expect(route.locator('.task-list').first().locator('.task-title')).toHaveText(['Second en cours','Premier à faire']);

  // Finished tickets of one epic can be shown for that epic only.
  await route.getByRole('button',{name:'1 ticket terminé masqué · Afficher'}).click();
  await expect(route.getByText('Fait au milieu')).toBeVisible();
  await route.getByRole('button',{name:'Masquer les 1 ticket terminé'}).click();
  await expect(route.getByText('Fait au milieu')).toHaveCount(0);

  // A search tells when the filter hides results.
  await page.getByLabel('Rechercher un ticket').fill('livré');
  await expect(page.getByText('3 tickets masqués par le filtre correspondent aussi')).toBeVisible();
  await page.getByLabel('Rechercher un ticket').fill('');

  // « À classer » folds like an epic.
  const loose=page.locator('details.epic').filter({has:page.locator('summary',{hasText:'À classer'})});
  await expect(loose).toHaveAttribute('open','');
  await loose.locator('> summary').click();
  await expect(loose).not.toHaveAttribute('open','');
  await loose.locator('> summary').click();

  // « Backlog seul »: only ideas, opened.
  await filter.getByText('Backlog seul').click();
  await expect(epic('US vide')).toHaveCount(0);
  await expect(route.locator('.task-title')).toHaveText(['Idée à creuser']);
  await expect(page.getByRole('button',{name:'Sans épic idée'})).toBeVisible();
  await expect(page.getByText('Masqués par le filtre : 2 épics sans élément au backlog, 1 tâche sans épic hors backlog')).toBeVisible();

  // « Tout » shows everything, and the choice survives a reload.
  await filter.getByText('Tout',{exact:true}).click();
  await expect(epic('US livrée').locator('.task-title')).toHaveText(['Livré un','Livré deux']);
  await expect(page.getByText('Fait au milieu')).toBeVisible();
  await page.reload();await login();
  await expect(filter.getByRole('radio',{name:'Tout'})).toBeChecked();
  await expect(epic('US livrée')).toBeVisible();
  expect(first.id).toBeTruthy();
});

test('le backlog explique quand tout est terminé',async({request,page})=>{
  const r=await request.post('/api/projects',{headers:auth,data:{name:'Projet fini',description:'Tout livré'}});
  const p=(await r.json()) as {id:string};
  const e=await (await request.post('/api/projects/'+p.id+'/epics',{headers:auth,data:{name:'US close'}})).json() as {id:string};
  await request.post('/api/projects/'+p.id+'/tasks',{headers:auth,data:{name:'Seul ticket',epicId:e.id,status:'done',criteria:'OK',evidence:'CI'}});
  await page.goto('/projets/'+p.id+'/backlog');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await expect(page.getByRole('status').filter({hasText:'Tout est terminé.'})).toBeVisible();
  await page.getByRole('button',{name:'Tout afficher'}).click();
  await expect(page.getByText('Seul ticket')).toBeVisible();
});
