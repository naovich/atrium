import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};

test('le shell se navigue au clavier et signale chargement, erreur et absence de résultats',async({request,page})=>{
  const r=await request.post('/api/projects',{headers:auth,data:{name:'Projet accessible',description:'Démonstration'}});
  expect(r.status()).toBe(201);
  const {id}=await r.json();

  await page.goto('/');
  const skip=page.getByRole('link',{name:'Aller au contenu'});
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  const main=page.getByRole('main');
  await expect(main).toBeFocused();

  await page.getByLabel('Clé d’accès').fill('incorrecte');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading',{name:'Portefeuille de projets'})).toBeVisible();

  const newProject=page.getByRole('button',{name:/Ajouter un projet/});
  await newProject.focus();
  await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Nouveau projet'});
  await expect(dialog.getByLabel('Nom du projet')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(newProject).toBeFocused();

  let release=()=>{};
  const wait=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/projects/'+id,async route=>{await wait;await route.continue();});
  try {
    await page.getByRole('link',{name:/Projet accessible/}).press('Enter');
    await expect(main).toBeFocused();
    await expect(main).toHaveAttribute('aria-busy','true');
    await expect(page.getByRole('status')).toContainText('Chargement');
  }finally{release();}
  await expect(page.getByRole('heading',{name:'Projet accessible'})).toBeVisible();
  await expect(main).toHaveAttribute('aria-busy','false');
  await page.getByRole('link',{name:'Mémoire',exact:true}).press('Enter');
  await expect(main).toBeFocused();
  await expect(page.getByText('Aucune note pour ce projet.')).toBeVisible();
});

test('les couleurs de texte, actions, badges et focus passent le contraste dans les deux thèmes',async({page})=>{
  await page.goto('/');
  for(const [switchTo,mode] of [['Thème clair','light'],['Thème sombre','dark']]){
    await page.getByRole('button',{name:switchTo}).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme',mode);
    const ratios=await page.evaluate(()=>{
      const style=getComputedStyle(document.documentElement);
      const luminance=(token:string)=>{
        const value=style.getPropertyValue('--ui-'+token).trim().slice(1);
        const rgb=(value.length===3?[...value].map(c=>c+c):value.match(/../g)??[]).map(hex=>{
          const x=parseInt(hex,16)/255;
          return x<=0.04045?x/12.92:Math.pow((x+0.055)/1.055,2.4);
        });
        return 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2];
      };
      return [['text','surface'],['text-muted','surface'],['text-muted','surface-raised'],['on-accent','accent'],
        ['danger','danger-bg'],['warning','warning-bg'],['review','review-bg'],['success','success-bg'],
        ['focus','surface'],['focus','surface-raised']].map(([fg,bg],i)=>{
          const a=luminance(fg),b=luminance(bg);
          return {fg,bg,ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05),threshold:i>=8?3:4.5};
        });
    });
    for(const {fg,bg,ratio,threshold} of ratios)expect(ratio,`${mode} ${fg}/${bg}`).toBeGreaterThanOrEqual(threshold);
  }
});
