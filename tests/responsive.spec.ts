import { expect,test,type Page } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

async function noDocumentOverflow(page:Page){
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>innerWidth));
}

const screens=[
  {name:'téléphone étroit',width:320,height:700,touch:true},
  {name:'téléphone tactile',width:390,height:844,touch:true},
  {name:'tablette',width:834,height:1112,touch:true},
  {name:'bureau',width:1440,height:940,touch:false},
];

for(const screen of screens)test.describe(screen.name,()=>{
  test.use({viewport:{width:screen.width,height:screen.height},hasTouch:screen.touch});
  test('navigation, tableau et formulaire restent utilisables sans débordement',async({page,request})=>{
    const name='Projet écran '+screen.width+' '+('Titre'.repeat(16));
    const task='Tâche tactile '+screen.width;
    const project=await request.post('/api/projects',{headers:auth,data:{name,description:'Description longue : '+('Texte'.repeat(36)),
      nextAction:'Documentation '+('Référence'.repeat(14))}});
    expect(project.status()).toBe(201);
    const {id}=await project.json() as {id:string};
    const created=await request.post('/api/projects/'+id+'/tasks',{headers:auth,data:{name:task,description:'Détail '+('Information'.repeat(14))}});
    expect(created.status()).toBe(201);
    const epic=await request.post('/api/projects/'+id+'/epics',{headers:auth,data:{name:'Epic séparé'}});
    expect(epic.status()).toBe(201);
    const {id:epicId}=await epic.json() as {id:string};
    await page.goto('/');
    await expect(page.getByLabel('Clé d’accès')).toBeVisible();
    await noDocumentOverflow(page);
    await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
    await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
    await expect(page.getByRole('heading',{name:'Portefeuille de projets'})).toBeVisible();
    await noDocumentOverflow(page);
    await page.getByRole('link',{name:new RegExp('Projet écran '+screen.width)}).click();
    await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
    await noDocumentOverflow(page);

    const nav=page.getByRole('navigation',{name:'Navigation principale'}),menu=page.getByRole('button',{name:'Menu',exact:true});
    const tasks=nav.getByRole('link',{name:'Tâches',exact:true});
    if(screen.width<=700){
      await expect(menu).toHaveAttribute('aria-expanded','false');
      await expect(nav).toBeHidden();
      await menu.click();
      await expect(menu).toHaveAttribute('aria-expanded','true');
      await tasks.focus();
      await page.keyboard.press('Escape');
      await expect(menu).toBeFocused();
      await expect(nav).toBeHidden();
      await menu.click();
    }else{
      await expect(menu).toBeHidden();
      await expect(nav).toBeVisible();
      const bounds=await page.getByRole('main').boundingBox();
      expect(bounds?.x).toBe(screen.width>900?215:0);
    }
    await tasks.click();
    await expect(page.getByRole('heading',{name:'Tâches',exact:true})).toBeVisible();
    if(screen.width<=700)await expect(menu).toHaveAttribute('aria-expanded','false');
    await noDocumentOverflow(page);
    await page.getByRole('combobox',{name:'Déplacer '+task}).selectOption('doing');
    await expect(page.getByRole('region',{name:'En cours',exact:true}).getByRole('button',{name:task})).toBeVisible();
    const statusFilter=page.getByRole('combobox',{name:'Filtrer par statut'});
    const todo=page.getByRole('region',{name:'À faire',exact:true}),doing=page.getByRole('region',{name:'En cours',exact:true});
    if(screen.width<=700){
      await expect(statusFilter).toHaveValue('all');
      await expect(statusFilter.locator('option')).toHaveText(['Tous les tickets','À faire','En cours','En revue IA','Terminé']);
      await statusFilter.selectOption('doing');
      await expect(doing.getByRole('button',{name:task})).toBeVisible();
      await expect(todo).toBeHidden();
      await expect(page.getByRole('region',{name:'Terminé',exact:true})).toBeHidden();
      const epicFilter=page.getByRole('combobox',{name:'Filtrer par epic'});
      await epicFilter.selectOption(epicId);
      await expect(doing.getByRole('status')).toHaveText('Aucun ticket avec ces filtres.');
      await expect(doing.getByRole('button',{name:task})).toBeHidden();
      await epicFilter.selectOption('all');
      await statusFilter.selectOption('todo');
      await expect(todo.getByRole('status')).toHaveText('Aucun ticket avec ces filtres.');
      await expect(doing).toBeHidden();
      await page.setViewportSize({width:834,height:1112});
      await expect(statusFilter).toBeHidden();
      await expect(doing.getByRole('button',{name:task})).toBeVisible();
      await expect(todo).toBeVisible();
      await page.setViewportSize({width:screen.width,height:screen.height});
      await statusFilter.selectOption('all');
    }else{
      await expect(statusFilter).toBeHidden();
    }
    await expect(todo).toBeVisible();
    await expect(doing.getByRole('button',{name:task})).toBeVisible();
    await noDocumentOverflow(page);
    await page.getByRole('button',{name:/Nouvelle tâche/}).click();
    const dialog=page.getByRole('dialog');
    await expect(dialog.getByLabel('Titre de la tâche')).toBeFocused();
    await expect(dialog.getByRole('button',{name:'Enregistrer'})).toBeVisible();
    const rect=await dialog.boundingBox();
    expect(rect).not.toBeNull();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.x+rect!.width).toBeLessThanOrEqual(screen.width);
    await dialog.getByRole('button',{name:'Annuler'}).click();
    await page.getByRole('link',{name:'Retour aux projets'}).click();
    await expect(page.getByRole('heading',{name:'Portefeuille de projets'})).toBeVisible();
    await noDocumentOverflow(page);
  });
});
