import { expect, test } from '@playwright/test';

const projectId='8bd9b69e-af11-4667-90b6-7042e67ceaae';
const path='/api/projects/'+projectId;
const owner={Authorization:'Bearer atrium-pilot-test-key-not-production'};
const human={Authorization:'Bearer atrium-test-human-editor-token-123'};
const reader={Authorization:'Bearer atrium-test-human-reader-token-123'};
const agent={Authorization:'Bearer atrium-test-human-project-agent-123'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
type Request=import('@playwright/test').APIRequestContext;

async function readProject(request:Request){
  return (await (await request.get(path,{headers:owner})).json()).project;
}
async function patchProject(request:Request,headers:Record<string,string>,changes:Record<string,unknown>){
  const project=await readProject(request);
  return request.patch(path,{headers,data:{...changes,expectedRevision:project.revision}});
}
async function patchTask(request:Request,headers:Record<string,string>,taskId:string,changes:Record<string,unknown>){
  const {task}=await (await request.get(path+'/tasks/'+taskId,{headers})).json();
  return request.patch(path+'/tasks/'+taskId,{headers,data:{...changes,expectedRevision:task.revision}});
}

test.afterAll(async ({request})=>{
  // The shared test project must not keep the capture rule for the other specs.
  await patchProject(request,owner,{requireReviewImage:false,phaseInstructions:{backlog:'',todo:'',doing:'',ai_review:'',done:''}});
});

test('consignes par phase : écriture par l’IA, consigne renvoyée et capture exigée',async ({request})=>{
  // L'IA écrit elle-même les consignes du projet ; un lecteur ne peut pas.
  expect((await patchProject(request,reader,{phaseInstructions:{doing:'x'}})).status()).toBe(403);
  const saved=await patchProject(request,agent,{
    phaseInstructions:{doing:'Travailler sur une branche dédiée.',ai_review:'Lancer l’app, cliquer réellement sur chaque élément modifié et joindre des captures.'},
  });
  expect(saved.status()).toBe(200);
  expect(await saved.json()).toMatchObject({requireReviewImage:false,phaseInstructions:{doing:'Travailler sur une branche dédiée.'}});
  // « Capture exigée » s'impose à l'IA : seule une personne la règle.
  expect((await patchProject(request,agent,{requireReviewImage:true})).status()).toBe(403);
  expect((await patchProject(request,human,{requireReviewImage:true})).status()).toBe(200);
  // Seules les phases envoyées changent ; un texte vide retire la consigne.
  await patchProject(request,human,{phaseInstructions:{todo:'Relire les critères.'}});
  await patchProject(request,human,{phaseInstructions:{todo:''}});
  const project=await readProject(request);
  expect(Object.keys(project.phaseInstructions)).toEqual(['doing','ai_review']);
  expect((await request.patch(path,{headers:human,data:{phaseInstructions:{review:'x'},expectedRevision:project.revision}})).status()).toBe(400);

  // Consignes propres au ticket, créées par l'IA ; la réponse donne la consigne de la phase.
  const created=await request.post(path+'/tasks',{headers:agent,data:{name:'Valider le menu',criteria:'1. Le menu s’ouvre.',phaseInstructions:{ai_review:'Tester aussi sur mobile.',done:''}}});
  expect(created.status()).toBe(201);
  const task=await created.json();
  expect(task.phaseInstructions).toEqual({ai_review:'Tester aussi sur mobile.'});
  expect(task.guidance).toMatchObject({stage:'todo',project:'',task:'',imageRequired:false,text:'Aucune consigne pour cette phase.'});

  const doing=await (await patchTask(request,agent,task.id,{status:'doing'})).json();
  expect(doing.guidance).toMatchObject({stage:'doing',label:'En cours',project:'Travailler sur une branche dédiée.',task:''});

  const review=await (await patchTask(request,agent,task.id,{status:'ai_review',evidence:'Tests verts.'})).json();
  expect(review.guidance).toMatchObject({stage:'ai_review',project:expect.stringContaining('cliquer réellement'),task:'Tester aussi sur mobile.',imageRequired:true});
  expect(review.guidance.text).toContain('Consigne du projet : Lancer l’app');
  expect(review.guidance.text).toContain('Consigne du ticket : Tester aussi sur mobile.');
  expect(review.guidance.text).toContain('Capture exigée');

  // read_task : ticket, revues, images et consigne de la phase actuelle.
  const read=await (await request.get(path+'/tasks/'+task.id,{headers:reader})).json();
  expect(read).toMatchObject({task:{id:task.id,status:'ai_review'},guidance:{stage:'ai_review',imageRequired:true},reviews:[],attachments:[],epic:null});

  // Capture exigée : l'IA ne termine pas sans image jointe pendant la revue IA.
  const refused=await patchTask(request,agent,task.id,{status:'done'});
  expect(refused.status()).toBe(400);
  expect((await refused.json()).message).toContain('cliquer réellement');
  expect((await request.post(path+'/tasks',{headers:agent,data:{name:'Raccourci',criteria:'c',evidence:'e',status:'done'}})).status()).toBe(400);
  const image=await request.post(path+'/tasks/'+task.id+'/attachments?name=menu.png',{headers:{...agent,'Content-Type':'image/png'},data:png});
  expect(image.status()).toBe(201);
  // AT-232 : l'IA termine depuis la revue IA avec une revue IA approuvée.
  expect((await request.post(path+'/tasks/'+task.id+'/reviews',{headers:agent,data:{verdict:'approved',version:'v1'}})).status()).toBe(201);
  const done=await patchTask(request,agent,task.id,{status:'done'});
  expect(done.status()).toBe(200);
  expect((await done.json()).guidance).toMatchObject({stage:'done',imageRequired:false});

  // Une image jointe avant la revue ne compte pas pour la revue suivante.
  await patchTask(request,agent,task.id,{status:'doing'});
  await patchTask(request,agent,task.id,{status:'ai_review'});
  expect((await patchTask(request,agent,task.id,{status:'done'})).status()).toBe(400);
  // Une personne garde la main et peut terminer le ticket.
  expect((await patchTask(request,human,task.id,{status:'done'})).status()).toBe(200);

  // L'historique garde une ligne par consigne modifiée, avec son auteur.
  expect((await patchTask(request,human,task.id,{phaseInstructions:{ai_review:'Tester sur mobile et tablette.'}})).status()).toBe(200);
  const history=await (await request.get(path+'/tasks/'+task.id+'/history',{headers:human})).json();
  const changes=history.entries.map((e:{actorName:string;changes:Record<string,unknown>})=>({actor:e.actorName,...e.changes}));
  expect(changes).toContainEqual({actor:'Camille Dupont','phaseInstructions.ai_review':{before:'Tester aussi sur mobile.',after:'Tester sur mobile et tablette.'}});
  expect(changes.find((c:{actor:string;'phaseInstructions.ai_review'?:unknown})=>c.actor==='IA (test nominatif)'&&c['phaseInstructions.ai_review'])).toBeTruthy();
});

test('sans consigne ni capture exigée, le comportement est inchangé',async ({request})=>{
  await patchProject(request,owner,{requireReviewImage:false,phaseInstructions:{doing:'',ai_review:''}});
  const task=await (await request.post(path+'/tasks',{headers:human,data:{name:'Ticket simple',criteria:'c',evidence:'e',status:'done'}})).json();
  expect(task.status).toBe('done');
  expect(task.phaseInstructions).toEqual({});
  expect(task.guidance).toMatchObject({stage:'done',text:'Aucune consigne pour cette phase.'});
});

test('pont MCP : écrire les consignes et les recevoir avec read_task et update_task',async ({request})=>{
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client=new Client({name:'atrium-instructions-test',version:'1.0'});
  await client.connect(new StdioClientTransport({command:process.execPath,args:['dist/api/mcp/main.js'],
    env:{ATRIUM_MCP_TOKEN:'atrium-test-human-project-agent-123',ATRIUM_API_ORIGIN:'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000')}}));
  const text=(result:unknown)=>JSON.parse(((result as {content:{text:string}[]}).content)[0].text);
  try{
    const project=await readProject(request);
    const updated=await client.callTool({name:'update_project',arguments:{projectId,expectedRevision:project.revision,changes:{phaseInstructions:{doing:'Écrire le plan dans le ticket.'}}}});
    expect(updated.isError).toBeFalsy();
    const task=text(await client.callTool({name:'create_task',arguments:{projectId,task:{name:'Ticket MCP avec consignes',phaseInstructions:{doing:'Commencer par le test.'}}}}));
    expect(task.guidance.stage).toBe('todo');
    const moved=text(await client.callTool({name:'update_task',arguments:{projectId,taskId:task.id,expectedRevision:task.revision,changes:{status:'doing'}}}));
    expect(moved.guidance).toMatchObject({stage:'doing',project:'Écrire le plan dans le ticket.',task:'Commencer par le test.'});
    const read=text(await client.callTool({name:'read_task',arguments:{projectId,taskId:task.id}}));
    // AT-233/AT-265 : en cours, la guidance annonce le passage automatique et rappelle la revue IA exigée avant Terminé.
    expect(read.guidance.text.startsWith('Consigne du projet : Écrire le plan dans le ticket.\n\nConsigne du ticket : Commencer par le test.\n\nFin du travail : ')).toBe(true);
    expect(read.guidance.text).toContain('\n\nRevue IA : ');
    expect(read.guidance.text).toContain('record_ai_review');
    const {tools}=await client.listTools();
    expect(tools.find(t=>t.name==='update_task')?.description).toContain('guidance');
  }finally{await client.close();}
});

test('écrire les consignes depuis la fiche projet et le ticket',async ({page})=>{
  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:/Ajouter un projet/}).click();
  await page.getByLabel('Nom du projet').fill('Site vitrine');
  await page.getByLabel('Description globale').fill('Projet front.');
  await page.getByText('Consignes IA par phase').click();
  await page.getByRole('textbox',{name:'En revue IA',exact:true}).fill('Cliquer réellement sur les éléments et joindre des captures.');
  await page.getByLabel(/Capture exigée en revue IA/).check();
  await page.getByRole('button',{name:'Enregistrer'}).click();
  const panel=page.getByRole('region',{name:'Consignes IA par phase'});
  await expect(panel).toContainText('Cliquer réellement sur les éléments');
  await expect(panel).toContainText('Capture exigée en revue IA');

  await page.getByRole('link',{name:'Tâches',exact:true}).click();
  await page.getByRole('button',{name:/Nouvelle tâche/}).click();
  await page.getByLabel('Titre de la tâche').fill('Refaire le pied de page');
  await page.getByText('Consignes IA par phase').click();
  await expect(page.getByText('Consigne du projet : Cliquer réellement sur les éléments et joindre des captures.')).toBeVisible();
  await page.getByRole('textbox',{name:'En cours',exact:true}).fill('Garder les liens existants.');
  await page.getByRole('button',{name:'Enregistrer'}).click();
  const card=page.getByRole('article',{name:'Refaire le pied de page'});
  await card.getByRole('button',{name:'Refaire le pied de page'}).click();
  await expect(page.getByRole('textbox',{name:'En cours',exact:true})).toHaveValue('Garder les liens existants.');
  await page.getByRole('button',{name:'Annuler'}).click();
  await card.getByText('Historique des actions').click();
  await expect(card.getByText('Consigne IA · En cours : Garder les liens existants.')).toBeVisible();
});
