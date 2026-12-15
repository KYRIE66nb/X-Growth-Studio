/* One-shot scheduled drafts and explicitly opted-in posts. A persisted running claim is never retried. */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'xguruScheduledPosts';
  const ALARM_PREFIX = 'xguru:schedule:';
  const MAX_LATENESS_MS = 15 * 60000;
  const MAX_HISTORY = 100;
  const MAX_PENDING = 100;
  const STATUSES = ['scheduled', 'running', 'ready', 'sent', 'failed', 'cancelled', 'missed'];
  const PROVIDERS = ['x-grok', 'glm', 'openai-compatible'];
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
    const runTimeoutMs = opts.runTimeoutMs || 180000;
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

    async function save(next) {
      const clean = prune(next);
      await chromeApi.storage.local.set({ [STORAGE_KEY]: clean });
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

    async function finish(id, changes) {
      await exclusive(async () => {
        await load();
        if (jobs.some((job) => job.id === id && job.status === 'running')) await save(replace(id, changes));
      });
    }

    async function run(id) {
      const job = await exclusive(async () => {
        await load();
        const pending = jobs.find((entry) => entry.id === id && entry.status === 'scheduled');
        if (!pending) return null;
        if (pending.when > now()) { await arm(pending); return null; }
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
      let result;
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
          const response = await messageTab(tabId, { type: 'xguru:schedule-run', job }, runTimeoutMs);
          if (!response || response.ok !== true) throw new Error(errorText(response && response.error, 'Draft generation failed'));
          if (!validDraft(response.draftText)) throw new Error('Draft is empty or too long');
          if (job.autoPublish && response.published !== true) throw new Error('Publication was not confirmed');
          result = { status: job.autoPublish ? 'sent' : 'ready', draftText: response.draftText };
        }
      } catch (error) {
        const note = job.autoPublish ? '请在 X 核对结果，未重试。Check X before trying again. ' : '';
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

    function restore() {
      return exclusive(async () => {
        await load();
        if (!recovered) {
          await save(jobs.map((job) => {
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
          if (job.when <= now()) due.push(job.id);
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
      let owner;
      try {
        owner = normalizeOwner(msg && msg.owner);
        await ensureReady();
        return await exclusive(async () => {
          await load();
          if (!msg || msg.type !== 'xguru:schedule') throw new Error('Invalid scheduling message');
          if (msg.action === 'list') return { ok: true, jobs: list(owner) };
          if (msg.action === 'add') {
            if (msg.autoPublish !== undefined && typeof msg.autoPublish !== 'boolean') throw new Error('Invalid publication flag');
            const request = normalizeRequest(msg);
            const suppliedId = msg.id ? normalizeId(msg.id) : '';
            const same = (job) => sameOwner(job.owner, request.owner) && ['topic', 'when', 'providerId', 'model', 'baseUrl', 'approvedText', 'autoPublish'].every((key) => job[key] === request[key]);
            const existing = suppliedId ? jobs.find((job) => job.id === suppliedId) : jobs.find((job) => job.status === 'scheduled' && same(job));
            if (existing) {
              if (!same(existing)) throw new Error('Schedule ID is already in use');
              return { ok: true, jobs: list(owner) };
            }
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
          return { ok: true, jobs: list(owner) };
        });
      } catch (error) {
        return { ok: false, jobs: owner ? list(owner) : [], error: errorText(error, 'Scheduling is unavailable') };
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
      if (event && typeof event.addListener === 'function') event.addListener(() => { scheduler.restore().catch(() => {}); });
    }
    installations.set(chromeApi, scheduler);
    return scheduler;
  }

  const api = { STORAGE_KEY, ALARM_PREFIX, MAX_LATENESS_MS, MAX_HISTORY, MAX_PENDING, STATUSES, createScheduler, install };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { scheduler: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
