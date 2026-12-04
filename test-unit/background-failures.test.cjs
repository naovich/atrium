const assert=require('node:assert/strict');
const {test}=require('node:test');
require('reflect-metadata');
const {BackgroundFailures,tickBackoff}=require('../dist/api/api/background-failures.js');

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
