/* Isolated extension panel. Only read rendered page content. */
(() => {
  'use strict';
  if (window.__xguruMain) return;
  window.__xguruMain = true;

  const { parse: P, store: S, view: V, log: Log, radar: R, benchmarks: B, copilot: C, aiBrain: AB, replyGuard: RG, tz: TZ } = window.XP;

  function currentTz() {
    const lang = V && typeof V.resolveLang === 'function' ? V.resolveLang(settings && settings.lang) : 'zh';
    if (TZ && typeof TZ.resolveTimezone === 'function') {
      return TZ.resolveTimezone(settings && settings.timezone, { lang });
    }
    return lang === 'en' ? 'America/New_York' : 'Asia/Shanghai';
  }
  const OCR_PATH = /^\/i\/jf\/creators\/original_content_rewards/;
  const PAYWALL_PATH = /^\/i\/jf\/creators\/analytics_paywall/;
  const CREATOR_PATH = /^\/i\/jf\/creators\//;
  const ANALYTICS_PATH = /^\/i\/account_analytics/;
  const CONTENT_PATH = /^\/i\/account_analytics\/content/;
  const HOME_PATH = /^\/home\/?$/;
  const NOTIFICATIONS_PATH = /^\/notifications/;

  let handle = null;
  let settings = null;
  let acct = null;
  const ui = {
    collapsed: false,
    showSettings: false,
    settingsTab: 'general',
    syncing: false,
    syncNote: '',
    exportNote: '',
    dismissOnboard: true,
    onboardModal: false,
    dismissSpotlight: true,
    celebrateModal: false,
    celebrateStep: 'welcome',
    celebratePersonaDraft: undefined,
    exposureModal: null,
    onSetupPage: false,
    radarSyncing: false,
    bmSyncing: false,
    bmSyncProgress: '',
    bmDetailHandle: null,
    bmFetchingHandle: null,
    bmAddOpen: null,
    bmAddError: '',
    bmCandOpen: false,
    bmStyleEditing: false,
    bmStyleDraft: '',
    bmStyleBusyHandle: null,
    bmStyleError: '',
    bmPackMode: null,
    bmPackIncludeCards: true,
    bmPackSelected: null,
    bmPackInput: '',
    bmPackUpdateCards: false,
    bmPackNotice: '',
    aiKeyMasked: '',
    grokQuotaBusy: false,
    formulaBusyKey: '',
    formulaError: '',
    formulaErrorKey: '',
    copilot: {
      open: false,
      reqId: 0,
      source: null,
      templateId: 'contrarian',
      generatedTemplateId: '',
      voiceHandle: '',
      generatedVoiceHandle: '',
      draftCache: {},
      voiceSyncing: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      contextLoading: false,
      contextPromise: null,
      contextAttempted: false,
      freeWrite: false,
      idea: '',
      generatedIdea: '',
      topic: '',
      generatedTopic: '',
      loading: false,
      text: '',
      drafts: [],
      angles: [],
      draftIdx: 0,
      reason: '',
      error: '',
      needWarmup: false,
      fillNote: '',
      fillNoteKind: '',
      publishing: false,
      userEdited: false,
      personaOpen: false,
      personaDraft: null,
      muteMenuOpen: false,
    },
    replyGuard: {
      peekOpen: false,
      modalOpen: false,
      settingsModalOpen: false,
      hasScanned: false,
      loading: false,
      phase: '',
      sending: false,
      stopRequested: false,
      finished: false,
      muteMenuOpen: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      voiceSyncing: false,
      items: [],
      filteredBlacklistCount: 0,
      totalUnreplied: 0,
      windowHours: 24,
      pendingCount: 0,
      error: '',
      notice: '',
      noticeKind: '',
    },
  };
  let host = null;
  let shadow = null;
  let isEmbedded = false;
  let isModalHost = false;
  let draggedSincePress = false;
  let positionSave = Promise.resolve();
  let scrollLocked = false;
  let prevOverflow = null;
  let mountObserver = null;
  let toolbarPanel = false;
  let bootAt = Date.now();
  const startedAt = Date.now();
  let lastHtml = '';
  let syncNoteTimer = null;
  let exportNoteTimer = null;
  let onboardingSyncLock = false;
  function logEvent(level, event, data) {
    if (Log && typeof Log.record === 'function') Log.record(level, event, data);
  }

  /* ---------- 当前账号 ---------- */

  function detectHandle() {
    return window.XP.insights.account(document) || null;
  }

  async function syncOnboardingState() {
    if (document.hidden || !handle || !acct || onboardingSyncLock) return;
    if (acct.analyticsLocked) return;
    const hasOverview = !!(acct.daily && Object.keys(acct.daily).length > 0);
    const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
    const hasOcr = !!(acct.ocr && acct.ocr.status && acct.ocr.status !== 'unknown');
    if ((!hasOverview || !hasContentSynced || !hasOcr) && !acct.onboardStarted) {
      onboardingSyncLock = true;
      try {
        acct = await S.update(handle, (a) => { a.onboardStarted = true; });
        logEvent('info', 'onboard.started', { hasOverview, hasContentSynced, hasOcr });
      } finally {
        onboardingSyncLock = false;
      }
      return;
    }
    if (!ui.dismissOnboard && acct.onboardStarted && !acct.onboardCelebrated && hasOverview && hasContentSynced && hasOcr && !ui.celebrateModal) {
      ui.celebrateModal = true;
      ui.celebrateStep = 'welcome';
      ui.celebratePersonaDraft = undefined;
      ui.dismissSpotlight = true;
      hideSpotlight();
      logEvent('info', 'onboard.celebrate_show', { path: location.pathname });
    }
  }

  async function setHandle(h, fromCache) {
    if (!h || h === handle) return;
    if (handle && handle.toLowerCase() !== h.toLowerCase()) {
      if (document.getElementById('xgs-reopen')) return;
      // Never reload a page that might contain an unsaved draft.
      ui.replyGuard.stopRequested = true;
      rgScanSeq++;
      window.XP.share?.close();
      hidePanelUi(false);
      if (rgPortal) rgPortal.style.display = 'none';
      if (!document.getElementById('xgs-reopen')) {
        const note = document.createElement('div');
        note.id = 'xgs-reopen';
        note.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:14px;border-radius:12px;background:#172638;color:white;font:14px system-ui';
        note.textContent = V.L('X 账号已切换，请保存草稿并刷新页面以重新打开 X Growth Studio。','X account changed. Save drafts and refresh to reopen X Growth Studio.');
        document.body.appendChild(note);
      }
      return;
    }
    document.getElementById('xgs-reopen')?.remove();
    handle = h;
    logEvent('info', 'handle.set', { handle: h, fromCache: !!fromCache });
    if (!fromCache) S.saveLastHandle(handle).catch(() => {});
    acct = await S.load(handle);
    acct.avatar = window.XP.ownerAvatar.read(document, handle) || acct.avatar;
    await syncOnboardingState();
    checkAutoSync();
    watchAnalyticsPaywall();
    render();
    setTimeout(checkAutoSync, 3000);
    scheduleTopFormulaCheck(800);
  }

  function showSyncNote(text) {
    clearTimeout(syncNoteTimer);
    ui.syncNote = text;
    renderSoon();
    syncNoteTimer = setTimeout(() => {
      ui.syncNote = '';
      renderSoon();
    }, 4000);
  }

  function isRateLimited(now) {
    return !!(acct && acct.rateLimitUntil && acct.rateLimitUntil > (now || Date.now()));
  }

  let modelRevision = 0;
  let lastSample = 0, lastSignature = '', collecting = false;
  function cacheSnapshot(snapshot) {
    const rows = [...snapshot.posts, ...snapshot.comments];
    rows.forEach(cacheTweetMetaNode);
    recordFeedMetrics(rows);
  }

  async function mergeSnapshot(snapshot, benchmark) {
    const owner = snapshot.handle;
    if (!activeOwner(owner)) return false;
    if (snapshot.ocr && OCR_PATH.test(location.pathname)) {
      const main = document.querySelector('main');
      const verified = detectOcrPremiumStatus(main);
      if (verified !== 'unknown') snapshot.ocr.needsPremium = verified === 'unmet';
    }
    cacheSnapshot(snapshot);
    const matches = benchmark && snapshot.posts.filter(p =>
      p.authorHandle?.toLowerCase() === benchmark.toLowerCase() && !p.isReply &&
      !p.isRetweet && p.createdAt && Number.isFinite(p.views));
    if (benchmark && !matches.length) return false;
    const updated = await S.update(owner, a => {
      window.XP.insights.merge(a, snapshot, Date.now(), currentTz());
      if (benchmark) B.mergeBenchmarkTweets(a, benchmark,
        matches.map(p=>({...p,retweets:p.reposts ?? p.retweets})), Date.now());
    });
    if (!activeOwner(owner)) return false;
    acct = updated;
    renderSoon();
    return true;
  }

  async function checkAutoSync() {
    if (!chrome.runtime?.id || document.hidden || !settings || !activeOwner(handle) ||
        collecting || Date.now()-lastSample < 2400) return;
    lastSample = Date.now();
    collecting = true;
    try {
      const snap = window.XP.insights.read(document);
      const signature = JSON.stringify(snap);
      if (signature === lastSignature) return;
      if (await mergeSnapshot(snap)) {
        lastSignature = signature;
        if (snap.posts.length && settings.copilotAutoPeek) await maybeTriggerAutoPeek();
      }
    } catch (e) { logEvent('warn','snapshot.failed',{message:e.message}); }
    finally { collecting = false; }
  }

  async function triggerSync(reason) {
    if (reason !== 'manual') return checkAutoSync();
    const owner = handle;
    clearTimeout(syncNoteTimer);
    if (ui.syncing || !activeOwner(owner)) return;
    ui.syncNote = '';
    ui.syncing = true;
    renderSoon();
    const missing = [];
    try {
      await mergeSnapshot(window.XP.insights.read(document));
      for (const [kind,label] of [['profile',V.L('主页','Profile')],['overview',V.L('曝光','Reach')],
                                 ['content',V.L('内容','Posts')],['rewards',V.L('收益','Rewards')]]) {
        if (!activeOwner(owner) || document.hidden) {
          showSyncNote(V.L('页面已切换，同步停止','Page changed. Sync stopped.'));
          return;
        }
        ui.syncNote = V.L('正在读取','Reading ') + label;
        renderSoon();
        try {
          const snapshot = await window.XP.bridge.read(kind,owner);
          if (!await mergeSnapshot(snapshot) || kind === 'overview' && !Object.keys(snapshot.daily).length) missing.push(label);
        } catch { missing.push(label); }
      }
      showSyncNote(missing.length ? V.L('未读到','Unavailable ') + ' ' + missing.join(' / ') : V.L('同步完成','Sync complete'));
    } catch { showSyncNote(V.L('同步未完成，请打开相应页面重试','Open the relevant page and retry.')); }
    finally { ui.syncing = false; renderSoon(); }
  }

  let lastRadarAttempt = 0;
  async function triggerRadarSync(reason) {
    lastRadarAttempt = Date.now();
    if (ui.radarSyncing || !activeOwner(handle)) return;
    ui.radarSyncing = true;
    renderSoon();
    try {
      const snap = await window.XP.bridge.read('home',handle);
      if (!await mergeSnapshot(snap)) throw Error();
      if (reason === 'manual') showSyncNote(V.L('已更新热点','Radar updated'));
    } catch { showSyncNote(V.L('未读到首页帖子，请在首页滚动载入','Scroll Home to load more posts.')); }
    finally { ui.radarSyncing = false; renderSoon(); }
  }

  function checkRadarAutoSync() {
    if (settings?.panelTab !== 'radar' || document.hidden || ui.showSettings ||
        ui.radarSyncing || ui.syncing || isRateLimited() || !activeOwner(handle)) return;
    const last = Math.max(lastRadarAttempt, acct.radar?.updatedAt || 0);
    if (Date.now() - last >= 15 * 60000) triggerRadarSync('auto');
    else checkAutoSync();
  }

  async function fetchBenchmarkOne(target) {
    if (!target || !activeOwner(handle) || isRateLimited()) return false;
    ui.bmFetchingHandle = target;
    renderSoon();
    try {
      const snap = await window.XP.bridge.read('profile',handle,target);
      if (!await mergeSnapshot(snap,target)) throw Error();
      return true;
    } catch {
      showSyncNote(V.L('未读到对标帖子，已保留历史数据','No posts found. History retained.'));
      return false;
    } finally { ui.bmFetchingHandle = null; renderSoon(); }
  }

  function requestReplyGuardSend(id, text, original, author, canSend, scheduled = false) {
    const owner = handle;
    const current = who => activeOwner(who) && !isRateLimited();
    if (original !== !id || !canSend) return Promise.resolve({ok:false,error:'Missing confirmation'});
    return window.XP.bridge.send({owner,replyToId:id,text,authorHandle:author,scheduled},{
      current, beforeSubmit:async()=>current(owner) && await canSend() === true
    });
  }
  async function syncBenchmarkBatch(targets) {
    if (ui.bmSyncing || !targets.length || isRateLimited()) return;
    ui.bmSyncing = true;
    const now0 = Date.now();
    if (handle && acct) {
      acct = await S.update(handle, (a) => {
        B.ensureBenchmarksState(a).lastAutoSyncAt = now0;
      });
    }
    for (let i = 0; i < targets.length; i++) {
      if (document.hidden || !activeOwner(handle) || isRateLimited()) break;
      const bm = targets[i];
      ui.bmSyncProgress = V.L(`同步中 ${i + 1}/${targets.length}`, `Syncing ${i + 1}/${targets.length}`);
      renderSoon();
      await fetchBenchmarkOne(bm.handle);
      if (i < targets.length - 1 && !isRateLimited()) {
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
    ui.bmSyncing = false;
    ui.bmSyncProgress = '';
    renderSoon();
  }

  function checkBenchmarkAutoSync() {
    if (!activeOwner(handle) || settings?.panelTab !== "benchmarks" || !handle || !acct || !settings || !B || ui.bmSyncing || ui.showSettings) return;
    if (document.visibilityState !== 'visible' || isRateLimited()) return;
    const bms = acct.benchmarks && Array.isArray(acct.benchmarks.list) ? acct.benchmarks.list : [];
    if (!bms.length) return;
    const now = Date.now();
    const lastAuto = (acct.benchmarks && acct.benchmarks.lastAutoSyncAt) || 0;
    if (now - lastAuto < 10 * 60000) return;
    const stale = B.pickNextStaleBenchmarks(acct, now, { staleMs: 60 * 60000, maxCount: 2 });
    if (stale.length) syncBenchmarkBatch(stale);
  }

  async function maybeTriggerAutoPeek() {
    if (document.hidden || !handle || !acct || !settings || !C) return;
    if (!HOME_PATH.test(location.pathname)) return;
    if (ui.collapsed || ui.showSettings || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return;
    if (ui.copilot && ui.copilot.open) return;
    const now = Date.now();
    const tz = currentTz();
    const hit = C.shouldAutoPeek({ acct, radar: acct.radar, settings, now, tz });
    if (!hit) return;
    acct = await S.update(handle, (a) => { C.markPeekShown(a, hit.id, now, tz); });
    openCopilotForSource(Object.assign({}, hit, { sourceType: 'radar', isAutoPeek: true }), settings.copilotTemplate || 'contrarian');
  }

  let copilotReqSeq = 0;
  const tweetMetaCache = new Map();
  const TWEET_META_CACHE_MAX = 400;
  const FEED_METRICS_CACHE_MAX = 1500;
  const feedMetricsCache = new Map();
  const BREAKDOWN_CACHE_MAX = 60;
  const breakdownCache = new Map();

  function recordFeedMetrics(tweets) {
    if (!Array.isArray(tweets) || !tweets.length) return false;
    let changed = false;
    for (const t of tweets) {
      if (!t || !t.id) continue;
      const id = String(t.id);
      const views = Math.max(0, Number(t.views) || 0);
      const createdAt = Number(t.createdAt) || 0;
      if (!views || !createdAt) continue;
      const prev = feedMetricsCache.get(id);
      if (prev) feedMetricsCache.delete(id);
      const merged = {
        id,
        authorHandle: t.authorHandle || (prev && prev.authorHandle) || '',
        authorName: t.authorName || (prev && prev.authorName) || '',
        text: (t.text && (!prev || !prev.text || t.text.length >= prev.text.length)) ? t.text : (prev && prev.text) || '',
        translatedText: t.translatedText || (prev && prev.translatedText) || '',
        translatedLang: t.translatedLang || (prev && prev.translatedLang) || '',
        views: Math.max(prev ? prev.views : 0, views),
        likes: Math.max(prev ? prev.likes : 0, Math.max(0, Number(t.likes) || 0)),
        retweets: Math.max(prev ? prev.retweets : 0, Math.max(0, Number(t.reposts ?? t.retweets) || 0)),
        replies: Math.max(prev ? prev.replies : 0, Math.max(0, Number(t.replies) || 0)),
        bookmarks: Math.max(prev ? prev.bookmarks : 0, Math.max(0, Number(t.bookmarks) || 0)),
        createdAt: createdAt || (prev && prev.createdAt) || 0,
        quotedStatusId: String(t.quotedStatusId || (prev && prev.quotedStatusId) || ''),
        fromPage: true,
      };
      feedMetricsCache.set(id, merged);
      changed = true;
    }
    while (feedMetricsCache.size > FEED_METRICS_CACHE_MAX) {
      const oldestKey = feedMetricsCache.keys().next().value;
      if (oldestKey === undefined) break;
      feedMetricsCache.delete(oldestKey);
    }
    return changed;
  }

  function cacheTweetMetaNode(node) {
    if (!node || !node.id) return;
    const id = String(node.id);
    const prev = tweetMetaCache.get(id);
    if (prev) tweetMetaCache.delete(id);
    tweetMetaCache.set(id, Object.assign({}, prev || {}, node, {
      text: node.text || (prev && prev.text) || '',
      translatedText: node.translatedText || (prev && prev.translatedText) || '',
      translatedLang: node.translatedLang || (prev && prev.translatedLang) || '',
      authorHandle: node.authorHandle || (prev && prev.authorHandle) || '',
      authorName: node.authorName || (prev && prev.authorName) || '',
      inReplyToStatusId: node.inReplyToStatusId || (prev && prev.inReplyToStatusId) || '',
      inReplyToScreenName: node.inReplyToScreenName || (prev && prev.inReplyToScreenName) || '',
      conversationId: node.conversationId || (prev && prev.conversationId) || '',
      quotedStatusId: node.quotedStatusId || (prev && prev.quotedStatusId) || '',
    }));
    while (tweetMetaCache.size > TWEET_META_CACHE_MAX) {
      const oldestKey = tweetMetaCache.keys().next().value;
      if (oldestKey === undefined) break;
      tweetMetaCache.delete(oldestKey);
    }
  }
  function applyResolvedThreadToSource(src, resolved) {
    if (!src || !resolved) return;
    const f = resolved.focalUpdate;
    if (f) {
      if (f.text && (!src.text || f.text.length > src.text.length)) src.text = f.text;
      if (f.translatedText && !src.translatedText) src.translatedText = f.translatedText;
      if (f.translatedLang && !src.translatedLang) src.translatedLang = f.translatedLang;
      if (f.inReplyToStatusId && !src.inReplyToStatusId) src.inReplyToStatusId = f.inReplyToStatusId;
      if (f.conversationId && !src.conversationId) src.conversationId = f.conversationId;
    }
    if (Array.isArray(resolved.threadContext) && resolved.threadContext.length) {
      src.threadContext = resolved.threadContext;
    }
  }

  async function ensureReplyThreadContext(cp) {
    if (!cp || !cp.source || !C || typeof C.resolveThreadContext !== 'function') return;
    const src = cp.source;
    const syncResolved = C.resolveThreadContext(src.id, {
      graphMap: tweetMetaCache,
      acct,
      domAncestors: src.threadContext,
    });
    applyResolvedThreadToSource(src, syncResolved);
    if (Array.isArray(src.threadContext) && src.threadContext.length) {
      cp.contextAttempted = true;
      return;
    }
    if (!src.id || isRateLimited()) {
      cp.contextAttempted = true;
      return;
    }
    cp.contextAttempted = true;
    cp.contextLoading = true;
    renderCopilotUi();
    try {
      const snap = await window.XP.bridge.read('status', handle, src.id);
      if (activeOwner(snap.handle)) {
        cacheSnapshot(snap);
        applyResolvedThreadToSource(src, C.resolveThreadContext(src.id, { graphMap: tweetMetaCache, acct, domAncestors: src.threadContext }));
      }
    } catch { /* Keep the visible thread when the detail page is unavailable. */ }
    cp.contextLoading = false;
    if (ui.copilot === cp) renderCopilotUi();
  }

  function renderCopilotUi() {
    if (isPanelAllowed() && handle && acct && settings) renderSoon();
    else renderCopilotPortal();
  }

  function resolveInitialVoiceHandle(requestedVoice) {
    const bms = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
    const cand = requestedVoice != null
      ? String(requestedVoice).replace(/^@+/, '').trim()
      : String((settings && settings.copilotVoiceHandle) || '').replace(/^@+/, '').trim();
    if (!cand) return '';
    const hit = bms.find((b) => b && String(b.handle || '').toLowerCase() === cand.toLowerCase());
    return hit ? hit.handle : '';
  }

  function focusTopicInputAtEnd() {
    const scope = copilotShadow || shadow;
    const inp = scope && scope.querySelector('.cp-topic-inp');
    if (!inp || typeof inp.focus !== 'function') return;
    inp.focus();
    const end = String(inp.value || '').length;
    if (typeof inp.setSelectionRange === 'function') {
      try { inp.setSelectionRange(end, end); } catch (e) { /* 忽略 */ }
    }
    inp.scrollLeft = inp.scrollWidth;
  }

  function openCopilotForSource(srcObj, templateId, opts) {
    if (!srcObj || !C) return;
    const o = opts || {};
    const mode = (o.mode === 'reply' || srcObj.isReply) ? 'reply' : 'post';
    const freeWrite = Boolean(o.freeWrite);
    const voiceHandle = resolveInitialVoiceHandle(o.voiceHandle);
    const tpl = templateId || (mode === 'reply'
      ? ((settings && settings.copilotReplyTemplate) || 'witty')
      : (voiceHandle ? 'voice_native' : ((settings && settings.copilotTemplate) || 'contrarian')));
    const initTopic = o.topic != null
      ? (typeof C.normalizeTopic === 'function' ? C.normalizeTopic(o.topic) : String(o.topic || '').replace(/\s+/g, ' ').trim())
      : '';
    const initIdea = o.idea != null
      ? (typeof C.normalizeIdea === 'function' ? C.normalizeIdea(o.idea) : String(o.idea || '').replace(/\r\n?/g, '\n').trim())
      : '';
    ui.copilot = {
      open: true,
      mode,
      freeWrite,
      fromBreakdown: Boolean(o.fromBreakdown),
      replyTargetEl: o.replyTargetEl || null,
      inlineComposerEl: o.inlineComposerEl || null,
      reqId: 0,
      source: srcObj,
      voiceHandle,
      generatedVoiceHandle: '',
      draftCache: {},
      voiceSyncing: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      contextLoading: false,
      contextPromise: null,
      contextAttempted: false,
      templateId: tpl,
      generatedTemplateId: '',
      idea: initIdea,
      generatedIdea: '',
      topic: initTopic,
      generatedTopic: '',
      loading: false,
      text: '',
      drafts: [],
      angles: [],
      draftIdx: 0,
      reason: '',
      error: '',
      needWarmup: false,
      fillNote: '',
      fillNoteKind: '',
      publishing: false,
      userEdited: false,
      personaOpen: false,
      personaDraft: null,
      muteMenuOpen: false,
    };
    if (o.threadDraft) {
      ui.copilot.text = o.threadDraft.text || '';
      ui.copilot.drafts = ui.copilot.text ? [ui.copilot.text] : [];
      ui.copilot.error = o.threadDraft.error || '';
    }
    renderSoon();
    if (!isPanelAllowed() || !handle || !acct || !settings) {
      renderCopilotPortal();
    }
    if (mode === 'reply' && srcObj.id) {
      ui.copilot.contextPromise = ensureReplyThreadContext(ui.copilot);
    }
    if (freeWrite && voiceHandle && B) {
      const bm = B.findBenchmark(acct, voiceHandle);
      if (bm && (!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited()) {
        fetchBenchmarkOne(bm.handle);
      }
    }
    if ((freeWrite || o.fromBreakdown) && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => focusTopicInputAtEnd());
    }
    if (!settings || !['glm', 'openai-compatible'].includes(settings.aiProvider)) {
      ui.grokQuotaBusy = false;
    }
  }

  function openBreakdownForSource(srcObj, insight) {
    if (!srcObj || !C) return;
    const tid = srcObj.id ? String(srcObj.id) : '';
    const cached = tid ? breakdownCache.get(tid) : null;
    ui.copilot = {
      open: true,
      mode: 'breakdown',
      freeWrite: false,
      fromBreakdown: false,
      replyTargetEl: null,
      inlineComposerEl: null,
      reqId: 0,
      source: Object.assign({}, srcObj, { sourceType: srcObj.sourceType || 'timeline' }),
      insight: insight || null,
      breakdown: cached ? Object.assign({}, cached) : null,
      voiceHandle: '',
      generatedVoiceHandle: '',
      draftCache: {},
      voiceSyncing: false,
      quickVoiceOpen: false,
      quickVoiceDraft: '',
      quickVoiceError: '',
      contextLoading: false,
      contextPromise: null,
      contextAttempted: false,
      templateId: (settings && settings.copilotTemplate) || 'contrarian',
      generatedTemplateId: '',
      idea: '',
      generatedIdea: '',
      topic: '',
      generatedTopic: '',
      loading: !cached,
      text: '',
      drafts: [],
      angles: [],
      draftIdx: 0,
      reason: '',
      error: '',
      needWarmup: false,
      fillNote: '',
      fillNoteKind: '',
      publishing: false,
      userEdited: false,
      personaOpen: false,
      personaDraft: null,
      muteMenuOpen: false,
    };
    renderSoon();
    if (!isPanelAllowed() || !handle || !acct || !settings) {
      renderCopilotPortal();
    }
    if (!cached) generateCopilotBreakdown(false);
    if (!settings || (!['glm', 'openai-compatible'].includes(settings.aiProvider))) {
      ui.grokQuotaBusy = false;
    }
  }

  async function generateCopilotBreakdown(forceRegen) {
    if (!ui.copilot || !ui.copilot.open || ui.copilot.mode !== 'breakdown' || !C) return;
    const cp = ui.copilot;
    const tid = cp.source && cp.source.id ? String(cp.source.id) : '';
    if (!forceRegen && tid && breakdownCache.has(tid)) {
      cp.breakdown = Object.assign({}, breakdownCache.get(tid));
      cp.loading = false;
      cp.error = '';
      renderCopilotUi();
      return;
    }
    const lang = V.resolveLang(settings && settings.lang);
    const reqId = ++copilotReqSeq;
    cp.reqId = reqId;
    cp.loading = true;
    cp.error = '';
    cp.needWarmup = false;
    cp.fillNote = '';
    cp.fillNoteKind = '';
    cp.breakdown = null;
    renderCopilotUi();

    const prompt = C.buildBreakdownPrompt({
      sourceTweet: cp.source,
      insight: cp.insight,
      lang,
    });
    const res = await callAiProvider(prompt, {
      timeoutMs: 45000,
      onProgress: (partialText) => {
        if (!ui.copilot || ui.copilot.reqId !== reqId || ui.copilot.mode !== 'breakdown' || !C) return;
        const parsed = C.parseBreakdownResponse(partialText);
        if (parsed && (parsed.hook || parsed.why || parsed.formula || parsed.reuse || parsed.raw)) {
          ui.copilot.breakdown = parsed;
        }
      },
    });
    if (!ui.copilot || ui.copilot.reqId !== reqId || ui.copilot.mode !== 'breakdown' || !C) return;
    ui.copilot.loading = false;
    if (!res || !res.ok) {
      ui.copilot.error = (res && res.error) || V.L('拆解失败，请稍后重试', 'Breakdown failed, please retry');
      ui.copilot.needWarmup = Boolean(res && res.needWarmup);
    } else {
      const parsed = C.parseBreakdownResponse(res.text);
      if (!parsed || (!parsed.hook && !parsed.why && !parsed.formula && !parsed.reuse && !parsed.raw)) {
        ui.copilot.error = V.L('未能解析出拆解内容，请点重试', 'Could not parse breakdown, please retry');
      } else {
        ui.copilot.breakdown = parsed;
        if (tid) {
          if (breakdownCache.has(tid)) breakdownCache.delete(tid);
          breakdownCache.set(tid, Object.assign({}, parsed));
          while (breakdownCache.size > BREAKDOWN_CACHE_MAX) {
            const oldestKey = breakdownCache.keys().next().value;
            if (oldestKey === undefined) break;
            breakdownCache.delete(oldestKey);
          }
        }
      }
    }
    renderCopilotUi();
  }

  function formatBreakdownCopyText(bd) {
    if (!bd) return '';
    const parts = [];
    if (bd.hook) parts.push(`${V.L('🎣 开头钩子', '🎣 Opening Hook')}\n${bd.hook}`);
    if (bd.why) parts.push(`${V.L('🔥 爆点归因', '🔥 Why It Works')}\n${bd.why}`);
    if (bd.formula) parts.push(`${V.L('📐 结构公式', '📐 Formula')}\n${bd.formula}`);
    if (bd.reuse) parts.push(`${V.L('✨ 可复用切入', '✨ Reusable Angle')}\n${bd.reuse}`);
    if (!parts.length && bd.raw) parts.push(bd.raw);
    return parts.join('\n\n');
  }

  let rgScanSeq = 0;
  let rgAutoTimer = null;
  let rgLastAutoCheckAt = 0;
  const sharedAiBrain = AB && typeof AB.createBrain === 'function'
    ? AB.createBrain({
      getSettings: () => settings || S.DEFAULT_SETTINGS,
      sendRuntimeMessage: (msg) => new Promise((resolve) => {
        if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve({ ok: false, error: 'runtime_unavailable' });
          return;
        }
        chrome.runtime.sendMessage(msg, result => {
          const error = chrome.runtime.lastError;
          resolve(error ? {ok:false,error:error.message} : result);
        });
      }),
      callGrok: prompt => chrome.runtime.sendMessage({type:'xgs:grok', prompt}),
      callGrokWeb: async (prompt, opts) => {
        const owner = handle;
        if (!activeOwner(owner)) return {ok:false, error:V.L('请检查 X 登录账号。','Check your X account.')};
        // Check the live dialog or persisted running claim before showing a
        // stalled private answer. Never interrupt a different active tab.
        const renderId = (opts?.replyBatch || opts?.scheduledPost) && opts.check ? crypto.randomUUID() : null;
        const canRender = (msg, sender, respond) => {
          if (sender.id !== chrome.runtime.id || sender.tab || msg?.type !== 'xgs:grok-can-render' ||
              msg.renderId !== renderId) return;
          Promise.resolve().then(() => opts.check())
            .then(() => {
              if (!activeOwner(owner)) return respond({ok:false});
              respond(document.visibilityState === 'visible' ? {ok:true} : {ok:false,retryable:true});
            }, () => respond({ok:false}));
          return true;
        };
        if (renderId) chrome.runtime.onMessage.addListener(canRender);
        try {
          const result = await chrome.runtime.sendMessage({
            type:'xgs:grok-web', owner, prompt, timeoutMs:opts?.timeoutMs, trial:opts?.trial===true,
            replyBatch:opts?.replyBatch===true, scheduledPost:opts?.scheduledPost===true, renderId
          });
          if (!activeOwner(owner)) return {ok:false, error:V.L('X 账号已改变，本次已停止。','X account changed. Stopped.')};
          return result || {ok:false,error:V.L('未收到 Grok 回答，请刷新 X 页面。','No Grok reply. Refresh X.')};
        } catch {
          return {ok:false,error:V.L('Grok 页面连接中断，请刷新 X 后预览。','Grok page disconnected. Refresh X and preview.')};
        } finally {
          if (renderId && chrome.runtime?.id) chrome.runtime.onMessage.removeListener(canRender);
        }
      },
      L: (...args) => V.L(...args),
    })
    : null;

  function callAiProvider(prompt, opts) {
    if (sharedAiBrain) return sharedAiBrain.generate(prompt, opts);
    return Promise.resolve({ ok: false, error: V.L('AI 大脑模块未就绪', 'AI Brain unavailable') });
  }

  window.XP.automation.watch(() => handle && activeOwner(handle) ? handle : null);

  function activeOwner(owner) {
    return !!owner && owner.toLowerCase() === acct?.handle?.toLowerCase() && owner.toLowerCase() === handle?.toLowerCase()
      && owner.toLowerCase() === detectHandle()?.toLowerCase();
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return;
    if (msg?.type === 'harvey:toggle-panel') {
      if (!settings || !handle || !acct || !appReady() || !activeOwner(handle)) {
        respond({ ok: false });
        return;
      }
      // 手动打开只影响当前页面，不覆盖用户存储的侧栏与折叠偏好。
      ui.collapsed = toolbarPanel && !ui.collapsed;
      toolbarPanel = true;
      stopMountObserver();
      hideSpotlight();
      render();
      respond({ ok: !!host?.isConnected });
      return;
    }
    if (msg?.type === 'xgs:automation-owner') {
      const profile = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
      const id = /^\/(\w{1,15})\/?$/.exec(profile?.getAttribute('href'))?.[1];
      const conflict = !!id && id.toLowerCase() !== msg.owner?.toLowerCase();
      respond({ok: !!id && !conflict && activeOwner(msg.owner) && !isRateLimited(), conflict});
      return;
    }
    if (msg?.type === 'xguru:schedule-ready') {
      // A private Grok page is temporary and must not own an alarm.
      respond({ ok: location.pathname !== '/i/grok' && !!settings && activeOwner(msg.owner) });
      return;
    }
    if (msg?.type !== 'xguru:schedule-run') return;
    if (msg.job?.batchId) { respond({ok:false,error:'Use X API batch delivery'}); return; }
    const expected = msg.job;
    const revision = modelRevision;
    async function verifyClaim() {
      const {xguruScheduledPosts} = await chrome.storage.local.get('xguruScheduledPosts');
      const config = await S.loadSettings();
      const fields = ['id','owner','when','topic','approvedText','providerId','model','baseUrl'];
      const valid = xguruScheduledPosts?.some(job => job.status === 'running'
        && fields.every(k => job[k] === expected[k]) && (job.autoPublish === true) === (expected.autoPublish === true));
      const elapsed = Date.now() - expected.when;
      const model = window.XP.scheduledPosts.config(config);
      if (!valid || revision !== modelRevision || !activeOwner(expected.owner) || isRateLimited()
          || !Number.isFinite(elapsed) || elapsed < 0 || elapsed > 900000
          || Object.keys(model).some(k => expected[k] !== model[k])) {
        throw Error(V.L('定时任务或配置已变化，请核对', 'The schedule or model settings changed.'));
      }
      return config;
    }
    window.XP.scheduledPosts.execute(expected, {
      current: owner => activeOwner(owner) && !isRateLimited(),
      loadSettings: verifyClaim,
      generate: callAiProvider,
      publish: text => requestReplyGuardSend('', text, true, '', async () => {
        await verifyClaim();
        return expected.autoPublish === true;
      }, true),
      L: V.L,
    }).then(respond, e => respond({ ok: false, error: e.message, needsCheck: e.needsCheck === true }));
    return true;
  });

  function cacheCurrentCopilotDraft() {
    const cp = ui.copilot;
    if (!cp || !C || !cp.generatedTemplateId) return;
    const list = Array.isArray(cp.drafts) ? cp.drafts : [];
    if (!list.length) return;
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    const key = C.buildDraftCacheKey({
      mode: isReplyMode ? 'reply' : 'post',
      voiceHandle: cp.generatedVoiceHandle || '',
      templateId: cp.generatedTemplateId,
      idea: cp.generatedIdea || '',
      topic: cp.generatedTopic || '',
    });
    if (!cp.draftCache || typeof cp.draftCache !== 'object') cp.draftCache = {};
    cp.draftCache[key] = {
      drafts: list.slice(),
      angles: Array.isArray(cp.angles) ? cp.angles.slice() : [],
      reason: cp.reason || '',
      draftIdx: Number(cp.draftIdx) || 0,
      text: String(list[Number(cp.draftIdx) || 0] || cp.text || ''),
      generatedTemplateId: cp.generatedTemplateId,
      generatedVoiceHandle: cp.generatedVoiceHandle || '',
      generatedIdea: cp.generatedIdea || '',
      generatedTopic: cp.generatedTopic || '',
    };
  }

  function tryRestoreCachedDraft() {
    const cp = ui.copilot;
    if (!cp || !C || !cp.draftCache) return false;
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    const key = C.buildDraftCacheKey({
      mode: isReplyMode ? 'reply' : 'post',
      voiceHandle: cp.voiceHandle || '',
      templateId: cp.templateId,
      idea: cp.idea || '',
      topic: cp.topic || '',
    });
    const hit = cp.draftCache[key];
    if (!hit || !Array.isArray(hit.drafts) || !hit.drafts.length) return false;
    cp.drafts = hit.drafts.slice();
    cp.angles = Array.isArray(hit.angles) ? hit.angles.slice() : [];
    cp.draftIdx = Math.max(0, Math.min(hit.drafts.length - 1, Number(hit.draftIdx) || 0));
    cp.text = hit.drafts[cp.draftIdx] || hit.text || hit.drafts[0];
    cp.reason = hit.reason || '';
    cp.generatedTemplateId = hit.generatedTemplateId;
    cp.generatedVoiceHandle = hit.generatedVoiceHandle || '';
    cp.generatedIdea = hit.generatedIdea || '';
    cp.generatedTopic = hit.generatedTopic || '';
    cp.error = '';
    cp.needWarmup = false;
    cp.userEdited = false;
    return true;
  }

  async function switchCopilotVoice(rawHandle, opts) {
    if (!ui.copilot || ui.copilot.loading) return;
    const o = opts || {};
    const cp = ui.copilot;
    cacheCurrentCopilotDraft();
    const cleanHandle = rawHandle ? resolveInitialVoiceHandle(rawHandle) : '';
    cp.voiceHandle = cleanHandle;
    cp.quickVoiceError = '';
    if (!o.keepQuickOpen) cp.quickVoiceOpen = false;
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    if (!isReplyMode) {
      if (!cleanHandle && cp.templateId === 'voice_native') {
        cp.templateId = (settings && settings.copilotTemplate) || 'contrarian';
      } else if (cleanHandle && !cp.generatedTemplateId) {
        cp.templateId = 'voice_native';
      }
    }
    tryRestoreCachedDraft();
    settings = await S.saveSettings({ copilotVoiceHandle: cleanHandle });
    renderCopilotUi();
    if (cleanHandle && B) {
      const bm = B.findBenchmark(acct, cleanHandle);
      if (bm && (!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited() && ui.bmFetchingHandle !== bm.handle) {
        fetchBenchmarkOne(bm.handle);
      }
    }
  }

  async function extractStyleCardForBenchmark(bmHandle) {
    if (!handle || !acct || !B || !C || !bmHandle || ui.bmStyleBusyHandle) return;
    let bm = B.findBenchmark(acct, bmHandle);
    if (!bm) return;
    ui.bmStyleBusyHandle = bm.handle;
    ui.bmStyleError = '';
    renderSoon();
    renderCopilotPortal();
    if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
    if ((!Array.isArray(bm.posts) || !bm.posts.length) && !isRateLimited()) {
      await fetchBenchmarkOne(bm.handle);
      bm = B.findBenchmark(acct, bm.handle);
    }
    const samplePack = bm ? B.extractBenchmarkVoiceSamples(bm, { now: Date.now() }) : null;
    if (!samplePack || !samplePack.samples.length) {
      ui.bmStyleBusyHandle = null;
      ui.bmStyleError = (bm && bm.lastError) || V.L('暂无足够近期推文，请先刷新该账号后再试', 'Not enough recent posts — refresh first');
      renderSoon();
      renderCopilotPortal();
      if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
      return;
    }
    const lang = V.resolveLang(settings && settings.lang);
    const prompt = C.buildStyleCardPrompt(bm, samplePack, lang);
    const res = await callAiProvider(prompt, { timeoutMs: 45000 });
    ui.bmStyleBusyHandle = null;
    if (!res || !res.ok) {
      ui.bmStyleError = (res && res.error) || V.L('风格卡提炼失败，请稍后重试', 'Style card extraction failed');
    } else {
      const cardText = C.parseStyleCardResponse(res.text);
      if (!cardText) {
        ui.bmStyleError = V.L('未能解析出有效风格卡，请重试', 'Could not parse style card, please retry');
      } else {
        acct = await S.update(handle, (a) => {
          B.saveBenchmarkStyleCard(a, bm.handle, cardText, {
            now: Date.now(),
            sampleCount: samplePack.samples.length,
            isEdited: false,
          });
        });
        ui.bmStyleError = '';
      }
    }
    renderSoon();
    renderCopilotPortal();
    if (ui.replyGuard && ui.replyGuard.settingsModalOpen) renderRgModalPortal();
  }

  const formulaFailUntil = new Map();
  let formulaDebounceTimer = 0;

  function isAiProviderAutoReady() {
    return settings?.aiProvider !== 'grok-web' && settings?.autoFormula === true && AB.isProviderReady(settings);
  }

  function scheduleTopFormulaCheck(delayMs) {
    clearTimeout(formulaDebounceTimer);
    formulaDebounceTimer = setTimeout(() => {
      formulaDebounceTimer = 0;
      maybeRefreshTopFormula({ force: false });
    }, Number.isFinite(delayMs) ? delayMs : 600);
  }

  async function maybeRefreshTopFormula(opts) {
    const o = opts || {};
    const force = !!o.force;
    if (!handle || !acct || !settings || !C || !S || !isPanelAllowed() || !activeOwner(handle)) return;
    if (ui.formulaBusyKey) return;
    if (!force) {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (ui.collapsed || ui.showSettings || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return;
      if ((settings.panelTab || 'me') !== 'me' || acct.analyticsLocked) return;
      if (!isAiProviderAutoReady()) return;
    }

    const now = Date.now();
    const m = V.buildModel(acct, settings, now);
    const sliceKey = m.topFormulaKey;
    const decision = C.shouldRefreshTopFormula({
      entry: m.aiFormula,
      topSig: m.topFormulaSig,
      topCount: m.top.length,
      now,
      force,
    });
    if (!decision.refresh) return;
    if (!force) {
      const until = formulaFailUntil.get(sliceKey) || 0;
      if (now < until) return;
    }

    ui.formulaBusyKey = sliceKey;
    ui.formulaError = '';
    ui.formulaErrorKey = '';
    renderSoon();

    const prompt = C.buildTopFormulaPrompt({
      topPosts: m.top,
      statsFacts: m.insights,
      kind: settings.tab,
      rangeDays: settings.range,
      sortBy: settings.sortBy,
      lang: m.lang,
      tz: m.tz || currentTz(),
    });

    const provider = (settings && settings.aiProvider) || 'x-grok';
    const res = await callAiProvider(prompt, { timeoutMs: 45000 });
    if (ui.formulaBusyKey === sliceKey) ui.formulaBusyKey = '';

    if (!res || !res.ok) {
      if (force) {
        ui.formulaError = (res && res.error) || V.L('AI 解读失败，请稍后重试', 'AI analysis failed — please retry');
        ui.formulaErrorKey = sliceKey;
      } else {
        formulaFailUntil.set(sliceKey, Date.now() + 30 * 60000);
      }
      logEvent('warn', 'formula.err', { sliceKey, provider, force, error: (res && res.error) || 'unknown' });
      renderSoon();
      return;
    }

    const parsed = C.parseTopFormulaResponse(res.text);
    if (!parsed || !parsed.bullets.length) {
      if (force) {
        ui.formulaError = V.L('未能解析出有效公式，请重试', 'Could not parse formula — please retry');
        ui.formulaErrorKey = sliceKey;
      } else {
        formulaFailUntil.set(sliceKey, Date.now() + 30 * 60000);
      }
      logEvent('warn', 'formula.parse_empty', { sliceKey, provider, force });
      renderSoon();
      return;
    }

    formulaFailUntil.delete(sliceKey);
    const savedAt = Date.now();
    acct = await S.update(handle, (a) => {
      S.saveTopFormula(a, sliceKey, {
        v: C.TOP_FORMULA_VERSION || 2,
        bullets: parsed.bullets,
        topics: parsed.topics || [],
        topSig: m.topFormulaSig,
        updatedAt: savedAt,
        provider,
      });
    });
    logEvent('info', 'formula.ok', { sliceKey, provider, reason: decision.reason, force, count: parsed.bullets.length, topics: (parsed.topics || []).length });
    renderSoon();
  }

  async function generateCopilotDraft(angleHint) {
    if (!ui.copilot || !ui.copilot.open || !C) return;
    const cp = ui.copilot;
    const lang = V.resolveLang(settings && settings.lang);
    const dna = C.extractDna((acct && acct.posts) || [], Date.now());
    const ideaClean = typeof C.normalizeIdea === 'function'
      ? C.normalizeIdea(cp.idea)
      : String(cp.idea || '').replace(/\r\n?/g, '\n').trim();
    const topicClean = typeof C.normalizeTopic === 'function'
      ? C.normalizeTopic(cp.topic)
      : String(cp.topic || '').replace(/\s+/g, ' ').trim();
    const isReplyMode = cp.mode === 'reply' || Boolean(cp.source && cp.source.isReply);
    if (!isReplyMode && (cp.fromBreakdown || cp.freeWrite) && !topicClean) {
      cp.error = V.L('请先填写你要写的创作选题', 'Please enter your topic first');
      renderCopilotUi();
      const scope = copilotShadow || shadow;
      const tInp = scope && scope.querySelector('.cp-topic-inp');
      if (tInp && typeof tInp.focus === 'function') tInp.focus();
      return;
    }

    const reqId = ++copilotReqSeq;
    cp.reqId = reqId;
    cp.loading = true;
    cp.error = '';
    cp.needWarmup = false;
    cp.fillNote = '';
    cp.fillNoteKind = '';
    cp.publishing = false;
    cp.userEdited = false;
    cp.text = '';
    cp.drafts = [];
    cp.angles = [];
    cp.draftIdx = 0;
    cp.reason = '';
    renderCopilotUi();

    let voicePayload = { mode: 'self' };
    const activeVoice = String(cp.voiceHandle || '').replace(/^@+/, '').trim();
    if (activeVoice && B) {
      let bm = B.findBenchmark(acct, activeVoice);
      if (!bm) {
        if (!ui.copilot || ui.copilot.reqId !== reqId) return;
        cp.loading = false;
        cp.error = V.L('未找到该写作分身，请重新选择', 'Persona not found');
        renderCopilotUi();
        return;
      }
      if ((!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited()) {
        cp.voiceSyncing = true;
        renderCopilotUi();
        await fetchBenchmarkOne(bm.handle);
        if (!ui.copilot || ui.copilot.reqId !== reqId) return;
        cp.voiceSyncing = false;
        bm = B.findBenchmark(acct, activeVoice);
      }
      const samplePack = bm
        ? B.extractBenchmarkVoiceSamples(bm, { now: Date.now(), excludeTweetId: cp.source && cp.source.id })
        : null;
      if (!samplePack || !samplePack.samples.length) {
        cp.loading = false;
        cp.error = (bm && bm.lastError) || V.L(
          `暂未拉取到 @${activeVoice} 的近期原创推文，请点重试或先切回「我的风格」`,
          `Could not load recent posts for @${activeVoice}. Retry or switch to My Voice.`
        );
        renderCopilotUi();
        return;
      }
      if (handle && acct) {
        acct = await S.update(handle, (a) => {
          B.markBenchmarkVoiceUsed(a, bm.handle, Date.now());
        });
      }
      voicePayload = Object.assign({ mode: 'benchmark' }, samplePack);
    }

    if (!ui.copilot || ui.copilot.reqId !== reqId) return;
    if (isReplyMode) {
      if (cp.contextPromise) {
        try { await cp.contextPromise; } catch (e) { /* 忽略 */ }
      } else if (cp.source && cp.source.id && !cp.contextAttempted && (!Array.isArray(cp.source.threadContext) || !cp.source.threadContext.length)) {
        cp.contextPromise = ensureReplyThreadContext(cp);
        try { await cp.contextPromise; } catch (e) { /* 忽略 */ }
      }
      if (!ui.copilot || ui.copilot.reqId !== reqId) return;
    }
    cp.generatedTemplateId = cp.templateId;
    cp.generatedVoiceHandle = activeVoice;
    cp.generatedIdea = ideaClean;
    cp.generatedTopic = topicClean;

    const prompt = C.buildDraftPrompt({
      sourceTweet: cp.source,
      dna,
      voice: voicePayload,
      freeWrite: Boolean(cp.freeWrite),
      mode: isReplyMode ? 'reply' : 'post',
      templateId: cp.templateId,
      lang,
      angleHint: !!angleHint,
      idea: ideaClean,
      topic: topicClean,
      customPrompt: (settings && settings.copilotPersona) || '',
    });

    const res = await callAiProvider(prompt, {
      timeoutMs: 45000,
      onProgress: (partialText) => {
        if (!ui.copilot || ui.copilot.reqId !== reqId || ui.copilot.userEdited || !C) return;
        const parsed = C.parseDraftResponse(partialText);
        if (parsed.reason) ui.copilot.reason = parsed.reason;
        if (parsed.drafts.length) {
          ui.copilot.drafts = parsed.drafts;
          ui.copilot.angles = parsed.angles || [];
          const keepIdx = Math.max(0, Math.min(parsed.drafts.length - 1, Number(ui.copilot.draftIdx) || 0));
          ui.copilot.draftIdx = keepIdx;
          ui.copilot.text = parsed.drafts[keepIdx] || parsed.drafts[0];
        }
      },
    });

    if (!ui.copilot || ui.copilot.reqId !== reqId || !C) return;
    ui.copilot.loading = false;
    if (!res || !res.ok) {
      if (!ui.copilot.text) {
        ui.copilot.error = (res && res.error) || V.L('生成失败，请稍后重试', 'Generation failed, please retry');
        ui.copilot.needWarmup = Boolean(res && res.needWarmup);
      }
    } else {
      const parsed = C.parseDraftResponse(res.text);
      if (!parsed.drafts.length) {
        ui.copilot.error = V.L('未能解析出可用草稿，请点「换个角度」再试一次', 'Could not parse draft, please retry');
      } else {
        if (parsed.reason) ui.copilot.reason = parsed.reason;
        ui.copilot.drafts = parsed.drafts;
        ui.copilot.angles = parsed.angles || [];
        const keepIdx = Math.max(0, Math.min(parsed.drafts.length - 1, Number(ui.copilot.draftIdx) || 0));
        ui.copilot.draftIdx = keepIdx;
        if (!ui.copilot.userEdited) ui.copilot.text = parsed.drafts[keepIdx] || parsed.drafts[0];
        cacheCurrentCopilotDraft();
      }
    }
    renderCopilotUi();
  }

  /* ---------- 采集：原创内容奖励页文字 ---------- */



  /** 检查原创内容奖励页中“订阅 X 蓝V”门槛行左侧图标（已勾选 met / 未满足打叉 unmet / 未知 unknown） */
  function detectOcrPremiumStatus(root) {
    if (!root || typeof document === 'undefined' || !document.createTreeWalker) return 'unknown';
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode())) {
      const txt = (node.nodeValue || '').trim();
      if (!txt || !P.isOcrPremiumRow(txt)) continue;
      let el = node.parentElement;
      for (let depth = 0; depth < 6 && el && el !== root.parentElement; depth++, el = el.parentElement) {
        const svgs = el.querySelectorAll('svg');
        if (svgs.length > 3) break; // 限制在单个门槛行容器内，避免跨行误读其他门槛的对勾图标
        for (const svg of svgs) {
          const paths = [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d') || '');
          const st = P.classifyOcrRequirementIcon(paths);
          if (st === 'met' || st === 'unmet') return st;
        }
      }
    }
    return 'unknown';
  }

  /* ---------- 识别：非蓝V付费墙拦截 ---------- */

  let paywallTimer = null;
  function watchAnalyticsPaywall() {
    clearInterval(paywallTimer);
    if (!PAYWALL_PATH.test(location.pathname) && !ANALYTICS_PATH.test(location.pathname)) return;
    let tries = 0;
    const check = async () => {
      tries++;
      if ((!PAYWALL_PATH.test(location.pathname) && !ANALYTICS_PATH.test(location.pathname)) || tries > 15) {
        clearInterval(paywallTimer);
        return;
      }
      if (document.hidden || !activeOwner(handle)) return;
      const hasOverview = !!(acct.daily && Object.keys(acct.daily).length > 0);
      const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
      const isEnrolled = !!(acct.ocr && acct.ocr.status === 'enrolled');
      if (hasOverview || hasContentSynced || isEnrolled) {
        clearInterval(paywallTimer);
        return;
      }
      const main = document.querySelector('main[role="main"]') || document.querySelector('main');
      const texts = [...document.querySelectorAll('[role="dialog"]')].map((d) => d.innerText || '');
      if (main) texts.push(main.innerText || '');
      if (!P.isAnalyticsPaywall(location.pathname, texts)) return;
      clearInterval(paywallTimer);
      if (!acct.analyticsLocked) {
        acct = await S.update(handle, (a) => { a.analyticsLocked = true; });
        ui.onboardModal = false;
        hideSpotlight();
        logEvent('info', 'analytics.paywall_detected', { path: location.pathname });
        renderSoon();
      }
    };
    check();
    paywallTimer = setInterval(check, 700);
  }

  /* ---------- SPA 路由 ---------- */

  let lastPath = location.pathname;
  function handleRouteChange() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    if (toolbarPanel) {
      toolbarPanel = false;
      ui.collapsed = !!settings?.collapsed;
    }
    logEvent('info', 'route.change', { path: lastPath, allowed: isPanelAllowed() });
    bootAt = Date.now();
    checkAutoSync();
    watchAnalyticsPaywall();
    if (ui.copilot && ui.copilot.open) {
      ui.copilot.open = false;
      hideCopilotPortal();
    }
    hideVelocityPopover(true);
    scheduleTimelineScan();
    if (!isPanelAllowed()) {
      hidePanelUi(true);
      return;
    }
    startMountObserver();
    if (handle && acct && settings) render();
  }

  setInterval(() => {
    if (!chrome.runtime?.id) return;
    const detected = detectHandle();
    if (document.hidden) { if (detected && !handle) setHandle(detected, false); return; }
    if (!detected) { if (host?.isConnected) hidePanelUi(false); return; }
    checkAutoSync();
    if (detected !== handle) { setHandle(detected, false); return; }
    document.getElementById('xgs-reopen')?.remove();

    handleRouteChange();
    scheduleTimelineScan();
    if (!isPanelAllowed()) {
      hidePanelUi(true);
      return;
    }
    if (handle && acct && settings) {
      if ((ui.onboardModal || ui.celebrateModal) && host && host.isConnected) return;
      const hostVisible = host && host.isConnected && host.getBoundingClientRect().width >= 200;
      if (!hostVisible || (!toolbarPanel && settings.embedSidebar !== false && !isEmbedded)) {
        render();
      } else if (isEmbedded) {
        applyEmbedMetrics();
      }
    }
  }, 800);

  /* ---------- 浮层 ---------- */

  /*
   * X 刷新时先显示启动页：<body style="background-color:#000"> + #placeholder（黑底 X 标志），
   * 应用加载完才换成真正的主题背景。启动页期间不显示面板，也不按它的黑底判断深浅色，
   * 否则面板会先黑一下再变亮。
   */
  function appReady() {
    if (document.getElementById('placeholder')) return false;
    if (document.querySelector('[data-testid="primaryColumn"], main[role="main"], main')) return true;
    return Date.now() - startedAt > 10000; // 兜底：结构变化时最多等 10 秒
  }

  let readyObserver = null;
  function waitAppReady() {
    if (readyObserver || !document.documentElement) return;
    readyObserver = new MutationObserver(() => {
      if (!appReady()) return;
      readyObserver.disconnect();
      readyObserver = null;
      if (handle && acct && settings) render();
    });
    readyObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  function isDark() {
    if (document.body && appReady()) {
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(bg || '');
      if (m && (m[4] == null || Number(m[4]) > 0)) {
        const dark = 0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3] < 128;
        if (settings && settings.lastDark !== dark) {
          settings.lastDark = dark;
          S.saveSettings({ lastDark: dark }).catch(() => {});
        }
        return dark;
      }
    }
    const cs = document.documentElement && document.documentElement.style && document.documentElement.style.colorScheme;
    if (cs === 'dark') return true;
    if (cs === 'light') return false;
    return !!(settings && settings.lastDark);
  }

  function isNoSidebarRoute() {
    return /^\/(messages|i\/account_analytics|i\/jf\/|settings\/)/.test(location.pathname);
  }

  function isPanelAllowed() {
    return toolbarPanel || P.isAllowedPanelRoute(location.pathname, handle);
  }

  function hidePanelUi(keepTimelineCopilot) {
    hideTip();
    hideSpotlight();
    const keepPortal = Boolean(
      keepTimelineCopilot &&
      ui.copilot &&
      ui.copilot.open &&
      ui.copilot.source &&
      ui.copilot.source.sourceType === 'timeline'
    );
    if (keepPortal) renderCopilotPortal();
    else hideCopilotPortal();
    closeExposureModal();
    stopMountObserver();
    setScrollLock(false);
    if (host && host.parentElement) host.remove();
    isEmbedded = false;
    isModalHost = false;
    lastHtml = '';
  }

  let obsRaf = 0;
  function startMountObserver() {
    if (toolbarPanel || mountObserver || !document.documentElement) return;
    if (!isPanelAllowed()) return;
    if (settings && settings.embedSidebar === false) return;
    mountObserver = new MutationObserver(() => {
      if (obsRaf) return;
      obsRaf = requestAnimationFrame(() => {
        obsRaf = 0;
        if (!handle || !acct || !settings) return;
        if (!isPanelAllowed()) {
          hidePanelUi();
          return;
        }
        if (ui.onboardModal || ui.celebrateModal) return;
        if (settings.embedSidebar === false) return stopMountObserver();
        const hostOk = host && host.isConnected && host.getBoundingClientRect().width >= 200;
        if (isEmbedded && hostOk) return;
        if (findSidebarSlot()) render();
      });
    });
    mountObserver.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => {
      if (handle && acct && settings && isPanelAllowed()) {
        const hostOk = host && host.isConnected && host.getBoundingClientRect().width >= 200;
        if (!hostOk) render();
      }
      stopMountObserver();
    }, 8000);
  }

  function stopMountObserver() {
    if (!mountObserver) return;
    mountObserver.disconnect();
    mountObserver = null;
  }

  /*
   * X 右侧栏结构：sidebarColumn > … > 粘性容器(position:sticky，X 用 JS 把 top 设成负值，
   * 让整列滚到底部对齐后停住) > 卡片栈。搜索框是卡片栈里 position:fixed 的第一项，后面跟一个等高占位块。
   * 面板如果夹在卡片中间，就会随整列被推出可视区、或滑到搜索框底下被盖住。
   * 所以把面板放在搜索框占位块之后（卡片栈第一张卡片位置），并用 position:sticky 吸附在搜索框下方，
   * X 原生卡片滚动时从面板下方经过，面板始终在最上层可见。
   */
  function findSearchBar(col) {
    const form = col.querySelector('form[role="search"]') || col.querySelector('[data-testid="SearchBox_Search_Input"]');
    if (!form) return null;
    let el = form;
    while (el && el !== col) {
      const pos = getComputedStyle(el).position;
      if (pos === 'fixed') return el;
      if (pos === 'sticky') {
        const r = el.getBoundingClientRect();
        if (r.height >= 24 && r.height <= 120) return el;
      }
      el = el.parentElement;
    }
    // x-web 中搜索框可能为普通流式块（不固定），沿父链找 col 内与其它卡片同级的搜索栏容器
    let candidate = null;
    el = form;
    while (el && el !== col) {
      const p = el.parentElement;
      if (p && p.children.length >= 2 && p.getBoundingClientRect().width >= 240) {
        const r = el.getBoundingClientRect();
        if (r.height >= 24 && r.height <= 120) candidate = el;
      }
      el = p;
    }
    return candidate;
  }

  function findSidebarColumn() {
    const byTestId = document.querySelector('[data-testid="sidebarColumn"]');
    if (byTestId) return byTestId;
    if (typeof window === 'undefined' || window.innerWidth < 980) return null;
    const primary = document.querySelector('[data-testid="primaryColumn"]');
    const header = document.querySelector('header');
    const seeds = [...document.querySelectorAll('aside, [role="complementary"], form[role="search"], [data-testid="SearchBox_Search_Input"]')];
    for (const seed of seeds) {
      if ((header && header.contains(seed)) || (primary && primary.contains(seed))) continue;
      if (seed.closest && seed.closest('nav')) continue;
      const seedMain = seed.closest && seed.closest('main');
      if (seedMain && seedMain.getBoundingClientRect().width <= 760) continue;
      let el = seed;
      let best = null;
      while (el && el.tagName !== 'MAIN' && el !== document.body && el !== document.documentElement) {
        const r = el.getBoundingClientRect();
        if (r.width >= 260 && r.width <= 480 && r.left >= window.innerWidth * 0.5) {
          best = el;
        }
        el = el.parentElement;
      }
      if (best) return best;
    }
    return null;
  }

  const EMBED_GAP = 12;
  function embedTop() {
    const col = findSidebarColumn();
    const bar = col && findSearchBar(col);
    const pos = bar ? getComputedStyle(bar).position : '';
    const pinned = pos === 'fixed' || pos === 'sticky';
    const rawBottom = pinned && bar ? bar.getBoundingClientRect().bottom : 0;
    const bottom = rawBottom > 0 && rawBottom <= 160 ? rawBottom : 0;
    return Math.round(bottom) + EMBED_GAP;
  }

  /* 吸附位置与最大高度：随搜索框高度、窗口高度变化 */
  function applyEmbedMetrics() {
    if (!host || !isEmbedded) return;
    const top = embedTop();
    const maxH = Math.max(240, window.innerHeight - top - 16);
    if (host.style.top !== top + 'px') host.style.top = top + 'px';
    if (host.style.getPropertyValue('--xp-max-h') !== maxH + 'px') host.style.setProperty('--xp-max-h', maxH + 'px');
  }

  function findSidebarSlot() {
    const col = findSidebarColumn();
    if (!col || !col.isConnected) return null;
    const colRect = col.getBoundingClientRect();
    if (colRect.width < 260) return null;

    // 首选：搜索框（及其占位块）正下方
    const bar = findSearchBar(col);
    if (bar && bar.parentElement && bar.parentElement.getBoundingClientRect().width >= 240) {
      let after = bar;
      const next = bar.nextElementSibling;
      if (next && next !== host && next.children.length === 0) after = next; // 搜索框的占位块
      return { container: bar.parentElement, after };
    }

    // 优先定位 sidebarColumn 内带 position:sticky 的滚动跟随容器，保证随右侧栏一起跟随滚动
    const stickyRoot = [...col.querySelectorAll('div')].find((d) => {
      const pos = getComputedStyle(d).position;
      return pos === 'sticky' && d.getBoundingClientRect().width >= 240;
    }) || col;

    // 只匹配顶层卡片（aside / section / article），避免误匹配卡片内部的 UserCell/trend
    const cards = stickyRoot.querySelectorAll('aside, section, article');
    let firstCard = null;
    for (const c of cards) {
      if (c !== col && c.getBoundingClientRect().width >= 200) {
        firstCard = c;
        break;
      }
    }
    if (firstCard) {
      // 在 stickyRoot 内部向上找到卡片所在的纵向 flex 列表，把面板插在第一张卡片正上方（搜索框下方）
      let best = null;
      let el = firstCard;
      while (el && el.parentElement && el.parentElement !== col) {
        const p = el.parentElement;
        if (stickyRoot !== col && !stickyRoot.contains(p)) break;
        if (p.children.length >= 2) {
          const cs = getComputedStyle(p);
          if (cs.display === 'flex' && cs.flexDirection === 'column' && p.getBoundingClientRect().width >= 240) {
            best = { container: p, before: el };
          }
        }
        el = p;
      }
      if (best) return best;
      if (firstCard.parentElement && firstCard.parentElement.getBoundingClientRect().width >= 240) {
        return { container: firstCard.parentElement, before: firstCard };
      }
    }

    // x-web 兜底：当 <aside> 内卡片均为纯 div 时，定位纵向容器并在搜索栏后（或首张卡片前）插入
    const stack = [stickyRoot, ...stickyRoot.querySelectorAll('div')].find((d) => {
      if (d === host) return false;
      const cs = getComputedStyle(d);
      if (cs.display !== 'flex' || cs.flexDirection !== 'column') return false;
      if (d.getBoundingClientRect().width < 240) return false;
      return [...d.children].some((ch) => ch !== host && ch.getBoundingClientRect().height >= 24);
    }) || stickyRoot;
    const firstChild = [...stack.children].find((ch) => ch !== host && ch.getBoundingClientRect().height >= 24 && ch.getBoundingClientRect().width >= 200);
    if (!firstChild) return null;
    if (firstChild.querySelector && firstChild.querySelector('form[role="search"], [data-testid="SearchBox_Search_Input"], input[type="search"]')) {
      return { container: stack, after: firstChild };
    }
    return { container: stack, before: firstChild };
  }

  function shouldShowOnboardModal() {
    if (toolbarPanel || !document.body || !acct || !settings || ui.dismissOnboard || ui.showSettings) return false;
    if (!isPanelAllowed()) return false;
    if (acct.analyticsLocked) return false;
    if (ANALYTICS_PATH.test(location.pathname) || CREATOR_PATH.test(location.pathname)) return false;
    const hasOcr = !!(acct.ocr && acct.ocr.status && acct.ocr.status !== 'unknown');
    const hasOverview = acct.daily && Object.keys(acct.daily).length > 0;
    const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
    return !hasOcr && !hasOverview && !hasContentSynced;
  }

  function setScrollLock(locked) {
    if (locked === scrollLocked) return;
    const html = document.documentElement;
    const body = document.body;
    if (locked) {
      prevOverflow = {
        html: html ? html.style.overflow : '',
        body: body ? body.style.overflow : '',
      };
      if (html) html.style.overflow = 'hidden';
      if (body) body.style.overflow = 'hidden';
      scrollLocked = true;
    } else {
      if (html) html.style.overflow = prevOverflow ? prevOverflow.html : '';
      if (body) body.style.overflow = prevOverflow ? prevOverflow.body : '';
      prevOverflow = null;
      scrollLocked = false;
    }
  }

  function syncScrollLock() {
    const locked = !!ui.onboardModal || (!!ui.celebrateModal && !ui.showSettings) || !!ui.exposureModal || !!(ui.replyGuard && (ui.replyGuard.modalOpen || ui.replyGuard.settingsModalOpen));
    setScrollLock(locked);
  }

  function syncMount() {
    if (!host) return;
    const onboard = shouldShowOnboardModal();
    ui.onboardModal = onboard;
    const modal = onboard || (!!ui.celebrateModal && !ui.showSettings);
    syncScrollLock();
    if (modal) {
      hideSpotlight();
      if (host.parentElement !== document.documentElement && document.documentElement) {
        hideTip();
        document.documentElement.appendChild(host);
      }
      isEmbedded = false;
      isModalHost = true;
      host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483000;';
      if (shadow) {
        const wrap = shadow.querySelector('.wrap');
        if (wrap) wrap.classList.remove('embedded');
      }
      return;
    }

    const wantEmbed = !toolbarPanel && settings?.embedSidebar !== false;

    // 已稳定嵌入在可见的 sidebarColumn 内时保持原位，避免滚动导致卡片虚拟化时误跳回浮层
    if (wantEmbed && isEmbedded && host.isConnected) {
      const col = findSidebarColumn();
      if (col && col.contains(host) && col.getBoundingClientRect().width >= 260) {
        // 搜索框后出现时（先挂在了备用位置），仍需挪到搜索框正下方
        const bar = findSearchBar(col);
        const prev = host.previousElementSibling;
        const atTop = !bar || prev === bar || (prev && prev.previousElementSibling === bar && prev.children.length === 0);
        if (atTop) {
          applyEmbedMetrics();
          return;
        }
      }
    }

    const slot = wantEmbed ? findSidebarSlot() : null;
    if (slot) {
      const needMove = host.parentElement !== slot.container || !host.isConnected ||
        (slot.after && host.previousElementSibling !== slot.after);
      if (needMove) {
        hideTip();
        if (slot.after && slot.after.parentElement === slot.container) {
          slot.container.insertBefore(host, slot.after.nextSibling);
        } else if (slot.before && slot.before.parentElement === slot.container) {
          slot.container.insertBefore(host, slot.before);
        } else {
          slot.container.prepend(host);
        }
      }
      if (!isEmbedded || isModalHost || needMove) {
        isEmbedded = true;
        isModalHost = false;
        // sticky + z-index:1：吸附在搜索框下方，盖在 X 原生卡片之上；搜索框(z-index:2)及其下拉仍在面板之上
        host.style.cssText = 'all:initial;display:block;position:sticky;z-index:1;width:100%;margin:0 0 16px 0;box-sizing:border-box;';
        if (shadow) {
          const wrap = shadow.querySelector('.wrap');
          if (wrap) wrap.classList.add('embedded');
        }
      }
      applyEmbedMetrics();
    } else {
      // 嵌入模式下页面刚加载前 2.5 秒等待右侧栏出现，避免先在右下角闪烁
      if (wantEmbed && !isNoSidebarRoute() && Date.now() - bootAt < 2500) {
        startMountObserver();
        return;
      }
      const needMove = host.parentElement !== document.documentElement || !host.isConnected;
      if (needMove && document.documentElement) {
        hideTip();
        document.documentElement.appendChild(host);
      }
      const wasModal = isModalHost;
      isModalHost = false;
      if (isEmbedded || wasModal || needMove) {
        isEmbedded = false;
        host.style.cssText = 'all:initial;position:fixed;z-index:2147483000;right:96px;bottom:20px;';
        applyPos();
        if (shadow) {
          const wrap = shadow.querySelector('.wrap');
          if (wrap) wrap.classList.remove('embedded');
        }
      }
    }
  }

  const AUTO_HIDE_SCROLL_SEL = [
    '.content', '.ob-modal > .ob', '.celeb-modal > .celeb-body', '.exp-list', '.rg-list', '.rg-set-body',
    '.bm-preset-grid', '.cp-voice-strip', '.cp-carousel', '.cp-text', '.cp-bd-cards',
    '.celeb-textarea', '.bm-pack-inp', '.bm-style-inp', '.cp-idea-inp', '.set-textarea', '.cp-persona-inp', '.rg-draft-inp',
  ].join(', ');
  function bindAutoHideScrollbars(root, delayMs = 1100) {
    if (!root || typeof root.addEventListener !== 'function') return;
    const timers = new WeakMap();
    const reveal = (el) => {
      if (!el || !el.classList) return;
      el.classList.add('xp-scrolling');
      const prev = timers.get(el);
      if (prev) clearTimeout(prev);
      timers.set(el, setTimeout(() => {
        timers.delete(el);
        el.classList.remove('xp-scrolling');
      }, delayMs));
    };
    root.addEventListener('scroll', (ev) => {
      const el = ev && ev.target;
      if (el && el.nodeType === 1) reveal(el);
    }, true);
    root.addEventListener('wheel', (ev) => {
      let cur = ev && ev.target;
      while (cur && cur.nodeType === 1) {
        if (cur.matches && cur.matches(AUTO_HIDE_SCROLL_SEL)) {
          const canY = cur.scrollHeight > cur.clientHeight + 1;
          const canX = cur.scrollWidth > cur.clientWidth + 1;
          if (canY || canX) {
            reveal(cur);
            return;
          }
        }
        cur = cur.parentElement;
      }
    }, { passive: true });
  }

  function onPortraitError(event) {
    const img = event.target;
    if (!img?.dataset?.ownerInitial) return;
    const fallback = document.createElement('span');
    fallback.className = img.className + ' owner-initial';
    fallback.setAttribute('aria-hidden', 'true');
    fallback.textContent = img.dataset.ownerInitial;
    img.replaceWith(fallback);
  }

  function ensureHost() {
    if (!host) {
      host = document.createElement('div');
      host.id = 'xguru-root';
      host.style.cssText = 'all:initial;position:fixed;z-index:2147483000;right:96px;bottom:20px;';
      shadow = host.attachShadow({ mode: 'closed' });
      shadow.innerHTML = `<style>${window.XP.styles}</style><div class="wrap"></div>`;
      shadow.addEventListener('click', onClick);
      shadow.addEventListener('error', onPortraitError, true);
      shadow.addEventListener('error', (ev) => {
        const el = ev && ev.target;
        if (el && el.tagName === 'IMG' && el.classList && el.classList.contains('preset-ava-img')) {
          el.remove();
        }
      }, true);
      shadow.addEventListener('mouseover', onTipOver);
      shadow.addEventListener('mouseout', onTipOut);
      shadow.addEventListener('focusin', onTipOver);
      shadow.addEventListener('focusout', onTipOut);
      shadow.addEventListener('scroll', () => {
        hideTip();
        scheduleSpotlight();
      }, true);
      bindAutoHideScrollbars(shadow);
      shadow.addEventListener('wheel', (ev) => {
        const sc = ev.target && ev.target.closest && ev.target.closest('.chart-scroll, .bm-preset-grid, .cp-voice-strip, .cp-tpl-voice-row');
        if (!sc || sc.scrollWidth <= sc.clientWidth) return;
        if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
        const prev = sc.scrollLeft;
        sc.scrollLeft += ev.deltaY;
        if (sc.scrollLeft !== prev) {
          ev.preventDefault();
          hideTip();
        }
      }, { passive: false });
      shadow.addEventListener('mousedown', onDragStart);
      shadow.addEventListener('input', (ev) => {
        if (ev.target && ev.target.dataset && ev.target.dataset.celebPersona) {
          ui.celebratePersonaDraft = ev.target.value;
          return;
        }
        if (ev.target && ev.target.dataset && ev.target.dataset.tzSearch) {
          filterTimezonePicker(shadow, ev.target.value);
          return;
        }
        handleCopilotInput(shadow, ev.target);
      });
      shadow.addEventListener('change', (ev) => {
        const cb = ev.target;
        if (!cb || !cb.dataset) return;
        const key = cb.dataset.setBool;
        if (key !== 'copilotAutoPeek' && key !== 'replyGuardAutoPeek') return;
        cb.dataset.changed = '1';
        const row = cb.closest('.set-toggle-row');
        const hint = row && row.querySelector(key === 'replyGuardAutoPeek' ? '[data-rg-hint]' : '[data-peek-hint]');
        if (hint) {
          hint.classList.remove('muted');
          hint.textContent = key === 'replyGuardAutoPeek'
            ? (cb.checked
              ? V.L('发现未回复新评论时批量起草并提醒审查', 'Scan unreplied comments & prepare batch drafts')
              : V.L('已关闭自动巡检，仍可从顶栏随时手动开启审查', 'Auto-scan off — still available from the header button'))
            : (cb.checked
              ? V.L('发现高匹配热点时主动探头递稿', 'Pop up with drafts on matching hot posts')
              : V.L('已关闭自动弹出，仍可从热点或推文旁打开', 'Auto-pop off — still available from Hot or tweets'));
        }
      });
      shadow.addEventListener('keydown', (ev) => {
        const t = ev.target;
        if (t && t.dataset && t.dataset.tzSearch) {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            closeTimezonePicker(shadow);
            return;
          }
          if (ev.key === 'Enter') {
            ev.preventDefault();
            const firstOpt = shadow.querySelector('.tz-opt:not(.hidden)');
            if (firstOpt) firstOpt.click();
            return;
          }
        }
        if (ev.key === 'Enter' && t && t.dataset && t.dataset.rgBlInp) {
          ev.preventDefault();
          const btn = shadow.querySelector('[data-act="rg-bl-add"]');
          if (btn) btn.click();
          return;
        }
        if (ev.key === 'Enter' && t && t.dataset && t.dataset.bmInput) {
          ev.preventDefault();
          const btn = shadow.querySelector('[data-act="bm-add-submit"]');
          if (btn) btn.click();
          return;
        }
        if (ev.key === 'Enter' && t && t.classList && t.classList.contains('cp-quick-voice-inp')) {
          ev.preventDefault();
          const btn = shadow.querySelector('[data-act="copilot-quick-voice-submit"]');
          if (btn) btn.click();
          return;
        }
        if ((ev.key === 'Enter' || ev.key === ' ') && t && t.getAttribute && t.getAttribute('role') === 'button' && t.dataset.act) {
          ev.preventDefault();
          t.click();
        }
      });
    }
    syncMount();
  }

  function isFloatingHost() {
    return !!(host && shadow && !isEmbedded && !isModalHost);
  }

  function measureFloatingSize() {
    const wrap = shadow && shadow.querySelector('.wrap');
    const target = (wrap && wrap.firstElementChild) || host;
    if (!target) return { width: 0, height: 0 };
    const r = target.getBoundingClientRect();
    return {
      width: r.width || target.offsetWidth || 0,
      height: r.height || target.offsetHeight || 0,
    };
  }

  function applyPos(overridePos) {
    if (!isFloatingHost()) return null;
    const desired = overridePos || (settings && settings.pos) || null;
    const clamped = V.clampFloatingPos(
      desired,
      measureFloatingSize(),
      { width: window.innerWidth, height: window.innerHeight },
      8
    );
    // 默认放在 X 右下角悬浮按钮（Grok、私信）的左侧，避免遮挡；仅修正显示坐标，不覆写用户偏好
    host.style.right = clamped.right + 'px';
    host.style.bottom = clamped.bottom + 'px';
    return clamped;
  }

  let raf = 0;
  function renderSoon() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      render();
    });
  }

  function render() {
    syncFeedWriteButtons();
    syncFeedVelocityBadges();
    if (!handle || !acct || !settings) {
      if (ui.copilot && ui.copilot.open) renderCopilotPortal();
      return;
    }
    if (!isPanelAllowed()) {
      hidePanelUi(true);
      return;
    }
    if (document.hidden || !activeOwner(handle)) return;
    if (!appReady()) return void waitAppReady();
    ui.onSetupPage = OCR_PATH.test(location.pathname) || ANALYTICS_PATH.test(location.pathname);
    ensureHost();
    if (!host) return;
    const wrap = shadow.querySelector('.wrap');
    wrap.className = 'wrap' + (isDark() ? ' dark' : '') + (isEmbedded ? ' embedded' : '');
    const model = V.buildModel(acct, settings, Date.now());
    // 输入框、文本域或下拉框聚焦时不重绘，避免打断输入
    const activeEl = shadow.activeElement;
    const activeTag = activeEl && activeEl.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
    const html = V.render(model, Object.assign({}, ui, { copilotInPortal: true }));
    if (html === lastHtml) {
      if (isFloatingHost()) applyPos();
      if (ui.exposureModal) renderExposureModal(model);
      renderCopilotPortal(model);
      scheduleSpotlight();
      return;
    }
    lastHtml = html;
    // 重绘会重建面板内部的滚动区，先记下滚动位置再还原，切换 Tab / 筛选时停在原处
    const oldContent = wrap.querySelector('.content');
    const keepTop = oldContent ? oldContent.scrollTop : 0;
    const pageY = window.scrollY;
    hideTip();
    const isModalWrapNow = Boolean(wrap.firstElementChild && wrap.firstElementChild.classList && wrap.firstElementChild.classList.contains('ob-backdrop'));
    const isModalNext = /^\s*<div[^>]*\bclass="[^"]*\bob-backdrop\b/.test(html);
    if (isModalWrapNow && isModalNext && typeof V.patchOverlayShell === 'function') {
      V.patchOverlayShell(wrap, html, {
        rootShadow: shadow,
        scrollSelectors: ['.ob', '.celeb-body'],
        preserveInputSelector: '[data-celeb-persona]',
      });
    } else {
      wrap.__xpOverlayHtml = '';
      wrap.innerHTML = html;
    }
    if (isFloatingHost()) applyPos();
    const newContent = wrap.querySelector('.content');
    if (newContent && keepTop) newContent.scrollTop = keepTop;
    if (window.scrollY !== pageY) window.scrollTo(window.scrollX, pageY);
    if (ui.exposureModal) renderExposureModal(model);
    if (ui.replyGuard && (ui.replyGuard.modalOpen || ui.replyGuard.settingsModalOpen)) renderRgModalPortal(model);
    renderCopilotPortal(model);
    scheduleSpotlight();
  }

  /* ---------- 蓝V小精灵探头递稿顶层 Portal（脱离 X 侧栏层叠上下文） ---------- */
  function selectCopilotDraft(rootShadow, idx, scrollCard) {
    if (!ui.copilot) return false;
    const n = Number(idx);
    const list = Array.isArray(ui.copilot.drafts) ? ui.copilot.drafts : [];
    const targetIdx = list.length ? Math.max(0, Math.min(list.length - 1, Number.isFinite(n) ? n : 0)) : 0;
    ui.copilot.draftIdx = targetIdx;
    if (list[targetIdx] != null) ui.copilot.text = list[targetIdx];
    const scope = rootShadow || copilotShadow || shadow;
    const bubble = scope && scope.querySelector('.cp-bubble');
    if (bubble) {
      const cards = bubble.querySelectorAll('.cp-draft-card');
      cards.forEach((c, i) => {
        const on = i === targetIdx;
        c.classList.toggle('on', on);
        const pickEl = c.querySelector('.cp-dc-pick');
        if (pickEl) pickEl.textContent = on ? V.L('✓ 已选中', '✓ Selected') : V.L('点击选中', 'Select');
      });
      bubble.querySelectorAll('.cp-dot').forEach((d, i) => {
        const on = i === targetIdx;
        d.classList.toggle('on', on);
        d.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      const fillBtn = bubble.querySelector('[data-act="copilot-fill"]');
      if (fillBtn) fillBtn.disabled = !String(ui.copilot.text || '').trim() || ui.copilot.loading;
      if (scrollCard && cards[targetIdx] && typeof cards[targetIdx].scrollIntoView === 'function') {
        const car = cards[targetIdx].parentElement;
        const isStack = Boolean(car && car.classList && car.classList.contains('stack'));
        if (!isStack) {
          cards[targetIdx].scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
        } else if (car.scrollHeight > car.clientHeight) {
          cards[targetIdx].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      if (scope === copilotShadow && V.renderCopilotParts && acct && settings) {
        const nextParts = V.renderCopilotParts(V.buildModel(acct, settings, Date.now()), ui);
        if (nextParts) copilotLastMain = nextParts.mainHtml;
      }
    }
    return true;
  }

  function handleCopilotInput(rootShadow, t) {
    if (!t || !t.classList || !ui.copilot) return;
    if (t.classList.contains('cp-text')) {
      const rawIdx = t.dataset && t.dataset.draftIdx != null ? Number(t.dataset.draftIdx) : ui.copilot.draftIdx;
      const idx = Number.isFinite(rawIdx) ? rawIdx : 0;
      if (Array.isArray(ui.copilot.drafts)) ui.copilot.drafts[idx] = t.value;
      if (ui.copilot.draftIdx !== idx) selectCopilotDraft(rootShadow, idx, false);
      ui.copilot.text = t.value;
      ui.copilot.userEdited = true;
      const fillBtn = rootShadow.querySelector('[data-act="copilot-fill"]');
      if (fillBtn) fillBtn.disabled = !t.value.trim() || ui.copilot.loading;
    } else if (t.classList.contains('cp-topic-inp')) {
      ui.copilot.topic = t.value;
      const clrBtn = rootShadow.querySelector('.cp-topic-clr');
      if (clrBtn) clrBtn.style.display = t.value.trim() ? '' : 'none';
      if (ui.copilot.fromBreakdown || ui.copilot.freeWrite) {
        const startBtn = rootShadow.querySelector('[data-act="copilot-start"]');
        if (startBtn) startBtn.disabled = !t.value.trim();
      }
      if (ui.copilot.generatedTemplateId) {
        if (isPanelAllowed() && handle && acct && settings) renderSoon();
        else renderCopilotPortal();
      }
    } else if (t.classList.contains('cp-idea-inp')) {
      ui.copilot.idea = t.value;
      const clrBtn = rootShadow.querySelector('.cp-idea-clr');
      if (clrBtn) clrBtn.style.display = t.value.trim() ? '' : 'none';
      if (ui.copilot.generatedTemplateId) {
        if (isPanelAllowed() && handle && acct && settings) renderSoon();
        else renderCopilotPortal();
      }
    } else if (t.classList.contains('cp-persona-inp')) {
      ui.copilot.personaDraft = t.value;
      const cnt = rootShadow.querySelector('.cp-p-cnt');
      const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
      if (cnt) cnt.textContent = `${t.value.length}/${maxLen}`;
    } else if (t.classList.contains('cp-quick-voice-inp')) {
      ui.copilot.quickVoiceDraft = t.value;
      ui.copilot.quickVoiceError = '';
    } else if (t.classList.contains('bm-style-inp')) {
      ui.bmStyleDraft = t.value;
      const cnt = rootShadow.querySelector('.bm-sc-cnt');
      const maxLen = B && B.MAX_STYLE_CARD_LEN ? B.MAX_STYLE_CARD_LEN : 800;
      if (cnt) cnt.textContent = `${t.value.length}/${maxLen}`;
    } else if (t.classList.contains('bm-pack-inp')) {
      ui.bmPackInput = t.value;
      ui.bmPackNotice = '';
      const prevWrap = rootShadow.querySelector('.bm-pack-prev-wrap');
      if (prevWrap && V && typeof V.renderPackImportPreview === 'function') {
        if (settings) V.setLang(V.resolveLang(settings.lang));
        const bms = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
        prevWrap.innerHTML = V.renderPackImportPreview(bms, ui);
      }
    }
  }

  let copilotPortal = null;
  let copilotShadow = null;
  let copilotWrap = null;
  let copilotLastHead = '';
  let copilotLastIdea = '';
  let copilotLastPersona = '';
  let copilotLastMain = '';
  let copilotLastCastCard = '';
  let copilotPosRaf = 0;
  let stopCopilotWaves = null;
  let copilotWavesEl = null;
  let copilotWavesDark = null;

  function stopLoadingEffect() {
    if (stopCopilotWaves) {
      stopCopilotWaves();
      stopCopilotWaves = null;
    }
    copilotWavesEl = null;
    copilotWavesDark = null;
  }

  function syncCopilotWaves() {
    const el = copilotWrap && copilotPortal && copilotPortal.style.display !== 'none'
      ? copilotWrap.querySelector('.cp-loading')
      : null;
    if (!el) {
      stopLoadingEffect();
      return;
    }
    const dark = true;
    if (el === copilotWavesEl && dark === copilotWavesDark) return;
    stopLoadingEffect();
    const fn = window.XP.share && typeof window.XP.share.startLoadingWaves === 'function'
      ? window.XP.share.startLoadingWaves
      : null;
    if (!fn) return;
    copilotWavesEl = el;
    copilotWavesDark = dark;
    stopCopilotWaves = fn(el, dark);
  }

  function syncCopilotMascot() {
    const bubble = copilotWrap && copilotPortal && copilotPortal.style.display !== 'none'
      ? copilotWrap.querySelector('.cp-bubble')
      : null;
    const mascot = bubble && bubble.querySelector('.cp-mascot');
    if (!bubble || !mascot) return;
    const card = bubble.querySelector('.cp-cast-card');
    const hasVoice = Boolean(card && card.dataset.hasVoice === '1' && card.firstElementChild);
    const bRect = bubble.getBoundingClientRect();
    const bubbleW = bubble.offsetWidth || bRect.width;
    const bubbleH = bubble.offsetHeight || bRect.height;
    const scaleX = (bubbleW > 0 && bRect.width > 0) ? (bRect.width / bubbleW) : 1;
    const scaleY = (bubbleH > 0 && bRect.height > 0) ? (bRect.height / bubbleH) : 1;
    if (card && hasVoice && bubbleW > 0) {
      const activeChip = bubble.querySelector('.cp-v-chip.on:not([data-v=""])') || bubble.querySelector('.cp-v-chip.on');
      if (activeChip) {
        const cRect = activeChip.getBoundingClientRect();
        if (cRect.width > 0) {
          const cCenterX = ((cRect.left - bRect.left) + cRect.width / 2) / scaleX;
          const cCenterY = ((cRect.top - bRect.top) + cRect.height / 2) / scaleY;
          card.style.setProperty('--cp-card-home-x', `${Math.round(cCenterX - 28)}px`);
          card.style.setProperty('--cp-card-home-y', `${Math.round(cCenterY - 35)}px`);
        }
      }
    }
    const loading = bubble.querySelector('.cp-loading');
    if (loading) {
      const lRect = loading.getBoundingClientRect();
      if (bubbleW > 0 && lRect.width > 0) {
        // MASCOT_CLOUD_SVG viewBox="0 0 88 80" (66x60) 的云朵主体中心在 x=48（66*48/88=36px），而非 33px
        const homeX = bubbleW - 40 - 66 + 36;
        const homeY = -44 + 30;
        const centerX = ((lRect.left - bRect.left) + lRect.width / 2) / scaleX;
        const loadTop = (lRect.top - bRect.top) / scaleY;
        const loadH = lRect.height / scaleY;
        const copyEl = loading.querySelector('.ld-copy');
        const copyRect = copyEl ? copyEl.getBoundingClientRect() : null;
        const copyTop = (copyRect && copyRect.height > 0) ? ((copyRect.top - bRect.top) / scaleY) : 0;
        const stageY = copyTop > 0
          ? (copyTop - (hasVoice ? 35 : 30))
          : (loadTop + Math.min(86, Math.max(66, loadH * 0.44)));
        const targetX = hasVoice ? (centerX + 26) : centerX;
        mascot.style.setProperty('--cp-cast-x', `${Math.round(targetX - homeX)}px`);
        mascot.style.setProperty('--cp-cast-y', `${Math.round(stageY - homeY)}px`);
        if (card && hasVoice) {
          card.style.setProperty('--cp-card-cast-x', `${Math.round(centerX - 38 - 28)}px`);
          card.style.setProperty('--cp-card-cast-y', `${Math.round(stageY - 37)}px`);
          if (!card.classList.contains('casting')) void card.offsetWidth;
        }
      }
      bubble.classList.add('is-casting');
      bubble.classList.toggle('has-voice-cast', hasVoice);
      mascot.classList.add('casting');
      if (card) card.classList.toggle('casting', hasVoice);
    } else {
      bubble.classList.remove('is-casting', 'has-voice-cast');
      mascot.classList.remove('casting');
      if (card) card.classList.remove('casting');
    }
  }

  function ensureCopilotPortal() {
    if (copilotWrap) {
      if (copilotPortal && copilotPortal.parentElement !== document.documentElement && document.documentElement) {
        document.documentElement.appendChild(copilotPortal);
      }
      return copilotWrap;
    }
    if (!document.documentElement) return null;
    copilotPortal = document.createElement('div');
    copilotPortal.id = 'xguru-copilot';
    copilotPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483400;pointer-events:none;display:none;';
    copilotShadow = copilotPortal.attachShadow({ mode: 'closed' });
    const styleEl = document.createElement('style');
    styleEl.textContent = (window.XP && window.XP.styles) || (shadow && shadow.querySelector('style') && shadow.querySelector('style').textContent) || '';
    copilotShadow.appendChild(styleEl);
    copilotWrap = document.createElement('div');
    copilotWrap.className = 'wrap cp-portal-wrap';
    copilotShadow.addEventListener('error', onPortraitError, true);
    copilotShadow.addEventListener('click', onClick);
    copilotShadow.addEventListener('input', (ev) => {
      handleCopilotInput(copilotShadow, ev.target);
    });
    const stopHotkeys = (ev) => {
      const t = ev.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && ev.key !== 'Escape') {
        ev.stopPropagation();
      }
    };
    copilotShadow.addEventListener('keydown', (ev) => {
      stopHotkeys(ev);
      const t = ev.target;
      if (t && t.classList && t.classList.contains('cp-topic-inp') && !ev.isComposing && ev.key === 'Enter') {
        ev.preventDefault();
        if (t.value.trim()) generateCopilotDraft(false);
      } else if (t && t.classList && t.classList.contains('cp-idea-inp') && (ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
        ev.preventDefault();
        generateCopilotDraft(false);
      } else if (t && t.classList && t.classList.contains('cp-quick-voice-inp') && ev.key === 'Enter') {
        ev.preventDefault();
        const btn = copilotShadow.querySelector('[data-act="copilot-quick-voice-submit"]');
        if (btn) btn.click();
      }
    });
    copilotShadow.addEventListener('wheel', (ev) => {
      const sc = ev.target && ev.target.closest && ev.target.closest('.cp-voice-strip, .cp-tpl-voice-row');
      if (!sc || sc.scrollWidth <= sc.clientWidth) return;
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      const prev = sc.scrollLeft;
      sc.scrollLeft += ev.deltaY;
      if (sc.scrollLeft !== prev) ev.preventDefault();
    }, { passive: false });
    bindAutoHideScrollbars(copilotShadow);
    copilotShadow.addEventListener('keypress', stopHotkeys);
    copilotShadow.addEventListener('keyup', stopHotkeys);
    copilotShadow.addEventListener('focusin', (ev) => {
      const t = ev.target;
      if (t && t.classList && t.classList.contains('cp-text') && t.dataset && t.dataset.draftIdx != null) {
        const idx = Number(t.dataset.draftIdx);
        if (Number.isFinite(idx) && ui.copilot && ui.copilot.draftIdx !== idx) {
          selectCopilotDraft(copilotShadow, idx, false);
        }
      }
    });
    copilotWrap.addEventListener('transitionend', (ev) => {
      if (ev.target && ev.target.classList && ev.target.classList.contains('cp-persona-collapse')) {
        scheduleCopilotPos();
      }
    });
    copilotShadow.appendChild(copilotWrap);
    document.documentElement.appendChild(copilotPortal);
    return copilotWrap;
  }

  function hideCopilotPortal() {
    stopLoadingEffect();
    if (copilotPortal) copilotPortal.style.display = 'none';
    if (copilotWrap) {
      if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(copilotWrap);
      else copilotWrap.innerHTML = '';
    }
    copilotLastHead = '';
    copilotLastIdea = '';
    copilotLastPersona = '';
    copilotLastMain = '';
    copilotLastCastCard = '';
  }

  function positionCopilotPortal() {
    if (!copilotWrap || !copilotPortal || copilotPortal.style.display === 'none') return;
    const bubble = copilotWrap.querySelector('.cp-bubble');
    if (!bubble) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const bubbleW = Math.min(328, Math.max(240, vw - 24));
    const bubbleH = bubble.offsetHeight || 280;
    const hostRect = host && host.isConnected ? host.getBoundingClientRect() : null;
    if (hostRect && hostRect.width > 0 && hostRect.left >= bubbleW + 20) {
      const top = Math.round(Math.max(56, Math.min(vh - bubbleH - 16, hostRect.top + 88)));
      bubble.style.left = Math.round(hostRect.left - bubbleW - 14) + 'px';
      bubble.style.right = 'auto';
      bubble.style.top = top + 'px';
      bubble.style.bottom = 'auto';
    } else if (hostRect && hostRect.width > 0 && vw - hostRect.right >= bubbleW + 20) {
      const top = Math.round(Math.max(56, Math.min(vh - bubbleH - 16, hostRect.top + 88)));
      bubble.style.left = Math.round(hostRect.right + 14) + 'px';
      bubble.style.right = 'auto';
      bubble.style.top = top + 'px';
      bubble.style.bottom = 'auto';
    } else {
      bubble.style.left = 'auto';
      bubble.style.right = '16px';
      bubble.style.top = 'auto';
      bubble.style.bottom = '16px';
    }
  }

  function scheduleCopilotPos() {
    if (copilotPosRaf || !copilotPortal || copilotPortal.style.display === 'none') return;
    copilotPosRaf = requestAnimationFrame(() => {
      copilotPosRaf = 0;
      positionCopilotPortal();
    });
  }

  function renderCopilotPortal(model) {
    const isTimeline = Boolean(ui.copilot && ui.copilot.source && ui.copilot.source.sourceType === 'timeline');
    const showCopilot = Boolean(
      ui.copilot &&
      ui.copilot.open &&
      !ui.showSettings &&
      !ui.onboardModal &&
      !ui.celebrateModal &&
      ((isPanelAllowed() && !ui.collapsed) || isTimeline)
    );
    const showRgPeek = Boolean(
      !showCopilot &&
      ui.replyGuard &&
      ui.replyGuard.peekOpen &&
      !ui.replyGuard.modalOpen &&
      !ui.showSettings &&
      !ui.onboardModal &&
      !ui.celebrateModal &&
      isPanelAllowed() &&
      !ui.collapsed
    );
    if (!showCopilot && !showRgPeek) {
      hideCopilotPortal();
      return;
    }
    const cw = ensureCopilotPortal();
    if (!cw) return;
    cw.className = 'wrap cp-portal-wrap' + (isDark() ? ' dark' : '');
    const m = model || V.buildModel(acct || S.emptyAccount(handle || 'me'), settings || S.DEFAULT_SETTINGS, Date.now());
    if (showRgPeek) {
      const html = V.renderReplyGuardPeek ? V.renderReplyGuardPeek(m, ui) : '';
      if (!html) {
        hideCopilotPortal();
        return;
      }
      copilotLastHead = '';
      copilotLastIdea = '';
      copilotLastPersona = '';
      copilotLastMain = '';
      copilotLastCastCard = '';
      const patchMode = typeof V.patchOverlayShell === 'function'
        ? V.patchOverlayShell(cw, html, { rootShadow: copilotShadow, preserveClasses: ['positioned'] })
        : ((cw.innerHTML = html), 'mounted');
      copilotPortal.style.display = '';
      const b = cw.querySelector('.cp-bubble');
      if (patchMode === 'mounted' || (b && !b.classList.contains('positioned'))) {
        positionCopilotPortal();
        requestAnimationFrame(() => {
          const cur = cw.querySelector('.cp-bubble');
          if (cur) cur.classList.add('positioned');
        });
      }
      return;
    }
    const parts = V.renderCopilotParts ? V.renderCopilotParts(m, ui) : null;
    if (!parts) {
      hideCopilotPortal();
      return;
    }
    const existingBubble = cw.querySelector('.cp-bubble:not(.rg-peek)');
    if (!existingBubble) {
      cw.__xpOverlayHtml = '';
      cw.innerHTML = V.renderCopilotBubble(m, ui);
      copilotLastHead = parts.headHtml;
      copilotLastIdea = parts.ideaHtml;
      copilotLastPersona = parts.personaHtml;
      copilotLastMain = parts.mainHtml;
      copilotLastCastCard = parts.castCardHtml || '';
      copilotPortal.style.display = '';
      positionCopilotPortal();
      syncCopilotWaves();
      syncCopilotMascot();
      requestAnimationFrame(() => {
        const b = cw.querySelector('.cp-bubble');
        if (b) b.classList.add('positioned');
      });
      return;
    }
    const activeEl = copilotShadow && copilotShadow.activeElement;
    const headSlot = existingBubble.querySelector('.cp-slot-head');
    const ideaSlot = existingBubble.querySelector('.cp-slot-idea');
    const personaSlot = existingBubble.querySelector('.cp-slot-persona');
    const mainSlot = existingBubble.querySelector('.cp-slot-main');
    if (headSlot && parts.headHtml !== copilotLastHead && !(activeEl && activeEl.classList && activeEl.classList.contains('cp-quick-voice-inp'))) {
      const prevStrip = headSlot.querySelector('.cp-voice-strip');
      const keepVoiceLeft = prevStrip ? prevStrip.scrollLeft : 0;
      const prevTplStrip = headSlot.querySelector('.cp-tpl-voice-row');
      const keepTplLeft = prevTplStrip ? prevTplStrip.scrollLeft : 0;
      copilotLastHead = parts.headHtml;
      headSlot.innerHTML = parts.headHtml;
      if (keepVoiceLeft > 0) {
        const nextStrip = headSlot.querySelector('.cp-voice-strip');
        if (nextStrip) nextStrip.scrollLeft = keepVoiceLeft;
      }
      if (keepTplLeft > 0) {
        const nextTplStrip = headSlot.querySelector('.cp-tpl-voice-row');
        if (nextTplStrip) nextTplStrip.scrollLeft = keepTplLeft;
      }
    }
    const activeIdeaInput = Boolean(
      activeEl && activeEl.classList &&
      (activeEl.classList.contains('cp-idea-inp') || activeEl.classList.contains('cp-topic-inp'))
    );
    if (ideaSlot && parts.ideaHtml !== copilotLastIdea && !activeIdeaInput) {
      copilotLastIdea = parts.ideaHtml;
      ideaSlot.innerHTML = parts.ideaHtml;
    }
    if (personaSlot && parts.personaHtml !== copilotLastPersona && !(activeEl && activeEl.classList && activeEl.classList.contains('cp-persona-inp'))) {
      copilotLastPersona = parts.personaHtml;
      personaSlot.innerHTML = parts.personaHtml;
    }
    if (mainSlot && parts.mainHtml !== copilotLastMain && !(activeEl && activeEl.classList && activeEl.classList.contains('cp-text'))) {
      const prevCar = mainSlot.querySelector('.cp-carousel');
      const keepLeft = prevCar ? prevCar.scrollLeft : 0;
      const keepTop = prevCar ? prevCar.scrollTop : 0;
      copilotLastMain = parts.mainHtml;
      mainSlot.innerHTML = parts.mainHtml;
      if (keepLeft > 0 || keepTop > 0) {
        const nextCar = mainSlot.querySelector('.cp-carousel');
        if (nextCar) {
          if (keepLeft > 0) nextCar.scrollLeft = keepLeft;
          if (keepTop > 0) nextCar.scrollTop = keepTop;
        }
      }
    }
    const cardSlot = existingBubble.querySelector('.cp-cast-card');
    if (cardSlot) {
      const nextCardHtml = parts.castCardHtml || '';
      cardSlot.dataset.hasVoice = parts.hasVoiceCard ? '1' : '';
      if (nextCardHtml !== copilotLastCastCard) {
        copilotLastCastCard = nextCardHtml;
        cardSlot.innerHTML = nextCardHtml;
      }
    }
    copilotPortal.style.display = '';
    positionCopilotPortal();
    syncCopilotWaves();
    syncCopilotMascot();
  }

  /* 曝光明细全屏遮罩弹窗（独立挂在页面根节点，避免被右侧栏容器裁切） */
  let modalPortal = null;
  let modalWrap = null;
  let lastModalViewKey = '';
  function ensureModal() {
    if (modalWrap) return modalWrap;
    modalPortal = document.createElement('div');
    modalPortal.id = 'xguru-modal';
    modalPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483300;display:none;';
    const modalShadow = modalPortal.attachShadow({ mode: 'closed' });
    modalShadow.appendChild(shadow.querySelector('style').cloneNode(true));
    modalWrap = document.createElement('div');
    modalWrap.className = 'wrap';
    modalShadow.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-act]');
      if (!b || !ui.exposureModal) return;
      const act = b.dataset.act;
      const v = b.dataset.v;
      if (act === 'close-exposure') {
        if (ev.target.closest('[data-stop]') && !b.classList.contains('exp-close')) return;
        closeExposureModal();
      } else if (act === 'exp-kind') {
        ui.exposureModal.kind = v;
        ui.exposureModal.page = 1;
        renderExposureModal();
      } else if (act === 'exp-mode') {
        ui.exposureModal.mode = v;
        ui.exposureModal.page = 1;
        renderExposureModal();
      } else if (act === 'exp-page') {
        const next = Number(v);
        if (Number.isFinite(next) && next >= 1) {
          ui.exposureModal.page = next;
          renderExposureModal();
        }
      } else if (act === 'exp-metric') {
        hideTip();
        ui.exposureModal.chartMetric = v === 'imp' ? 'imp' : 'impV';
        renderExposureModal();
      } else if (act === 'exp-share') {
        hideTip();
        if (window.XP.share) {
          window.XP.share.open(V.buildModel(acct, settings, Date.now()), {
            dark: isDark(),
            exposure: Object.assign({}, ui.exposureModal),
            onPosted: () => closeExposureModal(),
            onClose: () => syncScrollLock(),
          });
        }
      } else if (act === 'exp-sync') {
        triggerSync('manual');
        renderExposureModal();
      }
    });
    modalShadow.addEventListener('mouseover', onTipOver);
    modalShadow.addEventListener('mouseout', onTipOut);
    modalShadow.addEventListener('focusin', onTipOver);
    modalShadow.addEventListener('focusout', onTipOut);
    modalShadow.addEventListener('scroll', hideTip, true);
    bindAutoHideScrollbars(modalShadow);
    modalShadow.appendChild(modalWrap);
    document.documentElement.appendChild(modalPortal);
    return modalWrap;
  }
  function renderExposureModal(model) {
    if (!ui.exposureModal || !acct || !settings) return;
    const w = ensureModal();
    w.className = 'wrap' + (isDark() ? ' dark' : '');
    const m = model || V.buildModel(acct, settings, Date.now());
    const viewKey = `${ui.exposureModal.scope}:${ui.exposureModal.kind}:${ui.exposureModal.mode || ''}:${ui.exposureModal.page || 1}`;
    const sameView = viewKey === lastModalViewKey;
    lastModalViewKey = viewKey;
    const modalHtml = V.renderExposureModal(m, ui.exposureModal, ui);
    if (typeof V.patchOverlayShell === 'function') {
      V.patchOverlayShell(w, modalHtml, {
        rootShadow: w.getRootNode(),
        scrollSelectors: ['.exp-list'],
        preserveScroll: sameView,
      });
    } else {
      const existingModal = w.querySelector('.exp-modal');
      if (!existingModal) {
        w.innerHTML = modalHtml;
      } else {
        const oldList = existingModal.querySelector('.exp-list');
        const keepTop = sameView && oldList ? oldList.scrollTop : 0;
        existingModal.innerHTML = V.renderExposureModalInner(m, ui.exposureModal, ui);
        const newList = existingModal.querySelector('.exp-list');
        if (newList && keepTop) newList.scrollTop = keepTop;
      }
    }
    modalPortal.style.display = '';
  }
  function openExposureModal(scope) {
    if (!acct || !settings) return;
    hideTip();
    hideSpotlight();
    lastModalViewKey = '';
    const m = V.buildModel(acct, settings, Date.now());
    const defMode = m.exposure && m.exposure.range7 && m.exposure.range7.delta && m.exposure.range7.delta.coveredDays >= 7
      ? 'delta'
      : 'published';
    ui.exposureModal = { scope: scope === 'today' ? 'today' : '7d', kind: 'all', mode: defMode, page: 1, chartMetric: 'impV' };
    renderExposureModal(m);
    syncScrollLock();
    if (ui.exposureModal.scope === 'today' && !ui.syncing && ((m.exposure && m.exposure.today && !m.exposure.today.hasSnap) || !(m.todayTrace && m.todayTrace.length))) {
      triggerSync('auto');
    }
  }
  function closeExposureModal() {
    if (!ui.exposureModal) return;
    hideTip();
    ui.exposureModal = null;
    lastModalViewKey = '';
    if (modalPortal) modalPortal.style.display = 'none';
    if (modalWrap) {
      if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(modalWrap);
      else modalWrap.innerHTML = '';
    }
    syncScrollLock();
    scheduleSpotlight();
  }

  /* ---------- 评论区巡检批量审查弹窗（独立顶层 Portal） ---------- */
  let rgPortal = null;
  let rgShadow = null;
  let rgWrap = null;

  const rgWaveStops = new Map();
  function stopRgWaves() {
    for (const stop of rgWaveStops.values()) {
      try { stop(); } catch (e) { /* 忽略 */ }
    }
    rgWaveStops.clear();
  }
  function syncRgWaves() {
    if (!rgWrap || !rgPortal || rgPortal.style.display === 'none') {
      stopRgWaves();
      return;
    }
    const live = new Set(rgWrap.querySelectorAll('[data-rg-wave]'));
    for (const [el, stop] of rgWaveStops.entries()) {
      if (!live.has(el) || !el.isConnected) {
        try { stop(); } catch (e) { /* 忽略 */ }
        rgWaveStops.delete(el);
      }
    }
    const fn = window.XP.share && typeof window.XP.share.startLoadingWaves === 'function'
      ? window.XP.share.startLoadingWaves
      : null;
    if (!fn) return;
    for (const el of live) {
      if (!rgWaveStops.has(el)) rgWaveStops.set(el, fn(el, true));
    }
  }

  function ensureRgModal() {
    if (rgWrap) return rgWrap;
    rgPortal = document.createElement('div');
    rgPortal.id = 'xguru-rg-modal';
    rgPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483350;display:none;';
    rgShadow = rgPortal.attachShadow({ mode: 'closed' });
    const styleEl = document.createElement('style');
    styleEl.textContent = (window.XP && window.XP.styles) || (shadow && shadow.querySelector('style') && shadow.querySelector('style').textContent) || '';
    rgShadow.appendChild(styleEl);
    rgWrap = document.createElement('div');
    rgWrap.className = 'wrap';
    rgShadow.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-act]');
      if (!b || !ui.replyGuard || (!ui.replyGuard.modalOpen && !ui.replyGuard.settingsModalOpen)) {
        if (ui.replyGuard && ui.replyGuard.muteMenuOpen && !(ev.target && ev.target.closest && ev.target.closest('.cp-mute-wrap'))) {
          ui.replyGuard.muteMenuOpen = false;
          renderRgModalPortal();
        }
        return;
      }
      if ((b.dataset.act === 'rg-close' || b.dataset.act === 'rg-settings-close') && ev.target.closest('[data-stop]') && !b.classList.contains('exp-close') && !b.closest('.rg-foot')) {
        return;
      }
      onClick(ev);
    });
    const stopRgHotkeys = (ev) => {
      const t = ev.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && ev.key !== 'Escape') {
        ev.stopPropagation();
      }
    };
    rgShadow.addEventListener('keydown', (ev) => {
      stopRgHotkeys(ev);
      const t = ev.target;
      if (ev.key === 'Enter' && !ev.isComposing && t && t.dataset && t.dataset.rgBlInp) {
        ev.preventDefault();
        const btn = rgShadow.querySelector('[data-act="rg-bl-add"]');
        if (btn) btn.click();
      } else if (ev.key === 'Enter' && !ev.isComposing && t && t.classList && t.classList.contains('cp-quick-voice-inp')) {
        ev.preventDefault();
        const btn = rgShadow.querySelector('[data-act="rg-quick-voice-submit"]');
        if (btn) btn.click();
      }
    });
    rgShadow.addEventListener('keypress', stopRgHotkeys);
    rgShadow.addEventListener('keyup', stopRgHotkeys);
    rgShadow.addEventListener('input', (ev) => {
      const ta = ev.target;
      if (!ta || !ui.replyGuard) return;
      if (ta.classList && ta.classList.contains('cp-quick-voice-inp')) {
        ui.replyGuard.quickVoiceDraft = ta.value;
        ui.replyGuard.quickVoiceError = '';
        return;
      }
      if (!ta.dataset || !ta.dataset.rgDraft) return;
      const id = String(ta.dataset.rgDraft);
      const hit = (ui.replyGuard.items || []).find((x) => String(x.id) === id);
      if (hit) hit.replyText = ta.value;
    });
    rgShadow.addEventListener('wheel', (ev) => {
      const sc = ev.target && ev.target.closest && ev.target.closest('.cp-voice-strip');
      if (!sc || sc.scrollWidth <= sc.clientWidth) return;
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      const prev = sc.scrollLeft;
      sc.scrollLeft += ev.deltaY;
      if (sc.scrollLeft !== prev) ev.preventDefault();
    }, { passive: false });
    bindAutoHideScrollbars(rgShadow);
    rgShadow.appendChild(rgWrap);
    document.documentElement.appendChild(rgPortal);
    return rgWrap;
  }

  function renderRgModalPortal(model) {
    if (!ui.replyGuard || (!ui.replyGuard.modalOpen && !ui.replyGuard.settingsModalOpen) || !acct || !settings) return;
    const w = ensureRgModal();
    w.className = 'wrap' + (isDark() ? ' dark' : '');
    const m = model || V.buildModel(acct, settings, Date.now());
    if (ui.replyGuard.settingsModalOpen) {
      const html = V.renderReplyGuardSettingsModal ? V.renderReplyGuardSettingsModal(m, ui) : '';
      if (typeof V.patchOverlayShell === 'function') {
        V.patchOverlayShell(w, html, {
          rootShadow: rgShadow,
          scrollSelectors: ['.rg-set-body', '.cp-voice-strip'],
          preserveInputSelector: '[data-rg-bl-inp]',
        });
      } else {
        w.innerHTML = html;
      }
    } else {
      const activeEl = rgShadow && rgShadow.activeElement;
      const activeDraftId = activeEl && activeEl.dataset ? activeEl.dataset.rgDraft : '';
      if (!activeDraftId) {
        const html = V.renderReplyGuardModal ? V.renderReplyGuardModal(m, ui) : '';
        if (typeof V.patchOverlayShell === 'function') {
          V.patchOverlayShell(w, html, {
            rootShadow: rgShadow,
            scrollSelectors: ['.rg-list'],
          });
        } else {
          w.innerHTML = html;
        }
      }
    }
    rgPortal.style.display = '';
    syncRgWaves();
  }

  function openReplyGuardSettingsModal() {
    if (!acct || !settings || !ui.replyGuard) return;
    hideTip();
    hideSpotlight();
    stopRgWaves();
    ui.replyGuard.modalOpen = false;
    ui.replyGuard.settingsModalOpen = true;
    ui.replyGuard.muteMenuOpen = false;
    syncScrollLock();
    renderRgModalPortal();
  }

  function closeReplyGuardSettingsModal() {
    if (!ui.replyGuard || !ui.replyGuard.settingsModalOpen) return;
    ui.replyGuard.settingsModalOpen = false;
    if (!ui.replyGuard.modalOpen) {
      stopRgWaves();
      if (rgPortal) rgPortal.style.display = 'none';
      if (rgWrap) {
        if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(rgWrap);
        else rgWrap.innerHTML = '';
      }
    }
    syncScrollLock();
    renderSoon();
  }

  function openReplyGuardModal() {
    if (!acct || !settings) return;
    hideTip();
    hideSpotlight();
    ui.replyGuard.peekOpen = false;
    ui.replyGuard.settingsModalOpen = false;
    ui.replyGuard.modalOpen = true;
    ui.replyGuard.muteMenuOpen = false;
    syncScrollLock();
    renderRgModalPortal();
    renderCopilotPortal();
  }

  function closeReplyGuardModal() {
    if (!ui.replyGuard || !ui.replyGuard.modalOpen) return;
    ui.replyGuard.modalOpen = false;
    ui.replyGuard.muteMenuOpen = false;
    ui.replyGuard.stopRequested = true;
    stopRgWaves();
    if (rgPortal) rgPortal.style.display = 'none';
    if (rgWrap) {
      if (V && typeof V.resetOverlayShell === 'function') V.resetOverlayShell(rgWrap);
      else rgWrap.innerHTML = '';
    }
    syncScrollLock();
    renderSoon();
  }

  async function resolveVoicePayloadForHandle(voiceHandle, opts) {
    const clean = String(voiceHandle || '').replace(/^@+/, '').trim();
    if (!clean || !B || !acct) return null;
    let bm = B.findBenchmark(acct, clean);
    if (!bm) return null;
    if ((!Array.isArray(bm.posts) || !bm.posts.length || !B.isCacheFresh(bm, Date.now())) && !isRateLimited()) {
      await fetchBenchmarkOne(bm.handle);
      bm = B.findBenchmark(acct, clean);
    }
    const samplePack = bm
      ? B.extractBenchmarkVoiceSamples(bm, { now: Date.now(), excludeTweetId: opts && opts.excludeTweetId })
      : null;
    if (!samplePack || !samplePack.samples.length) return null;
    if (handle && acct) {
      acct = await S.update(handle, (a) => {
        B.markBenchmarkVoiceUsed(a, bm.handle, Date.now());
      });
    }
    return Object.assign({ mode: 'benchmark' }, samplePack);
  }

  async function runReplyGuardScan(opts) {
    if (!handle || !acct || !settings || !RG || !C) return;
    const o = opts || {};
    const trigger = o.trigger === 'auto' ? 'auto' : 'manual';
    if (ui.replyGuard.loading || ui.replyGuard.sending) return;
    const seq = ++rgScanSeq;
    const now = Date.now();
    const winHours = (settings && Number(settings.replyGuardWindowHours)) || 24;
    const maxBatch = (settings && Number(settings.replyGuardBatchLimit)) || 5;

    ui.replyGuard.hasScanned = true;
    ui.replyGuard.loading = true;
    ui.replyGuard.phase = 'scanning';
    ui.replyGuard.error = '';
    ui.replyGuard.notice = '';
    ui.replyGuard.noticeKind = '';
    ui.replyGuard.finished = false;
    ui.replyGuard.windowHours = winHours;
    if (ui.replyGuard.modalOpen) renderRgModalPortal();

    try {
      const owner = handle;
      if (trigger === 'manual') {
        const snapshot = NOTIFICATIONS_PATH.test(location.pathname)
          ? window.XP.insights.read(document) : await window.XP.bridge.read('notifications',owner);
        if (seq !== rgScanSeq) return;
        if (!activeOwner(owner)) throw Error(V.L('账号已切换','Account changed'));
        cacheSnapshot(snapshot);
      }
      const pool = [...tweetMetaCache.values()];
      const collected = RG.collectUnrepliedCandidates({
        acct,
        tweets: pool,
        myHandle: handle,
        myPosts: acct.posts,
        now,
        windowHours: winHours,
        maxBatch,
      });

      ui.replyGuard.filteredBlacklistCount = collected.filteredBlacklistCount;
      ui.replyGuard.totalUnreplied = collected.totalUnreplied;

      const verified = [];
      for (const c of collected.candidates) {
        if (seq !== rgScanSeq) return;
        let cand = Object.assign({}, c);
        if (RG.hasOwnReplyInGraph({byId:tweetMetaCache},cand.id,handle)) continue;
        const parent=tweetMetaCache.get(String(cand.parentId));
        if (parent && !cand.parentText) cand.parentText=parent.translatedText || parent.text || '';
        verified.push(cand);
      }

      if (seq !== rgScanSeq) return;
      acct = await S.update(handle, (a) => {
        RG.ensureReplyGuardState(a).lastScanAt = Date.now();
      });

      if (!verified.length) {
        ui.replyGuard.items = [];
        ui.replyGuard.pendingCount = 0;
        ui.replyGuard.loading = false;
        ui.replyGuard.phase = '';
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        renderSoon();
        return;
      }

      ui.replyGuard.phase = 'drafting';
      if (ui.replyGuard.modalOpen) renderRgModalPortal();

      const lang = V.resolveLang(settings.lang);
      let voicePayload = null;
      if (settings.replyGuardVoiceHandle) {
        ui.replyGuard.voiceSyncing = true;
        voicePayload = await resolveVoicePayloadForHandle(settings.replyGuardVoiceHandle);
        ui.replyGuard.voiceSyncing = false;
        if (seq !== rgScanSeq) return;
      }
      const prompt = RG.buildBatchReplyPrompt({
        candidates: verified,
        dna: C.extractDna(acct.posts || [], Date.now()),
        voice: voicePayload,
        persona: settings.copilotPersona || '',
        myHandle: handle,
        lang,
      });
      // 网页 Grok 在后台标签页里较慢，需要批量模式的结束判定和更长的时限。
      const aiRes = await callAiProvider(prompt, settings.aiProvider === 'grok-web' ? {
        timeoutMs: 120000, replyBatch: true,
        check: () => { if (seq !== rgScanSeq || !ui.replyGuard.modalOpen || !activeOwner(owner)) throw Error('Stopped'); },
      } : { timeoutMs: 55000 });
      if (seq !== rgScanSeq) return;

      if (!aiRes || !aiRes.ok || !aiRes.text) {
        ui.replyGuard.loading = false;
        ui.replyGuard.phase = '';
        ui.replyGuard.error = (aiRes && aiRes.error) || V.L('AI 批量起草失败，请稍后重试', 'AI batch drafting failed, please retry');
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        return;
      }

      const items = RG.parseBatchReplyResponse(aiRes.text, verified, lang);
      if (items.every((x) => x.undrafted)) throw Error(V.L('模型未返回有效的回复草稿，请重试', 'No usable reply drafts, please retry'));
      ui.replyGuard.items = items;
      ui.replyGuard.pendingCount = items.filter((x) => x.decision === 'reply').length;
      ui.replyGuard.loading = false;
      ui.replyGuard.phase = '';

      if (trigger === 'auto') {
        const busyUi = ui.copilot.open || ui.replyGuard.modalOpen || ui.showSettings || ui.onboardModal || ui.celebrateModal || ui.exposureModal;
        const tz = currentTz();
        if (!busyUi && RG.shouldAutoPeekReplies({ acct, candidates: items, settings, now: Date.now(), tz })) {
          acct = await S.update(handle, (a) => { RG.markPeekShown(a, Date.now(), tz); });
          ui.replyGuard.peekOpen = true;
        }
      }
      if (ui.replyGuard.modalOpen) renderRgModalPortal();
      renderSoon();
    } catch (e) {
      if (seq !== rgScanSeq) return;
      ui.replyGuard.loading = false;
      ui.replyGuard.phase = '';
      ui.replyGuard.error = (e && e.message) || V.L('巡检失败，请重试', 'Scan failed, please retry');
      if (ui.replyGuard.modalOpen) renderRgModalPortal();
    }
  }

  function scheduleReplyGuardAutoCheck(delayMs = 1500) {
    if (rgAutoTimer) clearTimeout(rgAutoTimer);
    rgAutoTimer = setTimeout(() => {
      rgAutoTimer = null;
      checkReplyGuardAutoScan();
    }, delayMs);
  }

  function checkReplyGuardAutoScan() {
    if (!activeOwner(handle) || !settings || !RG) return;
    if (!HOME_PATH.test(location.pathname) && !NOTIFICATIONS_PATH.test(location.pathname)) return;
    if (document.visibilityState !== 'visible' || isRateLimited()) return;
    if (settings.aiProvider === 'grok-web' || settings.replyGuardAutoPeek === false) return;
    if (ui.collapsed || ui.showSettings || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return;
    if ((ui.copilot && ui.copilot.open) || ui.replyGuard.modalOpen || ui.replyGuard.peekOpen) return;
    const now = Date.now();
    if (now - rgLastAutoCheckAt < 15 * 60000) return;
    if (!RG.shouldAutoPeekReplies({ acct, candidates: [1], settings, now, tz: currentTz() })) return;
    rgLastAutoCheckAt = now;
    runReplyGuardScan({ trigger: 'auto' });
  }

  async function regenerateOneReplyGuardCard(tweetId) {
    if (!ui.replyGuard || !C || !acct || !settings) return;
    const target = (ui.replyGuard.items || []).find((x) => String(x.id) === String(tweetId));
    if (!target || target.regenBusy || target.sendStatus === 'sent') return;
    target.regenBusy = true;
    renderRgModalPortal();
    const lang = V.resolveLang(settings.lang);
    const voicePayload = settings.replyGuardVoiceHandle
      ? (await resolveVoicePayloadForHandle(settings.replyGuardVoiceHandle, { excludeTweetId: target.id })) || { mode: 'self' }
      : { mode: 'self' };
    const prompt = C.buildDraftPrompt({
      source: Object.assign({}, target, {
        isReply: true,
        threadContext: target.parentText ? [{ authorHandle: handle, text: target.parentText }] : [],
      }),
      templateId: (settings && settings.copilotReplyTemplate) || 'witty',
      mode: 'reply',
      dna: C.extractDna(acct.posts || [], Date.now()),
      voice: voicePayload,
      persona: settings.copilotPersona || '',
      lang,
    });
    const res = await callAiProvider(prompt, { timeoutMs: 45000 });
    target.regenBusy = false;
    if (res && res.ok && res.text) {
      const parsed = C.parseDraftResponse(res.text);
      const nextText = (parsed && parsed.drafts && parsed.drafts[0]) || String(res.text).trim();
      if (nextText) {
        target.replyText = nextText;
        if (target.undrafted) Object.assign(target, { undrafted: false, risk: 'none', riskNote: '' });
      }
    } else {
      ui.replyGuard.noticeKind = 'err';
      ui.replyGuard.notice = (res && res.error) || V.L('单条重写失败，请重试', 'Rewrite failed, please retry');
    }
    renderRgModalPortal();
  }

  async function executeBatchReplySend() {
    if (!handle || !acct || !RG || !ui.replyGuard || ui.replyGuard.sending) return;
    const items = Array.isArray(ui.replyGuard.items) ? ui.replyGuard.items : [];
    if (!items.length) return;

    const now = Date.now();
    const toBlock = items.filter((it) => it.decision === 'blacklist' && it.authorHandle);
    // 未生成草稿或结果待核对的评论不是用户主动跳过，不写入永久跳过记录。
    const toSkip = items.filter((it) => it.decision === 'skip' && it.id && !it.undrafted && !it.needsCheck);
    if (toBlock.length || toSkip.length) {
      acct = await S.update(handle, (a) => {
        for (const it of toBlock) RG.addToBlacklist(a, { handle: it.authorHandle, name: it.authorName, reason: it.blacklistReason || 'skip' }, now);
        for (const it of toSkip) RG.markSkipped(a, it.id);
      });
    }

    const queue = items.filter((it) => it.decision === 'reply' && it.sendStatus !== 'sent' && String(it.replyText || '').trim());
    if (!queue.length) {
      ui.replyGuard.finished = true;
      ui.replyGuard.pendingCount = 0;
      ui.replyGuard.noticeKind = '';
      ui.replyGuard.notice = V.L(
        `已保存筛选（跳过 ${toSkip.length} · 拉黑 ${toBlock.length}）`,
        `Saved decisions (${toSkip.length} skipped · ${toBlock.length} blocked)`
      );
      renderRgModalPortal();
      renderSoon();
      return;
    }

    ui.replyGuard.sending = true;
    ui.replyGuard.stopRequested = false;
    ui.replyGuard.notice = '';
    ui.replyGuard.noticeKind = '';
    renderRgModalPortal();

    let sentOk = 0;
    let failedCnt = 0;
    for (let i = 0; i < queue.length; i++) {
      if (ui.replyGuard.stopRequested || !ui.replyGuard.modalOpen) break;
      const item = queue[i];
      item.sendStatus = 'sending';
      item.sendError = '';
      renderRgModalPortal();

      const res = RG.isBlue(item)
        ? await requestReplyGuardSend(item.id, String(item.replyText || '').trim(), false, item.authorHandle, () => ui.replyGuard.modalOpen && !ui.replyGuard.stopRequested && item.selected !== false)
        : { ok: false, error: V.L('仅回复蓝 V 账号', 'Blue verified accounts only') };
      if (res && res.ok) {
        item.sendStatus = 'sent';
        sentOk++;
        acct = await S.update(handle, (a) => { RG.markReplied(a, item.id); });
      } else {
        item.sendStatus = 'error';
        item.sendError = (res && res.error) || V.L('发送失败', 'Failed');
        failedCnt++;
        if (res?.needsCheck) {
          // 可能已经发出。移出待发队列，避免再次点击时重复回复。
          Object.assign(item, { decision: 'skip', needsCheck: true });
          ui.replyGuard.stopRequested = true;
          break;
        }
        if (res && res.rateLimited) {
          acct = await S.update(handle, (a) => S.updateRateLimit(a, '0', null, 429, Date.now()));
          ui.replyGuard.noticeKind = 'err';
          ui.replyGuard.notice = V.L('触发 X 发帖限流，已安全暂停后续发送', 'Rate limited by X — batch send paused safely');
          break;
        }
      }
      renderRgModalPortal();

      if (i < queue.length - 1 && !ui.replyGuard.stopRequested && ui.replyGuard.modalOpen) {
        const waitMs = 2500 + Math.floor(Math.random() * 2000);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }

    ui.replyGuard.sending = false;
    const stopped = ui.replyGuard.stopRequested;
    ui.replyGuard.stopRequested = false;
    ui.replyGuard.pendingCount = items.filter((it) => it.decision === 'reply' && it.sendStatus !== 'sent').length;
    if (!ui.replyGuard.notice) {
      ui.replyGuard.finished = failedCnt === 0 && !stopped;
      ui.replyGuard.noticeKind = failedCnt > 0 ? 'err' : '';
      ui.replyGuard.notice = V.L(
        `本轮完成：成功回复 ${sentOk} 条${failedCnt ? `，失败 ${failedCnt} 条` : ''}${toBlock.length ? `，拉黑 ${toBlock.length} 人` : ''}`,
        `Done: ${sentOk} sent${failedCnt ? `, ${failedCnt} failed` : ''}${toBlock.length ? `, ${toBlock.length} blocked` : ''}`
      );
    }
    renderRgModalPortal();
    renderSoon();
  }

  /* 悬停卡片独立挂在页面根节点，避开 X 侧栏的裁切和层叠上下文。 */
  let tipFor = null;
  let tip = null;
  function ensureTip() {
    if (tip) return tip;
    const portal = document.createElement('div');
    portal.id = 'xguru-tooltip';
    portal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483500;pointer-events:none;';
    const tipShadow = portal.attachShadow({ mode: 'closed' });
    tipShadow.appendChild(shadow.querySelector('style').cloneNode(true));
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    tip = document.createElement('div');
    tip.className = 'tip-layer';
    wrap.appendChild(tip);
    tipShadow.appendChild(wrap);
    document.documentElement.appendChild(portal);
    return tip;
  }
  function hideTip() {
    if (!tipFor) return;
    tipFor = null;
    tip.classList.remove('show');
  }
  function onTipOver(ev) {
    const t = ev.target.closest && ev.target.closest('[data-tip]');
    if (!t || t === tipFor) return;
    const src = t.querySelector(':scope > .tip-src');
    if (!src) return;
    tipFor = t;
    const layer = ensureTip();
    layer.parentElement.classList.toggle('dark', shadow.querySelector('.wrap').classList.contains('dark'));
    layer.innerHTML = src.innerHTML;
    layer.classList.toggle('wide', t.dataset.tip === 'wide');
    layer.classList.remove('show');
    const r = t.getBoundingClientRect();
    const w = layer.offsetWidth;
    const h = layer.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const topRoom = r.top - 18;
    const bottomRoom = window.innerHeight - r.bottom - 18;
    const above = topRoom >= h || topRoom > bottomRoom;
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, above ? r.top - h - 10 : r.bottom + 10));
    layer.style.left = left + 'px';
    layer.style.top = top + 'px';
    layer.dataset.side = above ? 'top' : 'bottom';
    layer.style.setProperty('--ax', Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left)) + 'px');
    layer.classList.add('show');
  }
  function onTipOut(ev) {
    if (!tipFor) return;
    const to = ev.relatedTarget;
    if (to && tipFor.contains(to)) return;
    hideTip();
  }

  /* ---------- 遮罩聚焦引导（Spotlight Portal） ---------- */
  let spotPortal = null;
  let spotWrap = null;
  let spotRaf = 0;
  let activeSpotlightStep = null;

  function ensureSpotlight() {
    if (spotWrap) return spotWrap;
    spotPortal = document.createElement('div');
    spotPortal.id = 'xguru-spotlight';
    spotPortal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483200;pointer-events:none;';
    const spotShadow = spotPortal.attachShadow({ mode: 'closed' });
    spotShadow.appendChild(shadow.querySelector('style').cloneNode(true));
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = `<div class="spot-wrap">
      <div class="spot-dim"></div>
      <div class="spot-ring"></div>
      <div class="spot-tip" role="dialog" aria-live="polite">
        <div class="spot-badge"></div>
        <div class="spot-title"></div>
        <div class="spot-desc"></div>
        <div class="spot-foot">
          <a class="spot-hint" href="#"></a>
          <button type="button" class="spot-skip" data-act="dismiss-spotlight"></button>
        </div>
      </div>
    </div>`;
    spotShadow.addEventListener('click', (ev) => {
      if (ev.target.closest('.spot-dim') || ev.target.closest('[data-act="dismiss-spotlight"]')) {
        dismissSpotlight();
      }
    });
    spotShadow.appendChild(wrap);
    document.documentElement.appendChild(spotPortal);
    spotWrap = wrap.querySelector('.spot-wrap');
    return spotWrap;
  }

  function hideSpotlight() {
    activeSpotlightStep = null;
    if (spotWrap) spotWrap.classList.remove('show');
    if (spotPortal) spotPortal.style.display = 'none';
  }

  async function dismissSpotlight() {
    const step = activeSpotlightStep || getSpotlightStep();
    if (step === 'homeCard') {
      hideSpotlight();
      logEvent('info', 'onboard.home_hint_dismissed', {});
      if (handle && acct && acct.onboardHomeHintPending) {
        acct.onboardHomeHintPending = false;
        acct = await S.update(handle, (a) => { a.onboardHomeHintPending = false; });
      }
      return;
    }
    ui.dismissSpotlight = true;
    hideSpotlight();
    logEvent('info', 'onboard.spotlight_dismissed', { step });
    if (handle && acct && !acct.onboardSpotlightDismissed) {
      acct.onboardSpotlightDismissed = true;
      acct = await S.update(handle, (a) => { a.onboardSpotlightDismissed = true; });
    }
  }

  function getSpotlightStep() {
    if (!handle || !acct || !settings || !shadow) return null;
    if (toolbarPanel || !isPanelAllowed()) return null;
    if (ui.collapsed || ui.showSettings || ui.onboardModal || ui.celebrateModal || ui.exposureModal) return null;
    if (acct.onboardHomeHintPending && HOME_PATH.test(location.pathname)) {
      const wantEmbed = settings ? settings.embedSidebar !== false : true;
      if (host && host.isConnected && (!wantEmbed || isEmbedded || Date.now() - bootAt >= 2500)) {
        return 'homeCard';
      }
      return null;
    }
    if (ui.dismissSpotlight || acct.onboardSpotlightDismissed || acct.analyticsLocked) return null;

    const hasOverview = !!(acct.daily && Object.keys(acct.daily).length > 0);
    const hasContentSynced = !!(acct.posts && acct.posts.length > 0) || !!(acct.updated && acct.updated.content > 0);
    const hasOcr = !!(acct.ocr && acct.ocr.status && acct.ocr.status !== 'unknown');
    if (!hasOcr && !OCR_PATH.test(location.pathname)) return 'step1';
    if (hasOcr && !hasOverview && !ANALYTICS_PATH.test(location.pathname)) return 'step2';
    if (hasOcr && hasOverview && !hasContentSynced && !CONTENT_PATH.test(location.pathname)) return 'stepContent';
    return null;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function syncSpotlight() {
    const step = getSpotlightStep();
    if (!step) return hideSpotlight();
    const target = step === 'homeCard'
      ? shadow.querySelector('.card')
      : shadow.querySelector(`[data-onboard-target="${step}"]`);
    if (!target) return hideSpotlight();
    const firstShow = activeSpotlightStep !== step;
    if (firstShow && step !== 'homeCard') {
      const contentEl = shadow.querySelector('.content');
      if (contentEl) {
        const cr = contentEl.getBoundingClientRect();
        const tr = target.getBoundingClientRect();
        if (tr.top < cr.top || tr.bottom > cr.bottom) {
          target.scrollIntoView({ block: 'nearest' });
        }
      }
    }
    const r = target.getBoundingClientRect();
    if (r.width < 10 || r.height < 10 || r.bottom <= 0 || r.top >= window.innerHeight) {
      return hideSpotlight();
    }
    const sw = ensureSpotlight();
    spotPortal.style.display = '';
    sw.parentElement.classList.toggle('dark', shadow.querySelector('.wrap').classList.contains('dark'));

    const pad = 4;
    const left = Math.max(0, Math.round(r.left - pad));
    const top = Math.max(0, Math.round(r.top - pad));
    const right = Math.min(window.innerWidth, Math.round(r.right + pad));
    const bottom = Math.min(window.innerHeight, Math.round(r.bottom + pad));
    const w = Math.max(0, right - left);
    const h = Math.max(0, bottom - top);
    if (!w || !h) return hideSpotlight();

    const dimEl = sw.querySelector('.spot-dim');
    dimEl.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px)`;
    const ringEl = sw.querySelector('.spot-ring');
    ringEl.style.left = left + 'px';
    ringEl.style.top = top + 'px';
    ringEl.style.width = w + 'px';
    ringEl.style.height = h + 'px';

    V.setLang(V.resolveLang(settings && settings.lang));
    const hintEl = sw.querySelector('.spot-hint');
    const skipBtn = sw.querySelector('.spot-skip');
    if (step === 'homeCard') {
      sw.querySelector('.spot-badge').textContent = V.L('引导完成', 'All set');
      sw.querySelector('.spot-title').textContent = V.L('以后就在这里看数据', 'Your dashboard lives right here');
      sw.querySelector('.spot-desc').textContent = isEmbedded
        ? V.L('X Growth Studio 已嵌入主页右侧栏，以后打开 X 就能直接在这里看收益和爆款。', 'X Growth Studio is pinned in your right sidebar—just check right here whenever you open X.')
        : V.L('X Growth Studio 已常驻在页面右下角，以后打开 X 就能直接在这里看收益和爆款。', 'X Growth Studio stays right here at the bottom-right—check earnings and top posts anytime you open X.');
      hintEl.style.display = 'none';
      hintEl.removeAttribute('href');
      skipBtn.textContent = V.L('知道了', 'Got it');
      skipBtn.classList.add('primary');
    } else {
      const cfg = step === 'step2'
        ? {
            badge: V.L('第 2/3 步', 'Step 2 of 3'),
            title: V.L('点这里同步曝光趋势', 'Click to sync Analytics'),
            desc: V.L('打开一次数据分析页，即可读取每日曝光与蓝V占比趋势', 'Open X Analytics once to load daily views and verified share'),
            hint: V.L('直接点击高亮卡片 →', 'Click highlighted card →'),
            href: V.LINKS.analytics,
          }
        : step === 'stepContent'
          ? {
              badge: V.L('第 3/3 步', 'Step 3 of 3'),
              title: V.L('点这里同步近期爆款', 'Click to sync top posts'),
              desc: V.L('打开一次「数据分析 › 内容」页，即可抓取近期爆款榜', 'Open Analytics › Content once to load your top posts'),
              hint: V.L('去内容页同步 →', 'Open Content page →'),
              href: V.LINKS.content,
            }
          : {
              badge: V.L('第 1/3 步', 'Step 1 of 3'),
              title: V.L('点这里同步收益页', 'Click to sync Rewards'),
              desc: V.L('打开一次原创内容奖励页，即可确认开通状态与收益/进度', 'Open Creator Rewards once to check enrollment and rewards or progress'),
              hint: V.L('直接点击高亮卡片 →', 'Click highlighted card →'),
              href: V.LINKS.rewards,
            };
      sw.querySelector('.spot-badge').textContent = cfg.badge;
      sw.querySelector('.spot-title').textContent = cfg.title;
      sw.querySelector('.spot-desc').textContent = cfg.desc;
      hintEl.style.display = '';
      hintEl.textContent = cfg.hint;
      hintEl.href = target.getAttribute('href') || cfg.href;
      skipBtn.textContent = V.L('稍后再说', 'Later');
      skipBtn.classList.remove('primary');
    }

    const tipEl = sw.querySelector('.spot-tip');
    const tipW = tipEl.offsetWidth || 268;
    const tipH = tipEl.offsetHeight || 126;
    let side = 'left';
    let tipLeft = 12;
    let tipTop = 12;
    if (left >= tipW + 20) {
      side = 'left';
      tipLeft = left - tipW - 14;
      tipTop = clamp(Math.round(top + h / 2 - tipH / 2), 12, Math.max(12, window.innerHeight - tipH - 12));
      tipEl.style.setProperty('--ay', clamp(Math.round(top + h / 2 - tipTop), 18, tipH - 18) + 'px');
    } else if (window.innerWidth - right >= tipW + 20) {
      side = 'right';
      tipLeft = right + 14;
      tipTop = clamp(Math.round(top + h / 2 - tipH / 2), 12, Math.max(12, window.innerHeight - tipH - 12));
      tipEl.style.setProperty('--ay', clamp(Math.round(top + h / 2 - tipTop), 18, tipH - 18) + 'px');
    } else if (top >= tipH + 20) {
      side = 'top';
      tipTop = top - tipH - 14;
      tipLeft = clamp(Math.round(left + w / 2 - tipW / 2), 12, Math.max(12, window.innerWidth - tipW - 12));
      tipEl.style.setProperty('--ax', clamp(Math.round(left + w / 2 - tipLeft), 18, tipW - 18) + 'px');
    } else {
      side = 'bottom';
      tipTop = Math.min(window.innerHeight - tipH - 12, bottom + 14);
      tipLeft = clamp(Math.round(left + w / 2 - tipW / 2), 12, Math.max(12, window.innerWidth - tipW - 12));
      tipEl.style.setProperty('--ax', clamp(Math.round(left + w / 2 - tipLeft), 18, tipW - 18) + 'px');
    }
    tipEl.dataset.side = side;
    tipEl.style.left = tipLeft + 'px';
    tipEl.style.top = tipTop + 'px';

    if (firstShow) {
      activeSpotlightStep = step;
      logEvent('info', 'onboard.spotlight_show', { step, path: location.pathname });
    }
    sw.classList.add('show');
  }

  function scheduleSpotlight() {
    if (spotRaf) return;
    spotRaf = requestAnimationFrame(() => {
      spotRaf = 0;
      syncSpotlight();
    });
  }

  async function exportDiagnosticLog() {
    if (!Log) return;
    const logs = await Log.loadLogs();
    let version = '';
    try {
      version = (chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '';
    } catch (e) { /* 忽略 */ }
    const model = acct && settings ? V.buildModel(acct, settings, Date.now()) : null;
    const report = Log.buildDiagnosticReport({
      version,
      lang: settings ? settings.lang : 'auto',
      ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      path: location.pathname,
      settings,
      acct,
      model,
      logs,
      now: Date.now(),
    });
    const d = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xguru-diagnostic-${stamp}.json`;
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    logEvent('info', 'log.exported', { count: logs.length });
    clearTimeout(exportNoteTimer);
    ui.exportNote = V.L('诊断日志已导出', 'Diagnostic log exported');
    render();
    exportNoteTimer = setTimeout(() => {
      ui.exportNote = '';
      if (ui.showSettings) render();
    }, 4000);
  }

  async function copyTextToClipboard(text) {
    const str = String(text || '');
    if (!str) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch (e) { /* 回退 execCommand */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      (document.body || document.documentElement).appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function closeTimezonePicker(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('.tz-picker.open').forEach((pk) => {
      pk.classList.remove('open');
      const pop = pk.querySelector('[data-tz-pop]');
      if (pop) pop.classList.add('hidden');
      const trig = pk.querySelector('[data-act="tz-toggle"]');
      if (trig) trig.setAttribute('aria-expanded', 'false');
    });
  }

  function filterTimezonePicker(rootEl, rawQuery) {
    if (!rootEl) return;
    const list = rootEl.querySelector('[data-tz-list]');
    if (!list) return;
    const matchFn = TZ && typeof TZ.fuzzyMatchTimezone === 'function'
      ? TZ.fuzzyMatchTimezone
      : (hay, q) => !q || String(hay || '').toLowerCase().includes(String(q || '').trim().toLowerCase());
    const now = Date.now();
    let shown = 0;
    list.querySelectorAll('.tz-opt').forEach((opt) => {
      const tzId = opt.dataset.tzId || opt.dataset.v || '';
      const meta = TZ && typeof TZ.getOptionMeta === 'function' && tzId
        ? TZ.getOptionMeta(tzId, 'zh', now)
        : null;
      const baseText = meta ? meta.searchText : (opt.textContent || '');
      const hay = opt.dataset.tzIsAuto === '1' ? `${baseText} default auto 默认 跟随浏览器` : baseText;
      const ok = matchFn(hay, rawQuery);
      opt.classList.toggle('hidden', !ok);
      if (ok) shown++;
    });
    const emptyEl = list.querySelector('[data-tz-empty]');
    if (emptyEl) emptyEl.classList.toggle('hidden', shown > 0);
  }

  async function onClick(ev) {
    // 同一次按压越过拖动阈值后，松手产生的点击不再执行面板操作。
    if (draggedSincePress && ev.detail > 0) {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    if (shadow && !ev.target.closest('.tz-picker')) {
      closeTimezonePicker(shadow);
    }
    const b = ev.target.closest('[data-act]');
    if (!b) {
      if (ui.copilot && ui.copilot.muteMenuOpen && !ev.target.closest('.cp-mute-wrap')) {
        ui.copilot.muteMenuOpen = false;
        if (isPanelAllowed() && handle && acct && settings) render();
        else renderCopilotPortal();
      }
      if (ui.replyGuard && ui.replyGuard.muteMenuOpen && !ev.target.closest('.cp-mute-wrap')) {
        ui.replyGuard.muteMenuOpen = false;
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        else renderCopilotPortal();
      }
      return;
    }
    const act = b.dataset.act;
    const v = b.dataset.v;
    if (ui.copilot && ui.copilot.muteMenuOpen && act !== 'copilot-mute-toggle' && !b.closest('.cp-mute-wrap')) {
      ui.copilot.muteMenuOpen = false;
    }
    if (ui.replyGuard && ui.replyGuard.muteMenuOpen && act !== 'rg-mute-toggle' && !b.closest('.cp-mute-wrap')) {
      ui.replyGuard.muteMenuOpen = false;
    }
    if (act === 'collapse' || act === 'expand') {
      ui.collapsed = act === 'collapse';
      await positionSave;
      settings = await S.saveSettings({ collapsed: ui.collapsed });
      if (!ui.collapsed) scheduleTopFormulaCheck(600);
    } else if (act === 'refresh-formula') {
      formulaFailUntil.clear();
      maybeRefreshTopFormula({ force: true });
      return;
    } else if (act === 'formula-topic-draft') {
      if (!handle || !acct || !settings || !C) return;
      const m = V.buildModel(acct, settings, Date.now());
      const idx = Number(b.dataset.idx);
      const ai = m.aiFormula;
      const fromModel = ai && Array.isArray(ai.topics) && Number.isInteger(idx) ? ai.topics[idx] : '';
      const txtEl = b.querySelector('.ins-topic-txt');
      const topicText = String(fromModel || (txtEl && txtEl.textContent) || '').trim();
      if (!topicText) return;
      const bullets = ai && Array.isArray(ai.bullets) ? ai.bullets : [];
      const ideaHeader = V.L('按近期爆款公式来写：', 'Follow my recent viral formula:');
      const ideaSeed = bullets.length ? `${ideaHeader}\n${bullets.map((x) => `- ${x}`).join('\n')}` : '';
      openCopilotForSource(
        { sourceType: 'formula-topic', authorHandle: '', text: '' },
        settings && settings.copilotTemplate,
        { freeWrite: true, voiceHandle: '', topic: topicText, idea: ideaSeed }
      );
      return;
    } else if (act === 'sync-now') {
      if (ui.showSettings) ui.showSettings = false;
      triggerSync('manual');
      return;
    } else if (act === 'settings') {
      ui.showSettings = !ui.showSettings;
      ui.settingsTab = 'general';
      if (!ui.showSettings) ui.exportNote = '';
      else if (S.loadAiKey) {
        S.loadAiKey().then((k) => {
          ui.aiKeyMasked = k ? '••••••••' : '';
          renderSoon();
        }).catch(() => {});
      }
    } else if (act === 'settings-tab') {
      ui.settingsTab = v === 'spirit' ? 'spirit' : 'general';
      if (shadow) {
        shadow.querySelectorAll('[data-act="settings-tab"]').forEach((el) => {
          const on = el.dataset.v === ui.settingsTab;
          el.classList.toggle('on', on);
          el.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        shadow.querySelectorAll('[data-set-pane]').forEach((pane) => {
          pane.classList.toggle('hidden', pane.dataset.setPane !== ui.settingsTab);
        });
        closeTimezonePicker(shadow);
      }
      if (ui.settingsTab === 'spirit' && settings && !['glm', 'openai-compatible'].includes(settings.aiProvider)) {
        ui.grokQuotaBusy = false;
      }
      return;
    } else if (act === 'tz-toggle') {
      const pk = b.closest('.tz-picker');
      if (!pk) return;
      const pop = pk.querySelector('[data-tz-pop]');
      const willOpen = !pk.classList.contains('open');
      closeTimezonePicker(shadow);
      if (willOpen && pop) {
        pk.classList.add('open');
        pop.classList.remove('hidden');
        b.setAttribute('aria-expanded', 'true');
        const inp = pk.querySelector('[data-tz-search]');
        if (inp) {
          inp.value = '';
          filterTimezonePicker(shadow, '');
          setTimeout(() => { try { inp.focus(); } catch (e) {} }, 0);
        }
        const activeOpt = pk.querySelector('.tz-opt.on');
        if (activeOpt && typeof activeOpt.scrollIntoView === 'function') {
          activeOpt.scrollIntoView({ block: 'nearest' });
        }
      }
      return;
    } else if (act === 'tz-pick') {
      const pk = b.closest('.tz-picker');
      if (!pk) return;
      pk.dataset.val = v || 'auto';
      pk.querySelectorAll('.tz-opt').forEach((el) => {
        const on = el === b;
        el.classList.toggle('on', on);
        el.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      const flagWrap = pk.querySelector('[data-tz-trig-flag]');
      const cityEl = pk.querySelector('[data-tz-trig-city]');
      const subEl = pk.querySelector('[data-tz-trig-sub]');
      const offEl = pk.querySelector('[data-tz-trig-off]');
      const flagCode = b.dataset.tzFlag || 'UTC';
      if (flagWrap && V && V.FLAG_SVGS) {
        flagWrap.innerHTML = `<span class="tz-flag-wrap" aria-hidden="true">${V.FLAG_SVGS[flagCode] || V.FLAG_SVGS.UTC}</span>`;
      }
      if (cityEl) cityEl.textContent = b.dataset.tzCity || '';
      if (subEl) {
        if (b.dataset.tzIsAuto === '1') {
          subEl.innerHTML = `<span class="tz-tag">${V.esc(V.L('默认', 'Auto'))}</span>`;
        } else if (b.dataset.tzReg) {
          subEl.innerHTML = `<span class="tz-reg">${V.esc(b.dataset.tzReg)}</span>`;
        } else {
          subEl.innerHTML = '';
        }
      }
      if (offEl) offEl.textContent = b.dataset.tzOff || '';
      closeTimezonePicker(shadow);
      return;
    } else if (act === 'open-exposure') {
      openExposureModal(v);
      return;
    } else if (act === 'share') {
      if (!acct.ocr && !acct.posts?.length && !Object.keys(acct.daily || {}).length) {
        showSyncNote(V.L('请先同步曝光、内容或收益，再分享卡片','Sync views, content or rewards before sharing.'));
        return;
      }
      if (window.XP.share) window.XP.share.open(V.buildModel(acct, settings, Date.now()), { dark: isDark() });
      return;
    } else if (act === 'settings-back') {
      ui.showSettings = false;
      ui.settingsTab = 'general';
      ui.exportNote = '';
    } else if (act === 'open-api-options') {
      const res = await chrome.runtime.sendMessage({type: 'harvey:options'}).catch(() => null);
      if (!res?.ok) alert(V.L('请打开 Chrome 扩展详情中的「扩展程序选项」', 'Open Extension options in Chrome.'));
      return;
    } else if (act === 'export-log') {
      await exportDiagnosticLog();
      return;
    } else if (act === 'dismiss-onboard') {
      if (ev.target.closest('[data-stop]') && !b.classList.contains('ob-close') && !b.classList.contains('ob-skip')) return;
      ui.dismissOnboard = true;
      ui.onboardModal = false;
      logEvent('info', 'onboard.modal_dismissed', {});
      syncMount();
    } else if (act === 'celebrate-next-spirit') {
      ui.celebrateStep = 'spirit';
      if (ui.celebratePersonaDraft === undefined) {
        ui.celebratePersonaDraft = (settings && settings.copilotPersona) || '';
      }
      render();
      return;
    } else if (act === 'celebrate-back') {
      ui.celebrateStep = 'welcome';
      render();
      return;
    } else if (act === 'celebrate-persona-chip') {
      const chip = String(v || '').trim();
      if (!chip) return;
      const ta = shadow.querySelector('[data-celeb-persona]');
      const cur = String(ta ? ta.value : (ui.celebratePersonaDraft !== undefined ? ui.celebratePersonaDraft : (settings && settings.copilotPersona) || '')).trim();
      const parts = cur ? cur.split(/[；;]+/).map((s) => s.trim()).filter(Boolean) : [];
      const idx = parts.indexOf(chip);
      if (idx < 0) parts.push(chip);
      else parts.splice(idx, 1);
      ui.celebratePersonaDraft = parts.join(V.L('；', '; ')).slice(0, 2000);
      if (ta) {
        ta.value = ui.celebratePersonaDraft;
        ta.focus();
      }
      if (shadow) {
        shadow.querySelectorAll('.celeb-spirit-card').forEach((card) => {
          const on = parts.includes(String(card.dataset.v || '').trim());
          card.classList.toggle('on', on);
          card.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
      return;
    } else if (act === 'celebrate-save-spirit' || act === 'celebrate-open-api') {
      const ta = shadow.querySelector('[data-celeb-persona]');
      const raw = ta ? ta.value : (ui.celebratePersonaDraft !== undefined ? ui.celebratePersonaDraft : (settings && settings.copilotPersona) || '');
      const cleaned = C ? C.normalizePersona(raw) : String(raw || '').trim().slice(0, 2000);
      settings = await S.saveSettings({ copilotPersona: cleaned });
      ui.celebrateModal = false;
      ui.celebrateStep = 'welcome';
      ui.celebratePersonaDraft = undefined;
      if (handle && acct && (!acct.onboardCelebrated || !acct.onboardHomeHintPending)) {
        acct = await S.update(handle, (a) => {
          a.onboardCelebrated = true;
          a.onboardHomeHintPending = true;
        });
      }
      logEvent('info', 'onboard.spirit_saved', { hasPersona: !!cleaned, openApi: act === 'celebrate-open-api' });
      if (act === 'celebrate-open-api') {
        ui.showSettings = true;
        ui.settingsTab = 'spirit';
        ui.collapsed = false;
        syncMount();
        setTimeout(() => {
          const el = shadow && shadow.querySelector('[data-set-choice="aiProvider"]');
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }, 60);
        return;
      }
      if (!HOME_PATH.test(location.pathname)) {
        location.assign('https://x.com/home');
        return;
      }
      syncMount();
    } else if (act === 'dismiss-celebrate' || act === 'celebrate-home') {
      if (act === 'dismiss-celebrate' && ev.target.closest('[data-stop]') && !b.classList.contains('ob-close') && !b.classList.contains('celeb-btn')) return;
      ui.celebrateModal = false;
      ui.celebrateStep = 'welcome';
      ui.celebratePersonaDraft = undefined;
      if (handle && acct && (!acct.onboardCelebrated || !acct.onboardHomeHintPending)) {
        acct = await S.update(handle, (a) => {
          a.onboardCelebrated = true;
          a.onboardHomeHintPending = true;
        });
      }
      logEvent('info', 'onboard.celebrate_done', { goHome: act === 'celebrate-home' });
      if (act === 'celebrate-home' && !HOME_PATH.test(location.pathname)) {
        location.assign('https://x.com/home');
        return;
      }
      syncMount();
    } else if (act === 'set-choice') {
      const grp = b.closest('[data-set-choice]');
      if (grp) {
        grp.dataset.val = v;
        grp.querySelectorAll('[data-act="set-choice"]').forEach((el) => el.classList.toggle('on', el === b));
        if (grp.dataset.setChoice === 'aiProvider') {
          const box = shadow.querySelector('[data-api-box]');
          if (box) box.classList.toggle('hidden', v !== 'openai-compatible');
          const grokBox = shadow.querySelector('[data-grok-quota-box]');
          if (grokBox) grokBox.classList.toggle('hidden', v !== 'x-grok');
          if (v === 'x-grok') ui.grokQuotaBusy = false;
        }
      }
      return;
    } else if (act === 'refresh-grok-quota') {
      await chrome.runtime.sendMessage({type:'harvey:options'});
      return;
    } else if (act === 'copilot-open-ai-settings') {
      if (ui.copilot) ui.copilot.open = false;
      ui.showSettings = true;
      ui.settingsTab = 'spirit';
      if (S.loadAiKey) {
        S.loadAiKey().then((k) => {
          ui.aiKeyMasked = k ? '••••••••' : '';
          renderSoon();
        }).catch(() => {});
      }
      renderCopilotPortal();
      render();
      ui.grokQuotaBusy = false;
      return;
    } else if (act === 'panel-tab') {
      settings = await S.saveSettings({ panelTab: v });
      if (v === 'radar') checkRadarAutoSync();
      else if (v === 'benchmarks') checkBenchmarkAutoSync();
      else if (v === 'me') scheduleTopFormulaCheck(600);
    } else if (act === 'radar-filter') {
      settings = await S.saveSettings({ radarFilter: v });
    } else if (act === 'radar-sync') {
      triggerRadarSync('manual');
      return;
    } else if (act === 'bm-track') {
      settings = await S.saveSettings({ bmTrack: v });
    } else if (act === 'bm-toggle-add') {
      const hasBms = !!(acct && acct.benchmarks && Array.isArray(acct.benchmarks.list) && acct.benchmarks.list.length);
      const curOpen = ui.bmAddOpen != null ? Boolean(ui.bmAddOpen) : !hasBms;
      ui.bmAddOpen = !curOpen;
      ui.bmAddError = '';
    } else if (act === 'bm-add-submit') {
      const inp = shadow.querySelector('[data-bm-input]');
      const raw = inp ? inp.value : '';
      const h = B ? B.normalizeHandle(raw) : null;
      if (!h) {
        ui.bmAddError = V.L('请输入有效的 @handle 或 x.com 主页链接', 'Enter a valid @handle or x.com URL');
        render();
        return;
      }
      const now = Date.now();
      let created = null;
      acct = await S.update(handle, (a) => {
        created = B.addBenchmark(a, { handle: h, track: (settings && settings.bmTrack !== 'all') ? settings.bmTrack : 'custom' }, now);
      });
      ui.bmAddError = '';
      ui.bmAddOpen = false;
      render();
      if (created) {
        fetchBenchmarkOne(created.handle);
      }
      return;
    } else if (act === 'bm-add-preset' || act === 'bm-quick-add' || act === 'bm-cand-add') {
      if (!B || !v) return;
      const now = Date.now();
      const preset = B.PRESET_CREATORS.find((p) => p.handle.toLowerCase() === v.toLowerCase());
      const fromRadar = act === 'bm-quick-add' && acct && acct.radar && acct.radar.items.find((t) => String(t.authorHandle || '').toLowerCase() === v.toLowerCase());
      const fromCand = act === 'bm-cand-add' && acct && acct.benchmarks && acct.benchmarks.candidates.find((c) => c.handle.toLowerCase() === v.toLowerCase());
      const activeTrack = (settings && settings.bmTrack && settings.bmTrack !== 'all') ? settings.bmTrack : 'custom';
      const candMeta = Object.assign({}, fromCand || { handle: v }, {
        track: (fromCand && fromCand.track && fromCand.track !== 'custom') ? fromCand.track : activeTrack,
      });
      const meta = preset || (fromRadar ? {
        handle: fromRadar.authorHandle,
        name: fromRadar.authorName,
        avatar: fromRadar.authorAvatar,
        userId: fromRadar.authorUserId,
        followers: fromRadar.authorFollowers,
      } : (act === 'bm-cand-add' ? candMeta : { handle: v }));
      acct = await S.update(handle, (a) => {
        B.addBenchmark(a, meta, now);
      });
      render();
      fetchBenchmarkOne(meta.handle || v);
      return;
    } else if (act === 'bm-add-track') {
      if (!B || !v) return;
      const now = Date.now();
      acct = await S.update(handle, (a) => { B.addPresetTrack(a, v, now); });
      ui.bmAddOpen = false;
      render();
      const stale = B.pickNextStaleBenchmarks(acct, now, { staleMs: 60000, maxCount: 4 });
      if (stale.length) syncBenchmarkBatch(stale);
      return;
    } else if (act === 'bm-toggle-cand') {
      ui.bmCandOpen = !ui.bmCandOpen;
    } else if (act === 'bm-cand-dismiss') {
      if (B && v) acct = await S.update(handle, (a) => { B.dismissCandidate(a, v); });
    } else if (act === 'bm-open') {
      ui.bmDetailHandle = v;
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
      ui.bmPackMode = null;
      render();
      const bm = B && acct ? B.findBenchmark(acct, v) : null;
      if (bm && !B.isCacheFresh(bm, Date.now())) fetchBenchmarkOne(bm.handle);
      return;
    } else if (act === 'bm-back') {
      ui.bmDetailHandle = null;
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-write-as') {
      const bm = B && acct && v ? B.findBenchmark(acct, v) : null;
      if (!bm) return;
      openCopilotForSource(
        { sourceType: 'bm-free', authorHandle: bm.handle, authorName: bm.name || bm.handle, text: '' },
        'voice_native',
        { voiceHandle: bm.handle, freeWrite: true }
      );
      return;
    } else if (act === 'bm-style-extract') {
      if (v) extractStyleCardForBenchmark(v);
      return;
    } else if (act === 'bm-style-edit') {
      const bm = B && acct && v ? B.findBenchmark(acct, v) : null;
      ui.bmStyleEditing = true;
      ui.bmStyleDraft = (bm && bm.styleCard && bm.styleCard.text) || '';
      ui.bmStyleError = '';
    } else if (act === 'bm-style-cancel') {
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-style-clear') {
      if (B && handle && acct && v) {
        acct = await S.update(handle, (a) => {
          B.saveBenchmarkStyleCard(a, v, '', { now: Date.now(), isEdited: true });
        });
      }
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-style-save') {
      const inp = shadow && shadow.querySelector('.bm-style-inp');
      const rawVal = inp ? inp.value : ui.bmStyleDraft;
      if (B && handle && acct && v) {
        acct = await S.update(handle, (a) => {
          B.saveBenchmarkStyleCard(a, v, rawVal, { now: Date.now(), isEdited: true });
        });
      }
      ui.bmStyleEditing = false;
      ui.bmStyleDraft = '';
      ui.bmStyleError = '';
    } else if (act === 'bm-pack-export-open') {
      const next = ui.bmPackMode === 'export' ? null : 'export';
      ui.bmPackMode = next;
      ui.bmPackNotice = '';
      if (next === 'export') {
        const list = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
        ui.bmPackSelected = list.map((item) => String(item && item.handle || '').toLowerCase()).filter(Boolean);
      }
    } else if (act === 'bm-pack-import-open') {
      const next = ui.bmPackMode === 'import' ? null : 'import';
      ui.bmPackMode = next;
      ui.bmPackNotice = '';
      ui.bmPackInput = '';
      ui.bmPackUpdateCards = false;
    } else if (act === 'bm-pack-close') {
      ui.bmPackMode = null;
      ui.bmPackNotice = '';
    } else if (act === 'bm-pack-toggle-item') {
      const low = String(v || '').toLowerCase();
      if (!low) return;
      const list = (acct && acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
      const cur = Array.isArray(ui.bmPackSelected)
        ? ui.bmPackSelected.slice()
        : list.map((item) => String(item && item.handle || '').toLowerCase()).filter(Boolean);
      const idx = cur.indexOf(low);
      if (idx >= 0) cur.splice(idx, 1);
      else cur.push(low);
      ui.bmPackSelected = cur;
      ui.bmPackNotice = '';
    } else if (act === 'bm-pack-toggle-cards') {
      ui.bmPackIncludeCards = b.tagName === 'INPUT' ? Boolean(b.checked) : !(ui.bmPackIncludeCards !== false);
      ui.bmPackNotice = '';
      return;
    } else if (act === 'bm-pack-toggle-update-cards') {
      ui.bmPackUpdateCards = b.tagName === 'INPUT' ? Boolean(b.checked) : !ui.bmPackUpdateCards;
      return;
    } else if (act === 'bm-pack-copy') {
      if (!B || !acct) return;
      const list = (acct.benchmarks && Array.isArray(acct.benchmarks.list)) ? acct.benchmarks.list : [];
      const selSet = Array.isArray(ui.bmPackSelected)
        ? new Set(ui.bmPackSelected.map((x) => String(x || '').toLowerCase()))
        : new Set(list.map((x) => String(x && x.handle || '').toLowerCase()));
      const selected = list.filter((item) => item && selSet.has(String(item.handle || '').toLowerCase()));
      if (!selected.length) return;
      const lang = V.resolveLang(settings && settings.lang);
      const pack = B.exportBenchmarkPack(selected, {
        includeStyleCards: ui.bmPackIncludeCards !== false,
        lang,
      });
      const copied = await copyTextToClipboard(pack.shareText);
      ui.bmPackNotice = copied
        ? V.L(`已复制 ${pack.count} 位分身包，可直接发给好友或微信群`, `Copied ${pack.count}-creator pack — paste to share`)
        : V.L('复制失败，请检查浏览器剪贴板权限', 'Copy failed — check clipboard permission');
    } else if (act === 'bm-pack-confirm-import') {
      if (!B || !handle || !acct) return;
      const inp = shadow && shadow.querySelector('.bm-pack-inp');
      const raw = inp ? inp.value : ui.bmPackInput;
      const parsed = B.parseBenchmarkPack(raw);
      if (!parsed || !parsed.ok) {
        ui.bmPackNotice = V.L('未识别到有效的分身分享码', 'Invalid share pack code');
        render();
        return;
      }
      const now = Date.now();
      let res = { addedHandles: [], updatedHandles: [], skippedHandles: [] };
      acct = await S.update(handle, (a) => {
        res = B.importBenchmarkPack(a, parsed, {
          updateExistingStyleCard: Boolean(ui.bmPackUpdateCards),
          now,
        });
      });
      ui.bmPackInput = '';
      ui.bmPackMode = null;
      ui.bmAddOpen = false;
      ui.bmPackNotice = '';
      render();
      if (res.addedHandles.length && !isRateLimited()) {
        const targets = res.addedHandles
          .slice(0, 8)
          .map((h) => B.findBenchmark(acct, h))
          .filter(Boolean);
        if (targets.length) syncBenchmarkBatch(targets);
      }
      return;
    } else if (act === 'bm-refresh-one') {
      if (v) fetchBenchmarkOne(v);
      return;
    } else if (act === 'bm-remove') {
      if (B && v) {
        acct = await S.update(handle, (a) => { B.removeBenchmark(a, v); });
        ui.bmDetailHandle = null;
      }
    } else if (act === 'bm-sync-all') {
      const list = (acct && acct.benchmarks && acct.benchmarks.list) || [];
      if (list.length) syncBenchmarkBatch(list.slice(0, 8));
      return;
    } else if (act === 'bm-range') {
      settings = await S.saveSettings({ bmRange: Number(v) === 30 ? 30 : 7 });
    } else if (act === 'bm-sort') {
      settings = await S.saveSettings({ bmSort: v === 'velocity' ? 'velocity' : 'views' });
    } else if (act === 'copilot-open') {
      let src = null;
      const srcKind = b.dataset.src;
      if (srcKind === 'radar' && acct && acct.radar) {
        const hit = (acct.radar.items || []).find((t) => String(t.id) === String(v));
        if (hit) src = Object.assign({}, hit, { sourceType: 'radar' });
      } else if (srcKind === 'bm' && acct && B) {
        const bm = B.findBenchmark(acct, b.dataset.bm);
        const hit = bm && (bm.posts || []).find((p) => String(p.id) === String(v));
        if (hit) src = Object.assign({}, hit, { authorHandle: bm.handle, authorName: bm.name, sourceType: 'bm' });
      }
      if (src) openCopilotForSource(src, settings && settings.copilotTemplate);
      return;
    } else if (act === 'copilot-voice') {
      if (!ui.copilot || ui.copilot.loading) return;
      await switchCopilotVoice(v || '');
      return;
    } else if (act === 'copilot-voice-refresh') {
      const targetH = v || (ui.copilot && ui.copilot.voiceHandle);
      if (targetH) fetchBenchmarkOne(targetH);
      return;
    } else if (act === 'copilot-go-bm') {
      if (ui.copilot) ui.copilot.open = false;
      ui.bmDetailHandle = null;
      ui.bmAddOpen = true;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'copilot-quick-voice-toggle') {
      if (!ui.copilot) return;
      ui.copilot.quickVoiceOpen = !ui.copilot.quickVoiceOpen;
      ui.copilot.quickVoiceError = '';
      renderCopilotUi();
      return;
    } else if (act === 'copilot-quick-voice-submit' || act === 'copilot-quick-voice-author') {
      if (!ui.copilot || !B || !handle || !acct) return;
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      const inp = rootScope && rootScope.querySelector('.cp-quick-voice-inp');
      const raw = act === 'copilot-quick-voice-author' ? v : (inp ? inp.value : ui.copilot.quickVoiceDraft);
      const h = B.normalizeHandle(raw);
      if (!h) {
        ui.copilot.quickVoiceError = V.L('请输入有效的 @handle 或主页链接', 'Enter a valid @handle or x.com URL');
        renderCopilotUi();
        return;
      }
      const now = Date.now();
      const src = ui.copilot.source || {};
      const meta = { handle: h, track: 'custom' };
      if (src.authorHandle && src.authorHandle.toLowerCase() === h.toLowerCase() && src.authorName) {
        meta.name = src.authorName;
      }
      acct = await S.update(handle, (a) => {
        B.addBenchmark(a, meta, now);
      });
      ui.copilot.quickVoiceDraft = '';
      ui.copilot.quickVoiceOpen = false;
      ui.copilot.quickVoiceError = '';
      await switchCopilotVoice(h);
      return;
    } else if (act === 'copilot-style-card-open') {
      const targetH = v || (ui.copilot && ui.copilot.voiceHandle);
      const bm = B && acct && targetH ? B.findBenchmark(acct, targetH) : null;
      if (!bm) return;
      if (!bm.styleCard || !String(bm.styleCard.text || '').trim()) {
        extractStyleCardForBenchmark(bm.handle);
        return;
      }
      if (ui.copilot) ui.copilot.open = false;
      ui.bmDetailHandle = bm.handle;
      ui.bmStyleEditing = false;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'copilot-tpl') {
      if (!ui.copilot || !v || ui.copilot.templateId === v) return;
      cacheCurrentCopilotDraft();
      ui.copilot.templateId = v;
      tryRestoreCachedDraft();
      const isReply = ui.copilot.mode === 'reply' || Boolean(ui.copilot.source && ui.copilot.source.isReply);
      if (v !== 'voice_native') {
        settings = await S.saveSettings(isReply ? { copilotReplyTemplate: v } : { copilotTemplate: v });
      }
      renderCopilotUi();
      return;
    } else if (act === 'copilot-start' || act === 'copilot-tpl-regen') {
      if (!ui.copilot) return;
      generateCopilotDraft(false);
      return;
    } else if (act === 'copilot-topic-clear') {
      if (!ui.copilot) return;
      ui.copilot.topic = '';
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      const inp = rootScope && rootScope.querySelector('.cp-topic-inp');
      if (inp) inp.value = '';
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      const nextInp = rootScope && rootScope.querySelector('.cp-topic-inp');
      if (nextInp && typeof nextInp.focus === 'function') nextInp.focus();
      return;
    } else if (act === 'copilot-idea-clear') {
      if (!ui.copilot) return;
      ui.copilot.idea = '';
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      const inp = rootScope && rootScope.querySelector('.cp-idea-inp');
      if (inp) inp.value = '';
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-alt' || act === 'copilot-pick') {
      if (!ui.copilot) return;
      const rootScope = copilotWrap && copilotWrap.contains(b) ? copilotShadow : shadow;
      ui.copilot.userEdited = false;
      selectCopilotDraft(rootScope, Number(v), act === 'copilot-pick');
      if (rootScope === copilotShadow) return;
    } else if (act === 'copilot-regen') {
      const normIdea = C && typeof C.normalizeIdea === 'function'
        ? C.normalizeIdea
        : (s) => String(s || '').replace(/\r\n?/g, '\n').trim();
      const normTopic = C && typeof C.normalizeTopic === 'function'
        ? C.normalizeTopic
        : (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const switched = Boolean(
        ui.copilot &&
        ui.copilot.generatedTemplateId &&
        (ui.copilot.generatedTemplateId !== ui.copilot.templateId ||
          String(ui.copilot.generatedVoiceHandle || '').toLowerCase() !== String(ui.copilot.voiceHandle || '').toLowerCase() ||
          normIdea(ui.copilot.idea) !== normIdea(ui.copilot.generatedIdea) ||
          normTopic(ui.copilot.topic) !== normTopic(ui.copilot.generatedTopic))
      );
      generateCopilotDraft(!switched);
      return;
    } else if (act === 'copilot-breakdown-regen') {
      if (!ui.copilot || ui.copilot.loading) return;
      generateCopilotBreakdown(true);
      return;
    } else if (act === 'copilot-breakdown-copy') {
      if (!ui.copilot || !ui.copilot.breakdown) return;
      const copyStr = formatBreakdownCopyText(ui.copilot.breakdown);
      if (!copyStr) return;
      try {
        if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(copyStr);
        }
        ui.copilot.fillNote = V.L('已复制爆款拆解', 'Breakdown copied');
        ui.copilot.fillNoteKind = '';
      } catch (e) {
        ui.copilot.fillNote = V.L('复制失败，请手动选中复制', 'Copy failed — please copy manually');
        ui.copilot.fillNoteKind = 'err';
      }
      renderCopilotUi();
      return;
    } else if (act === 'copilot-breakdown-to-draft') {
      if (!ui.copilot || !ui.copilot.breakdown) return;
      const cp = ui.copilot;
      const bd = cp.breakdown;
      const lang = V.resolveLang(settings && settings.lang);
      const angleSeed = (C && typeof C.buildBreakdownIdeaSeed === 'function')
        ? C.buildBreakdownIdeaSeed(bd, lang)
        : String(bd.formula || bd.hook || bd.reuse || bd.why || bd.raw || '').trim();
      const maxIdea = C && C.MAX_IDEA_LEN ? C.MAX_IDEA_LEN : 500;
      const voiceHandle = resolveInitialVoiceHandle();
      cp.mode = 'post';
      cp.freeWrite = false;
      cp.fromBreakdown = true;
      cp.source = Object.assign({}, cp.source || {}, { isReply: false });
      cp.voiceHandle = voiceHandle;
      cp.templateId = voiceHandle ? 'voice_native' : ((settings && settings.copilotTemplate) || 'contrarian');
      cp.generatedTemplateId = '';
      cp.generatedVoiceHandle = '';
      cp.generatedIdea = '';
      cp.generatedTopic = '';
      cp.topic = '';
      cp.idea = angleSeed.slice(0, maxIdea);
      cp.loading = false;
      cp.error = '';
      cp.needWarmup = false;
      cp.fillNote = '';
      cp.fillNoteKind = '';
      cp.drafts = [];
      cp.angles = [];
      cp.text = '';
      cp.userEdited = false;
      renderCopilotUi();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => focusTopicInputAtEnd());
      }
      return;
    } else if (act === 'copilot-persona-toggle') {
      if (!ui.copilot) return;
      const nextOpen = !ui.copilot.personaOpen;
      const saved = String((settings && settings.copilotPersona) || '');
      ui.copilot.personaOpen = nextOpen;
      ui.copilot.personaDraft = nextOpen ? saved : null;
      const bubble = copilotWrap && copilotWrap.querySelector('.cp-bubble');
      if (bubble) {
        const bar = bubble.querySelector('.cp-persona-bar');
        const col = bubble.querySelector('.cp-persona-collapse');
        const actEl = bar && bar.querySelector('.cp-p-act');
        const inp = bubble.querySelector('.cp-persona-inp');
        const cnt = bubble.querySelector('.cp-p-cnt');
        const clearBtn = bubble.querySelector('[data-act="copilot-persona-clear"]');
        const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
        const savedTrim = saved.trim();
        if (bar) {
          bar.classList.toggle('open', nextOpen);
          bar.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        }
        if (actEl) {
          actEl.textContent = nextOpen ? V.L('收起 ▴', 'Hide ▴') : (savedTrim ? V.L('编辑 ▾', 'Edit ▾') : V.L('配置 ▾', 'Set ▾'));
        }
        if (col) {
          col.classList.toggle('open', nextOpen);
          col.setAttribute('aria-hidden', nextOpen ? 'false' : 'true');
        }
        if (nextOpen && inp) {
          inp.value = saved;
          if (cnt) cnt.textContent = `${saved.length}/${maxLen}`;
          if (clearBtn) clearBtn.style.display = savedTrim ? '' : 'none';
        }
        if (V.renderCopilotParts && acct && settings) {
          const nextParts = V.renderCopilotParts(V.buildModel(acct, settings, Date.now()), ui);
          if (nextParts) copilotLastPersona = nextParts.personaHtml;
        }
        positionCopilotPortal();
        syncCopilotMascot();
        setTimeout(() => { scheduleCopilotPos(); syncCopilotMascot(); }, 210);
        return;
      }
    } else if (act === 'copilot-persona-clear') {
      if (!ui.copilot) return;
      ui.copilot.personaDraft = '';
      settings = await S.saveSettings({ copilotPersona: '' });
      ui.copilot.fillNote = V.L('已清空小精灵设定，恢复默认写法', 'Cleared spirit instructions');
    } else if (act === 'copilot-persona-save' || act === 'copilot-persona-apply') {
      if (!ui.copilot) return;
      const inp = (copilotShadow && copilotShadow.querySelector('.cp-persona-inp')) || (shadow && shadow.querySelector('.cp-persona-inp'));
      const rawVal = inp ? inp.value : (ui.copilot.personaDraft != null ? ui.copilot.personaDraft : ((settings && settings.copilotPersona) || ''));
      const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
      const cleanVal = C && typeof C.normalizePersona === 'function'
        ? C.normalizePersona(rawVal)
        : String(rawVal || '').replace(/\r\n?/g, '\n').trim().slice(0, maxLen);
      settings = await S.saveSettings({ copilotPersona: cleanVal });
      ui.copilot.personaOpen = false;
      ui.copilot.personaDraft = null;
      if (act === 'copilot-persona-apply') {
        generateCopilotDraft(false);
        return;
      }
      ui.copilot.fillNote = cleanVal
        ? V.L('已保存小精灵设定，写稿时优先按你的设定执行', 'Spirit instructions saved with top priority')
        : V.L('已保存为默认写法', 'Saved default spirit style');
    } else if (act === 'copilot-fill' || act === 'copilot-publish') {
      if (!ui.copilot || ui.copilot.publishing || ui.copilot.loading) return;
      if (!activeOwner(handle)) return;
      const autoPublish = act === 'copilot-publish';
      const list = Array.isArray(ui.copilot.drafts) ? ui.copilot.drafts : [];
      const textToFill = String(list[ui.copilot.draftIdx] || ui.copilot.text || '').trim();
      if (!textToFill) return;
      const src = ui.copilot.source || {};
      const isReply = ui.copilot.mode === 'reply' || Boolean(src && src.isReply);
      if (isReply && autoPublish && !RG.isBlue(tweetMetaCache.get(String(src.id)))) {
        ui.copilot.fillNoteKind = 'err';
        ui.copilot.fillNote = V.L('未确认作者为蓝 V，已停止发布', 'Blue verification unavailable. Reply stopped.');
        renderCopilotPortal();
        return;
      }
      const quoteUrl = !isReply && ui.copilot.templateId === 'quote' && src.url ? src.url : null;
      let replyButton = null;
      if (isReply && ui.copilot.replyTargetEl && ui.copilot.replyTargetEl.querySelector) {
        const replyEl = ui.copilot.replyTargetEl;
        replyButton = replyEl.querySelector('[data-testid="reply"]');
        if (!replyButton) {
          const grp = replyEl.querySelector('[role="group"]');
          if (grp && grp.querySelectorAll) {
            replyButton = [...grp.querySelectorAll('button, [role="button"]')]
              .find((el) => !el.hasAttribute('data-xguru-write-btn')) || null;
          }
        }
      }
      const fillOpts = isReply
        ? { replyToId: src.id || '', replyButton, inlineComposerEl: ui.copilot.inlineComposerEl || null, autoPublish }
        : { quoteUrl, autoPublish };
      if (autoPublish) {
        ui.copilot.publishing = true;
        ui.copilot.fillNote = '';
        ui.copilot.fillNoteKind = '';
        if (isPanelAllowed() && handle && acct && settings) render();
        else renderCopilotPortal();
      }
      const r = window.XP.share && typeof window.XP.share.fillComposerText === 'function'
        ? await window.XP.share.fillComposerText(textToFill, fillOpts)
        : { ok: false };
      if (!ui.copilot) return;
      ui.copilot.publishing = false;
      if (C && handle && acct && (r.ok || r.published)) {
        acct = await S.update(handle, (a) => {
          C.recordAdoptedDraft(a, {
            text: textToFill,
            templateId: ui.copilot.templateId,
            sourceType: src.sourceType || 'radar',
            sourceHandle: src.authorHandle || '',
            sourceId: src.id || '',
            voiceHandle: ui.copilot.voiceHandle || '',
          }, Date.now());
        });
      }
      if (autoPublish) {
        if (r.published) {
          const batch = threadBatches.get(threadKey());
          if (batch && batch.delete(src.id)) scheduleTimelineScan();
          ui.copilot.fillNoteKind = 'ok';
          ui.copilot.fillNote = isReply
            ? V.L('已一键发布回复到 X', 'Reply posted on X')
            : V.L('已一键发布到 X', 'Posted on X');
        } else if (r.needsCheck) {
          ui.copilot.fillNoteKind = 'err';
          ui.copilot.fillNote = V.L('已提交，请在 X 页面确认是否发布成功', 'Submitted — please check on X');
        } else if (r.intent) {
          ui.copilot.fillNoteKind = 'ok';
          ui.copilot.fillNote = isReply
            ? V.L('未找到页内回复框，已打开回复页带入草稿', 'Opened X reply composer with draft')
            : V.L('未找到页内发帖框，已打开发帖页带入草稿', 'Opened X composer with draft');
        } else {
          ui.copilot.fillNoteKind = 'err';
          ui.copilot.fillNote = isReply
            ? V.L('未能自动发送，请改点「填入回复」后手动发送', 'Could not auto-send — use Fill reply instead')
            : V.L('未能自动发布，请改点「填入到 X」后手动发布', 'Could not auto-post — use Fill in X instead');
        }
      } else {
        ui.copilot.fillNoteKind = 'ok';
        ui.copilot.fillNote = isReply
          ? (r.ok
            ? V.L('已填入 X 回复框，确认无误后点击回复即可', 'Loaded into X reply box — review and reply')
            : V.L('已打开回复页并带入草稿', 'Opened X reply composer with draft'))
          : (r.ok
            ? V.L('已填入 X 发帖框，确认无误后点击发布即可', 'Loaded into X composer — review and post')
            : V.L('已打开发帖页并带入草稿', 'Opened X composer with draft'));
      }
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-mute-toggle') {
      if (ui.copilot) ui.copilot.muteMenuOpen = !ui.copilot.muteMenuOpen;
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-snooze') {
      if (C && handle && acct) {
        const now = Date.now();
        const until = typeof C.calcSnoozeUntil === 'function'
          ? C.calcSnoozeUntil(v === '2h' ? '2h' : 'today', now, currentTz())
          : now + (v === '2h' ? 2 : 24) * 3600000;
        acct = await S.update(handle, (a) => {
          C.ensureCopilotState(a).mutedUntil = until;
        });
      }
      if (ui.copilot) {
        ui.copilot.open = false;
        ui.copilot.muteMenuOpen = false;
      }
    } else if (act === 'copilot-peek-freq') {
      const nextFreq = v === 'low' ? 'low' : 'normal';
      settings = await S.saveSettings({ copilotPeekFreq: nextFreq });
      if (ui.copilot) {
        ui.copilot.muteMenuOpen = false;
        ui.copilot.fillNoteKind = '';
        ui.copilot.fillNote = nextFreq === 'low'
          ? V.L('已降低自动弹出频率（每天最多 1 次，仅大爆点提醒）', 'Switched to low frequency (max 1/day, major hits only)')
          : V.L('已恢复小精灵正常提醒频率', 'Restored normal alert frequency');
      }
      if (isPanelAllowed() && handle && acct && settings) render();
      else renderCopilotPortal();
      return;
    } else if (act === 'copilot-peek-off') {
      settings = await S.saveSettings({ copilotAutoPeek: false });
      if (ui.copilot) {
        ui.copilot.open = false;
        ui.copilot.muteMenuOpen = false;
      }
    } else if (act === 'copilot-mute') {
      if (C && handle && acct) {
        const now = Date.now();
        const until = typeof C.calcSnoozeUntil === 'function' ? C.calcSnoozeUntil('today', now, currentTz()) : now + 24 * 3600000;
        acct = await S.update(handle, (a) => {
          C.ensureCopilotState(a).mutedUntil = until;
        });
      }
      if (ui.copilot) {
        ui.copilot.open = false;
        ui.copilot.muteMenuOpen = false;
      }
    } else if (['discover-posts', 'hot-posts', 'schedule-posts', 'automation'].includes(act)) {
      const owner = handle;
      const revision = modelRevision;
      const { aiProvider, aiBaseUrl, aiModel } = settings;
      const isCurrent = () => revision === modelRevision && activeOwner(owner) && settings.aiProvider === aiProvider
        && settings.aiBaseUrl === aiBaseUrl && settings.aiModel === aiModel;
      if (act === 'automation') {
        window.XP.automation.open({owner, settings, current:isCurrent, generate:callAiProvider, dark:isDark()});
        return;
      }
      if (act === 'schedule-posts') {
        window.XP.scheduledPosts.open({ owner, settings, generate: callAiProvider, dark: isDark(), current: isCurrent });
        return;
      }
      window.XP.openDiscovery({
        owner, acct, graph: tweetMetaCache, dark: isDark(), hot: act === 'hot-posts',
        customReady: aiProvider === 'openai-compatible' && AB.isProviderReady(settings),
        defaultProvider: aiProvider, grokReady: !!settings.xaiModel,
        isCurrent, generate: callAiProvider, defaultGlm: aiProvider === 'glm',
        send: (post, text, canSend) => navigator.locks.request('xguru-replies-' + owner.toLowerCase(), async () => {
          const latest = await S.load(owner);
          if (!canSend()) return { ok: false, error: V.L('已停止', 'Stopped') };
          if (!isCurrent() || !RG.isBlue(post)) {
            return { ok: false, error: V.L('请核对账号与蓝 V 认证', 'Check account and blue verification') };
          }
          if (isRateLimited() || latest.rateLimitUntil > Date.now()) {
            return { ok: false, error: V.L('X 当前限流，请稍后再试', 'X rate limit active') };
          }
          const state = RG.ensureReplyGuardState(latest);
          if (RG.isBlacklisted(latest, post.authorHandle) || state.repliedIds.includes(post.id)
              || state.skippedIds.includes(post.id) || latest.posts?.some(p => p.inReplyToStatusId === post.id)
              || RG.hasOwnReplyInGraph({ byId: tweetMetaCache }, post.id, owner)) {
            return { ok: false, error: V.L('该帖已回复、跳过或已屏蔽', 'Already replied, skipped or blocked') };
          }
          const result = await requestReplyGuardSend(post.id, text, false, post.authorHandle, () => isCurrent() && canSend());
          if ((result.ok) || result.rateLimited) {
            try {
              const updated = await S.update(owner, a => {
                if (result.ok) RG.markReplied(a, post.id);
                if (result.rateLimited) S.updateRateLimit(a, '0', null, 429, Date.now());
              });
              if (handle === owner) acct = updated;
            } catch (_) { result.historyFailed = true; }
          }
          return result;
        }),
      });
      return;
    } else if (act === 'reply-guard-open') {
      openReplyGuardModal();
      return;
    } else if (act === 'rg-settings-open') {
      openReplyGuardSettingsModal();
      return;
    } else if (act === 'rg-settings-close') {
      closeReplyGuardSettingsModal();
      return;
    } else if (act === 'rg-settings-scan') {
      if (ui.replyGuard) ui.replyGuard.settingsModalOpen = false;
      ui.showSettings = false;
      ui.settingsTab = 'general';
      openReplyGuardModal();
      if (ui.replyGuard && !ui.replyGuard.loading) runReplyGuardScan({ trigger: 'manual' });
      renderSoon();
      return;
    } else if (act === 'rg-set-opt') {
      const grp = b.closest('.segs');
      if (grp) {
        grp.querySelectorAll('[data-act="rg-set-opt"]').forEach((el) => el.classList.toggle('on', el === b));
      }
      const k = b.dataset.k;
      if (k === 'replyGuardWindowHours' || k === 'replyGuardBatchLimit') {
        settings = await S.saveSettings({ [k]: Number(v) });
      } else if (k === 'replyGuardPeekFreq') {
        settings = await S.saveSettings({ replyGuardPeekFreq: v === 'low' ? 'low' : 'normal' });
      }
      renderRgModalPortal();
      renderSoon();
      return;
    } else if (act === 'rg-voice') {
      const cleanVoice = String(v || '').replace(/^@+/, '').trim();
      settings = await S.saveSettings({ replyGuardVoiceHandle: cleanVoice });
      if (cleanVoice && B && handle && acct) {
        const bm = B.findBenchmark(acct, cleanVoice);
        if (bm) {
          acct = await S.update(handle, (a) => {
            B.markBenchmarkVoiceUsed(a, bm.handle, Date.now());
          });
          if ((!Array.isArray(bm.posts) || !bm.posts.length) && !isRateLimited()) {
            fetchBenchmarkOne(bm.handle);
          }
        }
      }
      renderRgModalPortal();
      renderSoon();
      return;
    } else if (act === 'rg-quick-voice-toggle') {
      if (!ui.replyGuard) return;
      ui.replyGuard.quickVoiceOpen = !ui.replyGuard.quickVoiceOpen;
      ui.replyGuard.quickVoiceError = '';
      renderRgModalPortal();
      return;
    } else if (act === 'rg-quick-voice-submit') {
      if (!ui.replyGuard || !B || !handle || !acct) return;
      const inp = rgShadow && rgShadow.querySelector('.cp-quick-voice-inp');
      const h = B.normalizeHandle(inp ? inp.value : ui.replyGuard.quickVoiceDraft);
      if (!h) {
        ui.replyGuard.quickVoiceError = V.L('请输入有效的 @handle 或主页链接', 'Enter a valid @handle or x.com URL');
        renderRgModalPortal();
        return;
      }
      acct = await S.update(handle, (a) => {
        B.addBenchmark(a, { handle: h, track: 'custom' }, Date.now());
        B.markBenchmarkVoiceUsed(a, h, Date.now());
      });
      settings = await S.saveSettings({ replyGuardVoiceHandle: h });
      ui.replyGuard.quickVoiceDraft = '';
      ui.replyGuard.quickVoiceOpen = false;
      ui.replyGuard.quickVoiceError = '';
      if (!isRateLimited()) fetchBenchmarkOne(h);
      renderRgModalPortal();
      renderSoon();
      return;
    } else if (act === 'rg-voice-refresh') {
      const targetH = v || (settings && settings.replyGuardVoiceHandle);
      if (targetH) fetchBenchmarkOne(targetH);
      return;
    } else if (act === 'rg-style-card-open') {
      const targetH = v || (settings && settings.replyGuardVoiceHandle);
      const bm = B && acct && targetH ? B.findBenchmark(acct, targetH) : null;
      if (!bm) return;
      if (!bm.styleCard || !String(bm.styleCard.text || '').trim()) {
        extractStyleCardForBenchmark(bm.handle);
        return;
      }
      closeReplyGuardSettingsModal();
      ui.showSettings = false;
      ui.bmDetailHandle = bm.handle;
      ui.bmStyleEditing = false;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'rg-go-bm') {
      closeReplyGuardSettingsModal();
      ui.showSettings = false;
      ui.bmDetailHandle = null;
      ui.bmAddOpen = true;
      settings = await S.saveSettings({ panelTab: 'benchmarks' });
      render();
      return;
    } else if (act === 'rg-open-modal') {
      openReplyGuardModal();
      return;
    } else if (act === 'rg-peek-close') {
      if (ui.replyGuard) {
        ui.replyGuard.peekOpen = false;
        ui.replyGuard.muteMenuOpen = false;
      }
      renderCopilotPortal();
      return;
    } else if (act === 'rg-close') {
      closeReplyGuardModal();
      return;
    } else if (act === 'rg-rescan') {
      runReplyGuardScan({ trigger: 'manual' });
      return;
    } else if (act === 'rg-open-settings') {
      closeReplyGuardModal();
      ui.showSettings = true;
      ui.settingsTab = 'spirit';
      openReplyGuardSettingsModal();
      syncMount();
    } else if (act === 'rg-decide') {
      const target = ui.replyGuard && (ui.replyGuard.items || []).find((x) => String(x.id) === String(b.dataset.id));
      if (target && target.sendStatus !== 'sent' && !(ui.replyGuard && ui.replyGuard.sending)) {
        target.decision = v === 'reply' || v === 'blacklist' ? v : 'skip';
        if (target.decision === 'skip') target.undrafted = target.needsCheck = false;
        ui.replyGuard.pendingCount = ui.replyGuard.items.filter((x) => x.decision === 'reply' && x.sendStatus !== 'sent').length;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-bl-reason') {
      const target = ui.replyGuard && (ui.replyGuard.items || []).find((x) => String(x.id) === String(b.dataset.id));
      if (target && target.sendStatus !== 'sent') {
        target.blacklistReason = RG ? RG.normalizeReason(v) : v;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-regen-one') {
      regenerateOneReplyGuardCard(v);
      return;
    } else if (act === 'rg-select-normal') {
      if (ui.replyGuard && Array.isArray(ui.replyGuard.items)) {
        for (const it of ui.replyGuard.items) {
          if (it.sendStatus === 'sent') continue;
          it.decision = it.risk === 'none' && String(it.replyText || '').trim() ? 'reply' : 'skip';
        }
        ui.replyGuard.pendingCount = ui.replyGuard.items.filter((x) => x.decision === 'reply' && x.sendStatus !== 'sent').length;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-skip-all') {
      if (ui.replyGuard && Array.isArray(ui.replyGuard.items)) {
        for (const it of ui.replyGuard.items) {
          if (it.sendStatus === 'sent') continue;
          Object.assign(it, { decision: 'skip', undrafted: false, needsCheck: false });
        }
        ui.replyGuard.pendingCount = 0;
        renderRgModalPortal();
      }
      return;
    } else if (act === 'rg-send-batch') {
      executeBatchReplySend();
      return;
    } else if (act === 'rg-send-stop') {
      if (ui.replyGuard) ui.replyGuard.stopRequested = true;
      renderRgModalPortal();
      return;
    } else if (act === 'rg-mute-toggle') {
      if (ui.replyGuard) ui.replyGuard.muteMenuOpen = !ui.replyGuard.muteMenuOpen;
      if (ui.replyGuard && ui.replyGuard.modalOpen) renderRgModalPortal();
      else renderCopilotPortal();
      return;
    } else if (act === 'rg-snooze') {
      if (RG && handle && acct) {
        const now = Date.now();
        const until = RG.calcSnoozeUntil(v === '2h' ? '2h' : 'today', now, currentTz());
        acct = await S.update(handle, (a) => { RG.ensureReplyGuardState(a).mutedUntil = until; });
      }
      if (ui.replyGuard) {
        ui.replyGuard.peekOpen = false;
        ui.replyGuard.muteMenuOpen = false;
        if (ui.replyGuard.modalOpen) closeReplyGuardModal();
      }
      renderCopilotPortal();
    } else if (act === 'rg-peek-freq') {
      const nextFreq = v === 'low' ? 'low' : 'normal';
      settings = await S.saveSettings({ replyGuardPeekFreq: nextFreq });
      if (ui.replyGuard) {
        ui.replyGuard.muteMenuOpen = false;
        ui.replyGuard.noticeKind = '';
        ui.replyGuard.notice = nextFreq === 'low'
          ? V.L('已降低评论巡检频率（每天最多 1 批）', 'Switched reply patrol to low frequency (max 1/day)')
          : V.L('已恢复评论巡检正常频率', 'Restored normal reply patrol frequency');
        if (ui.replyGuard.modalOpen) renderRgModalPortal();
        else renderCopilotPortal();
      }
      return;
    } else if (act === 'rg-peek-off') {
      settings = await S.saveSettings({ replyGuardAutoPeek: false });
      if (ui.replyGuard) {
        ui.replyGuard.peekOpen = false;
        ui.replyGuard.muteMenuOpen = false;
      }
      renderCopilotPortal();
    } else if (act === 'set-rg-freq-normal') {
      settings = await S.saveSettings({ replyGuardPeekFreq: 'normal' });
    } else if (act === 'rg-bl-add') {
      const inp = (rgShadow && rgShadow.querySelector('[data-rg-bl-inp]')) || (shadow && shadow.querySelector('[data-rg-bl-inp]'));
      const clean = RG && inp ? RG.normalizeHandle(inp.value) : '';
      if (!clean || !handle || !acct) return;
      acct = await S.update(handle, (a) => {
        RG.addToBlacklist(a, { handle: clean, reason: 'skip' }, Date.now());
      });
      if (inp) inp.value = '';
      if (ui.replyGuard && ui.replyGuard.settingsModalOpen) {
        renderRgModalPortal();
        return;
      }
    } else if (act === 'rg-bl-remove') {
      if (RG && v && handle && acct) {
        acct = await S.update(handle, (a) => { RG.removeFromBlacklist(a, v); });
      }
      if (ui.replyGuard && ui.replyGuard.settingsModalOpen) {
        renderRgModalPortal();
        return;
      }
    } else if (act === 'set-peek-freq-normal') {
      settings = await S.saveSettings({ copilotPeekFreq: 'normal' });
    } else if (act === 'copilot-close') {
      if (ui.copilot) ui.copilot.open = false;
    } else if (act === 'set-mode') {
      const grp = b.closest('[data-set-mode]');
      if (grp) {
        grp.dataset.val = v;
        grp.querySelectorAll('.mode-card').forEach((el) => el.classList.toggle('on', el === b));
      }
      return;
    } else if (act === 'tab') {
      settings = await S.saveSettings({ tab: v });
      scheduleTopFormulaCheck(600);
    } else if (act === 'range') {
      settings = await S.saveSettings({ range: Number(v) });
      scheduleTopFormulaCheck(600);
    } else if (act === 'sort') {
      settings = await S.saveSettings({ sortBy: v });
      scheduleTopFormulaCheck(600);
    } else if (act === 'save-settings') {
      const patch = {};
      let clearCopilotMute = false;
      let clearRgMute = false;
      shadow.querySelectorAll('input[data-set]').forEach((i) => {
        let n = Number(i.value);
        if (!Number.isFinite(n) || n <= 0) return;
        if (i.dataset.set === 'syncIntervalMin') n = Math.min(30, Math.max(3, Math.round(n)));
        patch[i.dataset.set] = n;
      });
      shadow.querySelectorAll('[data-set-mode]').forEach((grp) => {
        if (grp.dataset.val) patch[grp.dataset.setMode] = grp.dataset.val === 'sidebar';
      });
      shadow.querySelectorAll('[data-set-choice]').forEach((grp) => {
        if (grp.dataset.val) patch[grp.dataset.setChoice] = grp.dataset.val;
      });
      shadow.querySelectorAll('[data-set-select]').forEach((el) => {
        if (!el.dataset.setSelect) return;
        const val = el.tagName === 'SELECT' ? el.value : el.dataset.val;
        patch[el.dataset.setSelect] = String(val || '').trim() || 'auto';
      });
      shadow.querySelectorAll('input[data-set-bool]').forEach((cb) => {
        const key = cb.dataset.setBool;
        if (key === 'copilotAutoPeek') {
          if (cb.checked) {
            patch.copilotAutoPeek = true;
            clearCopilotMute = true;
          } else if (cb.dataset.wasMuted === '1' && cb.dataset.changed !== '1') {
            // 仅处于今日免打扰且用户未手动改开关时保留 24h 免打扰，不改成永久关闭
          } else {
            patch.copilotAutoPeek = false;
          }
        } else if (key === 'replyGuardAutoPeek') {
          if (cb.checked) {
            patch.replyGuardAutoPeek = true;
            clearRgMute = true;
          } else if (cb.dataset.wasMuted === '1' && cb.dataset.changed !== '1') {
            // 保持免打扰截止时间不变
          } else {
            patch.replyGuardAutoPeek = false;
          }
        } else {
          patch[key] = !!cb.checked;
        }
      });
      shadow.querySelectorAll('input[data-set-str]').forEach((i) => {
        patch[i.dataset.setStr] = String(i.value || '').trim();
      });
      shadow.querySelectorAll('textarea[data-set-textarea]').forEach((ta) => {
        const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
        patch[ta.dataset.setTextarea] = C && typeof C.normalizePersona === 'function'
          ? C.normalizePersona(ta.value)
          : String(ta.value || '').replace(/\r\n?/g, '\n').trim().slice(0, maxLen);
      });
      const keyInp = shadow.querySelector('input[data-set-aikey]');
      const newKey = keyInp?.value && keyInp.value !== '••••••••' ? keyInp.value.trim() : '';
      const resetKey = Object.hasOwn(patch,'aiBaseUrl') && patch.aiBaseUrl !== settings.aiBaseUrl;
      if (patch.aiBaseUrl && (resetKey || newKey)) {
        try {
          const url = new URL(patch.aiBaseUrl);
          const local = url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
          if ((!local && url.protocol !== 'https:') || url.username || url.password || url.hash || url.search || url.hostname.includes('*')) throw Error();
        } catch {
          alert(V.L('请使用 HTTPS 地址或本机回环地址，不要在网址内填入密钥。','Use HTTPS or localhost. Keep keys out of URLs.'));
          return;
        }
      }
      const prevTz = currentTz();
      settings = await S.saveSettings(patch, newKey || resetKey ? newKey : undefined);
      const nextTz = currentTz();
      if (nextTz !== prevTz && handle && acct) {
        acct = await S.update(handle, (a) => {
          S.recordPostSnaps(a, a.posts || [], Date.now(), nextTz);
        });
      }
      if (clearCopilotMute && C && handle && acct && acct.copilot && acct.copilot.mutedUntil > 0) {
        acct = await S.update(handle, (a) => {
          C.ensureCopilotState(a).mutedUntil = 0;
        });
      }
      if (clearRgMute && RG && handle && acct && acct.replyGuard && acct.replyGuard.mutedUntil > 0) {
        acct = await S.update(handle, (a) => {
          RG.ensureReplyGuardState(a).mutedUntil = 0;
        });
      }
      ui.showSettings = false;
      ui.settingsTab = 'general';
      formulaFailUntil.clear();
      syncMount();
      syncFeedWriteButtons();
      syncFeedVelocityBadges();
      if (settings.copilotFeedBtn !== false || settings.feedVelocityBadge !== false) scheduleTimelineScan();
      scheduleTopFormulaCheck(600);
    } else if (act === 'clear') {
      if (!confirm(V.L('清空 X Growth Studio 在本机保存的所有数据？', 'Clear all X Growth Studio data stored on this device?'))) return;
      await S.clearAll();
      if (Log && typeof Log.clearLogs === 'function') await Log.clearLogs();
      settings = await S.loadSettings();
      acct = await S.load(handle);
      ui.showSettings = false;
      ui.settingsTab = 'general';
      ui.dismissOnboard = false;
      ui.dismissSpotlight = false;
      ui.celebrateModal = false;
      ui.exportNote = '';
      await syncOnboardingState();
    }
    render();
  }

  /* 拖动：按住标题栏（仅悬浮模式） */
  function onDragStart(ev) {
    if (ev.button !== 0) return;
    draggedSincePress = false;
    if (!isFloatingHost()) return;
    const head = ev.target.closest('[data-drag], .pill');
    if (!head || ev.target.closest('button[data-act]:not(.pill)')) return;
    const sx = ev.clientX;
    const sy = ev.clientY;
    const size = measureFloatingSize();
    const r0 = parseFloat(host.style.right) || 0;
    const b0 = parseFloat(host.style.bottom) || 0;
    const move = (e) => {
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (!draggedSincePress) {
        if (Math.abs(dx) + Math.abs(dy) <= 3) return;
        draggedSincePress = true;
        hideTip();
      }
      const clamped = V.clampFloatingPos(
        { right: r0 - dx, bottom: b0 - dy },
        size,
        { width: window.innerWidth, height: window.innerHeight },
        8
      );
      host.style.right = clamped.right + 'px';
      host.style.bottom = clamped.bottom + 'px';
    };
    const finish = () => {
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', finish, true);
      window.removeEventListener('blur', finish);
      if (!draggedSincePress) return;
      const pos = { right: parseFloat(host.style.right), bottom: parseFloat(host.style.bottom) };
      if (settings) settings = Object.assign({}, settings, { pos });
      positionSave = positionSave.then(async () => {
        settings = await S.saveSettings({ pos });
      }).catch(() => {});
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', finish, true);
    window.addEventListener('blur', finish);
  }

  /* 其他标签页或本页写入存储后同步刷新 */
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    const modelChanged = changes.xgsModelKey || changes.xgsXaiKey || changes.xguruGlmKey || changes.xgsGlmVerified;
    if (changes.settings || modelChanged) {
      const next = changes.settings ? changes.settings.newValue || {} : settings;
      const keys = ['xaiModel', 'aiProvider', 'aiModel', 'aiBaseUrl', 'threadDrafts'];
      if (modelChanged || keys.some(k => settings && settings[k] !== next[k])) {
        modelRevision++;
        threadBatches.clear();
        scheduleTimelineScan();
      }
    }
    if (changes.settings) {
      settings = Object.assign({}, S.DEFAULT_SETTINGS, changes.settings.newValue || {});
      syncFeedWriteButtons();
      syncFeedVelocityBadges();
      if (settings.copilotFeedBtn !== false || settings.feedVelocityBadge !== false) scheduleTimelineScan();
    }
    if (handle && changes['acct:' + handle.toLowerCase()]) {
      acct = changes['acct:' + handle.toLowerCase()].newValue || S.emptyAccount(handle);
      await syncOnboardingState();
    }
    if (!document.hidden) renderSoon();
  });

  /* 时间相关文字（"N 分钟前"）每分钟刷新；每 30 秒检查一次自动同步 */
  setInterval(renderSoon, 60000);
  setInterval(() => {
    checkAutoSync();
    checkRadarAutoSync();
    checkBenchmarkAutoSync();
    checkReplyGuardAutoScan();
  }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      renderSoon();
      checkAutoSync();
      checkRadarAutoSync();
      checkBenchmarkAutoSync();
      checkReplyGuardAutoScan();
      scheduleTopFormulaCheck(800);
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      hideTip();
      hideVelocityPopover(true);
    }
    if (ev.key === 'Escape' && ui.replyGuard && ui.replyGuard.settingsModalOpen) {
      closeReplyGuardSettingsModal();
      return;
    }
    if (ev.key === 'Escape' && ui.replyGuard && ui.replyGuard.modalOpen) {
      closeReplyGuardModal();
      return;
    }
    if (ev.key === 'Escape' && ui.replyGuard && ui.replyGuard.peekOpen) {
      ui.replyGuard.peekOpen = false;
      ui.replyGuard.muteMenuOpen = false;
      renderCopilotPortal();
      return;
    }
    if (ev.key === 'Escape' && ui.copilot && ui.copilot.open) {
      ui.copilot.open = false;
      renderSoon();
      return;
    }
    if (ev.key === 'Escape' && ui.exposureModal) {
      closeExposureModal();
    } else if (ev.key === 'Escape' && ui.showSettings) {
      ui.showSettings = false;
      ui.settingsTab = 'general';
      ui.exportNote = '';
      renderSoon();
    } else if (ev.key === 'Escape' && ui.celebrateModal) {
      ui.celebrateModal = false;
      if (handle && acct) {
        acct.onboardCelebrated = true;
        acct.onboardHomeHintPending = true;
        S.update(handle, (a) => {
          a.onboardCelebrated = true;
          a.onboardHomeHintPending = true;
        }).then((updated) => { acct = updated; });
      }
      syncMount();
      renderSoon();
    } else if (ev.key === 'Escape' && ui.onboardModal) {
      ui.dismissOnboard = true;
      ui.onboardModal = false;
      syncMount();
      renderSoon();
    } else if (ev.key === 'Escape' && activeSpotlightStep) {
      dismissSpotlight();
    }
  });

  window.addEventListener('resize', () => {
    hideTip();
    hideVelocityPopover(true);
    if (host) syncMount();
    if (isEmbedded) applyEmbedMetrics();
    else if (isFloatingHost()) applyPos();
    scheduleCopilotPos();
    scheduleSpotlight();
  });
  window.addEventListener('scroll', () => {
    hideTip();
    hideVelocityPopover(true);
    scheduleCopilotPos();
    scheduleSpotlight();
  }, true);

  document.addEventListener('DOMContentLoaded', () => {
    scheduleTimelineScan();
    if (handle && acct && settings) render();
  });
  window.addEventListener('load', () => {
    scheduleTimelineScan();
    if (handle && acct && settings) render();
  });

  /* ---------- 信息流推文流速徽章与悬停仪表盘 ---------- */
  const FEED_VEL_STYLE_ID = 'xguru-feed-vel-style';
  const FEED_VEL_CSS = `
    .xguru-vel-badge {
      position: relative; z-index: 1;
      margin-left: auto; margin-right: 4px; flex: 0 0 auto; align-self: center;
      display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 2px 7px 2px 6px;
      border-radius: 999px; border: 0; box-shadow: none;
      background: rgba(22, 163, 74, 0.25); color: #0f6b32;
      font-family: inherit;
      font-size: 12px; font-weight: 700; line-height: 16px; white-space: nowrap; font-variant-numeric: tabular-nums;
      cursor: pointer; box-sizing: border-box;
      transition: transform .15s ease, filter .15s ease;
    }
    .xguru-vel-badge + [data-xguru-write-btn] { margin-left: 2px !important; }
    .xguru-vel-badge.xguru-in-quoted { margin-left: auto; margin-right: 0; }
    .xguru-vel-badge .xguru-vel-ic {
      display: block; flex: none; width: 16px; height: 14px; overflow: visible;
      transition: transform .18s cubic-bezier(.22,1,.36,1);
    }
    .xguru-vel-badge:hover { transform: translateY(-1px); filter: brightness(1.06); }
    .xguru-vel-badge:hover .xguru-vel-ic { transform: scale(1.12) rotate(-4deg); }
    .xguru-vel-badge.t-sprout {
      color: #0f6b32; background: rgba(22, 163, 74, 0.25);
    }
    .xguru-vel-badge.t-surging {
      color: #c2410c; background: rgba(234, 88, 12, 0.25);
    }
    .xguru-vel-badge.t-viral {
      color: #b91c1c; background: rgba(220, 38, 38, 0.25);
    }
    .xguru-vel-badge.t-viral .xguru-vm-star,
    .xguru-vel-badge.t-viral .xguru-vm-star2 {
      transform-box: fill-box; transform-origin: center;
      animation: xguru-vel-twinkle 1.6s ease-in-out infinite;
    }
    .xguru-vel-badge.t-surging .xguru-vm-bolt {
      transform-box: fill-box; transform-origin: center;
      animation: xguru-vel-twinkle 1.8s ease-in-out infinite;
    }
    .xguru-vel-badge.t-surging .xguru-vm-jet {
      transform-box: fill-box; transform-origin: 85% 15%;
      animation: xguru-vel-flicker 1.1s ease-in-out infinite;
    }
    .xguru-vel-badge.t-viral .xguru-vm-flame {
      transform-box: fill-box; transform-origin: 50% 90%;
      animation: xguru-vel-flicker 1.2s ease-in-out infinite;
    }
    @keyframes xguru-vel-twinkle {
      0%, 100% { transform: scale(.9) rotate(0deg); opacity: .78; }
      50% { transform: scale(1.16) rotate(10deg); opacity: 1; }
    }
    @keyframes xguru-vel-flicker {
      0%, 100% { transform: scaleY(1) rotate(-2deg); }
      50% { transform: scaleY(1.1) rotate(2deg); }
    }
    @media (prefers-reduced-motion: reduce) {
      .xguru-vel-badge, .xguru-vel-badge * { animation: none !important; transition: none !important; }
    }
  `;

  const VEL_POPOVER_CSS = `
    :host { all: initial; }
    .xguru-vp-wrap {
      --bg: #ffffff; --fg: #0f1419; --mute: #536471; --line: #eff3f4; --soft: #f7f9f9;
      --blue: #1d9bf0; --gold: #f5b301; --ok: #00ba7c;
      font: 12.5px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif;
      color: var(--fg);
    }
    .xguru-vp-wrap.dark { --bg: #16181c; --fg: #e7e9ea; --mute: #8b98a5; --line: #2f3336; --soft: #202327; }
    .xguru-vp-card {
      width: 274px; padding: 12px; border-radius: 14px; box-sizing: border-box;
      background: var(--bg); color: var(--fg);
      border: 1px solid var(--line);
      box-shadow: 0 12px 32px rgba(0,0,0,.20), 0 0 0 1px rgba(0,0,0,.04);
      animation: vp-in .14s cubic-bezier(.2,.8,.2,1);
    }
    .xguru-vp-wrap.dark .xguru-vp-card { box-shadow: 0 14px 36px rgba(0,0,0,.55); }
    @keyframes vp-in { from { opacity: 0; transform: translateY(-3px) scale(.98); } to { opacity: 1; transform: none; } }
    .xguru-vp-head { display: flex; align-items: center; gap: 9px; margin-bottom: 10px; }
    .xguru-vp-mascot {
      width: 38px; height: 34px; border-radius: 10px; flex: none;
      display: inline-flex; align-items: center; justify-content: center;
      background: var(--soft); border: 0;
    }
    .xguru-vp-mascot .xguru-vel-ic { width: 30px; height: 27px; display: block; overflow: visible; }
    .xguru-vp-card.t-sprout .xguru-vp-mascot { background: rgba(22, 163, 74, 0.25); }
    .xguru-vp-card.t-surging .xguru-vp-mascot { background: rgba(234, 88, 12, 0.25); }
    .xguru-vp-card.t-viral .xguru-vp-mascot { background: rgba(220, 38, 38, 0.25); }
    .xguru-vp-main { flex: 1; min-width: 0; }
    .xguru-vp-vel-row { display: flex; align-items: center; gap: 6px; }
    .xguru-vp-vel { font-size: 18px; font-weight: 800; letter-spacing: -.3px; font-variant-numeric: tabular-nums; }
    .xguru-vp-tier {
      font-size: 10.5px; font-weight: 700; padding: 1px 7px; border-radius: 999px; border: 0;
      background: var(--soft); color: var(--mute);
    }
    .xguru-vp-card.t-sprout .xguru-vp-tier { background: rgba(22, 163, 74, 0.25); color: #0f6b32; }
    .xguru-vp-card.t-surging .xguru-vp-tier { background: rgba(234, 88, 12, 0.25); color: #c2410c; }
    .xguru-vp-card.t-viral .xguru-vp-tier { background: rgba(220, 38, 38, 0.25); color: #b91c1c; }
    .xguru-vp-mood { font-size: 11.5px; color: var(--mute); margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .xguru-vp-score-card {
      padding: 8px 9px; border-radius: 10px; background: var(--soft); border: 1px solid var(--line); margin-bottom: 9px;
    }
    .xguru-vp-score-top { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; margin-bottom: 5px; }
    .xguru-vp-score-top span { color: var(--mute); font-weight: 600; }
    .xguru-vp-score-top b { font-weight: 800; font-variant-numeric: tabular-nums; color: var(--fg); }
    .xguru-vp-bar { height: 5px; border-radius: 999px; background: rgba(15, 20, 25, .07); overflow: hidden; }
    .xguru-vp-wrap.dark .xguru-vp-bar { background: rgba(255, 255, 255, .1); }
    .xguru-vp-bar i { display: block; height: 100%; border-radius: 999px; background: var(--blue); }
    .xguru-vp-card.t-sprout .xguru-vp-bar i { background: linear-gradient(90deg, #34d399, #00ba7c); }
    .xguru-vp-card.t-surging .xguru-vp-bar i { background: linear-gradient(90deg, #fbbf24, #f97316); }
    .xguru-vp-card.t-viral .xguru-vp-bar i { background: linear-gradient(90deg, #fb923c, #f4212e); }
    .xguru-vp-attr { margin-top: 6px; font-size: 11px; font-weight: 600; color: var(--blue); }
    .xguru-vp-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; margin-bottom: 10px; }
    .xguru-vp-cell {
      padding: 5px 6px; border-radius: 8px; background: var(--soft); border: 1px solid var(--line);
      display: flex; flex-direction: column; gap: 1px; min-width: 0;
    }
    .xguru-vp-k { font-size: 10px; color: var(--mute); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .xguru-vp-v { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--fg); }
    .xguru-vp-foot {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding-top: 8px; border-top: 1px solid var(--line);
    }
    .xguru-vp-time-wrap {
      position: relative; min-width: 0; max-width: 100%; display: inline-flex; align-items: center;
    }
    .xguru-vp-time {
      font-size: 10.5px; color: var(--mute); min-width: 0; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; font-variant-numeric: tabular-nums;
    }
    .xguru-vp-time-wrap.is-rel { cursor: default; }
    .xguru-vp-time-wrap.is-rel .xguru-vp-time {
      border-bottom: 1px dashed rgba(83, 100, 113, .45); transition: color .12s ease, border-color .12s ease;
    }
    .xguru-vp-wrap.dark .xguru-vp-time-wrap.is-rel .xguru-vp-time { border-bottom-color: rgba(139, 152, 165, .45); }
    .xguru-vp-time-wrap.is-rel:hover .xguru-vp-time { color: var(--fg); border-bottom-color: currentColor; }
    .xguru-vp-time-wrap[data-tip]::after {
      content: attr(data-tip); position: absolute; left: 0; bottom: calc(100% + 6px);
      padding: 4px 8px; border-radius: 7px; background: #0f1419; color: #fff;
      font-size: 10.5px; font-weight: 600; line-height: 1.3; white-space: nowrap;
      font-variant-numeric: tabular-nums; box-shadow: 0 6px 16px rgba(0, 0, 0, .24);
      opacity: 0; transform: translateY(3px); pointer-events: none; z-index: 4;
      transition: opacity .12s ease, transform .12s ease;
    }
    .xguru-vp-wrap.dark .xguru-vp-time-wrap[data-tip]::after {
      background: #2f3336; color: #e7e9ea; box-shadow: 0 8px 20px rgba(0, 0, 0, .48);
    }
    .xguru-vp-time-wrap[data-tip]:hover::after { opacity: 1; transform: translateY(0); }
    .xguru-vp-btn {
      flex: none; height: 26px; padding: 0 10px; border-radius: 999px; border: 0;
      background: var(--blue); color: #fff; font: inherit; font-size: 11.5px; font-weight: 700;
      cursor: pointer; white-space: nowrap; transition: background-color .15s ease, transform .1s ease;
    }
    .xguru-vp-btn:hover { background: #1a8cd8; }
    .xguru-vp-btn:active { transform: scale(.96); }
  `;

  function ensureFeedVelStyle() {
    if (!document || document.getElementById(FEED_VEL_STYLE_ID)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const st = document.createElement('style');
    st.id = FEED_VEL_STYLE_ID;
    st.textContent = FEED_VEL_CSS;
    parent.appendChild(st);
  }

  const badgeMetaMap = new WeakMap();
  let velPopoverHost = null;
  let velPopoverShadow = null;
  let velPopoverWrap = null;
  let velActiveBadge = null;
  let velActivePayload = null;
  let velHideTimer = 0;

  function ensureVelocityPopover() {
    if (velPopoverWrap) return velPopoverWrap;
    if (!document || !document.body) return null;
    velPopoverHost = document.createElement('div');
    velPopoverHost.id = 'xguru-vel-popover';
    velPopoverHost.style.cssText = 'all:initial;position:fixed;left:0;top:0;z-index:2147483350;display:none;pointer-events:auto;';
    velPopoverShadow = velPopoverHost.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = VEL_POPOVER_CSS;
    velPopoverShadow.appendChild(st);
    velPopoverWrap = document.createElement('div');
    velPopoverWrap.className = 'xguru-vp-wrap';
    velPopoverShadow.appendChild(velPopoverWrap);
    velPopoverHost.addEventListener('mouseenter', () => {
      clearTimeout(velHideTimer);
    });
    velPopoverHost.addEventListener('mouseleave', () => {
      scheduleHideVelocityPopover(140);
    });
    velPopoverShadow.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest && ev.target.closest('[data-act="vel-breakdown"]');
      if (!btn || !velActivePayload) return;
      ev.preventDefault();
      ev.stopPropagation();
      const payload = velActivePayload;
      hideVelocityPopover(true);
      const containerSrc = (!payload.target || !payload.target.isQuoted) && C && typeof C.extractTweetFromContainer === 'function'
        ? C.extractTweetFromContainer(payload.target, acct)
        : null;
      let domQuotedText = '';
      if (payload.target && payload.target.isQuoted && payload.target.tweetContainer && payload.target.tweetContainer.querySelector) {
        const qtNode = payload.target.tweetContainer.querySelector('[data-testid="tweetText"]');
        domQuotedText = qtNode ? String(qtNode.textContent || '').trim() : '';
      }
      const mergedSrc = Object.assign(
        { sourceType: 'timeline' },
        containerSrc || {},
        payload.tweet || {},
        {
          id: (payload.tweet && payload.tweet.id) || (containerSrc && containerSrc.id) || (payload.target && payload.target.linkInfo && payload.target.linkInfo.id) || '',
          text: (payload.tweet && payload.tweet.text) || (containerSrc && containerSrc.text) || domQuotedText || '',
          translatedText: (payload.tweet && payload.tweet.translatedText) || (containerSrc && containerSrc.translatedText) || '',
          translatedLang: (payload.tweet && payload.tweet.translatedLang) || (containerSrc && containerSrc.translatedLang) || '',
          authorHandle: (payload.tweet && payload.tweet.authorHandle) || (containerSrc && containerSrc.authorHandle) || (payload.target && payload.target.linkInfo && payload.target.linkInfo.authorHandle) || '',
          authorName: (payload.tweet && payload.tweet.authorName) || (containerSrc && containerSrc.authorName) || '',
          sourceType: 'timeline',
        }
      );
      openBreakdownForSource(mergedSrc, payload.insight);
    });
    document.body.appendChild(velPopoverHost);
    return velPopoverWrap;
  }

  function hideVelocityPopover(immediate) {
    clearTimeout(velHideTimer);
    if (!velPopoverHost) return;
    if (immediate) {
      velPopoverHost.style.display = 'none';
      velActiveBadge = null;
      velActivePayload = null;
    } else {
      scheduleHideVelocityPopover(140);
    }
  }

  function scheduleHideVelocityPopover(delayMs) {
    clearTimeout(velHideTimer);
    velHideTimer = setTimeout(() => {
      if (velPopoverHost) velPopoverHost.style.display = 'none';
      velActiveBadge = null;
      velActivePayload = null;
    }, Number.isFinite(delayMs) ? delayMs : 160);
  }

  function showVelocityPopover(badgeEl) {
    if (!badgeEl || !badgeEl.isConnected || !V || typeof V.renderVelocityPopover !== 'function') return;
    const payload = badgeMetaMap.get(badgeEl);
    if (!payload) return;
    clearTimeout(velHideTimer);
    const wrap = ensureVelocityPopover();
    if (!wrap || !velPopoverHost) return;
    const lang = settings ? V.resolveLang(settings.lang) : 'zh';
    const createdAt = Number((payload.insight && payload.insight.createdAt) || (payload.tweet && payload.tweet.createdAt)) || 0;
    const liveInsight = createdAt > 0
      ? Object.assign({}, payload.insight || {}, { ageMs: Math.max(0, Date.now() - createdAt) })
      : payload.insight;
    wrap.className = 'xguru-vp-wrap' + (isDark() ? ' dark' : '');
    wrap.innerHTML = V.renderVelocityPopover(payload.tweet, liveInsight, lang, currentTz());
    velActiveBadge = badgeEl;
    velActivePayload = payload;
    velPopoverHost.style.display = 'block';
    velPopoverHost.style.visibility = 'hidden';
    const rect = badgeEl.getBoundingClientRect();
    const card = wrap.firstElementChild;
    const cardW = (card && card.offsetWidth) || 274;
    const cardH = (card && card.offsetHeight) || 220;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Math.round(rect.left + rect.width / 2 - cardW / 2);
    left = Math.max(8, Math.min(vw - cardW - 8, left));
    let top = Math.round(rect.bottom + 8);
    if (top + cardH > vh - 8 && rect.top - cardH - 8 >= 8) {
      top = Math.round(rect.top - cardH - 8);
    }
    velPopoverHost.style.left = `${left}px`;
    velPopoverHost.style.top = `${top}px`;
    velPopoverHost.style.visibility = 'visible';
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', (ev) => {
      if (!velPopoverHost || velPopoverHost.style.display === 'none') return;
      const t = ev.target;
      if (t === velPopoverHost || (t && t.closest && t.closest('[data-xguru-vel-badge]'))) return;
      hideVelocityPopover(true);
    }, true);
  }

  function resolveFeedMetricsForTarget(target, now) {
    let tid = String((target && target.linkInfo && target.linkInfo.id) || '').trim();
    let cached = tid ? feedMetricsCache.get(tid) : null;
    if (!cached && target && target.isQuoted && target.parentTweetId) {
      const pKey = String(target.parentTweetId);
      const parentMetrics = feedMetricsCache.get(pKey);
      const parentMeta = tweetMetaCache.get(pKey);
      const quotedId = String((parentMetrics && parentMetrics.quotedStatusId) || (parentMeta && parentMeta.quotedStatusId) || '').trim();
      if (quotedId) {
        tid = quotedId;
        cached = feedMetricsCache.get(quotedId) || null;
      }
    }
    const dom = R && typeof R.extractDomTweetMetrics === 'function' ? R.extractDomTweetMetrics(target, now) : null;
    if (cached && dom) {
      return Object.assign({}, cached, {
        views: Math.max(cached.views || 0, dom.views || 0),
        likes: Math.max(cached.likes || 0, dom.likes || 0),
        retweets: Math.max(cached.retweets || 0, dom.retweets || 0),
        replies: Math.max(cached.replies || 0, dom.replies || 0),
        bookmarks: Math.max(cached.bookmarks || 0, dom.bookmarks || 0),
      });
    }
    if (cached) return cached;
    if (dom) {
      const containerSrc = (!target || !target.isQuoted) && C && typeof C.extractTweetFromContainer === 'function'
        ? C.extractTweetFromContainer(target, acct)
        : null;
      return Object.assign({}, containerSrc || {}, dom);
    }
    return null;
  }

  function syncFeedVelocityBadges() {
    if (!document || !document.documentElement) return;
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    if (settings && settings.feedVelocityBadge === false) {
      document.querySelectorAll('[data-xguru-vel-badge]').forEach((el) => el.remove());
      hideVelocityPopover(true);
    }
  }

  function findOwnVelocityBadge(target) {
    if (!target) return null;
    if (target.insertParent && target.insertParent.children) {
      for (const ch of target.insertParent.children) {
        if (ch && ch.getAttribute && ch.getAttribute('data-xguru-vel-badge') === '1') return ch;
      }
    }
    if (target.headerRow && target.headerRow.querySelectorAll) {
      for (const b of target.headerRow.querySelectorAll('[data-xguru-vel-badge]')) {
        if (target.isQuoted) return b;
        if (!(C && typeof C.isInsideQuotedCard === 'function' && C.isInsideQuotedCard(b, target.tweetContainer))) {
          return b;
        }
      }
    }
    return null;
  }

  function injectFeedVelocityBadges(targets) {
    if (!document || !document.body || !R || typeof R.buildVelocityInsight !== 'function') return;
    if (settings && settings.feedVelocityBadge === false) {
      document.querySelectorAll('[data-xguru-vel-badge]').forEach((el) => el.remove());
      hideVelocityPopover(true);
      return;
    }
    if (/^\/(i\/account_analytics|i\/jf\/|settings\/|messages)/.test(location.pathname)) return;
    ensureFeedVelStyle();
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    const lang = settings ? V.resolveLang(settings.lang) : 'zh';
    const now = Date.now();
    for (const target of targets || []) {
      if (!target || !target.insertParent) continue;
      const metrics = resolveFeedMetricsForTarget(target, now);
      const existingBadge = findOwnVelocityBadge(target);
      if (!metrics || !metrics.views || !metrics.createdAt) {
        if (existingBadge) existingBadge.remove();
        continue;
      }
      const insight = R.buildVelocityInsight(metrics, now, lang);
      const velKey = `${insight.tier}|${insight.velocityLabel}|${lang}`;
      let badge = existingBadge;
      if (!badge) {
        badge = document.createElement('button');
        badge.type = 'button';
        badge.setAttribute('data-xguru-vel-badge', '1');
        badge.addEventListener('mouseenter', (ev) => {
          if (target.isQuoted) ev.stopPropagation();
          showVelocityPopover(badge);
        });
        badge.addEventListener('mouseleave', () => scheduleHideVelocityPopover(180));
        badge.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (velActiveBadge === badge && velPopoverHost && velPopoverHost.style.display === 'block') {
            hideVelocityPopover(true);
          } else {
            showVelocityPopover(badge);
          }
        });
        const writeBtn = target.insertParent.querySelector('[data-xguru-write-btn]');
        target.insertParent.insertBefore(badge, writeBtn || target.insertBefore || null);
      }
      badge.className = `xguru-vel-badge t-${insight.tier}`
        + (target.insertMode === 'prependRight' ? ' xguru-in-right' : '')
        + (target.isQuoted ? ' xguru-in-quoted' : '');
      badge.setAttribute('aria-label', `${insight.velocityLabel} · ${insight.score}/100`);
      if (badge.dataset.xguruVelKey !== velKey) {
        badge.dataset.xguruVelKey = velKey;
        badge.innerHTML = V.renderVelocityBadgeInner(insight);
      }
      badgeMetaMap.set(badge, { tweet: metrics, insight, target });
      if (velActiveBadge === badge && velPopoverHost && velPopoverHost.style.display === 'block') {
        velActivePayload = { tweet: metrics, insight, target };
      }
    }
  }

  /* ---------- 信息流推文旁「帮我写稿 / 帮我评价」小精灵入口 ---------- */
  const FEED_BTN_STYLE_ID = 'xguru-feed-btn-style';
  const FEED_BTN_CSS = `
    .xguru-feed-write-btn {
      position: relative; z-index: 1;
      margin-left: auto; margin-right: 6px; flex: 0 0 auto; align-self: center;
      display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 5px;
      border-radius: 999px; border: 0;
      background: transparent; color: #536471;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
      font-size: 12px; font-weight: 700; line-height: 1; white-space: nowrap;
      cursor: pointer; box-sizing: border-box;
      transition: background-color .15s ease, color .15s ease, transform .1s ease;
    }
    .xguru-feed-write-btn.xguru-in-right { margin-left: auto; margin-right: 6px; }
    .xguru-feed-write-btn.xguru-inline-reply { margin-left: auto; margin-right: 8px; height: 32px; padding: 0 8px; font-size: 13px; }
    .xguru-feed-write-btn:hover { background: rgba(29,155,240,.10); color: #1d9bf0; }
    .xguru-feed-write-btn:active { transform: scale(.96); }
    .xguru-feed-mascot { display: block; flex: none; width: 22px; height: 20px; }
    html[data-xguru-theme="dark"] .xguru-feed-write-btn {
      background: transparent; border: 0; color: #8b98a5;
    }
    html[data-xguru-theme="dark"] .xguru-feed-write-btn:hover {
      background: rgba(29,155,240,.14); color: #5bc0ff;
    }
  `;

  // A single batch per discussion per page session, including failures.
  const threadBatches = new Map();
  let threadTimer = 0;
  let threadBusy = false;

  function threadKey() {
    const match = /^\/\w+\/status\/(\d+)\/?$/.exec(location.pathname);
    if (!match || !settings || !settings.threadDrafts || settings.copilotFeedBtn === false ||
        settings.aiProvider !== 'openai-compatible' || !settings.aiBaseUrl || !handle || !acct) return '';
    return handle.toLowerCase() + ':' + match[1];
  }

  function scheduleThreadDrafts(targets) {
    const key = threadKey();
    if (!key || threadBusy || threadTimer || threadBatches.has(key) || document.hidden || !targets.length) return;
    // Let X finish rendering the first group of replies before paying for a batch.
    threadTimer = setTimeout(async () => {
      threadTimer = 0;
      if (key !== threadKey()) return scheduleTimelineScan();
      if (document.hidden || !acct.handle || acct.handle.toLowerCase() !== handle.toLowerCase() ||
          (detectHandle() || '').toLowerCase() !== handle.toLowerCase()) return;
      const postId = key.split(':')[1];
      const rendered = C.findFeedTweetTargets(document, window.getComputedStyle, { pathname: location.pathname });
      const ids = rendered.map(t => t.linkInfo && t.linkInfo.id);
      const comments = RG.threadCandidates(tweetMetaCache, postId, ids, acct, handle);
      if (!comments.length) return;
      const batch = new Map(comments.map(c => [c.id, { pending: true }]));
      threadBatches.set(key, batch);
      threadBusy = true;
      scheduleTimelineScan();
      try {
        const prompt = RG.threadPrompt(tweetMetaCache.get(postId), comments);
        const res = await callAiProvider(prompt, { providerId: 'openai-compatible', threadDraft: true });
        if (!res.ok) throw new Error(res.error);
        const items = RG.parseBatchReplyResponse(res.text, comments);
        if (!items.some(item => item.replyText) && !/^\s*\[\s*\]\s*$/.test(res.text)) {
          throw new Error(V.L('模型未返回有效的评论草稿', 'Invalid comment drafts'));
        }
        batch.clear();
        for (const item of items) {
          if (item.decision === 'reply') batch.set(item.id, { text: item.replyText });
        }
      } catch (err) {
        for (const c of comments) batch.set(c.id, { error: err.message || 'API error' });
      } finally {
        threadBusy = false;
        scheduleTimelineScan();
      }
    }, 1200);
  }

  function threadDraft(id) {
    const batch = id && threadBatches.get(threadKey());
    return batch && batch.get(id);
  }

  function feedBtnCopy(isReply) {
    return isReply
      ? {
          mode: 'reply',
          lbl: V.L('帮我评价', 'Reply'),
          aria: V.L('用蓝V小精灵帮我评价', 'Reply with X Growth Studio Copilot'),
        }
      : {
          mode: 'post',
          lbl: V.L('帮我写稿', 'Draft'),
          aria: V.L('用蓝V小精灵帮我写稿', 'Draft with X Growth Studio Copilot'),
        };
  }

  function ensureFeedBtnStyle() {
    if (!document || document.getElementById(FEED_BTN_STYLE_ID)) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const st = document.createElement('style');
    st.id = FEED_BTN_STYLE_ID;
    st.textContent = FEED_BTN_CSS;
    parent.appendChild(st);
  }

  function applyFeedBtnCopy(btn, isReply) {
    const draft = threadDraft(btn.dataset.threadId);
    const copy = feedBtnCopy(isReply || !!draft);
    if (draft) {
      copy.lbl = draft.pending ? V.L('起草中…', 'Drafting…') : draft.error ? V.L('起草失败', 'Draft failed') : V.L('查看草稿', 'Review draft');
      copy.aria = copy.lbl;
    }
    if (btn.dataset.xguruMode !== copy.mode) btn.dataset.xguruMode = copy.mode;
    const span = btn.querySelector('span');
    if (span && span.textContent !== copy.lbl) span.textContent = copy.lbl;
    if (btn.getAttribute('aria-label') !== copy.aria) btn.setAttribute('aria-label', copy.aria);
  }

  function syncFeedWriteButtons() {
    if (!document || !document.documentElement) return;
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    if (settings && settings.copilotFeedBtn === false) {
      document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => btn.remove());
      return;
    }
    if (settings) V.setLang(V.resolveLang(settings.lang));
    document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => {
      applyFeedBtnCopy(btn, btn.dataset.xguruMode === 'reply');
    });
  }

  function injectTweetWriteButtons(preTargets, preGetStyle) {
    if (!document || !document.body || !C || typeof C.findFeedTweetTargets !== 'function') return;
    if (settings && settings.copilotFeedBtn === false) {
      document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => btn.remove());
      return;
    }
    if (/^\/(i\/account_analytics|i\/jf\/|settings\/|messages)/.test(location.pathname)) return;
    ensureFeedBtnStyle();
    document.documentElement.dataset.xguruTheme = isDark() ? 'dark' : 'light';
    if (settings) V.setLang(V.resolveLang(settings.lang));
    const getStyle = preGetStyle || (typeof window.getComputedStyle === 'function' ? window.getComputedStyle : null);
    const targets = preTargets || C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname });
    scheduleThreadDrafts(targets);
    for (const target of targets) {
      const existingBtn = (target.headerRow && target.headerRow.querySelector('[data-xguru-write-btn]'))
        || (target.tweetContainer && target.tweetContainer.querySelector('[data-xguru-write-btn]'));
      const id = target.linkInfo && target.linkInfo.id || '';
      if (existingBtn && existingBtn.dataset.threadId !== id) existingBtn.remove();
      else if (existingBtn) {
        applyFeedBtnCopy(existingBtn, Boolean(target.isReply));
        continue;
      }
      const copy = feedBtnCopy(Boolean(target.isReply));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'xguru-feed-write-btn' + (target.insertMode === 'prependRight' ? ' xguru-in-right' : '');
      btn.setAttribute('data-xguru-write-btn', '1');
      btn.dataset.threadId = id;
      btn.dataset.xguruMode = copy.mode;
      btn.setAttribute('aria-label', copy.aria);
      btn.innerHTML = `${V.MASCOT_MINI_SVG || ''}<span>${V.esc(copy.lbl)}</span>`;
      applyFeedBtnCopy(btn, Boolean(target.isReply));
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const src = C.extractTweetFromContainer(target, acct);
        const draft = threadDraft(id);
        if (draft && (draft.pending || !src || src.id !== id)) return;
        if (!src) return;
        const isReply = btn.dataset.xguruMode === 'reply';
        if (isReply) {
          src.isReply = true;
          if (typeof C.extractThreadContextFromTargets === 'function') {
            src.threadContext = C.extractThreadContextFromTargets(target, targets, acct, { pathname: location.pathname });
          }
        }
        const tpl = isReply
          ? (settings && settings.copilotReplyTemplate)
          : (settings && settings.copilotTemplate);
        openCopilotForSource(src, tpl, {
          mode: isReply ? 'reply' : 'post',
          threadDraft: draft,
          replyTargetEl: target.tweetContainer,
        });
      });
      target.insertParent.insertBefore(btn, target.insertBefore || null);
    }
    injectInlineReplyButtons(targets, getStyle);
  }

  function injectInlineReplyButtons(feedTargets, getStyle) {
    if (!document || !document.body || !C || typeof C.findInlineReplyComposerTargets !== 'function') return;
    const inlineTargets = C.findInlineReplyComposerTargets(document, getStyle, { pathname: location.pathname });
    for (const it of inlineTargets) {
      const existing = it.composerContainer.querySelector('[data-xguru-inline-reply-btn]');
      if (existing) {
        applyFeedBtnCopy(existing, true);
        if (existing.parentElement !== it.insertParent || existing.nextSibling !== it.insertBefore) {
          it.insertParent.insertBefore(existing, it.insertBefore || null);
        }
        continue;
      }
      const copy = feedBtnCopy(true);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'xguru-feed-write-btn xguru-inline-reply';
      btn.setAttribute('data-xguru-write-btn', '1');
      btn.setAttribute('data-xguru-inline-reply-btn', '1');
      btn.dataset.xguruMode = copy.mode;
      btn.setAttribute('aria-label', copy.aria);
      btn.innerHTML = `${V.MASCOT_MINI_SVG || ''}<span>${V.esc(copy.lbl)}</span>`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const latestTargets = (typeof C.findFeedTweetTargets === 'function')
          ? C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname })
          : feedTargets;
        const focal = (latestTargets || []).find((t) => t.linkInfo && t.linkInfo.id === it.detailId) || null;
        const src = (focal && C.extractTweetFromContainer(focal, acct)) || {
          id: it.detailId,
          url: `https://x.com/${it.detailAuthor}/status/${it.detailId}`,
          authorHandle: it.detailAuthor,
          authorName: it.detailAuthor,
          text: '',
          sourceType: 'timeline',
          isReply: true,
          replyToHandles: [],
        };
        src.isReply = true;
        if (focal && typeof C.extractThreadContextFromTargets === 'function') {
          src.threadContext = C.extractThreadContextFromTargets(focal, latestTargets, acct, { pathname: location.pathname });
        }
        openCopilotForSource(src, settings && settings.copilotReplyTemplate, {
          mode: 'reply',
          replyTargetEl: focal ? focal.tweetContainer : null,
          inlineComposerEl: it.composerContainer,
        });
      });
      it.insertParent.insertBefore(btn, it.insertBefore || null);
    }
  }

  let timelineScanRaf = 0;
  let timelineObserver = null;
  function injectFeedDecorations() {
    if (!document || !document.body || !C || typeof C.findFeedTweetTargets !== 'function') return;
    const needWrite = !(settings && settings.copilotFeedBtn === false);
    const needVel = !(settings && settings.feedVelocityBadge === false);
    if (!needWrite) document.querySelectorAll('[data-xguru-write-btn]').forEach((btn) => btn.remove());
    if (!needVel) {
      document.querySelectorAll('[data-xguru-vel-badge]').forEach((el) => el.remove());
      hideVelocityPopover(true);
    }
    if (!needWrite && !needVel) return;
    if (/^\/(i\/account_analytics|i\/jf\/|settings\/|messages)/.test(location.pathname)) return;
    const getStyle = typeof window.getComputedStyle === 'function' ? window.getComputedStyle : null;
    const targets = C.findFeedTweetTargets(document, getStyle, { pathname: location.pathname });
    if (needVel) {
      const quotedTargets = typeof C.findQuotedTweetTargets === 'function'
        ? C.findQuotedTweetTargets(document, getStyle, targets)
        : [];
      injectFeedVelocityBadges(quotedTargets.length ? targets.concat(quotedTargets) : targets);
    }
    if (needWrite) injectTweetWriteButtons(targets, getStyle);
  }
  function scheduleTimelineScan() {
    if (timelineScanRaf) return;
    timelineScanRaf = requestAnimationFrame(() => {
      timelineScanRaf = 0;
      injectFeedDecorations();
    });
  }
  function startTimelineObserver() {
    if (timelineObserver || !document.documentElement) return;
    injectFeedDecorations();
    document.addEventListener('visibilitychange', scheduleTimelineScan);
    timelineObserver = new MutationObserver(() => {
      scheduleTimelineScan();
    });
    timelineObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  (async () => {
    logEvent('info', 'boot', { path: location.pathname });
    const s = await S.loadSettings();
    settings = s;
    ui.collapsed = !!settings.collapsed;
    if (settings.embedSidebar !== false) startMountObserver();
    const detected = detectHandle();
    if (detected) await setHandle(detected, false);

    checkAutoSync();
    watchAnalyticsPaywall();
    startTimelineObserver();
  })();
})();
