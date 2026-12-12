import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};
type Made={id:string;code:string;revision:string;createdAt:string;statusChangedAt:string};

test('« En cours » et « Terminé » montrent d’abord le dernier ticket entré, avec une flèche par colonne et les dates dans la fiche',async({request,page})=>{
  const create=async(suffix:string,data:object)=>{
    const r=await request.post('/api/projects'+suffix,{headers:auth,data});
    expect(r.status()).toBe(201);return (await r.json()) as Made;
  };
  const p=await create('',{name:'Projet récence',description:'Tri par entrée en phase'});
  const base='/api/projects/'+p.id+'/tasks/';
  const patch=async(t:{id:string},data:object)=>{
    const r=await request.patch(base+t.id,{headers:auth,data});
    expect(r.status()).toBe(200);return (await r.json()) as Made;
  };
  const made:Record<string,Made>={};
  for(const name of ['Alpha','Bravo','Charlie'])made[name]=await create('/'+p.id+'/tasks',{name,status:'todo',criteria:'Vérification',evidence:'Test'});
  expect(made.Alpha.statusChangedAt).toBe(made.Alpha.createdAt);
  // Entered « En cours » in the order Bravo, Alpha, Charlie: creation order does not count.
  for(const name of ['Bravo','Alpha','Charlie']){made[name]=await patch(made[name],{status:'doing'});await new Promise(r=>setTimeout(r,15));}
  expect(Date.parse(made.Bravo.statusChangedAt)).toBeGreaterThan(Date.parse(made.Bravo.createdAt));
  // Editing something else keeps the date the ticket entered its phase.
  const renamed=await patch(made.Bravo,{name:'Bravo',nextAction:'Relire',priority:'high'});
  expect(renamed.statusChangedAt).toBe(made.Bravo.statusChangedAt);
  const {task:read}=await (await request.get(base+made.Bravo.id,{headers:auth})).json() as {task:Made};
  expect(read.statusChangedAt).toBe(made.Bravo.statusChangedAt);

  await page.goto('/projets/'+p.id+'/taches');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const doing=page.getByRole('region',{name:'En cours'});
  await expect(doing.locator('.task-title')).toHaveText(['Charlie','Alpha','Bravo']);
  await expect(page.getByRole('region',{name:'À faire'}).getByRole('button',{name:/Inverser l’ordre/})).toHaveCount(0);

  // The arrow flips this column only, and the choice survives a reload.
  await doing.getByRole('button',{name:'En cours : Plus récents en haut. Inverser l’ordre'}).click();
  await expect(doing.locator('.task-title')).toHaveText(['Bravo','Alpha','Charlie']);
  await expect(page.getByRole('region',{name:'Terminé'}).getByRole('button',{name:'Terminé : Plus récents en haut. Inverser l’ordre'})).toBeVisible();
  await page.reload();
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await expect(doing.locator('.task-title')).toHaveText(['Bravo','Alpha','Charlie']);
  await doing.getByRole('button',{name:'En cours : Plus anciens en haut. Inverser l’ordre'}).click();
  await expect(doing.locator('.task-title')).toHaveText(['Charlie','Alpha','Bravo']);

  // A ticket moved to « Terminé » lands at the top.
  await page.getByLabel('Déplacer Alpha').selectOption('done');
  await page.getByLabel('Déplacer Bravo').selectOption('done');
  await expect(page.getByRole('region',{name:'Terminé'}).locator('.task-title')).toHaveText(['Bravo','Alpha']);

  // The ticket detail shows both dates to the minute.
  const {task:fresh}=await (await request.get(base+made.Bravo.id,{headers:auth})).json() as {task:Made};
  const minute=(iso:string)=>{const d=new Date(iso);return d.toLocaleDateString('fr-FR')+' à '+d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});};
  await page.getByRole('button',{name:'Bravo',exact:true}).click();
  await expect(page.getByLabel('Dates du ticket')).toHaveText('Créé le '+minute(fresh.createdAt)+' · Dans « Terminé » depuis le '+minute(fresh.statusChangedAt));
  await expect(page.getByLabel('Dates du ticket')).toHaveText(/^Créé le \d{2}\/\d{2}\/\d{4} à \d{2}:\d{2} · Dans « Terminé » depuis le \d{2}\/\d{2}\/\d{4} à \d{2}:\d{2}$/);
});
