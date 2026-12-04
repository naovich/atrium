require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHmac } = require('node:crypto');
const { GitHub } = require('../dist/api/api/github.js');
const { gitLabEvidence, gitLabRepoName } = require('../dist/api/api/gitlab.js');
const { Storage } = require('../dist/api/api/storage.js');

const when = '2026-12-03T19:00:00Z';
const sha = 'a'.repeat(40);
const project = '7bdf375d-58c5-476b-ae95-7c4c117cd4bb';
const name = 'team/atlas';
const branch = 'release/v1';
const base = '/api/v4/projects/' + encodeURIComponent(name);
function fakeGitLab({ token, visibility = 'public', hiddenPipelines = false } = {}) {
  let phase = 'running';
  let calls = 0;
  return {
    next: () => { phase = 'failed'; },
    count: () => calls,
    fetch: async (input, options) => {
      calls++;
      const url = new URL(input);
      assert.equal(url.origin, 'https://gitlab.com');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert(options.signal instanceof AbortSignal);
      assert.equal(options.headers['PRIVATE-TOKEN'], token);
      assert.equal(url.searchParams.has('private_token'), false);
      if (url.pathname === base) return Response.json({ visibility });
      assert.equal(url.searchParams.get('per_page'), '10');
      if (url.pathname === base + '/repository/commits') {
        assert.equal(url.searchParams.get('ref_name'), branch);
        return Response.json([
          { id: sha, title: 'Release notes\nSecond line', committed_date: when, web_url: 'https://elsewhere.test/commit' },
          { id: 'invalid', title: 'Invalid payload', committed_date: when },
        ]);
      }
      if (url.pathname === base + '/merge_requests') {
        assert.equal(url.searchParams.get('scope'), 'all');
        return Response.json([
          { iid: 42, title: 'Version 1', state: 'merged', updated_at: when, target_branch: 'main' },
          { iid: 43, title: 'WIP', state: 'opened', draft: true, updated_at: when },
        ]);
      }
      if (url.pathname === base + '/pipelines') {
        if (hiddenPipelines) return new Response('', { status: 403 });
        return Response.json([{ id: 79, status: phase, updated_at: phase === 'failed' ? '2026-12-03T20:00:00Z' : when, ref: branch }]);
      }
      assert.fail('Unexpected GitLab request: ' + url.pathname);
    },
  };
}

test('GitLab delegates four bounded reads and normalizes canonical evidence without provider URLs', async () => {
  const mock = fakeGitLab({ token:'synthetic-fixture-only', visibility:'private' });
  const result = await gitLabEvidence('synthetic-fixture-only', mock.fetch).read({name,branch});
  assert.equal(mock.count(), 4);
  assert.equal(result.private, true);
  assert.deepEqual(result.events.map(event => [event.sourceKey,event.kind,event.status,event.ref]), [
    ['commit:'+sha,'commit','pushed',branch],
    ['pull:42','pull_request','merged','main'],
    ['pull:43','pull_request','draft',null],
    ['pipeline:79','ci','in_progress',branch],
  ]);
  assert.equal(result.events[0].title, 'Release notes');
  assert.equal(result.events[0].link, 'https://gitlab.com/team/atlas/-/commit/'+sha);
  assert.equal(result.events[1].link, 'https://gitlab.com/team/atlas/-/merge_requests/42');
  assert.equal(result.events[3].link, 'https://gitlab.com/team/atlas/-/pipelines/79');
});
test('public GitLab imports partial evidence without a token and reports unavailable CI', async () => {
  const mock = fakeGitLab({ hiddenPipelines:true });
  const result = await gitLabEvidence(undefined, mock.fetch).read({name,branch});
  assert.equal(result.private, false);
  assert.deepEqual(result.unavailable, ['pipelines']);
  assert.equal(result.events.length, 3);
  assert.equal(gitLabRepoName.safeParse('group/subgroup/project').success,true);
  for (const invalid of ['https://elsewhere.test/group/project','a/../project','a/%2e%2e/project']) {
    assert.equal(gitLabRepoName.safeParse(invalid).success,false);
  }
  await assert.rejects(
    gitLabEvidence('synthetic-fixture-only', async () => { throw new Error('test token must not escape'); }).read({name,branch}),
    error => error.getStatus()===502 && !error.message.includes('test token'),
  );
});
test('sync persists GitLab events separately and migrating/default GitHub behavior is preserved', async () => {
  const vars = Object.fromEntries(['NODE_ENV','ATRIUM_TEST_DB','GITLAB_READ_TOKEN','GITHUB_WEBHOOK_SECRET'].map(key=>[key,process.env[key]]));
  const realFetch=global.fetch;
  process.env.NODE_ENV='test';
  process.env.ATRIUM_TEST_DB='memory';
  delete process.env.GITLAB_READ_TOKEN;
  process.env.GITHUB_WEBHOOK_SECRET='fixture-for-provider-specific-routing';
  const storage=new Storage();
  const github=new GitHub(storage,{recordGit:async()=>{}},{tokenFor:()=>assert.fail('GitHub credential used for GitLab')});
  try {
    const gh=await github.attach(project,{name,branch});
    const gl=await github.attach(project,{name,branch,provider:'gitlab'});
    assert.equal(gh.provider,'github');
    assert.equal(gl.provider,'gitlab');
    assert.notEqual(gh.id,gl.id);
    assert.equal((await github.attach(project,{name,branch,provider:'gitlab'})).id,gl.id);
    const mock=fakeGitLab();
    global.fetch=mock.fetch;
    await github.sync(project,gl.id);
    mock.next();
    await github.sync(project,gl.id);
    let list=await github.list(project);
    assert.equal(list.repositories.length,2);
    assert.equal(list.events.length,4);
    assert(list.events.every(event=>event.repoId===gl.id));
    assert.equal(list.events.find(event=>event.kind==='ci').status,'failure');
    assert.equal(list.repositories.find(repo=>repo.id===gl.id).private,false);

    const data={repository:{full_name:name},ref:'refs/heads/'+branch,commits:[{id:sha,message:'GitHub-only',timestamp:when}]};
    const raw=Buffer.from(JSON.stringify(data));
    const signature='sha256='+createHmac('sha256',process.env.GITHUB_WEBHOOK_SECRET).update(raw).digest('hex');
    assert.deepEqual(await github.receive(raw,signature,'push',data),{processed:1});
    list=await github.list(project);
    assert.equal(list.events.find(event=>event.repoId===gh.id).title,'GitHub-only');
    assert.equal(list.events.find(event=>event.repoId===gl.id&&event.kind==='commit').title,'Release notes');
  } finally{
    global.fetch=realFetch;
    for(const [key,value] of Object.entries(vars))
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    await storage.onApplicationShutdown();
  }
});

test('delivery evidence disambiguates two providers sharing a path and rejects mismatched event provenance',()=>{
  const {gitProofReport}=require('../dist/api/shared/git-proof.js');
  const glUrl='https://gitlab.com/team/atlas/-/merge_requests/42';
  const ghUrl='https://github.com/team/atlas/pull/42';
  const repos=[{id:'repo-gitlab',provider:'gitlab',name,branch},{id:'repo-github',provider:'github',name,branch}];
  const ticket={id:'ticket',code:'FIX-42',name:'Review',evidence:glUrl};
  const event={id:'event',repoId:'repo-github',kind:'pull_request',title:'FIX-42',link:glUrl,status:'closed',ref:branch,occurredAt:when};
  const [unobserved]=gitProofReport([ticket],repos,[event]);
  assert.equal(unobserved.proofs[0].status,'unknown');
  const [resolved]=gitProofReport([ticket],repos,[
    {...event,id:'gl',repoId:'repo-gitlab',status:'merged'},
    {...event,id:'gh',link:ghUrl,status:'closed'},
  ]);
  assert.equal(resolved.proofs.length,2);
  assert.deepEqual(resolved.proofs.map(({link,provider,status})=>({link,provider,status})),[
    {link:glUrl,provider:'gitlab',status:'merged'},
    {link:ghUrl,provider:'github',status:'closed'},
  ]);
});

test('a GitLab auxiliary timeout preserves commits and merge requests without retrying', async () => {
  const mock=fakeGitLab();
  let timeouts=0;
  const adapter=gitLabEvidence(undefined,async (input,options)=>{
    if(new URL(input).pathname.endsWith('/pipelines')){
      timeouts++;
      assert(options.signal instanceof AbortSignal);
      throw new DOMException('Timed out in fixture','TimeoutError');
    }
    return mock.fetch(input,options);
  });
  const result=await adapter.read({name,branch});
  assert.equal(timeouts,1);
  assert.deepEqual(result.unavailable,['pipelines']);
  assert.deepEqual(result.events.map(event=>event.kind),['commit','pull_request','pull_request']);

  const essential=gitLabEvidence(undefined,async (input,options)=>{
    if(new URL(input).pathname.endsWith('/repository/commits'))throw new DOMException('Timed out in fixture','TimeoutError');
    return mock.fetch(input,options);
  });
  await assert.rejects(essential.read({name,branch}),error=>error.getStatus()===502);
});

test('invalid optional GitLab data records a sanitized diagnostic and preserves available commits', async () => {
  const warnings=[];
  const sha='b'.repeat(40);
  const adapter=gitLabEvidence(undefined,async (input)=>{
    const path=new URL(input).pathname;
    if(path.endsWith('/pipelines'))return new Response('untrusted invalid payload');
    if(path.endsWith('/merge_requests'))return Response.json({error:'untrusted non-array payload'});
    if(path.endsWith('/repository/commits'))return Response.json([{id:sha,title:'Fixture',committed_date:'2026-12-04T00:00:00Z'}]);
    return Response.json({visibility:'public'});
  },warning=>warnings.push(warning));
  const result=await adapter.read({name:'group/project',branch:'main'});
  assert.deepEqual(result.unavailable,['merge_requests','pipelines']);
  assert.deepEqual(result.events.map(event=>event.kind),['commit']);
  assert.deepEqual(warnings.sort((a,b)=>a.feed.localeCompare(b.feed)),[
    {event:'gitlab_partial_sync',feed:'merge_requests',category:'invalid_response'},
    {event:'gitlab_partial_sync',feed:'pipelines',category:'invalid_response'},
  ]);
});
