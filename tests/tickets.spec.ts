import { expect,test } from '@playwright/test';

// AT-272: GET /api/tickets lists tickets by status across projects in one call.
const auth={Authorization:'Bearer atrium-pilot-test-key-not-production'};
// Scoped reader from playwright.config.ts: only the assistant test project.
const reader={Authorization:'Bearer atrium-test-assistant-reader-token-123'};
const readerProject='7bdf375d-58c5-476b-ae95-7c4c117cd4bb';

test('liste les tickets en cours tous projets confondus, avec leur projet',async({request})=>{
  const createProject=async(name:string,archived=false)=>{
    const r=await request.post('/api/projects',{headers:auth,data:{name,description:'Projet AT-272.',archived}});
    expect(r.status()).toBe(201); return (await r.json()).id as string;
  };
  const alpha=await createProject('AT-272 Alpha');
  const beta=await createProject('AT-272 Bêta');
  const archived=await createProject('AT-272 Archivé',true);
  const epic=await request.post('/api/projects/'+alpha+'/epics',{headers:auth,data:{name:'Épic AT-272'}});
  expect(epic.status()).toBe(201);
  const epicId=(await epic.json()).id as string;
  const createTask=async(projectId:string,data:Record<string,unknown>)=>{
    const r=await request.post('/api/projects/'+projectId+'/tasks',{headers:auth,data:{assignee:'AT-272',...data}});
    expect(r.status()).toBe(201); return r.json();
  };
  await createTask(alpha,{name:'En cours alpha',status:'doing',priority:'high',epicId,description:'Ne doit pas fuiter dans la liste.'});
  await createTask(beta,{name:'En revue bêta',status:'ai_review',priority:'low',blocked:true});
  await createTask(beta,{name:'À faire bêta',status:'todo'});
  await createTask(archived,{name:'En cours archivé',status:'doing'});

  // Status filter across projects, archived excluded, light payload with project + epic.
  const doing=await request.get('/api/tickets?status=doing,ai_review&assignee=AT-272',{headers:auth});
  expect(doing.status()).toBe(200);
  const body=await doing.json();
  expect(body.total).toBe(2);
  expect(body.limit).toBe(100);
  expect(body.offset).toBe(0);
  const byName=Object.fromEntries(body.tickets.map((t:any)=>[t.name,t]));
  expect(Object.keys(byName).sort()).toEqual(['En cours alpha','En revue bêta']);
  expect(byName['En cours alpha'].project).toEqual({id:alpha,name:'AT-272 Alpha'});
  expect(byName['En cours alpha'].epic).toEqual({id:epicId,name:'Épic AT-272'});
  expect(byName['En cours alpha'].code).toMatch(/^AT-\d+$/);
  expect(byName['En cours alpha']).not.toHaveProperty('description');
  expect(byName['En revue bêta'].project).toEqual({id:beta,name:'AT-272 Bêta'});
  expect(byName['En revue bêta'].epic).toBeNull();
  expect(byName['En revue bêta'].blocked).toBe(true);

  // Repeated status parameter, project + priority + blocked filters, archived opt-in.
  const repeated=await request.get('/api/tickets?status=doing&status=todo&assignee=AT-272',{headers:auth});
  expect((await repeated.json()).total).toBe(2);
  const scoped=await request.get('/api/tickets?projectId='+beta+'&assignee=AT-272',{headers:auth});
  expect((await scoped.json()).total).toBe(2);
  const high=await request.get('/api/tickets?priority=high&assignee=AT-272',{headers:auth});
  expect((await high.json()).tickets.map((t:any)=>t.name)).toEqual(['En cours alpha']);
  const blocked=await request.get('/api/tickets?blocked=true&assignee=AT-272',{headers:auth});
  expect((await blocked.json()).tickets.map((t:any)=>t.name)).toEqual(['En revue bêta']);
  const withArchived=await request.get('/api/tickets?status=doing&assignee=AT-272&includeArchived=true',{headers:auth});
  expect((await withArchived.json()).total).toBe(2);

  // Pagination keeps the full total.
  const page=await request.get('/api/tickets?assignee=AT-272&limit=2&offset=2',{headers:auth});
  const pageBody=await page.json();
  expect(pageBody.total).toBe(3);
  expect(pageBody.tickets).toHaveLength(1);
  expect(pageBody.limit).toBe(2);
  expect(pageBody.offset).toBe(2);

  // Invalid filters are refused.
  for(const query of ['status=en_cours','priority=urgent','blocked=oui','limit=0','limit=501','projectId=pas-un-uuid','inconnu=1']){
    const r=await request.get('/api/tickets?'+query,{headers:auth});
    expect(r.status(),query).toBe(400);
  }
});

test('exige une clé valide et respecte le périmètre des comptes limités',async({request})=>{
  const anonymous=await request.get('/api/tickets?status=doing');
  expect(anonymous.status()).toBe(401);
  const wrong=await request.get('/api/tickets?status=doing',{headers:{Authorization:'Bearer mauvaise-cle-assez-longue-pour-etre-testee'}});
  expect(wrong.status()).toBe(401);

  const created=await request.post('/api/projects/'+readerProject+'/tasks',{headers:auth,data:{name:'Ticket visible du lecteur AT-272',status:'doing',assignee:'AT-272-lecteur'}});
  expect(created.status()).toBe(201);
  const mine=await request.get('/api/tickets?status=doing&assignee=AT-272-lecteur',{headers:reader});
  expect(mine.status()).toBe(200);
  const mineBody=await mine.json();
  expect(mineBody.total).toBe(1);
  expect(mineBody.tickets[0].project.id).toBe(readerProject);
  // Tickets from projects outside the reader perimeter stay invisible.
  const others=await request.get('/api/tickets?assignee=AT-272',{headers:reader});
  expect((await others.json()).total).toBe(0);
});
