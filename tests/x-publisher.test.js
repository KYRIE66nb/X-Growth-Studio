'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { create } = require('../src/core/x-publisher');

const owner = 'StudioDemo';
const client = 'studio-test';
const redirect = 'https://demo.chromiumapp.org/x-oauth2';
const job = { id:'123', batchId:'batch-1', owner, status:'running', autoPublish:true, approvedText:'A reviewed post.' };
const yes = async () => true;
const skipped = e => e.needsCheck === false;
const uncertain = e => e.needsCheck === true;

function fixture() {
  const memory = {};
  const f = {
    now: 1000, requests: [], callbacks: [], user: { id:'42', username:owner }, posts: [],
    authorize: uri => uri,
    reply: () => Response.json({ data:{ id:'2222222222222222222' } }, { status:201 }),
    grant: { token_type:'bearer', expires_in:3600, access_token:'test-access', refresh_token:'test-renew',
      scope:'tweet.read users.read tweet.write offline.access' },
  };
  const chrome = {
    identity: {
      getRedirectURL: path => 'https://demo.chromiumapp.org/' + path,
      async launchWebAuthFlow({ url, interactive }) {
        const target = new URL(url);
        f.callbacks.push({ target, interactive });
        const location = new URL(redirect);
        location.searchParams.set('state', target.searchParams.get('state'));
        location.searchParams.set('code', 'demo-code');
        return f.authorize(location).href;
      },
    },
    storage:{ session:{
      async get(key) { return { [key]:structuredClone(memory[key]) }; },
      async set(values) { Object.assign(memory, structuredClone(values)); },
      async remove(key) { delete memory[key]; },
    } },
  };
  async function fetch(url, init) {
    f.requests.push({ url, init });
    switch (url) {
      case 'https://api.x.com/2/oauth2/token': return Response.json(f.grant);
      case 'https://api.x.com/2/users/me':
        if (f.onIdentity) await f.onIdentity();
        return Response.json({ data:f.user });
      case 'https://api.x.com/2/tweets':
        f.posts.push(JSON.parse(init.body));
        return f.reply();
      default: throw Error('Unexpected network destination');
    }
  }
  f.pub = create(chrome, { fetch, now:()=>f.now });
  f.connect = () => f.pub.connect(owner, client);
  return f;
}

test('OAuth uses a fresh PKCE challenge, validates the owner, and exposes only status', async () => {
  const f = fixture();
  assert.deepEqual(await f.pub.status(owner), { connected:false, canFollow:false, redirectUri:redirect, expiresAt:0, refreshable:false });
  assert.equal(f.callbacks.length, 0);
  assert.deepEqual(await f.connect(), { connected:true, canFollow:false, redirectUri:redirect, expiresAt:3601000, refreshable:true });
  const { target, interactive } = f.callbacks[0];
  const params = target.searchParams;
  const exchange = f.requests[0].init;
  assert.equal(target.origin + target.pathname, 'https://x.com/i/oauth2/authorize');
  assert.equal(interactive, true);
  assert.equal(params.get('redirect_uri'), redirect);
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.get('scope'), 'users.read tweet.read tweet.write offline.access');
  assert.equal(exchange.body.get('client_id'), client);
  assert.equal(exchange.body.get('grant_type'), 'authorization_code');
  assert.equal(exchange.body.get('code'), 'demo-code');
  assert.equal(exchange.body.has('client_secret'), false);
  const verifier = exchange.body.get('code_verifier');
  assert.match(verifier, /^[a-zA-Z0-9_-]{43,128}$/);
  assert.equal(params.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
  assert.equal((await f.pub.status('Other')).connected, false);
  assert.equal((await f.pub.status('@studiodemo')).connected, true);
  assert.equal((await f.pub.disconnect(owner)).connected, false);
  await assert.rejects(f.pub.publish(job, yes), skipped);
  await f.connect();
  assert.notEqual(f.callbacks[1].target.searchParams.get('state'), params.get('state'));
  assert.notEqual(f.callbacks[1].target.searchParams.get('code_challenge'), params.get('code_challenge'));
});

test('authorization rejects cancellation, ambiguous callbacks, a different account and missing write scope', async () => {
  for (const change of [
    uri => { uri.pathname = '/other'; },
    uri => { uri.hostname = 'other.example.org'; },
    uri => { uri.searchParams.set('state', 'bad'); },
    uri => { uri.searchParams.append('code', 'extra'); },
    uri => { uri.searchParams.set('error', 'access_denied'); },
    () => { throw Error('not completed'); },
  ]) {
    const f = fixture();
    f.authorize = uri => { change(uri); return uri; };
    await assert.rejects(f.connect(), skipped);
    assert.equal(f.requests.length, 0);
  }
  const wrong = fixture();
  wrong.user.username = 'Other';
  await assert.rejects(wrong.connect(), skipped);
  assert.equal((await wrong.pub.status(owner)).connected, false);
  const scope = fixture();
  scope.grant.scope = 'tweet.read users.read';
  await assert.rejects(scope.connect(), skipped);
});

test('one text-only POST after refresh, identity validation and final approval', async () => {
  const f = fixture();
  await f.connect();
  f.now += 3600001;
  f.grant.access_token = 'renewed-test';
  f.grant.refresh_token = 'next-test';
  let checks = 0;
  assert.deepEqual(await f.pub.publish(job, async () => { checks++; return true; }),
    { ok:true, published:true, draftText:job.approvedText, postId:'2222222222222222222' });
  assert.ok(checks >= 3);
  assert.deepEqual(f.posts, [{ text:job.approvedText }]);
  assert.equal(f.requests[2].init.body.get('grant_type'), 'refresh_token');
  assert.equal(f.requests[2].init.body.get('refresh_token'), 'test-renew');
  assert.equal(f.requests[3].url, 'https://api.x.com/2/users/me');
  assert.equal(f.requests[4].init.headers.Authorization, 'Bearer renewed-test');
  assert.equal(f.requests[4].init.method, 'POST');
  for (const { init } of f.requests) {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
  }
});

test('only opted-in running batches, no cross-account sends or modified text', async () => {
  const f = fixture();
  await f.connect();
  for (const patch of [
    { status:'scheduled' }, { autoPublish:'true' }, { approvedText:'  ' }, { approvedText:'a'.repeat(281) },
    { batchId:'' }, { owner:'other' }, { replyToId:'100' },
  ]) await assert.rejects(f.pub.publish({...job,...patch}, yes), skipped);
  await assert.rejects(f.pub.publish(job, async () => false), skipped);
  const copy = {...job};
  f.onIdentity = () => { copy.approvedText = 'changed'; };
  await assert.rejects(f.pub.publish(copy, yes), skipped);
  f.user.id = '99';
  await assert.rejects(f.pub.publish(job, yes), skipped);
  assert.equal(f.posts.length, 0);
});

test('pausing or disconnecting while checking the account stops submission', async () => {
  const f = fixture();
  await f.connect();
  let enabled = true;
  f.onIdentity = () => { enabled = false; };
  await assert.rejects(f.pub.publish(job, async () => enabled), skipped);
  f.onIdentity = () => f.pub.disconnect(owner);
  await assert.rejects(f.pub.publish(job, yes), skipped);
  assert.equal((await f.pub.status(owner)).connected, false);
  assert.equal(f.posts.length, 0);
});

test('missing, malformed or ambiguous receipts never trigger a second POST', async () => {
  for (const reply of [() => Response.json({ data:{} }), () => Response.json({ data:{ id:101 } }),
    () => new Response('not JSON'), () => new Response('', {status:502}),
    () => { throw Error('test-access'); }]) {
    const f = fixture();
    await f.connect();
    f.reply = reply;
    await assert.rejects(f.pub.publish(job, yes), e => uncertain(e) && !e.message.includes('test-access'));
    assert.equal(f.posts.length, 1);
  }
  const f = fixture();
  await f.connect();
  f.reply = () => new Response('test-access', {status:429});
  await assert.rejects(f.pub.publish(job, yes), e => skipped(e) && /429/.test(e.message) && !e.message.includes('test-access'));
  assert.equal(f.posts.length, 1);
});

test('an expired non-renewable authorization never prompts in the background', async () => {
  const f = fixture();
  delete f.grant.refresh_token;
  await f.connect();
  f.now += 3600001;
  assert.equal((await f.pub.status(owner)).connected, false);
  await assert.rejects(f.pub.publish(job, yes), skipped);
  assert.equal(f.callbacks.length, 1);
  assert.equal(f.posts.length, 0);
});

test('scheduler consumes an API receipt once, retains unknown, and does not retry after restart', async () => {
  const scheduler = require('../src/core/scheduler');
  const f = fixture();
  await f.connect();
  const memory = {};
  const chrome = {
    storage: { local: {
      async get(key) { return { [key]:structuredClone(memory[key]) }; },
      async set(values) { Object.assign(memory, structuredClone(values)); },
    } },
    alarms: { async create() {}, async clear() {} },
  };
  const start = () => scheduler.createScheduler(chrome, { now:()=>f.now, publishBatch:f.pub.publish });
  const engine = start();
  const request = action => ({ type:'xguru:schedule', action, owner });
  const when = f.now + 120000;
  const result = await engine.handleMessage({
    ...request('batch'), autoPublish:true, confirmed:true,
    items:[{ when, approvedText:job.approvedText }, { when:when+3600000, approvedText:'Second approved post.' }],
  });
  assert.equal(result.ok, true, result.error);
  const alarms = result.jobs.map(item => ({ name:scheduler.ALARM_PREFIX + item.id }));
  f.now = when;
  await engine.handleAlarm(alarms[0]);
  f.now += 3600000;
  f.reply = () => Response.json({ data:{} });
  await engine.handleAlarm(alarms[1]);
  const restarted = start();
  await restarted.ready;
  for (const alarm of alarms) await restarted.handleAlarm(alarm);
  const { jobs } = await restarted.handleMessage(request('list'));
  assert.deepEqual(jobs.map(item => item.status), ['sent', 'unknown']);
  assert.equal(jobs[0].postId, '2222222222222222222');
  assert.deepEqual(f.posts, [{ text:job.approvedText }, { text:'Second approved post.' }]);
});
