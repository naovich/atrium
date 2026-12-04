import { createHmac } from 'node:crypto';
import { expect,test,type APIRequestContext } from '@playwright/test';
import type { AlertFeed, GitActivity, Project, ReportSchedule, TargetedWatch, Task } from '../shared/model';

const headers={Authorization:'Bearer atrium-pilot-test-key-not-production'};
const assistant={Authorization:'Bearer atrium-test-assistant-editor-token-123'};
async function createProject(request:APIRequestContext,name:string){
  const res=await request.post('/api/projects',{headers,data:{name,description:'Projet de test isolé.'}});
  expect(res.ok()).toBe(true);
  return await res.json() as Project;
}
async function hook(request:APIRequestContext,type:string,payload:unknown){
  const data=JSON.stringify(payload);
  const signature=createHmac('sha256','atrium-test-webhook-secret-123456789').update(data).digest('hex');
  expect((await request.post('/api/webhooks/github',{data,headers:{
    'content-type':'application/json','x-github-event':type,'x-hub-signature-256':'sha256='+signature,
  }})).ok()).toBe(true);
}

test('le propriétaire cible une tâche et reçoit chaque transition utile une fois',async ({page,request})=>{
  const p=await createProject(request,'Suivi ciblé dans le navigateur');
  const base='/api/projects/'+p.id;
  const task=await (await request.post(base+'/tasks',{headers,data:{name:'Vérification de la synthèse'}})).json() as Task;
  const other=await createProject(request,'Autre projet de suivi');
  const foreign=await request.post('/api/projects/'+other.id+'/targeted-watches',{headers,data:{kind:'task',targetId:task.id}});
  expect(foreign.status()).toBe(404);

  await page.goto('/projets/'+p.id+'/alertes');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:'Gérer les suivis'}).click();
  await page.getByLabel('Élément à suivre').selectOption(task.id);
  await page.getByRole('button',{name:'Ajouter le suivi'}).click();
  const stop=page.getByRole('button',{name:'Arrêter le suivi Vérification de la synthèse'});
  await expect(stop).toBeVisible();

  const patch=async (data:unknown)=>{
    expect((await request.patch(base+'/tasks/'+task.id,{headers,data})).ok()).toBe(true);
  };
  await patch({blocked:true}); await patch({blocked:true}); await patch({blocked:false,needsDecision:true});
  // These transitions must be durable before the response, not reconstructed by a timed poll.
  const immediate=await (await request.get(base+'/alerts',{headers})).json() as AlertFeed;
  expect(immediate.alerts).toHaveLength(2);
  await patch({status:'done',needsDecision:false,criteria:'Résultat validé',evidence:'Test de vérification réussi'});
  const feed=async()=>await (await request.get(base+'/alerts',{headers})).json() as AlertFeed;
  await expect.poll(async()=>(await feed()).alerts.map(a=>a.title).sort()).toEqual([
    'Vérification de la synthèse : nouveau blocage.',
    'Vérification de la synthèse : une décision est attendue.',
    'Vérification de la synthèse : vérification terminée.',
  ]);
  await page.getByRole('button',{name:'Actualiser',exact:true}).click();
  await expect(page.getByText('Vérification de la synthèse : vérification terminée.')).toBeVisible();
  await stop.click();
  await expect(stop).toHaveCount(0);
  await patch({status:'todo',blocked:true});
  expect((await feed()).alerts).toHaveLength(3);
  expect((await request.get('/api/projects/7bdf375d-58c5-476b-ae95-7c4c117cd4bb/targeted-watches',{headers:assistant})).status()).toBe(403);
});

test('PR, CI et échéance donnent une alerte ciblée sans doublons',async ({request})=>{
  const p=await createProject(request,'Suivis Git et échéance');
  const base='/api/projects/'+p.id,repo={full_name:'demo/watch-suite'};
  expect((await request.post(base+'/github',{headers,data:{name:repo.full_name}})).ok()).toBe(true);
  const pr={number:5,title:'Livraison',state:'open',updated_at:'2026-12-01T10:00:00Z'};
  const ci={id:123,name:'Suite Atrium',status:'in_progress',updated_at:'2026-12-01T10:00:01Z'};
  await hook(request,'pull_request',{action:'opened',repository:repo,pull_request:pr});
  await hook(request,'workflow_run',{repository:repo,workflow_run:ci});
  const data=await (await request.get(base+'/github',{headers})).json() as GitActivity;
  for(const [kind,target] of [['pull_request',data.events.find(e=>e.kind==='pull_request')!],['ci',data.events.find(e=>e.kind==='ci')!]] as const){
    const first=await (await request.post(base+'/targeted-watches',{headers,data:{kind,targetId:target.id}})).json() as TargetedWatch;
    const second=await (await request.post(base+'/targeted-watches',{headers,data:{kind,targetId:target.id}})).json() as TargetedWatch;
    expect(first.id).toBe(second.id);
  }
  expect((await request.post(base+'/targeted-watches',{headers,data:{
    kind:'deadline',title:'Vérifier la publication',dueAt:new Date(Date.now()+1_500).toISOString(),
  }})).ok()).toBe(true);
  const donePr={repository:repo,action:'closed',pull_request:{...pr,state:'closed',merged:true,updated_at:'2026-12-01T10:01:00Z'}};
  const doneCi={repository:repo,workflow_run:{...ci,status:'completed',conclusion:'success',updated_at:'2026-12-01T10:01:01Z'}};
  for(let n=0;n<2;n++){await hook(request,'pull_request',donePr);await hook(request,'workflow_run',doneCi);}
  await hook(request,'pull_request',{action:'opened',repository:repo,pull_request:pr}); // stale delivery cannot roll back
  await expect.poll(async()=>{
    const feed=await (await request.get(base+'/alerts',{headers})).json() as AlertFeed;
    return feed.alerts.map(a=>a.title).sort();
  }).toEqual(['#5 Livraison : fusionnée.','Suite Atrium : vérification terminée (réussi).','Vérifier la publication : échéance atteinte.']);
  expect((await request.patch(base+'/alerts/settings',{headers,data:{taskBlocked:false,decisionNeeded:false,ciFailure:true}})).ok()).toBe(true);
  const failedCi={repository:repo,workflow_run:{...ci,status:'completed',conclusion:'failure',updated_at:'2026-12-01T10:02:01Z'}};
  await hook(request,'workflow_run',failedCi); await hook(request,'workflow_run',failedCi);
  await expect.poll(async()=>((await (await request.get(base+'/alerts',{headers})).json()) as AlertFeed).alerts.length).toBe(4);
  // Wait over multiple short test scheduler intervals: global and targeted subscriptions share a key.
  const alertsFeed=async()=>await (await request.get(base+'/alerts',{headers})).json() as AlertFeed;
  await expect.poll(async()=>(await alertsFeed()).alerts.filter(a=>a.title.includes('échoué')).length).toBe(1);
  const p2=await createProject(request,'Rapport de contrôle du scheduler');
  const p2base='/api/projects/'+p2.id;
  const reminder=await request.post(p2base+'/targeted-watches',{headers,data:{kind:'deadline',title:'Vérification du scheduler',dueAt:new Date(Date.now()+1_500).toISOString()}});
  expect(reminder.status()).toBe(201);
  await expect.poll(async()=>((await (await request.get(p2base+'/alerts',{headers})).json()) as AlertFeed).alerts.length).toBe(1);
  expect((await alertsFeed()).alerts).toHaveLength(4);
  // PR changes and repeated CI attempt outcomes must survive after the latest row is overwritten.
  for(const [state,t] of [['open','03'],['closed','04'],['open','05']] as const){
    await hook(request,'pull_request',{action:state==='open'?'reopened':'closed',repository:repo,
      pull_request:{...pr,state,updated_at:'2026-12-01T10:'+t+':00Z'}});
  }
  await hook(request,'workflow_run',{repository:repo,workflow_run:{...ci,updated_at:'2026-12-01T10:06:00Z'}});
  await hook(request,'workflow_run',{repository:repo,workflow_run:{...ci,status:'completed',conclusion:'failure',updated_at:'2026-12-01T10:07:00Z'}});
  const retained=(await alertsFeed()).alerts;
  expect(retained.filter(a=>a.title==='#5 Livraison : ouverte.')).toHaveLength(2);
  expect(retained.filter(a=>a.title==='#5 Livraison : fermée sans fusion.')).toHaveLength(1);
  expect(retained.filter(a=>a.title.includes('échoué'))).toHaveLength(2);
});

test('un rapport programmé reste interne et respecte les projets sélectionnés',async ({page,request})=>{
  const a=await createProject(request,'Rapport A visible');
  const b=await createProject(request,'Rapport B visible');
  const excluded=await createProject(request,'Rapport C exclu');
  expect((await request.post('/api/projects/'+a.id+'/tasks',{headers,data:{name:'Dossier en attente',blocked:true}})).ok()).toBe(true);
  const nextRunAt=new Date(Date.now()+1_500).toISOString();
  const res=await request.post('/api/report-schedules',{headers,data:{title:'Résumé interne des deux projets',frequency:'daily',projectIds:[a.id,b.id,a.id],nextRunAt}});
  expect(res.status()).toBe(201);
  const schedule=await res.json() as ReportSchedule;
  const state=async()=>((await (await request.get('/api/report-schedules',{headers})).json()) as ReportSchedule[]).find(x=>x.id===schedule.id)!;
  await expect.poll(async()=>(await state()).latest?.projects.map(p=>p.id)).toEqual([a.id,b.id]);
  expect((await state()).latest?.projects[0]?.blocked.join(' ')).toContain('Dossier en attente');
  expect((await state()).latest?.projects.map(p=>p.id)).not.toContain(excluded.id);
  expect(Date.parse((await state()).nextRunAt)-Date.parse(nextRunAt)).toBe(86_400_000);
  expect((await request.get('/api/report-schedules',{headers:assistant})).status()).toBe(403);

  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:'Gérer les rapports'}).click();
  await page.getByText(/Dernier rapport ·/).click();
  const report=page.locator('article').filter({has:page.getByRole('heading',{name:'Résumé interne des deux projets'})});
  await expect(report.getByRole('link',{name:a.name})).toBeVisible();
  await expect(report.getByRole('link',{name:excluded.name})).toHaveCount(0);
  await report.getByRole('link',{name:a.name}).click();
  await expect(page.getByRole('heading',{name:a.name,exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Ouvrir Atrium'})).toHaveCount(0);
  await page.goBack();
  await page.getByRole('button',{name:'Gérer les rapports'}).click();
  await report.getByRole('button',{name:'Arrêter la programmation'}).click();
  await expect(report.getByText(/Arrêté/)).toBeVisible();
  expect((await state()).enabled).toBe(false);
});

test('les programmations historiques et actives au-delà de 100 sont accessibles',async ({page,request})=>{
  const p=await createProject(request,'Rapports paginés');
  const scheduledAt=new Date(Date.now()+86_400_000).toISOString();
  for(let i=0;i<101;i++){
    const res=await request.post('/api/report-schedules',{headers,data:{title:'Programmation pagination '+i,frequency:'weekly',projectIds:[p.id],nextRunAt:scheduledAt}});
    expect(res.status()).toBe(201);
    if(i===0){const {id}=await res.json() as ReportSchedule;expect((await request.patch('/api/report-schedules/'+id+'/stop',{headers})).ok()).toBe(true);}
  }
  const front=await (await request.get('/api/report-schedules?page=0',{headers})).json() as ReportSchedule[];
  const more=await (await request.get('/api/report-schedules?page=1',{headers})).json() as ReportSchedule[];
  expect(front).toHaveLength(100);
  expect(more.some(x=>x.title==='Programmation pagination 100'&&x.enabled)).toBe(true);
  expect(front.some(x=>x.title==='Programmation pagination 0'&&!x.enabled)).toBe(true);
  expect((await request.get('/api/report-schedules?page=-1',{headers})).status()).toBe(400);
  await page.goto('/');
  await page.getByLabel('Clé d’accès').fill('atrium-pilot-test-key-not-production');
  await page.getByRole('button',{name:'Ouvrir Atrium'}).click();
  await page.getByRole('button',{name:'Gérer les rapports'}).click();
  await expect(page.getByRole('heading',{name:'Programmation pagination 100',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Afficher les rapports suivants'}).click();
  await expect(page.getByRole('heading',{name:'Programmation pagination 100',exact:true})).toBeVisible();
});
