'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const S = require('../src/core/scheduler');

function event() {
  const listeners = new Set();
  return { addListener: (fn) => listeners.add(fn), count: () => listeners.size,
    emit(...args) { return [...listeners].map((fn) => fn(...args)); } };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(options = {}) {
  let clock = 1800000000000;
  const storage = { [S.STORAGE_KEY]: structuredClone(options.jobs || []) };
  const alarms = new Map(options.alarms || []);
  const created = [];
  const sent = [];
  let storageError = false;
  let alarmError = false;
  let id = 100;
  const chrome = {
    storage: { local: {
      async get(key) { return { [key]: structuredClone(storage[key]) }; },
      async clear() { for (const key of Object.keys(storage)) delete storage[key]; },
      async set(next) {
        if (storageError) throw new Error('Storage unavailable');
        Object.assign(storage, structuredClone(next));
      },
    } },
    alarms: {
      onAlarm: event(),
      async create(name, info) {
        if (alarmError) throw new Error('Alarm unavailable');
        alarms.set(name, { name, scheduledTime: info.when });
      },
      async clear(name) { return alarms.delete(name); },
      async getAll() { return [...alarms.values()]; },
    },
    runtime: { onMessage: event(), onStartup: event(), onInstalled: event() },
    tabs: {
      async query() { return options.tabs === undefined ? [{ id: 7, url: 'https://x.com/home', active: true }] : options.tabs; },
      async create(info) {
        created.push(info);
        return { id: ++id, ...info };
      },
      async sendMessage(tabId, message, sendOptions) {
        sent.push({ tabId, message: structuredClone(message), sendOptions });
        if (options.send) return options.send(tabId, message, storage, chrome);
        return message.type === 'xguru:schedule-ready' ? { ok: true } : { ok: true, draftText: '1234567890123456789' };
      },
    },
  };
  const scheduler = (options.install ? S.install : S.createScheduler)(chrome, {
    now: () => clock, pollMs: 1, readyTimeoutMs: 30, probeTimeoutMs: 5, runTimeoutMs: 20, ...options.schedulerOptions,
  });
  return { chrome, scheduler, alarms, created, sent, storage,
    now: () => clock, setNow: (next) => { clock = next; },
    storageError: (value) => { storageError = value; }, alarmError: (value) => { alarmError = value; },
    jobs: () => storage[S.STORAGE_KEY],
    request: (action, extra = {}) => scheduler.handleMessage({ type: 'xguru:schedule', action, owner: 'Alice', ...extra }),
    alarm: (id) => scheduler.handleAlarm({ name: S.ALARM_PREFIX + id }),
  };
}

function pending(id, when, extra = {}) {
  return { id, owner: 'Alice', topic: 'Build useful tools', when, providerId: 'glm', model: '', baseUrl: '', status: 'scheduled', ...extra };
}

test('CRUD persists account-scoped schedules and idempotent additions without any generation call', async () => {
  const f = fixture();
  await f.scheduler.ready;
  const when = f.now() + 60000;
  const input = { id: 'once', owner: '@Alice', topic: '  Build useful tools  ', when, providerId: 'glm', model: ' glm-5.3-flash ' };
  let result = await f.request('add', input);
  assert.equal(result.ok, true);
  assert.deepEqual(result.jobs, [pending('once', when, { providerId: 'glm', model: 'glm-5.3-flash' })]);
  assert.equal(f.alarms.get(S.ALARM_PREFIX + 'once').scheduledTime, when);
  assert.equal((await f.request('add', input)).jobs.length, 1);
  assert.equal((await f.request('add', { ...input, id: undefined })).jobs.length, 1);
  assert.equal((await f.request('add', { ...input, topic: 'different' })).ok, false);
  assert.deepEqual((await f.request('list', { owner: 'Bob' })).jobs, []);
  assert.equal((await f.request('cancel', { id: 'once', owner: 'Bob' })).ok, false);
  assert.equal((await f.request('remove', { id: 'once', owner: 'Bob' })).ok, false);
  result = await f.request('cancel', { id: 'once', owner: 'alice' });
  assert.equal(result.jobs[0].status, 'cancelled');
  assert.equal((await f.request('cancel', { id: 'once' })).ok, true);
  assert.equal(f.alarms.size, 0);
  await f.alarm('once');
  assert.deepEqual(f.sent, []);
  assert.deepEqual((await f.request('remove', { id: 'once' })).jobs, []);
  assert.deepEqual(f.jobs(), []);
});

test('invalid topics, identities, times, providers and API destinations never create jobs or alarms', async () => {
  const f = fixture();
  await f.scheduler.ready;
  const input = { id: 'test', topic: 'topic', when: f.now() + 60000 };
  for (const invalid of [
    { owner: '../Bob' }, { id: '../schedule' }, { topic: ' ' }, { topic: 'x'.repeat(1001) },
    { when: f.now() }, { when: NaN }, { when: Infinity }, { when: String(input.when) },
    { providerId: 'unknown' }, { providerId: 'unsupported' }, { model: 'x'.repeat(201) }, { baseUrl: 'not a URL' },
    { baseUrl: 'http://example.com/v1' }, { baseUrl: 'https://name@example.com/v1' },
    { baseUrl: 'http://localhost.evil.test/v1' }, { baseUrl: 'https://*.example.com/v1' },
  ]) {
    const result = await f.request('add', { ...input, ...invalid });
    assert.equal(result.ok, false, JSON.stringify(invalid));
    assert.ok(result.error);
  }
  assert.equal((await f.request('unknown')).ok, false);
  assert.deepEqual(f.jobs(), []);
  assert.equal(f.alarms.size, 0);
  assert.deepEqual(f.sent, []);
  for (const [index, providerId] of ['glm', 'openai-compatible'].entries()) {
    assert.equal((await f.request('add', { ...input, id: `valid-${index}`, providerId, baseUrl: 'http://[::1]:11434/v1/' })).ok, true);
  }
  assert.equal(f.jobs()[0].baseUrl, 'http://[::1]:11434/v1');
});

test('duplicate alarm events dispatch once to a ready existing X tab after a durable running claim', async () => {
  const begun = deferred();
  const release = deferred();
  const f = fixture({
    tabs: [{ id: 99, url: 'https://example.com/', active: true }, { id: 8, url: 'https://x.com/home', active: false }, { id: 7, url: 'https://x.com/Alice', active: true }],
    async send(tabId, message, storage) {
      assert.equal(storage[S.STORAGE_KEY][0].status, 'running');
      if (message.type === 'xguru:schedule-ready') return { ok: true };
      begun.resolve();
      await release.promise;
      return { ok: true, draftText: '2345678901234567890' };
    },
  });
  await f.scheduler.ready;
  const when = f.now() + 1000;
  await f.request('add', { id: 'once', topic: 'topic', when });
  f.setNow(when);
  const first = f.alarm('once');
  const second = f.alarm('once');
  await begun.promise;
  assert.equal((await f.request('cancel', { id: 'once' })).ok, false);
  assert.equal((await f.request('remove', { id: 'once' })).ok, false);
  release.resolve();
  await Promise.all([first, second]);
  await f.alarm('once');
  assert.deepEqual(f.sent.map((entry) => [entry.tabId, entry.message.type]), [[7, 'xguru:schedule-ready'], [7, 'xguru:schedule-run']]);
  assert.deepEqual(f.sent[0].sendOptions, { frameId: 0 });
  assert.equal(f.created.length, 0);
  assert.equal(f.jobs()[0].status, 'ready');
  assert.equal(f.jobs()[0].draftText, '2345678901234567890');
  assert.equal(f.alarms.size, 0);
});

test('a failed ready probe may use another existing tab without opening a new one', async () => {
  const f = fixture({
    tabs: [{ id: 7, url: 'https://x.com/home', active: true }, { id: 8, url: 'https://twitter.com/home', active: false }],
    send(tabId, message) {
      if (message.type === 'xguru:schedule-ready') return { ok: tabId === 8 };
      return { ok: true, draftText: '1234' };
    },
  });
  await f.scheduler.ready;
  await f.request('add', { id: 'once', topic: 'topic', when: f.now() + 1000 });
  f.setNow(f.now() + 1000);
  await f.alarm('once');
  assert.equal(f.created.length, 0);
  assert.equal(f.sent.at(-1).tabId, 8);
  assert.equal(f.jobs()[0].status, 'ready');
});

test('creates an inactive home tab only when existing tabs are not ready, then retries readiness only', async () => {
  let probes = 0;
  const f = fixture({
    send(tabId, message) {
      if (message.type === 'xguru:schedule-ready') {
        if (tabId === 7) return { ok: false };
        if (++probes === 1) throw new Error('Receiving end does not exist');
        return { ok: true };
      }
      return { ok: true, draftText: '1234' };
    },
  });
  await f.scheduler.ready;
  await f.request('add', { id: 'once', topic: 'topic', when: f.now() + 1000 });
  f.setNow(f.now() + 1000);
  await f.alarm('once');
  assert.deepEqual(f.created, [{ url: 'https://x.com/home', active: false }]);
  assert.equal(f.sent[0].tabId, 7);
  const runs = f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run');
  assert.equal(runs.length, 1);
  assert.equal(runs[0].tabId, 101);
  assert.equal(f.jobs()[0].status, 'ready');
});

test('an unavailable or wrong logged-in account never receives a generation message', async () => {
  const f = fixture({ send: () => ({ ok: false, error: 'Different account' }), schedulerOptions: { readyTimeoutMs: 8 } });
  await f.scheduler.ready;
  await f.request('add', { id: 'once', topic: 'topic', when: f.now() + 1000 });
  f.setNow(f.now() + 1000);
  await f.alarm('once');
  assert.equal(f.sent.some((entry) => entry.message.type === 'xguru:schedule-run'), false);
  assert.equal(f.jobs()[0].status, 'failed');
  assert.match(f.jobs()[0].error, /sign in to @Alice/);
  assert.equal(f.created.length, 1);
});

test('restart recreates missing alarms, skips jobs over 15 minutes late and never retries interrupted runs', async () => {
  const now = 1800000000000;
  const f = fixture({ jobs: [
    pending('future', now + 60000), pending('due', now - S.MAX_LATENESS_MS),
    pending('late', now - S.MAX_LATENESS_MS - 1), pending('uncertain', now - 1000, { status: 'running' }),
    pending('ready', now - 2000, { status: 'ready', draftText: '1234' }),
  ], alarms: [
    ['other', { name: 'other' }],
    [S.ALARM_PREFIX + 'orphan', { name: S.ALARM_PREFIX + 'orphan' }],
  ] });
  await f.scheduler.idle();
  const jobs = new Map(f.jobs().map((job) => [job.id, job]));
  assert.equal(jobs.get('future').status, 'scheduled');
  assert.equal(jobs.get('due').status, 'ready');
  assert.equal(jobs.get('late').status, 'missed');
  assert.equal(jobs.get('uncertain').status, 'failed');
  assert.match(jobs.get('uncertain').error, /interrupted/);
  assert.equal(jobs.get('ready').status, 'ready');
  assert.deepEqual([...f.alarms.keys()].sort(), ['other', S.ALARM_PREFIX + 'future'].sort());
  assert.deepEqual(f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run').map((entry) => entry.message.job.id), ['due']);
  await f.scheduler.restore();
  await f.alarm('uncertain');
  await f.alarm('due');
  assert.equal(f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run').length, 1);
});

test('early alarms are rearmed and jobs that become too late while waiting for readiness are skipped', async () => {
  let f;
  f = fixture({ send(tabId, message) {
    if (message.type === 'xguru:schedule-ready') {
      f.setNow(f.now() + S.MAX_LATENESS_MS + 1);
      return { ok: true };
    }
    throw new Error('Must never generate');
  } });
  await f.scheduler.ready;
  const when = f.now() + 1000;
  await f.request('add', { id: 'once', topic: 'topic', when });
  await f.alarm('once');
  assert.deepEqual(f.sent, []);
  assert.equal(f.jobs()[0].status, 'scheduled');
  assert.equal(f.alarms.get(S.ALARM_PREFIX + 'once').scheduledTime, when);
  f.setNow(when);
  await f.alarm('once');
  assert.equal(f.jobs()[0].status, 'missed');
  assert.equal(f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run').length, 0);
});

test('dispatch rejection, missing draft and timeout never fall back or retry', async () => {
  for (const mode of ['reject', 'unconfirmed', 'timeout', 'failure']) {
    const f = fixture({
      send(tabId, message) {
        if (message.type === 'xguru:schedule-ready') return { ok: true };
        if (mode === 'reject') throw new Error('Tab closed after request');
        if (mode === 'unconfirmed') return { ok: true };
        if (mode === 'failure') return { ok: false, error: 'Generation failed' };
        return new Promise(() => {});
      },
      schedulerOptions: { runTimeoutMs: 5 },
    });
    await f.scheduler.ready;
    const when = f.now() + 1000;
    const input = { id: 'once', topic: 'topic', when };
    await f.request('add', input);
    f.setNow(when);
    await f.alarm('once');
    assert.equal(f.jobs()[0].status, 'failed', mode);
    assert.ok(f.jobs()[0].error);
    assert.equal((await f.request('add', input)).ok, true, 'retrying the same ID returns its existing outcome');
    await f.scheduler.restore();
    await f.alarm('once');
    assert.equal(f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run').length, 1, mode);
    assert.equal(f.created.length, 0);
    const restarted = fixture({ jobs: f.jobs(), send() { throw new Error('Must never retry'); } });
    await restarted.scheduler.idle();
    await restarted.alarm('once');
    assert.deepEqual(restarted.sent, []);
  }
});

test('concurrent adds do not lose records and concurrent jobs serialize generation', async () => {
  const begun = deferred();
  const release = deferred();
  let running = 0;
  let maxRunning = 0;
  const f = fixture({ async send(tabId, message) {
    if (message.type === 'xguru:schedule-ready') return { ok: true };
    maxRunning = Math.max(maxRunning, ++running);
    if (message.job.id === 'a') { begun.resolve(); await release.promise; }
    running--;
    return { ok: true, draftText: message.job.id === 'a' ? '1' : '2' };
  } });
  await f.scheduler.ready;
  const when = f.now() + 1000;
  await Promise.all(['a', 'b', 'c'].map((id) => f.request('add', { id, topic: id, when })));
  assert.equal(f.jobs().length, 3);
  f.setNow(when);
  const a = f.alarm('a');
  const b = f.alarm('b');
  const c = f.alarm('c');
  await begun.promise;
  assert.equal((await f.request('cancel', { id: 'c' })).ok, true, 'a queued job may still be cancelled before it starts');
  release.resolve();
  await Promise.all([a, b, c]);
  assert.equal(maxRunning, 1);
  assert.deepEqual(f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run').map((entry) => entry.message.job.id), ['a', 'b']);
});

test('failed alarm or storage writes cannot produce an uncommitted generation attempt', async () => {
  const f = fixture();
  await f.scheduler.ready;
  const when = f.now() + 1000;
  const input = { id: 'once', topic: 'topic', when };
  f.alarmError(true);
  assert.equal((await f.request('add', input)).ok, false);
  assert.deepEqual(f.jobs(), []);
  f.alarmError(false);
  f.storageError(true);
  assert.equal((await f.request('add', input)).ok, false);
  assert.deepEqual(f.jobs(), []);
  assert.equal(f.alarms.size, 0);
  f.storageError(false);
  await f.request('add', input);
  f.setNow(when);
  f.storageError(true);
  await assert.rejects(f.alarm('once'), /Storage unavailable/);
  assert.equal(f.jobs()[0].status, 'scheduled');
  assert.deepEqual(f.sent, []);
  f.storageError(false);
  assert.equal((await f.request('remove', { id: 'once' })).ok, true);
  await f.alarm('once');
  assert.deepEqual(f.sent, []);
});

test('clearing all extension data revokes cached and readiness-waiting jobs without resurrecting them', async () => {
  const readyStarted = deferred();
  const releaseReady = deferred();
  const f = fixture({ async send(tabId, message) {
    if (message.type === 'xguru:schedule-ready') {
      readyStarted.resolve();
      await releaseReady.promise;
      return { ok: true };
    }
    throw new Error('Reset must revoke dispatch');
  }, schedulerOptions: { probeTimeoutMs: 1000, readyTimeoutMs: 1000 } });
  await f.scheduler.ready;
  const when = f.now() + 1000;
  await f.request('add', { id: 'waiting', topic: 'topic', when });
  await f.request('add', { id: 'cached', topic: 'topic', when: when + 1000 });
  f.setNow(when);
  const run = f.alarm('waiting');
  await readyStarted.promise;
  await f.chrome.storage.local.clear();
  releaseReady.resolve();
  await run;
  f.setNow(when + 1000);
  await f.alarm('cached');
  assert.deepEqual((await f.request('list')).jobs, []);
  assert.equal(f.jobs(), undefined, 'a cleared schedule key stays cleared');
  assert.equal(f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run').length, 0);
  await f.request('add', { id: 'new', topic: 'fresh topic', when: f.now() + 1000 });
  assert.deepEqual(f.jobs().map((job) => job.id), ['new']);
});

test('a reset while a draft is in flight prevents the eventual result from restoring the deleted schedule', async () => {
  const started = deferred();
  const release = deferred();
  const f = fixture({ async send(tabId, message) {
    if (message.type === 'xguru:schedule-ready') return { ok: true };
    started.resolve();
    await release.promise;
    return { ok: true, draftText: '1234' };
  } });
  await f.scheduler.ready;
  const when = f.now() + 1000;
  await f.request('add', { id: 'once', topic: 'topic', when });
  f.setNow(when);
  const run = f.alarm('once');
  await started.promise;
  await f.chrome.storage.local.clear();
  release.resolve();
  await run;
  assert.equal(f.jobs(), undefined);
  await f.alarm('once');
  assert.equal(f.sent.filter((entry) => entry.message.type === 'xguru:schedule-run').length, 1);
});

test('history is bounded without dropping pending jobs and corrupted records cannot dispatch', async () => {
  const now = 1800000000000;
  const history = Array.from({ length: S.MAX_HISTORY + 20 }, (_, index) => pending(`old-${index}`, now - 1000 - index, { status: 'ready', draftText: '1' }));
  const f = fixture({ jobs: [
    ...history, pending('future', now + 1000), pending('bad', now - 1000, { owner: 'bad/owner' }),
    pending('duplicate', now + 1000), pending('duplicate', now + 1000, { status: 'ready', draftText: '1' }),
    pending('malicious', now + 1000, { baseUrl: 'https://user@example.com/' }),
  ] });
  await f.scheduler.idle();
  assert.equal(f.jobs().length, S.MAX_HISTORY + 1);
  assert.equal(f.jobs().filter((job) => job.status === 'scheduled').length, 1);
  assert.equal(f.jobs().filter((job) => job.status === 'ready').length, S.MAX_HISTORY);
  assert.equal(f.jobs().some((job) => ['bad', 'malicious', 'old-119'].includes(job.id)), false);
  await f.alarm('duplicate');
  await f.alarm('bad');
  assert.deepEqual(f.sent, []);
});

test('install registers one set of MV3 listeners, handles asynchronous replies and exposes a browser global', async () => {
  const f = fixture({ install: true });
  await f.scheduler.ready;
  assert.equal(S.install(f.chrome), f.scheduler);
  assert.equal(f.chrome.runtime.onMessage.count(), 1);
  assert.equal(f.chrome.alarms.onAlarm.count(), 1);
  assert.equal(f.chrome.runtime.onStartup.count(), 1);
  assert.equal(f.chrome.runtime.onInstalled.count(), 1);
  assert.deepEqual(f.chrome.runtime.onMessage.emit({ type: 'other' }, {}, () => {}), [false]);
  const response = deferred();
  assert.deepEqual(f.chrome.runtime.onMessage.emit({ type: 'xguru:schedule', action: 'list', owner: 'Alice' }, {}, response.resolve), [true]);
  assert.deepEqual(await response.promise, { ok: true, jobs: [], paused: false });
  assert.equal(await f.scheduler.handleAlarm({ name: 'other' }), false);
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/core/scheduler.js'), 'utf8'), context);
  assert.equal(typeof context.XP.scheduler.install, 'function');
});
test('missing provider configuration creates no record or alarm', async () => {
 const f = fixture({schedulerOptions:{checkProvider:async job=>{if(job.providerId==='glm') throw Error('missing model');}}});
 await f.scheduler.ready;
 const res=await f.request('add',{providerId:'glm',when:f.now()+60000,topic:'Draft'});
 assert.equal(res.ok,false);
 assert.match(res.error,/missing model/);
 assert.equal(f.alarms.size,0);
 assert.deepEqual(f.jobs(),[]);
});
test('a verified preview stays attached to exactly that schedule and survives reload',async()=>{
 const f=fixture({schedulerOptions:{checkProvider:async()=>{throw Error('No model');}}});
 const input={topic:'topic',when:f.now()+120000,providerId:'glm',approvedText:'A checked post.'};
 const res=await f.request('add',input);
 assert.equal(res.ok,true);
 assert.equal(res.jobs[0].approvedText,'A checked post.');
 assert.equal((await f.request('list')).jobs[0].approvedText,'A checked post.');
 assert.equal((await f.request('add',{...input,approvedText:'Another checked post.'})).jobs.length,2);
 for (const approvedText of ['   ', 'word '.repeat(100), null, {}]) {
  const bad=await f.request('add',{...input,approvedText});
  assert.equal(bad.ok,false);
 }
 assert.equal(f.alarms.size,2);
});

test('ready text survives restart without regeneration and is scoped to its owner', async () => {
  const f = fixture({ send: (_, msg) => msg.type === 'xguru:schedule-ready' ? {ok:true} : {ok:true,draftText:'Ready to review'} });
  await f.scheduler.ready;
  const when = f.now() + 60000;
  await f.request('add', { id:'review', topic:'New project', when });
  f.setNow(when);
  await f.alarm('review');
  const restarted = fixture({ jobs:f.jobs() });
  await restarted.scheduler.idle();
  await restarted.alarm('review');
  const result = await restarted.request('list');
  assert.equal(result.jobs[0].status, 'ready');
  assert.equal(result.jobs[0].draftText, 'Ready to review');
  assert.deepEqual((await restarted.request('list', {owner:'Bob'})).jobs, []);
  assert.deepEqual(restarted.sent, []);
});

test('explicit public schedules survive reload and never dispatch twice even after an interrupted response', async () => {
  for (const confirmed of [false,true]) {
    const f=fixture({ send:(_,msg)=> {
      if (msg.type==='xguru:schedule-ready') return {ok:true};
      assert.equal(msg.job.autoPublish,true);
      if(!confirmed) throw Error('Connection lost');
      return {ok:true,published:true,draftText:'Scheduled message'};
    }});
    const when=f.now()+1000;
    const req={id:'launch',topic:'Launch',when,providerId:'x-grok',autoPublish:true};
    const created=await f.request('add',req);
    assert.equal(created.ok,true);
    assert.equal(created.jobs[0].autoPublish,true);
    assert.equal((await f.request('add',{...req,autoPublish:false})).ok,false);
    f.setNow(when);
    await Promise.all([f.alarm(req.id),f.alarm(req.id)]);
    const restart=fixture({jobs:f.jobs()});
    await restart.scheduler.idle();
    await restart.alarm(req.id);
    const saved=restart.jobs()[0];
    assert.equal(saved.status,confirmed?'sent':'failed');
    if (confirmed) assert.equal(saved.draftText,'Scheduled message');
    else assert.match(saved.error,/核对|Check X/);
    assert.equal(f.sent.filter(({message})=>message.type==='xguru:schedule-run').length,1);
    assert.equal(restart.sent.length,0);
  }
});

test('a failed public post says whether anything may have been published', async () => {
  for (const [response, expected] of [
    [{ok:false,error:'Drafting timed out',needsCheck:false}, /未发布.*Not published/],
    [{ok:false,error:'Result lost',needsCheck:true}, /核对.*Check X/],
    [{ok:false,error:'Older page script'}, /核对.*Check X/],
    [{ok:true,draftText:'Text'}, /核对.*Check X/],
  ]) {
    const f=fixture({send:(_,msg)=>msg.type==='xguru:schedule-ready' ? {ok:true} : response});
    const when=f.now()+1000;
    await f.request('add',{id:'post',topic:'Launch',when,providerId:'x-grok',autoPublish:true});
    f.setNow(when);
    await f.alarm('post');
    assert.equal(f.jobs()[0].status,'failed');
    assert.match(f.jobs()[0].error,expected);
  }
});

test('a draft acknowledgement is not publication, and legacy schedules stay drafts after restart', async()=>{
  const f=fixture();
  const when=f.now()+1000;
  const input={topic:'Launch',when};
  assert.equal((await f.request('add',input)).ok,true);
  assert.equal((await f.request('add',{...input,autoPublish:'true'})).ok,false);
  assert.equal((await f.request('add',{...input,autoPublish:true})).jobs.length,2);
  f.setNow(when);
  await Promise.all(f.jobs().map(job=>f.alarm(job.id)));
  assert.equal(f.jobs().find(job=>!job.autoPublish).status,'ready');
  assert.equal(f.jobs().find(job=>job.autoPublish).status,'failed');
});
