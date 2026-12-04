const assert = require('node:assert/strict');
const { test } = require('node:test');
const { generateKeyPairSync, verify } = require('node:crypto');
const { mkdtemp, rm, stat } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { GitHubApp } = require('../dist/api/api/github-app.js');
const { localBrowser, localOrigin } = require('../dist/api/api/local.js');

const origin = 'http://127.0.0.1:4310';
const host = { host: '127.0.0.1:4310', 'x-atrium-local': '1' };

test('only the configured loopback origin can use the local browser mode', () => {
  process.env.ATRIUM_SERVE_WEB = 'true';
  process.env.ATRIUM_LOCAL_ORIGIN = origin;
  assert.equal(localBrowser({ ...host, 'sec-fetch-site': 'same-origin', origin }), true);
  assert.equal(localBrowser({ host: host.host }), false);
  assert.equal(localBrowser({ ...host, origin: 'https://other.example' }), false);
  assert.equal(localBrowser({ ...host, 'sec-fetch-site': 'same-site' }), false);
  assert.equal(localBrowser({ ...host, host: 'other.example' }), false);
  assert.equal(localBrowser({ ...host, 'x-forwarded-for': '10.0.0.2' }), false);
  process.env.ATRIUM_LOCAL_ORIGIN = 'http://0.0.0.0:4310';
  assert.throws(localOrigin);
  process.env.ATRIUM_LOCAL_ORIGIN = origin;
});

test('GitHub App registers its private key locally and requests read-only repo-scoped tokens', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'atrium-github-'));
  process.env.ATRIUM_GITHUB_APP_DIR = temp;
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const app = new GitHubApp();
  const installation = { id: 12, repository_selection: 'all', account: { login: 'example' }, permissions: { contents: 'read', pull_requests: 'read', actions: 'read' } };
  const realFetch = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(options.redirect, 'error');
    if (url.pathname === '/app-manifests/test-placeholder/conversions') {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, undefined);
      return Response.json({ id: 481, slug: 'atrium-local-example', pem });
    }
    const parts = options.headers.Authorization.slice(7).split('.');
    assert.equal(verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), publicKey, Buffer.from(parts[2], 'base64url')), true);
    assert.equal(JSON.parse(Buffer.from(parts[1], 'base64url')).iss, '481');
    if (url.pathname === '/app/installations') return Response.json([installation]);
    if (url.pathname === '/repos/example/shenron/installation') return Response.json(installation);
    if (url.pathname === '/app/installations/12/access_tokens') {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.repositories, ['shenron']);
      assert.deepEqual(body.permissions, installation.permissions);
      return Response.json({ token: 'test-ephemeral-token' });
    }
    throw new Error('Unexpected mocked GitHub request');
  };
  try {
    assert.equal((await app.status()).state, 'unregistered');
    const flow = await app.begin();
    assert.equal(flow.manifest.public, false);
    assert.deepEqual(flow.manifest.hook_attributes, { url: 'https://github.com/', active: false });
    assert.deepEqual(flow.manifest.default_permissions, { ...installation.permissions, issues: 'read' });
    assert.match(flow.action, /^https:\/\/github\.com\/settings\/apps\/new\?state=[a-f0-9]{64}$/);
    await app.register('test-placeholder');
    assert.equal((await stat(join(temp, 'github-app.json'))).mode & 0o777, 0o600);
    const status = await app.status();
    assert.deepEqual(status.accounts, [{ login: 'example', selection: 'all' }]);
    assert.ok(!JSON.stringify(status).includes('PRIVATE KEY'));
    assert.equal(await app.tokenFor('example/shenron'), 'test-ephemeral-token');
    installation.permissions.issues = 'read';
    assert.equal(await app.tokenFor('example/shenron'), 'test-ephemeral-token');
    await assert.rejects(() => app.tokenFor('other/not-installed'));
  } finally {
    global.fetch = realFetch;
    await rm(temp, { recursive: true, force: true });
    delete process.env.ATRIUM_GITHUB_APP_DIR;
  }
});
