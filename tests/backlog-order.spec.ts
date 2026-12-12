import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

test('le backlog conserve l’ordre et distingue la preuve de fin d’un épic',async({request,page})=>{
  const create=async(suffix:string,data:object)=>{
    const r=await request.post('/api/projects'+suffix,{headers:auth,data});
    expect(r.status()).toBe(201);return (await r.json()) as {id:string;code:string};
  };
  const p=await create('',{name:'Projet coordination',description:'Démonstration complète'});
  const e=await create('/'+p.id+'/epics',{name:'Préparer le lancement',criteria:'Feu vert sur le scénario de bout en bout'});
  const eEmpty=await create('/'+p.id+'/epics',{name:'Sans critère'});
  const base='/api/projects/'+p.id;
  const complete=(epic:string,data:object)=>request.patch(base+'/epics/'+epic+'/completion',{headers:auth,data});
  const tasks=async()=>((await (await request.get(base,{headers:auth})).json()).tasks) as {id:string;name:string;epicId:string|null;status:string}[];
  const items=await Promise.all([0,1].map(async index=>await create('/'+p.id+'/tasks',{name:'Volet '+index,epicId:e.id,criteria:'Vérification',evidence:'Test isolé'})));
  // Read the first order chosen by the server, regardless of parallel creation order.
  const before=await tasks();
  const first=items.find(t=>t.id===before[0].id)!;
  const second=items.find(t=>t.id===before[1].id)!;
  const other=await create('/'+p.id+'/tasks',{name:'Étape sans épic'});
  const order=(neighborId:string)=>request.patch(base+'/tasks/'+second.id+'/order',{headers:auth,data:{neighborId,direction:'up'}});
  expect((await order(other.id)).status()).toBe(409);
  expect((await complete(eEmpty.id,{closed:true,evidence:'Dossier démo'})).status()).toBe(400);
  expect((await complete(e.id,{closed:true,evidence:'Dossier démo'})).status()).toBe(409);

  async function login(){
    await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
    await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  }
  await page.goto('/projets/'+p.id+'/backlog');
  await login();
  await page.getByRole('button',{name:'Monter '+second.code}).click();
  const group=page.locator('details.epic').filter({hasText:'Préparer le lancement'});
  const titles=group.locator('.task-title');
  await expect(titles).toHaveText([before[1].name,before[0].name]);
  expect((await order(first.id)).status()).toBe(409);
  await page.reload();
  await login();
  await expect(titles).toHaveText([before[1].name,before[0].name]);
  await page.getByRole('button',{name:before[0].name,exact:true}).click();
  await page.getByRole('combobox',{name:'Epic',exact:true}).selectOption(eEmpty.id);
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(titles).toHaveText([before[1].name]);
  expect((await tasks()).find(t=>t.id===first.id)?.epicId).toBe(eEmpty.id);

  const updateStage=async(status:'done'|'todo')=>request.patch(base+'/tasks/'+second.id,{headers:auth,data:{status}});
  expect((await updateStage('done')).status()).toBe(200);
  await page.reload();await login();
  // AT-274: a fully finished epic is hidden by default.
  await expect(group).toHaveCount(0);
  await page.getByRole('group',{name:'Afficher'}).getByText('Tout',{exact:true}).click();
  await expect(group.getByText('1 / 1 terminées')).toBeVisible();
  await expect(group.getByText('Épic terminé')).toHaveCount(0);
  await group.getByRole('button',{name:'Terminer l’épic'}).click();
  await page.getByLabel('Preuve de réalisation des critères').fill('Le scénario de bout en bout est approuvé.');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(group.getByText('Épic terminé')).toBeVisible();
  await expect(group.getByText(/Le scénario de bout en bout est approuvé/)).toBeVisible();

  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  const itemName=before[1].name;
  await page.getByLabel('Déplacer '+itemName,{exact:true}).selectOption('todo');
  const moved=page.getByRole('region',{name:'À faire'}).getByRole('article',{name:itemName});
  await expect(moved).toBeVisible();
  await moved.getByText('Historique des actions').click();
  await expect(moved.getByText('Statut : Terminé → À faire')).toBeVisible();
  await expect(moved.getByText('Ticket réordonné')).toBeVisible();
  await page.getByRole('link',{name:'Backlog',exact:true}).click();
  await expect(group.getByText('Épic terminé')).toHaveCount(0);
});
