const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync,readdirSync}=require('node:fs');
const path=require('node:path');

const folder=path.join(__dirname,'..','drizzle');
const migrations=readdirSync(folder).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort();
const run=async(db,file)=>{for(const statement of readFileSync(path.join(folder,file),'utf8').split('--> statement-breakpoint'))if(statement.trim())await db.exec(statement);};

test('AT-264 migration dates each ticket from its last move into its current status, else from its creation',async()=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const db=new PGlite();
  const target=migrations.findIndex(f=>f.startsWith('0016_'));
  assert.ok(target>0);
  for(const file of migrations.slice(0,target))await run(db,file);
  const {rows:[project]}=await db.query(`insert into projects(name,description) values('P','') returning id`);
  const task=async(name,status,created)=>(await db.query(`insert into tasks(project_id,name,status,created_at) values($1,$2,$3,$4) returning id`,[project.id,name,status,created])).rows[0].id;
  const audit=(id,after,at)=>db.query(`insert into task_audit(task_id,actor_name,source,kind,changes,created_at) values($1,'t','local','updated',$2,$3)`,[id,JSON.stringify({status:{before:'todo',after}}),at]);
  const moved=await task('Revenu en cours','doing','2026-12-01T08:00:00Z');
  await audit(moved,'doing','2026-12-02T09:00:00Z');
  await audit(moved,'ai_review','2026-12-03T10:00:00Z');
  await audit(moved,'doing','2026-12-04T11:00:00Z');
  const untouched=await task('Jamais déplacé','todo','2026-12-01T08:30:00Z');
  const other=await db.query(`insert into task_audit(task_id,actor_name,source,kind,changes,created_at) values($1,'t','local','updated','{"name":{"before":"a","after":"b"}}','2026-12-05T00:00:00Z')`,[untouched]);
  assert.ok(other);
  await run(db,migrations[target]);
  const {rows}=await db.query(`select name,status_changed_at from tasks order by name`);
  const at=Object.fromEntries(rows.map(r=>[r.name,new Date(r.status_changed_at).toISOString()]));
  assert.equal(at['Revenu en cours'],'2026-12-04T11:00:00.000Z');
  assert.equal(at['Jamais déplacé'],'2026-12-01T08:30:00.000Z');
  await db.close();
});

test('boardColumn lists recency columns newest first, or oldest first on request, and leaves « À faire » alone',()=>{
  require('reflect-metadata');
  const {boardColumn}=require('../dist/api/shared/board.js');
  const t=(id,code,status,at,priority='normal',sortOrder=0)=>({id,code,status,statusChangedAt:at,priority,sortOrder});
  const tasks=[t('a','AT-1','done','2026-12-01T10:00:00Z'),t('b','AT-2','done','2026-12-03T10:00:00Z'),t('c','AT-3','done','2026-12-02T10:00:00Z'),
    t('d','AT-10','doing','2026-12-02T10:00:00Z'),t('e','AT-9','doing','2026-12-02T10:00:00Z'),
    t('f','AT-4','todo','2026-12-09T10:00:00Z','low',1),t('g','AT-5','todo','2026-12-01T10:00:00Z','high',2)];
  assert.deepEqual(boardColumn(tasks,'done').map(x=>x.id),['b','c','a']);
  assert.deepEqual(boardColumn(tasks,'done',tasks,[],'oldest').map(x=>x.id),['a','c','b']);
  // Same instant: the higher code (the newer ticket) comes first.
  assert.deepEqual(boardColumn(tasks,'doing').map(x=>x.id),['d','e']);
  assert.deepEqual(boardColumn(tasks,'todo',tasks,[],'oldest').map(x=>x.id),['g','f']);
});
