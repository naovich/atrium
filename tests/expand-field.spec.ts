import { expect,test,type Page } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

async function open(page:Page,path:string){
  await page.goto(path);
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
}

test('un champ texte s’ouvre en grand, s’enregistre directement et rien ne se perd sans confirmation',async({request,page})=>{
  const p=await (await request.post('/api/projects',{headers:auth,data:{name:'Projet grande fenêtre',description:'AT-292'}})).json() as {id:string};
  const t=await (await request.post('/api/projects/'+p.id+'/tasks',{headers:auth,data:{name:'Ticket à rédiger',description:'Ligne 1',status:'todo'}})).json() as {id:string};
  await open(page,'/projets/'+p.id+'/taches');
  await page.getByRole('button',{name:'Ticket à rédiger',exact:true}).click();
  const ticket=page.getByRole('dialog',{name:'Modifier la tâche'});
  await expect(ticket).toBeVisible();

  // Every text field of the ticket has the button (title, description, criteria, evidence, version, next action, assignee, 5 phase instructions).
  await expect(ticket.locator('.expand-button')).toHaveCount(12);

  // Open the description: current text, focused.
  await ticket.locator('.expandable').filter({has:page.getByRole('textbox',{name:'Description'})}).getByRole('button',{name:'Agrandir ce champ'}).click();
  const big=page.getByRole('dialog',{name:'Description'});
  await expect(big).toBeVisible();
  const area=big.getByRole('textbox',{name:'Description'});
  await expect(area).toHaveValue('Ligne 1');
  await expect(area).toBeFocused();
  const box=await big.boundingBox();
  expect(box!.width).toBeGreaterThan(page.viewportSize()!.width*0.85);

  // Changes + Échap: a confirmation; refusing keeps the window and the text.
  await area.fill('Ligne 1\nLigne 2');
  let asked='';
  page.once('dialog',d=>{asked=d.message();void d.dismiss();});
  await page.keyboard.press('Escape');
  expect(asked).toContain('pas enregistrées');
  await expect(big).toBeVisible();
  await expect(area).toHaveValue('Ligne 1\nLigne 2');

  // Ctrl+Entrée saves the ticket at once; the ticket window stays open with the text.
  await area.press('Control+Enter');
  await expect(big).toBeHidden();
  await expect(ticket).toBeVisible();
  await expect(ticket.getByRole('textbox',{name:'Description'})).toHaveValue('Ligne 1\nLigne 2');
  const saved=await (await request.get('/api/projects/'+p.id+'/tasks/'+t.id,{headers:auth})).json() as {task:{description:string}};
  expect(saved.task.description).toBe('Ligne 1\nLigne 2');

  // Nothing changed since the save: closing needs no confirmation.
  await ticket.getByRole('button',{name:'Annuler'}).click();
  await expect(ticket).toBeHidden();

  // A single-line field: the Enregistrer button saves, line breaks become spaces.
  await page.getByRole('button',{name:'Ticket à rédiger',exact:true}).click();
  await ticket.locator('.expandable').filter({has:page.getByRole('textbox',{name:'Titre de la tâche'})}).getByRole('button',{name:'Agrandir ce champ'}).click();
  const title=page.getByRole('dialog',{name:'Titre de la tâche'});
  await title.getByRole('textbox').fill('Ticket rédigé en grand');
  await title.getByRole('button',{name:'Enregistrer'}).click();
  await expect(title).toBeHidden();
  await expect(ticket.getByRole('textbox',{name:'Titre de la tâche'})).toHaveValue('Ticket rédigé en grand');
  await expect(page.locator('.task-title',{hasText:'Ticket rédigé en grand'})).toBeVisible();

  // Unsaved change in the ticket form: ×, Annuler, Échap and a click beside it ask first.
  await ticket.getByRole('textbox',{name:'Prochaine action'}).fill('Relire');
  for(const close of [
    ()=>ticket.getByRole('button',{name:'Fermer',exact:true}).click(),
    ()=>ticket.getByRole('button',{name:'Annuler'}).click(),
    ()=>page.keyboard.press('Escape'),
    ()=>page.mouse.click(5,5),
  ]){
    asked='';
    page.once('dialog',d=>{asked=d.message();void d.dismiss();});
    await close();
    await expect.poll(()=>asked).toContain('pas enregistrées');
    await expect(ticket).toBeVisible();
  }
  page.once('dialog',d=>void d.accept());
  await ticket.getByRole('button',{name:'Annuler'}).click();
  await expect(ticket).toBeHidden();
  const after=await (await request.get('/api/projects/'+p.id+'/tasks/'+t.id,{headers:auth})).json() as {task:{nextAction:string}};
  expect(after.task.nextAction).toBe('');
});

test('la grande fenêtre existe aussi pour le projet et l’epic, et passe en plein écran sur mobile',async({request,page})=>{
  const p=await (await request.post('/api/projects',{headers:auth,data:{name:'Projet mobile',description:'Description du projet'}})).json() as {id:string};
  await request.post('/api/projects/'+p.id+'/epics',{headers:auth,data:{name:'Epic à écrire',goal:'But'}});
  await page.setViewportSize({width:390,height:844});
  await open(page,'/projets/'+p.id);
  await page.getByRole('button',{name:'Modifier le projet'}).click();
  const project=page.getByRole('dialog',{name:'Modifier le projet'});
  await project.locator('.expandable').filter({has:page.getByRole('textbox',{name:'Description globale'})}).getByRole('button',{name:'Agrandir ce champ'}).click();
  const big=page.getByRole('dialog',{name:'Description globale'});
  await expect(big.getByRole('textbox')).toHaveValue('Description du projet');
  const box=await big.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(389);
  expect(box!.height).toBeGreaterThanOrEqual(840);
  await big.getByRole('button',{name:'Annuler'}).click();
  await expect(big).toBeHidden();
  await project.getByRole('button',{name:'Annuler'}).click();
  await expect(project).toBeHidden();

  await page.setViewportSize({width:1280,height:800});
  await page.getByRole('link',{name:'Backlog',exact:true}).click();
  await page.getByRole('button',{name:'Modifier l’epic'}).click();
  const epic=page.getByRole('dialog',{name:'Modifier l’epic'});
  await expect(epic.getByRole('button',{name:'Agrandir ce champ'})).toHaveCount(3);
});
