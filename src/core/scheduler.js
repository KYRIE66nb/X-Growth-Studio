/* One-shot scheduled drafts and explicitly opted-in posts. A persisted running claim is never retried. */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'xguruScheduledPosts';
  const ALARM_PREFIX = 'xguru:schedule:';
  const MAX_LATENESS_MS = 15 * 60000;
  const MAX_HISTORY = 100;
  const MAX_PENDING = 100;
  const STATUSES = ['scheduled', 'running', 'ready', 'sent', 'failed', 'cancelled', 'missed', 'unknown'];
  const PROVIDERS = ['grok-web', 'x-grok', 'glm', 'openai-compatible'];
  const installations = new WeakMap();

  function normalizeOwner(value) {
    const owner = String(value || '').trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{1,15}$/.test(owner)) throw new Error('Invalid scheduled draft account');
    return owner;
  }

  function normalizeId(value) {
    const id = String(value || '').trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid schedule ID');
    return id;
  }

  function normalizeBaseUrl(value) {
    const baseUrl = String(value || '').trim().replace(/\/+$/, '');
    if (!baseUrl) return '';
    let url;
    try { url = new URL(baseUrl); } catch (e) { throw new Error('Invalid scheduled draft API URL'); }
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (baseUrl.length > 2048 || (!local && url.protocol !== 'https:') || url.username || url.password || url.hostname.includes('*')) {
      throw new Error('Use an HTTPS or loopback scheduled draft API URL without credentials');
    }
    return baseUrl;
  }

  function normalizeRequest(msg) {
    const topic = String(msg.topic || '').trim();
    const providerId = String(msg.providerId || 'glm').trim();
    const model = String(msg.model || '').trim();
    if (!topic || topic.length > 1000) throw new Error('Provide a scheduled draft topic of 1–1000 characters');
    if (!Number.isSafeInteger(msg.when) || msg.when <= 0 || msg.when > 8640000000000000) throw new Error('Invalid scheduled draft time');
    if (!PROVIDERS.includes(providerId)) throw new Error('Invalid scheduled draft AI provider');
    if (model.length > 200) throw new Error('Scheduled draft model is too long');
    const request = { owner: normalizeOwner(msg.owner), topic, when: msg.when, providerId, model, baseUrl: normalizeBaseUrl(msg.baseUrl) };
    // Missing approval on earlier versions always means draft only.
    if (msg.autoPublish === true) request.autoPublish = true;
    if (Object.hasOwn(msg, 'approvedText')) {
      const text = msg.approvedText;
      if (typeof text !== 'string' || !text.trim() || Array.from(text).length > 280) {
        throw new Error('Invalid preview. Please generate a new one.');
      }
      request.approvedText = text;
    }
    return request;
  }

  function sameOwner(a, b) { return a.toLowerCase() === b.toLowerCase(); }
  function active(job) { return job.status === 'scheduled' || job.status === 'running'; }
  function errorText(error, fallback) { return String((error && error.message) || error || fallback).slice(0, 500); }
  function alarmName(id) { return ALARM_PREFIX + id; }

  // Jobs run one at a time. A slow draft ahead in the queue must not push a post out of its window.
  const BATCH_GRACE_MS = 5 * 60000;
  const MIN_GAP_MS = 120000;
  const SKIPPED = { status: 'missed', error: '暂停或错过时段，未补发。Skipped while paused or outside the window.' };
  const UNCERTAIN = { status: 'unknown', error: '任务中断，请到 X 核对，未重试。Interrupted. Check X before trying again.' };

  function pauseKey(owner) { return 'xgs:pause:' + owner.toLowerCase(); }
  function localHour(when) {
    const d = new Date(when);
    return d.toDateString() + '/' + d.getHours();
  }
  function expired(job, time) {
    return time - job.when > BATCH_GRACE_MS || localHour(job.when) !== localHour(time);
  }
  function textKey(text) {
    return String(text || '').normalize('NFKC').replace(/[\s\u200b-\u200d\ufeff]+/g, '').toLowerCase();
  }
  function validateBatchText(text) {
    if (typeof text !== 'string' || text.length > 560 || !textKey(text) || text !== text.trim() ||
        Array.from(text).reduce((n, c) => n + (c.codePointAt(0) <= 0x10ff ? 1 : 2), 0) > 280) {
      throw new Error('请检查正文，最多 280 加权字符。Invalid approved post text.');
    }
  }
  function matchesClaim(saved, expected) {
    return ['id', 'owner', 'batchId', 'when', 'approvedText', 'autoPublish', 'attemptedAt']
      .every(key => saved[key] === expected[key]);
  }
  function checkWindow(job, existing) {
    const hour = localHour(job.when);
    const key = textKey(job.approvedText);
    for (const other of existing) {
      if (!sameOwner(other.owner, job.owner) || ['cancelled', 'missed'].includes(other.status)) continue;
      const delta = Math.abs(job.when - other.when);
      if (hour === localHour(other.when) || delta < MIN_GAP_MS) {
        throw new Error('时段已占用，每小时最多一条，间隔至少两分钟。Occupied hour or less than two minutes apart.');
      }
      if (key && delta < 86400000 && key === textKey(other.approvedText || other.draftText)) {
        throw new Error('24 小时内正文重复。Duplicate post within 24 hours.');
      }
    }
  }

  function prune(jobs) {
    const pending = jobs.filter(active);
    const history = jobs.filter((job) => !active(job)).sort((a, b) => b.when - a.when).slice(0, MAX_HISTORY);
    return pending.concat(history);
  }

  function validDraft(value) {
    return typeof value === 'string' && value.trim() !== '' && Array.from(value).length <= 280;
  }

  function readStored(value) {
    const byId = new Map();
    for (const item of Array.isArray(value) ? value : []) {
      try {
        if (!item || !STATUSES.includes(item.status)) continue;
        const job = Object.assign({ id: normalizeId(item.id) }, normalizeRequest(item), { status: item.status });
        if (Object.hasOwn(item, 'batchId')) {
          job.batchId = normalizeId(item.batchId);
          validateBatchText(job.approvedText);
          job.autoPublish = item.autoPublish === true;
          if (Number.isSafeInteger(item.attemptedAt)) job.attemptedAt = item.attemptedAt;
          if (job.status === 'sent' && typeof item.postId === 'string' && /^[1-9]\d{0,24}$/.test(item.postId)) job.postId = item.postId;
          if (job.status === 'sent' || job.status === 'ready') job.draftText = job.approvedText;
        }
        if (item.error) job.error = errorText(item.error, 'Scheduled draft failed');
        if (job.status === 'sent' && validDraft(item.draftText)) job.draftText = item.draftText;
        if (job.status === 'ready') {
          if (!validDraft(item.draftText)) {
            job.status = 'failed';
            job.error = 'Saved draft is missing or invalid';
          } else job.draftText = item.draftText;
        }
        // On malformed duplicate storage entries, retain evidence of an attempt over a pending copy.
        if (!byId.has(job.id) || (byId.get(job.id).status === 'scheduled' && job.status !== 'scheduled')) byId.set(job.id, job);
      } catch (e) { /* Ignore invalid local records; they must never dispatch. */ }
    }
    return prune([...byId.values()]);
  }

  function isXTab(tab) {
    try {
      const url = new URL(tab.pendingUrl || tab.url);
      return url.protocol === 'https:' && ['x.com', 'twitter.com'].includes(url.hostname);
    } catch (e) { return false; }
  }

  function createScheduler(chromeApi, options) {
    const opts = options || {};
    const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    const pollMs = opts.pollMs || 500;
    const readyTimeoutMs = opts.readyTimeoutMs || 30000;
    const probeTimeoutMs = opts.probeTimeoutMs || 2000;
    const runTimeoutMs = opts.runTimeoutMs || 240000;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let jobs = [];
    let recovered = false;
    let queue = Promise.resolve();
    let dispatchQueue = Promise.resolve();
    const runs = new Map();

    function exclusive(fn) {
      const result = queue.then(fn);
      queue = result.catch(() => {});
      return result;
    }

    async function load() {
      const saved = await chromeApi.storage.local.get(STORAGE_KEY);
      jobs = readStored(saved && saved[STORAGE_KEY]);
    }

    async function save(next, changes = {}) {
      const clean = prune(next);
      await chromeApi.storage.local.set({ ...changes, [STORAGE_KEY]: clean });
      jobs = clean;
    }

    function list(owner) {
      return jobs.filter((job) => sameOwner(job.owner, owner))
        .sort((a, b) => a.when - b.when || a.id.localeCompare(b.id)).map((job) => Object.assign({}, job));
    }

    async function clearAlarm(id) {
      try { await chromeApi.alarms.clear(alarmName(id)); } catch (e) { /* A terminal record also blocks a stale alarm. */ }
    }

    async function arm(job) {
      await chromeApi.alarms.create(alarmName(job.id), { when: job.when });
    }

    async function pausedFor(owner) {
      const key = pauseKey(owner);
      return (await chromeApi.storage.local.get(key))[key] === true;
    }

    async function setPaused(owner, paused) {
      // Revoke running claims in the same write. A quick resume cannot revive pending sends.
      const dropped = [];
      const next = jobs.map(job => {
        if (!job.batchId || !sameOwner(owner, job.owner) || !active(job)) return job;
        if (job.status === 'scheduled' && job.when > now()) return job;
        dropped.push(job.id);
        return { ...job, ...(job.status === 'running' ? UNCERTAIN : SKIPPED) };
      });
      await save(next, { [pauseKey(owner)]: paused });
      await Promise.all(dropped.map(clearAlarm));
    }

    async function addBatch(msg, owner) {
      if (msg.confirmed !== true || (msg.autoPublish !== undefined && typeof msg.autoPublish !== 'boolean')) {
        throw new Error('请先确认本批次及发布模式。Confirm the batch and delivery mode.');
      }
      if (!Array.isArray(msg.items) || !msg.items.length || msg.items.length > 24 ||
          jobs.filter(active).length + msg.items.length > MAX_PENDING) {
        throw new Error('每批 1–24 条，待处理任务最多 100 条。Invalid batch size or too many pending tasks.');
      }
      if (msg.autoPublish && typeof opts.publishBatch !== 'function') throw new Error('尚未配置公开发布。Public delivery unavailable.');
      const batchId = root.crypto?.randomUUID?.() || now() + '_' + Math.random().toString(36).slice(2);
      const pending = [];
      for (const item of msg.items) {
        validateBatchText(item?.approvedText);
        const request = normalizeRequest({
          owner, topic: item.topic || item.approvedText, when: item.when, approvedText: item.approvedText,
          providerId: msg.providerId, model: msg.model, baseUrl: msg.baseUrl
        });
        if (request.when <= now()) throw new Error('请选择未来时段。Choose a future time.');
        checkWindow(request, jobs);
        checkWindow(request, pending);
        const id = batchId + '_' + pending.length;
        if (jobs.some(job => job.id === id || job.batchId === batchId)) throw new Error('Duplicate batch ID');
        pending.push({ ...request, id, batchId, autoPublish: msg.autoPublish === true, status: 'scheduled' });
      }
      // A single durable write grants permission to run all alarms; no partial batch can run.
      try {
        for (const job of pending) await arm(job);
        await save(jobs.concat(pending));
      } catch (error) {
        await Promise.all(pending.map(job => clearAlarm(job.id)));
        throw error;
      }
      return batchId;
    }

    async function publishBatch(job) {
      async function verify() {
        return exclusive(async () => {
          await load();
          return jobs.some(saved => saved.status === 'running' && matchesClaim(saved, job))
            && !await pausedFor(job.owner) && now() >= job.when && !expired(job, now());
        });
      }
      let result;
      if (typeof opts.publishBatch !== 'function') {
        result = { status: 'failed', error: '尚未配置公开发布。Public delivery unavailable.' };
      } else if (!await verify()) {
        result = SKIPPED;
      } else {
        try {
          const response = await opts.publishBatch({ ...job }, verify);
          if (response?.ok === true && response.published === true && response.draftText === job.approvedText &&
              typeof response.postId === 'string' && /^[1-9]\d{0,24}$/.test(response.postId)) {
            result = { status: 'sent', draftText: job.approvedText, postId: response.postId };
          } else {
            result = { status: response?.needsCheck === false && response.ok === false ? 'failed' : 'unknown',
              error: errorText(response?.error, UNCERTAIN.error) };
          }
        } catch (error) {
          result = { status: error?.needsCheck === false ? 'failed' : 'unknown', error: errorText(error, UNCERTAIN.error) };
        }
      }
      await finish(job.id, result, job);
      if (result.status === 'failed' && /\(429\)/.test(result.error)) {
        await handleMessage({type:'xguru:schedule',action:'pause',owner:job.owner});
      }
    }

    function replace(id, changes) {
      return jobs.map((job) => job.id === id ? Object.assign({}, job, changes) : job);
    }

    function messageTab(tabId, message, timeoutMs) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Task timed out')), timeoutMs);
        Promise.resolve().then(() => chromeApi.tabs.sendMessage(tabId, message, { frameId: 0 }))
          .then(resolve, reject).finally(() => clearTimeout(timer));
      });
    }

    async function readyTab(owner, autoPublish) {
      const found = await chromeApi.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
      const candidates = (found || []).filter((tab) => tab && tab.id !== undefined && isXTab(tab))
        .sort((a, b) => Number(!!b.active) - Number(!!a.active));
      const deadline = Date.now() + readyTimeoutMs;
      let created = false;
      while (Date.now() < deadline) {
        for (const tab of candidates) {
          try {
            const response = await messageTab(tab.id, { type: 'xguru:schedule-ready', owner, autoPublish }, Math.max(1, Math.min(probeTimeoutMs, deadline - Date.now())));
            if (response && response.ok === true) return tab.id;
          } catch (e) { /* X content scripts may still be loading. Probes never generate drafts. */ }
          if (Date.now() >= deadline) break;
        }
        if (!created && Date.now() < deadline) {
          const tab = await chromeApi.tabs.create({ url: 'https://x.com/home', active: false });
          if (!tab || tab.id === undefined) throw new Error('Could not open an X page for the scheduled draft');
          candidates.push(tab);
          created = true;
          continue;
        }
        if (Date.now() < deadline) await sleep(Math.min(pollMs, deadline - Date.now()));
      }
      throw new Error(`Scheduled draft could not start; sign in to @${owner} on X and check the account`);
    }

    async function finish(id, changes, claim) {
      await exclusive(async () => {
        await load();
        const job = jobs.find(entry => entry.id === id);
        if (!job || (claim && !matchesClaim(job, claim))) return;
        // A pause may revoke a send after the server accepted it. Preserve a definitive receipt.
        if (job.status === 'running' || (claim && job.status === 'unknown' && changes.status === 'sent')) {
          const next = replace(id, changes);
          if (job.status === 'unknown') delete next.find(entry => entry.id === id).error;
          await save(next);
        }
      });
    }

    async function run(id) {
      const job = await exclusive(async () => {
        await load();
        const pending = jobs.find((entry) => entry.id === id && entry.status === 'scheduled');
        if (!pending) return null;
        if (pending.when > now()) { await arm(pending); return null; }
        if (pending.batchId) {
          const paused = await pausedFor(pending.owner);
          const time = now();
          const tooSoon = jobs.some(other => sameOwner(other.owner, pending.owner) &&
            other.attemptedAt && time - other.attemptedAt < MIN_GAP_MS);
          if (paused || expired(pending, time) || (pending.autoPublish && tooSoon)) {
            await save(replace(id, SKIPPED));
          } else if (!pending.autoPublish) {
            // Reviewed drafts never open a tab, invoke AI, or reach a publishing adapter.
            await save(replace(id, { status: 'ready', draftText: pending.approvedText }));
          } else {
            const claim = { status: 'running', attemptedAt: time };
            await save(replace(id, claim));
            await clearAlarm(id);
            return { ...pending, ...claim };
          }
          await clearAlarm(id);
          return null;
        }
        if (now() - pending.when > MAX_LATENESS_MS) {
          await save(replace(id, { status: 'missed', error: 'Scheduled task was more than 15 minutes late and was skipped' }));
          await clearAlarm(id);
          return null;
        }
        // Commit this before any tab dispatch. An uncertain result is never retried after restart.
        await save(replace(id, { status: 'running' }));
        await clearAlarm(id);
        return Object.assign({}, pending, { status: 'running' });
      });
      if (!job) return;
      if (job.batchId) return publishBatch(job);
      let result;
      let uncertain = false;
      try {
        const tabId = await readyTab(job.owner, job.autoPublish === true);
        const stillClaimed = await exclusive(async () => {
          await load();
          return jobs.some((entry) => entry.id === id && entry.status === 'running');
        });
        // Resetting extension data revokes even an attempt waiting for the X page to become ready.
        if (!stillClaimed) return;
        if (now() - job.when > MAX_LATENESS_MS) {
          result = { status: 'missed', error: 'Scheduled task was more than 15 minutes late and was skipped' };
        } else {
          // Never fall back to another tab or retry this message: the provider may already have billed the first call.
          uncertain = true;
          const response = await messageTab(tabId, { type: 'xguru:schedule-run', job }, runTimeoutMs);
          if (response?.ok === false && response.needsCheck === false) uncertain = false;
          if (!response || response.ok !== true) throw new Error(errorText(response && response.error, 'Draft generation failed'));
          if (!validDraft(response.draftText)) throw new Error('Draft is empty or too long');
          if (job.autoPublish && response.published !== true) throw new Error('Publication was not confirmed');
          result = { status: job.autoPublish ? 'sent' : 'ready', draftText: response.draftText };
        }
      } catch (error) {
        const note = !job.autoPublish ? '' : uncertain ? '请在 X 核对结果，未重试。Check X before trying again. ' : '本条未发布。Not published. ';
        result = { status: 'failed', error: note + errorText(error, 'Scheduled task failed') };
      }
      await finish(id, result);
    }

    function launch(id) {
      if (runs.has(id)) return runs.get(id);
      // Serialize generation so two simultaneous jobs cannot race the same X account/page.
      const task = dispatchQueue.then(() => run(id)).finally(() => runs.delete(id));
      runs.set(id, task);
      dispatchQueue = task.catch(() => {});
      return task;
    }

    function restore(browserRestart = false) {
      return exclusive(async () => {
        await load();
        if (!recovered || browserRestart) {
          await save(jobs.map((job) => {
            if (job.batchId) {
              if (job.status === 'running' && !recovered) return { ...job, ...UNCERTAIN };
              if (job.status === 'scheduled' && job.when <= now() && (browserRestart || expired(job, now()))) {
                return { ...job, ...SKIPPED };
              }
              return job;
            }
            if (recovered) return job;
            if (job.status === 'running') return Object.assign({}, job, { status: 'failed', error: job.autoPublish ? '任务中断，未重试，请先到 X 核对。Schedule interrupted. Check X before trying again.' : 'Schedule interrupted. Review the task and schedule it again.' });
            if (job.status === 'scheduled' && now() - job.when > MAX_LATENESS_MS) return Object.assign({}, job, { status: 'missed', error: 'Scheduled task was more than 15 minutes late and was skipped' });
            return job;
          }));
          recovered = true;
        }
        if (typeof chromeApi.alarms.getAll === 'function') {
          const alarms = await chromeApi.alarms.getAll();
          for (const alarm of alarms || []) {
            if (alarm.name.startsWith(ALARM_PREFIX) && !jobs.some((job) => job.status === 'scheduled' && alarmName(job.id) === alarm.name)) {
              try { await chromeApi.alarms.clear(alarm.name); } catch (e) { /* Safe to leave an orphan: it has no scheduled record. */ }
            }
          }
        }
        const due = [];
        for (const job of jobs.filter((entry) => entry.status === 'scheduled')) {
          // An alarm may itself have woken a cold MV3 worker. Only that event can claim a due batch.
          if (job.when <= now()) { if (!job.batchId) due.push(job.id); }
          else await arm(job);
        }
        return due;
      }).then((due) => { due.forEach((id) => launch(id).catch(() => {})); });
    }

    const ready = restore();
    // The installed listener reports failures and can retry initialization on the next event.
    ready.catch(() => {});

    async function ensureReady() {
      try { await ready; } catch (error) { await restore(); }
    }

    async function handleMessage(msg) {
      let owner, paused = false;
      try {
        owner = normalizeOwner(msg && msg.owner);
        await ensureReady();
        return await exclusive(async () => {
          await load();
          if (!msg || msg.type !== 'xguru:schedule') throw new Error('Invalid scheduling message');
          paused = await pausedFor(owner);
          if (msg.action === 'pause' || msg.action === 'resume') {
            const next = msg.action === 'pause';
            if (next !== paused) await setPaused(owner, next);
            return { ok: true, jobs: list(owner), paused: next };
          }
          if (msg.action === 'batch') {
            if (paused) throw new Error('请先恢复自动化。Resume automation first.');
            const batchId = await addBatch(msg, owner);
            return { ok: true, jobs: list(owner), paused, batchId };
          }
          if (msg.action === 'list') {
            const time = now();
            const missed = job => job.batchId && sameOwner(job.owner, owner) && job.status === 'scheduled'
              && job.when <= time && (expired(job, time) || paused);
            if (jobs.some(missed)) await save(jobs.map(job => missed(job) ? { ...job, ...SKIPPED } : job));
            return { ok: true, jobs: list(owner), paused };
          }
          if (msg.action === 'add') {
            if (msg.autoPublish !== undefined && typeof msg.autoPublish !== 'boolean') throw new Error('Invalid publication flag');
            const request = normalizeRequest(msg);
            const suppliedId = msg.id ? normalizeId(msg.id) : '';
            const same = (job) => sameOwner(job.owner, request.owner) && ['topic', 'when', 'providerId', 'model', 'baseUrl', 'approvedText', 'autoPublish'].every((key) => job[key] === request[key]);
            const existing = suppliedId ? jobs.find((job) => job.id === suppliedId) : jobs.find((job) => !job.batchId && job.status === 'scheduled' && same(job));
            if (existing) {
              if (existing.batchId || !same(existing)) throw new Error('Schedule ID is already in use');
              return { ok: true, jobs: list(owner), paused };
            }
            checkWindow(request, jobs.filter(job => job.batchId));
            if (!request.approvedText && opts.checkProvider) await opts.checkProvider(request);
            if (request.when <= now()) throw new Error('Choose a future scheduled draft time');
            if (jobs.filter(active).length >= MAX_PENDING) throw new Error('Too many pending scheduled drafts');
            let id = suppliedId;
            while (!id || jobs.some((job) => job.id === id)) id = root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : `${now()}_${Math.random().toString(36).slice(2)}`;
            const job = Object.assign({ id }, request, { status: 'scheduled' });
            // An orphan alarm cannot start generation without the subsequent durable record.
            await arm(job);
            try { await save(jobs.concat(job)); } catch (error) { await clearAlarm(id); throw error; }
          } else if (msg.action === 'cancel' || msg.action === 'remove') {
            const id = normalizeId(msg.id);
            const job = jobs.find((entry) => entry.id === id && sameOwner(entry.owner, owner));
            if (!job) throw new Error('Scheduled draft was not found for this account');
            if (job.status === 'running') throw new Error('Draft generation has already started');
            if (msg.action === 'remove') await save(jobs.filter((entry) => entry.id !== id));
            else if (job.status === 'scheduled') await save(replace(id, { status: 'cancelled' }));
            else if (job.status !== 'cancelled') throw new Error('Only pending scheduled drafts can be cancelled');
            await clearAlarm(id);
          } else throw new Error('Unknown scheduling action');
          return { ok: true, jobs: list(owner), paused };
        });
      } catch (error) {
        return { ok: false, paused, jobs: owner ? list(owner) : [], error: errorText(error, 'Scheduling is unavailable') };
      }
    }

    async function handleAlarm(alarm) {
      if (!alarm || typeof alarm.name !== 'string' || !alarm.name.startsWith(ALARM_PREFIX)) return false;
      await ensureReady();
      await launch(alarm.name.slice(ALARM_PREFIX.length));
      return true;
    }

    return { ready, handleMessage, handleAlarm, restore, async idle() { await ready; await dispatchQueue; await queue; } };
  }

  function install(chromeApi, options) {
    if (installations.has(chromeApi)) return installations.get(chromeApi);
    const scheduler = createScheduler(chromeApi, options);
    chromeApi.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'xguru:schedule') return false;
      scheduler.handleMessage(msg).then(sendResponse);
      return true;
    });
    chromeApi.alarms.onAlarm.addListener((alarm) => { scheduler.handleAlarm(alarm).catch(() => {}); });
    for (const event of [chromeApi.runtime.onStartup, chromeApi.runtime.onInstalled]) {
      if (event && typeof event.addListener === 'function') event.addListener(() => { scheduler.restore(true).catch(() => {}); });
    }
    installations.set(chromeApi, scheduler);
    return scheduler;
  }

  const api = { STORAGE_KEY, ALARM_PREFIX, MAX_LATENESS_MS, MAX_HISTORY, MAX_PENDING, STATUSES, createScheduler, install };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { scheduler: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
