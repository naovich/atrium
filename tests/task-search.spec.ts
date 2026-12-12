import { expect,test,type Page } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};
type Made={id:string;code:string};

async function signIn(page:Page){
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
}

test('AT-266 : on retrouve un ticket par son code ou des mots-clés, titre en premier, sur Tâches et Backlog',async({request,page})=>{
  const create=async(suffix:string,data:object)=>{
    const r=await request.post('/api/projects'+suffix,{headers:auth,data});
    expect(r.status()).toBe(201);return (await r.json()) as Made;
  };
  const p=await create('',{name:'Projet recherche',description:'Recherche de tickets'});
  const menus=await create('/'+p.id+'/epics',{name:'Menus',goal:'Les menus',priority:'high'});
  const other=await create('/'+p.id+'/epics',{name:'Épique sans rapport',goal:'Autre chose',priority:'normal'});
  const task=(data:object)=>create('/'+p.id+'/tasks',{criteria:'Vérification',...data});
  await task({name:'Corriger le tri',description:'Le menu s’ouvre mal',status:'todo',epicId:menus.id});
  await task({name:'Afficher le menu contextuel',status:'todo',epicId:menus.id});
  await task({name:'Menus déroulants',status:'doing',epicId:menus.id});
  await task({name:'Idée de menu clavier',status:'backlog',epicId:menus.id});
  await task({name:'Rien à voir',status:'todo',epicId:other.id});
  const event=await task({name:'Événement GitHub reçu',status:'done',evidence:'Test',epicId:other.id});

  await page.goto('/projets/'+p.id+'/taches');
  await signIn(page);
  const search=page.getByRole('searchbox',{name:'Rechercher un ticket'});
  const todo=page.getByRole('region',{name:'À faire'});
  await expect(todo.locator('.task-title')).toHaveCount(3);

  // A whole title word comes before a word found only in the description; every column is filtered.
  await search.fill('menu');
  await expect(todo.locator('.task-title')).toHaveText(['Afficher le menu contextuel','Corriger le tri']);
  await expect(todo.locator('.column-tools .badge')).toHaveText('2 / 3');
  await expect(page.getByRole('region',{name:'En cours'}).locator('.task-title')).toHaveText(['Menus déroulants']);
  await expect(page.getByRole('region',{name:'Terminé'}).getByText('Aucun ticket trouvé.')).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:'tickets trouvés'})).toHaveText('3 tickets trouvés');
  await expect(todo.locator('mark').first()).toHaveText('menu');
  await expect(page).toHaveURL(/\?q=menu$/);

  // Matches in the hidden backlog are pointed out.
  await page.getByRole('button',{name:'1 au backlog : afficher le backlog'}).click();
  await expect(page.getByRole('region',{name:'Backlog'}).locator('.task-title')).toHaveText(['Idée de menu clavier']);

  // The search survives a reload; Échap clears it.
  await page.reload();
  await signIn(page);
  await expect(search).toHaveValue('menu');
  await expect(todo.locator('.task-title')).toHaveCount(2);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(todo.locator('.task-title')).toHaveCount(3);
  await expect(page).toHaveURL(/\/taches$/);

  // Accents and case do not matter; too short a query filters nothing.
  await search.fill('EVENEMENT recu');
  await expect(page.getByRole('region',{name:'Terminé'}).locator('.task-title')).toHaveText(['Événement GitHub reçu']);
  await expect(todo.locator('.task-title')).toHaveCount(0);
  await search.fill('e');
  await expect(page.getByText('Tape au moins 2 caractères, ou un numéro de ticket.')).toBeVisible();
  await expect(todo.locator('.task-title')).toHaveCount(3);

  // The code, with or without its dash, finds the ticket, and Entrée opens it.
  await search.fill(event.code.replace('-','').toLowerCase());
  await expect(page.getByRole('region',{name:'Terminé'}).locator('.task-title')).toHaveText(['Événement GitHub reçu']);
  await search.press('Enter');
  await expect(page.getByRole('dialog').getByRole('textbox',{name:'Titre'})).toHaveValue('Événement GitHub reçu');
  await page.getByRole('dialog').getByRole('button',{name:'Annuler'}).click();

  // « / » puts the cursor in the field.
  await search.fill('menu');
  await page.locator('h1').click();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();

  // The search follows to the Backlog page: epics without a match are hidden, ideas are opened, no reordering.
  await page.getByRole('link',{name:'Backlog'}).click();
  await expect(page).toHaveURL(/\/backlog\?q=menu$/);
  await expect(search).toHaveValue('menu');
  await expect(page.getByText('Épique sans rapport')).toHaveCount(0);
  const epic=page.locator('details.epic').filter({hasText:'Menus'});
  await expect(epic.locator('.task-list').first().locator('.task-title')).toHaveText(['Afficher le menu contextuel','Menus déroulants','Corriger le tri']);
  await expect(epic.locator('.backlog-ideas .task-title')).toBeVisible();
  await expect(epic.locator('.backlog-ideas .task-title')).toHaveText('Idée de menu clavier');
  await expect(page.getByRole('button',{name:/^Monter /})).toHaveCount(0);
  await search.fill('zzzz');
  await expect(page.getByRole('status').filter({hasText:'Aucun ticket'})).toHaveText('Aucun ticket ne correspond à « zzzz ».');
  await search.press('Escape');
  await expect(page.getByText('Épique sans rapport')).toBeVisible();
  await expect(page.getByRole('button',{name:/^Monter /}).first()).toBeVisible();
});
