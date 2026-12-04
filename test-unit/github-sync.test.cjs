const assert = require('node:assert/strict');
const { test } = require('node:test');
const { GitHub } = require('../dist/api/api/github.js');
const { Storage } = require('../dist/api/api/storage.js');
const { TargetedWatch } = require('../dist/api/api/targeted-watch.js');
const { Alerts } = require('../dist/api/api/alerts.js');

test('sync imports real issues once and keeps working with a legacy installation', async () => {
  const id = '7bdf375d-58c5-476b-ae95-7c4c117cd4bb';
  const date = '2026-12-03T19:00:00Z';
  process.env.NODE_ENV='test';
  process.env.ATRIUM_TEST_DB='memory';
  const storage=new Storage();
  const service=new GitHub(storage,new Alerts(storage,new TargetedWatch(storage)),{tokenFor:async()=> 'fake-read-token'});
  const repository=await service.attach(id,{name:'demo/shenron',branch:'develop'});
  const events=async()=>new Map((await service.list(id)).events.map(event=>[event.sourceKey,event]));
  const realFetch = global.fetch;
  let issueState = 'open';
  global.fetch = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(options.headers.Authorization, 'Bearer fake-read-token');
    assert.equal(options.redirect, 'error');
    if (url.pathname.endsWith('/issues')) {
      if (issueState === 'unavailable') return new Response('', { status: 403 });
      return Response.json([
        { number: 7, title: 'Vérifier l’export', state: issueState, updated_at: date },
        { number: 9, title: 'PR à ne pas dupliquer', state: 'open', updated_at: date, pull_request: {} },
      ]);
    }
    if (url.pathname.endsWith('/commits')) {
      assert.equal(url.searchParams.get('sha'), 'develop');
      return Response.json([]);
    }
    if (url.pathname.endsWith('/pulls')) return Response.json([]);
    if (url.pathname.endsWith('/actions/runs')) return Response.json({ workflow_runs: [] });
    assert.equal(url.pathname, '/repos/demo/shenron');
    return Response.json({ private: true, has_issues: true });
  };
  try {
    assert.deepEqual(await service.sync(id, repository.id), { imported: 1, issueStatus: 'synced' });
    assert.equal((await events()).size, 1);
    assert.equal((await events()).get('issue:7').link, 'https://github.com/demo/shenron/issues/7');
    assert.equal((await events()).get('issue:7').status, 'open');
    issueState = 'closed';
    await service.sync(id, repository.id);
    assert.equal((await events()).size, 1);
    assert.equal((await events()).get('issue:7').status, 'closed');
    issueState = 'unavailable';
    assert.deepEqual(await service.sync(id, repository.id), { imported: 0, issueStatus: 'unavailable' });
    assert.equal((await events()).size, 1);
  } finally { global.fetch = realFetch; await storage.onApplicationShutdown(); }
});
