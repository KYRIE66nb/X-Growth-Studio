/*
 * 诊断日志与排查报告导出：
 * - 纯函数部分（sanitizeData / appendEntry / buildDiagnosticReport）可在 Node 中测试；
 * - 浏览器侧按上限（MAX_LOGS）环形保存最近事件到 chrome.storage.local，绝不记录请求凭证与帖子正文。
 */
(function (root) {
  'use strict';

  const MAX_LOGS = 200;
  const STORAGE_KEY = 'debugLogs';
  const SENSITIVE_KEY_RE = /auth|cookie|token|secret|password|csrf|body|full_text|text/i;
  const MAX_STR_LEN = 160;
  const LEVELS = new Set(['info', 'warn', 'error']);

  function sanitizeData(val, depth) {
    const d = depth || 0;
    if (val === undefined) return undefined;
    if (val === null || typeof val === 'boolean') return val;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    if (typeof val === 'string') {
      return val.length > MAX_STR_LEN ? val.slice(0, MAX_STR_LEN) + '…' : val;
    }
    if (d >= 5) return '[Truncated]';
    if (Array.isArray(val)) {
      return val.slice(0, 30).map((item) => sanitizeData(item, d + 1));
    }
    if (typeof val === 'object') {
      const out = {};
      for (const k of Object.keys(val)) {
        if (SENSITIVE_KEY_RE.test(k)) continue;
        const clean = sanitizeData(val[k], d + 1);
        if (clean !== undefined) out[k] = clean;
      }
      return out;
    }
    return String(val);
  }

  function appendEntry(entries, entry, max) {
    const limit = max > 0 ? max : MAX_LOGS;
    const list = Array.isArray(entries) ? entries.slice() : [];
    const raw = entry && typeof entry === 'object' ? entry : { event: String(entry || '') };
    const ts = typeof raw.ts === 'number' && Number.isFinite(raw.ts) ? raw.ts : Date.now();
    const level = LEVELS.has(raw.level) ? raw.level : 'info';
    const item = {
      ts,
      time: new Date(ts).toISOString(),
      level,
      event: String(raw.event || ''),
    };
    if (raw.data !== undefined) {
      const clean = sanitizeData(raw.data, 0);
      if (clean !== undefined) item.data = clean;
    }
    list.push(item);
    return list.length > limit ? list.slice(list.length - limit) : list;
  }

  function pickSettings(settings) {
    if (!settings || typeof settings !== 'object') return null;
    const keys = [
      'tab', 'range', 'sortBy', 'autoSync', 'syncIntervalMin',
      'embedSidebar', 'lang', 'impressionTarget', 'followerTarget', 'collapsed', 'lastDark',
      'copilotAutoPeek', 'copilotFeedBtn',
    ];
    const out = {};
    for (const k of keys) {
      if (settings[k] !== undefined) out[k] = settings[k];
    }
    return out;
  }

  function summarizeAccount(acct, model) {
    if (!acct || typeof acct !== 'object') return null;
    const posts = Array.isArray(acct.posts) ? acct.posts : [];
    const postsByKind = { post: 0, article: 0, reply: 0 };
    const articles = [];
    let maxPostImpressions = 0;
    for (const p of posts) {
      if (!p) continue;
      if (p.kind === 'article') {
        postsByKind.article++;
        articles.push(p);
      } else if (p.kind === 'reply') postsByKind.reply++;
      else postsByKind.post++;
      if (typeof p.impressions === 'number' && p.impressions > maxPostImpressions) {
        maxPostImpressions = p.impressions;
      }
    }
    let withTitle = 0;
    let untitled = 0;
    let withArticleId = 0;
    for (const a of articles) {
      if (a.title || a.text) withTitle++;
      else untitled++;
      if (a.articleId) withArticleId++;
    }
    const orderedArticles = articles.slice().sort((a, b) => Number(!!(a.title || a.text)) - Number(!!(b.title || b.text)));
    const articleSample = orderedArticles.slice(0, 5).map((a) => ({
      id: a.id || null,
      articleId: a.articleId || null,
      hasTitle: !!(a.title || a.text),
      titleLen: [...String(a.title || a.text || '')].length,
      imp: a.impressions || 0,
    }));
    const dailyKeys = acct.daily && typeof acct.daily === 'object' ? Object.keys(acct.daily).sort() : [];
    const dataTo = (model && model.dataTo) || (dailyKeys.length ? dailyKeys[dailyKeys.length - 1] : null);
    const ocr = acct.ocr && typeof acct.ocr === 'object' ? acct.ocr : null;
    return {
      handle: acct.handle || null,
      hasUserId: !!acct.userId,
      hasDisplayName: !!acct.displayName,
      analyticsLocked: !!acct.analyticsLocked,
      dailyDays: dailyKeys.length,
      dataTo,
      recentDays: acct.recent && typeof acct.recent === 'object' ? Object.keys(acct.recent).length : 0,
      postsTotal: posts.length,
      postsByKind,
      articlesSummary: {
        total: articles.length,
        withTitle,
        untitled,
        withArticleId,
        cachedTitleCount: acct.articleTitles && typeof acct.articleTitles === 'object' ? Object.keys(acct.articleTitles).length : 0,
        sample: articleSample,
      },
      maxPostImpressions,
      ocrStatus: (ocr && ocr.status) || 'unknown',
      payoutCount: ocr && Array.isArray(ocr.payouts) ? ocr.payouts.length : 0,
      hasNextPayout: !!(ocr && ocr.nextPayoutDate),
      updated: acct.updated ? Object.assign({}, acct.updated) : null,
      onboardStarted: !!acct.onboardStarted,
      onboardCelebrated: !!acct.onboardCelebrated,
      onboardSpotlightDismissed: !!acct.onboardSpotlightDismissed,
    };
  }

  function buildDiagnosticReport(opts) {
    const o = opts || {};
    const now = typeof o.now === 'number' ? o.now : Date.now();
    const m = o.model || null;
    const logs = Array.isArray(o.logs) ? o.logs.slice(-MAX_LOGS) : [];
    return {
      exportedAt: new Date(now).toISOString(),
      extension: {
        version: o.version || '',
        lang: o.lang || 'auto',
      },
      env: {
        path: o.path || '',
        ua: o.ua || '',
      },
      settings: pickSettings(o.settings),
      accountSummary: summarizeAccount(o.acct, m),
      viewSummary: m ? {
        hasOverview: !!m.hasOverview,
        hasPosts: !!m.hasPosts,
        analyticsLocked: !!m.analyticsLocked,
        topCount: Array.isArray(m.top) ? m.top.length : 0,
        topUntitledCount: Array.isArray(m.top) ? m.top.filter((p) => !p || !p.text).length : 0,
        poolCount: typeof m.poolCount === 'number' ? m.poolCount : 0,
        insightsCount: Array.isArray(m.insights) ? m.insights.length : 0,
        isEnrolled: !!m.isEnrolled,
        showThresholdProgress: !!m.showThresholdProgress,
        status: m.status || 'unknown',
      } : null,
      logs,
    };
  }

  /* ---------- 浏览器存储封装 ---------- */

  let memLogs = null;
  let pendingQueue = [];
  let loadPromise = null;
  let flushTimer = null;

  function hasStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  async function loadLogs() {
    if (memLogs !== null) return memLogs.slice();
    if (!hasStorage()) {
      memLogs = pendingQueue.slice();
      pendingQueue = [];
      return memLogs.slice();
    }
    if (!loadPromise) {
      loadPromise = chrome.storage.local.get(STORAGE_KEY).then((r) => {
        const stored = Array.isArray(r && r[STORAGE_KEY]) ? r[STORAGE_KEY] : [];
        let merged = stored.slice(-MAX_LOGS);
        if (pendingQueue.length) {
          for (const item of pendingQueue) merged = appendEntry(merged, item, MAX_LOGS);
          pendingQueue = [];
        }
        memLogs = merged;
        return memLogs.slice();
      }).catch(() => {
        memLogs = pendingQueue.slice(-MAX_LOGS);
        pendingQueue = [];
        return memLogs.slice();
      });
    }
    return loadPromise;
  }

  function scheduleFlush() {
    if (!hasStorage() || flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (memLogs === null) return;
      chrome.storage.local.set({ [STORAGE_KEY]: memLogs }).catch(() => {});
    }, 300);
  }

  function record(level, event, data) {
    const entry = { ts: Date.now(), level, event, data };
    if (memLogs === null) {
      pendingQueue = appendEntry(pendingQueue, entry, MAX_LOGS);
      loadLogs().then(() => scheduleFlush());
      return;
    }
    memLogs = appendEntry(memLogs, entry, MAX_LOGS);
    scheduleFlush();
  }

  async function clearLogs() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    memLogs = [];
    pendingQueue = [];
    loadPromise = Promise.resolve([]);
    if (hasStorage()) {
      await chrome.storage.local.remove(STORAGE_KEY).catch(() => {});
    }
  }

  const api = {
    MAX_LOGS,
    STORAGE_KEY,
    sanitizeData,
    appendEntry,
    buildDiagnosticReport,
    loadLogs,
    record,
    clearLogs,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { log: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
