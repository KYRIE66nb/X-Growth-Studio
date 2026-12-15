/*
 * 本地存储：chrome.storage.local，按账号 handle 分区。
 * 合并逻辑是纯函数（mergeOverview / mergeContent / mergeOcr），可在 Node 里测试。
 */
(function (root) {
  'use strict';

  const Radar = () => (root.XP && root.XP.radar) || (typeof require === 'function' ? require('./radar.js') : null);
  const Benchmarks = () => (root.XP && root.XP.benchmarks) || (typeof require === 'function' ? require('./benchmarks.js') : null);
  const TZ = () => (root.XP && root.XP.tz) || (typeof require === 'function' ? require('./tz.js') : null);

  const KEEP_DAYS = 400;
  const KEEP_POST_DAYS = 120;
  const KEEP_SNAP_DAYS = 14;
  const SNAP_CARRY_MAX_MS = 18 * 3600000;
  const DAY = 86400000;

  function isoDay(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function emptyAccount(handle) {
    return {
      handle,
      displayName: null,
      analyticsLocked: false,
      daily: {},
      posts: [],
      postSnaps: {},
      todayTrace: {},
      backfillHourly: [],
      verifiedFollowers: null,
      followers: null,
      ocr: null,
      articleTitles: {},
      radar: { items: [], updatedAt: 0, lastAutoSyncAt: 0 },
      benchmarks: { list: [], candidates: [], dismissed: [], updatedAt: 0, lastAutoSyncAt: 0 },
      copilot: { peekDay: '', peekCount: 0, lastPeekAt: 0, mutedUntil: 0, seenIds: [], adopted: [] },
      replyGuard: { blacklist: [], repliedIds: [], skippedIds: [], lastScanAt: 0, lastPeekAt: 0, peekDay: '', peekCount: 0, mutedUntil: 0 },
      topFormula: {},
      grokQuota: null,
      rateLimitUntil: 0,
      onboardStarted: false,
      onboardSpotlightDismissed: false,
      onboardCelebrated: false,
      onboardHomeHintPending: false,
      updated: { overview: 0, content: 0, ocr: 0, syncAttempt: 0 },
    };
  }

  function trimDaily(daily, now) {
    const cutoff = new Date(now - KEEP_DAYS * DAY).toISOString().slice(0, 10);
    const out = {};
    for (const k of Object.keys(daily)) if (k >= cutoff) out[k] = daily[k];
    return out;
  }

  function recordTodayTrace(acct, recent, now) {
    const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    acct.todayTrace = acct.todayTrace || {};
    for (const d of Object.keys(recent || {})) {
      if (recent[d] == null) continue;
      const total = Math.max(0, Number(recent[d]) || 0);
      const list = Array.isArray(acct.todayTrace[d]) ? acct.todayTrace[d] : (acct.todayTrace[d] = []);
      const last = list[list.length - 1];
      if (!last) {
        list.push({ ts, total });
      } else {
        const val = Math.max(last.total, total);
        const crossedHour = Math.floor(ts / 3600000) !== Math.floor(last.ts / 3600000);
        const elapsed = ts - last.ts;
        if (elapsed >= 4 * 60000 || crossedHour || (list.length === 1 && elapsed >= 30000 && val > last.total)) {
          list.push({ ts, total: val });
        } else if (val > last.total) {
          last.total = val;
          last.ts = ts;
        }
      }
      if (list.length > 96) {
        const tailStart = Math.max(1, list.length - 24);
        const thinned = [list[0]];
        for (let i = 1; i < tailStart; i++) {
          const prevKept = thinned[thinned.length - 1];
          if (Math.floor(list[i].ts / 3600000) !== Math.floor(prevKept.ts / 3600000)) {
            thinned.push(list[i]);
          }
        }
        for (let i = tailStart; i < list.length; i++) thinned.push(list[i]);
        acct.todayTrace[d] = thinned.length > 96 ? thinned.slice(thinned.length - 96) : thinned;
      }
    }
    const trimBefore = isoDay(ts - 3 * DAY);
    for (const k of Object.keys(acct.todayTrace)) {
      if (k < trimBefore) delete acct.todayTrace[k];
    }
    return acct;
  }

  function mergeBackfillHourly(acct, incoming, now) {
    const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const cutoff = ts - 4 * DAY;
    const byHour = new Map();
    for (const pt of Array.isArray(acct.backfillHourly) ? acct.backfillHourly : []) {
      if (pt && Number.isFinite(pt.ts) && pt.ts >= cutoff) {
        byHour.set(pt.ts, Math.max(0, Number(pt.imp) || 0));
      }
    }
    for (const pt of Array.isArray(incoming) ? incoming : []) {
      if (pt && Number.isFinite(pt.ts) && pt.ts >= cutoff) {
        byHour.set(pt.ts, Math.max(0, Number(pt.imp) || 0));
      }
    }
    acct.backfillHourly = [...byHour.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([hTs, imp]) => ({ ts: hTs, imp }));
  }

  function mergeOverview(acct, ov, now) {
    // 新数据覆盖同一天（当天和前一两天的数字会继续变化）
    acct.daily = trimDaily(Object.assign({}, acct.daily, ov.daily), now);
    acct.recent = ov.recent || {};
    acct.recentHourly = ov.recentHourly || {};
    if (Array.isArray(ov.backfillHourly)) {
      mergeBackfillHourly(acct, ov.backfillHourly, now);
    }
    recordTodayTrace(acct, ov.recent, now);
    if (ov.verifiedFollowers != null) acct.verifiedFollowers = ov.verifiedFollowers;
    if (ov.followers != null) acct.followers = ov.followers;
    if (ov.userId) acct.userId = ov.userId;
    if (ov.displayName) acct.displayName = ov.displayName;
    acct.analyticsLocked = false;
    acct.updated.overview = now;
    return acct;
  }

  function applyArticleTitles(posts, titleMap) {
    if (!Array.isArray(posts) || !titleMap) return;
    for (const p of posts) {
      if (!p || p.kind !== 'article') continue;
      const title = (p.articleId && titleMap[p.articleId]) || titleMap[p.id];
      if (!title) continue;
      p.title = title;
      if (!p.text) p.text = title;
    }
  }

  function mergeContent(acct, content, now, tz) {
    acct.articleTitles = acct.articleTitles || {};
    const byId = new Map(acct.posts.map((p) => [p.id, p]));
    for (const p of content.posts) {
      const prev = byId.get(p.id);
      const merged = Object.assign({}, p, { seenAt: now });
      if (prev) {
        if (!merged.articleId && prev.articleId) merged.articleId = prev.articleId;
        if (!merged.title && prev.title) merged.title = prev.title;
        if (!merged.text && prev.text) merged.text = prev.text;
      }
      byId.set(p.id, merged);
    }
    const cutoff = now - KEEP_POST_DAYS * DAY;
    acct.posts = [...byId.values()].filter((p) => p.createdAt >= cutoff).sort((a, b) => b.createdAt - a.createdAt);
    applyArticleTitles(acct.posts, acct.articleTitles);
    recordPostSnaps(acct, acct.posts, now, tz);
    if (content.userId && !acct.userId) acct.userId = content.userId;
    if (content.avatar) acct.avatar = content.avatar;
    if (content.displayName) acct.displayName = content.displayName;
    acct.analyticsLocked = false;
    acct.updated.content = now;
    return acct;
  }

  function tzDayKey(ms, tz) {
    const T = TZ();
    if (T && typeof T.dayKey === 'function') return T.dayKey(ms, tz);
    return isoDay(ms);
  }

  function tzDayStartMs(ymd, tz) {
    const T = TZ();
    if (T && typeof T.dayStartMs === 'function') return T.dayStartMs(ymd, tz);
    return Date.parse(ymd + 'T00:00:00Z');
  }

  function addDaysYmd(ymd, delta) {
    const T = TZ();
    if (T && typeof T.addCalendarDays === 'function') return T.addCalendarDays(ymd, delta);
    return new Date(Date.parse(ymd + 'T00:00:00Z') + delta * DAY).toISOString().slice(0, 10);
  }

  /**
   * 按指定统计时区的自然日记录每条内容的开盘基准（open）和最新累计曝光（last）：
   * - 新的一天且昨日快照离该时区 0 点在 18 小时内时，沿用昨日 last 作为今日 open；
   * - 今日新发内容 open 固定为 0，其余首次见到且非今日发的内容 open 取当前曝光；
   * - 同一天内 open 不可变、last 单调不回退；切换时区时重建当日桶避免混用跨时区基准。
   */
  function recordPostSnaps(acct, posts, now, tz) {
    const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const T = TZ();
    const zone = (tz && T && typeof T.isValidTimezone === 'function' && T.isValidTimezone(tz)) ? tz.trim() : 'UTC';
    acct.postSnaps = acct.postSnaps || {};
    const day = tzDayKey(ts, zone);
    const dayStartMs = tzDayStartMs(day, zone);
    const existing = acct.postSnaps[day];
    if (!existing || (existing.tz || 'UTC') !== zone) {
      const prevDay = addDaysYmd(day, -1);
      const prev = acct.postSnaps[prevDay];
      if (prev && prev.last && prev.lastAt && (prev.tz || 'UTC') === zone && prev.lastAt <= dayStartMs && (dayStartMs - prev.lastAt) <= SNAP_CARRY_MAX_MS) {
        acct.postSnaps[day] = {
          tz: zone,
          openAt: ts,
          openSource: 'prev',
          openFromAt: prev.lastAt,
          lastAt: ts,
          open: Object.assign({}, prev.last),
          last: {},
        };
      } else {
        acct.postSnaps[day] = {
          tz: zone,
          openAt: ts,
          openSource: 'first',
          openFromAt: ts,
          lastAt: ts,
          open: {},
          last: {},
        };
      }
    }
    const bucket = acct.postSnaps[day];
    if (!bucket.open || typeof bucket.open !== 'object') bucket.open = {};
    if (!bucket.last || typeof bucket.last !== 'object') bucket.last = {};
    bucket.lastAt = Math.max(bucket.lastAt || 0, ts);
    for (const p of posts || []) {
      if (!p || !p.id) continue;
      const cur = Math.max(0, Number(p.impressions) || 0);
      const createdDay = Number.isFinite(p.createdAt) ? tzDayKey(p.createdAt, zone) : '';
      bucket.last[p.id] = Math.max(bucket.last[p.id] || 0, cur);
      if (!Object.prototype.hasOwnProperty.call(bucket.open, p.id)) {
        bucket.open[p.id] = createdDay && createdDay >= day ? 0 : cur;
      }
    }
    const trimBefore = addDaysYmd(day, -(KEEP_SNAP_DAYS - 1));
    for (const k of Object.keys(acct.postSnaps)) {
      if (k < trimBefore) delete acct.postSnaps[k];
    }
    return acct;
  }

  function mergeArticleTitles(acct, data) {
    if (!data || !data.titles || typeof data.titles !== 'object') return acct;
    const merged = Object.assign({}, acct.articleTitles, data.titles);
    const keys = Object.keys(merged);
    if (keys.length > 400) {
      const trimmed = {};
      for (const k of keys.slice(keys.length - 400)) trimmed[k] = merged[k];
      acct.articleTitles = trimmed;
    } else {
      acct.articleTitles = merged;
    }
    applyArticleTitles(acct.posts, acct.articleTitles);
    return acct;
  }

  function mergeOcr(acct, ocr, now) {
    const prev = acct.ocr || { payouts: [] };
    const byDate = new Map(prev.payouts.map((p) => [p.date, p]));
    for (const p of ocr.payouts) byDate.set(p.date, p);
    acct.ocr = {
      status: ocr.status !== 'unknown' ? ocr.status : prev.status || 'unknown',
      total: ocr.total != null ? ocr.total : prev.total,
      nextPayoutDate: ocr.nextPayoutDate || prev.nextPayoutDate || null,
      payouts: [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1)),
      progress: ocr.progress.length ? ocr.progress : prev.progress || [],
    };
    const hasAnalyticsData = !!(acct.daily && Object.keys(acct.daily).length > 0) ||
      !!(acct.posts && acct.posts.length > 0) ||
      !!(acct.updated && acct.updated.content > 0);
    if (acct.ocr.status === 'enrolled' || ocr.needsPremium === false) {
      acct.analyticsLocked = false;
    } else if (ocr.needsPremium === true && !hasAnalyticsData) {
      acct.analyticsLocked = true;
    }
    acct.updated.ocr = now;
    return acct;
  }

  /* ---------- chrome.storage 封装（仅在扩展里用） ---------- */

  const key = (handle) => 'acct:' + String(handle).toLowerCase();
  const updateQueues = new Map();

  async function load(handle) {
    const k = key(handle);
    const r = await chrome.storage.local.get(k);
    return r[k] || emptyAccount(handle);
  }

  async function save(acct) {
    await chrome.storage.local.set({ [key(acct.handle)]: acct });
  }

  function update(handle, fn) {
    const k = key(handle);
    const prev = updateQueues.get(k) || Promise.resolve();
    const mutate = async () => {
      const acct = await load(handle);
      fn(acct);
      await save(acct);
      return acct;
    };
    const run = prev.catch(() => {}).then(() =>
      root.navigator?.locks?.request ? root.navigator.locks.request('xgs-store-' + k, mutate) : mutate());
    const tail = run.catch(() => {}).then(() => {
      if (updateQueues.get(k) === tail) updateQueues.delete(k);
    });
    updateQueues.set(k, tail);
    return run;
  }

  const DEFAULT_SETTINGS = {
    impressionTarget: 500000,
    followerTarget: 500,
    collapsed: false,
    pos: null, // {right, bottom}
    tab: 'post',
    range: 7,
    sortBy: 'impressions',
    autoSync: true,
    syncIntervalMin: 3,
    embedSidebar: true,
    lang: 'auto', // auto 跟随浏览器 | zh | en
    timezone: 'auto', // auto 按浏览器语言默认（zh->Asia/Shanghai, en->America/New_York）| IANA 时区
    lastShareTemplate: null,
    panelTab: 'me',
    radarFilter: 'all',
    bmTrack: 'all',
    bmRange: 7,
    bmSort: 'views',
    autoFormula: false,
    copilotAutoPeek: false,
    copilotPeekFreq: 'normal',
    copilotFeedBtn: true,
    feedVelocityBadge: true,
    replyGuardAutoPeek: false,
    replyGuardWindowHours: 24,
    replyGuardBatchLimit: 5,
    replyGuardPeekFreq: 'normal',
    replyGuardVoiceHandle: '',
    copilotTemplate: 'contrarian',
    copilotReplyTemplate: 'witty',
    copilotVoiceHandle: '',
    copilotPersona: '',
    threadDrafts: false,
    aiProvider: 'glm',
    xaiModel: '',
    aiBaseUrl: '',
    aiModel: '',
  };

  async function loadAiKey() {
    const r = await chrome.storage.local.get('xgsModelKey');
    return String(r.xgsModelKey || '').trim();
  }

  async function saveAiKey(apiKey) {
    await chrome.storage.local.set({ xgsModelKey: String(apiKey || '').trim() });
  }

  function sanitizeVoiceHandle(raw) {
    const B = Benchmarks();
    if (B && typeof B.normalizeHandle === 'function') return B.normalizeHandle(raw) || '';
    const s = String(raw || '').replace(/^@+/, '').trim();
    return /^[A-Za-z0-9_]{1,15}$/.test(s) ? s : '';
  }

  function sanitizeTimezone(raw) {
    const s = typeof raw === 'string' ? raw.trim() : '';
    if (!s || s === 'auto') return 'auto';
    const T = TZ();
    if (T && typeof T.isValidTimezone === 'function') {
      return T.isValidTimezone(s) ? s : 'auto';
    }
    return s;
  }

  async function loadSettings() {
    const r = await chrome.storage.local.get('settings');
    const s = Object.assign({}, DEFAULT_SETTINGS, r.settings || {});
    if (s.range !== 7 && s.range !== 30) s.range = 30; // 旧版的 28 天统一改为近 30 天
    s.autoSync = true;
    s.syncIntervalMin = 3;
    s.timezone = sanitizeTimezone(s.timezone);
    s.copilotPersona = String(s.copilotPersona || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
    s.copilotVoiceHandle = sanitizeVoiceHandle(s.copilotVoiceHandle);
    s.copilotPeekFreq = s.copilotPeekFreq === 'low' ? 'low' : 'normal';
    s.replyGuardWindowHours = [12, 24, 48, 72, 168].includes(Number(s.replyGuardWindowHours)) ? Number(s.replyGuardWindowHours) : 24;
    s.replyGuardBatchLimit = [3, 5, 8, 10].includes(Number(s.replyGuardBatchLimit)) ? Number(s.replyGuardBatchLimit) : 5;
    s.replyGuardPeekFreq = s.replyGuardPeekFreq === 'low' ? 'low' : 'normal';
    s.replyGuardVoiceHandle = sanitizeVoiceHandle(s.replyGuardVoiceHandle);
    return s;
  }

  async function saveSettings(patch, modelKey) {
    const s = Object.assign(await loadSettings(), patch);
    s.timezone = sanitizeTimezone(s.timezone);
    s.copilotPersona = String(s.copilotPersona || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
    s.copilotVoiceHandle = sanitizeVoiceHandle(s.copilotVoiceHandle);
    s.copilotPeekFreq = s.copilotPeekFreq === 'low' ? 'low' : 'normal';
    s.replyGuardWindowHours = [12, 24, 48, 72, 168].includes(Number(s.replyGuardWindowHours)) ? Number(s.replyGuardWindowHours) : 24;
    s.replyGuardBatchLimit = [3, 5, 8, 10].includes(Number(s.replyGuardBatchLimit)) ? Number(s.replyGuardBatchLimit) : 5;
    s.replyGuardPeekFreq = s.replyGuardPeekFreq === 'low' ? 'low' : 'normal';
    s.replyGuardVoiceHandle = sanitizeVoiceHandle(s.replyGuardVoiceHandle);
    await chrome.storage.local.set(modelKey === undefined ? { settings: s } : {settings:s, xgsModelKey:modelKey});
    return s;
  }

  async function loadLastHandle() {
    const r = await chrome.storage.local.get('lastHandle');
    return r.lastHandle || null;
  }

  async function saveLastHandle(h) {
    if (h) await chrome.storage.local.set({ lastHandle: h });
  }

  async function clearAll() {
    await chrome.storage.local.clear();
  }

  function mergeRadarData(acct, incomingTweets, now) {
    const R = Radar();
    if (!R) return acct;
    acct.radar = R.mergeRadar(acct.radar, incomingTweets, acct.posts, acct.handle, now);
    const B = Benchmarks();
    if (B) B.ingestPassiveTweets(acct, incomingTweets, now);
    const bmList = acct.benchmarks && Array.isArray(acct.benchmarks.list) ? acct.benchmarks.list : [];
    const dismissed = acct.benchmarks && Array.isArray(acct.benchmarks.dismissed) ? acct.benchmarks.dismissed : [];
    const prevCand = acct.benchmarks && Array.isArray(acct.benchmarks.candidates) ? acct.benchmarks.candidates : [];
    acct.benchmarks = Object.assign(
      { list: [], candidates: [], dismissed: [], updatedAt: 0, lastAutoSyncAt: 0 },
      acct.benchmarks,
      { candidates: R.discoverCandidates(incomingTweets, bmList, acct.handle, prevCand, dismissed, now) }
    );
    return acct;
  }

  function mergeBenchmarkData(acct, handle, profile, tweets, now, opts) {
    const B = Benchmarks();
    if (!B) return acct;
    if (profile) B.mergeBenchmarkProfile(acct, handle, profile, now);
    if (Array.isArray(tweets)) B.mergeBenchmarkTweets(acct, handle, tweets, now, opts);
    return acct;
  }

  function updateRateLimit(acct, remaining, resetSec, status, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    if (status === 429) {
      const resetMs = Number(resetSec) > 0 ? Number(resetSec) * 1000 : ts + 15 * 60000;
      acct.rateLimitUntil = Math.max(acct.rateLimitUntil || 0, Math.min(ts + 30 * 60000, Math.max(ts + 60000, resetMs)));
      return acct;
    }
    const rem = Number(remaining);
    if (Number.isFinite(rem) && rem <= 2 && Number(resetSec) > 0) {
      acct.rateLimitUntil = Math.max(acct.rateLimitUntil || 0, Math.min(ts + 20 * 60000, Number(resetSec) * 1000));
    }
    return acct;
  }

  function saveTopFormula(acct, sliceKey, entry) {
    if (!acct || !sliceKey || !entry || !Array.isArray(entry.bullets) || !entry.bullets.length) return acct;
    if (!acct.topFormula || typeof acct.topFormula !== 'object') acct.topFormula = {};
    const cleanBullets = entry.bullets
      .map((b) => String(b || '').trim().slice(0, 160))
      .filter(Boolean)
      .slice(0, 3);
    if (!cleanBullets.length) return acct;
    const cleanTopics = Array.isArray(entry.topics)
      ? entry.topics.map((t) => String(t || '').trim().slice(0, 80)).filter(Boolean).slice(0, 3)
      : [];
    acct.topFormula[String(sliceKey)] = {
      v: Number(entry.v) || 2,
      bullets: cleanBullets,
      topics: cleanTopics,
      text: cleanBullets.join('\n'),
      topSig: String(entry.topSig || ''),
      updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : Date.now(),
      provider: String(entry.provider || 'x-grok'),
    };
    const keys = Object.keys(acct.topFormula);
    if (keys.length > 16) {
      keys
        .sort((a, b) => ((acct.topFormula[a] && acct.topFormula[a].updatedAt) || 0) - ((acct.topFormula[b] && acct.topFormula[b].updatedAt) || 0))
        .slice(0, keys.length - 16)
        .forEach((k) => { delete acct.topFormula[k]; });
    }
    return acct;
  }

  const api = {
    emptyAccount, mergeOverview, mergeContent, mergeArticleTitles, mergeOcr, recordPostSnaps, recordTodayTrace, mergeRadarData, mergeBenchmarkData, saveTopFormula, updateRateLimit, load, save, update, loadSettings, saveSettings, loadAiKey, saveAiKey, loadLastHandle, saveLastHandle, clearAll, DEFAULT_SETTINGS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { store: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
