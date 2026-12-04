const assert=require('node:assert/strict');
const {test}=require('node:test');
require('reflect-metadata');
const {BackgroundFailures,tickBackoff}=require('../dist/api/api/background-failures.js');
const {Alerts}=require('../dist/api/api/alerts.js');
const {TargetedWatch}=require('../dist/api/api/targeted-watch.js');

test('background failures use fixed categories, count repeats and throttle diagnostics',()=>{
  let now=0;
  const observed=[], monitor=new BackgroundFailures(signal=>observed.push(signal),()=>now);
  const wrapped={message:'SECRET SQL',cause:{code:'42P01',detail:'PASSWORD'}};
  assert.equal(monitor.report('watch_tick',wrapped),1);
  assert.equal(monitor.report('watch_tick',wrapped),2);
  assert.deepEqual(observed,[{event:'background_operation_failed',operation:'watch_tick',failure:'db_schema',count:1}]);
  now+=60_000;
  assert.equal(monitor.report('watch_tick',wrapped),3);
  assert.equal(observed[1].count,3);
  assert.equal(monitor.report('report_run',{code:'UNTRUSTED',message:'DSN password'}),1);
  assert.equal(observed[2].failure,'unexpected');
  assert.doesNotMatch(JSON.stringify(observed),/SECRET|PASSWORD|UNTRUSTED|password/);
  monitor.recover('watch_tick');
  assert.equal(monitor.report('watch_tick',wrapped),1);
});

test('loop retry backoff is capped and starts at the regular interval',()=>{
  assert.deepEqual([1,2,3,4,5,999_999].map(count=>tickBackoff(15_000,count)),[15_000,30_000,60_000,120_000,120_000,120_000]);
});

test('post-commit task alert and targeted lookup faults are contained',async()=>{
  const brokenStorage={get db(){throw new Error('test-only SQL should not leak');}};
  const targeted=new TargetedWatch(brokenStorage),alerts=new Alerts(brokenStorage,targeted);
  const targetedLogs=[],alertLogs=[];
  targeted.logger.warn=signal=>targetedLogs.push(signal);
  alerts.logger.warn=signal=>alertLogs.push(signal);
  await assert.doesNotReject(()=>alerts.observeTask('unused'));
  await assert.doesNotReject(()=>alerts.emitAfterTask('unused','taskBlocked','unused','unused'));
  assert.equal(targetedLogs[0].operation,'watch_task_lookup');
  assert.equal(alertLogs[0].operation,'task_alert');
  assert.doesNotMatch(JSON.stringify([targetedLogs,alertLogs]),/SQL/);
});
