import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

test('le portefeuille filtre les projets et montre les blocages et décisions',async({request,page})=>{
  const create=async(name:string, archived=false)=>{
    const r=await request.post('/api/projects',{headers:auth,data:{name,description:'Un projet de démonstration.',nextAction:'Relire les critères',archived}});
    expect(r.status()).toBe(201); return (await r.json()).id as string;
  };
  const id=await create('Édition des ressources');
  await create('Ancienne publication',true);
  const task=await request.post('/api/projects/'+id+'/tasks',{headers:auth,data:{name:'Préparer les sources',blocked:true,needsDecision:true}});
  expect(task.status()).toBe(201);

  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const project=page.getByRole('link',{name:/Édition des ressources/});
  await expect(project).toContainText('Relire les critères');
  await expect(project).toContainText('Blocages : 1');
  await expect(project).toContainText('Décisions attendues : 1');
  const filter=page.getByLabel('Filtrer les projets');
  await filter.selectOption('archived');
  await expect(project).toHaveCount(0);
  await expect(page.getByRole('link',{name:/Ancienne publication/})).toBeVisible();
  for(const value of ['blocked','decision','active']){
    await filter.selectOption(value);
    await expect(project).toBeVisible();
    await expect(page.getByRole('link',{name:/Ancienne publication/})).toHaveCount(0);
  }
  await page.getByLabel('Rechercher un projet').fill('edition');
  await expect(project).toBeVisible();
  await page.getByLabel('Rechercher un projet').fill('aucune correspondance');
  await expect(page.getByRole('status')).toContainText('Aucun projet ne correspond');
});

test('la fiche ouvre les liens utiles sans interpréter les autres références',async({request,page})=>{
  const r=await request.post('/api/projects',{headers:auth,data:{name:'Fiche de lancement',description:'Périmètre du projet.',
    nextAction:'Valider le prototype',links:'Spécification : https://example.com/spec\nRéférence : REF-100\njavascript:alert(1)'}});
  expect(r.status()).toBe(201);
  const {id}=await r.json();
  await page.goto('/projets/'+id);
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await expect(page.getByRole('heading',{name:'Fiche de lancement'})).toBeVisible();
  await expect(page.getByText('Périmètre du projet.')).toBeVisible();
  await expect(page.getByText('Valider le prototype',{exact:true})).toBeVisible();
  const link=page.getByRole('link',{name:'https://example.com/spec'});
  await expect(link).toHaveAttribute('href','https://example.com/spec');
  await expect(link).toHaveAttribute('rel','noopener noreferrer');
  await expect(page.getByText(/REF-100/)).toBeVisible();
  await expect(page.getByRole('link',{name:/javascript/i})).toHaveCount(0);
  for(const name of ['Backlog','Tâches','Activité Git','Mémoire']){
    await expect(page.getByRole('link',{name,exact:true})).toBeVisible();
  }
});
