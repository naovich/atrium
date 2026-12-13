const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');

const sha = '1'.repeat(40);
const digest = 'sha256:' + '2'.repeat(64);
const next = 'ghcr.io/naovich/atrium:' + sha;
const prior = 'ghcr.io/naovich/atrium:' + '3'.repeat(40);

function fixture(t, scenario) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'atrium-deploy-test-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const n of ['secrets','state']) fs.mkdirSync(join(dir,n),{mode:0o700});
  fs.writeFileSync(join(dir,'secrets/owner.sha256'), 'dummy');
  fs.writeFileSync(join(dir,'.env.production'), 'POSTGRES_PASSWORD=fake\n', {mode:0o600});
  fs.writeFileSync(join(dir,'compose.production.yaml'), 'old config');
  fs.writeFileSync(join(dir,'.compose-1-1.incoming.yaml'), 'new config');
  const put = (name,body)=>fs.writeFileSync(join(bin,name), '#!/usr/bin/env bash\nset -euo pipefail\n'+body+'\n',{mode:0o755});
  put('id','if [[ "$*" == -un ]]; then echo deploy; else exit 1; fi');
  put('stat','if [[ "$*" == *state ]]; then echo 1000; elif [[ "$*" == *.env.production ]]; then printf "600:%s\\n" "$EUID"; else printf "700:%s\\n" "$EUID"; fi');
  put('flock',':');
  put('docker',`
    printf '%s|%s\\n' "${'$'}{ATRIUM_IMAGE:-}" "$*" >> "$TRACE"
    if [[ "$*" == *'config --images db'* ]]; then echo postgres:17.12-alpine3.24; exit; fi
    if [[ "$*" == *'volume inspect'* ]]; then
      if [[ "$SCENARIO" == missing-volume ]]; then exit 1; fi
      echo atrium-production/pgdata; exit
    fi
    if [[ "$1" == run && "$SCENARIO" == empty-volume ]]; then exit 1; fi
    if [[ "$*" == *'ps --all -q db' && "$SCENARIO" == cold-db ]]; then exit; fi
    if [[ "$*" == *'ps --all -q db' || "$*" == *'ps --status running -q db' ]]; then echo db-id; exit; fi
    if [[ "$*" == *'ps --status running -q app' ]]; then
      if [[ "$SCENARIO" != cold-app && "$SCENARIO" != cold-db ]]; then echo app-id; fi
      exit
    fi
    if [[ "$*" == *'.State.Running'* ]]; then echo true; exit; fi
    if [[ "$*" == *'inspect --format'*'/var/lib/postgresql/data'* ]]; then
      if [[ "$SCENARIO" == wrong-volume ]]; then echo unexpected; else echo atrium-production_pgdata; fi
      exit
    fi
    if [[ "$*" == *'.Config.Image'* ]]; then echo "$PRIOR"; exit; fi
    if [[ "$*" == *'.Destination "/var/lib/atrium"'* ]]; then echo "$PWD/state"; exit; fi
    if [[ "$*" == *'pg_dump '* ]]; then
      [[ "$SCENARIO" != bad-backup ]] || exit 3
      echo archive; exit
    fi
    if [[ "$*" == *'pg_restore --list' ]]; then cat >/dev/null; exit; fi
    if [[ "$1" == login ]]; then cat >/dev/null; exit; fi
    if [[ "$*" == *'RepoDigests'* ]]; then echo "ghcr.io/naovich/atrium@$DIGEST"; exit; fi
    if [[ "$*" == *'up -d '* && "$*" != *'--no-deps'* && "$SCENARIO" == rollback ]]; then exit 3; fi
    exit 0
  `);
  put('curl', 'if [[ "$*" == *api/health* ]]; then echo \'{"status":"ok"}\'; else printf 401; fi');
  const script=fs.readFileSync('deploy/deploy-from-github.sh','utf8').replaceAll('/srv/apps/atrium',dir);
  const trace=join(dir,'trace');
  const outcome=spawnSync('bash',['-c',script,'--',sha,digest,'1-1','atrium-ci'],{
    input:'fictional-ci-token-for-a-test\n',
    cwd:dir, encoding:'utf8',
    env:{...process.env,PATH:bin+':'+process.env.PATH,HOME:dir,TRACE:trace,SCENARIO:scenario,DIGEST:digest,PRIOR:prior}
  });
  const calls=fs.existsSync(trace)?fs.readFileSync(trace,'utf8'):'';
  return {dir,outcome,calls};
}

test('the deploy workflow is gated on an explicit migration confirmation and uses pinned SSH',()=>{
  const workflow=fs.readFileSync('.github/workflows/deploy.yml','utf8');
  assert.match(workflow,/ATRIUM_SERVER_MIGRATION_CONFIRMED == 'true'/);
  assert.match(workflow,/SSH_USER" == deploy/);
  assert.match(workflow,/StrictHostKeyChecking=yes/);
  assert.doesNotMatch(workflow,/StrictHostKeyChecking=no|sudo|nginx -s reload/);
});

test('release backs up PostgreSQL before restarting the app and persists the validated version',t=>{
  const {dir,outcome,calls}=fixture(t,'healthy');
  assert.equal(outcome.status,0,outcome.stderr);
  assert.ok(calls.indexOf('pg_dump')<calls.indexOf('up -d'));
  assert.ok(calls.indexOf('pg_restore --list')<calls.indexOf('up -d'));
  assert.match(fs.readFileSync(join(dir,'.atrium-release.env'),'utf8'),new RegExp(sha));
  assert.equal(fs.readFileSync(join(dir,'compose.production.yaml'),'utf8'),'new config');
  assert.equal(fs.readFileSync(join(dir,'.env.production'),'utf8'),'POSTGRES_PASSWORD=fake\n');
});
test('migration and backup checks prevent any rollout against the wrong volume or missing backup',t=>{
  for(const scenario of ['wrong-volume','bad-backup','missing-volume','empty-volume']){
    const {dir,outcome,calls}=fixture(t,scenario);
    assert.notEqual(outcome.status,0);
    assert.doesNotMatch(calls,/up -d/);
    assert.equal(fs.readFileSync(join(dir,'compose.production.yaml'),'utf8'),'old config');
  }
});
test('a failed rollout attempts one app-only rollback and never restores the database',t=>{
  const {dir,outcome,calls}=fixture(t,'rollback');
  assert.notEqual(outcome.status,0);
  assert.match(calls,new RegExp(prior.replaceAll('.','\\.')+'\\|.*--no-deps.* app$','m'));
  assert.equal((calls.match(/pg_restore/g)||[]).length,1);
  assert.match(calls,/pg_restore --list/);
  assert.equal(fs.readFileSync(join(dir,'compose.production.yaml'),'utf8'),'old config');
  assert.equal(fs.existsSync(join(dir,'.atrium-release.env')),false);
});

test('recovers a stopped app and an absent DB container without bootstrapping a new database',t=>{
  for(const scenario of ['cold-app','cold-db']){
    const {dir,outcome,calls}=fixture(t,scenario);
    assert.equal(outcome.status,0,outcome.stderr);
    assert.match(calls,/source=atrium-production_pgdata,target=\/existing,readonly/);
    const backup=calls.indexOf('pg_dump');
    assert.ok(backup>=0&&backup<calls.indexOf('--remove-orphans'));
    if(scenario==='cold-db')assert.ok(calls.indexOf('--wait-timeout 120 db')<backup);
    assert.equal(fs.readFileSync(join(dir,'compose.production.yaml'),'utf8'),'new config');
  }
});

function sshRetry(t, outcomes) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'atrium-ssh-retry-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(join(dir, 'outcomes'), outcomes.join('\n') + '\n');
  fs.writeFileSync(join(bin, 'fakessh'), `#!/usr/bin/env bash
n=$(( $(cat "$DIR/count" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$DIR/count"
line="$(sed -n "\${n}p" "$DIR/outcomes")"
code="\${line%%:*}"; msg="\${line#*:}"
[[ -z "$msg" ]] || echo "$msg" >&2
exit "$code"
`, { mode: 0o755 });
  fs.writeFileSync(join(bin, 'sleep'), '#!/usr/bin/env bash\necho "$1" >> "$DIR/sleeps"\n', { mode: 0o755 });
  const outcome = spawnSync('bash', ['-c', 'set -euo pipefail; source deploy/ssh-retry.sh; ssh_retry sonde fakessh'], {
    encoding: 'utf8', env: { ...process.env, PATH: bin + ':' + process.env.PATH, DIR: dir }
  });
  const read = n => fs.existsSync(join(dir, n)) ? fs.readFileSync(join(dir, n), 'utf8').trim() : '';
  return { outcome, calls: Number(read('count') || 0), sleeps: read('sleeps').split('\n').filter(Boolean) };
}
const timedOut = '255:ssh: connect to host example port 22: Connection timed out';

test('an unreachable server is retried with growing pauses and a visible warning', t => {
  const { outcome, calls, sleeps } = sshRetry(t, [timedOut, timedOut, '0:']);
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, ['15', '30']);
  assert.match(outcome.stdout, /tentative 2\/5 dans 15 s/);
  assert.match(outcome.stdout, /::warning::.*tentative 3\/5/);
});
test('a server still unreachable after 5 attempts fails clearly', t => {
  const { outcome, calls, sleeps } = sshRetry(t, Array(6).fill(timedOut));
  assert.equal(outcome.status, 255);
  assert.equal(calls, 5);
  assert.deepEqual(sleeps, ['15', '30', '60', '120']);
  assert.match(outcome.stderr, /Serveur injoignable en SSH après 5 essais/);
});
test('refused keys, unknown host keys and other errors are never retried', t => {
  for (const line of ['255:deploy@example: Permission denied (publickey).',
                      '255:Host key verification failed.', '1:scp: permission denied']) {
    const { outcome, calls, sleeps } = sshRetry(t, [line, '0:']);
    assert.notEqual(outcome.status, 0);
    assert.equal(calls, 1);
    assert.deepEqual(sleeps, []);
  }
});
test('the workflow retries only reaching the server, never the remote deploy script', () => {
  const workflow = fs.readFileSync('.github/workflows/deploy.yml', 'utf8');
  assert.match(workflow, /ssh_retry sonde ssh -T "\$\{opts\[@\]\}" "\$destination" true/);
  assert.match(workflow, /ssh_retry copie scp /);
  const launch = workflow.split('\n').filter(l => l.includes('"$remote"'));
  assert.equal(launch.length, 1);
  assert.doesNotMatch(launch[0], /ssh_retry|while|for /);
  assert.match(workflow, /ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4/);
  assert.match(workflow, /needs: publish[\s\S]*timeout-minutes: 20/);
});

test('production publishes the app only on the host loopback, never on all interfaces', () => {
  const compose = fs.readFileSync(join(__dirname, '..', 'compose.production.yaml'), 'utf8');
  const published = [...compose.matchAll(/^\s*-\s*"?([^"\n]*:\d+:\d+)"?\s*$/gm)].map(m => m[1]);
  assert.deepEqual(published, ['127.0.0.1:3000:3000']);
});
