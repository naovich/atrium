const assert=require('node:assert/strict');
const {test}=require('node:test');
const {recordKeyUse,keyNames}=require('../dist/api/api/agent-keys.js');

function fakeStorage(){
  const writes=[];
  const db={insert:()=>({values:value=>({onConflictDoUpdate:()=>{writes.push(value);return Promise.resolve();}})})};
  return {writes,storage:{db:Promise.resolve(db)}};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('AT-271: last use is written at most once a minute per key',async()=>{
  const {writes,storage}=fakeStorage();
  const t0=1_000_000_000_000;
  recordKeyUse(storage,'11111111-1111-4111-8111-111111111111','claude',t0);
  recordKeyUse(storage,'11111111-1111-4111-8111-111111111111','claude',t0+30_000);
  recordKeyUse(storage,'22222222-2222-4222-8222-222222222222','autre',t0+30_000);
  recordKeyUse(storage,'11111111-1111-4111-8111-111111111111','codex',t0+61_000);
  await flush();
  assert.deepEqual(writes.map(w=>[w.keyId.slice(0,1),w.lastAssistantName]),[['1','claude'],['2','autre'],['1','codex']]);
});

test('AT-271: rows keep a null key name without key, and show revoked keys',()=>{
  delete process.env.ATRIUM_MANAGED_AGENT_KEYS_FILE;
  const named=keyNames();
  assert.equal(named({keyId:null}).keyName,null);
  assert.equal(named({keyId:'33333333-3333-4333-8333-333333333333'}).keyName,'Clé révoquée');
});
