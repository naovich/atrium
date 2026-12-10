import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

test('un élément au backlog reste distinct des tickets engagés, y compris une US entière',async({request,page})=>{
  const create=async(suffix:string,data:object)=>{
    const r=await request.post('/api/projects'+suffix,{headers:auth,data});
    expect(r.status()).toBe(201);return (await r.json()) as {id:string;code:string;status:string;stage:string};
  };
  const p=await create('',{name:'Projet backlog',description:'Idées et tickets'});
  const base='/api/projects/'+p.id;
  const read=async()=>(await (await request.get(base,{headers:auth})).json()) as {epics:{id:string;stage:string;closedAt:string|null}[];tasks:{id:string;status:string}[]};

  // A whole user story kept for later: its tasks default to the backlog.
  const story=await create('/'+p.id+'/epics',{name:'US plus tard',stage:'backlog',criteria:'Validée'});
  expect(story.stage).toBe('backlog');
  const idea=await create('/'+p.id+'/tasks',{name:'Idée de raccourcis',epicId:story.id});
  expect(idea.status).toBe('backlog');
  expect(idea.code).toMatch(/^AT-\d+$/);

  // Taking a task on as a ticket takes its user story on too.
  expect((await request.patch(base+'/tasks/'+idea.id,{headers:auth,data:{status:'todo'}})).status()).toBe(200);
  expect((await read()).epics.find(e=>e.id===story.id)?.stage).toBe('active');
  // A user story with an engaged ticket cannot go back to the backlog.
  expect((await request.patch(base+'/epics/'+story.id,{headers:auth,data:{stage:'backlog'}})).status()).toBe(409);
  expect((await request.patch(base+'/tasks/'+idea.id,{headers:auth,data:{status:'backlog'}})).status()).toBe(200);
  expect((await request.patch(base+'/epics/'+story.id,{headers:auth,data:{stage:'backlog'}})).status()).toBe(200);

  // Backlog ideas do not hold back the closure of an epic, nor reopen it.
  const active=await create('/'+p.id+'/epics',{name:'US engagée',criteria:'Livrée'});
  const ticket=await create('/'+p.id+'/tasks',{name:'Ticket livré',epicId:active.id,status:'done',criteria:'OK',evidence:'CI verte'});
  await create('/'+p.id+'/tasks',{name:'Variante à creuser',epicId:active.id,status:'backlog'});
  expect(ticket.status).toBe('done');
  expect((await request.patch(base+'/epics/'+active.id+'/completion',{headers:auth,data:{closed:true,evidence:'Démo validée'}})).status()).toBe(200);
  await create('/'+p.id+'/tasks',{name:'Autre idée',epicId:active.id,status:'backlog'});
  expect((await read()).epics.find(e=>e.id===active.id)?.closedAt).not.toBeNull();

  async function login(){
    await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
    await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  }
  await page.goto('/projets/'+p.id+'/backlog');
  await login();
  const later=page.locator('details.epic').filter({hasText:'US plus tard'});
  await expect(later.getByText('US au backlog')).toBeVisible();
  const engaged=page.locator('details.epic').filter({hasText:'US engagée'});
  await expect(engaged.getByText('1 / 1 terminées')).toBeVisible();
  await expect(engaged.getByText('Au backlog, pas encore pris en ticket (2)')).toBeVisible();

  // The board hides the backlog until asked.
  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  await expect(page.getByRole('region',{name:'Backlog',exact:true})).toHaveCount(0);
  await page.getByLabel('Afficher le backlog').check();
  await expect(page.getByRole('region',{name:'Backlog',exact:true}).getByRole('article')).toHaveCount(3);

  // Taking an idea on from the backlog view.
  await page.getByRole('link',{name:'Backlog',exact:true}).click();
  await later.getByRole('article',{name:'Idée de raccourcis'}).getByRole('button',{name:'Prendre en ticket'}).click();
  await expect(later.getByText('US au backlog')).toHaveCount(0);
  expect((await read()).tasks.find(t=>t.id===idea.id)?.status).toBe('todo');

  await page.getByRole('link',{name:'Fiche projet',exact:true}).click();
  await expect(page.locator('.metrics')).toContainText('Au backlog2');
  await expect(page.locator('.metrics')).toContainText('1 / 2');
});
