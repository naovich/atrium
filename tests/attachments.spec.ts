import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const projectId='8bd9b69e-af11-4667-90b6-7042e67ceaae';
const path='/api/projects/'+projectId;
const owner={Authorization:'Bearer atrium-pilot-test-key-not-production'};
const human={Authorization:'Bearer atrium-test-human-editor-token-123'};
const reader={Authorization:'Bearer atrium-test-human-reader-token-123'};
const agent={Authorization:'Bearer atrium-test-human-project-agent-123'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
const raw=(headers:Record<string,string>,data:Buffer,type='image/png')=>({headers:{...headers,'Content-Type':type},data});

test('images jointes : droits, formats, limites et historique',async ({request})=>{
  const task=await (await request.post(path+'/tasks',{headers:human,data:{name:'Ticket illustré'}})).json();
  const taskPath=path+'/tasks/'+task.id+'/attachments';

  expect((await request.post(taskPath+'?name=lecteur.png',raw(reader,png))).status()).toBe(403);
  expect((await request.post(taskPath,raw(human,Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),'image/svg+xml'))).status()).toBe(415);
  expect((await request.post(taskPath,raw(human,Buffer.concat([png,Buffer.alloc(5*1024*1024)])))).status()).toBe(413);

  const added=await request.post(taskPath+'?name='+encodeURIComponent('capture écran.png'),raw(human,png));
  expect(added.status()).toBe(201);
  const image=await added.json();
  expect(image).toMatchObject({taskId:task.id,reviewId:null,name:'capture écran.png',contentType:'image/png',size:png.length,author:'Camille Dupont'});
  expect(image.data).toBeUndefined();

  // Un assistant ajoute et lit les images du ticket.
  const byAgent=await request.post(taskPath+'?name=agent.png',raw(agent,png));
  expect(byAgent.status()).toBe(201);
  expect(await byAgent.json()).toMatchObject({author:'IA (test nominatif)',source:'assistant'});
  const read=await request.get(path+'/attachments/'+image.id,{headers:agent});
  expect(read.status()).toBe(200);
  expect(read.headers()['content-type']).toBe('image/png');
  expect(read.headers()['x-content-type-options']).toBe('nosniff');
  expect(Buffer.from(await read.body()).equals(png)).toBe(true);
  expect((await request.get(path+'/attachments/'+image.id)).status()).toBe(401);

  // La revue humaine reçoit des captures, jamais d'une IA.
  const review=await (await request.post(path+'/tasks/'+task.id+'/reviews',{headers:human,data:{reviewer:'Camille',version:'v1',verdict:'changes',notes:'Le bouton déborde.'}})).json();
  const reviewPath=path+'/reviews/'+review.id+'/attachments';
  expect((await request.post(reviewPath,raw(agent,png))).status()).toBe(403);
  const reviewImage=await (await request.post(reviewPath+'?name=revue.png',raw(human,png))).json();
  expect(reviewImage).toMatchObject({reviewId:review.id,taskId:task.id});
  expect((await request.get(path+'/attachments/'+reviewImage.id,{headers:agent})).status()).toBe(200);
  expect((await request.delete(path+'/attachments/'+reviewImage.id,{headers:agent})).status()).toBe(403);

  // Le projet liste les métadonnées, sans contenu.
  const workspace=await (await request.get(path,{headers:reader})).json();
  const listed=workspace.attachments.filter((a:{taskId:string})=>a.taskId===task.id);
  expect(listed.map((a:{name:string})=>a.name)).toEqual(['capture écran.png','agent.png','revue.png']);
  expect(listed.every((a:Record<string,unknown>)=>!('data' in a))).toBe(true);

  // Limite de 10 images par ticket (les images de revue ne comptent pas).
  for(let i=2;i<10;i++)expect((await request.post(taskPath,raw(human,png))).status()).toBe(201);
  const over=await request.post(taskPath,raw(human,png));
  expect(over.status()).toBe(409);
  expect((await over.json()).message).toContain('10 images maximum');

  const agentImage=(await byAgent.json()).id;
  expect((await request.delete(path+'/attachments/'+agentImage,{headers:reader})).status()).toBe(403);
  expect((await request.delete(path+'/attachments/'+agentImage,{headers:agent})).status()).toBe(200);
  expect((await request.get(path+'/attachments/'+agentImage,{headers:human})).status()).toBe(404);

  const history=await (await request.get(path+'/tasks/'+task.id+'/history',{headers:human})).json();
  const changes=history.entries.map((e:{actorName:string;changes:Record<string,{before:unknown;after:unknown}>})=>({actor:e.actorName,...e.changes}));
  expect(changes).toContainEqual({actor:'IA (test nominatif)',image:{before:'agent.png',after:null}});
  expect(changes).toContainEqual({actor:'Camille Dupont',reviewImage:{before:null,after:'revue.png'}});
  expect(changes).toContainEqual({actor:'IA (test nominatif)',image:{before:null,after:'agent.png'}});

  // Une image n'est lisible que sous son propre projet.
  expect((await request.get('/api/projects/7bdf375d-58c5-476b-ae95-7c4c117cd4bb/attachments/'+image.id,{headers:owner})).status()).toBe(404);
});

test('coller une capture dans un ticket et joindre une image à une revue',async ({page,request})=>{
  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:/Ajouter un projet/}).click();
  await page.getByLabel('Nom du projet').fill('Captures');
  await page.getByLabel('Description globale').fill('Projet pour les images.');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  await page.getByRole('button',{name:/Nouvelle tâche/}).click();
  await page.getByLabel('Titre de la tâche').fill('Corriger la marge');

  // Une capture large collée (Ctrl+V) est recompressée en WebP de 2000 px maximum.
  await page.getByLabel('Description').focus();
  await page.evaluate(async ()=>{
    const canvas=document.createElement('canvas');canvas.width=2400;canvas.height=1200;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='#c33';ctx.fillRect(0,0,2400,1200);ctx.fillStyle='#fff';ctx.fillRect(200,200,800,400);
    const blob=await new Promise<Blob>(resolve=>canvas.toBlob(b=>resolve(b!),'image/png'));
    const transfer=new DataTransfer();transfer.items.add(new File([blob],'image.png',{type:'image/png'}));
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
  });
  const pending=page.getByRole('list',{name:'Images à envoyer'});
  await expect(pending.getByRole('img')).toHaveCount(1);
  await expect(pending).toContainText('.webp');
  await expect(page.getByLabel('Description')).toHaveValue('');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  const card=page.getByRole('article',{name:'Corriger la marge'});
  await expect(card.getByText('1 image')).toBeVisible();

  await card.getByRole('button',{name:'Corriger la marge'}).click();
  const thumbnail=page.getByRole('region',{name:'Images jointes'}).getByRole('button',{name:/^Agrandir .*\.webp$/});
  await expect(thumbnail).toBeVisible();
  const width=await thumbnail.evaluate(img=>(img as HTMLImageElement).naturalWidth);
  expect(width).toBe(2000);
  await thumbnail.click();
  await expect(page.locator('dialog.image-zoom img')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.image-zoom')).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Modifier la tâche'})).toBeVisible();
  await page.getByRole('button',{name:'Annuler'}).click();

  // Revue humaine avec une image choisie par le bouton.
  await card.getByRole('button',{name:'Revue humaine'}).click();
  await page.getByLabel('Nom du relecteur').fill('Nadhoir');
  await page.getByLabel('Version relue (commit, tag ou référence)').fill('v1');
  await page.getByLabel('Avis').selectOption('changes');
  await page.getByLabel('Remarques').fill('La marge déborde, voir capture.');
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Joindre des captures'}).click();
  await (await chooser).setFiles({name:'marge.png',mimeType:'image/png',buffer:png});
  await expect(page.getByRole('list',{name:'Images à envoyer'})).toContainText('marge.png');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await card.getByText('Historique des revues').click();
  await expect(card.getByRole('region',{name:'Captures de la revue'}).getByRole('button',{name:'Agrandir marge.png'})).toBeVisible();

  // Suppression depuis la fiche, tracée dans l'historique.
  await card.getByRole('button',{name:'Corriger la marge'}).click();
  await page.getByRole('button',{name:/Supprimer l’image .*\.webp/}).click();
  await expect(page.getByRole('region',{name:'Images jointes'})).toHaveCount(0);
  await page.getByRole('button',{name:'Annuler'}).click();
  await expect(card.getByText('1 image')).toHaveCount(0);
  const projects=await (await request.get('/api/projects',{headers:owner})).json();
  const id=projects.find((p:{name:string})=>p.name==='Captures').id;
  const history=await (await request.get('/api/projects/'+id+'/tasks/'+(await (await request.get('/api/projects/'+id,{headers:owner})).json()).tasks[0].id+'/history',{headers:owner})).json();
  expect(history.entries[0].changes).toEqual({image:{before:expect.stringMatching(/\.webp$/),after:null}});
});

test('pont MCP : ajouter puis lire une image de ticket',async ()=>{
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client=new Client({name:'atrium-image-test',version:'1.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/api/mcp/main.js'],
    env:{ATRIUM_MCP_TOKEN:'atrium-test-human-project-agent-123',ATRIUM_API_ORIGIN:'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000')}}));
  try{
    const task=JSON.parse(((await client.callTool({name:'create_task',arguments:{projectId,task:{name:'Ticket MCP illustré'}}})).content as {text:string}[])[0].text);
    const added=await client.callTool({name:'add_task_image',arguments:{projectId,taskId:task.id,dataBase64:png.toString('base64'),name:'mcp.png'}});
    expect(added.isError).toBeFalsy();
    const image=JSON.parse((added.content as {text:string}[])[0].text);
    const read=await client.callTool({name:'read_image',arguments:{projectId,attachmentId:image.id}});
    expect(read.isError).toBeFalsy();
    expect(read.content).toEqual([{type:'image',mimeType:'image/png',data:png.toString('base64')}]);
    const dir=mkdtempSync(join(tmpdir(),'atrium-image-'));
    try{
      writeFileSync(join(dir,'preuve.png'),png);
      const fromFile=await client.callTool({name:'add_task_image',arguments:{projectId,taskId:task.id,path:join(dir,'preuve.png')}});
      expect(fromFile.isError).toBeFalsy();
      expect(JSON.parse((fromFile.content as {text:string}[])[0].text)).toMatchObject({name:'preuve.png',source:'assistant'});
      writeFileSync(join(dir,'secret.png'),'not an image');
      const secret=await client.callTool({name:'add_task_image',arguments:{projectId,taskId:task.id,path:join(dir,'secret.png')}});
      expect(secret.isError).toBe(true);
    }finally{rmSync(dir,{recursive:true,force:true});}
    const neither=await client.callTool({name:'add_task_image',arguments:{projectId,taskId:task.id}});
    expect(neither.isError).toBe(true);
  }finally{await client.close();}
});

test('coller plusieurs captures à la suite et joindre plusieurs fichiers d’un coup',async ({page})=>{
  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:/Ajouter un projet/}).click();
  await page.getByLabel('Nom du projet').fill('Captures multiples');
  await page.getByLabel('Description globale').fill('Collages successifs.');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  await page.getByRole('button',{name:/Nouvelle tâche/}).click();
  await page.getByLabel('Titre de la tâche').fill('Plusieurs captures');
  const paste=(count:number)=>page.evaluate(async count=>{
    const transfer=new DataTransfer();
    for(let i=0;i<count;i++){
      const canvas=document.createElement('canvas');canvas.width=300+i;canvas.height=200;
      canvas.getContext('2d')!.fillRect(0,0,10*(i+1),10);
      transfer.items.add(new File([await new Promise<Blob>(r=>canvas.toBlob(b=>r(b!),'image/png'))],'image.png',{type:'image/png'}));
    }
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
  },count);
  const pending=page.getByRole('list',{name:'Images à envoyer'}).getByRole('img');
  await page.getByLabel('Description').focus();
  await paste(1);
  await expect(pending).toHaveCount(1);
  await paste(2);
  await paste(1);
  await expect(pending).toHaveCount(4);
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Ajouter une image'}).click();
  const file=await chooser;
  expect(file.isMultiple()).toBe(true);
  await file.setFiles([{name:'a.png',mimeType:'image/png',buffer:png},{name:'b.png',mimeType:'image/png',buffer:png}]);
  await expect(pending).toHaveCount(6);
  await page.getByRole('button',{name:'Retirer l’image a.png'}).click();
  await expect(pending).toHaveCount(5);
  await page.getByRole('button',{name:'Enregistrer'}).click();
  const card=page.getByRole('article',{name:'Plusieurs captures'});
  await expect(card.getByText('5 images')).toBeVisible();
  await card.getByRole('button',{name:'Plusieurs captures'}).click();
  await expect(page.getByRole('region',{name:'Images jointes'}).getByRole('button',{name:/^Agrandir /})).toHaveCount(5);
  // Un collage de plus s'ajoute aux images déjà enregistrées.
  await page.getByLabel('Description').focus();
  await paste(1);
  await expect(pending).toHaveCount(1);
  await page.getByRole('button',{name:'Enregistrer'}).click();
  await expect(card.getByText('6 images')).toBeVisible();
});
