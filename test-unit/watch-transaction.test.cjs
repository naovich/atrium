const assert=require('node:assert/strict');
const {test}=require('node:test');
const {AtriumController}=require('../dist/api/api/projects.js');
const {Storage}=require('../dist/api/api/storage.js');
const {Alerts}=require('../dist/api/api/alerts.js');
const {TargetedWatch}=require('../dist/api/api/targeted-watch.js');

test('failed shared task notification rolls back and retry creates exactly one alert',async()=>{
  process.env.NODE_ENV='test';
  process.env.ATRIUM_TEST_DB='memory';
  const storage=new Storage(),targeted=new TargetedWatch(storage),alerts=new Alerts(storage,targeted);
  const projects=new AtriumController(storage,alerts),id='7bdf375d-58c5-476b-ae95-7c4c117cd4bb';
  const actor={actor:{kind:'owner',source:'owner_key',name:'Test'}};
  try{
    const task=await projects.createTask(id,{name:'Transaction atomique'},actor);
    await targeted.add(id,{kind:'task',targetId:task.id});
    await alerts.settings(id,{taskBlocked:true,decisionNeeded:false,ciFailure:false});
    // Fault injected only in the isolated test database; both policies share this write.
    await storage.testClient.exec("alter table project_alerts add constraint injected_failure check (kind <> 'taskBlocked')");
    await assert.rejects(projects.updateTask(id,task.id,{blocked:true},actor));
    assert.equal((await projects.read(id,actor)).tasks.find(x=>x.id===task.id).blocked,false);
    assert.deepEqual((await alerts.list(id)).alerts,[]);
    await storage.testClient.exec('alter table project_alerts drop constraint injected_failure');
    await projects.updateTask(id,task.id,{blocked:true},actor);
    await projects.updateTask(id,task.id,{blocked:false},actor);
    assert.equal((await alerts.list(id)).alerts.filter(x=>x.kind==='taskBlocked').length,1);
  }finally{await storage.onApplicationShutdown();}
});
