import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const ownerKey='atrium-pilot-test-key-not-production';
const owner={Authorization:'Bearer '+ownerKey};
const emptyScoped={Authorization:'Bearer atrium-test-assistant-editor-token-123'};
const humanScoped={Authorization:'Bearer atrium-test-human-editor-token-123'};
const intakeToken='atrium-test-draft-intake-token-distinct-12345';
const intake={Authorization:'Bearer '+intakeToken};

test('le carnet privé conserve une dictée longue et crée explicitement un projet lié dans les deux sens',async({request,page})=>{
  const label='Projet issu du carnet '+randomUUID().slice(0,8);
  const marker='Notes privées de '+label;
  const notes='  '+marker+'\n\n'+('Idées à organiser, sans réécriture. 📝\n'.repeat(2800))+'  fin intacte  ';
  expect(notes.length).toBeGreaterThan(100_000);
  expect(notes.length).toBeLessThan(120_000);
  await page.setViewportSize({width:390,height:844});
  await page.goto('/brouillons');
  await page.getByLabel('Clé d’accès').fill(ownerKey);
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await expect(page.getByRole('heading',{name:'Brouillons',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Nouveau brouillon'}).click();
  await expect(page).toHaveURL(/\/brouillons\/nouveau$/);
  await page.getByRole('textbox',{name:'Notes',exact:true}).fill(notes);
  const leave=page.waitForEvent('dialog');
  const attempt=page.getByRole('link',{name:'Retour aux brouillons'}).click();
  const confirmLeave=await leave;
  expect(confirmLeave.type()).toBe('confirm');
  await confirmLeave.dismiss();
  await attempt;
  await expect(page).toHaveURL(/\/brouillons\/nouveau$/);
  expect((await page.getByRole('textbox',{name:'Notes',exact:true}).inputValue()).length).toBe(notes.length);
  const back=page.waitForEvent('dialog');
  const attemptBack=page.evaluate(()=>history.back());
  const confirmBack=await back;
  expect(confirmBack.type()).toBe('confirm');
  await confirmBack.dismiss();
  await attemptBack;
  await expect(page).toHaveURL(/\/brouillons\/nouveau$/);
  expect((await page.getByRole('textbox',{name:'Notes',exact:true}).inputValue()).length).toBe(notes.length);
  const unload=page.waitForEvent('dialog');
  await page.evaluate(()=>{window.setTimeout(()=>location.reload(),0);});
  const confirmReload=await unload;
  expect(confirmReload.type()).toBe('beforeunload');
  await confirmReload.dismiss();
  expect((await page.getByRole('textbox',{name:'Notes',exact:true}).inputValue()).length).toBe(notes.length);
  await page.getByRole('button',{name:'Enregistrer le brouillon'}).click();
  await expect(page).toHaveURL(/\/brouillons\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading',{name:'Brouillon sans titre'})).toBeVisible();
  const id=page.url().split('/').at(-1)!;
  expect(await page.getByRole('textbox',{name:'Notes',exact:true}).inputValue()===notes).toBe(true);
  expect((await (await request.get('/api/drafts/'+id,{headers:owner})).json()).notes).toBe(notes);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  const portfolioBefore=await (await request.get('/api/projects',{headers:owner})).json();
  const reportsBefore=await (await request.get('/api/projects/report',{headers:owner})).json();
  expect(portfolioBefore.some((row:{id:string})=>row.id===id)).toBe(false);
  expect(JSON.stringify(reportsBefore)).not.toContain(marker);
  expect(JSON.stringify(await (await request.get('/api/drafts',{headers:owner})).json())).not.toContain(marker);

  await page.getByLabel('Titre (facultatif)').fill('Carnet structuré '+label);
  await page.getByRole('button',{name:'Enregistrer le brouillon'}).click();
  await expect(page.getByRole('status')).toContainText('Brouillon enregistré');
  await page.getByRole('button',{name:'Préparer la création du projet'}).click();
  const form=page.getByRole('form',{name:'Créer un projet depuis le brouillon'});
  await form.getByLabel('Nom du projet').fill(label);
  await form.getByLabel('Description du projet').fill('Description structurée, distincte de la dictée.');
  await form.getByRole('button',{name:'Ajouter un épic initial'}).click();
  await form.getByLabel('Nom de l’épic 1').fill('Première étape');
  await form.getByLabel('Tâches de l’épic 1 (une par ligne)').fill('Lire\nVérifier\n');
  await form.getByLabel('Tâches sans épic (une par ligne)').fill('Faire le point');
  expect((await (await request.get('/api/projects',{headers:owner})).json()).some((row:{name:string})=>row.name===label)).toBe(false);
  await form.getByRole('button',{name:'Confirmer et créer le projet'}).click();
  const linked=page.getByRole('link',{name:'Ouvrir le projet « '+label+' »'});
  await expect(linked).toBeVisible();
  const link=await linked.getAttribute('href');
  expect(link).toMatch(/^\/projets\//);
  expect((await (await request.get('/api/drafts/'+id,{headers:owner})).json()).notes).toBe(notes);
  await linked.click();
  await expect(page).toHaveURL(link!);
  await expect(page.getByRole('heading',{name:label,exact:true})).toBeVisible();
  const projectId=page.url().split('/').at(-1)!;
  const workspace=await (await request.get('/api/projects/'+projectId,{headers:owner})).json();
  expect(workspace.originDraftId).toBe(id);
  expect(workspace.epics).toHaveLength(1);
  expect(workspace.tasks.map((item:{name:string})=>item.name)).toEqual(['Lire','Vérifier','Faire le point']);
  expect(workspace.tasks[0].epicId).toBe(workspace.epics[0].id);
  expect(workspace.tasks[2].epicId).toBeNull();
  expect(JSON.stringify(workspace)).not.toContain(marker);
  const git=await (await request.get('/api/projects/'+projectId+'/github',{headers:owner})).json();
  expect(git.repositories).toEqual([]);
  const backlink=page.getByRole('link',{name:'Voir le brouillon d’origine'});
  await expect(backlink).toHaveAttribute('href','/brouillons/'+id);
  await backlink.click();
  await expect(page.getByRole('heading',{name:'Notes d’origine'})).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading',{name:label,exact:true})).toBeVisible();
});

test('la conversion concurrente ne crée qu’un projet et les comptes de projet ne lisent pas le carnet',async({request})=>{
  const mk=await request.post('/api/drafts',{headers:owner,data:{notes:'  brouillon d’origine\n  '}});expect(mk.status()).toBe(201);
  const draft=await mk.json(),path='/api/drafts/'+draft.id;
  expect((await request.get(path)).status()).toBe(401);
  for(const headers of [emptyScoped,humanScoped]){
    expect((await request.get('/api/drafts',{headers})).status()).toBe(403);
    expect((await request.get(path,{headers})).status()).toBe(403);
    expect((await request.post('/api/drafts',{headers,data:{notes:'Non autorisé'}})).status()).toBe(403);
  }
  expect((await request.post(path+'/append',{headers:intake,data:{expectedRevision:draft.revision,text:'non autorisé'}})).status()).toBe(404);
  const name='Conversion unique '+randomUUID().slice(0,8);
  const data={name,description:'Fiche unique',expectedRevision:draft.revision,tasks:['Une action']};
  const receipts=await Promise.all(Array.from({length:3},()=>request.post(path+'/convert',{headers:owner,data})));
  for(const receipt of receipts)expect(receipt.status()).toBe(201);
  const converted=await Promise.all(receipts.map(receipt=>receipt.json()));
  expect(new Set(converted.map(row=>row.id)).size).toBe(1);
  expect(converted.filter(row=>row.alreadyConverted===false)).toHaveLength(1);
  const workspace=await (await request.get('/api/projects/'+converted[0].id,{headers:owner})).json();
  expect(workspace.tasks).toHaveLength(1);
  const trace=await (await request.get('/api/projects/'+converted[0].id+'/tasks/'+workspace.tasks[0].id+'/history',{headers:owner})).json();
  expect(JSON.stringify(trace)).toContain('Clé propriétaire');
  expect((await request.patch(path,{headers:owner,data:{notes:'écraser',expectedRevision:draft.revision}})).status()).toBe(409);
  expect((await (await request.get(path,{headers:owner})).json()).notes).toBe('  brouillon d’origine\n  ');
  expect((await request.post('/api/drafts',{headers:owner,data:{notes:'x'.repeat(120_001)}})).status()).toBe(400);
  expect((await request.post('/api/projects',{headers:owner,data:{name:'Limite',description:'x'.repeat(110_000)}})).status()).toBe(413);
});

test('annuler Retour après un rechargement garde la dictée courante',async({page})=>{
  async function login(){
    await page.getByLabel('Clé d’accès').fill(ownerKey);
    await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  }
  await page.goto('/brouillons');
  await login();
  await page.getByRole('link',{name:'Nouveau brouillon'}).click();
  const notesField=page.getByRole('textbox',{name:'Notes',exact:true});
  await notesField.fill('Dictée initiale');
  await page.getByRole('button',{name:'Enregistrer le brouillon'}).click();
  await expect(page).toHaveURL(/\/brouillons\/[0-9a-f-]{36}$/);
  const href=page.url();
  await page.reload();
  await login();
  await expect(notesField).toHaveValue('Dictée initiale');
  await notesField.fill('Dictée initiale, suite non enregistrée');
  const dialog=page.waitForEvent('dialog');
  await page.evaluate(()=>history.back());
  const confirmation=await dialog;
  expect(confirmation.type()).toBe('confirm');
  await confirmation.dismiss();
  await expect(page).toHaveURL(href);
  await expect(notesField).toHaveValue('Dictée initiale, suite non enregistrée');
});

test('MCP de dictée : création et ajout exacts sans lecture, projets ni conversion',async({request,baseURL})=>{
  const client=new Client({name:'atrium-drafts-test',version:'1'});
  const transport=new StdioClientTransport({command:process.execPath,args:['dist/api/mcp/main.js'],env:{
    ATRIUM_API_ORIGIN:baseURL!,ATRIUM_MCP_DRAFT_INTAKE_TOKEN:intakeToken,ATRIUM_MCP_TOKEN:'',
  }});
  await client.connect(transport);
  try{
    expect((await client.listTools()).tools.map(tool=>tool.name).sort()).toEqual(['append_draft','create_draft']);
    const create=await client.callTool({name:'create_draft',arguments:{notes:'  Première dictée  '}});
    expect(create.isError).toBe(false);
    const created=JSON.parse((create.content as {text:string}[])[0].text);
    expect(Object.keys(created).sort()).toEqual(['id','revision']);
    const appended=await client.callTool({name:'append_draft',arguments:{draftId:created.id,expectedRevision:created.revision,text:'\n\n  Suite exacte  '}});
    expect(appended.isError).toBe(false);
    const current=await (await request.get('/api/drafts/'+created.id,{headers:owner})).json();
    expect(current.notes).toBe('  Première dictée  \n\n  Suite exacte  ');
    const duplicate=await client.callTool({name:'append_draft',arguments:{draftId:created.id,expectedRevision:created.revision,text:' doublon'}});
    expect(duplicate.isError).toBe(true);
    expect((await request.get('/api/drafts/'+created.id,{headers:intake})).status()).toBe(403);
    expect((await request.get('/api/drafts',{headers:intake})).status()).toBe(403);
    expect((await request.get('/api/projects',{headers:intake})).status()).toBe(401);
    expect((await request.post('/api/drafts/'+created.id+'/convert',{headers:intake,data:{name:'Non',description:'Non',expectedRevision:current.revision}})).status()).toBe(403);
  }finally{await client.close();}
});

test('un collage trop long reste intégral et ne peut pas être enregistré par erreur',async({request,page})=>{
  const marker='Brouillon limite '+randomUUID().slice(0,8);
  const created=await request.post('/api/drafts',{headers:owner,data:{title:marker,notes:'Version enregistrée'}});
  expect(created.status()).toBe(201);
  const draft=await created.json();
  await page.goto('/brouillons/'+draft.id);
  await page.getByLabel('Clé d’accès').fill(ownerKey);
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const notes=page.getByRole('textbox',{name:'Notes',exact:true});
  await expect(notes).toHaveValue('Version enregistrée');
  await notes.fill('a'.repeat(119_999));
  await notes.press('End');
  await page.keyboard.insertText('📝 fin intacte');
  const over='a'.repeat(119_999)+'📝 fin intacte';
  expect(await notes.inputValue()===over).toBe(true);
  await expect(page.getByRole('alert')).toContainText('Rien n’a été coupé');
  const save=page.getByRole('button',{name:'Enregistrer le brouillon'});
  await expect(save).toBeDisabled();
  await page.getByRole('form',{name:'Notes du brouillon'}).evaluate((form:HTMLFormElement)=>form.requestSubmit());
  const read=async()=>await (await request.get('/api/drafts/'+draft.id,{headers:owner})).json();
  expect((await read()).notes).toBe('Version enregistrée');
  const allowed='a'.repeat(119_998)+'📝';
  await notes.fill(allowed);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await save.click();
  await expect(page.getByRole('status')).toContainText('Brouillon enregistré');
  expect((await read()).notes===allowed).toBe(true);
});
