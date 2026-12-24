'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/core/scheduler');

const hour = 3600000;
const start = +new Date(2026, 10, 12, 0, 0, 0);
const slot = (index, approvedText = 'Checked ' + index, minute = 10) => ({
  when: start + hour * index + minute * 60000, approvedText, topic: 'Reviewed posts'
});

function fixture(publishBatch) {
  const storage = {};
  const alarms = new Map();
  const tabs = [];
  let time = start;
  const api = {
    storage: { local: {
      async get(key) { return { [key]: structuredClone(storage[key]) }; },
      async set(changes) { Object.assign(storage, structuredClone(changes)); }
    } },
    alarms: {
      async create(name, info) { alarms.set(name, info.when); },
      async clear(name) { alarms.delete(name); },
      async getAll() { return [...alarms.keys()].map(name => ({name})); }
    },
    tabs: {
      async query() { tabs.push('query'); return [{ id: 1, url: 'https://x.com/home' }]; },
      async sendMessage(_, msg) {
        tabs.push(msg.type);
        return { ok: true, draftText: 'Legacy draft', tweetId: '123' };
      }
    }
  };
  const create = () => S.createScheduler(api, { now: () => time, publishBatch });
  let scheduler = create();
  const request = (action, opts = {}) => scheduler.handleMessage({ type: 'xguru:schedule', owner: '@Demo', action, ...opts });
  return {
    api, storage, tabs, alarms, request, set: n => { time = n; },
    jobs: () => storage[S.STORAGE_KEY],
    batch: (items, opts) => request('batch', {items, confirmed: true, ...opts}),
    alarm: id => scheduler.handleAlarm({name: S.ALARM_PREFIX + id}),
    async restart(browser = false) {
      scheduler = create();
      if (browser) await scheduler.restore(true);
      await scheduler.idle();
    }
  };
}

test('batches require confirmation, valid approved text and explicit public mode with an adapter', async () => {
  const f = fixture();
  const items = [slot(1)];
  for (const opts of [{confirmed: false}, {confirmed: 'true'}, {autoPublish: 1}, {autoPublish: true}]) {
    assert.equal((await f.batch(items, opts)).ok, false);
  }
  for (const bad of [[], [null], [slot(1), slot(2, ' ')], [slot(1, '中'.repeat(141))],
    [slot(1), slot(-1)], Array.from({length: 25}, (_, i) => slot(i))]) {
    assert.equal((await f.batch(bad)).ok, false);
  }
  assert.deepEqual(f.jobs(), []);
  assert.equal(f.alarms.size, 0);
  const result = await f.batch([{ ...slot(1), autoPublish: true, owner: 'NotDemo' }]);
  assert.equal(result.ok, true);
  assert.equal(result.paused, false);
  const [job] = result.jobs;
  assert.equal(job.autoPublish, false);
  assert.equal(job.batchId, result.batchId);
  assert.equal(job.owner, 'Demo');
  f.set(job.when);
  await f.alarm(job.id);
  await f.restart();
  assert.equal(f.jobs()[0].status, 'ready');
  assert.equal(f.jobs()[0].draftText, job.approvedText);
  assert.deepEqual(f.tabs, []);
});

test('at most one job per local hour and at most 24 per day, including across batches', async () => {
  const f = fixture();
  const items = Array.from({length:24}, (_, i) => slot(i));
  const results = await Promise.all([f.batch(items), f.batch(items)]);
  assert.equal(results.filter(r => r.ok).length, 1);
  assert.equal(f.jobs().length, 24);
  assert.equal(f.alarms.size, 24);
  assert.equal((await f.batch([slot(23, 'Other', 55)], { owner: 'demo' })).ok, false);
  assert.equal((await f.batch([slot(23)], {owner: 'Another'})).ok, true);
  assert.equal((await f.batch([slot(24, 'Checked 0')])).ok, true);
});

test('24 hour copy deduplication and two minute spacing also check existing single schedules', async () => {
  const f = fixture();
  assert.equal((await f.request('add', slot(2, 'New Text', 59))).ok, true);
  assert.equal((await f.batch([slot(2)])).ok, false);
  assert.equal((await f.batch([slot(3, 'Soon', 0)])).ok, false);
  assert.equal((await f.batch([slot(7, 'Ｎｅｗ  TEXT')])).ok, false);
  assert.equal((await f.batch([slot(7), slot(8, 'Checked 7')])).ok, false);
  assert.equal((await f.batch([slot(3, 'Later', 1)])).ok, true);
  assert.equal((await f.request('add', slot(3))).ok, false);
  assert.equal(f.jobs().length, 2);
});

test('alarm and storage errors cannot partially commit or leave orphan alarms', async () => {
  for (const kind of ['alarms', 'storage']) {
    const f = fixture();
    await f.request('list');
    if (kind === 'alarms') {
      const create = f.api.alarms.create;
      f.api.alarms.create = async (...args) => {
        await create(...args);
        if (f.alarms.size === 2) throw Error('No alarm space');
      };
    } else f.api.storage.local.set = async () => { throw Error('No storage'); };
    assert.equal((await f.batch([slot(1), slot(2), slot(3)])).ok, false);
    assert.deepEqual(f.jobs(), []);
    assert.equal(f.alarms.size, 0);
  }
});

test('pausing survives restart, skips past slots on resume and never suspends legacy or other accounts', async () => {
  const f = fixture();
  const [a, b, c] = (await f.batch([slot(0), slot(2), slot(4)])).jobs;
  const [other] = (await f.batch([slot(0)], {owner:'Another'})).jobs;
  await f.request('add', { id: 'legacy', ...slot(1) });
  assert.equal((await f.request('pause', {owner: 'DEMO'})).paused, true);
  await f.restart();
  assert.equal((await f.request('list')).paused, true);
  assert.equal((await f.request('list', {owner:'Another'})).paused, false);
  f.set(a.when);
  await f.alarm(a.id);
  await f.alarm(other.id);
  assert.equal(f.jobs().find(j => j.id === a.id).status, 'missed');
  assert.equal(f.jobs().find(j => j.id === other.id).status, 'ready');
  f.set(slot(1).when);
  await f.alarm('legacy');
  assert.ok(f.tabs.includes('xguru:schedule-run'));
  f.set(b.when);
  assert.equal((await f.request('resume')).paused, false);
  await f.alarm(b.id);
  assert.equal(f.jobs().find(j => j.id === b.id).status, 'missed');
  f.set(c.when);
  await f.alarm(c.id);
  assert.equal(f.jobs().find(j => j.id === c.id).status, 'ready');
});

test('official publication is single-use and requires matching text, success and an ID', async () => {
  for (const mode of ['sent', 'timeout', 'malformed', 'refused']) {
    let calls = 0;
    const f = fixture(async (job, verify) => {
      calls++;
      if (!await verify()) throw Error('Unexpected revoke');
      if (mode === 'timeout') throw Error('Timeout');
      if (mode === 'refused') throw Object.assign(Error('Rejected'), {needsCheck:false});
      return {ok: true, published: true, draftText: job.approvedText, postId: mode === 'sent' ? '12345' : ''};
    });
    const [job] = (await f.batch([slot(3)], {autoPublish: true})).jobs;
    f.set(job.when);
    await f.restart();
    assert.equal(calls, 0, 'cold initialization never sends by itself');
    await Promise.all([f.alarm(job.id), f.alarm(job.id)]);
    await f.restart();
    await f.alarm(job.id);
    assert.equal(calls, 1);
    const saved = f.jobs()[0];
    assert.equal(saved.status, mode === 'sent' ? 'sent' : mode === 'refused' ? 'failed' : 'unknown');
    assert.equal(saved.approvedText, job.approvedText);
    if (mode === 'sent') assert.equal(saved.postId, '12345');
    assert.deepEqual(f.tabs, []);
  }
});

test('a pending publication cannot survive a pause plus immediate resume or a changed claim', async () => {
  for (const change of ['pause', 'approvedText', 'owner', 'batchId', 'when', 'autoPublish', 'status', 'late']) {
    let valid;
    const f = fixture(async (job, verify) => {
      if (change === 'pause') {
        await f.request('pause');
        await f.request('resume');
      } else if (change === 'late') f.set(job.when + 300001);
      else f.jobs()[0][change] = ({when:job.when - 5, autoPublish:false, status:'cancelled'})[change] ?? 'Changed';
      valid = await verify();
      throw Error('Do not send');
    });
    const [job] = (await f.batch([slot(2)], {autoPublish: true})).jobs;
    f.set(job.when);
    await f.alarm(job.id);
    assert.equal(valid, false, change);
    if (change === 'pause') {
      assert.equal(f.jobs()[0].status, 'unknown');
      assert.equal(f.storage['xgs:pause:demo'], false);
    }
  }
});

test('a batch post held up by an earlier job still goes out within five minutes, never in the next hour', async () => {
  for (const [minute, late, status] of [[10, 300000, 'sent'], [58, 180000, 'missed']]) {
    const f = fixture(async (job, verify) => await verify()
      ? { ok: true, published: true, draftText: job.approvedText, postId: '99' }
      : { ok: false, needsCheck: false });
    const [job] = (await f.batch([slot(2, 'Held up', minute)], {autoPublish: true})).jobs;
    f.set(job.when + late);
    await f.alarm(job.id);
    assert.equal(f.jobs()[0].status, status);
  }
});

test('missed, interrupted and browser-startup batches never catch up', async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; });
  const [a, b, c] = (await f.batch([slot(1), slot(2), slot(3)], {autoPublish: true})).jobs;
  f.set(a.when + 300001);
  await f.alarm(a.id);
  f.set(b.when);
  await f.restart(true);
  await f.alarm(b.id);
  f.jobs().find(j => j.id === c.id).status = 'running';
  f.set(c.when);
  await f.restart();
  await f.alarm(c.id);
  assert.equal(calls, 0);
  assert.deepEqual((await f.request('list')).jobs.map(j => j.status), ['missed', 'missed', 'unknown']);
});

test('a late definitive receipt is preserved when the request was already sent before pause', async () => {
  let calls = 0;
  const f = fixture(async (job, verify) => {
    if (!await verify()) throw Error('Unexpected revoke');
    calls++;
    await f.request('pause');
    return { ok: true, published: true, draftText: job.approvedText, postId: '223344' };
  });
  const [job] = (await f.batch([slot(4)], {autoPublish: true})).jobs;
  f.set(job.when);
  await f.alarm(job.id);
  await f.restart();
  await f.request('resume');
  await f.alarm(job.id);
  assert.equal(calls, 1);
  assert.equal(f.jobs()[0].status, 'sent');
  assert.equal(f.jobs()[0].postId, '223344');
  assert.equal(f.jobs()[0].error, undefined);
});

test('late first alarm does not allow two attempts less than two minutes apart', async () => {
  let calls = 0;
  const f = fixture(async job => {
    calls++;
    return {ok: true, published: true, draftText: job.approvedText, postId: '12'};
  });
  const [a, b] = (await f.batch([slot(0, 'Earlier', 59), slot(1, 'Later', 1)], {autoPublish: true})).jobs;
  f.set(a.when + 10000);
  await f.alarm(a.id);
  f.set(b.when);
  await f.alarm(b.id);
  assert.equal(calls, 1);
  assert.equal(f.jobs().find(job => job.id === b.id).status, 'missed');
});

test('explicit X API rate limits pause subsequent batches without losing the failure reason',async()=>{
  const f=fixture(async()=>{throw Object.assign(new Error('X API rate limit (429)'),{needsCheck:false});});
  const created=await f.batch([slot(1),slot(2)],{autoPublish:true});
  f.set(slot(1).when);
  await f.alarm(created.jobs[0].id);
  const state=await f.request('list');
  assert.equal(state.paused,true);
  assert.equal(state.jobs[0].status,'failed');
  assert.match(state.jobs[0].error,/429/);
  assert.equal((await f.batch([slot(4)])).ok,false);
});
