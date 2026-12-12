import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

test('la colonne « À faire » affiche d’abord les tickets les plus urgents',async({request,page})=>{
  const create=async(suffix:string,data:object)=>{
    const r=await request.post('/api/projects'+suffix,{headers:auth,data});
    expect(r.status()).toBe(201);return (await r.json()) as {id:string;code:string;revision:string};
  };
  const p=await create('',{name:'Projet urgences',description:'Tri par priorité'});
  const e=await create('/'+p.id+'/epics',{name:'Lot unique'});
  const base='/api/projects/'+p.id;
  // Created one by one so the backlog order is known: A, B, C, D, E.
  const specs:[string,string,string|null][]=[['Basse A','low',e.id],['Normale B','normal',e.id],['Haute C','high',null],['Normale D','normal',e.id],['Haute E','high',e.id]];
  const made:Record<string,{id:string;code:string}>={};
  for(const [name,priority,epicId] of specs)made[name]=await create('/'+p.id+'/tasks',{name,priority,epicId,status:'todo'});
  await create('/'+p.id+'/tasks',{name:'Basse terminée',priority:'low',epicId:e.id,status:'done',criteria:'Vérification',evidence:'Test'});
  await create('/'+p.id+'/tasks',{name:'Haute terminée',priority:'high',epicId:e.id,status:'done',criteria:'Vérification',evidence:'Test'});

  await page.goto('/projets/'+p.id+'/taches');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const todo=page.getByRole('region',{name:'À faire'}).locator('.task-title');
  await expect(todo).toHaveText(['Haute C','Haute E','Normale B','Normale D','Basse A']);
  // « Terminé » lists the latest finished ticket first (AT-264).
  await expect(page.getByRole('region',{name:'Terminé'}).locator('.task-title')).toHaveText(['Haute terminée','Basse terminée']);

  // The epic filter keeps the same order.
  await page.getByLabel('Filtrer par epic').selectOption(e.id);
  await expect(todo).toHaveText(['Haute E','Normale B','Normale D','Basse A']);
  await page.getByLabel('Filtrer par epic').selectOption('all');

  // Equal priorities follow the manual backlog order.
  await page.getByRole('link',{name:'Backlog',exact:true}).click();
  await page.getByRole('button',{name:'Monter '+made['Normale D'].code}).click();
  await expect(page.locator('details.epic').filter({hasText:'Lot unique'}).locator('.task-title')).toHaveText(['Basse A','Normale D','Normale B','Haute E']);// AT-274: done tickets hidden by default
  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  await expect(todo).toHaveText(['Haute C','Haute E','Normale D','Normale B','Basse A']);

  // Changing the priority moves the ticket at once.
  await page.getByRole('button',{name:'Basse A',exact:true}).click();
  await page.getByRole('combobox',{name:'Priorité'}).selectOption('high');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(todo).toHaveText(['Basse A','Haute C','Haute E','Normale D','Normale B']);

  // Same order on mobile with the « À faire » status filter.
  await page.setViewportSize({width:390,height:844});
  await page.getByLabel('Filtrer par statut').selectOption('todo');
  await expect(todo).toHaveText(['Basse A','Haute C','Haute E','Normale D','Normale B']);
});
