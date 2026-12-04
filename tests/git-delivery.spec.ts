import { createHmac } from 'node:crypto';
import { expect,test } from '@playwright/test';

const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};
const signingKey='atrium-test-webhook-secret-123456789';
const repo='demo/shenron-proof-fixture';
const repoUrl='https://github.com/'+repo;
const occurrence='2026-12-03T19:00:00Z';

test('closed PR, commit visible on develop, and failing CI remain separate delivery facts',async({request,page})=>{
  const project={name:'Shenron — preuve de livraison isolée',description:'Rejouer les états Git sans faire de changement externe.'};
  const created=await request.post('/api/projects',{headers:auth,data:project});
  expect(created.status()).toBe(201);
  const scope='/api/projects/'+(await created.json()).id;
  expect((await request.post(scope+'/github',{headers:auth,data:{name:repo,branch:'develop'}})).ok()).toBeTruthy();
  const task=await request.post(scope+'/tasks',{headers:auth,data:{
    name:'FIX-42 · Correctif responsive',criteria:'Créer un projet sur iPhone.',
    evidence:[
      repoUrl+'/pull/39#discussion_r123',
      repoUrl+'/actions/runs/42',
      repoUrl+'/commit/'+'a'.repeat(40)+'/checks',
      'https://gitlab.com/'+repo+'/-/pipelines/42',
      'https://github.com/demo/foreign-proof/actions/runs/42',
      'Aperçu : https://preview.example/shenron',
      'Test : https://test.example/shenron',
    ].join('\n'),
  }});
  expect(task.status()).toBe(201);
  const payload=async (event:string,data:object)=>{
    const body=JSON.stringify({repository:{full_name:repo},...data});
    const signature='sha256='+createHmac('sha256',signingKey).update(body).digest('hex');
    const sent=await request.post('/api/webhooks/github',{data:body,headers:{
      'content-type':'application/json','x-github-event':event,'x-hub-signature-256':signature,
    }});
    expect(sent.ok()).toBeTruthy();
  };
  await payload('pull_request',{action:'closed',pull_request:{
    number:39,title:'Correctif responsive',state:'closed',base:{ref:'develop'},updated_at:occurrence,merged:false,
  }});
  await payload('push',{ref:'refs/heads/develop',commits:[
    {id:'a'.repeat(40),message:'fix: [FIX-42] corriger le responsive',timestamp:occurrence},
    {id:'b'.repeat(40),message:'fix: [FIX-420] autre ticket',timestamp:occurrence},
  ]});
  await payload('workflow_run',{workflow_run:{
    id:42,head_branch:'develop',name:'Tests navigateurs',conclusion:'failure',updated_at:occurrence,
  }});
  await payload('issues',{issue:{number:8,title:'Issue rejetée du rapport de livraison',state:'open',updated_at:occurrence}});
  await payload('issues',{issue:{number:8,title:'Issue suivie dans la chronologie',state:'closed',updated_at:occurrence}});
  for(const [id,name,conclusion] of [[43,'Compilation en échec','failure'],[44,'Formatage réussi','success']] as const){
    await payload('check_run',{check_run:{
      id,name,head_sha:'a'.repeat(40),conclusion,completed_at:occurrence,
    }});
  }
  // Old linked and code-matched facts must survive a full unrelated timeline.
  const newer='2026-12-03T20:00:00Z';
  await payload('push',{ref:'refs/heads/develop',commits:Array.from({length:105},(_,i)=>({
    id:(i+1000).toString(16).padStart(40,'0'),message:'chore: activité récente sans lien',timestamp:newer,
  }))});
  const other=await request.post('/api/projects',{headers:auth,data:{name:'Preuves isolées ailleurs',description:'Dépôt sans autorisation pour ce projet.'}});
  const otherScope='/api/projects/'+(await other.json()).id;
  expect((await request.post(otherScope+'/github',{headers:auth,data:{name:'demo/foreign-proof',branch:'develop'}})).ok()).toBe(true);
  await payload('workflow_run',{repository:{full_name:'demo/foreign-proof'},workflow_run:{
    id:42,head_branch:'develop',name:'CI privée dans un autre projet',conclusion:'success',updated_at:occurrence,
  }});
  const report=await (await request.get(scope+'/github',{headers:auth})).json();
  expect(report.delivery).toHaveLength(1);
  expect(report.delivery[0]).toMatchObject({code:'FIX-42',nextAction:expect.stringMatching(/corriger le blocage/)});
  expect(report.delivery[0].proofs).toHaveLength(9);
  expect(report.delivery[0].proofs).toEqual(expect.arrayContaining([
    expect.objectContaining({kind:'pull_request',status:'closed'}),
    expect.objectContaining({kind:'commit',branch:'develop',link:repoUrl+'/commit/'+'a'.repeat(40)}),
    expect.objectContaining({kind:'ci',status:'failure',title:'Tests navigateurs'}),
    expect.objectContaining({kind:'ci',status:'failure',title:'Compilation en échec'}),
    expect.objectContaining({kind:'ci',status:'success',title:'Formatage réussi'}),
    expect.objectContaining({kind:'ci',status:'unknown',provider:'gitlab',repository:null}),
    expect.objectContaining({kind:'ci',status:'unknown',provider:'github',link:'https://github.com/demo/foreign-proof/actions/runs/42',repository:null}),
  ]));
  expect(report.events).toHaveLength(100);
  expect(report.events.every((e:{title:string})=>e.title==='chore: activité récente sans lien')).toBe(true);
  expect(report.delivery[0].proofs.some((p:{title:string})=>p.title==='CI privée dans un autre projet')).toBe(false);

  await page.goto(scope.replace('/api/projects/','/projets/')+'/git');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  const panel=page.getByRole('region',{name:'Preuves Git et livraison'});
  await expect(panel.getByText('PR fermée sans fusion')).toBeVisible();
  await expect(panel.getByText('Commit observé sur develop')).toBeVisible();
  await expect(panel.getByRole('link',{name:'Compilation en échec'})).toHaveAttribute('href',repoUrl+'/commit/'+'a'.repeat(40)+'/checks');
  await expect(panel.getByRole('link',{name:'Formatage réussi'})).toHaveAttribute('href',repoUrl+'/commit/'+'a'.repeat(40)+'/checks');
  await expect(panel.getByText('CI en échec',{exact:false})).toHaveCount(2);
  await expect(panel.getByText(/corriger le blocage/)).toBeVisible();
  await expect(panel.getByRole('link',{name:'preview.example'})).toHaveAttribute('href','https://preview.example/shenron');
  await expect(panel.getByRole('link',{name:'test.example'})).toHaveAttribute('href','https://test.example/shenron');
});
