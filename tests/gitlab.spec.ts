import { expect, test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

test('lier le même chemin GitHub et GitLab sans confondre les dépôts',async ({page,request})=>{
  const response=await request.post('/api/projects',{headers:auth,data:{name:'Projet Git multi-fournisseur',description:'Dépôts de test fictifs.'}});
  expect(response.status()).toBe(201);
  const {id}=await response.json();
  const link='/api/projects/'+id+'/github';
  expect((await request.post(link,{headers:auth,data:{name:'demo/atlas'}})).status()).toBe(201);
  expect((await request.post(link,{headers:auth,data:{name:'https://example.test/a/b',provider:'gitlab'}})).status()).toBe(400);
  expect((await request.post(link,{headers:auth,data:{name:'demo/atlas',provider:'gitlab',url:'https://example.test'}})).status()).toBe(400);

  await page.goto('/projets/'+id+'/git');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByLabel('Source Git').selectOption('gitlab');
  await page.getByLabel('Dépôt (espace de noms/projet)').fill('demo/atlas');
  await page.getByRole('button',{name:'Relier le dépôt'}).click();
  const links=page.getByRole('link',{name:'demo/atlas',exact:true});
  await expect(links).toHaveCount(2);
  await expect(page.locator('a[href="https://github.com/demo/atlas"]')).toBeVisible();
  await expect(page.locator('a[href="https://gitlab.com/demo/atlas"]')).toBeVisible();
  const linked=await (await request.get(link,{headers:auth})).json();
  expect(linked.repositories).toEqual(expect.arrayContaining([
    expect.objectContaining({name:'demo/atlas',provider:'github'}),
    expect.objectContaining({name:'demo/atlas',provider:'gitlab'}),
  ]));
});
