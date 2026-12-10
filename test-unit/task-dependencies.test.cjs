const assert=require('node:assert/strict');
const {test}=require('node:test');
require('reflect-metadata');
const {dependencyPath}=require('../dist/api/api/projects.js');
const {waitingOn}=require('../dist/api/shared/model.js');

// AT-213: links read « taskId attend dependsOnId ».
const links=[{taskId:'b',dependsOnId:'a'},{taskId:'c',dependsOnId:'b'},{taskId:'d',dependsOnId:'b'}];

test('dependencyPath finds the chain of prerequisites that would close a loop',()=>{
  assert.deepEqual(dependencyPath(links,'c','a'),['c','b','a']);
  assert.deepEqual(dependencyPath(links,'a','a'),['a']);
  assert.equal(dependencyPath(links,'a','c'),null);
  assert.equal(dependencyPath([],'x','y'),null);
});

test('waitingOn keeps only prerequisites that are not done, backlog included',()=>{
  const tasks=[{id:'a',status:'backlog'},{id:'b',status:'done'},{id:'c',status:'todo'}];
  const both=[{taskId:'c',dependsOnId:'a'},{taskId:'c',dependsOnId:'b'}];
  assert.deepEqual(waitingOn({id:'c'},tasks,both).map(t=>t.id),['a']);
  assert.deepEqual(waitingOn({id:'a'},tasks,both),[]);
});

test('boardColumn puts ready tickets before waiting ones, then sorts by priority and backlog order',()=>{
  const {boardColumn}=require('../dist/api/shared/board.js');
  const t=(id,priority,sortOrder,status='todo')=>({id,priority,sortOrder,status});
  const tasks=[t('base','low',1),t('urgent','high',2),t('n2','normal',4),t('n1','normal',3),t('late','high',5),t('done','low',6,'done')];
  const links=[{taskId:'urgent',dependsOnId:'base'},{taskId:'late',dependsOnId:'done'}];
  assert.deepEqual(boardColumn(tasks,'todo',tasks,links).map(x=>x.id),['late','n1','n2','base','urgent']);
  assert.deepEqual(boardColumn(tasks,'done',tasks,links).map(x=>x.id),['done']);
});
