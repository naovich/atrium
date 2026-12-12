const assert=require('node:assert/strict');
const {test}=require('node:test');
const {taskPasses,epicPasses,epicFinished,isBacklogFilter,defaultBacklogFilter}=require('../dist/api/shared/backlog-filter.js');

const t=status=>({status});

test('« À faire » is the default and hides only finished tickets',()=>{
  assert.equal(defaultBacklogFilter,'open');
  for(const s of ['backlog','todo','doing','ai_review'])assert.ok(taskPasses(t(s),'open'),s);
  assert.ok(!taskPasses(t('done'),'open'));
});

test('« Backlog seul » keeps only ideas never taken on',()=>{
  assert.ok(taskPasses(t('backlog'),'backlog'));
  for(const s of ['todo','doing','ai_review','done'])assert.ok(!taskPasses(t(s),'backlog'),s);
});

test('« Tout » keeps everything',()=>{
  for(const s of ['backlog','todo','doing','ai_review','done'])assert.ok(taskPasses(t(s),'all'),s);
});

test('an epic is finished only when it has tickets and all are done',()=>{
  assert.ok(!epicFinished([]));
  assert.ok(epicFinished([t('done'),t('done')]));
  assert.ok(!epicFinished([t('done'),t('backlog')]));
  assert.ok(!epicPasses([t('done')],'open'));
  assert.ok(epicPasses([],'open'));
  assert.ok(epicPasses([t('done'),t('doing')],'open'));
  assert.ok(epicPasses([t('done'),t('backlog')],'backlog'));
  assert.ok(!epicPasses([t('todo')],'backlog'));
  assert.ok(!epicPasses([],'backlog'));
  assert.ok(epicPasses([t('done')],'all'));
});

test('saved values are checked',()=>{
  for(const v of ['open','backlog','all'])assert.ok(isBacklogFilter(v));
  for(const v of [null,'','done','Tout'])assert.ok(!isBacklogFilter(v));
});
