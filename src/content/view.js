/*
 * 浮层视图：buildModel（纯数据）+ render（HTML 字符串）。
 * 不直接操作 DOM，便于在 Node 里测试。
 */
(function (root) {
  'use strict';

  const E = (root.XP && root.XP.estimate) || (typeof require === 'function' ? require('../core/estimate.js') : null);
  const P = (root.XP && root.XP.parse) || (typeof require === 'function' ? require('../core/parse.js') : null);
  const R = (root.XP && root.XP.radar) || (typeof require === 'function' ? require('../core/radar.js') : null);
  const B = (root.XP && root.XP.benchmarks) || (typeof require === 'function' ? require('../core/benchmarks.js') : null);
  const C = (root.XP && root.XP.copilot) || (typeof require === 'function' ? require('../core/copilot.js') : null);
  const RG = (root.XP && root.XP.replyGuard) || (typeof require === 'function' ? require('../core/reply-guard.js') : null);
  const AB = (root.XP && root.XP.aiBrain) || (typeof require === 'function' ? require('../core/ai-brain.js') : null);
  const portrait = root.XP?.ownerAvatar || (typeof require === 'function' ? require('./owner-avatar.js') : null);
  const TZ = (root.XP && root.XP.tz) || (typeof require === 'function' ? require('../core/tz.js') : null);

  /* ---------- 语言 ---------- */

  let LANG = 'zh';
  function detectPageLang() {
    if (typeof document !== 'undefined') {
      const docLang = document.documentElement && document.documentElement.lang;
      if (docLang) return String(docLang).trim();
    }
    return '';
  }
  /** setting: 'auto' | 'zh' | 'en'；auto 优先跟随当前页面语言，再兜底浏览器语言 */
  function resolveLang(setting) {
    if (setting === 'zh' || setting === 'en') return setting;
    const pageLang = detectPageLang();
    if (pageLang) return /^zh/i.test(pageLang) ? 'zh' : 'en';
    const nav = typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages[0]) || navigator.language || '' : 'zh';
    return /^zh/i.test(nav) ? 'zh' : 'en';
  }
  function setLang(lang) {
    LANG = lang === 'en' ? 'en' : 'zh';
  }
  const L = (zh, en) => (LANG === 'en' ? en : zh);
  const brandName = () => 'X Growth Studio';

  /* ---------- 格式化 ---------- */

  function fmtCount(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a < 10000) return Math.round(n).toLocaleString('en-US');
    // 万 / 亿 统一四舍五入保留一位小数
    if (LANG === 'en') {
      if (Math.round(a / 100) < 1e4) return (n / 1e3).toFixed(1) + 'K';
      if (Math.round(a / 1e5) < 1e4) return (n / 1e6).toFixed(1) + 'M';
      return (n / 1e9).toFixed(1) + 'B';
    }
    if (Math.round(a / 1e3) < 1e5) return (n / 1e4).toFixed(1) + '万';
    return (n / 1e8).toFixed(1) + '亿';
  }

  function fmtMoney(n, digits) {
    if (n == null || !Number.isFinite(n)) return '—';
    const d = digits == null ? 2 : digits;
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtDay(d) {
    if (!d) return '—';
    const [, m, day] = d.split('-');
    return `${String(m).padStart(2, '0')}.${String(day).padStart(2, '0')}`;
  }

  function fmtRange(a, b) {
    if (!a) return '—';
    if (!b || a === b) return fmtDay(a);
    return L(`${fmtDay(a)} ～ ${fmtDay(b)}`, `${fmtDay(a)} – ${fmtDay(b)}`);
  }

  function fmtAgo(ms, now) {
    if (!ms) return L('从未', 'never');
    const s = Math.max(0, (now - ms) / 1000);
    if (s < 90) return L('刚刚', 'just now');
    if (s < 3600) return L(`${Math.round(s / 60)} 分钟前`, `${Math.round(s / 60)}m ago`);
    if (s < 86400) return L(`${Math.round(s / 3600)} 小时前`, `${Math.round(s / 3600)}h ago`);
    return L(`${Math.round(s / 86400)} 天前`, `${Math.round(s / 86400)}d ago`);
  }

  function fmtPct(x) {
    return x == null ? '—' : `${Math.round(x * 100)}%`;
  }

  let CUR_TZ = 'Asia/Shanghai';
  function resolveTimezone(setting, lang) {
    const resolvedLang = lang || LANG;
    if (TZ && typeof TZ.resolveTimezone === 'function') {
      return TZ.resolveTimezone(setting, { lang: resolvedLang });
    }
    return resolvedLang === 'en' ? 'America/New_York' : 'Asia/Shanghai';
  }
  function setTimezone(tz) {
    CUR_TZ = (tz && TZ && typeof TZ.isValidTimezone === 'function' && TZ.isValidTimezone(tz)) ? tz : resolveTimezone('auto', LANG);
  }
  function getTimezone() {
    return CUR_TZ;
  }

  function fmtTimeHM(ms, now, tz) {
    if (!ms || !Number.isFinite(ms)) return '—';
    const zone = tz || CUR_TZ;
    const hm = TZ && typeof TZ.fmtHM === 'function'
      ? TZ.fmtHM(ms, zone)
      : (() => {
        const d = new Date(ms);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      })();
    if (!now || !Number.isFinite(now)) return hm;
    const dayStr = todayStr(ms, zone);
    const curStr = todayStr(now, zone);
    if (dayStr === curStr) return hm;
    if (E.diffDays(dayStr, curStr) === 1) return L(`昨天 ${hm}`, `yesterday ${hm}`);
    return `${fmtDay(dayStr)} ${hm}`;
  }

  function fmtMuteUntil(ms, now, tz) {
    if (!ms || !Number.isFinite(ms)) return '';
    const zone = tz || CUR_TZ;
    const hm = TZ && typeof TZ.fmtHM === 'function'
      ? TZ.fmtHM(ms, zone)
      : (() => {
        const d = new Date(ms);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      })();
    if (!now || !Number.isFinite(now)) return hm;
    const dayStr = todayStr(ms, zone);
    const curStr = todayStr(now, zone);
    if (dayStr === curStr) return L(`今天 ${hm}`, `today ${hm}`);
    if (E.diffDays(curStr, dayStr) === 1) return L(`明天 ${hm}`, `tomorrow ${hm}`);
    return `${fmtDay(dayStr)} ${hm}`;
  }

  function fmtHour(ms, tz) {
    if (!ms || !Number.isFinite(ms)) return '—';
    const zone = tz || CUR_TZ;
    if (TZ && typeof TZ.fmtHour === 'function') return TZ.fmtHour(ms, zone);
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:00`;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function todayStr(now, tz) {
    const zone = tz || CUR_TZ;
    if (TZ && typeof TZ.dayKey === 'function') return TZ.dayKey(now, zone);
    const d = new Date(now);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function mapExposureItem(acctHandle, entry, tz) {
    const p = entry.post || {};
    const chars = [...String(p.text || '')];
    const zone = tz || CUR_TZ;
    return {
      id: p.id,
      kind: p.kind || 'post',
      url: `https://x.com/${encodeURIComponent(acctHandle)}/${p.kind === 'article' && p.articleId && p.articleId === p.id ? 'article' : 'status'}/${p.id}`,
      text: chars.slice(0, 72).join('') + (chars.length > 72 ? '…' : ''),
      impressions: Number(p.impressions) || 0,
      delta: Number(entry.delta) || 0,
      rate: E.rate(p),
      bookmarks: Number(p.bookmarks) || 0,
      media: p.media || 'none',
      createdAt: p.createdAt,
      createdDay: Number.isFinite(p.createdAt) ? todayStr(p.createdAt, zone) : null,
      isNewToday: !!entry.isNewToday,
      isOlder: !!entry.isOlder,
    };
  }

  /* ---------- 视图模型 ---------- */

  function buildModel(acct, settings, now) {
    setLang(resolveLang(settings && settings.lang));
    const tz = resolveTimezone(settings && settings.timezone, LANG);
    setTimezone(tz);
    const m = { handle: acct.handle, now, settings, tz };
    const daily = acct.daily || {};
    const hasOverview = Object.keys(daily).length > 0;
    const ocr = acct.ocr;
    m.hasOverview = hasOverview;
    m.hasOcr = !!(ocr && ocr.status && ocr.status !== 'unknown');
    m.dataTo = E.lastDay(daily);
    m.updated = acct.updated || {};

    const status = ocr && ocr.status ? ocr.status : 'unknown';
    m.status = status;
    m.isEnrolled = status === 'enrolled';
    m.showThresholdProgress = status === 'not_eligible' || status === 'eligible' || status === 'pending' || status === 'paused';

    // 门槛：优先用收益页上显示的数字，其次用本地参考目标
    const DEFAULT_IMPRESSION_TARGET = settings.impressionTarget || 500000;
    const DEFAULT_FOLLOWER_TARGET = settings.followerTarget || 500;
    const prog = P.classifyProgress(ocr && ocr.progress);
    const impTarget = prog.impressions ? prog.impressions.target : DEFAULT_IMPRESSION_TARGET;
    const folTarget = prog.followers ? prog.followers.target : DEFAULT_FOLLOWER_TARGET;
    const r90 = E.rolling90(daily, 'impV');
    const t7 = E.trend7(daily, 'impV');
    const impCur = prog.impressions ? prog.impressions.current : r90 ? r90.value : null;
    const folCur = prog.followers ? prog.followers.current : acct.verifiedFollowers;
    m.followers = acct.followers != null && Number.isFinite(Number(acct.followers)) ? Number(acct.followers) : null;
    m.verifiedFollowers = folCur != null && Number.isFinite(Number(folCur)) ? Number(folCur) : null;

    m.progress = {
      impressions: {
        current: impCur,
        target: impTarget,
        pct: impCur != null && impTarget ? Math.min(1, impCur / impTarget) : null,
        source: prog.impressions ? 'page' : 'settings',
        coveredDays: r90 ? r90.coveredDays : 0,
      },
      followers: {
        current: folCur,
        target: folTarget,
        pct: folCur != null && folTarget ? Math.min(1, folCur / folTarget) : null,
        source: prog.followers ? 'page' : 'settings',
      },
      eta: hasOverview && impTarget ? E.etaDays(daily, impTarget) : null,
    };
    m.trend = t7;
    m.trendTotal = E.trend7(daily, 'imp');

    if (status === 'enrolled') {
      const e = ocr ? E.earnings(daily, ocr) : { total: null, last: null, next: null, calib: { samples: [], rpm: null }, nextEst: null, accrual: null };
      m.earnings = e;
      m.daysToNext = e.next ? E.diffDays(todayStr(now, tz), e.next) : null;
    }

    // 爆款榜
    const posts = acct.posts || [];
    m.hasPosts = posts.length > 0;
    m.hasContentSynced = m.hasPosts || !!(acct.updated && acct.updated.content > 0);
    const tp = E.topPosts(posts, { kind: settings.tab, rangeDays: settings.range, sortBy: settings.sortBy, now, limit: 5 });
    m.poolCount = tp.pool.length;
    m.top = tp.top.map((p) => ({
      id: p.id,
      kind: p.kind,
      url: `https://x.com/${encodeURIComponent(acct.handle)}/${p.kind === 'article' && p.articleId && p.articleId === p.id ? 'article' : 'status'}/${p.id}`,
      text: [...p.text].slice(0, 40).join('') + ([...p.text].length > 40 ? '…' : ''),
      fullText: p.text,
      title: p.title || '',
      impressions: p.impressions,
      rate: E.rate(p),
      likes: p.likes,
      bookmarks: p.bookmarks,
      media: p.media,
      createdAt: p.createdAt,
    }));
    m.insights = E.insights(tp.top, tp.pool, posts, settings.range, now, LANG, tz);
    m.topFormulaKey = C && typeof C.topFormulaSliceKey === 'function'
      ? C.topFormulaSliceKey({ kind: settings.tab, rangeDays: settings.range, sortBy: settings.sortBy, lang: LANG })
      : `${settings.tab || 'post'}:${Number(settings.range) === 7 ? 7 : 30}:${settings.sortBy || 'impressions'}:${LANG}`;
    m.topFormulaSig = C && typeof C.topPostsSignature === 'function'
      ? C.topPostsSignature(tp.top)
      : tp.top.slice(0, 5).map((p) => String((p && p.id) || '')).filter(Boolean).join(',');
    const storedFormula = acct.topFormula && typeof acct.topFormula === 'object' ? acct.topFormula[m.topFormulaKey] : null;
    m.aiFormula = (storedFormula && Array.isArray(storedFormula.bullets) && storedFormula.bullets.length)
      ? {
        v: Number(storedFormula.v) || 1,
        bullets: storedFormula.bullets.slice(0, 3),
        topics: Array.isArray(storedFormula.topics) ? storedFormula.topics.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 3) : [],
        text: String(storedFormula.text || storedFormula.bullets.join('\n')),
        updatedAt: Number(storedFormula.updatedAt) || 0,
        provider: String(storedFormula.provider || 'x-grok'),
        topSig: String(storedFormula.topSig || ''),
      }
      : null;
    m.lang = LANG;
    m.replyShare = E.replyShare(posts, settings.range, now);
    m.avatar = portrait.url(acct.avatar) || null;
    m.displayName = acct.displayName || null;
    m.analyticsLocked = !!acct.analyticsLocked && !hasOverview && !m.isEnrolled;
    m.payouts = ocr && ocr.payouts ? ocr.payouts : [];
    const measured = value => Number.isFinite(value) ? Math.max(0, value) : null;
    m.spark = m.trend ? Array.from({ length: 14 }, (_, i) => measured(daily[E.addDays(m.dataTo, i - 13)]?.impV)) : null;
    if (m.spark?.includes(null)) m.spark = null;
    m.daily7 = m.dataTo
      ? Array.from({ length: 7 }, (_, i) => {
        const date = E.addDays(m.dataTo, i - 6);
        const row = daily[date] || {};
        const imp = measured(row.imp);
        const impV = measured(row.impV);
        const prevDate = E.addDays(date, -1);
        const prevRow = daily[prevDate];
        return {
          date,
          imp,
          impV,
          share: imp > 0 && impV != null ? impV / imp : null,
          prevImp: measured(prevRow?.imp),
          prevImpV: measured(prevRow?.impV),
        };
      })
      : [];
    m.sincePayout = sincePayout(daily, acct.recent || {}, m.payouts[0], m.dataTo);
    const live = typeof E.aggregateTodayLive === 'function'
      ? E.aggregateTodayLive(acct, daily, now, tz)
      : { today: buildToday(daily, acct.recent || {}, m.sincePayout), todayHourly: [], todayTrace: [] };
    const todayKey = todayStr(now, tz);
    const observed = daily[todayKey];
    if (!live.today && Number.isFinite(observed?.imp)) {
      const prevDate = E.addDays(todayKey, -1);
      live.today = {date:todayKey, total:observed.imp, prevDate, prevTotal:daily[prevDate]?.imp};
      live.todayTrace = (acct.todayTrace?.[todayKey] || []).filter(pt => todayStr(pt.ts,tz) === todayKey);
    }
    const rawH = live.todayHourly || [];
    m.todayHourly = rawH.map((pt, i) => ({
      ts: pt.ts,
      imp: Math.max(0, Number(pt.imp) || 0),
      prevImp: i > 0 ? Math.max(0, Number(rawH[i - 1].imp) || 0) : null,
    }));
    m.todayTrace = (live.todayTrace || [])
      .filter((pt) => pt && Number.isFinite(pt.ts))
      .map((pt) => ({ ts: pt.ts, total: Math.max(0, Number(pt.total) || 0) }))
      .sort((a, b) => a.ts - b.ts);
    const expToday = E.todayPostBreakdown(posts, acct.postSnaps || {}, live.today ? live.today.date : null, now, tz);
    const exp7 = E.rangePostBreakdown(posts, acct.postSnaps || {}, 7, now, tz);
    if (live.today) {
      let total = Math.max(0, Number(live.today.total) || 0);
      if (live.today.isColdSplitStart && expToday.trackedSum > total) {
        total = expToday.trackedSum;
      }
      const measuredToday = Number.isFinite(observed?.impV);
      const share = measuredToday && total > 0 ? observed.impV / total : resolveRefShare(daily, m.sincePayout);
      const estVerified = measuredToday ? observed.impV : share != null && share > 0 ? Math.round(total * share) : null;
      const prevTotal = live.today.prevTotal != null ? Math.max(0, Number(live.today.prevTotal) || 0) : null;
      const changePct = prevTotal != null && prevTotal > 0 ? (total - prevTotal) / prevTotal : null;
      m.today = {
        date: live.today.date, measuredToday,
        total,
        share,
        estVerified,
        prevDate: live.today.prevDate,
        prevTotal,
        changePct,
      };
    } else {
      m.today = null;
    }
    m.exposure = {
      today: Object.assign({}, expToday, { items: expToday.items.map((x) => mapExposureItem(acct.handle, x, tz)) }),
      range7: {
        days: 7,
        published: Object.assign({}, exp7.published, { items: exp7.published.items.map((x) => mapExposureItem(acct.handle, x, tz)) }),
        delta: Object.assign({}, exp7.delta, { items: exp7.delta.items.map((x) => mapExposureItem(acct.handle, x, tz)) }),
      },
    };
    m.pill = pillText(m);
    m.rateLimitUntil = Number(acct.rateLimitUntil) || 0;
    m.radar = acct.radar && typeof acct.radar === 'object'
      ? {
        items: Array.isArray(acct.radar.items) ? acct.radar.items : [],
        updatedAt: Number(acct.radar.updatedAt) || 0,
        lastAutoSyncAt: Number(acct.radar.lastAutoSyncAt) || 0,
      }
      : { items: [], updatedAt: 0, lastAutoSyncAt: 0 };
    m.benchmarks = acct.benchmarks && typeof acct.benchmarks === 'object'
      ? {
        list: Array.isArray(acct.benchmarks.list) ? acct.benchmarks.list : [],
        candidates: Array.isArray(acct.benchmarks.candidates) ? acct.benchmarks.candidates : [],
        updatedAt: Number(acct.benchmarks.updatedAt) || 0,
        lastAutoSyncAt: Number(acct.benchmarks.lastAutoSyncAt) || 0,
      }
      : { list: [], candidates: [], updatedAt: 0, lastAutoSyncAt: 0 };
    m.dna = C ? C.extractDna(posts, now) : { samples: [], avgLen: 120 };
    m.voicePerf = C && typeof C.summarizeVoicePerformance === 'function' ? C.summarizeVoicePerformance(acct) : {};
    m.adoptedCount = acct.copilot && Array.isArray(acct.copilot.adopted) ? acct.copilot.adopted.length : 0;
    m.copilotMutedUntil = (acct.copilot && Number(acct.copilot.mutedUntil)) || 0;
    m.copilotIsMuted = m.copilotMutedUntil > now;
    const rgState = RG && typeof RG.ensureReplyGuardState === 'function'
      ? RG.ensureReplyGuardState(acct)
      : (acct.replyGuard && typeof acct.replyGuard === 'object' ? acct.replyGuard : { blacklist: [], repliedIds: [], skippedIds: [], mutedUntil: 0 });
    m.replyGuardBlacklist = Array.isArray(rgState.blacklist) ? rgState.blacklist.slice() : [];
    m.replyGuardMutedUntil = Number(rgState.mutedUntil) || 0;
    m.replyGuardIsMuted = m.replyGuardMutedUntil > now;
    return m;
  }

  function resolveRefShare(daily, since) {
    let share = since && since.share != null ? since.share : null;
    if (share == null) {
      const end = E.lastDay(daily);
      if (end) {
        const from = E.addDays(end, -6);
        const to = E.addDays(end, 1);
        const tot = E.sumRange(daily, from, to, 'imp');
        const ver = E.sumRange(daily, from, to, 'impV');
        if (tot.sum > 0 && tot.covered === ver.covered && ver.sum <= tot.sum) share = ver.sum / tot.sum;
      }
    }
    return share;
  }

  /** 今日实时总曝光（来自 X hourly_backfill）及按近期蓝V占比估算的今日蓝V曝光 */
  function buildToday(daily, recent, since) {
    if (!recent || typeof recent !== 'object') return null;
    const days = Object.keys(recent).filter((d) => recent[d] != null).sort();
    if (!days.length) return null;
    const date = days[days.length - 1];
    const total = Number(recent[date]) || 0;
    const share = resolveRefShare(daily, since);
    const estVerified = share != null && share > 0 ? Math.round(total * share) : null;
    const prevDate = E.addDays(date, -1);
    const prevTotal = daily && daily[prevDate]
      ? daily[prevDate].imp
      : (recent && recent[prevDate] != null ? Number(recent[prevDate]) || 0 : null);
    const changePct = prevTotal != null && prevTotal > 0 ? (total - prevTotal) / prevTotal : null;
    return { date, total, share, estVerified, prevDate, prevTotal, changePct };
  }

  /** 本期（正在累计、计入下一笔发放）的总曝光与蓝V曝光：从上期周二截止的次日起算 */
  function sincePayout(daily, recent, last, dataTo) {
    if (!last || !dataTo) return null;
    const w = E.currentWindow(last.date, dataTo);
    if (dataTo < w.from) return null;
    const end = E.addDays(dataTo, 1);
    const tot = E.sumRange(daily, w.from, end, 'imp');
    const ver = E.sumRange(daily, w.from, end, 'impV');
    let extra = 0;
    let recentTo = null;
    for (const d of Object.keys(recent).sort()) {
      if (d > dataTo) {
        extra += recent[d];
        recentTo = d;
      }
    }
    const total = tot.sum + extra;
    return {
      from: w.from, cutoff: E.addDays(w.to, -1), payDate: w.payDate, dataTo, recentTo, total, verified: ver.sum, extra,
      share: tot.sum ? ver.sum / tot.sum : null,
      days: tot.covered,
    };
  }

  function pillText(m) {
    if (m.analyticsLocked) return L('数据暂不可用', 'Analytics unavailable');
    if (m.status === 'enrolled' && m.earnings) {
      const est = m.earnings.nextEst && m.earnings.nextEst.est;
      if (est) return L(`下次 ~${fmtMoney(est.mid, 0)}`, `Next ~${fmtMoney(est.mid, 0)}`);
      return m.earnings.total != null ? fmtMoney(m.earnings.total, 0) : L('已开通', 'Enrolled');
    }
    if (m.showThresholdProgress) {
      const p = m.progress.impressions.pct;
      if (p != null) return L(`达标 ${fmtPct(p)}`, `${fmtPct(p)} to goal`);
    }
    if (m.trend) return L(`近7天 +${fmtCount(m.trend.sum)}`, `7d +${fmtCount(m.trend.sum)}`);
    return brandName();
  }


  /** 收起状态的摘要卡：关键数字一屏看完，点任意处展开 */
  function renderMini(m) {
    const stat = (k, v, cls) => `<div class="mini-s"><div class="mini-k">${k}</div><div class="mini-v${cls ? ' ' + cls : ''}">${v}</div></div>`;
    let sub = '';
    let stats = [];
    let bar = '';
    if (m.isEnrolled && m.earnings) {
      const e = m.earnings;
      const est = e.nextEst && e.nextEst.est;
      if (e.next) {
        const when = m.daysToNext != null && m.daysToNext >= 0 ? (m.daysToNext === 0 ? L('今天', 'today') : L(`${m.daysToNext} 天后`, `in ${m.daysToNext}d`)) : '';
        sub = L(`${fmtDay(e.next)} 发放`, `Payout ${fmtDay(e.next)}`) + (when ? ` · ${when}` : '');
      }
      stats.push(stat(L('下次预估', 'Next payout'), est ? money0(est.mid) : L('待估', 'TBD'), 'blue'));
      if (m.sincePayout) stats.push(stat(L('本期蓝V曝光', 'Verified views'), fmtCount(m.sincePayout.verified)));
      else if (m.trend) stats.push(stat(L('近7天蓝V曝光', 'Verified · 7d'), fmtCount(m.trend.sum)));
      if (e.total != null) stats.push(stat(L('累计收益', 'Total earned'), money0(e.total)));
      if (e.next && m.daysToNext != null && m.daysToNext >= 0) {
        const elapsed = Math.min(14, Math.max(0, 14 - m.daysToNext));
        bar = `<div class="bar seg14 mini-bar">${Array.from({ length: 14 }, (_, i) => `<i class="${i < elapsed ? 'on' : ''}"></i>`).join('')}</div>`;
      }
    } else if (m.showThresholdProgress) {
      const imp = m.progress.impressions;
      const fol = m.progress.followers;
      const eta = m.progress.eta;
      sub = eta && eta.days === 0 ? L('曝光已达标', 'Views goal met') : eta ? L(`预计 ${eta.days} 天后达标`, `~${eta.days}d to goal`) : L('开通原创内容奖励进度', 'Rewards eligibility');
      stats.push(stat(L('90天认证曝光', 'Verified · 90d'), `${fmtCount(imp.current)}<small> / ${fmtCount(imp.target)}</small>`, 'blue'));
      stats.push(stat(L('认证粉丝', 'Verified followers'), `${fmtCount(fol.current)}<small> / ${fmtCount(fol.target)}</small>`));
      if (imp.pct != null) bar = `<div class="bar mini-bar"><i style="width:${Math.round(imp.pct * 100)}%"></i></div>`;
    } else if (m.trend) {
      stats.push(stat(L('近7天认证曝光', 'Verified · 7d'), '+' + fmtCount(m.trend.sum), 'blue'));
      if (m.trend.changePct != null) stats.push(stat(L('较前7天', 'vs prev 7d'), (m.trend.changePct >= 0 ? '+' : '') + Math.round(m.trend.changePct * 100) + '%'));
    }
    const t = m.top && m.top[0];
    const hot = t ? `<div class="mini-hot"><span class="mini-tag">${L(`${m.settings.range}天爆款`, `Top · ${m.settings.range}d`)}</span><b>${fmtCount(t.impressions)}</b><span class="mini-txt">${esc(t.text)}</span></div>` : '';
    return `<div class="mini" data-act="expand" data-drag="1" role="button" tabindex="0" title="${L('点击展开', 'Click to expand')}">
      <div class="mini-h"><span class="brand">${ownerImage(m, 'avatar')}${brandName()}</span>${sub ? `<span class="mini-sub">${esc(sub)}</span>` : ''}<span class="mini-open" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></span></div>
      ${stats.length ? `<div class="mini-row">${stats.join('')}</div>` : `<div class="mini-sub">${L('点击展开查看收益与爆款', 'Click to see earnings and top posts')}</div>`}
      ${bar}${hot}
    </div>`;
  }

  /** 底栏：左侧一眼看同步状态（悬停看明细），右侧是可点的快捷按钮 */
  function renderFoot(m, ui) {
    let version = '';
    try { version = root.chrome?.runtime?.getManifest?.().version || (typeof module !== 'undefined' ? require('../../manifest.json').version : ''); }
    catch (_) { /* Old content scripts can outlive an extension reload. */ }
    const ov = m.updated.overview || 0;
    const oc = m.updated.ocr || 0;
    const contentTime = m.updated.content || 0;
    const detail = L(`曝光同步于 ${fmtAgo(ov, m.now)}\n内容同步于 ${fmtAgo(contentTime,m.now)}\n收益同步于 ${fmtAgo(oc, m.now)}`, `Views synced ${fmtAgo(ov, m.now)}\nPosts synced ${fmtAgo(contentTime,m.now)}\nEarnings synced ${fmtAgo(oc, m.now)}`);
    let state;
    let text;
    if (ui.syncing) {
      state = 'busy';
      text = ui.syncNote || L('正在同步…', 'Syncing…');
    } else if (ui.syncNote) {
      state = 'warn';
      text = ui.syncNote;
    } else if (!ov && !oc && !contentTime) {
      state = 'off';
      text = L('尚未同步', 'Not synced yet');
    } else {
      // 两类数据都同步过时，按较早的那个算，避免收益很久没更新却显示"刚刚"
      const last = ov && oc ? Math.min(ov, oc) : ov || oc || contentTime;
      state = m.now - last <= 30 * 60000 ? 'ok' : 'warn';
      const ago = fmtAgo(last, m.now);
      text = L(ago === '刚刚' ? '刚刚已同步' : `${ago}已同步`, ago); // 英文更长，圆点已表示同步状态，只写时间
    }
    return `<div class="foot">
      <span class="sync-st st-${state}" title="${esc(ui.syncNote ? ui.syncNote + '\n' + detail : detail)}"><i></i><span>${esc(text)}</span></span>
      <span class="links">
        <span class="hx-local">${L("开源版", "Open source")}${version ? ' · ' + esc(version) : ''}</span>
        <a class="chip xgs-star" href="https://github.com/KYRIE66nb/X-Growth-Studio" target="_blank" rel="noopener noreferrer" title="${L('在 GitHub 上查看项目并点 Star', 'View and star the project on GitHub')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.8l3.1 6.4 7.1 1-5.1 5 1.2 7.1-6.3-3.4-6.3 3.4 1.2-7.1-5.1-5 7.1-1Z"/></svg>GitHub Star</a>
      </span>
    </div>`;
  }

  /* ---------- 渲染 ---------- */

  const LINKS = {
    analytics: 'https://x.com/i/account_analytics',
    content: 'https://x.com/i/account_analytics/content',
    rewards: 'https://x.com/i/jf/creators/original_content_rewards',
  };

  function bar(pct) {
    const w = pct == null ? 0 : Math.round(pct * 100);
    return `<div class="bar"><i style="width:${w}%"></i></div>`;
  }

  function renderProgress(m) {
    const p = m.progress;
    const imp = p.impressions;
    const fol = p.followers;
    let eta = '';
    if (p.eta && p.eta.days === 0) eta = `<span class="ok">${L('已达标', 'Goal met')}</span>`;
    else if (p.eta) eta = L(`预计 <b>${p.eta.days}</b> 天达标${p.eta.rough ? '（粗估）' : ''}`, `About <b>${p.eta.days}</b> days to goal${p.eta.rough ? ' (rough)' : ''}`);
    else if (m.trend && imp.coveredDays >= 7) eta = L('按当前速度 180 天内难以达标', 'Unlikely within 180 days at this pace');
    const t = m.trend;
    const rows = [];
    rows.push(`
      <div class="row"><span class="k">${L('认证曝光 · 90 天', 'Verified views · 90d')}</span><span class="v">${fmtCount(imp.current)} / ${fmtCount(imp.target)}${imp.pct != null && imp.pct >= 1 ? ' <span class="ok">✓</span>' : ''}</span></div>
      ${bar(imp.pct)}
      <div class="sub">${eta}</div>`);
    if (imp.source === 'settings') {
      rows.push(`<div class="hint">${L(`参考目标 ${fmtCount(imp.target)}，以收益页为准${imp.coveredDays && imp.coveredDays < 90 ? `；已有 ${imp.coveredDays} 天数据` : ''}`, `Reference goal ${fmtCount(imp.target)}${imp.coveredDays && imp.coveredDays < 90 ? `; ${imp.coveredDays} days of data` : ''}`)}</div>`);
    }
    rows.push(`
      <div class="row"><span class="k">${L('认证粉丝', 'Verified followers')}</span><span class="v">${fmtCount(fol.current)} / ${fmtCount(fol.target)}${fol.pct != null && fol.pct >= 1 ? ' <span class="ok">✓</span>' : ''}</span></div>
      ${bar(fol.pct)}`);
    rows.push(renderTrend(m, L('近 7 天认证曝光', 'Verified views · 7d')));
    return rows.join('');
  }

  function sparkline(vals, opts) {
    if (!vals || vals.length < 2) return '';
    const compact = !!(opts && opts.compact);
    const W = 120, H = compact ? 22 : 28, max = Math.max(...vals, 1);
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * W, H - 2 - (v / max) * (H - 4)]);
    const line = pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const last = pts[pts.length - 1];
    return `<svg class="spark${compact ? ' compact' : ''}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"${compact ? ' preserveAspectRatio="none"' : ''} aria-hidden="true">
      <polygon points="0,${H} ${line} ${W},${H}" class="area"/><polyline points="${line}" class="ln"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="${compact ? '2.2' : '2.5'}" class="pt"/></svg>`;
  }

  function renderTrend(m, label) {
    const c = m.trend?.changePct;
    const badge = c != null ? `<span class="badge ${c >= 0 ? 'up' : 'down'}">${c >= 0 ? '▲' : '▼'}${Math.abs(Math.round(c * 100))}%</span>` : '';
    if (!m.trend || !m.today) {
      const unknown = L('未知', 'Unknown');
      return `<div class="trend trend-split">
        <div class="trend-today trend-btn" role="button" tabindex="0" data-act="open-exposure" data-v="today">
          <div class="trend-live">${L('今日曝光', 'Views today')}<span class="trend-go" aria-hidden="true">›</span></div>
          <div class="tv">${m.today ? fmtCount(m.today.total) : unknown}</div>
        </div>
        <div class="trend-7d trend-btn" role="button" tabindex="0" data-act="open-exposure" data-v="7d">
          <div class="trend-7d-h"><span class="k">${label}</span><span class="trend-go" aria-hidden="true">›</span></div>
          <div class="tv">${m.trend ? '+' + fmtCount(m.trend.sum) + ' ' + badge : unknown}</div>
          ${sparkline(m.spark, { compact: true })}
        </div>
      </div>`;
    }
    const td = m.today;
    const tdBadge = td.changePct != null
      ? `<span class="badge ${td.changePct >= 0 ? 'up' : 'down'}">${td.changePct >= 0 ? '▲' : '▼'}${Math.abs(Math.round(td.changePct * 100))}%</span>`
      : '';
    const sharePct = td.share != null ? Math.round(td.share * 100) : null;
    const todayTip = tip(L(`今日实时曝光 · ${fmtDay(td.date)}`, `Today live · ${fmtDay(td.date)}`), [
      [L('今日总曝光', 'Total today'), td.total.toLocaleString('en-US'), true],
      td.estVerified != null && [td.measuredToday ? L('认证曝光', 'Verified views') : L('估算蓝V曝光', 'Est. verified'), fmtCount(td.estVerified), true],
      sharePct != null && [L('参考蓝V占比', 'Ref. verified share'), `${sharePct}%`],
      td.prevTotal != null && [L('昨日总曝光', 'Yesterday total'), fmtCount(td.prevTotal)],
      td.changePct != null && [L('较昨日', 'vs yesterday'), (td.changePct >= 0 ? '+' : '') + Math.round(td.changePct * 100) + '%'],
    ], L(
      '优先展示页面的认证曝光。带「约」的数值按近期认证曝光占比估算。点击查看帖子明细。',
      'Verified views are read from the page when available. A tilde marks an estimate based on recent verified share. Click for details.'
    ));
    const pctTag = sharePct != null ? `<span class="trend-v-pct">${L(`（${sharePct}%）`, ` (${sharePct}%)`)}</span>` : '';
    const estLine = td.estVerified != null
      ? `<div class="trend-v">${ICONS.verified}<span>${td.measuredToday ? fmtCount(td.estVerified) : L(`约 ${fmtCount(td.estVerified)}`, `~${fmtCount(td.estVerified)}`)}${pctTag}</span></div>`
      : '';
    return `<div class="trend trend-split">
      <div class="trend-today trend-btn" role="button" tabindex="0" data-act="open-exposure" data-v="today" data-tip="1">${todayTip}
        <div class="trend-live"><span><i class="live-dot" aria-hidden="true"></i><span>${L('今日实时', 'Today live')}</span></span><span class="trend-go" aria-hidden="true">›</span></div>
        <div class="tv">${fmtCount(td.total)}${tdBadge ? ' ' + tdBadge : ''}</div>
        ${estLine}
      </div>
      <div class="trend-7d trend-btn" role="button" tabindex="0" data-act="open-exposure" data-v="7d">
        <div class="trend-7d-h"><span class="k">${label}</span><span class="trend-go" aria-hidden="true">›</span></div>
        <div class="tv">+${fmtCount(m.trend.sum)} ${badge}</div>
        ${sparkline(m.spark, { compact: true })}
      </div>
    </div>`;
  }

  /** 自定义悬停卡片：rows = [[标签, 数值, 高亮?]]；内容放在隐藏节点里，由 main.js 显示到浮层顶层 */
  function tip(title, rows, note) {
    const body = rows.filter(Boolean).map((r) => `<div class="tr"><span>${esc(r[0])}</span><b${r[2] ? ' class="hl"' : ''}>${esc(r[1])}</b></div>`).join('');
    return `<span class="tip-src" hidden><div class="tt">${esc(title)}</div>${body}${note ? `<div class="tn">${esc(note)}</div>` : ''}</span>`;
  }

  /** 蓝V曝光占比的参考水平：X 未公布官方数据，第三方指南与创作者普遍按约 10% 估算 */
  const AVG_V_SHARE = 0.1;

  function renderSince(m, compact) {
    const s = m.sincePayout;
    if (!s) return '';
    const share = s.share != null ? Math.round(s.share * 100) : null;
    const avgPct = Math.round(AVG_V_SHARE * 100);
    const t = tip(L(`本期曝光 · 计入 ${fmtDay(s.payDate)} 发放`, `This period · paid ${fmtDay(s.payDate)}`), [
      [L('总曝光', 'Total views'), fmtCount(s.total), true],
      s.extra && [L('其中最近未分认证', 'Recent, not yet split'), `${fmtCount(s.extra)}（${fmtRange(E.addDays(s.dataTo, 1), s.recentTo)}）`],
      [L('蓝V曝光', 'Verified views'), fmtCount(s.verified), true],
      [L('本期计曝光区间', 'Counting window'), L(`${fmtRange(s.from, s.cutoff)}（周二截止）`, `${fmtRange(s.from, s.cutoff)} (ends Tue)`)],
      [L('已统计到', 'Data through'), fmtDay(s.dataTo)],
      share != null && [L('同期蓝V占比', 'Verified share'), share + '%'],
      share != null && [L('与行业均值相比', 'vs industry avg'), `${(s.share / AVG_V_SHARE).toFixed(1)}×`],
      [L('日均蓝V曝光', 'Verified views / day'), fmtCount(s.days ? s.verified / s.days : 0)],
      [L('行业均值', 'Industry avg'), L(`约 ${avgPct}%`, `~${avgPct}%`)],
    ], L('蓝V曝光即认证用户带来的曝光，与收益直接相关。行业均值为第三方与创作者的常见估计，X 未公布官方数据。每期在发放日前的周二截止，之后的曝光计入下一期；X 通常晚 1–2 天更新',
      'Verified views come from Premium users and drive earnings. The industry average is a common third-party estimate; X publishes no official figure. Each period closes on the Tuesday before payout; later views count toward the next one. X data usually lags 1–2 days.'));
    // 进度条按"占比"放大显示，让自己的占比和参考刻度都看得清：满格 = max(30%, 占比 × 1.25 向上取整到 10%)
    const ratio = s.share != null ? s.share : 0;
    const scale = Math.max(0.3, Math.ceil((ratio * 1.25) * 10) / 10);
    const pctW = Math.min(100, Math.max(0, (ratio / scale) * 100));
    const avgX = Math.round((AVG_V_SHARE / scale) * 1000) / 10;
    const inside = pctW >= (compact ? 32 : 22);
    const pctTxt = share != null ? `${share}%` : '';
    return `<div class="since" data-tip="1">${t}
      <div class="since-h"><span class="k">${L('本期曝光', 'This period')}</span><span class="since-p">${L(`计入 ${fmtDay(s.payDate)} 发放`, `Paid ${fmtDay(s.payDate)}`)}</span></div>
      <div class="since-n">
        <div><div class="lbl">${L('总曝光', 'Total views')}</div><div class="num">${fmtCount(s.total)}</div></div>
        <div><div class="lbl">${ICONS.verified}${L('蓝V曝光', 'Verified')}</div><div class="num blue">${fmtCount(s.verified)}</div></div>
      </div>
      <div class="ratio-row">
        <span class="ratio-d">${fmtDay(s.from)}</span>
        <div class="ratio-wrap"><div class="ratio"><i style="width:${pctW}%">${inside && pctTxt ? `<span>${pctTxt}</span>` : ''}</i>${!inside && pctTxt ? `<span class="ratio-out">${pctTxt}</span>` : ''}</div>
          <span class="ratio-avg${pctW >= avgX ? ' passed' : ''}" style="left:${avgX}%"><em>${L(`行业均值 ${avgPct}%`, `Industry avg ${avgPct}%`)}</em></span></div>
        <span class="ratio-d">${fmtDay(s.dataTo)}</span>
      </div>
    </div>`;
  }

  function money0(n) {
    return fmtMoney(n, 0);
  }

  /** 单次曝光金额格式化，如 $0.0033 / $0.015 / $0.25 / <$0.0001 */
  function fmtUnitMoney(v) {
    if (v == null || !Number.isFinite(v) || v <= 0) return '—';
    if (v < 0.00005) return '<$0.0001';
    if (v < 0.01) return '$' + v.toFixed(4);
    if (v < 0.1) return '$' + v.toFixed(3);
    return fmtMoney(v, 2);
  }

  function renderPastTip(p, ps) {
    const win = ps ? fmtRange(ps.from, E.addDays(ps.to, -1)) : null;
    if (ps && ps.hasRate) {
      const per1M = ps.per1MTotal != null ? fmtMoney(ps.per1MTotal, ps.per1MTotal >= 100 ? 0 : 2) : null;
      const perDollarInlineZh = ps.viewsPerDollarV >= 1 ? `，约 ${fmtCount(Math.round(ps.viewsPerDollarV))} 次 ≈ $1` : '';
      const perDollarZh = ps.viewsPerDollarV >= 1 ? `（约 ${fmtCount(Math.round(ps.viewsPerDollarV))} 次 ≈ $1）` : '';
      const perDollarEn = ps.viewsPerDollarV >= 1 ? ` (~${fmtCount(Math.round(ps.viewsPerDollarV))} views ≈ $1)` : '';
      const unitStr = fmtUnitMoney(ps.perViewV);
      const rpmVal = ps.partial ? L(`约 ${fmtMoney(ps.rpmV)}`, `~${fmtMoney(ps.rpmV)}`) : fmtMoney(ps.rpmV);
      const per1MVal = per1M ? (ps.partial ? L(`约 ${per1M}`, `~${per1M}`) : per1M) : null;
      const note = ps.partial
        ? L(
          `目前仅同步到其中 ${ps.covered} 天曝光，单价按日均推算整期（折合每次蓝V曝光约 ${unitStr}${perDollarInlineZh}）。在「分析」页选 3 个月可补齐完整数据。`,
          `Only ${ps.covered} of ${ps.days} days synced; rate is estimated from the daily average (~${unitStr} per verified view${perDollarEn}). Open Analytics with a 3M range once to fill all days.`
        )
        : L(
          `折合每次蓝V曝光约 ${unitStr}${perDollarZh}；X 未公开实际单价，此为参考值`,
          `~${unitStr} per verified view${perDollarEn}. Implied rate from this period's views; X publishes no official rate.`
        );
      return tip(L(`${fmtDay(p.date)} 已发放`, `Paid ${fmtDay(p.date)}`), [
        [L('金额', 'Amount'), fmtMoney(p.amount), true],
        [L('对应曝光期', 'Views window'), win],
        [L('蓝V曝光', 'Verified views'), fmtCount(ps.rawImpV)],
        per1M && [L('总曝光', 'Total views'), fmtCount(ps.rawImp)],
        [L('每千次蓝V曝光', 'Per 1K verified'), rpmVal, true],
        per1MVal && [L('每百万总曝光', 'Per 1M total views'), per1MVal],
      ], note);
    }
    return tip(L(`${fmtDay(p.date)} 已发放`, `Paid ${fmtDay(p.date)}`), [
      [L('金额', 'Amount'), fmtMoney(p.amount), true],
      win && [L('对应曝光期', 'Views window'), win],
    ], L(
      '暂无该期完整曝光数据；在「分析」页选 3 个月同步后即可反推每曝光单价',
      'Not enough view data for this period yet; open Analytics with a 3-month range to calculate per-view rates.'
    ));
  }


  /** 「?」悬停浮层的预估计算明细：公式 + 三步算式 */
  function renderCalc(e) {
    const ne = e.nextEst;
    const c = e.calib || {};
    const span = (from, to) => fmtRange(from, E.addDays(to, -1));
    const head = `<div class="tt">${L('下次收益是怎么估出来的', 'How the next payout is estimated')}</div>`;
    if (!ne || !ne.est) {
      return `${head}<div class="tn">${L('还缺少数据，暂时估不出来。打开一次「分析」页（时间范围选 3 个月）和「收益」页后即可计算。', 'Not enough data yet. Open Analytics once (set the range to 3 months) and the Rewards page to enable the estimate.')}</div>`;
    }
    if (ne.fromHistory || !c.rpm) {
      return `${head}
        <div class="calc-f">${L('预估 ≈ 最近几次发放金额的中间值', 'Estimate ≈ median of recent payouts')}</div>
        <div class="tn">${L(`还没有往期对应的蓝V曝光数据，只能先按最近几次发放金额粗估：<b>${money0(ne.est.mid)}</b>（${money0(ne.est.lo)} ～ ${money0(ne.est.hi)}）。打开「分析」页、时间范围选 3 个月同步后，会改为按曝光单价精确计算。`,
          `No verified-view history for past periods yet, so this is a rough estimate from recent payouts: <b>${money0(ne.est.mid)}</b> (${money0(ne.est.lo)}–${money0(ne.est.hi)}). Open Analytics with a 3-month range to switch to the per-view rate.`)}</div>`;
    }
    const rows = c.samples.map((x) => `<div class="calc-r"><span>${L(`${fmtDay(x.date)} 发放`, `Paid ${fmtDay(x.date)}`)} <i>${L(`${span(x.from, x.to)} 蓝V曝光`, `Verified ${span(x.from, x.to)}`)}${x.covered < x.days ? L(`（按已同步 ${x.covered} 天推算）`, ` (estimated from ${x.covered} synced days)`) : ''}</i></span><b>${fmtMoney(x.amount)} ÷ ${fmtCount(x.impV)}</b></div>`).join('');
    const n = c.samples.length;
    const step2 = ne.projected
      ? `<div class="calc-r"><span>${L(`本期已统计 ${ne.covered} 天`, `${ne.covered} days so far`)}</span><b>${fmtCount(ne.impV)}</b></div>
         <div class="calc-r"><span>${L(`日均 ${fmtCount(ne.perDay)} × ${ne.days} 天，预计整期`, `${fmtCount(ne.perDay)}/day × ${ne.days} days, full period`)}</span><b>≈ ${fmtCount(ne.projectedImpV)}</b></div>`
      : `<div class="calc-r"><span>${L(`${ne.days} 天合计`, `${ne.days}-day total`)}</span><b>${fmtCount(ne.impV)}</b></div>`;
    const usedImpV = ne.projected ? ne.projectedImpV : ne.impV;
    return `${head}
      <div class="calc-f">${L('预估收益 = 本期蓝V曝光 × 每千次单价 ÷ 1000', 'Estimate = verified views × rate per 1K ÷ 1000')}</div>
      <div class="calc-s"><div class="calc-t"><em>1</em>${L(`算单价：最近 ${n} 期发放 ÷ 对应蓝V曝光`, `Rate: last ${n} payout${n > 1 ? 's' : ''} ÷ their verified views`)}</div>${rows}
        <div class="calc-r sum"><span>${n > 1 ? L('合计 ', 'Total ') : ''}${fmtMoney(c.totalAmount)} ÷ ${fmtCount(c.totalImpV)} × 1000</span><b>${L(`每千次 ${fmtMoney(c.rpm.mid)}`, `${fmtMoney(c.rpm.mid)} / 1K`)}</b></div></div>
      <div class="calc-s"><div class="calc-t"><em>2</em>${L(`本期蓝V曝光（${span(ne.from, ne.to)}，周二截止）`, `This period's verified views (${span(ne.from, ne.to)}, ends Tue)`)}</div>${step2}</div>
      <div class="calc-s"><div class="calc-t"><em>3</em>${L('相乘得出预估', 'Multiply')}</div>
        <div class="calc-r sum"><span>${fmtCount(usedImpV)} × ${fmtMoney(c.rpm.mid)} ÷ 1000</span><b>≈ ${money0(ne.est.mid)}</b></div>
        ${ne.projected && ne.soFar != null ? `<div class="calc-r"><span>${L('其中目前已赚', 'Earned so far')}</span><b>≈ ${money0(ne.soFar)}</b></div>` : ''}
        ${n > 1 ? `<div class="calc-r"><span>${L('按各期单价最低/最高算的区间', 'Range (lowest/highest rate)')}</span><b>${L(`${money0(ne.est.lo)} ～ ${money0(ne.est.hi)}`, `${money0(ne.est.lo)}–${money0(ne.est.hi)}`)}</b></div>` : ''}
      </div>
      <div class="tn">${L('每期只算发放日前那个周二截止的 14 天蓝V曝光；X 的数据通常晚 1–2 天更新。估算仅供参考，以 X 实际发放为准。', 'Each payout counts the 14 days of verified views ending the Tuesday before it. X data usually lags 1–2 days. Estimates only; X\'s actual payout prevails.')}</div>`;
  }

  function renderEarnings(m, ui) {
    const e = m.earnings;
    const out = [];
    const hasMoney = e.total != null || (m.payouts && m.payouts.length) || e.next;
    if (!hasMoney) {
      out.push(`<div class="enrolled-bar"><span class="tag ok">${L('已开通内容创作收益', 'Creator Rewards enrolled')}</span><a class="mini-link" href="${LINKS.rewards}">${L('去收益页同步金额', 'Sync from Rewards')}</a></div>`);
      out.push(renderTrend(m, L('近 7 天认证曝光', 'Verified views · 7d')));
      return out.join('');
    }
    // 柱状图：最新（下次预估）在最左 → 累计中（如有）→ 已发放按时间由近到远向右排列
    const past = (m.payouts || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    const ne = e.nextEst;
    const showEarned = !!(ne && ne.projected && !ne.fromHistory && ne.soFar != null && ne.soFar > 0 && ne.est && ne.est.mid > 0);
    let nextCol = null;
    if (e.next) {
      if (ne && ne.est) {
        const modeNote = ne.fromHistory
          ? L('按近期发放记录粗估；在分析页选「3 个月」可按曝光单价校准', 'Rough estimate from recent payouts; set Analytics to 3 months for a per-view rate')
          : ne.projected
            ? L('按本期目前日均曝光推算整期，估算仅供参考。', 'Projected from this period\'s daily average so far. Estimate only.')
            : L('按历史单价与本期蓝V曝光估算，仅供参考。', 'Based on past rate and this period\'s verified views. Estimate only.');
        nextCol = {
          kind: 'next', amt: ne.est.mid, lo: ne.est.lo, hi: ne.est.hi, label: money0(ne.est.mid), date: fmtDay(e.next),
          soFar: showEarned ? ne.soFar : null,
          soFarLabel: showEarned ? money0(ne.soFar) : '',
          soFarRatio: showEarned ? Math.min(1, Math.max(0, ne.soFar / ne.est.mid)) : 0,
          tip: tip(L(`${fmtDay(e.next)} 下次发放 · 预估`, `Next payout ${fmtDay(e.next)} · estimate`), [
            [showEarned ? L('整期预估', 'Full est.') : L('预估', 'Estimate'), '~' + fmtMoney(ne.est.mid, 0), true],
            showEarned && [L('目前已赚', 'Earned so far'), '~' + fmtMoney(ne.soFar, 0), true],
            [L('区间', 'Range'), L(`${money0(ne.est.lo)} ～ ${money0(ne.est.hi)}`, `${money0(ne.est.lo)} – ${money0(ne.est.hi)}`)],
            !ne.fromHistory && [L('对应曝光期', 'Views window'), fmtRange(ne.from, E.addDays(ne.to, -1))],
            !ne.fromHistory && [L('本期蓝V曝光', 'Verified views'), fmtCount(ne.impV)],
            !ne.fromHistory && ne.projected && [L('预计整期曝光', 'Projected full period'), fmtCount(ne.projectedImpV)],
          ], modeNote),
        };
      } else {
        nextCol = { kind: 'next pending', amt: 0, label: L('待估', 'TBD'), date: fmtDay(e.next) };
      }
    }
    const a = e.accrual;
    const accrualCol = a && a.est
      ? {
          kind: 'accrual', amt: a.est.mid, label: money0(a.est.mid), date: fmtDay(a.payDate),
          tip: tip(L(`${fmtDay(a.payDate)} 发放 · 累计中`, `Payout ${fmtDay(a.payDate)} · accruing`), [[L('目前累计', 'So far'), '~' + fmtMoney(a.est.mid, 0), true], [L('累计起点', 'Started'), fmtDay(a.from)], [L('已累计认证曝光', 'Verified so far'), fmtCount(a.impV)], m.dataTo && [L('数据截至', 'Data through'), fmtDay(m.dataTo)]], L('这一期还在增长，数字会继续变化', 'Still growing; numbers will change')),
        }
      : null;
    const pastCols = past.map((p) => ({
      kind: 'past',
      amt: p.amount,
      label: money0(p.amount),
      date: fmtDay(p.date),
      tip: renderPastTip(p, e.payoutStats && e.payoutStats[p.date]),
    }));
    const rightCols = [accrualCol, ...pastCols].filter(Boolean);
    const cols = [nextCol, ...rightCols].filter(Boolean);
    const useSplit = !!(nextCol && rightCols.length >= 4);
    const showScrollHint = (useSplit && rightCols.length > 5) || (!nextCol && rightCols.length > 6);
    const pillText = past.length ? L(`共 ${past.length} 期 · 右侧可滑 →`, `${past.length} payouts · scroll →`) : '';
    out.push(`<div class="big-row${showScrollHint && pillText ? ' has-pill' : ''}"><div class="big">${fmtMoney(e.total)}<span class="cap">${L('累计收益', 'total earned')}</span></div>${showScrollHint && pillText ? `<span class="hist-pill">${pillText}</span>` : ''}</div>`);

    const max = Math.max(1, ...cols.map((c) => c.amt || 0));
    const pct = (v) => Math.max(2, Math.round((v / max) * 100));
    if (cols.length) {
      const renderInnerBar = (c, barPct) => {
        if (!(c.soFarRatio > 0)) return '';
        const soFarPct = Math.max(4, Math.min(100, Math.round(c.soFarRatio * 100)));
        const fillPx = (barPct / 100) * 78 * (soFarPct / 100);
        const compact = String(c.soFarLabel || '').length >= 6 ? ' compact' : '';
        if (fillPx >= 32) {
          return `<span class="so-far${compact}" style="height:${soFarPct}%"><span class="sf-k">${L('已赚', 'Earned')}</span><span class="sf-v">${c.soFarLabel}</span></span>`;
        }
        if (fillPx >= 18) {
          return `<span class="so-far${compact}" style="height:${soFarPct}%"><span class="sf-v">${c.soFarLabel}</span></span>`;
        }
        return `<span class="so-far" style="height:${soFarPct}%"></span>`;
      };
      const renderCol = (c, extraCls) => {
        const barPct = c.amt ? pct(c.amt) : 42;
        return `
        <div class="col ${c.kind}${extraCls || ''}"${c.tip ? ' data-tip="1"' : ''}>${c.tip || ''}
          <span class="amt">${c.label}</span>
          <div class="track"><i style="height:${barPct}%">${renderInnerBar(c, barPct)}</i></div>
          <span class="d">${c.date}</span>
        </div>`;
      };
      const legendItems = showEarned
        ? `<span><i class="lg past"></i>${L('已发放', 'Paid')}</span><span><i class="lg earned"></i>${L('已赚', 'Earned')} <b class="lg-val">${money0(ne.soFar)}</b></span><span><i class="lg next"></i>${L('整期预估', 'Full est.')}<button type="button" class="q-btn" data-tip="wide" aria-label="${L('预估怎么算的', 'How it\'s estimated')}">?<span class="tip-src" hidden>${renderCalc(e)}</span></button></span>`
        : `<span><i class="lg past"></i>${L('已发放', 'Paid')}</span><span><i class="lg next"></i>${L('下次预估', 'Next (est.)')}<button type="button" class="q-btn" data-tip="wide" aria-label="${L('预估怎么算的', 'How it\'s estimated')}">?<span class="tip-src" hidden>${renderCalc(e)}</span></button></span>`;
      let chartHtml;
      if (useSplit) {
        chartHtml = `<div class="chart-split"><div class="chart-pin">${renderCol(nextCol)}</div><div class="chart-scroll-wrap"><div class="chart-scroll">${rightCols.map((c) => renderCol(c, ' slot-a')).join('')}</div>${showScrollHint ? '<div class="scroll-fade" aria-hidden="true"></div>' : ''}</div></div>`;
      } else if (!nextCol && rightCols.length > 6) {
        chartHtml = `<div class="chart-split"><div class="chart-scroll-wrap"><div class="chart-scroll">${rightCols.map((c) => renderCol(c, ' slot-a')).join('')}</div><div class="scroll-fade" aria-hidden="true"></div></div></div>`;
      } else {
        chartHtml = `<div class="chart">${cols.map((c) => renderCol(c)).join('')}</div>`;
      }
      out.push(`${chartHtml}<div class="legend">${legendItems}${a && a.est ? `<span><i class="lg accrual"></i>${L('累计中', 'Accruing')}</span>` : ''}</div>`);
    }

    // 发放周期进度
    if (e.next && m.daysToNext != null && m.daysToNext >= 0) {
      const elapsed = Math.min(14, Math.max(0, 14 - m.daysToNext));
      const rpm = e.calib && e.calib.rpm;
      const nS = e.calib.samples ? e.calib.samples.length : 0;
      const info = tip(L('估算依据', 'Estimate basis'), [
        ne && !ne.fromHistory && [L('下次发放对应', 'Next payout covers'), fmtRange(ne.from, E.addDays(ne.to, -1))],
        ne && !ne.fromHistory && [L('本期蓝V曝光', 'Verified views'), fmtCount(ne.impV), true],
        rpm && [L('每千次认证曝光', 'Per 1K verified'), fmtMoney(rpm.mid), true],
        rpm && [L('单价区间', 'Rate range'), L(`${fmtMoney(rpm.lo)} ～ ${fmtMoney(rpm.hi)}`, `${fmtMoney(rpm.lo)} – ${fmtMoney(rpm.hi)}`)],
        rpm && [L('校准依据', 'Based on'), e.calib.mode === 'partial' ? L(`按最近 ${nS} 期部分数据粗估`, `partial data, last ${nS} periods`) : L(`最近 ${nS} 次发放`, `last ${nS} payouts`)],
        ne && ne.fromHistory && [L('校准依据', 'Based on'), L('按近期发放记录粗估', 'recent payouts (rough)')],
        a && a.impV > 0 && [L(`下下期累计（${fmtDay(a.from)} 起）`, `Following period (from ${fmtDay(a.from)})`), fmtCount(a.impV)],
        m.dataTo && [L('数据截至', 'Data through'), fmtDay(m.dataTo)],
      ], L('估算仅供参考，以 X 实际发放为准', 'Estimates only; X\'s actual payout prevails'));
      out.push(`<div class="cycle"><div class="row tight"><span class="k">${L('距下次发放内容奖励', 'Next rewards payout in')}</span><span class="v">${L(`${m.daysToNext} 天`, `${m.daysToNext}d`)} <span class="info" data-tip="1" tabindex="0">ⓘ${info}</span></span></div>
        <div class="bar seg14">${Array.from({ length: 14 }, (_, i) => `<i class="${i < elapsed ? 'on' : ''}"></i>`).join('')}</div></div>`);
    }
    out.push(renderSince(m, false));
    out.push(renderTrend(m, L('近 7 天认证曝光', 'Verified views · 7d')));
    return out.join('');
  }

  function renderTop(m, ui) {
    const s = m.settings;
    const TAB_ICONS = {
      // 短帖：对话气泡
      post: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/><path d="M5 6.2h6M5 8.2h3.5"/></svg>',
      // 文章：带折角的文档
      article: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 1.8h5.5l3 3v9.4H4z"/><path d="M9.5 1.8v3h3M6 8h4.5M6 10.5h4.5"/></svg>',
    };
    const tab = (k, label) => `<button class="seg${s.tab === k ? ' on' : ''}" data-act="tab" data-v="${k}">${TAB_ICONS[k] || ''}${label}</button>`;
    const rng = (k) => `<button class="seg${s.range === k ? ' on' : ''}" data-act="range" data-v="${k}">${L(`近 ${k} 天`, `${k} days`)}</button>`;
    const srt = (k, label) => `<button class="seg${s.sortBy === k ? ' on' : ''}" data-act="sort" data-v="${k}">${label}</button>`;
    const head = `<div class="tophead"><span class="title">${L('近期我的爆款', 'My top posts')}</span><span class="segs">${tab('post', L('短帖', 'Posts'))}${tab('article', L('文章', 'Articles'))}</span></div>
      <div class="tophead small"><span class="segs">${rng(7)}${rng(30)}</span><span class="segs">${srt('impressions', L('曝光', 'Views'))}${srt('engagementRate', L('互动率', 'Eng. rate'))}</span></div>`;
    if (!m.hasPosts) {
      return `${head}<a class="ob-step compact" data-onboard-target="stepContent" href="${LINKS.content}">
        ${ONBOARD_SVGS.content}
        <div class="ob-info">
          <div class="ob-sh"><b>${L('同步近期爆款', 'Sync top posts')}</b></div>
          <div class="ob-sd">${L('打开数据分析 › 内容一次，查看你的爆款榜', 'Open Analytics › Content once to see your top posts')}</div>
        </div>
        <span class="ob-cta">${L('去打开 →', 'Open →')}</span>
      </a>`;
    }
    if (!m.top.length) {
      return `${head}<div class="empty">${L(`最近 ${s.range} 天没有${s.tab === 'article' ? '文章' : '短帖'}数据。可在 <a href="${LINKS.content}">内容页</a> 调整时间范围后再看。`, `No ${s.tab === 'article' ? 'articles' : 'posts'} in the last ${s.range} days. Try a wider range on the <a href="${LINKS.content}">Content page</a>.`)}</div>`;
    }
    const topImp = Math.max(1, ...m.top.map((p) => p.impressions));
    const items = m.top.map((p, i) => `
      <a class="post${i < 3 ? ` r${i + 1}` : ''}" href="${esc(p.url)}" target="_blank" rel="noopener">
        <span class="n">${i + 1}</span>
        <span class="body"><span class="txt">${esc(p.text || (p.kind === 'article' ? L('（文章）', '(Article)') : L('（无文字）', '(no text)')))}</span>
        <span class="meta"><span class="pbar"><i style="width:${Math.max(3, Math.round((p.impressions / topImp) * 100))}%"></i></span><b>${fmtCount(p.impressions)}</b>
        <span class="mm">${L('互动', 'Eng.')} ${Number.isFinite(p.rate) ? (p.rate * 100).toFixed(1) + '%' : '—'}${p.bookmarks ? ` · ${L('藏', 'Saves')} ${fmtCount(p.bookmarks)}` : ''}${p.media === 'video' ? ' · ▶' : p.media === 'image' ? ` · ${L('图', 'Img')}` : ''}</span></span></span>
      </a>`).join('');
    const isBusy = Boolean(ui && ui.formulaBusyKey && ui.formulaBusyKey === m.topFormulaKey);
    const hasErr = Boolean(ui && ui.formulaError && ui.formulaErrorKey === m.topFormulaKey);
    const ai = m.aiFormula;
    const providerLabel = (p) => p === 'glm' ? 'GLM' : p === 'openai-compatible' ? L('自定义 API', 'Custom API') : 'Grok';
    const refreshTip = ai && ai.updatedAt
      ? L(`用 AI 重新提炼（${providerLabel(ai.provider)} · ${fmtAgo(ai.updatedAt, m.now)}更新）`, `Re-analyze with AI (${providerLabel(ai.provider)} · ${fmtAgo(ai.updatedAt, m.now)})`)
      : L('用 AI 提炼爆款公式', 'Analyze viral formula with AI');
    const showInsight = m.top.length >= 3 && (ai || m.insights.length || isBusy);
    let insBodyHtml = '';
    if (ai && ai.bullets && ai.bullets.length) {
      const topicsHtml = (ai.topics && ai.topics.length)
        ? `<div class="ins-topics">
            <div class="ins-topics-h">
              <span class="ins-topics-lbl">${ICONS.sparkle}<span>${L('近期建议选题', 'Next topic ideas')}</span></span>
              <span class="ins-topics-tip">${L('一键填入去写稿', '1-click to draft')}</span>
            </div>
            <div class="ins-topic-list">
              ${ai.topics.map((tp, idx) => `<button type="button" class="ins-topic-btn" data-act="formula-topic-draft" data-idx="${idx}"><span class="ins-topic-txt">${esc(tp)}</span><span class="ins-topic-go">${L('去写稿', 'Draft')}</span></button>`).join('')}
            </div>
          </div>`
        : '';
      insBodyHtml = `<ul class="ins-list">${ai.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`
        + topicsHtml
        + (m.insights.length ? `<div class="ins-facts">${m.insights.map(esc).join(' · ')}</div>` : '');
    } else if (m.insights.length) {
      insBodyHtml = m.insights.map(esc).join(' · ');
    }
    const loadingStrip = isBusy
      ? `<div class="ins-loading"><span class="cp-spin" aria-hidden="true"></span><span>${L('博士小精灵正在提炼爆款公式…', 'Scholar Spirit is distilling your formula…')}</span></div>`
      : '';
    const errStrip = hasErr ? `<div class="ins-err">${esc(ui.formulaError)}</div>` : '';
    const ins = showInsight
      ? `<div class="insight${isBusy ? ' is-loading' : ''}">
          <div class="ins-h">
            <span class="ins-h-left">
              ${SCHOLAR_MASCOT_SVG}
              <span class="ins-title">${L('爆款公式解读', 'What your top posts share')}</span>
              ${ai ? `<span class="ins-ai-tag">${esc(providerLabel(ai.provider))}</span>` : ''}
            </span>
            <button type="button" class="ins-refresh${isBusy ? ' spinning' : ''}" data-act="refresh-formula" title="${esc(refreshTip)}" aria-label="${esc(refreshTip)}"${isBusy ? ' disabled' : ''}>${ICONS.sync}</button>
          </div>
          <div class="ins-b">${insBodyHtml}${loadingStrip}${errStrip}</div>
        </div>`
      : '';
    const rep = m.replyShare >= 0.15 ? `<div class="hint">${L(`最近 ${s.range} 天 ${fmtPct(m.replyShare)} 的曝光来自回复，回复不计入奖励。`, `${fmtPct(m.replyShare)} of views in the last ${s.range} days came from replies, which don't count toward rewards.`)}</div>` : '';
    return head + ins + items + rep;
  }

  const ICONS = {
    share: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
    sync: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
    crown: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18Z"/><path d="M5 21h14"/></svg>',
    settings: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>',
    collapse: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
    log: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 18v-5"/><path d="M9.5 15.5 12 18l2.5-2.5"/></svg>',
    tabMe: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 13.5h11"/><path d="M4.2 11V8.2M8 11V4.5M11.8 11V6.5"/></svg>',
    tabGeneral: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.6" fill="var(--bg)"/><circle cx="10.5" cy="11.5" r="1.6" fill="var(--bg)"/></svg>',
    tabRadar: '<svg class="tab-ic" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/></svg>',
    tabBench: '<svg class="tab-ic" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><circle cx="8" cy="8" r="2.9"/><circle cx="8" cy="8" r=".9" fill="currentColor" stroke="none"/></svg>',
    sparkle: '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M8 1.2 9.6 6.4 14.8 8 9.6 9.6 8 14.8 6.4 9.6 1.2 8 6.4 6.4Z"/></svg>',
    plus: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>',
    trash: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.5 8.5h5L11 4.5"/></svg>',
    xLogo: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z"/></svg>',
    bellOff: '<svg class="cp-bell-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g class="cp-bell-body"><path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H4a1 1 0 0 1-.8-1.6A5.4 5.4 0 0 0 6 11V8c0-.7.1-1.4.4-2"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></g><path class="cp-bell-slash" d="M3 3l18 18"/></svg>',
    replyGuard: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/><path d="M9 12l2 2 4-4"/></svg>',
    verified: '<svg viewBox="0 0 22 22" width="13" height="13" aria-hidden="true" style="flex:none"><path fill="#1d9bf0" d="M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816z"/><path fill="#fff" d="M9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z"/></svg>',
  };

  const MASCOT_CLOUD_SVG = `<svg class="cp-mascot-svg" viewBox="0 0 88 80" width="66" height="60" aria-hidden="true">
    <ellipse class="cp-m-aura" cx="48" cy="68" rx="22" ry="5.5" fill="#5bc0ff"/>
    <path class="cp-m-star" fill="#f5b301" d="M14 14 16.3 20.7 23 23 16.3 25.3 14 32 11.7 25.3 5 23 11.7 20.7Z"/>
    <g class="cp-m-sparks">
      <path class="cp-m-sp sp1" fill="#f5b301" d="M18 3 19.7 7.8 24.5 9.5 19.7 11.2 18 16 16.3 11.2 11.5 9.5 16.3 7.8Z"/>
      <path class="cp-m-sp sp2" fill="#c084fc" d="M78 6 79.7 10.6 84.3 12.3 79.7 14 78 18.6 76.3 14 71.7 12.3 76.3 10.6Z"/>
      <path class="cp-m-sp sp3" fill="#5bc0ff" d="M84 31 85.4 34.6 89 36 85.4 37.4 84 41 82.6 37.4 79 36 82.6 34.6Z"/>
      <path class="cp-m-sp sp4" fill="#f5b301" d="M8 38 9.2 41.3 12.5 42.5 9.2 43.7 8 47 6.8 43.7 3.5 42.5 6.8 41.3Z"/>
    </g>
    <g class="cp-m-wand">
      <line x1="74" y1="44" x2="86" y2="22" stroke="#f5b301" stroke-width="3" stroke-linecap="round"/>
      <path fill="#fde047" d="M87 13 88.9 18.6 94.5 20.5 88.9 22.4 87 28 85.1 22.4 79.5 20.5 85.1 18.6Z"/>
    </g>
    <g class="cp-m-body">
      <path fill="#1d9bf0" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
      <g class="cp-m-eyes">
        <rect fill="#ffffff" x="39" y="29" width="5.5" height="10" rx="2.75" transform="rotate(-8 41.7 34)"/>
        <rect fill="#ffffff" x="51" y="29" width="5.5" height="10" rx="2.75" transform="rotate(6 53.7 34)"/>
      </g>
      <path d="M43 44.5c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
      <path class="cp-m-arm-l" d="M28 50c-3.5 3.8-4 8.2-1.5 11.2 2.2 2.6 6.2 2.4 8.5-.4" fill="none" stroke="#1d9bf0" stroke-width="7.5" stroke-linecap="round"/>
      <path class="cp-m-arm-r" d="M68 50c3.5 3.8 4 8.2 1.5 11.2-2.2 2.6-6.2 2.4-8.5-.4" fill="none" stroke="#1d9bf0" stroke-width="7.5" stroke-linecap="round"/>
    </g>
  </svg>`;

  const MASCOT_MINI_SVG = `<svg class="xguru-feed-mascot" viewBox="0 0 88 80" width="22" height="20" aria-hidden="true">
    <path fill="#f5b301" d="M14 14 16.3 20.7 23 23 16.3 25.3 14 32 11.7 25.3 5 23 11.7 20.7Z"/>
    <path fill="#1d9bf0" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
    <rect fill="#ffffff" x="39" y="29" width="5.5" height="10" rx="2.75" transform="rotate(-8 41.7 34)"/>
    <rect fill="#ffffff" x="51" y="29" width="5.5" height="10" rx="2.75" transform="rotate(6 53.7 34)"/>
    <path d="M43 44.5c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
  </svg>`;

  const SCHOLAR_MASCOT_SVG = `<svg class="xguru-scholar-mascot" viewBox="0 0 88 80" width="24" height="22" aria-hidden="true">
    <path class="xguru-sm-star" fill="#f5b301" d="M12 18 14.1 23.4 19.5 25.5 14.1 27.6 12 33 9.9 27.6 4.5 25.5 9.9 23.4Z"/>
    <path fill="#1d9bf0" d="M48 21c5.2 0 9.7 2.8 11.7 7 4.8-.6 9.7 1.6 12.2 5.8 2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-5 1.1-10.2-1.1-12.7-5.5-2.4-4.3-1.4-9.4 2.3-12.5-2.9-3.6-3.3-8.6-1-12.7 2.5-4.2 7.4-6.4 12.2-5.8C38.3 23.8 42.8 21 48 21Z"/>
    <path fill="#0284c7" fill-opacity="0.38" d="M71.9 33.8c2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-4.5 1-9.1-.8-11.7-4.4 4.4 2.4 9.7 3.2 15.4 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-1.7Z"/>
    <g class="xguru-sm-cap">
      <path fill="#1e293b" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round" d="M32 23h32v5.5c-8 4-24 4-32 0Z"/>
      <polygon fill="#334155" stroke="#0f172a" stroke-width="1.8" stroke-linejoin="round" points="48,5 76,16.5 48,27 20,16.5"/>
      <path d="M48 15.5l22 4.5v13.5" fill="none" stroke="#f5b301" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      <circle fill="#fde047" cx="48" cy="15.5" r="2.6"/>
      <ellipse fill="#fde047" cx="70" cy="35.5" rx="2.6" ry="3.4"/>
    </g>
    <rect fill="#ffffff" x="35.5" y="38.5" width="5" height="8.6" rx="2.5"/>
    <rect fill="#ffffff" x="53.5" y="38.5" width="5" height="8.6" rx="2.5"/>
    <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#0f172a" stroke-width="2.8" cx="38" cy="43" r="8.2"/>
    <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#0f172a" stroke-width="2.8" cx="56" cy="43" r="8.2"/>
    <path d="M46.2 43h1.6" stroke="#0f172a" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M42.5 55.5c2.4 2.3 7.1 2.3 9.5 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
  </svg>`;

  const VELOCITY_MASCOT_SVGS = {
    sprout: `<svg class="xguru-vel-ic xguru-vm-sprout" viewBox="0 0 88 80" width="18" height="16" aria-hidden="true">
      <path class="xguru-vm-prop" d="M48 17V6" stroke="#16a34a" stroke-width="4.4" stroke-linecap="round"/>
      <path class="xguru-vm-prop" fill="#86efac" d="M48 10c-4-7.5-13.5-7.5-15.5-1 3 5.5 11.5 6.5 15.5 1Z"/>
      <path class="xguru-vm-prop" fill="#16a34a" d="M48 10c4-7.5 13.5-7.5 15.5-1-3 5.5-11.5 6.5-15.5 1Z"/>
      <path fill="#4ade80" d="M48 16c5.2 0 9.7 2.8 11.7 7 4.8-.6 9.7 1.6 12.2 5.8 2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-5 1.1-10.2-1.1-12.7-5.5-2.4-4.3-1.4-9.4 2.3-12.5-2.9-3.6-3.3-8.6-1-12.7 2.5-4.2 7.4-6.4 12.2-5.8C38.3 18.8 42.8 16 48 16Z"/>
      <path fill="#22c55e" fill-opacity="0.55" d="M71.9 28.8c2.4 4.1 1.9 9.1-.9 12.8 3.7 3 4.8 8.2 2.3 12.5-2.5 4.4-7.7 6.5-12.7 5.4-2.4 4.2-7.1 6.9-12.6 6.9-5.4 0-10.1-2.7-12.5-6.8-4.5 1-9.1-.8-11.7-4.4 4.4 2.4 9.7 3.2 15.4 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-1.7Z"/>
      <rect fill="#0f4c24" x="39" y="33" width="5.2" height="9" rx="2.6" transform="rotate(-6 41.6 37.5)"/>
      <rect fill="#0f4c24" x="51" y="33" width="5.2" height="9" rx="2.6" transform="rotate(6 53.6 37.5)"/>
      <path d="M43 47c2.2 2 6.8 2 9 0" fill="none" stroke="#0f4c24" stroke-width="2.8" stroke-linecap="round"/>
    </svg>`,
    surging: `<svg class="xguru-vel-ic xguru-vm-surging" viewBox="0 0 88 80" width="18" height="16" aria-hidden="true">
      <g class="xguru-vm-jet">
        <path fill="#ef4444" d="M27 51c-10 3.5-19 12-20 24 11-1 20-7.5 25-17.5Z"/>
        <path fill="#f97316" d="M26 53.5c-7.5 2.6-14 8.5-15 17 8-.9 14.5-5.5 18.5-12.5Z"/>
        <path fill="#fde047" d="M25.5 56c-4.8 1.8-9 5.5-9.5 11 5.2-.6 9.5-3.6 12-8Z"/>
      </g>
      <path fill="#dc2626" d="M23 42c-7 2-12 7-13 13 6-1 11-3.5 14-7.5Z"/>
      <path fill="#ef4444" d="M72 42c7 2 12 7 13 13-6-1-11-3.5-14-7.5Z"/>
      <path fill="#ef4444" d="M48 3c5 4 8.5 9 9.6 14.5-6.2-2.2-13-2.2-19.2 0C39.5 12 43 7 48 3Z"/>
      <path fill="#e2e8f0" d="M48 15c5.2 0 9.7 2.9 11.7 7.1 4.8-.6 9.7 1.6 12.2 5.9 2.4 4.2 1.9 9.2-.9 12.9 3.7 3.1 4.8 8.3 2.3 12.7-2.5 4.4-7.7 6.6-12.7 5.5-2.4 4.2-7.1 7-12.6 7-5.4 0-10.1-2.7-12.5-6.9-5 1.1-10.2-1.1-12.7-5.6-2.4-4.3-1.4-9.5 2.3-12.6-2.9-3.7-3.3-8.7-1-12.9 2.5-4.3 7.4-6.5 12.2-5.9C38.3 17.9 42.8 15 48 15Z"/>
      <path fill="#94a3b8" fill-opacity="0.55" d="M71.9 28c2.4 4.2 1.9 9.2-.9 12.9 3.7 3.1 4.8 8.3 2.3 12.7-2.5 4.4-7.7 6.6-12.7 5.5-2.4 4.2-7.1 7-12.6 7-5.4 0-10.1-2.7-12.5-6.9-4.5 1-9.2-.8-11.8-4.5 4.5 2.4 9.9 3.2 15.6 2.4 14.5-2 25.8-13.2 28-27.3 1.6-.9 3.2-1.4 4.6-1.8Z"/>
      <circle fill="#1d9bf0" stroke="#0f172a" stroke-width="2.2" cx="40" cy="36" r="5"/>
      <circle fill="#1d9bf0" stroke="#0f172a" stroke-width="2.2" cx="56" cy="36" r="5"/>
      <circle fill="#ffffff" cx="38.5" cy="34.4" r="1.6"/>
      <circle fill="#ffffff" cx="54.5" cy="34.4" r="1.6"/>
      <path d="M42.5 46.5c2.6 2.7 8.4 2.7 11 0" fill="none" stroke="#0f172a" stroke-width="2.8" stroke-linecap="round"/>
    </svg>`,
    viral: `<svg class="xguru-vel-ic xguru-vm-viral" viewBox="0 0 88 80" width="18" height="16" aria-hidden="true">
      <g class="xguru-vm-flame">
        <path fill="#dc2626" d="M48 0c7 7 10 12.5 7.2 19 3.8-2.8 6-6 6.8-9.8 6 5.2 8.6 12.2 5 19.6-7.5-4.2-24.5-4.2-31.5 0-3.5-6.8-.6-14.6 6.2-19.3 0 3.5 1.4 5.9 3.7 7.4C43.2 10.4 45 5.2 48 0Z"/>
        <path fill="#f97316" d="M48 6c4.2 4.6 6 8.2 4.4 12.6 2.3-1.7 3.7-3.8 4.2-6.2 3.8 3.4 5.2 7.8 3 12.6-4.8-2.6-15.4-2.6-19.8 0-2.2-4.4-.3-9.4 3.8-12.4 0 2.2.9 3.8 2.4 4.8C45 12.8 46.2 9.4 48 6Z"/>
        <path fill="#fde047" d="M48 12c2.2 2.6 3.2 4.8 2.2 7.4 2 1.8 2.6 4.4 1.4 7-2.6-1.4-8.2-1.4-10.6 0-1.2-2.4-.2-5.2 2-6.8 1.8-2.2 3.4-4.8 5-7.6Z"/>
      </g>
      <path class="xguru-vm-star" fill="#fde047" d="M13 18 15.2 23.8 21 26 15.2 28.2 13 34 10.8 28.2 5 26 10.8 23.8Z"/>
      <path class="xguru-vm-star2" fill="#fde047" d="M77 14 78.7 18.8 83.5 20.5 78.7 22.2 77 27 75.3 22.2 70.5 20.5 75.3 18.8Z"/>
      <path fill="#f97316" d="M48 16c5.2 0 9.7 2.9 11.7 7.1 4.8-.6 9.7 1.6 12.2 5.9 2.4 4.2 1.9 9.2-.9 12.9 3.7 3.1 4.8 8.3 2.3 12.7-2.5 4.4-7.7 6.6-12.7 5.5-2.4 4.2-7.1 7-12.6 7-5.4 0-10.1-2.7-12.5-6.9-5 1.1-10.2-1.1-12.7-5.6-2.4-4.3-1.4-9.5 2.3-12.6-2.9-3.7-3.3-8.7-1-12.9 2.5-4.3 7.4-6.5 12.2-5.9C38.3 18.9 42.8 16 48 16Z"/>
      <ellipse fill="#fde047" fill-opacity="0.45" cx="48" cy="46" rx="18" ry="13"/>
      <rect fill="#18181b" stroke="#fde047" stroke-width="2" x="33" y="31" width="12.5" height="9" rx="3"/>
      <rect fill="#18181b" stroke="#fde047" stroke-width="2" x="49.5" y="31" width="12.5" height="9" rx="3"/>
      <path d="M45.5 35h4" stroke="#fde047" stroke-width="2.2" stroke-linecap="round"/>
      <path fill="#ffffff" d="M41 45.5h14c-.7 5.2-3.6 8.3-7 8.3s-6.3-3.1-7-8.3Z"/>
    </svg>`,
  };

  const AI_ENGINE_SPIRITS = {
    grok: `<svg class="xguru-eng-spirit xguru-eng-grok" viewBox="0 0 112 76" width="72" height="49" aria-hidden="true">
      <ellipse cx="56" cy="67" rx="44" ry="5" fill="#0f172a" fill-opacity="0.13"/>
      <path fill="#f5b301" d="M13 10 14.8 14.8 19.6 16.6 14.8 18.4 13 23.2 11.2 18.4 6.4 16.6 11.2 14.8Z"/>
      <circle fill="#38bdf8" fill-opacity="0.7" cx="25" cy="9" r="2.2"/>
      <g transform="translate(80 35)">
        <circle cx="0" cy="0" r="22" fill="#0f1419" stroke="#475569" stroke-width="2"/>
        <circle cx="0" cy="0" r="19" fill="none" stroke="#1e293b" stroke-width="1"/>
        <path d="M-8.8 10.2 L9.4 -10.8" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round"/>
        <path d="M9.6 -5.2 A11.2 11.2 0 1 1 -6.2 -9.4" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
      </g>
      <g transform="translate(35 45) rotate(-18)">
        <g transform="scale(0.82) translate(-48 -39)">
          <path fill="#1d9bf0" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
          <path fill="#0284c7" fill-opacity="0.34" d="M71.9 24.5c2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-4.5 1-9.2-.8-11.8-4.5 4.5 2.4 9.8 3.2 15.5 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-3Z"/>
          <ellipse fill="#bae6fd" fill-opacity="0.48" cx="35" cy="24" rx="5.2" ry="3" transform="rotate(-22 35 24)"/>
          <ellipse fill="#fb7185" fill-opacity="0.42" cx="33" cy="43" rx="4.2" ry="2.5"/>
          <ellipse fill="#fb7185" fill-opacity="0.42" cx="62" cy="43" rx="4.2" ry="2.5"/>
          <path d="M36.5 36.5c2.2-3 5.8-3 8 0" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
          <path d="M51.5 36.5c2.2-3 5.8-3 8 0" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
          <path d="M43.5 45.5c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
          <path d="M26 48c-4.2 3.2-5 7.6-2.5 10.6 2.2 2.6 6 2.2 8.2-.4" fill="none" stroke="#1d9bf0" stroke-width="7.2" stroke-linecap="round"/>
          <path d="M68 42c6.5-1.5 11.2-5.5 12.6-10" fill="none" stroke="#1d9bf0" stroke-width="7.2" stroke-linecap="round"/>
        </g>
      </g>
    </svg>`,
    custom: `<svg class="xguru-eng-spirit xguru-eng-custom" viewBox="0 0 112 76" width="72" height="49" aria-hidden="true">
      <ellipse cx="56" cy="67" rx="44" ry="5" fill="#0f172a" fill-opacity="0.13"/>
      <path fill="#fde047" d="M13 11 14.8 15.6 19.4 17.4 14.8 19.2 13 23.8 11.2 19.2 6.6 17.4 11.2 15.6Z"/>
      <g>
        <rect x="57" y="13" width="44" height="43" rx="9" fill="#0f172a" stroke="#64748b" stroke-width="2"/>
        <circle cx="65.5" cy="21" r="2" fill="#ef4444"/>
        <circle cx="72.5" cy="21" r="2" fill="#fbbf24"/>
        <circle cx="79.5" cy="21" r="2" fill="#22c55e"/>
        <path d="M68.5 31c-2.5 0-3 1.5-3 3.2v2c0 1.4-1 2.2-2.2 2.4 1.2.2 2.2 1 2.2 2.4v2c0 1.7.5 3.2 3 3.2" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M89.5 31c2.5 0 3 1.5 3 3.2v2c0 1.4 1 2.2 2.2 2.4-1.2.2-2.2 1-2.2 2.4v2c0 1.7-.5 3.2-3 3.2" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round"/>
        <rect x="73" y="34.5" width="12" height="2.8" rx="1.4" fill="#fbbf24"/>
        <rect x="73" y="40.5" width="9" height="2.8" rx="1.4" fill="#a78bfa"/>
      </g>
      <g transform="translate(36 42) scale(0.74) translate(-48 -39)">
        <path fill="#8b5cf6" d="M48 11c5.2 0 9.7 3 11.7 7.4 4.8-.6 9.7 1.7 12.2 6.1 2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-5 1.1-10.2-1.2-12.7-5.8-2.4-4.5-1.4-9.8 2.3-13-2.9-3.8-3.3-9-1-13.3 2.5-4.4 7.4-6.7 12.2-6.1C38.3 14 42.8 11 48 11Z"/>
        <path fill="#7c3aed" fill-opacity="0.45" d="M71.9 24.5c2.4 4.3 1.9 9.5-.9 13.3 3.7 3.2 4.8 8.6 2.3 13.1-2.5 4.6-7.7 6.8-12.7 5.7-2.4 4.4-7.1 7.2-12.6 7.2-5.4 0-10.1-2.8-12.5-7.1-4.5 1-9.2-.8-11.8-4.5 4.5 2.4 9.8 3.2 15.5 2.4 14.3-2 25.4-13.1 27.6-27.1 1.7-1 3.5-1.4 5.1-3Z"/>
        <rect fill="#ffffff" x="35.5" y="30" width="5.2" height="8.8" rx="2.6"/>
        <rect fill="#ffffff" x="54.3" y="30" width="5.2" height="8.8" rx="2.6"/>
        <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#1e1b4b" stroke-width="2.8" cx="38" cy="34.5" r="8.2"/>
        <circle fill="#e0f2fe" fill-opacity="0.22" stroke="#1e1b4b" stroke-width="2.8" cx="57" cy="34.5" r="8.2"/>
        <path d="M46.2 34.5h2.6" stroke="#1e1b4b" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M42.5 48c2.4 2.4 7.2 2.4 9.6 0" fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>
      </g>
      <g transform="translate(56 49) rotate(-14)">
        <circle cx="0" cy="0" r="6" fill="#fbbf24" stroke="#b45309" stroke-width="1.8"/>
        <circle cx="-0.5" cy="0" r="2.2" fill="#ffffff"/>
        <path d="M5.5 0h13v3.8h-3V1.8h-2.5v2h-2.6V1.8H5.5Z" fill="#fbbf24" stroke="#b45309" stroke-width="1.4" stroke-linejoin="round"/>
      </g>
    </svg>`,
  };

  function renderVelocityBadgeInner(insight) {
    const ins = insight || {};
    const tier = ins.tier && VELOCITY_MASCOT_SVGS[ins.tier] ? ins.tier : 'sprout';
    const svg = VELOCITY_MASCOT_SVGS[tier];
    const label = String(ins.velocityLabel || '0/h');
    return `${svg}<span class="xguru-vel-num">${esc(label)}</span>`;
  }

  function fmtPopoverDateTime(ms, isEn, ageMs, tz) {
    if (!Number.isFinite(ms) || ms <= 0) return { text: '', full: '', isRelative: false };
    const zone = tz || CUR_TZ;
    const full = (!tz && !TZ)
      ? (() => {
        const d = new Date(ms);
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      })()
      : (tz && TZ && typeof TZ.fmtFull === 'function'
        ? TZ.fmtFull(ms, zone)
        : (() => {
          const d = new Date(ms);
          const pad = (n) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        })());
    const elapsedMs = Number.isFinite(ageMs) ? Math.max(0, ageMs) : Math.max(0, Date.now() - ms);
    const elapsedSec = Math.floor(elapsedMs / 1000);
    if (elapsedSec >= 86400) return { text: full, full, isRelative: false };
    let text;
    if (elapsedSec < 10) text = isEn ? 'Just now' : '刚刚';
    else if (elapsedSec < 60) text = isEn ? `${elapsedSec}s ago` : `${elapsedSec}秒前`;
    else if (elapsedSec < 3600) {
      const m = Math.floor(elapsedSec / 60);
      text = isEn ? `${m}m ago` : `${m}分钟前`;
    } else {
      const h = Math.floor(elapsedSec / 3600);
      text = isEn ? `${h}h ago` : `${h}小时前`;
    }
    return { text, full, isRelative: true };
  }

  function renderVelocityPopover(tweet, insight, lang, tz) {
    const ins = insight || {};
    const tw = tweet || {};
    const isEn = lang ? String(lang).toLowerCase().startsWith('en') : LANG === 'en';
    const txt = (zh, en) => (isEn ? en : zh);
    const tier = ins.tier && VELOCITY_MASCOT_SVGS[ins.tier] ? ins.tier : 'sprout';
    const tierNames = {
      sprout: txt('刚发芽', 'Sprout'),
      surging: txt('起量中', 'Trending'),
      viral: txt('核爆级', 'Viral'),
    };
    const svg = VELOCITY_MASCOT_SVGS[tier];
    const score = Math.max(0, Math.min(100, Math.round(Number(ins.score) || 0)));
    const views = Number.isFinite(Number(ins.views)) ? Number(ins.views) : (Number(tw.views) || 0);
    const likes = Number.isFinite(Number(ins.likes)) ? Number(ins.likes) : (Number(tw.likes) || 0);
    const retweets = Number.isFinite(Number(ins.retweets)) ? Number(ins.retweets) : (Number(tw.retweets) || 0);
    const replies = Number.isFinite(Number(ins.replies)) ? Number(ins.replies) : (Number(tw.replies) || 0);
    const bookmarks = Number.isFinite(Number(ins.bookmarks)) ? Number(ins.bookmarks) : (Number(tw.bookmarks) || 0);
    const engPct = `${((Number(ins.engRate) || 0) * 100).toFixed(1)}%`;
    const createdAt = Number(ins.createdAt || tw.createdAt) || 0;
    const posted = fmtPopoverDateTime(createdAt, isEn, ins.ageMs, tz);
    const timeText = posted.text || txt('实时本地估算', 'Live local metrics');
    const timeHtml = posted.isRelative
      ? `<span class="xguru-vp-time-wrap is-rel" data-tip="${esc(posted.full)}" aria-label="${esc(posted.full)}"><span class="xguru-vp-time">${esc(timeText)}</span></span>`
      : `<span class="xguru-vp-time-wrap"><span class="xguru-vp-time"${posted.full ? ` title="${esc(posted.full)}"` : ''}>${esc(timeText)}</span></span>`;

    const cells = [
      [txt('曝光', 'Views'), fmtCount(views)],
      [txt('点赞', 'Likes'), fmtCount(likes)],
      [txt('转发', 'Reposts'), fmtCount(retweets)],
      [txt('回复', 'Replies'), fmtCount(replies)],
      [txt('收藏', 'Bookmarks'), fmtCount(bookmarks)],
      [txt('互动率', 'Eng. Rate'), engPct],
    ];
    const gridHtml = cells.map(([k, v]) => `<div class="xguru-vp-cell"><span class="xguru-vp-k">${esc(k)}</span><b class="xguru-vp-v">${esc(v)}</b></div>`).join('');

    return `<div class="xguru-vp-card t-${esc(tier)}">
      <div class="xguru-vp-head">
        <span class="xguru-vp-mascot">${svg}</span>
        <div class="xguru-vp-main">
          <div class="xguru-vp-vel-row">
            <b class="xguru-vp-vel">${esc(ins.velocityLabel || '0/h')}</b>
            <span class="xguru-vp-tier">${esc(tierNames[tier])}</span>
          </div>
          <div class="xguru-vp-mood">${esc(ins.tierMood || '')}</div>
        </div>
      </div>
      <div class="xguru-vp-score-card">
        <div class="xguru-vp-score-top">
          <span>${esc(txt('爆款势能', 'Viral Score'))}</span>
          <b>${score}/100</b>
        </div>
        <div class="xguru-vp-bar"><i style="width:${score}%"></i></div>
        ${ins.attribution ? `<div class="xguru-vp-attr">${esc(ins.attribution)}</div>` : ''}
      </div>
      <div class="xguru-vp-grid">${gridHtml}</div>
      <div class="xguru-vp-foot">
        ${timeHtml}
        <button type="button" class="xguru-vp-btn" data-act="vel-breakdown">✦ ${esc(txt('拆解这条', 'Breakdown'))}</button>
      </div>
    </div>`;
  }

  function renderSkeleton() {
    return `<div class="skel-overlay" aria-label="${L('正在同步数据', 'Syncing data')}">
      <div class="skel-card">
        <div class="skel-row"><span class="sk sk-h1"></span><span class="sk sk-pill"></span></div>
        <div class="sk sk-chart"></div>
        <div class="sk sk-trend"></div>
        <div class="skel-sep"></div>
        <div class="skel-row"><span class="sk sk-h2"></span><span class="sk sk-pill"></span></div>
        <div class="skel-list">
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1"></span><span class="sk sk-l2"></span></div></div>
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1 w80"></span><span class="sk sk-l2 w55"></span></div></div>
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1 w90"></span><span class="sk sk-l2 w60"></span></div></div>
          <div class="skel-item"><span class="sk sk-dot"></span><div class="skel-lines"><span class="sk sk-l1 w75"></span><span class="sk sk-l2 w50"></span></div></div>
        </div>
      </div>
    </div>`;
  }

  const MODE_SVGS = {
    sidebar: `<svg class="mode-svg" viewBox="0 0 132 76" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="130" height="74" rx="7"/>
      <rect class="ms-g" x="7" y="9" width="14" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="17" width="16" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="25" width="12" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="33" width="15" height="4" rx="2"/>
      <line class="ms-ln" x1="28" y1="2" x2="28" y2="74"/>
      <rect class="ms-g" x="33" y="9" width="24" height="4" rx="2"/>
      <rect class="ms-card" x="33" y="17" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="24" r="3"/>
      <rect class="ms-g" x="46" y="22" width="28" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="28" width="20" height="3" rx="1.5"/>
      <rect class="ms-card" x="33" y="44" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="51" r="3"/>
      <rect class="ms-g" x="46" y="49" width="26" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="55" width="18" height="3" rx="1.5"/>
      <line class="ms-ln" x1="87" y1="2" x2="87" y2="74"/>
      <rect class="ms-g" x="92" y="8" width="33" height="6" rx="3"/>
      <rect class="ms-hl" x="92" y="18" width="33" height="33" rx="4.5"/>
      <circle class="ms-hl-dot" cx="97" cy="23.5" r="2"/>
      <rect class="ms-hl-bar" x="102" y="22" width="14" height="3" rx="1.5"/>
      <rect class="ms-hl-bar" x="96" y="30" width="7" height="14" rx="1.5"/>
      <rect class="ms-hl-bar" x="105" y="27" width="7" height="17" rx="1.5"/>
      <rect class="ms-hl-dash" x="114" y="31" width="7" height="13" rx="1.5"/>
      <rect class="ms-card" x="92" y="55" width="33" height="13" rx="4"/>
    </svg>`,
    float: `<svg class="mode-svg" viewBox="0 0 132 76" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="130" height="74" rx="7"/>
      <rect class="ms-g" x="7" y="9" width="14" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="17" width="16" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="25" width="12" height="4" rx="2"/>
      <rect class="ms-g" x="7" y="33" width="15" height="4" rx="2"/>
      <line class="ms-ln" x1="28" y1="2" x2="28" y2="74"/>
      <rect class="ms-g" x="33" y="9" width="24" height="4" rx="2"/>
      <rect class="ms-card" x="33" y="17" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="24" r="3"/>
      <rect class="ms-g" x="46" y="22" width="28" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="28" width="20" height="3" rx="1.5"/>
      <rect class="ms-card" x="33" y="44" width="49" height="23" rx="4"/>
      <circle class="ms-g" cx="40" cy="51" r="3"/>
      <rect class="ms-g" x="46" y="49" width="26" height="3" rx="1.5"/>
      <rect class="ms-g" x="46" y="55" width="18" height="3" rx="1.5"/>
      <line class="ms-ln" x1="87" y1="2" x2="87" y2="74"/>
      <rect class="ms-g" x="92" y="8" width="33" height="6" rx="3"/>
      <rect class="ms-card" x="92" y="18" width="33" height="20" rx="4"/>
      <rect class="ms-card" x="92" y="42" width="33" height="25" rx="4"/>
      <rect class="ms-shadow" x="85" y="29" width="40" height="40" rx="5.5"/>
      <rect class="ms-hl-float" x="83" y="27" width="40" height="40" rx="5.5"/>
      <circle class="ms-hl-dot" cx="89" cy="33" r="2.2"/>
      <rect class="ms-hl-bar" x="94" y="31.5" width="16" height="3" rx="1.5"/>
      <rect class="ms-hl-bar" x="88" y="41" width="8" height="16" rx="1.5"/>
      <rect class="ms-hl-bar" x="99" y="38" width="8" height="19" rx="1.5"/>
      <rect class="ms-hl-dash" x="110" y="43" width="8" height="14" rx="1.5"/>
    </svg>`,
  };

  const FLAG_SVGS = {
    CN: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#DE2910"/><polygon points="6,4.2 6.8,6.6 9.3,6.6 7.3,8.1 8.1,10.5 6,9 3.9,10.5 4.7,8.1 2.7,6.6 5.2,6.6" fill="#FFDE00"/><circle cx="10.8" cy="4.2" r=".95" fill="#FFDE00"/><circle cx="12.2" cy="6.2" r=".95" fill="#FFDE00"/><circle cx="12.2" cy="8.7" r=".95" fill="#FFDE00"/><circle cx="10.8" cy="10.7" r=".95" fill="#FFDE00"/></svg>',
    US: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#B22234"/><path d="M0 3h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0z" fill="#fff"/><rect width="12" height="13" fill="#3C3B6E"/><circle cx="3" cy="3" r=".9" fill="#fff"/><circle cx="6.2" cy="3" r=".9" fill="#fff"/><circle cx="9.4" cy="3" r=".9" fill="#fff"/><circle cx="4.6" cy="5.5" r=".9" fill="#fff"/><circle cx="7.8" cy="5.5" r=".9" fill="#fff"/><circle cx="3" cy="8" r=".9" fill="#fff"/><circle cx="6.2" cy="8" r=".9" fill="#fff"/><circle cx="9.4" cy="8" r=".9" fill="#fff"/><circle cx="4.6" cy="10.5" r=".9" fill="#fff"/><circle cx="7.8" cy="10.5" r=".9" fill="#fff"/></svg>',
    GB: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#012169"/><path d="M0 0L24 24M24 0L0 24" stroke="#fff" stroke-width="4.2"/><path d="M0 0L24 24M24 0L0 24" stroke="#C8102E" stroke-width="2"/><path d="M12 0v24M0 12h24" stroke="#fff" stroke-width="6.5"/><path d="M12 0v24M0 12h24" stroke="#C8102E" stroke-width="3.8"/></svg>',
    EU: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#003399"/><circle cx="12" cy="5" r="1.1" fill="#FFCC00"/><circle cx="15.5" cy="5.9" r="1.1" fill="#FFCC00"/><circle cx="18.1" cy="8.5" r="1.1" fill="#FFCC00"/><circle cx="19" cy="12" r="1.1" fill="#FFCC00"/><circle cx="18.1" cy="15.5" r="1.1" fill="#FFCC00"/><circle cx="15.5" cy="18.1" r="1.1" fill="#FFCC00"/><circle cx="12" cy="19" r="1.1" fill="#FFCC00"/><circle cx="8.5" cy="18.1" r="1.1" fill="#FFCC00"/><circle cx="5.9" cy="15.5" r="1.1" fill="#FFCC00"/><circle cx="5" cy="12" r="1.1" fill="#FFCC00"/><circle cx="5.9" cy="8.5" r="1.1" fill="#FFCC00"/><circle cx="8.5" cy="5.9" r="1.1" fill="#FFCC00"/></svg>',
    JP: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#fff"/><circle cx="12" cy="12" r="6" fill="#BC002D"/></svg>',
    KR: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#fff"/><path d="M12 7.2a4.8 4.8 0 0 1 0 9.6 2.4 2.4 0 0 1 0-4.8 2.4 2.4 0 0 0 0-4.8z" fill="#CD2E3A"/><path d="M12 16.8a4.8 4.8 0 0 1 0-9.6 2.4 2.4 0 0 0 0 4.8 2.4 2.4 0 0 1 0 4.8z" fill="#0047A0"/><path d="M4.2 7.2l2.4-2.4M5.4 8.4l2.4-2.4M17.4 4.8l2.4 2.4M16.2 6l2.4 2.4M4.2 16.8l2.4 2.4M5.4 15.6l2.4 2.4M17.4 19.2l2.4-2.4M16.2 18l2.4-2.4" stroke="#111" stroke-width="1.2" stroke-linecap="round"/></svg>',
    SG: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="12" fill="#EF3340"/><rect y="12" width="24" height="12" fill="#fff"/><circle cx="7.8" cy="6.2" r="3.4" fill="#fff"/><circle cx="9.2" cy="6.2" r="2.8" fill="#EF3340"/><circle cx="9.6" cy="4.3" r=".7" fill="#fff"/><circle cx="11.4" cy="5.5" r=".7" fill="#fff"/><circle cx="10.8" cy="7.6" r=".7" fill="#fff"/><circle cx="8.6" cy="7.6" r=".7" fill="#fff"/><circle cx="8.1" cy="5.5" r=".7" fill="#fff"/></svg>',
    HK: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#DE2910"/><g fill="#fff" transform="translate(12 12)"><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(72)"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(144)"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(216)"/><ellipse cx="0" cy="-4.6" rx="1.6" ry="3.3" transform="rotate(288)"/></g></svg>',
    TW: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#FE0000"/><rect width="12.5" height="12.5" fill="#000095"/><circle cx="6.4" cy="6.4" r="3.3" fill="#fff"/><circle cx="6.4" cy="6.4" r="2.1" fill="#000095"/><circle cx="6.4" cy="6.4" r="1.5" fill="#fff"/></svg>',
    AU: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#00008B"/><rect width="11.5" height="11" fill="#012169"/><path d="M0 0l11.5 11M11.5 0L0 11" stroke="#fff" stroke-width="2.2"/><path d="M5.75 0v11M0 5.5h11.5" stroke="#fff" stroke-width="3.2"/><path d="M5.75 0v11M0 5.5h11.5" stroke="#E4002B" stroke-width="1.8"/><circle cx="6" cy="17.5" r="1.9" fill="#fff"/><circle cx="17.5" cy="6.5" r="1.2" fill="#fff"/><circle cx="20" cy="11.5" r="1.2" fill="#fff"/><circle cx="17" cy="14" r="1.2" fill="#fff"/><circle cx="18" cy="19" r="1.3" fill="#fff"/></svg>',
    AE: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" width="17.5" height="8" fill="#00732F"/><rect x="6.5" y="8" width="17.5" height="8" fill="#fff"/><rect x="6.5" y="16" width="17.5" height="8" fill="#111"/><rect width="7" height="24" fill="#FF0000"/></svg>',
    IN: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="8" fill="#FF9933"/><rect y="8" width="24" height="8" fill="#fff"/><rect y="16" width="24" height="8" fill="#138808"/><circle cx="12" cy="12" r="2.7" fill="none" stroke="#000080" stroke-width="1.3"/><circle cx="12" cy="12" r=".9" fill="#000080"/></svg>',
    CA: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="6" height="24" fill="#FF0000"/><rect x="6" width="12" height="24" fill="#fff"/><rect x="18" width="6" height="24" fill="#FF0000"/><path d="M12 6.5l1.3 2.8 2.4-.7-.7 2.2 2 .9-1.5 1.3.4 1.6-3.1-.5V17h-1.6v-2.9l-3.1.5.4-1.6L7 11.7l2-.9-.7-2.2 2.4.7z" fill="#FF0000"/></svg>',
    BR: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#009B3A"/><polygon points="12,3.5 21,12 12,20.5 3,12" fill="#FEDF00"/><circle cx="12" cy="12" r="4.3" fill="#002776"/><path d="M8.1 11.2c2.4-.9 5.5-.3 7.8 1.5" fill="none" stroke="#fff" stroke-width="1.1"/></svg>',
    UTC: '<svg class="tz-flag" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" fill="#1d9bf0"/><circle cx="12" cy="12" r="7.2" fill="none" stroke="#fff" stroke-width="1.5"/><ellipse cx="12" cy="12" rx="3.4" ry="7.2" fill="none" stroke="#fff" stroke-width="1.3"/><path d="M4.8 12h14.4M6.5 8.5h11M6.5 15.5h11" fill="none" stroke="#fff" stroke-width="1.2"/></svg>',
  };

  function flagIconHtml(flagCode) {
    const svg = FLAG_SVGS[flagCode] || FLAG_SVGS.UTC;
    return `<span class="tz-flag-wrap" aria-hidden="true">${svg}</span>`;
  }

  function renderXaiConfig(m) {
    const id = String(m.settings.xaiModel || '').trim();
    return `<div class="set-gq-empty">
      <span>${id ? esc(id) : L('请配置 xAI 官方 API，调用可能计费。', 'Configure the official xAI API. Charges may apply.')}</span>
      <button type="button" class="link-btn" data-act="open-api-options">${L('配置 xAI ↗', 'Set up xAI ↗')}</button>
    </div>`;
  }

  function renderTimezonePicker(settingVal, lang, now) {
    const curVal = (typeof settingVal === 'string' && settingVal.trim() && settingVal.trim() !== 'auto' && TZ && TZ.isValidTimezone(settingVal.trim()))
      ? settingVal.trim()
      : 'auto';
    const isAuto = curVal === 'auto';
    const autoId = TZ ? TZ.defaultTimezoneForBrowser(undefined, lang) : (lang === 'en' ? 'America/New_York' : 'Asia/Shanghai');
    const getMeta = (id) => (TZ && typeof TZ.getOptionMeta === 'function'
      ? TZ.getOptionMeta(id, lang, now)
      : { id, flag: 'UTC', city: id, region: '', offset: 'UTC', searchText: id.toLowerCase() });

    const activeMeta = getMeta(isAuto ? autoId : curVal);
    const autoMeta = getMeta(autoId);
    const presets = TZ && Array.isArray(TZ.TIMEZONE_OPTIONS) ? TZ.TIMEZONE_OPTIONS.slice() : [];
    if (!isAuto && !presets.some((p) => p.id === curVal)) {
      presets.unshift({ id: curVal });
    }

    const renderRow = (val, meta, selected, rowAuto) => {
      const tag = rowAuto ? `<span class="tz-tag">${L('默认', 'Auto')}</span>` : (meta.region ? `<span class="tz-reg">${esc(meta.region)}</span>` : '');
      return `<button type="button" class="tz-opt${selected ? ' on' : ''}" role="option" aria-selected="${selected ? 'true' : 'false'}" data-act="tz-pick" data-v="${esc(val)}" data-tz-id="${esc(meta.id)}" data-tz-flag="${esc(meta.flag)}" data-tz-city="${esc(meta.city)}" data-tz-reg="${esc(meta.region)}" data-tz-off="${esc(meta.offset)}" data-tz-is-auto="${rowAuto ? '1' : '0'}">
        ${flagIconHtml(meta.flag)}
        <span class="tz-opt-main">
          <span class="tz-opt-city">${esc(meta.city)}</span>
          ${tag}
        </span>
        <span class="tz-offset">${esc(meta.offset)}</span>
      </button>`;
    };

    const optionsHtml = [
      renderRow('auto', autoMeta, isAuto, true),
      ...presets.map((p) => renderRow(p.id, getMeta(p.id), !isAuto && curVal === p.id, false)),
    ].join('');

    const triggerSub = isAuto
      ? `<span class="tz-tag">${L('默认', 'Auto')}</span>`
      : (activeMeta.region ? `<span class="tz-reg">${esc(activeMeta.region)}</span>` : '');

    return `<div class="tz-picker" data-set-select="timezone" data-val="${esc(curVal)}">
      <button type="button" class="tz-trigger" data-act="tz-toggle" aria-haspopup="listbox" aria-expanded="false">
        <span class="tz-trig-flag" data-tz-trig-flag="1">${flagIconHtml(activeMeta.flag)}</span>
        <span class="tz-trig-main">
          <span class="tz-trig-city" data-tz-trig-city="1">${esc(activeMeta.city)}</span>
          <span class="tz-trig-sub" data-tz-trig-sub="1">${triggerSub}</span>
        </span>
        <span class="tz-offset" data-tz-trig-off="1">${esc(activeMeta.offset)}</span>
        <svg class="tz-chev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <div class="tz-pop hidden" data-tz-pop="1" role="listbox" aria-label="${L('选择时区', 'Select time zone')}">
        <div class="tz-search-wrap">
          <svg class="tz-search-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input type="text" class="tz-search-inp" data-tz-search="1" placeholder="${L('搜索城市、地区或 UTC+8…', 'Search city, region, or UTC-5…')}" autocomplete="off" spellcheck="false">
        </div>
        <div class="tz-list" data-tz-list="1">
          ${optionsHtml}
          <div class="tz-empty hidden" data-tz-empty="1">${L('未找到匹配时区', 'No matching time zone')}</div>
        </div>
      </div>
    </div>`;
  }

  function renderSettings(m, ui) {
    const s = m.settings;
    const provider = ['grok-web','x-grok','openai-compatible'].includes(s.aiProvider) ? s.aiProvider : 'glm';
    const embedSidebar = s.embedSidebar !== false;
    const lang = s.lang === 'zh' || s.lang === 'en' ? s.lang : 'auto';
    const exportDone = !!(ui && ui.exportNote);
    const setTab = (ui && ui.settingsTab === 'spirit') ? 'spirit' : 'general';
    const autoPeekEnabled = s.copilotAutoPeek !== false;
    const autoPeekMutedToday = autoPeekEnabled && !!m.copilotIsMuted;
    const autoPeekOn = autoPeekEnabled && !autoPeekMutedToday;
    const feedBtnOn = s.copilotFeedBtn !== false;
    const velBadgeOn = s.feedVelocityBadge !== false;
    const isLowFreq = s.copilotPeekFreq === 'low';
    const muteUntilLabel = autoPeekMutedToday ? fmtMuteUntil(m.copilotMutedUntil, m.now) : '';
    const autoPeekHintHtml = autoPeekMutedToday
      ? `<span class="set-toggle-hint muted" data-peek-hint="1">${esc(L(`已免打扰至 ${muteUntilLabel}，开启后立即恢复`, `Muted until ${muteUntilLabel} — turn on to resume`))}</span>`
      : (autoPeekOn
        ? (isLowFreq
          ? `<span class="set-toggle-hint" data-peek-hint="1">${L('已调低频次（每天最多 1 次，仅大爆点提醒）', 'Low frequency (max 1/day, major hits only)')}</span>`
          : `<span class="set-toggle-hint" data-peek-hint="1">${L('发现高匹配热点时主动探头递稿', 'Pop up with drafts on matching hot posts')}</span>`)
        : `<span class="set-toggle-hint" data-peek-hint="1">${L('已关闭自动弹出，仍可从热点或推文旁打开', 'Auto-pop off — still available from Hot or tweets')}</span>`);
    const rgAutoEnabled = s.replyGuardAutoPeek !== false;
    const rgMuted = rgAutoEnabled && !!m.replyGuardIsMuted;
    const rgAutoOn = rgAutoEnabled && !rgMuted;
    const isLowRgFreq = s.replyGuardPeekFreq === 'low';
    const rgMuteLabel = rgMuted ? fmtMuteUntil(m.replyGuardMutedUntil, m.now) : '';
    const rgHintHtml = rgMuted
      ? `<span class="set-toggle-hint muted" data-rg-hint="1">${esc(L(`已免打扰至 ${rgMuteLabel}，开启后立即恢复`, `Paused until ${rgMuteLabel} — turn on to resume`))}</span>`
      : (rgAutoOn
        ? (isLowRgFreq
          ? `<span class="set-toggle-hint" data-rg-hint="1">${L('已调低巡检频率（每天最多 1 批）', 'Low scan frequency (max 1 batch/day)')}</span>`
          : `<span class="set-toggle-hint" data-rg-hint="1">${L('发现未回复新评论时批量起草并提醒审查', 'Scan unreplied comments & prepare batch drafts')}</span>`)
        : `<span class="set-toggle-hint" data-rg-hint="1">${L('已关闭自动巡检，仍可从顶栏随时手动开启审查', 'Auto-scan off — still available from the header button')}</span>`);
    return `<div class="settings">
      <div class="set-head">
        <button type="button" class="back-btn" data-act="settings-back">${ICONS.back}<span>${L('返回', 'Back')}</span></button>
      </div>
      <div class="set-tabs segs" role="tablist" aria-label="${L('设置分类', 'Settings category')}">
        <button type="button" class="seg set-tab${setTab === 'general' ? ' on' : ''}" role="tab" aria-selected="${setTab === 'general' ? 'true' : 'false'}" data-act="settings-tab" data-v="general">${ICONS.tabGeneral}<span>${L('通用设置', 'General')}</span></button>
        <button type="button" class="seg set-tab${setTab === 'spirit' ? ' on' : ''}" role="tab" aria-selected="${setTab === 'spirit' ? 'true' : 'false'}" data-act="settings-tab" data-v="spirit">${ICONS.sparkle}<span>${L('小精灵设置', 'AI Spirit')}</span></button>
      </div>
      <div class="set-pane${setTab === 'general' ? '' : ' hidden'}" data-set-pane="general">
        <div class="set-group">
          <div class="set-field">
            <div class="set-lbl">${L('面板显示方式', 'Panel position')}</div>
            <div class="mode-grid" data-set-mode="embedSidebar" data-val="${embedSidebar ? 'sidebar' : 'float'}">
              <button type="button" class="mode-card${embedSidebar ? ' on' : ''}" data-act="set-mode" data-v="sidebar">
                ${MODE_SVGS.sidebar}
                <span class="mode-name">${L('嵌入右侧栏', 'In sidebar')}</span>
                <span class="mode-desc">${L('融入页面，不遮挡内容', 'Blends in, never covers content')}</span>
              </button>
              <button type="button" class="mode-card${!embedSidebar ? ' on' : ''}" data-act="set-mode" data-v="float">
                ${MODE_SVGS.float}
                <span class="mode-name">${L('悬浮弹窗', 'Floating')}</span>
                <span class="mode-desc">${L('右下角悬浮，自由拖动', 'Bottom-right, draggable')}</span>
              </button>
            </div>
          </div>
          <div class="set-field">
            <div class="set-lbl">${L('语言', 'Language')}</div>
            <div class="segs lang-segs" data-set-choice="lang" data-val="${esc(lang)}">
              ${[['auto', L('跟随浏览器', 'Auto')], ['zh', '简体中文'], ['en', 'English']].map(([v, n]) => `<button type="button" class="seg${lang === v ? ' on' : ''}" data-act="set-choice" data-v="${v}">${n}</button>`).join('')}
            </div>
          </div>
          <div class="set-field">
            <div class="set-lbl">${L('统计时区', 'Time zone')}</div>
            ${renderTimezonePicker(s.timezone, LANG, m.now)}
            <div class="set-hint">${L('用于今日实时、发帖时段与每日重置', 'Used for today stats, posting hours & daily resets')}</div>
          </div>
          <div class="set-toggle-list set-gen-toggles">
            <label class="set-toggle-row">
              <div class="set-toggle-info">
                <span class="set-toggle-title">${L('推文流速徽章', 'Tweet velocity badge')}</span>
                <span class="set-toggle-hint">${L('在推文旁显示实时曝光流速与小精灵爆款拆解', 'Show live views/h badge & Spirit breakdown on tweets')}</span>
              </div>
              <span class="switch">
                <input type="checkbox" data-set-bool="feedVelocityBadge"${velBadgeOn ? ' checked' : ''}>
                <span class="slider"></span>
              </span>
            </label>
            <div class="set-vel-stage" aria-hidden="true">
              <div class="set-vel-mock">
                <span class="set-vel-ava"></span>
                <div class="set-vel-body">
                  <div class="set-vel-head">
                    <span class="set-vel-bar w-name"></span>
                    <span class="set-vel-bar w-meta"></span>
                    <span class="set-vel-slot">
                      <span class="vel-pill vel-rising set-vel-live">${VELOCITY_MASCOT_SVGS.surging}<span class="xguru-vel-num">2.8k/h</span></span>
                      <span class="set-vel-dots"><i></i><i></i><i></i></span>
                    </span>
                  </div>
                  <div class="set-vel-lines">
                    <span class="set-vel-bar w-l1"></span>
                    <span class="set-vel-bar w-l2"></span>
                  </div>
                  <div class="set-vel-acts">
                    <span class="set-vel-act"></span>
                    <span class="set-vel-act"></span>
                    <span class="set-vel-act"></span>
                    <span class="set-vel-act"></span>
                  </div>
                </div>
              </div>
              <div class="set-vel-tiers">
                <span class="vel-pill vel-calm">${VELOCITY_MASCOT_SVGS.sprout}<span class="xguru-vel-num">&lt;1k/h</span></span>
                <span class="vel-pill vel-rising">${VELOCITY_MASCOT_SVGS.surging}<span class="xguru-vel-num">1k–10k/h</span></span>
                <span class="vel-pill vel-hot">${VELOCITY_MASCOT_SVGS.viral}<span class="xguru-vel-num">10k+/h</span></span>
              </div>
            </div>
          </div>
        </div>
        <div class="set-cards">
          <button type="button" class="diag-card" data-act="open-api-options">
            <span class="diag-ic" aria-hidden="true">${ICONS.settings}</span>
            <span class="diag-txt"><b>${L('模型配置', 'AI setup')}</b><span>${L('X Grok 网页、智谱、xAI 和自定义 API', 'Grok on X, GLM, xAI & custom API')}</span></span>
            <span class="diag-go">${L('打开选项 ↗', 'Options ↗')}</span>
          </button>
          <button type="button" class="diag-card${exportDone ? ' done' : ''}" data-act="export-log">
            <span class="diag-ic" aria-hidden="true">${ICONS.log}</span>
            <span class="diag-txt">
              <b>${L('导出日志', 'Export log')}</b>
              <span>${exportDone ? esc(ui.exportNote) : L('仅含状态，不含隐私', 'No private data')}</span>
            </span>
            <span class="diag-go">${exportDone ? L('已导出 ✓', 'Exported ✓') : L('导出 JSON', 'Export JSON')}</span>
          </button>
        </div>
      </div>
      <div class="set-pane${setTab === 'spirit' ? '' : ' hidden'}" data-set-pane="spirit">
        <div class="set-group">
          <div class="set-persona-box">
            <div class="set-persona-head">
              <span class="set-mascot" aria-hidden="true">${MASCOT_CLOUD_SVG}</span>
              <div class="set-persona-meta">
                <div class="set-subhead">
                  <span>${L('小精灵设定', 'Spirit instructions')}</span>
                </div>
                <div class="set-hint">${L('创作小精灵将严格遵循自定义的创作设定要求', 'The writing spirit strictly follows your custom style instructions')}</div>
              </div>
            </div>
            <textarea class="set-textarea" rows="3" maxlength="2000" data-set-textarea="copilotPersona" placeholder="${L('例如：口语化短句、每段不超过 2 句、少用破折号、多讲实操细节、结尾加一句开放提问…', 'e.g. Short conversational sentences, max 2 lines per paragraph, concrete takeaways, end with a question…')}">${esc(s.copilotPersona || '')}</textarea>
          </div>
          <div class="set-toggle-list">
            <label class="set-toggle-row">
              <div class="set-toggle-info">
                <span class="set-toggle-title">${L('小精灵自动弹出', 'Auto-show Spirit')}</span>
                ${autoPeekHintHtml}
              </div>
              <span class="switch">
                <input type="checkbox" data-set-bool="copilotAutoPeek"${autoPeekOn ? ' checked' : ''}${autoPeekMutedToday ? ' data-was-muted="1"' : ''}>
                <span class="slider"></span>
              </span>
            </label>
            <label class="set-toggle-row">
              <div class="set-toggle-info">
                <span class="set-toggle-title">${L('自动解读爆款公式', 'Analyze top posts automatically')}</span>
                <div class="set-hint">${L('将热门帖发给已配置的模型，调用可能计费', 'Send top posts to your model. Charges may apply.')}</div>
              </div>
              <span class="switch"><input type="checkbox" data-set-bool="autoFormula"${s.autoFormula ? ' checked' : ''}><span class="slider"></span></span>
            </label>
            ${autoPeekOn && isLowFreq ? `<div class="set-freq-bar"><span>${L('当前为低打扰频率', 'Low-frequency mode active')}</span><button type="button" class="link-btn" data-act="set-peek-freq-normal">${L('恢复正常频率', 'Restore normal')}</button></div>` : ''}
            <label class="set-toggle-row">
              <div class="set-toggle-info">
                <span class="set-toggle-title">${L('推文旁快捷入口', 'Tweet action buttons')}</span>
                <span class="set-toggle-hint">${L('在推文和评论旁显示「帮我写稿 / 评价」', 'Show Draft / Reply buttons on tweets')}</span>
              </div>
              <span class="switch">
                <input type="checkbox" data-set-bool="copilotFeedBtn"${feedBtnOn ? ' checked' : ''}>
                <span class="slider"></span>
              </span>
            </label>
            <div class="set-toggle-row">
              <div class="set-toggle-info">
                <div class="set-toggle-head">
                  <span class="set-toggle-title">${L('评论区自动巡检', 'Auto-scan comments')}</span>
                  <button type="button" class="set-more-link" data-act="rg-settings-open">${L('更多设置', 'More settings')}</button>
                </div>
                ${rgHintHtml}
              </div>
              <label class="switch">
                <input type="checkbox" data-set-bool="replyGuardAutoPeek"${rgAutoOn ? ' checked' : ''}${rgMuted ? ' data-was-muted="1"' : ''}>
                <span class="slider"></span>
              </label>
            </div>
            ${rgAutoOn && isLowRgFreq ? `<div class="set-freq-bar"><span>${L('当前为低打扰巡检频率', 'Low-frequency patrol active')}</span><button type="button" class="link-btn" data-act="set-rg-freq-normal">${L('恢复正常频率', 'Restore normal')}</button></div>` : ''}
          </div>
          <div class="set-field">
            <div class="set-lbl-head">
              <div class="set-lbl">${L('AI 模型 · 全局大脑', 'Global AI Brain')}</div>
              <span class="set-lbl-sub">${L('定时发帖、写稿和评论共用', 'Schedules, drafts & replies')}</span>
            </div>
            <div class="ai-engine-grid" data-set-choice="aiProvider" data-val="${provider}">
              <button type="button" class="ai-engine-card${provider === 'grok-web' ? ' on' : ''}" data-act="set-choice" data-v="grok-web">
                <span class="ai-eng-art" aria-hidden="true">${AI_ENGINE_SPIRITS.grok}</span>
                <span class="ai-eng-name">X Grok</span>
                <span class="ai-eng-sub">${L('网页私密对话', 'Private web chat')}</span>
              </button>
              <button type="button" class="ai-engine-card${provider === 'x-grok' ? ' on' : ''}" data-act="set-choice" data-v="x-grok">
                <span class="ai-eng-art" aria-hidden="true">${AI_ENGINE_SPIRITS.grok}</span>
                <span class="ai-eng-name">Grok</span>
                <span class="ai-eng-sub">xAI API</span>
              </button>
              <button type="button" class="ai-engine-card${provider === 'glm' ? ' on' : ''}" data-act="set-choice" data-v="glm">
                <span class="ai-eng-art" aria-hidden="true">${AI_ENGINE_SPIRITS.custom}</span>
                <span class="ai-eng-name">${L('智谱 GLM', 'GLM')}</span>
                <span class="ai-eng-sub">API</span>
              </button>
              <button type="button" class="ai-engine-card${s.aiProvider === 'openai-compatible' ? ' on' : ''}" data-act="set-choice" data-v="openai-compatible">
                <span class="ai-eng-art" aria-hidden="true">${AI_ENGINE_SPIRITS.custom}</span>
                <span class="ai-eng-name">${L('自定义 API', 'Custom API')}</span>
                <span class="ai-eng-sub">${L('自带 Key', 'BYO Key')}</span>
              </button>
            </div>
            <button type="button" class="link-btn hx-options" data-act="open-api-options">${L('配置智谱、xAI 或自定义 API ↗', 'Configure GLM, xAI or a custom API ↗')}</button>
            <div class="set-grok-quota-box${provider === 'x-grok' ? '' : ' hidden'}" data-grok-quota-box="1">
              ${renderXaiConfig(m)}
            </div>
            <div class="set-api-box${s.aiProvider === 'openai-compatible' ? '' : ' hidden'}" data-api-box="1">
              <input type="text" class="set-inp" data-set-str="aiBaseUrl" value="${esc(s.aiBaseUrl || '')}" placeholder="Base URL (https://api.deepseek.com/v1)">
              <input type="text" class="set-inp" data-set-str="aiModel" value="${esc(s.aiModel || '')}" placeholder="${L('模型名（如 deepseek-chat）', 'Model (e.g. gpt-4o-mini)')}">
              <input type="password" class="set-inp" data-set-aikey="1" value="${esc((ui && ui.aiKeyMasked) || '')}" placeholder="${L('API Key（仅存本机）', 'API Key (stored locally)')}">
              <label class="set-toggle-row">
                <span class="set-toggle-info">
                  <span class="set-toggle-title">${L('他人评论区自动起草', 'Draft in other threads')}</span>
                  <span class="set-toggle-hint">${L('需开启推文旁的小精灵。打开他人帖子时，将原文和最多 3 条直接评论发给此 API，可能计费。逐条确认后发布。保存后在扩展选项授权 API 域名。', 'Requires feed buttons. Opening another user’s post sends its text and up to 3 direct replies to this API. Charges may apply. Review before posting. Grant site access in extension options after saving.')}</span>
                </span>
                <span class="switch"><input type="checkbox" data-set-bool="threadDrafts"${s.threadDrafts ? ' checked' : ''}><span class="slider"></span></span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function renderSettingsFoot() {
    return `<div class="btns set-foot">
      <button type="button" data-act="clear" class="danger">${L('清空数据', 'Clear data')}</button>
      <span class="btns-right">
        <button type="button" data-act="settings-back">${L('取消', 'Cancel')}</button>
        <button type="button" data-act="save-settings" class="primary">${L('保存', 'Save')}</button>
      </span>
    </div>`;
  }

  function ownerImage(m, cls) {
    const initial = esc((m?.handle || '?')[0].toUpperCase());
    return m?.avatar
      ? `<img class="${cls}" src="${esc(m.avatar)}" alt="" data-owner-initial="${initial}" referrerpolicy="no-referrer">`
      : `<span class="${cls} owner-initial" aria-hidden="true">${initial}</span>`;
  }

  function logoHtml() {
    const url = typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function'
      ? chrome.runtime.getURL('icons/icon48.png')
      : null;
    return url ? `<img class="logo" src="${esc(url)}" alt="">` : '<span class="dot"></span>';
  }

  const ONBOARD_SVGS = {
    analytics: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-g" x="6" y="7" width="18" height="3.5" rx="1.7"/>
      <rect class="ms-hl" x="6" y="14" width="52" height="25" rx="4"/>
      <polyline class="ob-ln" points="11,33 20,27 29,30 39,20 49,24 54,19"/>
      <circle class="ms-hl-dot" cx="54" cy="19" r="2.2"/>
    </svg>`,
    content: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-g" x="6" y="7" width="20" height="3.5" rx="1.7"/>
      <rect class="ms-hl" x="6" y="14" width="52" height="25" rx="4"/>
      <circle class="ms-hl-dot" cx="12" cy="21" r="2.2"/>
      <rect class="ms-hl-bar" x="17" y="19.5" width="32" height="3" rx="1.5"/>
      <circle class="ms-hl-dot" cx="12" cy="27" r="2.2"/>
      <rect class="ms-hl-bar" x="17" y="25.5" width="24" height="3" rx="1.5"/>
      <circle class="ms-hl-dot" cx="12" cy="33" r="2.2"/>
      <rect class="ms-hl-dash" x="17" y="31.5" width="20" height="3" rx="1.5"/>
    </svg>`,
    rewards: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-g" x="6" y="7" width="22" height="3.5" rx="1.7"/>
      <rect class="ms-hl" x="6" y="14" width="52" height="25" rx="4"/>
      <rect class="ms-hl-bar" x="12" y="25" width="9" height="10" rx="2"/>
      <rect class="ms-hl-bar" x="26" y="21" width="9" height="14" rx="2"/>
      <rect class="ms-hl-dash" x="40" y="23" width="11" height="12" rx="2"/>
    </svg>`,
    done: `<svg class="ob-svg" viewBox="0 0 64 46" aria-hidden="true">
      <rect class="ms-bg" x="1" y="1" width="62" height="44" rx="6"/>
      <rect class="ms-card" x="6" y="7" width="28" height="32" rx="3.5"/>
      <rect class="ms-g" x="10" y="12" width="18" height="3" rx="1.5"/>
      <rect class="ms-g" x="10" y="19" width="20" height="3" rx="1.5"/>
      <rect class="ms-g" x="10" y="26" width="14" height="3" rx="1.5"/>
      <rect class="ms-hl" x="38" y="7" width="20" height="24" rx="4"/>
      <circle class="ms-hl-dot" cx="43" cy="12" r="1.8"/>
      <rect class="ms-hl-bar" x="41" y="18" width="4" height="9" rx="1"/>
      <rect class="ms-hl-bar" x="47" y="16" width="4" height="11" rx="1"/>
      <rect class="ms-hl-dash" x="53" y="19" width="3" height="8" rx="1"/>
      <rect class="ms-card" x="38" y="34" width="20" height="5" rx="2"/>
    </svg>`,
  };

  function renderOnboarding(m) {
    const step1Done = !!(m.updated && m.updated.ocr) || m.status !== 'unknown';
    const step2Done = !!m.hasOverview;
    const stepContentDone = !!m.hasContentSynced;
    const doneCount = (step1Done ? 1 : 0) + (step2Done ? 1 : 0) + (stepContentDone ? 1 : 0);
    return `<div class="ob">
      <div class="ob-top">
        <div>
          <div class="ob-title">${L('3 步开启自动数据看板', '3 steps to your auto dashboard')}</div>
          <div class="ob-sub">${L('打开各页面可同步能查看的数据。缺少数据时，创作工具仍可使用。', 'Open each page to sync available data. You can still use the writing tools without analytics.')}</div>
        </div>
        <span class="ob-prog">${doneCount}/3</span>
      </div>
      <a class="ob-step${step1Done ? ' done' : ''}" data-onboard-target="step1" href="${LINKS.rewards}">
        ${ONBOARD_SVGS.rewards}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num">1</span><b>${L('同步收益与状态', 'Sync earnings & status')}</b></div>
          <div class="ob-sd">${L('打开原创内容奖励页，先确认开通状态与收益/门槛', 'Open Creator Rewards to check status, payouts & eligibility')}</div>
        </div>
        <span class="ob-cta">${step1Done ? L('✓ 已同步', '✓ Synced') : L('去打开 →', 'Open →')}</span>
      </a>
      <a class="ob-step${step2Done ? ' done' : ''}" data-onboard-target="step2" href="${LINKS.analytics}">
        ${ONBOARD_SVGS.analytics}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num">2</span><b>${L('同步曝光趋势', 'Sync views & trends')}</b></div>
          <div class="ob-sd">${L('打开 X 数据分析页读取每日曝光与蓝V占比', 'Open X Analytics to read daily views & verified share')}</div>
        </div>
        <span class="ob-cta">${step2Done ? L('✓ 已同步', '✓ Synced') : L('去打开 →', 'Open →')}</span>
      </a>
      <a class="ob-step${stepContentDone ? ' done' : ''}" data-onboard-target="stepContent" href="${LINKS.content}">
        ${ONBOARD_SVGS.content}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num">3</span><b>${L('同步近期爆款', 'Sync top posts')}</b></div>
          <div class="ob-sd">${L('打开数据分析 › 内容页读取近期爆款榜', 'Open Analytics › Content to load top posts')}</div>
        </div>
        <span class="ob-cta">${stepContentDone ? L('✓ 已同步', '✓ Synced') : L('去打开 →', 'Open →')}</span>
      </a>
      <div class="ob-final">
        ${ONBOARD_SVGS.done}
        <div class="ob-info">
          <div class="ob-sh"><span class="ob-num ok">✓</span><b>${L('完成！常驻 X 右侧栏', 'Done! Lives in your X sidebar')}</b></div>
          <div class="ob-sd">${L('回到主页自动刷新收益、热点、对标与蓝 V 小精灵 AI 写稿', 'Earnings, hot radar, watchlist & AI drafts on Home')}</div>
        </div>
      </div>
    </div>`;
  }

  function renderOnboardingModal(m, logo) {
    return `<div class="ob-backdrop" data-act="dismiss-onboard">
      <div class="ob-modal" role="dialog" aria-modal="true" aria-label="${L('X Growth Studio 新手引导', 'X Growth Studio setup guide')}" data-stop="1">
        <div class="ob-mhead">
          <span class="brand">${logo}${brandName()}</span>
          <button type="button" class="ob-close" data-act="dismiss-onboard" title="${L('稍后再说', 'Later')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        ${renderOnboarding(m)}
        <div class="ob-mfoot">
          <button type="button" class="ob-skip" data-act="dismiss-onboard">${L('稍后再说', 'Later')}</button>
        </div>
      </div>
    </div>`;
  }

  function renderMissingOverview(m) {
    const help = m.analyticsLocked
      ? L('暂时无法读取分析数据。你仍可使用创作、热点和对标工具。', 'Analytics is unavailable. Drafts, Hot and Watch are still available.')
      : L('打开分析和收益页，同步该账号可查看的数据。', 'Open Analytics and Rewards to sync available account data.');
    return `<div class="row">
      <a class="mini-link" href="${LINKS.rewards}" data-onboard-target="step1">${L('创作者收益', 'Creator rewards')} ↗</a>
      <span class="v">${L('未知', 'Unknown')}</span>
    </div>
    ${renderProgress(m)}
    <div class="hint">${help} <a href="${LINKS.analytics}" data-onboard-target="step2">${L('打开分析页 ↗', 'Open Analytics ↗')}</a></div>`;
  }

  function renderCelebrateModal(m, ui) {
    ui = ui || {};
    if (ui.celebrateStep === 'spirit') {
      const chips = LANG === 'en'
        ? [
          { id: 'quote', iconPath: 'icons/tpl-quote.png', label: 'Short & punchy', val: 'Short & punchy, conversational tone' },
          { id: 'checklist', iconPath: 'icons/tpl-checklist.png', label: 'Bullet list', val: 'Lead with conclusion, 3 tight bullets' },
          { id: 'contrarian', iconPath: 'icons/tpl-contrarian.png', label: 'Sharp take', val: 'Sharp contrarian take + open question' },
          { id: 'story', iconPath: 'icons/tpl-story.png', label: 'Before / After', val: 'Concrete before/after workflow details' },
        ]
        : [
          { id: 'quote', iconPath: 'icons/tpl-quote.png', label: '口语短句', val: '口语短句，少用破折号' },
          { id: 'checklist', iconPath: 'icons/tpl-checklist.png', label: '干货清单', val: '干货清单，结论先行' },
          { id: 'contrarian', iconPath: 'icons/tpl-contrarian.png', label: '犀利观点', val: '观点犀利，结尾加开放提问' },
          { id: 'story', iconPath: 'icons/tpl-story.png', label: '实操对比', val: '多讲实操细节，真实对比变化' },
        ];
      const draftVal = ui.celebratePersonaDraft !== undefined
        ? ui.celebratePersonaDraft
        : ((m.settings && m.settings.copilotPersona) || '');
      const draftStr = String(draftVal || '');
      const placeholder = L(
        '例如：口语短句、少用破折号、多讲实操细节…',
        'e.g. Short punchy lines, concrete takeaways…',
      );
      const spiritCardsHtml = chips.map((c) => {
        const ic = copilotTplIconUrl(c);
        const on = draftStr.includes(c.val);
        return `<button type="button" class="cp-tpl celeb-spirit-card${on ? ' on' : ''}" data-act="celebrate-persona-chip" data-v="${esc(c.val)}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(c.val)}">${ic ? `<img class="cp-tpl-ic" src="${esc(ic)}" alt="" aria-hidden="true">` : ''}<span class="cp-tpl-lb">${esc(c.label)}</span></button>`;
      }).join('');
      return `<div class="ob-backdrop" data-act="dismiss-celebrate">
        <div class="ob-modal celeb-modal celeb-spirit" role="dialog" aria-modal="true" aria-label="${L('定制你的蓝V小精灵', 'Meet your AI Spirit')}" data-stop="1">
          <div class="ob-mhead celeb-mhead has-back">
            <button type="button" class="celeb-back" data-act="celebrate-back">← ${L('返回', 'Back')}</button>
            <button type="button" class="ob-close" data-act="dismiss-celebrate" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
          </div>
          <div class="celeb-body celeb-spirit-body">
            <div class="celeb-spirit-hero">
              <span class="celeb-spirit-mascot">${MASCOT_CLOUD_SVG}</span>
              <div class="celeb-speech">${L('告诉我你的口吻，之后都按你的风格写～', "Tell me your style — I'll draft in your voice!")}</div>
            </div>
            <div class="celeb-title">${L('定制你的蓝V小精灵', 'Meet your AI Spirit')}</div>
            <div class="celeb-spirit-grid cp-tpl-row" role="group" aria-label="${esc(L('选择常用写作风格', 'Quick style cards'))}">${spiritCardsHtml}</div>
            <textarea class="celeb-textarea" rows="3" maxlength="2000" data-celeb-persona="1" placeholder="${placeholder}">${esc(draftVal)}</textarea>
            <div class="celeb-trust">
              <div class="celeb-trust-row">
                <span class="celeb-trust-ic" aria-hidden="true">✦</span>
                <span>${L('可在模型配置中添加智谱、xAI 或自定义 API', 'Set up GLM, xAI or a custom API in model settings')}</span>
              </div>
              <div class="celeb-trust-row">
                <span class="celeb-trust-ic" aria-hidden="true">⇄</span>
                <span>${L('支持在设置里随时切换自定义 API', 'Switch to a custom API anytime in Settings')}</span>
              </div>
              <div class="celeb-trust-row">
                <span class="celeb-trust-ic" aria-hidden="true">🛡</span>
                <span>${L('设置保存在本机。生成时向所选模型发送素材。', 'Settings are local. Your model receives drafting inputs.')}</span>
              </div>
            </div>
          </div>
          <div class="celeb-mfoot">
            <div class="celeb-actions split">
              <button type="button" class="celeb-btn ghost" data-act="celebrate-home">${L('稍后再设', 'Later')}</button>
              <button type="button" class="celeb-btn primary" data-act="celebrate-save-spirit">${L('保存并回主页', 'Save & start')}</button>
            </div>
            <button type="button" class="celeb-foot-link" data-act="celebrate-open-api">${L('去配置模型 →', 'Set up AI →')}</button>
          </div>
        </div>
      </div>`;
    }
    const sparks = Array.from({ length: 8 }, (_, i) => `<i class="sp sp-${i + 1}"></i>`).join('');
    const sub = m.isEnrolled
      ? L('数据已同步，创作副驾已就绪', 'Synced and ready on Home')
      : L('进度已同步，创作副驾已就绪', 'Progress synced and ready on Home');
    const step2Label = m.isEnrolled
      ? L('创作者收益与状态已同步', 'Creator rewards & status synced')
      : L('收益门槛与进度已同步', 'Eligibility & progress synced');
    const perks = [
      L('24h 热点雷达', '24h hot-post radar'),
      L('对标账号近期爆款', 'Creator watchlist hits'),
      L('蓝 V 小精灵 AI 写稿', 'Copilot AI tweet drafts'),
    ];
    return `<div class="ob-backdrop" data-act="dismiss-celebrate">
      <div class="ob-modal celeb-modal" role="dialog" aria-modal="true" aria-label="${L('欢迎使用 X Growth Studio', 'Welcome to X Growth Studio!')}" data-stop="1">
        <div class="ob-mhead celeb-mhead">
          <button type="button" class="ob-close" data-act="dismiss-celebrate" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        <div class="celeb-body">
          <div class="celeb-stage" aria-hidden="true">
            <span class="celeb-sparks">${sparks}</span>
            <span class="celeb-badge">
              ${ownerImage(m, 'celeb-avatar')}
              <span class="celeb-star">${ICONS.verified}</span>
            </span>
          </div>
          <div class="celeb-title">${L('欢迎使用 X Growth Studio', 'Welcome to X Growth Studio!')}</div>
          <div class="celeb-sub">${sub}</div>
          <div class="celeb-list">
            <div class="celeb-list-in celeb-grid">
              <div class="celeb-col">
                <div class="celeb-item"><span class="celeb-ck">✓</span><span>${L('曝光趋势已同步', 'Views & trends synced')}</span></div>
                <div class="celeb-item"><span class="celeb-ck">✓</span><span>${step2Label}</span></div>
                <div class="celeb-item"><span class="celeb-ck">✓</span><span>${L('近期爆款榜已就绪', 'Top posts ready')}</span></div>
              </div>
              <div class="celeb-col">
                ${perks.map((p) => `<div class="celeb-item"><span class="celeb-ck perk" aria-hidden="true">✦</span><span>${p}</span></div>`).join('')}
              </div>
            </div>
          </div>
        </div>
        <div class="celeb-mfoot">
          <div class="celeb-actions celeb-actions-stack">
            <button type="button" class="celeb-btn primary" data-act="celebrate-next-spirit">${L('下一步：配置小精灵设定 →', 'Next: Set up AI Spirit →')}</button>
            <button type="button" class="celeb-skip-link" data-act="celebrate-home">${L('先跳过，回到主页', 'Skip to Home')}</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function fmtVelocity(v) {
    if (!Number.isFinite(v) || v <= 0) return '0/h';
    if (v >= 1000000) return `${(v / 1000000).toFixed(1)}M/h`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)}k/h`;
    return `${Math.round(v)}/h`;
  }

  function renderVelocityBadge(v) {
    const num = Number.isFinite(v) && v > 0 ? v : 0;
    const tier = num >= 10000 ? 'hot' : (num >= 1000 ? 'rising' : 'calm');
    const svgKey = tier === 'hot' ? 'viral' : (tier === 'rising' ? 'surging' : 'sprout');
    const svg = VELOCITY_MASCOT_SVGS[svgKey] || '';
    const tip = L(
      `曝光流速：约 ${Math.round(num).toLocaleString('en-US')}/小时`,
      `Velocity: ~${Math.round(num).toLocaleString('en-US')} views/hour`,
    );
    return `<span class="vel-pill vel-${tier}" title="${esc(tip)}">${svg}<span class="xguru-vel-num">${esc(fmtVelocity(num))}</span></span>`;
  }

  function pickTweetText(t) {
    if (R && typeof R.pickDisplayText === 'function') return R.pickDisplayText(t, LANG);
    if (!t) return '';
    const orig = String(t.text || '');
    const tr = String(t.translatedText || '').trim();
    if (!tr) return orig;
    const dst = String(t.translatedLang || '').toLowerCase();
    if (!dst || dst.startsWith(LANG === 'en' ? 'en' : 'zh')) return tr;
    return orig;
  }

  function tweetTitleAttr(t) {
    const disp = pickTweetText(t);
    const orig = String((t && t.text) || '');
    if (disp && orig && disp !== orig) {
      return `${disp}\n\n${L('原文：', 'Original: ')}${orig}`;
    }
    return orig || disp;
  }

  function renderPanelTabs(m) {
    const tab = (m.settings && m.settings.panelTab) || 'me';
    const highMatches = (m.radar && m.radar.items || []).filter((t) => t && t.isHighMatch).length;
    const candCount = (m.benchmarks && m.benchmarks.candidates || []).length;
    const item = (id, icon, label, badge) =>
      `<button type="button" class="seg panel-tab${tab === id ? ' on' : ''}" data-act="panel-tab" data-v="${id}">${icon}<span>${label}</span>${badge ? `<em class="pt-badge">${badge}</em>` : ''}</button>`;
    return `<div class="panel-tabs segs" role="tablist">
      ${item('me', ICONS.tabMe, L('我的', 'Me'), 0)}
      ${item('radar', ICONS.tabRadar, L('热点', 'Hot'), highMatches > 0 && tab !== 'radar' ? Math.min(9, highMatches) : 0)}
      ${item('benchmarks', ICONS.tabBench, L('对标', 'Watch'), candCount > 0 && tab !== 'benchmarks' ? Math.min(9, candCount) : 0)}
    </div>`;
  }

  function renderRadarTab(m, ui) {
    const s = m.settings || {};
    const filter = s.radarFilter || 'all';
    const allItems = (m.radar && Array.isArray(m.radar.items)) ? m.radar.items : [];
    const bmHandles = new Set(((m.benchmarks && m.benchmarks.list) || []).map((b) => String(b.handle || '').toLowerCase()));
    const shown = allItems.filter((t) => {
      if (filter === 'match') return !!t.isHighMatch;
      if (filter === 'fast') return (t.velocity || 0) >= 2000;
      return true;
    }).slice(0, 15);

    const limited = m.rateLimitUntil && m.rateLimitUntil > m.now;
    const coolMin = limited ? Math.max(1, Math.ceil((m.rateLimitUntil - m.now) / 60000)) : 0;
    const syncText = limited
      ? L(`已触发限流保护，约 ${coolMin} 分钟后恢复`, `Rate-limit pause (~${coolMin}m left)`)
      : (ui.radarSyncing
        ? L('正在刷新热点…', 'Refreshing feed…')
        : (m.radar && m.radar.updatedAt
          ? L(`${fmtAgo(m.radar.updatedAt, m.now)}更新 · 每 15 分钟自动同步`, `Updated ${fmtAgo(m.radar.updatedAt, m.now)} · Auto 15m`)
          : L('浏览主页或点刷新捕获圈内 24h 热帖', 'Browse Home or refresh to capture 24h hot posts')));

    const filters = [
      ['all', L('全部', 'All')],
      ['match', L('高匹配', 'Best Match')],
      ['fast', L('高流速', 'Fastest')],
    ].map(([k, lb]) => `<button type="button" class="pill-f${filter === k ? ' on' : ''}" data-act="radar-filter" data-v="${k}">${lb}</button>`).join('');

    const toolbar = `<div class="sub-bar">
      <div class="pill-filters">${filters}</div>
      <button type="button" class="mini-act${ui.radarSyncing ? ' busy' : ''}" data-act="radar-sync"${ui.radarSyncing || limited ? ' disabled' : ''}>${ui.radarSyncing ? L('刷新中', 'Syncing') : L('刷新热点', 'Refresh')}</button>
    </div>
    <div class="sub-status${limited ? ' warn' : ''}">${esc(syncText)}</div>`;

    if (!shown.length) {
      const emptyMsg = filter !== 'all' && allItems.length
        ? L('当前筛选下暂无热帖，试试切换到「全部」或继续刷一会儿时间线。', 'No posts match this filter yet. Switch to All or keep scrolling X.')
        : L('暂无 24h 热帖。刷一下 X 首页时间线，或点击右上角「刷新热点」即可自动捕获圈内起势内容。', 'No 24h hot posts yet. Scroll your X Home feed or click Refresh above.');
      return `${toolbar}<div class="empty-card">${emptyMsg}</div>`;
    }

    const rows = shown.map((t, i) => {
      const rankCls = i < 3 ? ` r${i + 1}` : '';
      const isBm = bmHandles.has(String(t.authorHandle || '').toLowerCase());
      const displayText = pickTweetText(t);
      const snippet = [...displayText].slice(0, 60).join('') + ([...displayText].length > 60 ? '…' : '');
      const authorLabel = t.authorName || ('@' + (t.authorHandle || ''));
      const initial = (t.authorName || t.authorHandle || '?').slice(0, 1).toUpperCase();
      const avaHtml = t.authorAvatar
        ? `<img class="cp-ava" src="${esc(t.authorAvatar)}" alt="">`
        : `<span class="cp-ava fb" aria-hidden="true">${esc(initial)}</span>`;
      return `<div class="cp-row${rankCls}">
        <span class="n">${i + 1}</span>
        <div class="cp-row-main">
          <a class="cp-row-link" href="${esc(t.url)}" target="_blank" rel="noopener" title="${esc(tweetTitleAttr(t))}">
            <span class="cp-row-txt">${esc(snippet)}</span>
          </a>
          <div class="cp-row-meta">
            <span class="cp-author-wrap" title="@${esc(t.authorHandle || '')}">${avaHtml}<span class="cp-author">${esc(authorLabel)}</span></span>
            ${renderVelocityBadge(t.velocity)}
            <span>· ${L('互动', 'Eng')} ${(Number(t.engRate || 0) * 100).toFixed(1)}%</span>
          </div>
          <div class="cp-row-foot">
            <span class="cp-row-tags">${t.isHighMatch ? `<span class="cp-tag">${L('高匹配', 'Match')}</span>` : ''}</span>
            <div class="cp-row-btns">
              ${isBm ? '' : `<button type="button" class="chip-xs" data-act="bm-quick-add" data-v="${esc(t.authorHandle)}" title="${L('加入对标账号', 'Add to Watchlist')}">+ ${L('对标', 'Watch')}</button>`}
              <button type="button" class="chip-xs pri" data-act="copilot-open" data-src="radar" data-v="${esc(t.id)}">${ICONS.sparkle}<span>${L('借势写', 'Draft')}</span></button>
            </div>
          </div>
        </div>
      </div>`;
    }).join('');

    return `${toolbar}<div class="cp-list">${rows}</div>`;
  }

  function renderPackImportPreview(bms, ui) {
    const packInput = String((ui && ui.bmPackInput) || '');
    const parsed = packInput.trim() && B && typeof B.parseBenchmarkPack === 'function'
      ? B.parseBenchmarkPack(packInput)
      : null;
    const bmSet = new Set((Array.isArray(bms) ? bms : []).map((b) => String(b.handle || '').toLowerCase()));
    if (parsed && parsed.ok) {
      const newCnt = parsed.creators.filter((c) => !bmSet.has(c.handle.toLowerCase())).length;
      const existCnt = parsed.creators.length - newCnt;
      const hasUpdateCards = parsed.creators.some((c) => bmSet.has(c.handle.toLowerCase()) && c.styleCard);
      const previewChips = parsed.creators.slice(0, 12).map((c) => {
        const exists = bmSet.has(c.handle.toLowerCase());
        return `<span class="bm-pack-prev-chip${exists ? ' exist' : ''}">${esc(c.name || c.handle)} <i>@${esc(c.handle)}</i>${c.styleCard ? ' ✦' : ''}</span>`;
      }).join('');
      return `<div class="bm-pack-prev">
        <div class="bm-pack-prev-st">${esc(L(
          `识别到 ${parsed.creators.length} 位分身（新增 ${newCnt} 位${existCnt ? `，已关注 ${existCnt} 位` : ''}）`,
          `Found ${parsed.creators.length} creator${parsed.creators.length > 1 ? 's' : ''} (${newCnt} new${existCnt ? `, ${existCnt} already watched` : ''})`
        ))}</div>
        <div class="bm-pack-chips">${previewChips}</div>
        ${hasUpdateCards ? `<label class="bm-pack-opt"><input type="checkbox" data-act="bm-pack-toggle-update-cards"${ui.bmPackUpdateCards ? ' checked' : ''}><span>${L('用分享包里的风格卡覆盖已有分身', 'Update style cards for existing creators')}</span></label>` : ''}
        <div class="bm-pack-foot">
          <span></span>
          <button type="button" class="mini-act solid" data-act="bm-pack-confirm-import">${L('确认导入并拉取', 'Import & Fetch')}</button>
        </div>
      </div>`;
    }
    if (packInput.trim()) {
      return `<div class="bm-err">${L('未识别到有效的分身分享码（需包含 X-GROWTH-STUDIO-PACK:v1:... 或 JSON）', 'Invalid share pack (expects X-GROWTH-STUDIO-PACK:v1:... or JSON)')}</div>`;
    }
    return '';
  }

  function renderBenchmarksTab(m, ui) {
    const s = m.settings || {};
    const bms = (m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const cands = (m.benchmarks && Array.isArray(m.benchmarks.candidates)) ? m.benchmarks.candidates : [];
    const limited = m.rateLimitUntil && m.rateLimitUntil > m.now;
    const voicePerf = m.voicePerf || {};

    if (ui.bmDetailHandle) {
      const target = bms.find((b) => String(b.handle || '').toLowerCase() === String(ui.bmDetailHandle).toLowerCase());
      if (!target) {
        return `<div class="empty-card">${L('未找到该对标账号', 'Creator not found')} <button type="button" class="chip-xs" data-act="bm-back">${L('返回', 'Back')}</button></div>`;
      }
      const rangeDays = s.bmRange === 30 ? 30 : 7;
      const sortBy = s.bmSort === 'velocity' ? 'velocity' : 'views';
      const detail = B ? B.getBenchmarkTopPosts(target, { rangeDays, sortBy, now: m.now, limit: 8, lang: LANG }) : { top: [], summary: '' };
      const fetching = ui.bmFetchingHandle && ui.bmFetchingHandle.toLowerCase() === target.handle.toLowerCase();
      const postCnt = Array.isArray(target.posts) ? target.posts.length : 0;
      const perf = voicePerf[String(target.handle || '').toLowerCase()] || null;
      const isStyleBusy = Boolean(ui.bmStyleBusyHandle && ui.bmStyleBusyHandle.toLowerCase() === target.handle.toLowerCase());
      const isStyleEditing = Boolean(ui.bmStyleEditing);
      const styleCard = target.styleCard && String(target.styleCard.text || '').trim() ? target.styleCard : null;

      const header = `<div class="bm-dhead">
        <button type="button" class="back-btn" data-act="bm-back">${ICONS.back}<span>${L('对标近期爆款', 'Creator top posts')}</span></button>
        <div class="bm-dtools">
          <button type="button" class="icon-btn${fetching ? ' spinning' : ''}" data-act="bm-refresh-one" data-v="${esc(target.handle)}" title="${L('刷新该账号', 'Refresh creator')}"${fetching || limited ? ' disabled' : ''}>${ICONS.sync}</button>
          <button type="button" class="icon-btn" data-act="bm-remove" data-v="${esc(target.handle)}" title="${L('移出对标', 'Remove')}">${ICONS.trash}</button>
          <button type="button" class="mini-act solid bm-write-hero" data-act="bm-write-as" data-v="${esc(target.handle)}">${ICONS.sparkle}<span>${L('用 TA 风格写', 'Write as')}</span></button>
        </div>
      </div>
      <div class="bm-profile-wrap">
        <div class="bm-profile">
          ${target.avatar ? `<img class="bm-ava" src="${esc(target.avatar)}" alt="">` : `<span class="bm-ava fb">${esc(target.handle.slice(0, 1).toUpperCase())}</span>`}
          <div class="bm-pinfo">
            <b>${esc(target.name || target.handle)}</b>
            <span>@${esc(target.handle)} · ${L(`近30天已存 ${postCnt} 条`, `${postCnt} archived`)} · ${target.updatedAt ? L(`${fmtAgo(target.updatedAt, m.now)}更新`, `Updated ${fmtAgo(target.updatedAt, m.now)}`) : L('正在拉取…', 'Fetching…')}</span>
          </div>
        </div>
        ${perf && perf.count > 0 ? `<div class="bm-perf-strip">${esc(L(
          `用 TA 风格发过 ${perf.count} 篇${perf.avgImpressions > 0 ? ` · 平均曝光 ${fmtCount(perf.avgImpressions)}` : ''}${perf.liftPct != null ? `（${perf.liftPct >= 0 ? '高于' : '低于'}均值 ${perf.liftPct >= 0 ? '+' : ''}${perf.liftPct}%）` : ''}`,
          `Drafted ${perf.count} post${perf.count > 1 ? 's' : ''} in voice${perf.avgImpressions > 0 ? ` · avg ${fmtCount(perf.avgImpressions)} views` : ''}${perf.liftPct != null ? ` (${perf.liftPct >= 0 ? '+' : ''}${perf.liftPct}% vs avg)` : ''}`
        ))}</div>` : ''}
      </div>`;

      const maxScLen = B && B.MAX_STYLE_CARD_LEN ? B.MAX_STYLE_CARD_LEN : 800;
      let styleCardHtml = '';
      if (isStyleEditing) {
        const draftVal = ui.bmStyleDraft != null ? String(ui.bmStyleDraft) : (styleCard ? styleCard.text : '');
        styleCardHtml = `<div class="bm-style-card editing">
          <div class="bm-sc-head">
            <span class="bm-sc-title">${ICONS.sparkle}<span>${L('编辑风格卡', 'Edit Style Card')}</span></span>
            <span class="bm-sc-cnt">${draftVal.length}/${maxScLen}</span>
          </div>
          <textarea class="bm-style-inp" rows="4" maxlength="${maxScLen}" placeholder="${L('写下你希望复刻的开场方式、段落节奏、语气习惯…', 'Describe opening hook, pacing, and tone rules…')}">${esc(draftVal)}</textarea>
          <div class="bm-sc-foot">
            <span>${styleCard ? `<button type="button" class="cp-mute" data-act="bm-style-clear" data-v="${esc(target.handle)}">${L('清空', 'Clear')}</button>` : ''}</span>
            <span class="bm-sc-btns">
              <button type="button" class="chip-xs" data-act="bm-style-cancel">${L('取消', 'Cancel')}</button>
              <button type="button" class="chip-xs pri" data-act="bm-style-save" data-v="${esc(target.handle)}">${L('保存', 'Save')}</button>
            </span>
          </div>
        </div>`;
      } else if (styleCard) {
        const scLines = String(styleCard.text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
          const mColon = line.match(/^([^：:]{1,12}[：:])\s*(.+)$/);
          if (mColon) return `<div class="bm-sc-line"><b>${esc(mColon[1])}</b><span>${esc(mColon[2])}</span></div>`;
          return `<div class="bm-sc-line"><span>${esc(line)}</span></div>`;
        }).join('');
        styleCardHtml = `<div class="bm-style-card">
          <div class="bm-sc-head">
            <span class="bm-sc-title">${ICONS.sparkle}<span>${L('TA 的风格卡', 'Style Card')}</span><span class="bm-sc-badge">${L('已生效', 'Active')}</span></span>
            <span class="bm-sc-acts">
              <button type="button" class="link-btn" data-act="bm-style-extract" data-v="${esc(target.handle)}"${isStyleBusy ? ' disabled' : ''}>${isStyleBusy ? L('提炼中…', 'Distilling…') : L('重新提炼', 'Redistill')}</button>
              <span class="bm-sc-dot" aria-hidden="true">·</span>
              <button type="button" class="link-btn" data-act="bm-style-edit" data-v="${esc(target.handle)}">${L('编辑', 'Edit')}</button>
            </span>
          </div>
          <div class="bm-sc-body">${scLines}</div>
          <div class="bm-sc-note">${L('写稿时与近期推文共同生效，支持手动微调', 'Applied alongside recent posts when drafting — editable anytime')}</div>
          ${ui.bmStyleError ? `<div class="bm-err">${esc(ui.bmStyleError)}</div>` : ''}
        </div>`;
      } else {
        styleCardHtml = `<div class="bm-style-card empty">
          <div class="bm-sc-empty-row">
            <span class="bm-sc-empty-txt">${L('提炼 3 条风格特征，与近期推文一起稳定复刻 TA 的写法', 'Distill 3 repeatable style traits to pair with recent posts')}</span>
            <button type="button" class="chip-xs pri" data-act="bm-style-extract" data-v="${esc(target.handle)}"${isStyleBusy ? ' disabled' : ''}>${ICONS.sparkle}<span>${isStyleBusy ? L('提炼中…', 'Distilling…') : L('提炼风格卡', 'Distill Card')}</span></button>
          </div>
          ${ui.bmStyleError ? `<div class="bm-err">${esc(ui.bmStyleError)}</div>` : ''}
        </div>`;
      }

      const controls = `<div class="tophead small">
        <span class="segs">
          <button type="button" class="seg${rangeDays === 7 ? ' on' : ''}" data-act="bm-range" data-v="7">${L('近 7 天', '7 days')}</button>
          <button type="button" class="seg${rangeDays === 30 ? ' on' : ''}" data-act="bm-range" data-v="30">${L('近 30 天', '30 days')}</button>
        </span>
        <span class="segs">
          <button type="button" class="seg${sortBy === 'views' ? ' on' : ''}" data-act="bm-sort" data-v="views">${L('曝光', 'Views')}</button>
          <button type="button" class="seg${sortBy === 'velocity' ? ' on' : ''}" data-act="bm-sort" data-v="velocity">${L('流速', 'Velocity')}</button>
        </span>
      </div>`;

      if (target.lastError && !detail.top.length) {
        return `${header}${styleCardHtml}${controls}<div class="empty-card warn">${esc(target.lastError)}</div>`;
      }
      if (!detail.top.length) {
        return `${header}${styleCardHtml}${controls}<div class="empty-card">${fetching ? L('正在从 X 网页拉取该账号近期推文…', 'Loading creator posts from X…') : L(`近 ${rangeDays} 天暂无归档推文，可点右上角刷新按钮同步。`, `No posts archived in last ${rangeDays} days. Click refresh above.`)}</div>`;
      }

      const maxMetric = Math.max(1, ...detail.top.map((p) => sortBy === 'velocity' ? (p.velocity || 0) : (p.views || 0)));
      const ins = detail.summary
        ? `<div class="insight"><div class="ins-h">${L('爆款特征解读', 'Top post patterns')}</div><div class="ins-b">${esc(detail.summary)}</div></div>`
        : '';
      const postsHtml = detail.top.map((p, i) => {
        const val = sortBy === 'velocity' ? p.velocity : p.views;
        const pct = Math.max(4, Math.round((val / maxMetric) * 100));
        const displayText = pickTweetText(p);
        const snippet = [...displayText].slice(0, 44).join('') + ([...displayText].length > 44 ? '…' : '');
        return `<div class="cp-row${i < 3 ? ` r${i + 1}` : ''}">
          <span class="n">${i + 1}</span>
          <div class="cp-row-main">
            <a class="cp-row-link" href="${esc(p.url)}" target="_blank" rel="noopener" title="${esc(tweetTitleAttr(p))}">
              <span class="cp-row-txt">${esc(snippet)}</span>
            </a>
            <div class="cp-row-meta">
              <span class="pbar"><i style="width:${pct}%"></i></span>
              ${sortBy === 'velocity' ? renderVelocityBadge(p.velocity) : `<b>${esc(fmtCount(p.views))}</b>`}
              <span>· ${L('互动', 'Eng')} ${(Number(p.engRate || 0) * 100).toFixed(1)}%${p.bookmarks ? ` · ${L('藏', 'Saves')} ${fmtCount(p.bookmarks)}` : ''}</span>
            </div>
          </div>
          <div class="cp-row-btns">
            <button type="button" class="chip-xs pri" data-act="copilot-open" data-src="bm" data-bm="${esc(target.handle)}" data-v="${esc(p.id)}">${ICONS.sparkle}<span>${L('借势写', 'Draft')}</span></button>
          </div>
        </div>`;
      }).join('');
      return `${header}${styleCardHtml}${controls}${ins}<div class="cp-list">${postsHtml}</div>`;
    }

    const activeTrack = s.bmTrack || 'all';
    const tracks = [{ id: 'all', zh: '全部', en: 'All' }].concat(B ? B.PRESET_TRACKS : []);
    const trackPills = tracks.map((t) =>
      `<button type="button" class="pill-f${activeTrack === t.id ? ' on' : ''}" data-act="bm-track" data-v="${t.id}">${esc(LANG === 'en' ? t.en : t.zh)}</button>`
    ).join('');

    const drawerOpen = ui.bmAddOpen != null ? Boolean(ui.bmAddOpen) : !bms.length;
    const topTools = `<div class="sub-bar bm-top">
      <div class="pill-filters scroll-x">${trackPills}</div>
    </div>`;
    const addBar = `<div class="bm-add-row">
      <input type="text" class="bm-inp" data-bm-input="1" placeholder="${L('输入 @handle 或主页链接', '@handle or x.com URL')}">
      <button type="button" class="mini-act solid" data-act="bm-add-submit">${L('添加', 'Add')}</button>
      <button type="button" class="mini-act bm-discover-btn${drawerOpen ? ' open' : ''}" data-act="bm-toggle-add" aria-expanded="${drawerOpen ? 'true' : 'false'}" title="${drawerOpen ? L('收起推荐博主', 'Hide recommended creators') : L('展开推荐博主', 'Browse recommended creators')}">
        <span>${L('推荐博主', 'Discover')}</span>
        <svg class="bm-chev" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>
      </button>
    </div>${ui.bmAddError ? `<div class="bm-err">${esc(ui.bmAddError)}</div>` : ''}`;

    let addDrawer = '';
    if (drawerOpen) {
      const curTrack = activeTrack === 'all' ? 'ai_tools' : activeTrack;
      const presets = (B ? B.PRESET_CREATORS : []).filter((p) => activeTrack === 'all' || p.track === curTrack);
      const bmSet = new Set(bms.map((b) => String(b.handle || '').toLowerCase()));
      const avatarByHandle = new Map();
      const radarItems = m && m.radar && Array.isArray(m.radar.items) ? m.radar.items : [];
      for (const it of radarItems) {
        const h = String((it && (it.authorHandle || (it.author && it.author.handle) || it.handle)) || '').trim().toLowerCase();
        const av = String((it && (it.authorAvatar || (it.author && it.author.avatar) || it.avatar)) || '').trim();
        if (h && av) avatarByHandle.set(h, av);
      }
      for (const c of cands) {
        const h = String((c && c.handle) || '').trim().toLowerCase();
        const av = String((c && c.avatar) || '').trim();
        if (h && av) avatarByHandle.set(h, av);
      }
      for (const b of bms) {
        const h = String((b && b.handle) || '').trim().toLowerCase();
        const av = String((b && b.avatar) || '').trim();
        if (h && av) avatarByHandle.set(h, av);
      }
      if (m && m.handle && m.avatar) {
        avatarByHandle.set(String(m.handle).trim().toLowerCase(), String(m.avatar).trim());
      }
      const candByHandle = new Map();
      for (const c of cands) {
        const ch = String((c && c.handle) || '').trim();
        if (!ch) continue;
        candByHandle.set(ch.toLowerCase(), {
          handle: ch,
          name: String((c && c.name) || ch),
          avatar: String((c && c.avatar) || ''),
          maxViews: Number(c && c.maxViews) || 0,
        });
      }
      const seenHandles = new Set();
      const cards = [];
      const pushCard = (item, candInfo) => {
        const ih = String((item && item.handle) || '').trim();
        const key = ih.toLowerCase();
        if (!key || seenHandles.has(key)) return;
        seenHandles.add(key);
        cards.push({
          handle: ih,
          name: String((item && item.name) || (candInfo && candInfo.name) || ih),
          avatar: String((item && item.avatar) || (candInfo && candInfo.avatar) || ''),
          isCand: Boolean(candInfo),
          maxViews: candInfo ? candInfo.maxViews : 0,
        });
      };
      if (activeTrack === 'all') {
        for (const c of cands) {
          const key = String((c && c.handle) || '').trim().toLowerCase();
          if (key) pushCard(c, candByHandle.get(key));
        }
        for (const p of presets) pushCard(p, null);
      } else {
        for (const p of presets) {
          const key = String((p && p.handle) || '').trim().toLowerCase();
          pushCard(p, key ? candByHandle.get(key) || null : null);
        }
        for (const c of cands) {
          const key = String((c && c.handle) || '').trim().toLowerCase();
          if (key) pushCard(c, candByHandle.get(key));
        }
      }
      const presetChips = cards.map((c) => {
        const key = c.handle.toLowerCase();
        const added = bmSet.has(key);
        const rawAv = avatarByHandle.get(key) || c.avatar || '';
        const safeAv = /^https?:\/\//i.test(rawAv) ? esc(rawAv) : '';
        const initCh = (Array.from(String(c.name || c.handle || '?').trim())[0] || '?').toUpperCase();
        const tagText = c.isCand
          ? (c.maxViews > 0 ? `🔥 ${esc(fmtCount(c.maxViews))}` : esc(L('同频爆款', 'Spotted')))
          : '';
        const titleText = c.isCand
          ? (c.maxViews > 0
            ? L(`同频高爆款博主 · 最高曝光 ${fmtCount(c.maxViews)}`, `Spotted creator · Peak ${fmtCount(c.maxViews)}`)
            : L('同频高爆款博主', 'Spotted creator'))
          : '';
        const titleAttr = titleText ? ` title="${esc(titleText)}"` : '';
        const inner = `<span class="preset-badge" aria-hidden="true">${added ? '✓' : '+'}</span>`
          + `<span class="preset-ava"><span class="preset-ava-fb">${esc(initCh)}</span>${safeAv ? `<img class="preset-ava-img" src="${safeAv}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`
          + `<span class="preset-name">${esc(c.name)}</span>`
          + `<span class="preset-handle">@${esc(c.handle)}</span>`
          + (tagText ? `<span class="preset-tag" aria-hidden="true">${tagText}</span>` : '');
        const act = c.isCand ? 'bm-cand-add' : 'bm-add-preset';
        if (c.isCand && !added) {
          return `<div class="preset-card is-cand" role="button" tabindex="0" data-act="${act}" data-v="${esc(c.handle)}"${titleAttr}>`
            + `<button type="button" class="preset-dismiss" data-act="bm-cand-dismiss" data-v="${esc(c.handle)}" title="${L('忽略推荐', 'Dismiss')}" aria-label="${L('忽略推荐', 'Dismiss')}">×</button>`
            + inner
            + `</div>`;
        }
        return `<button type="button" class="preset-card${c.isCand ? ' is-cand' : ''}${added ? ' added' : ''}" data-act="${act}" data-v="${esc(c.handle)}"${added ? ' disabled' : ''}${titleAttr}>${inner}</button>`;
      }).join('');
      addDrawer = `<div class="bm-add-box">
        <div class="bm-preset-head">
          <span>${L('快速关注宝藏博主', 'Quick-follow creators')}</span>
          ${activeTrack !== 'all' ? `<button type="button" class="link-btn" data-act="bm-add-track" data-v="${esc(activeTrack)}">${L('一键加入本赛道', 'Add whole track')}</button>` : ''}
        </div>
        <div class="bm-preset-grid">${presetChips}</div>
      </div>`;
    }

    const filteredBms = bms.filter((b) => activeTrack === 'all' || b.track === activeTrack);
    const utilBar = `<div class="bm-util-bar">
      <span class="bm-util-st">${bms.length ? L(`已关注 ${bms.length} 位分身 · 自动保鲜`, `${bms.length} persona${bms.length === 1 ? '' : 's'} · auto-fresh`) : L('添加或导入分身包即可使用', 'Add or import a persona pack')}</span>
      <span class="bm-util-acts">
        <button type="button" class="chip-xs${ui.bmPackMode === 'import' ? ' pri' : ''}" data-act="bm-pack-import-open">${L('导入', 'Import')}</button>
        ${bms.length ? `<button type="button" class="chip-xs${ui.bmPackMode === 'export' ? ' pri' : ''}" data-act="bm-pack-export-open">${L('分享分身包', 'Share Pack')}</button>` : ''}
      </span>
    </div>`;

    let packBox = '';
    if (ui.bmPackMode === 'export' && bms.length) {
      const selSet = Array.isArray(ui.bmPackSelected)
        ? new Set(ui.bmPackSelected.map((x) => String(x || '').toLowerCase()))
        : new Set(bms.map((b) => String(b.handle || '').toLowerCase()));
      const incCards = ui.bmPackIncludeCards !== false;
      const chipsHtml = bms.map((b) => {
        const on = selSet.has(String(b.handle || '').toLowerCase());
        return `<button type="button" class="bm-pack-chip${on ? ' on' : ''}" data-act="bm-pack-toggle-item" data-v="${esc(b.handle)}" aria-pressed="${on ? 'true' : 'false'}">${on ? '✓ ' : ''}${esc(b.name || b.handle)}</button>`;
      }).join('');
      packBox = `<div class="bm-pack-box">
        <div class="bm-pack-head">
          <b>${L('分享写作分身包', 'Share Persona Pack')}</b>
          <button type="button" class="bm-pack-x" data-act="bm-pack-close" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        <div class="bm-pack-chips">${chipsHtml}</div>
        <label class="bm-pack-opt">
          <input type="checkbox" data-act="bm-pack-toggle-cards"${incCards ? ' checked' : ''}>
          <span>${L('附带已提炼的风格卡（不含个人数据）', 'Include style cards (zero private data)')}</span>
        </label>
        <div class="bm-pack-foot">
          <span class="bm-pack-cnt">${L(`已选 ${selSet.size} 位`, `${selSet.size} selected`)}</span>
          <button type="button" class="mini-act solid" data-act="bm-pack-copy"${selSet.size === 0 ? ' disabled' : ''}>${L('复制分享包', 'Copy Share Pack')}</button>
        </div>
        ${ui.bmPackNotice ? `<div class="bm-pack-note">${esc(ui.bmPackNotice)}</div>` : ''}
      </div>`;
    } else if (ui.bmPackMode === 'import') {
      const packInput = String(ui.bmPackInput || '');
      const previewHtml = renderPackImportPreview(bms, ui);
      packBox = `<div class="bm-pack-box">
        <div class="bm-pack-head">
          <b>${L('导入分身分享包', 'Import Persona Pack')}</b>
          <button type="button" class="bm-pack-x" data-act="bm-pack-close" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        <textarea class="bm-pack-inp" rows="3" placeholder="${L('粘贴整段群分享消息或 X-GROWTH-STUDIO-PACK:v1:... 分享码', 'Paste shared message or X-GROWTH-STUDIO-PACK:v1:... code')}">${esc(packInput)}</textarea>
        <div class="bm-pack-prev-wrap">${previewHtml}</div>
        ${ui.bmPackNotice ? `<div class="bm-pack-note">${esc(ui.bmPackNotice)}</div>` : ''}
      </div>`;
    }

    let listHtml = '';
    if (!filteredBms.length) {
      listHtml = `<div class="empty-card">${bms.length ? L('当前分组下暂无对标账号，点上方预设或手动添加即可。', 'No creators in this track yet.') : L('从上方一键导入预设赛道，或输入任意 @handle 开始追踪对标近期爆款。', 'Pick starter creators above or add any @handle to track their recent hits.')}</div>`;
    } else {
      listHtml = `<div class="bm-list">${filteredBms.map((b) => {
        const perf = voicePerf[String(b.handle || '').toLowerCase()] || null;
        const subMetric = b.maxViews7d > 0
          ? L(`7天峰值 ${fmtCount(b.maxViews7d)}`, `7d peak ${fmtCount(b.maxViews7d)}`)
          : (b.updatedAt ? L('近7天暂无记录', 'No 7d posts') : L('待拉取', 'Tap to load'));
        const tLbl = B ? B.trackLabel(b.track, LANG) : '';
        const postCnt = Array.isArray(b.posts) ? b.posts.length : 0;
        const badgeHtml = perf && perf.count > 0
          ? `<span class="bm-perf-pill">${esc(perf.avgImpressions > 0
            ? L(`分身 ${perf.count}篇 · 均曝 ${fmtCount(perf.avgImpressions)}`, `${perf.count} posts · ${fmtCount(perf.avgImpressions)}`)
            : L(`分身 ${perf.count}篇`, `${perf.count} in voice`))}</span>`
          : (b.styleCard && b.styleCard.text
            ? `<span class="bm-tag-pill">${L('风格卡已生成', 'Style card')}</span>`
            : (postCnt > 0 ? `<span class="bm-tag-pill">${L(`已存 ${postCnt} 条`, `${postCnt} posts`)}</span>` : ''));
        return `<div class="bm-row" role="button" tabindex="0" data-act="bm-open" data-v="${esc(b.handle)}">
          ${b.avatar ? `<img class="bm-ava" src="${esc(b.avatar)}" alt="">` : `<span class="bm-ava fb">${esc(b.handle.slice(0, 1).toUpperCase())}</span>`}
          <div class="bm-rmain">
            <div class="bm-rname"><b>${esc(b.name || b.handle)}</b>${tLbl ? `<span class="bm-tchip">${esc(tLbl)}</span>` : ''}</div>
            <div class="bm-rhandle">@${esc(b.handle)} · ${esc(subMetric)}</div>
          </div>
          <div class="bm-rside">
            ${badgeHtml}
            <button type="button" class="chip-xs pri bm-write-btn" data-act="bm-write-as" data-v="${esc(b.handle)}" title="${esc(L(`用 ${b.name || b.handle} 的风格写一条`, `Draft in ${b.name || b.handle}'s voice`))}">${ICONS.sparkle}<span>${L('写', 'Draft')}</span></button>
          </div>
        </div>`;
      }).join('')}</div>`;
    }

    return `${topTools}${addBar}${addDrawer}${utilBar}${packBox}${listHtml}`;
  }

  function renderBenchmarksFoot(m, ui) {
    if (ui && ui.bmDetailHandle) return '';
    const bms = (m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    if (!bms.length) return '';
    const limited = m.rateLimitUntil && m.rateLimitUntil > m.now;
    const coolMin = limited ? Math.max(1, Math.ceil((m.rateLimitUntil - m.now) / 60000)) : 0;
    return `<div class="bm-foot bm-foot-pinned">
      <span class="bm-sync-st">${limited ? L(`限流冷却中（约 ${coolMin}m）`, `Rate limit (${coolMin}m)`) : (ui.bmSyncing ? esc(ui.bmSyncProgress || L('正在轮流更新…', 'Refreshing…')) : (m.benchmarks && m.benchmarks.updatedAt ? L(`${fmtAgo(m.benchmarks.updatedAt, m.now)}同步 · 自动轮转`, `Synced ${fmtAgo(m.benchmarks.updatedAt, m.now)} · Auto`) : L('自动轮转更新', 'Auto round-robin')))}</span>
      <button type="button" class="mini-act" data-act="bm-sync-all"${ui.bmSyncing || limited ? ' disabled' : ''}>${ui.bmSyncing ? L('同步中', 'Syncing') : L('全部刷新', 'Refresh all')}</button>
    </div>`;
  }

  function copilotTplIconUrl(t) {
    const path = (t && t.iconPath) || (t && t.id ? `icons/tpl-${t.id}.png` : '');
    if (!path) return '';
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
        return chrome.runtime.getURL(path);
      }
    } catch (e) { /* 非扩展环境 */ }
    return '';
  }

  function renderVoicePicker(m, opts) {
    const o = opts || {};
    const scope = String(o.scope || 'copilot');
    const acts = Object.assign({
      select: 'copilot-voice',
      quickToggle: 'copilot-quick-voice-toggle',
      quickSubmit: 'copilot-quick-voice-submit',
      quickAuthor: 'copilot-quick-voice-author',
      refresh: 'copilot-voice-refresh',
      styleCard: 'copilot-style-card-open',
      goBm: 'copilot-go-bm',
    }, o.actions || {});
    const bms = (m && m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const sortedBms = B && typeof B.sortBenchmarksForVoice === 'function' ? B.sortBenchmarksForVoice(bms) : bms;
    const rawVoiceHandle = String(o.selectedHandle || '').replace(/^@+/, '').trim();
    const activeVoiceBm = o.activeVoiceBm !== undefined
      ? o.activeVoiceBm
      : (rawVoiceHandle ? bms.find((b) => b && String(b.handle || '').toLowerCase() === rawVoiceHandle.toLowerCase()) || null : null);
    const activeVoiceHandle = activeVoiceBm ? String(activeVoiceBm.handle || '') : '';
    const activeVoiceName = activeVoiceBm ? (activeVoiceBm.name || activeVoiceBm.handle) : '';
    const cachedVoiceSet = o.cachedVoiceSet instanceof Set ? o.cachedVoiceSet : new Set();

    const selfCached = cachedVoiceSet.has('');
    const selfAvaHtml = ownerImage(m, 'cp-v-ava');
    const selfChip = `<button type="button" class="cp-v-chip${!activeVoiceHandle ? ' on' : ''}" data-act="${esc(acts.select)}" data-v="" aria-pressed="${!activeVoiceHandle ? 'true' : 'false'}">
      <span class="cp-v-avawrap">${selfAvaHtml}${selfCached ? '<i class="cp-v-dot" aria-hidden="true"></i>' : ''}</span>
      <span class="cp-v-name">${L('我的风格', 'My Voice')}</span>
    </button>`;
    const bmChips = sortedBms.slice(0, 12).map((b) => {
      const on = activeVoiceHandle.toLowerCase() === String(b.handle || '').toLowerCase();
      const hasCached = cachedVoiceSet.has(String(b.handle || '').toLowerCase());
      const av = b.avatar && /^https?:\/\//i.test(b.avatar)
        ? `<img class="cp-v-ava" src="${esc(b.avatar)}" alt="">`
        : `<span class="cp-v-ava fb">${esc(String(b.name || b.handle || '?').slice(0, 1).toUpperCase())}</span>`;
      return `<button type="button" class="cp-v-chip${on ? ' on' : ''}" data-act="${esc(acts.select)}" data-v="${esc(b.handle)}" aria-pressed="${on ? 'true' : 'false'}" title="@${esc(b.handle)}">
        <span class="cp-v-avawrap">${av}${hasCached ? '<i class="cp-v-dot" aria-hidden="true"></i>' : ''}</span>
        <span class="cp-v-name">${esc(b.name || b.handle)}</span>
      </button>`;
    }).join('');
    const addMoreChip = o.showAddMore === false
      ? ''
      : `<button type="button" class="cp-v-chip add" data-act="${esc(acts.goBm)}" title="${L('去对标库管理更多分身', 'Manage watchlist personas')}">+ ${L('对标', 'Watch')}</button>`;

    const quickBoxOpen = Boolean(o.quickOpen);
    const srcAuthor = String(o.sourceAuthor || '').replace(/^@+/, '').trim();
    const srcAuthorInBm = Boolean(srcAuthor && bms.some((b) => String(b.handle || '').toLowerCase() === srcAuthor.toLowerCase()));
    const quickAuthorBtn = srcAuthor && !srcAuthorInBm && acts.quickAuthor
      ? `<button type="button" class="chip-xs" data-act="${esc(acts.quickAuthor)}" data-v="${esc(srcAuthor)}">${L(`用 @${srcAuthor} 作为分身`, `Use @${srcAuthor}`)}</button>`
      : '';
    const quickBoxHtml = quickBoxOpen
      ? `<div class="cp-quick-voice-box">
          <div class="cp-qv-row">
            <input type="text" class="cp-quick-voice-inp" data-vp-quick-inp="${esc(scope)}" placeholder="${L('输入 @handle 设为分身并加入对标', 'Enter @handle to use as persona')}" value="${esc(o.quickDraft || '')}">
            <button type="button" class="chip-xs pri" data-act="${esc(acts.quickSubmit)}">${L('设为分身', 'Use')}</button>
          </div>
          ${quickAuthorBtn ? `<div class="cp-qv-hint">${quickAuthorBtn}</div>` : ''}
          ${o.quickError ? `<div class="bm-err">${esc(o.quickError)}</div>` : ''}
        </div>`
      : '';

    let voiceMetaHtml = '';
    if (activeVoiceBm) {
      const samplePack = o.samplePack !== undefined
        ? o.samplePack
        : (B && typeof B.extractBenchmarkVoiceSamples === 'function'
          ? B.extractBenchmarkVoiceSamples(activeVoiceBm, { now: m && m.now })
          : null);
      const fetchingVoice = Boolean(
        o.syncing ||
        (o.fetchingHandle && String(o.fetchingHandle).toLowerCase() === activeVoiceHandle.toLowerCase())
      );
      const cnt = samplePack ? samplePack.samples.length : 0;
      const r7Cnt = samplePack ? samplePack.recent7dCount : 0;
      let statusTxt = '';
      if (fetchingVoice) {
        statusTxt = L(`正在拉取 ${activeVoiceName} 近期推文…`, `Fetching ${activeVoiceName}'s posts…`);
      } else if (cnt >= 5) {
        const shownCnt = r7Cnt > 0 ? r7Cnt : cnt;
        statusTxt = r7Cnt > 0
          ? L(`参考 ${activeVoiceName} 近7天 ${shownCnt}条 · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`, `${shownCnt} posts from ${activeVoiceName} (7d) · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`)
          : L(`参考 ${activeVoiceName} ${cnt}条 · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`, `${cnt} posts from ${activeVoiceName} · ${fmtAgo(activeVoiceBm.updatedAt, m.now)}`);
      } else if (cnt > 0) {
        statusTxt = L(`${activeVoiceName} 样本偏少（${cnt} 条），可点右侧刷新补齐`, `Low samples (${cnt}) for ${activeVoiceName} — refresh`);
      } else {
        statusTxt = L(`尚未缓存 ${activeVoiceName} 近期推文，写稿时自动拉取`, `No cached posts for ${activeVoiceName} — auto-fetches`);
      }
      const hasCard = Boolean(activeVoiceBm.styleCard && String(activeVoiceBm.styleCard.text || '').trim());
      const styleBusy = Boolean(o.styleBusyHandle && String(o.styleBusyHandle).toLowerCase() === activeVoiceHandle.toLowerCase());
      voiceMetaHtml = `<div class="cp-voice-meta">
        <span class="cp-vm-txt" title="${esc(statusTxt)}">${esc(statusTxt)}</span>
        <span class="cp-vm-acts">
          ${acts.styleCard ? `<button type="button" class="cp-vm-pill${hasCard ? ' on' : ''}" data-act="${esc(acts.styleCard)}" data-v="${esc(activeVoiceHandle)}"${styleBusy ? ' disabled' : ''}>${styleBusy ? L('提炼中…', 'Distilling…') : (hasCard ? L('风格卡已启用', 'Style Card On') : L('提炼风格卡', 'Distill Card'))}</button>` : ''}
          ${acts.refresh ? `<button type="button" class="cp-vm-ref${fetchingVoice ? ' spinning' : ''}" data-act="${esc(acts.refresh)}" data-v="${esc(activeVoiceHandle)}" title="${L('刷新该分身近期推文', 'Refresh recent posts')}"${fetchingVoice ? ' disabled' : ''}>${ICONS.sync}</button>` : ''}
        </span>
      </div>`;
    }

    const secCls = o.extraClass ? `cp-voice-sec ${esc(o.extraClass)}` : 'cp-voice-sec';
    const labelTxt = o.label || L('写作分身', 'Writing Voice');
    return `<div class="${secCls}" data-voice-picker="${esc(scope)}">
      <div class="cp-voice-head">
        <span class="cp-voice-lbl">${esc(labelTxt)}</span>
        ${acts.quickToggle ? `<button type="button" class="cp-voice-quick" data-act="${esc(acts.quickToggle)}">${quickBoxOpen ? L('收起', 'Hide') : `+ ${L('临时 @账号', 'Quick @handle')}`}</button>` : ''}
      </div>
      ${quickBoxHtml}
      <div class="cp-voice-strip">${selfChip}${bmChips}${addMoreChip}</div>
      ${voiceMetaHtml}
    </div>`;
  }

  function estimateReplyRows(txt) {
    const raw = String(txt || '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) return 2;
    let lines = 0;
    for (const seg of raw.split('\n')) {
      let units = 0;
      for (let i = 0; i < seg.length; i++) {
        units += seg.charCodeAt(i) > 0x7f ? 1 : 0.55;
      }
      lines += Math.max(1, Math.ceil(units / 20));
    }
    return Math.max(2, Math.min(4, lines));
  }

  function renderCopilotParts(m, ui) {
    const cp = ui && ui.copilot;
    const isTimelineTrigger = Boolean(cp && cp.source && cp.source.sourceType === 'timeline');
    if (!cp || !cp.open || ui.showSettings || (!isTimelineTrigger && ui.collapsed)) return null;
    const src = cp.source || {};
    const isReplyMode = cp.mode === 'reply' || Boolean(src && src.isReply);
    const isBreakdownMode = cp.mode === 'breakdown';
    const srcText = (C && typeof C.pickSourceText === 'function')
      ? C.pickSourceText(src, LANG)
      : String(src.text || '');

    if (isBreakdownMode) {
      const ins = cp.insight || null;
      const tierId = ins && ins.tier && VELOCITY_MASCOT_SVGS[ins.tier] ? ins.tier : 'sprout';
      const tierSvg = VELOCITY_MASCOT_SVGS[tierId] || VELOCITY_MASCOT_SVGS.sprout;
      const handleTag = src.authorHandle ? `@${String(src.authorHandle).replace(/^@+/, '')}` : '';
      const bdTitle = handleTag ? L(`爆款拆解 · ${handleTag}`, `Viral Breakdown · ${handleTag}`) : L('爆款拆解', 'Viral Breakdown');
      const velPill = ins
        ? `<span class="cp-bd-pill t-${esc(tierId)}">${tierSvg}<span>${esc(ins.velocityLabel || '0/h')} · ${esc(String(ins.score != null ? ins.score : 0))}/100</span></span>`
        : '';
      const attrNote = ins && ins.attribution
        ? `<div class="cp-bd-attr">${esc(ins.attribution)}${ins.tierMood ? ` · ${esc(ins.tierMood)}` : ''}</div>`
        : '';
      const srcPreview = srcText
        ? `<div class="cp-src-preview cp-bd-src"><div class="cp-src-clamp">${esc(srcText)}</div></div>`
        : '';
      const headHtml = `<div class="cp-top cp-bd-top">
          <div class="cp-bd-title-row">
            <span class="cp-why">${esc(bdTitle)}</span>
            ${velPill}
          </div>
          <button type="button" class="cp-x" data-act="copilot-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
        ${attrNote}
        ${srcPreview}`;

      const bd = cp.breakdown || null;
      const bdItems = bd ? [
        ['hook', '🎣', L('开头钩子', 'Opening Hook'), bd.hook],
        ['why', '🔥', L('爆点归因', 'Why It Works'), bd.why],
        ['formula', '📐', L('结构公式', 'Formula'), bd.formula],
        ['reuse', '✨', L('可复用切入', 'Reusable Angle'), bd.reuse],
      ].filter((x) => Boolean(x[3])) : [];

      let mainHtml;
      if (cp.loading) {
        mainHtml = `<div class="cp-loading">
          <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
          <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
          <div class="ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${L('小精灵正在拆解爆款结构…', 'Spirit is dissecting this post…')}</span></div>
        </div>`;
      } else if (cp.error && !bdItems.length) {
        mainHtml = `<div class="cp-err">
          <div>${esc(cp.error)}</div>
          <div class="cp-err-acts">
            <button type="button" class="chip-xs" data-act="open-api-options">${L('模型配置 ↗', 'Configure AI ↗')}</button>
            <button type="button" class="chip-xs" data-act="copilot-breakdown-regen">${L('重试', 'Retry')}</button>
          </div>
        </div>`;
      } else {
        const cardsHtml = bdItems.length
          ? bdItems.map(([k, ic, label, content]) => `<div class="cp-bd-card k-${esc(k)}">
              <div class="cp-bd-k">${ic} <span>${esc(label)}</span></div>
              <div class="cp-bd-v">${esc(content)}</div>
            </div>`).join('')
          : (bd && bd.raw
            ? `<div class="cp-bd-card"><div class="cp-bd-v">${esc(bd.raw)}</div></div>`
            : `<div class="cp-bd-card"><div class="cp-bd-v">${esc(L('暂无拆解结果', 'No breakdown yet'))}</div></div>`);
        const hasBd = Boolean(bdItems.length || (bd && bd.raw));
        mainHtml = `<div class="cp-bd-cards">${cardsHtml}</div>
          ${cp.fillNote ? `<div class="cp-note${cp.fillNoteKind === 'err' ? ' err' : ''}">${esc(cp.fillNote)}</div>` : ''}
          <div class="cp-foot-stack">
            <div class="cp-foot-pri">
              <button type="button" class="cp-btn sec" data-act="copilot-breakdown-copy"${hasBd ? '' : ' disabled'}>${L('复制拆解', 'Copy')}</button>
              <button type="button" class="cp-btn pri" data-act="copilot-breakdown-to-draft"${hasBd ? '' : ' disabled'}>${L('✨ 按这套路帮我写稿', '✨ Draft with this formula')}</button>
            </div>
            <div class="cp-foot-sub cp-foot-sub-end">
              <button type="button" class="cp-mute-act" data-act="copilot-breakdown-regen">${L('重新拆解', 'Re-analyze')}</button>
            </div>
          </div>`;
      }

      return { headHtml, ideaHtml: '', personaHtml: '', mainHtml, isCasting: Boolean(cp.loading), castCardHtml: '', hasVoiceCard: false };
    }

    const modeKey = isReplyMode ? 'reply' : 'post';
    const isFreeWrite = !isReplyMode && (Boolean(cp.freeWrite) || !String(srcText || '').trim());

    const bms = (m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const rawVoiceHandle = String(cp.voiceHandle || '').replace(/^@+/, '').trim();
    const activeVoiceBm = rawVoiceHandle
      ? bms.find((b) => b && String(b.handle || '').toLowerCase() === rawVoiceHandle.toLowerCase()) || null
      : null;
    const activeVoiceHandle = activeVoiceBm ? activeVoiceBm.handle : '';
    const samplePack = activeVoiceBm && B && typeof B.extractBenchmarkVoiceSamples === 'function'
      ? B.extractBenchmarkVoiceSamples(activeVoiceBm, { now: m.now, excludeTweetId: src.id })
      : null;
    const activeVoiceName = activeVoiceBm ? (activeVoiceBm.name || activeVoiceBm.handle) : '';

    const tpls = (C && typeof C.getTemplatesForMode === 'function')
      ? C.getTemplatesForMode(modeKey)
      : (C ? C.TEMPLATES : []);
    const activeTpl = cp.templateId || (isReplyMode ? 'witty' : (activeVoiceBm ? 'voice_native' : 'contrarian'));
    const activeTplObj = (C && typeof C.getTemplate === 'function')
      ? C.getTemplate(activeTpl, modeKey)
      : tpls.find((t) => t.id === activeTpl);
    const activeTplLabel = activeTplObj ? (LANG === 'en' ? activeTplObj.en : activeTplObj.zh) : activeTpl;
    const drafts = Array.isArray(cp.drafts) ? cp.drafts : [];
    const items = drafts.length ? drafts : (cp.text ? [cp.text] : []);
    const angles = Array.isArray(cp.angles) ? cp.angles : [];
    const draftIdx = items.length ? Math.max(0, Math.min(items.length - 1, Number(cp.draftIdx) || 0)) : 0;
    const activeText = items.length ? String(items[draftIdx] || cp.text || '') : '';

    const isPreGen = !cp.loading && !items.length && !cp.error && !cp.generatedTemplateId;
    const normalizeIdeaFn = (C && typeof C.normalizeIdea === 'function')
      ? C.normalizeIdea
      : (s) => String(s || '').replace(/\r\n?/g, '\n').trim();
    const ideaVal = String(cp.idea || '');
    const isFromBreakdown = !isReplyMode && Boolean(cp.fromBreakdown);
    const needTopic = isFromBreakdown || isFreeWrite;
    const topicVal = String(cp.topic || '');
    const normalizeTopicFn = C && typeof C.normalizeTopic === 'function'
      ? C.normalizeTopic
      : (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const draftCache = cp.draftCache && typeof cp.draftCache === 'object' ? cp.draftCache : {};
    const cachedVoiceSet = new Set();
    for (const k of Object.keys(draftCache)) {
      const parts = k.split('|');
      if (parts.length >= 2) cachedVoiceSet.add(parts[1]);
    }
    const pendingVoiceSwitch = Boolean(
      cp.generatedTemplateId &&
      String(cp.generatedVoiceHandle || '').toLowerCase() !== String(activeVoiceHandle || '').toLowerCase()
    );
    const pendingTplSwitch = Boolean(cp.generatedTemplateId && cp.generatedTemplateId !== activeTpl);
    const pendingTopicChange = Boolean(needTopic && cp.generatedTemplateId && normalizeTopicFn(topicVal) !== normalizeTopicFn(cp.generatedTopic));
    const pendingIdeaChange = Boolean(cp.generatedTemplateId && normalizeIdeaFn(ideaVal) !== normalizeIdeaFn(cp.generatedIdea));
    const pendingParamsChange = pendingVoiceSwitch || pendingTplSwitch || pendingTopicChange || pendingIdeaChange;

    let headline;
    if (isPreGen) {
      if (isFromBreakdown) {
        if (activeVoiceBm) {
          headline = src.authorHandle
            ? L(`用「${activeVoiceName}」风格，套用 @${src.authorHandle} 的爆款套路：`, `Apply @${src.authorHandle}'s formula in ${activeVoiceName}'s voice:`)
            : L(`用「${activeVoiceName}」风格套用爆款套路：`, `Apply this viral formula in ${activeVoiceName}'s voice:`);
        } else {
          headline = src.authorHandle
            ? L(`套用 @${src.authorHandle} 的爆款套路，填好选题开写：`, `Apply @${src.authorHandle}'s formula to your topic:`)
            : L('套用这条爆款套路，填好选题开写：', 'Apply this viral formula to your topic:');
        }
      } else if (!isReplyMode && src.sourceType === 'formula-topic') {
        headline = activeVoiceBm
          ? L(`按近期爆款公式，用「${activeVoiceName}」风格写这条选题：`, `Draft this topic with your formula in ${activeVoiceName}'s voice:`)
          : L('已按爆款公式填入选题，可直接微调后开写：', 'Topic pre-filled from your formula — tweak or start drafting:');
      } else if (activeVoiceBm) {
        if (isReplyMode) {
          headline = src.authorHandle
            ? L(`用「${activeVoiceName}」的口吻回复 @${src.authorHandle} 这条：`, `Reply to @${src.authorHandle} in ${activeVoiceName}'s voice:`)
            : L(`用「${activeVoiceName}」的口吻回复：`, `Reply in ${activeVoiceName}'s voice:`);
        } else if (isFreeWrite) {
          headline = L(`用「${activeVoiceName}」的近期风格直接写一条：`, `Draft a post in ${activeVoiceName}'s recent voice:`);
        } else if (src.isAutoPeek) {
          headline = L(`刚刷到一条起势热帖（${fmtCount(src.views)} 曝光），用「${activeVoiceName}」风格借势写一条？`, `Spotted a rising post (${fmtCount(src.views)} views) — draft it in ${activeVoiceName}'s voice?`);
        } else {
          headline = src.authorHandle
            ? L(`用「${activeVoiceName}」的近期风格改写 @${src.authorHandle} 这条：`, `Rewrite @${src.authorHandle}'s post in ${activeVoiceName}'s voice:`)
            : L(`用「${activeVoiceName}」的近期风格写一条：`, `Draft in ${activeVoiceName}'s recent voice:`);
        }
      } else {
        headline = isReplyMode
          ? (src.authorHandle
            ? L(`针对 @${src.authorHandle} 这条回复，选个回应风格：`, `Pick a reply style for @${src.authorHandle}'s comment:`)
            : L('选好回复风格并输入思路，让小精灵帮你想几条：', 'Pick a reply style & optional angle:'))
          : (src.isAutoPeek
            ? L(`刚刷到一条起势热帖（${fmtCount(src.views)} 曝光），要不要顺手借势写一条？`, `Spotted a rising post (${fmtCount(src.views)} views) — want to draft a take?`)
            : (src.authorHandle
              ? L(`基于 @${src.authorHandle} 这条，选风格并给个思路：`, `Pick a style & optional angle for @${src.authorHandle}'s post:`)
              : L('选好风格并输入创作思路，让小精灵来写：', 'Pick a style & optional angle to start drafting:')));
      }
    } else if (cp.loading) {
      if (cp.voiceSyncing && activeVoiceBm) {
        headline = L(`正在拉取「${activeVoiceName}」近期推文并起草…`, `Fetching ${activeVoiceName}'s recent posts…`);
      } else if (activeVoiceBm) {
        headline = isReplyMode
          ? L(`正在用「${activeVoiceName}」的口吻生成回复：`, `Drafting replies in ${activeVoiceName}'s voice:`)
          : L(`正在用「${activeVoiceName}」的风格写稿：`, `Drafting in ${activeVoiceName}'s voice:`);
      } else {
        headline = isReplyMode
          ? (src.authorHandle ? L(`正在回复 @${src.authorHandle}：`, `Replying to @${src.authorHandle}:`) : L('正在生成回复：', 'Drafting replies:'))
          : (src.authorHandle ? L(`正在基于 @${src.authorHandle} 写稿：`, `Drafting from @${src.authorHandle}:`) : L('正在写稿：', 'Drafting posts:'));
      }
    } else if (cp.reason) {
      headline = cp.reason;
    } else if (isFromBreakdown) {
      headline = activeVoiceBm
        ? L(`已用「${activeVoiceName}」风格套用爆款公式写好 3 个方向：`, `Drafted 3 angles with this formula in ${activeVoiceName}'s voice:`)
        : L('已按爆款公式围绕你的选题草拟好 3 个方向：', 'Drafted 3 angles on your topic using this formula:');
    } else if (activeVoiceBm) {
      headline = isReplyMode
        ? L(`已用「${activeVoiceName}」的近期口吻草拟好回复：`, `Drafted replies in ${activeVoiceName}'s voice:`)
        : (isFreeWrite
          ? L(`已用「${activeVoiceName}」的近期风格写好 3 个方向：`, `Drafted 3 angles in ${activeVoiceName}'s voice:`)
          : L(`已用「${activeVoiceName}」的近期风格改写完成：`, `Rewritten in ${activeVoiceName}'s recent voice:`));
    } else {
      headline = isReplyMode
        ? L(`结合你的说话口吻，针对 @${src.authorHandle || ''} 这条回复草拟好了：`, `Drafted replies in your voice for @${src.authorHandle || ''}:`)
        : (src.isAutoPeek
          ? L(`刚起势 ${fmtCount(src.views)} 曝光，跟你历史爆款很搭，顺手草拟了一条：`, `Rising fast (${fmtCount(src.views)} views) & matches your past hits — drafted a take:`)
          : L(`结合你的历史爆款风格，基于 @${src.authorHandle || ''} 这条草拟好了：`, `Drafted in your voice based on @${src.authorHandle || ''}'s post:`));
    }

    const threadCtxList = isReplyMode && Array.isArray(src.threadContext) ? src.threadContext : [];
    const parentCtx = threadCtxList.length ? threadCtxList[0] : null;
    const parentText = parentCtx
      ? ((C && typeof C.pickSourceText === 'function') ? C.pickSourceText(parentCtx, LANG) : String(parentCtx.text || ''))
      : '';
    const parentLabel = parentCtx && parentCtx.authorHandle
      ? L(`原帖 @${String(parentCtx.authorHandle).replace(/^@+/, '')}：`, `Original @${String(parentCtx.authorHandle).replace(/^@+/, '')}: `)
      : L('原帖：', 'Original: ');

    let srcPreviewHtml = '';
    if (isPreGen) {
      if (isReplyMode && parentText) {
        srcPreviewHtml = `<div class="cp-src-preview cp-src-with-parent">
          <div class="cp-src-node cp-src-parent" title="${esc(parentText)}">
            <div class="cp-src-rail" aria-hidden="true"><span class="cp-src-dot"></span>${srcText ? '<span class="cp-src-line"></span>' : ''}</div>
            <div class="cp-src-body"><span class="cp-src-who">${esc(parentLabel)}</span><span class="cp-src-txt">${esc(parentText)}</span></div>
          </div>
          ${srcText ? `<div class="cp-src-node cp-src-reply">
            <div class="cp-src-rail" aria-hidden="true"><span class="cp-src-dot on"></span></div>
            <div class="cp-src-body"><span class="cp-src-txt">${esc(srcText)}</span></div>
          </div>` : ''}
        </div>`;
      } else if (srcText) {
        srcPreviewHtml = `<div class="cp-src-preview"><div class="cp-src-clamp">${esc(srcText)}</div>${isReplyMode && cp.contextLoading ? `<div class="cp-src-hint">${L('正在关联原帖上下文…', 'Loading original post context…')}</div>` : ''}</div>`;
      } else if (isReplyMode && cp.contextLoading) {
        srcPreviewHtml = `<div class="cp-src-preview"><span class="cp-src-hint">${L('正在关联原帖上下文…', 'Loading original post context…')}</span></div>`;
      }
    } else if (isReplyMode && parentText) {
      const compactParent = `${parentLabel}${parentText.replace(/\s+/g, ' ').trim()}`;
      srcPreviewHtml = `<div class="cp-parent-chip" title="${esc(compactParent)}"><i class="cp-parent-dot" aria-hidden="true"></i><span class="cp-parent-chip-txt">${esc(L(`已关联${compactParent}`, `Context · ${compactParent}`))}</span></div>`;
    }

    const voiceSectionHtml = renderVoicePicker(m, {
      scope: 'copilot',
      label: L('写作分身', 'Writing Voice'),
      selectedHandle: activeVoiceHandle,
      activeVoiceBm,
      samplePack,
      cachedVoiceSet,
      quickOpen: Boolean(cp.quickVoiceOpen),
      quickDraft: cp.quickVoiceDraft || '',
      quickError: cp.quickVoiceError || '',
      sourceAuthor: src.authorHandle || '',
      syncing: Boolean(cp.voiceSyncing),
      fetchingHandle: ui.bmFetchingHandle,
      styleBusyHandle: ui.bmStyleBusyHandle,
    });

    const buildTplCard = (t) => {
      const on = activeTpl === t.id;
      const ic = copilotTplIconUrl(t);
      const lb = LANG === 'en' ? t.en : t.zh;
      const tip = LANG === 'en' ? t.descEn : t.descZh;
      return `<button type="button" class="cp-tpl${on ? ' on' : ''}" data-act="copilot-tpl" data-v="${t.id}" aria-pressed="${on ? 'true' : 'false'}" title="${esc(tip || lb)}">${ic ? `<img class="cp-tpl-ic" src="${esc(ic)}" alt="" aria-hidden="true">` : ''}<span class="cp-tpl-lb">${esc(lb)}</span></button>`;
    };

    let tplRowHtml = '';
    if (activeVoiceBm && !isReplyMode && C && C.VOICE_NATIVE_TEMPLATE) {
      const nativeTpl = C.VOICE_NATIVE_TEMPLATE;
      const nativeOn = activeTpl === nativeTpl.id;
      const nativeLb = LANG === 'en' ? nativeTpl.en : nativeTpl.zh;
      const nativeTip = LANG === 'en' ? nativeTpl.descEn : nativeTpl.descZh;
      const nativeAva = activeVoiceBm.avatar && /^https?:\/\//i.test(activeVoiceBm.avatar)
        ? `<span class="cp-tpl-ic cp-tpl-native-ic"><img src="${esc(activeVoiceBm.avatar)}" alt="" aria-hidden="true"><span class="cp-tpl-native-spark" aria-hidden="true">✦</span></span>`
        : `<span class="cp-tpl-ic cp-tpl-native-ic fb" aria-hidden="true">${ICONS.sparkle}</span>`;
      const nativeCard = `<button type="button" class="cp-tpl native${nativeOn ? ' on' : ''}" data-act="copilot-tpl" data-v="${nativeTpl.id}" aria-pressed="${nativeOn ? 'true' : 'false'}" title="${esc(nativeTip)}">${nativeAva}<span class="cp-tpl-lb">${esc(nativeLb)}</span></button>`;
      const otherCards = tpls.map(buildTplCard).join('');
      tplRowHtml = `<div class="cp-tpl-voice-row" role="group" aria-label="${esc(L('选择写作风格', 'Choose writing style'))}">${nativeCard}${otherCards}</div>`;
    } else {
      const tplCards = tpls.map(buildTplCard).join('');
      tplRowHtml = `<div class="cp-tpl-row" role="group" aria-label="${esc(isReplyMode ? L('选择回复风格', 'Choose reply style') : L('选择写作风格', 'Choose writing style'))}">${tplCards}</div>`;
    }

    let pendingBarText = '';
    if (pendingVoiceSwitch) {
      const targetVoiceLabel = activeVoiceBm ? activeVoiceName : L('我的风格', 'My Voice');
      pendingBarText = L(`已切到「${targetVoiceLabel}」，点击用新风格重写`, `Switched to "${targetVoiceLabel}" — regenerate`);
    } else if (pendingTplSwitch) {
      pendingBarText = L(`已选「${activeTplLabel}」，点击重新生成`, `"${activeTplLabel}" selected — regenerate`);
    } else if (pendingTopicChange) {
      pendingBarText = L('创作选题已更新，点击重新生成', 'Topic updated — regenerate');
    } else {
      pendingBarText = isReplyMode
        ? L('回复思路已更新，点击重新生成', 'Reply angle updated — regenerate')
        : L('创作思路已更新，点击重新生成', 'Direction updated — regenerate');
    }
    const pendingBar = pendingParamsChange
      ? `<div class="cp-tpl-pending" role="status">
          <span class="cp-tpl-pending-txt">${esc(pendingBarText)}</span>
          <button type="button" class="cp-tpl-pending-btn" data-act="copilot-tpl-regen">${L('重新生成', 'Regenerate')}</button>
        </div>`
      : '';

    let bodyHtml;
    if (isPreGen) {
      bodyHtml = '';
    } else if (cp.loading) {
      const loadingCopy = cp.voiceSyncing && activeVoiceBm
        ? L(`正在拉取 ${activeVoiceName} 近期推文…`, `Fetching ${activeVoiceName}'s posts…`)
        : (isReplyMode && cp.contextLoading
          ? L('正在读取原帖上下文…', 'Fetching original post context…')
          : (isReplyMode
            ? L('正在生成回复…', 'Drafting replies…')
            : (activeVoiceBm
              ? L(`正在用「${activeVoiceName}」风格起草…`, `Drafting in ${activeVoiceName}'s voice…`)
              : L('正在生成草稿…', 'Drafting posts…'))));
      bodyHtml = `<div class="cp-loading">
        <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
        <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
        <div class="ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${loadingCopy}</span></div>
      </div>`;
    } else if (cp.error && !items.length) {
      bodyHtml = `<div class="cp-err">
        <div>${esc(cp.error)}</div>
        <div class="cp-err-acts">
          ${activeVoiceBm ? `<button type="button" class="chip-xs" data-act="copilot-voice" data-v="">${L('切回我的风格', 'Switch to My Voice')}</button>` : ''}
          <button type="button" class="chip-xs" data-act="open-api-options">${L('模型配置 ↗', 'Configure AI ↗')}</button>
          <button type="button" class="chip-xs" data-act="copilot-regen">${L('重试', 'Retry')}</button>
        </div>
      </div>`;
    } else {
      const cardsHtml = items.map((txt, i) => {
        const on = i === draftIdx;
        const angleText = String(angles[i] || '').trim();
        const tag = angleText
          ? L(`方向 ${i + 1} · ${angleText}`, `Angle ${i + 1} · ${angleText}`)
          : L(`方向 ${i + 1}`, `Angle ${i + 1}`);
        const cardRows = isReplyMode ? estimateReplyRows(txt) : 9;
        const cardPh = isReplyMode
          ? L('可在这里直接微调回复…', 'Edit reply before sending…')
          : L('可在这里直接微调草稿…', 'Edit draft before posting…');
        return `<div class="cp-draft-card${on ? ' on' : ''}" data-act="copilot-pick" data-v="${i}">
          <div class="cp-dc-head">
            <span class="cp-dc-tag">${esc(tag)}</span>
            <span class="cp-dc-pick">${on ? L('✓ 已选中', '✓ Selected') : L('点击选中', 'Select')}</span>
          </div>
          <textarea class="cp-text" data-draft-idx="${i}" rows="${cardRows}" placeholder="${cardPh}">${esc(txt || '')}</textarea>
        </div>`;
      }).join('');
      let metaHtml = '';
      if (isReplyMode) {
        if (cachedVoiceSet.size >= 2 && items.length > 1) {
          metaHtml = `<div class="cp-carousel-meta stack"><span class="cp-swipe-tip">${esc(L('点选任意回复 · 切换分身保留草稿', 'Pick a reply · Voices cached'))}</span></div>`;
        }
      } else if (items.length > 1) {
        const dotsHtml = items.map((_, i) =>
          `<button type="button" class="cp-dot${i === draftIdx ? ' on' : ''}" data-act="copilot-pick" data-v="${i}" aria-label="${esc(L(`切换到方向 ${i + 1}`, `Switch to angle ${i + 1}`))}" aria-pressed="${i === draftIdx ? 'true' : 'false'}"></button>`
        ).join('');
        const swipeTip = cachedVoiceSet.size >= 2
          ? L(`右滑看 ${items.length} 个方向 · 切换分身保留草稿`, `Swipe ${items.length} angles · Voices cached`)
          : L(`右滑看 ${items.length} 个方向 · 点选发布`, `Swipe ${items.length} angles · Click to pick`);
        metaHtml = `<div class="cp-carousel-meta"><span class="cp-dots">${dotsHtml}</span><span class="cp-swipe-tip">${esc(swipeTip)}</span></div>`;
      }
      const carouselCls = isReplyMode ? 'cp-carousel stack' : `cp-carousel${items.length > 1 ? ' multi' : ''}`;
      bodyHtml = `<div class="${carouselCls}">${cardsHtml}</div>
        ${metaHtml}
        ${cp.fillNote ? `<div class="cp-note${cp.fillNoteKind === 'err' ? ' err' : ''}">${esc(cp.fillNote)}</div>` : ''}`;
    }

    const maxLen = C && C.MAX_PERSONA_LEN ? C.MAX_PERSONA_LEN : 2000;
    const savedPersona = String((m.settings && m.settings.copilotPersona) || '').trim();
    const personaOpen = !!(cp.personaOpen);
    const personaVal = personaOpen && cp.personaDraft != null ? String(cp.personaDraft) : savedPersona;
    const personaBar = `<button type="button" class="cp-persona-bar${personaOpen ? ' open' : ''}" data-act="copilot-persona-toggle" aria-expanded="${personaOpen ? 'true' : 'false'}">
      <span class="cp-p-lbl">${L('小精灵设定', 'Spirit instructions')}</span>
      <span class="cp-p-badge${savedPersona ? ' on' : ''}">${savedPersona ? L('已生效', 'Active') : L('默认', 'Default')}</span>
      <span class="cp-p-act">${personaOpen ? L('收起 ▴', 'Hide ▴') : (savedPersona ? L('编辑 ▾', 'Edit ▾') : L('配置 ▾', 'Set ▾'))}</span>
    </button>`;
    const personaDrawer = `<div class="cp-persona-collapse${personaOpen ? ' open' : ''}" aria-hidden="${personaOpen ? 'false' : 'true'}">
      <div class="cp-persona-collapse-inner">
        <div class="cp-persona-panel">
          <div class="cp-p-hint">${L('创作小精灵将严格遵循自定义的创作设定要求', 'The writing spirit strictly follows your custom style instructions')}</div>
          <textarea class="cp-persona-inp" rows="4" maxlength="${maxLen}" placeholder="${L('写下你希望小精灵遵循的人设、口吻、篇幅或忌讳…', 'Describe your preferred persona, tone, length, or rules…')}">${esc(personaVal)}</textarea>
          <div class="cp-p-foot">
            <span class="cp-p-meta"><span class="cp-p-cnt">${personaVal.length}/${maxLen}</span>${personaVal || savedPersona ? `<button type="button" class="cp-mute" data-act="copilot-persona-clear">${L('清空', 'Clear')}</button>` : ''}</span>
            <span class="cp-p-acts">
              <button type="button" class="chip-xs" data-act="copilot-persona-save">${L('仅保存', 'Save')}</button>
              <button type="button" class="chip-xs pri" data-act="copilot-persona-apply"${cp.loading ? ' disabled' : ''}>${L('保存并重写', 'Save & rewrite')}</button>
            </span>
          </div>
        </div>
      </div>
    </div>`;

    const maxTopicLen = C && C.MAX_TOPIC_LEN ? C.MAX_TOPIC_LEN : 120;
    const topicHtml = needTopic ? `<div class="cp-topic-box">
      <div class="cp-idea-head">
        <span class="cp-idea-lbl">${L('创作选题', 'Topic')}</span>
        <span class="cp-idea-opt req">${L('必填', 'Required')}</span>
        <button type="button" class="cp-mute cp-topic-clr" data-act="copilot-topic-clear"${topicVal.trim() ? '' : ' style="display:none"'}>${L('清空', 'Clear')}</button>
      </div>
      <input type="text" class="cp-topic-inp" maxlength="${maxTopicLen}" value="${esc(topicVal)}" placeholder="${L('输入你想写的主题，如：GPT-6.3 发布、新产品上线', 'Topic to write about, e.g. GPT-6.3 launch')}">
    </div>` : '';

    const maxIdeaLen = C && C.MAX_IDEA_LEN ? C.MAX_IDEA_LEN : 500;
    const ideaLbl = isReplyMode ? L('回复思路方向', 'Reply direction') : L('创作思路方向', 'Your direction');
    const ideaBadge = `<span class="cp-idea-opt">${L('选填', 'Optional')}</span>`;
    const ideaPh = isReplyMode
      ? L('想幽默接梗、补充细节还是引导互动？写一句话或留空直接生成 3 条…', 'Share the point or vibe for your reply, or leave blank for 3 options…')
      : (isFreeWrite
        ? L('补充切入角度、亲身经历或重点观点；留空则按默认直接生成 3 个版本…', 'Optional angle, story, or key points; leave blank to auto-draft 3 angles…')
        : L('写一句你想表达的观点、经历或切入角度；留空则按默认直接生成 3 个版本…', 'Share your take, story, or angle; leave blank to auto-draft 3 angles…'));
    const ideaHtml = `${topicHtml}<div class="cp-idea-box">
      <div class="cp-idea-head">
        <span class="cp-idea-lbl">${ideaLbl}</span>
        ${ideaBadge}
        <button type="button" class="cp-mute cp-idea-clr" data-act="copilot-idea-clear"${ideaVal.trim() ? '' : ' style="display:none"'}>${L('清空', 'Clear')}</button>
      </div>
      <textarea class="cp-idea-inp" rows="${isPreGen ? 3 : 2}" maxlength="${maxIdeaLen}" placeholder="${ideaPh}">${esc(ideaVal)}</textarea>
    </div>`;

    const headHtml = `<div class="cp-top">
        <span class="cp-why">${esc(headline)}</span>
        <button type="button" class="cp-x" data-act="copilot-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
      </div>
      ${srcPreviewHtml}
      ${voiceSectionHtml}
      ${tplRowHtml}
      ${pendingBar}`;
    const personaHtml = `${personaBar}${personaDrawer}`;
    const startBtnLabel = isReplyMode ? L('✨ 生成回复', '✨ Draft replies') : L('✨ 开始写稿', '✨ Start drafting');
    const startDisabled = needTopic && !normalizeTopicFn(topicVal) ? ' disabled' : '';
    const fillBtnLabel = isReplyMode ? L('填入回复', 'Fill reply') : L('填入到 X', 'Fill in X');
    const pubBtnLabel = cp.publishing
      ? (isReplyMode ? L('正在回复…', 'Replying…') : L('正在发布…', 'Posting…'))
      : (isReplyMode ? L('一键回复', '1-Click Reply') : L('一键 X 发布', '1-Click Post'));
    const actionDisabled = !activeText || cp.loading || cp.publishing;
    const isLowFreq = Boolean(m && m.settings && m.settings.copilotPeekFreq === 'low');
    const muteOpen = Boolean(cp.muteMenuOpen);
    const muteBtnHtml = `<div class="cp-mute-wrap">
      <button type="button" class="cp-mute cp-mute-bell${muteOpen ? ' open' : ''}" data-act="copilot-mute-toggle" aria-haspopup="menu" aria-expanded="${muteOpen ? 'true' : 'false'}">${ICONS.bellOff}<span>${L('今日免打扰', 'Mute today')}</span><span class="cp-mute-chev" aria-hidden="true">▾</span></button>
      ${muteOpen ? `<div class="cp-mute-menu" role="menu">
        <button type="button" class="cp-mm-item" role="menuitem" data-act="copilot-snooze" data-v="today"><b>${L('今日暂时不需要', 'Not needed today')}</b><span>${L('今天不再主动弹出，明天自动恢复', 'Pause auto-pop until tomorrow')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="copilot-snooze" data-v="2h"><b>${L('2 小时内别打扰', 'Pause for 2 hours')}</b><span>${L('先专注刷推，2 小时后再提醒', 'Take a 2-hour break')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="copilot-peek-freq" data-v="${isLowFreq ? 'normal' : 'low'}"><b>${isLowFreq ? L('恢复正常频率', 'Restore normal frequency') : L('减少出现频率', 'Show less often')}</b><span>${isLowFreq ? L('当前已调低 · 恢复后及时提醒热帖', 'Currently low · resume normal alerts') : L('每天最多 1 次，仅大爆点提醒', 'Max 1/day, major hits only')}</span></button>
        <div class="cp-mm-sep" aria-hidden="true"></div>
        <button type="button" class="cp-mm-item is-off" role="menuitem" data-act="copilot-peek-off"><b>${L('关闭自动弹出', 'Turn off auto-pop')}</b><span>${L('之后仍可随时点推文旁入口', 'Still available on tweets anytime')}</span></button>
      </div>` : ''}
    </div>`;
    const footHtml = isPreGen
      ? `<div class="cp-foot">
          <div class="cp-foot-left">
            ${muteBtnHtml}
          </div>
          <div class="cp-foot-right">
            <button type="button" class="cp-btn pri" data-act="copilot-start"${startDisabled}>${startBtnLabel}</button>
          </div>
        </div>`
      : `<div class="cp-foot-stack">
          <div class="cp-foot-pri">
            <button type="button" class="cp-btn sec" data-act="copilot-fill"${actionDisabled ? ' disabled' : ''}>${fillBtnLabel}</button>
            <button type="button" class="cp-btn pri" data-act="copilot-publish"${actionDisabled ? ' disabled' : ''}>${ICONS.xLogo}<span>${pubBtnLabel}</span></button>
          </div>
          <div class="cp-foot-sub">
            ${muteBtnHtml}
            ${pendingParamsChange
              ? `<button type="button" class="cp-mute-act" data-act="copilot-tpl-regen"${cp.loading || cp.publishing ? ' disabled' : ''}>${L('重新生成', 'Regenerate')}</button>`
              : `<button type="button" class="cp-mute-act" data-act="copilot-regen"${cp.loading || cp.publishing ? ' disabled' : ''}>${L('换个角度', 'New angle')}</button>`}
          </div>
        </div>`;
    const castCardAva = activeVoiceBm && activeVoiceBm.avatar && /^https?:\/\//i.test(activeVoiceBm.avatar)
      ? `<img class="cp-cc-ava" src="${esc(activeVoiceBm.avatar)}" alt="">`
      : (activeVoiceBm
        ? `<span class="cp-cc-ava fb">${esc(String(activeVoiceName || activeVoiceHandle || '?').slice(0, 1).toUpperCase())}</span>`
        : '');
    const castCardHtml = activeVoiceBm
      ? `<div class="cp-cast-card-inner">
          <span class="cp-cc-spark" aria-hidden="true">✦</span>
          <span class="cp-cc-badge" aria-hidden="true">${L('分身', 'Voice')}</span>
          <span class="cp-cc-ava-ring">${castCardAva}</span>
          <span class="cp-cc-name">${esc(activeVoiceName)}</span>
          <span class="cp-cc-foil" aria-hidden="true"></span>
        </div>`
      : '';
    const mainHtml = `${bodyHtml}${footHtml}`;
    return { headHtml, ideaHtml, personaHtml, mainHtml, isCasting: Boolean(cp.loading), castCardHtml, hasVoiceCard: Boolean(activeVoiceBm) };
  }

  function renderCopilotBubble(m, ui) {
    const parts = renderCopilotParts(m, ui);
    if (!parts) return '';
    const hasVoiceCard = Boolean(parts.hasVoiceCard);
    const voiceCastCls = parts.isCasting && hasVoiceCard ? ' has-voice-cast' : '';
    const castCls = parts.isCasting ? ' is-casting' : '';
    const mascotCls = parts.isCasting ? ' casting' : '';
    const cardCls = parts.isCasting && hasVoiceCard ? ' casting' : '';
    return `<div class="cp-bubble${castCls}${voiceCastCls}" role="dialog" aria-label="${L('蓝V小精灵草稿建议', 'X Growth Studio draft suggestion')}" data-stop="1">
      <div class="cp-cast-card${cardCls}"${hasVoiceCard ? ' data-has-voice="1"' : ''} aria-hidden="true">${parts.castCardHtml || ''}</div>
      <div class="cp-mascot${mascotCls}" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
      <div class="cp-slot-head">${parts.headHtml}</div>
      <div class="cp-slot-idea">${parts.ideaHtml}</div>
      <div class="cp-slot-persona">${parts.personaHtml}</div>
      <div class="cp-slot-main">${parts.mainHtml}</div>
    </div>`;
  }

  function renderAccountBar(m) {
    const verifiedIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="var(--blue)"/><path d="M8.4 12.2l2.4 2.5 5-5.2" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const count = n => n == null ? L('未知', 'Unknown') : Math.round(n).toLocaleString('en-US');
    const fStr = count(m.followers);
    const vStr = count(m.verifiedFollowers);
    const pct = m.followers > 0 && m.verifiedFollowers != null
      ? ((m.verifiedFollowers / m.followers) * 100).toFixed(1) : null;
    const parts = [
      `<span class="acct-stat"><b>${esc(fStr)}</b> ${L('粉丝', 'followers')}</span>`,
      `<span class="acct-stat acct-ver">${verifiedIcon}<b>${esc(vStr)}</b> ${L('蓝 V 粉丝', 'verified')}</span>`,
    ];
    const tipParts = [L(`总粉丝 ${fStr}`, `${fStr} followers`), L(
      `蓝 V 粉丝 ${vStr}${pct != null ? `（占 ${pct}%）` : ''}`,
      `${vStr} verified${pct != null ? ` (${pct}%)` : ''}`
    )];
    return `<div class="acct-bar" title="${esc(tipParts.join(' · '))}">${parts.join('<span class="acct-dot" aria-hidden="true">·</span>')}</div>`;
  }

  function render(m, ui) {
    ui = ui || {};
    if (m.lang) setLang(m.lang);
    const logo = logoHtml();
    const inSubView = !!(ui.showSettings);
    if (ui.celebrateModal && !inSubView) {
      return renderCelebrateModal(m, ui);
    }
    if (ui.onboardModal && !inSubView) {
      return renderOnboardingModal(m, logo);
    }
    if (ui.collapsed) {
      return renderMini(m);
    }
    const step2Compact = !m.hasOverview
      ? `<a class="ob-step compact" data-onboard-target="step2" href="${LINKS.analytics}">
          ${ONBOARD_SVGS.analytics}
          <div class="ob-info">
            <div class="ob-sh"><b>${L('第 2 步：同步曝光趋势', 'Step 2: sync views & trends')}</b></div>
            <div class="ob-sd">${L('打开 X 数据分析页读取每日曝光走势', 'Open X Analytics to read daily views')}</div>
          </div>
          <span class="ob-cta">${L('去打开 →', 'Open →')}</span>
        </a>`
      : '';
    let body;
    let showTop = !inSubView;
    const panelTab = (m.settings && m.settings.panelTab) || 'me';
    const showTabs = !inSubView;
    if (ui.showSettings) body = renderSettings(m, ui);
    else if (panelTab === 'radar') {
      body = renderRadarTab(m, ui);
      showTop = false;
    } else if (panelTab === 'benchmarks') {
      body = renderBenchmarksTab(m, ui);
      showTop = false;
    } else if (m.isEnrolled && m.earnings) body = renderEarnings(m, ui) + step2Compact;
    else if (m.showThresholdProgress && (m.hasOverview || m.progress.impressions.source === 'page')) {
      const tag = m.status === 'eligible' ? `<div class="tag ok">${L('已达标，可以申请', 'Eligible — you can apply')}</div>` : m.status === 'pending' ? `<div class="tag">${L('审核中', 'Under review')}</div>` : m.status === 'paused' ? `<div class="tag bad">${L('收益已暂停，详见收益页', 'Rewards paused — see Rewards page')}</div>` : '';
      body = tag + renderProgress(m) + step2Compact;
    } else if (m.hasOverview) {
      body = renderProgress(m) +
        `<a class="ob-step compact" data-onboard-target="step1" href="${LINKS.rewards}">
          ${ONBOARD_SVGS.rewards}
          <div class="ob-info">
            <div class="ob-sh"><b>${L('还差一步：同步收益页', 'One more step: sync Rewards')}</b></div>
            <div class="ob-sd">${L('自动识别是否已开通并估算下次发放', 'Detects enrollment and estimates your next payout')}</div>
          </div>
          <span class="ob-cta">${L('去打开 →', 'Open →')}</span>
        </a>`;
    } else {
      body = renderMissingOverview(m);
    }
    const top = showTop ? `<div class="sep"></div>${renderTop(m, ui)}` : '';
    const acctBar = showTabs ? renderAccountBar(m) : '';
    const tabsBar = showTabs ? renderPanelTabs(m) : '';
    const foot = renderFoot(m, ui);
    const hasAnyData = !!(m.hasOverview || m.hasOcr || m.hasPosts);
    const skel = ui.syncing && !inSubView && !hasAnyData && panelTab === 'me' ? renderSkeleton() : '';
    const whoText = m.displayName || ('@' + m.handle);
    const whoTitle = m.displayName ? `${m.displayName} (@${m.handle})` : `@${m.handle}`;
    const copilotHtml = ui.copilotInPortal ? '' : renderCopilotBubble(m, ui);
    let cardFoot = '';
    if (ui.showSettings) cardFoot = renderSettingsFoot();
    else {
      const subFoot = panelTab === 'benchmarks' ? renderBenchmarksFoot(m, ui) : '';
      cardFoot = `${subFoot}${foot}`;
    }
    return `<div class="card${ui.syncing ? ' is-syncing' : ''}">
      <div class="head" data-drag="1">
        <div class="head-id">
          ${ownerImage(m, 'avatar')}
          <div class="head-meta">
            <span class="who" title="${esc(whoTitle)}">${esc(whoText)}</span>
            <span class="brand head-brand">${logo}<span>${brandName()}</span></span>
          </div>
        </div>
        <span class="tools">
          ${!inSubView ? `<button type="button" class="icon-btn share-btn" data-act="share" title="${L('分享数据卡片', 'Share stats card')}" aria-label="${L('分享数据卡片', 'Share stats card')}">${ICONS.share}</button>` : ''}
          ${!inSubView ? `<button type="button" class="icon-btn rg-head-btn${ui.replyGuard && ui.replyGuard.pendingCount > 0 ? ' has-dot' : ''}" data-act="reply-guard-open" title="${L('评论区巡检 · 批量起草回复', 'Reply Patrol · Batch draft comments')}" aria-label="${L('评论区巡检 · 批量起草回复', 'Reply Patrol · Batch draft comments')}">${ICONS.replyGuard}${ui.replyGuard && ui.replyGuard.pendingCount > 0 ? '<i class="rg-badge-dot" aria-hidden="true"></i>' : ''}</button>` : ''}
          ${!ui.showSettings ? `<button type="button" class="icon-btn${ui.syncing ? ' spinning' : ''}" data-act="sync-now" title="${L('立即同步', 'Sync now')}" aria-label="${L('立即同步', 'Sync now')}">${ICONS.sync}</button>` : ''}
          <button type="button" class="icon-btn${ui.showSettings ? ' active' : ''}" data-act="settings" title="${ui.showSettings ? L('返回面板', 'Back to panel') : L('设置', 'Settings')}" aria-label="${ui.showSettings ? L('返回面板', 'Back to panel') : L('设置', 'Settings')}">${ICONS.settings}</button>
          <button type="button" class="icon-btn" data-act="collapse" title="${L('收起', 'Collapse')}" aria-label="${L('收起', 'Collapse')}">${ICONS.collapse}</button>
        </span>
      </div>
      ${acctBar}
      ${tabsBar}
      ${!inSubView ? `<div class="hx-actions">
        <button type="button" class="chip-xs pri" data-act="hot-posts">${L('热门自动评论', 'Hot replies')}</button>
        <button type="button" class="chip-xs" data-act="discover-posts">${L('找 30 条同类帖', '30 similar posts')}</button>
        <button type="button" class="chip-xs" data-act="schedule-posts">${L('定时发帖', 'Schedule')}</button>
        <button type="button" class="chip-xs pri" data-act="automation">${L('自动化中心', 'Automation')}</button>
      </div>` : ''}
      <div class="body-wrap">
        <div class="content">${body}${top}</div>
        ${skel}
      </div>
      ${cardFoot}
    </div>${copilotHtml}`;
  }

  function niceMax(v) {
    if (!Number.isFinite(v) || v <= 0) return 10;
    const exp = Math.pow(10, Math.floor(Math.log10(v)));
    for (const s of [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10]) {
      if (s * exp >= v) return s * exp;
    }
    return 10 * exp;
  }

  function fmtWeekday(dateStr) {
    if (!dateStr) return '';
    const dow = new Date(dateStr + 'T00:00:00Z').getUTCDay();
    return L(['周日', '周一', '周二', '周三', '周四', '周五', '周六'][dow], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow]);
  }

  function buildWavePlot(vals, opts) {
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals, 0);
    let yMin = 0;
    let yMax = niceMax(rawMax);
    if (opts && opts.zoom) {
      if (rawMax === rawMin) {
        const span = Math.max(10, Math.round(rawMax * 0.05) || 10);
        yMin = Math.max(0, rawMin - span);
        yMax = rawMax + span;
      } else {
        const span = rawMax - rawMin;
        const step = niceMax(span / 4) / 2 || 1;
        yMin = Math.max(0, Math.floor((rawMin - span * 0.12) / step) * step);
        yMax = Math.ceil((rawMax + span * 0.12) / step) * step;
        if (yMax <= yMin) yMax = yMin + step;
      }
    }
    const yMid = Math.round((yMin + yMax) / 2);
    const ySpan = Math.max(1, yMax - yMin);
    const peakIdx = rawMax > 0 ? vals.indexOf(rawMax) : -1;

    const W = 420;
    const H = 80;
    const PAD_T = 14;
    const PAD_B = 72;
    const X_PAD = 21;
    const spanY = PAD_B - PAD_T;
    const n = vals.length;
    const pts = vals.map((v, i) => {
      const x = X_PAD + (n > 1 ? (i / (n - 1)) * (W - 2 * X_PAD) : (W - 2 * X_PAD) / 2);
      const y = PAD_B - ((v - yMin) / ySpan) * spanY;
      return { x, y, xPct: (x / W) * 100, yPct: (y / H) * 100 };
    });

    let linePath = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const mx = ((p0.x + p1.x) / 2).toFixed(1);
      linePath += ` C ${mx},${p0.y.toFixed(1)} ${mx},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
    }
    const areaPath = `${linePath} L ${pts[n - 1].x.toFixed(1)},${PAD_B} L ${pts[0].x.toFixed(1)},${PAD_B} Z`;
    const gridHtml = [PAD_T, (PAD_T + PAD_B) / 2, PAD_B]
      .map((y) => `<line class="exp-chart-grid" x1="${X_PAD}" y1="${y.toFixed(1)}" x2="${W - X_PAD}" y2="${y.toFixed(1)}"/>`)
      .join('');
    return { W, H, rawMax, yMin, yMax, yMid, peakIdx, pts, linePath, areaPath, gridHtml };
  }

  function renderWaveBox(opts) {
    const g = opts.geo;
    return `<div class="exp-chart${opts.dense ? ' dense' : ''}">
      <div class="exp-chart-h">${opts.headHtml}</div>
      <div class="exp-chart-body">
        <div class="exp-chart-y" aria-hidden="true"><span>${fmtCount(g.yMax)}</span><span>${fmtCount(g.yMid)}</span><span>${fmtCount(g.yMin)}</span></div>
        <div class="exp-chart-main">
          <div class="exp-chart-plot">
            <svg class="exp-chart-svg" viewBox="0 0 ${g.W} ${g.H}" preserveAspectRatio="none" aria-hidden="true">
              ${g.gridHtml}
              <path class="exp-chart-area" d="${g.areaPath}"/>
              <path class="exp-chart-line" d="${g.linePath}" vector-effect="non-scaling-stroke"/>
            </svg>
            <div class="exp-chart-hits">${opts.hitsHtml}</div>
          </div>
          <div class="exp-chart-x">${opts.xAxisHtml}</div>
        </div>
      </div>
    </div>`;
  }

  function deriveHourlyFromTrace(trace) {
    if (!trace || trace.length < 4) return [];
    const byHour = new Map();
    for (const pt of trace) {
      const hTs = Math.floor(pt.ts / 3600000) * 3600000;
      byHour.set(hTs, pt.total);
    }
    const hours = [...byHour.keys()].sort((a, b) => a - b);
    if (hours.length < 4) return [];
    const out = [];
    for (let i = 1; i < hours.length; i++) {
      const imp = Math.max(0, byHour.get(hours[i]) - byHour.get(hours[i - 1]));
      out.push({
        ts: hours[i],
        imp,
        prevImp: out.length ? out[out.length - 1].imp : null,
      });
    }
    return out;
  }

  function sparseAxisHtml(list, labelFn) {
    const n = list.length;
    const step = n <= 7 ? 1 : Math.ceil((n - 1) / 5);
    return list.map((item, i) => {
      const show = n <= 7 || i === 0 || i === n - 1 || (i % step === 0 && (n - 1 - i) >= Math.ceil(step * 0.6));
      return show ? { i, label: labelFn(item) } : null;
    });
  }

  /** 近 7 天弹窗顶部每日波浪走势图：左侧 3 档刻度、底部日期、指标切换与逐日悬停明细 */
  function renderExposure7dChart(m, metric) {
    const days = m.daily7;
    if (!days || days.length < 2) return '';
    const key = metric === 'imp' ? 'imp' : 'impV';
    const headHtml = `<span class="exp-chart-t">${L('近 7 天每日走势', 'Daily trend (7d)')}</span>
      <span class="segs exp-chart-segs">
        <button type="button" class="seg${key === 'impV' ? ' on' : ''}" data-act="exp-metric" data-v="impV">${L('蓝V曝光', 'Verified')}</button>
        <button type="button" class="seg${key === 'imp' ? ' on' : ''}" data-act="exp-metric" data-v="imp">${L('总曝光', 'Total')}</button>
      </span>`;
    // Partial reports must not create zero-valued points for missing days.
    if (days.some(day => day[key] == null)) {
      const summary = days.map(day => fmtDay(day.date) + ' ' +
        (day[key] == null ? L('未知', 'Unknown') : fmtCount(day[key]))).join(' · ');
      return `<div class="exp-chart"><div class="exp-chart-h">${headHtml}</div><div class="exp-chart-cap">${esc(summary)}</div></div>`;
    }
    const g = buildWavePlot(days.map((d) => d[key]));
    const hitsHtml = days.map((d, i) => {
      const p = g.pts[i];
      const prev = key === 'imp' ? d.prevImp : d.prevImpV;
      const cur = d[key];
      const diff = prev != null && prev > 0 ? (cur - prev) / prev : null;
      const shareStr = d.share != null ? `${(d.share * 100).toFixed(1)}%` : null;
      const tipHtml = tip(`${fmtDay(d.date)} · ${fmtWeekday(d.date)}`, [
        [L('蓝V曝光', 'Verified views'), fmtCount(d.impV), key === 'impV'],
        [L('总曝光', 'Total views'), fmtCount(d.imp), key === 'imp'],
        shareStr && [L('蓝V占比', 'Verified share'), shareStr],
        diff != null && [L('较前日', 'vs prev day'), `${diff >= 0 ? '+' : ''}${Math.round(diff * 100)}%`],
      ], L('供观察每日曝光波动趋势', 'Daily breakdown for trend reference'));
      const isPeak = i === g.peakIdx;
      const peakTag = isPeak ? `<span class="exp-chart-peak" style="top:${p.yPct.toFixed(2)}%">${fmtCount(g.rawMax)}</span>` : '';
      return `<div class="exp-chart-hit${isPeak ? ' is-peak' : ''}" data-tip="1" tabindex="0" style="left:${p.xPct.toFixed(2)}%">${tipHtml}<i class="exp-chart-vline" aria-hidden="true"></i><i class="exp-chart-dot" style="top:${p.yPct.toFixed(2)}%" aria-hidden="true"></i>${peakTag}</div>`;
    }).join('');
    const xAxisHtml = days.map((d, i) => `<span style="left:${g.pts[i].xPct.toFixed(2)}%">${fmtDay(d.date)}</span>`).join('');
    return renderWaveBox({ geo: g, headHtml, hitsHtml, xAxisHtml, dense: false });
  }

  /** 今日弹窗顶部走势图：Stage 3 逐小时新增波浪图 → Stage 2 本地累计曲线 → Stage 1 建基准提示 */
  function renderExposureTodayChart(m, ui) {
    const officialH = m.todayHourly && m.todayHourly.length >= 3 ? m.todayHourly : null;
    const derivedH = !officialH ? deriveHourlyFromTrace(m.todayTrace) : null;
    const hours = officialH || (derivedH && derivedH.length >= 3 ? derivedH : null);

    if (hours) {
      const n = hours.length;
      const g = buildWavePlot(hours.map((h) => h.imp));
      const hitW = Math.min(16, Math.max(4, 90 / n));
      const todayTotal = m.today ? m.today.total : 0;
      const tipNote = officialH
        ? L('来自 X 按小时回填的总曝光（不区分蓝V）', 'X hourly total backfill (all viewers)')
        : L('按本地同步记录的相邻整点差值推算，仅供参考', 'Derived from hourly local sync checkpoints, for reference only');
      const hitsHtml = hours.map((pt, i) => {
        const p = g.pts[i];
        const diff = pt.prevImp != null && pt.prevImp > 0 ? (pt.imp - pt.prevImp) / pt.prevImp : null;
        const tipHtml = tip(`${fmtHour(pt.ts)} – ${fmtHour(pt.ts + 3600000)}`, [
          [L('该小时曝光', 'Hourly views'), fmtCount(pt.imp), true],
          todayTotal > 0 && [L('占今日实时', 'Share of today'), `${((pt.imp / todayTotal) * 100).toFixed(1)}%`],
          diff != null && [L('较上一小时', 'vs prev hour'), `${diff >= 0 ? '+' : ''}${Math.round(diff * 100)}%`],
        ], tipNote);
        const isPeak = i === g.peakIdx;
        const peakTag = isPeak ? `<span class="exp-chart-peak" style="top:${p.yPct.toFixed(2)}%">${fmtCount(g.rawMax)}</span>` : '';
        return `<div class="exp-chart-hit${isPeak ? ' is-peak' : ''}" data-tip="1" tabindex="0" style="left:${p.xPct.toFixed(2)}%;width:${hitW.toFixed(2)}%">${tipHtml}<i class="exp-chart-vline" aria-hidden="true"></i><i class="exp-chart-dot" style="top:${p.yPct.toFixed(2)}%" aria-hidden="true"></i>${peakTag}</div>`;
      }).join('');
      const xAxisHtml = sparseAxisHtml(hours, (pt) => fmtHour(pt.ts))
        .map((x) => x ? `<span style="left:${g.pts[x.i].xPct.toFixed(2)}%">${x.label}</span>` : '')
        .join('');
      const headHtml = `<span class="exp-chart-t">${L('今日逐小时走势', 'Hourly trend (today)')}</span><span class="exp-chart-cap">${officialH ? L('总曝光 · 逐小时', 'Total views · hourly') : L('每小时新增 · 本地记录', 'Hourly gains · local')}</span>`;
      return renderWaveBox({ geo: g, headHtml, hitsHtml, xAxisHtml, dense: n > 12 });
    }

    const rawTrace = m.todayTrace || [];
    if (rawTrace.length >= 2) {
      let trace = rawTrace;
      if (rawTrace.length > 24) {
        trace = [];
        for (let i = 0; i < 23; i++) trace.push(rawTrace[Math.round((i / 23) * (rawTrace.length - 1))]);
        trace.push(rawTrace[rawTrace.length - 1]);
      }
      const n = trace.length;
      const g = buildWavePlot(trace.map((x) => x.total), { zoom: true });
      const hitW = Math.min(16, Math.max(4, 90 / n));
      const hitsHtml = trace.map((pt, i) => {
        const p = g.pts[i];
        const prevGain = i > 0 ? Math.max(0, pt.total - trace[i - 1].total) : null;
        const tipHtml = tip(fmtTimeHM(pt.ts, m.now), [
          [L('当时累计曝光', 'Cumulative views'), fmtCount(pt.total), true],
          prevGain != null && [L('较上一点新增', 'Gain since prev'), `+${fmtCount(prevGain)}`],
        ], L('本地同步记录累计走势，满 4 小时后自动切为每小时新增波浪图', 'Local sync trace; switches to hourly gains wave once 4+ hours are recorded'));
        const isPeak = i === g.peakIdx;
        const peakTag = isPeak ? `<span class="exp-chart-peak" style="top:${p.yPct.toFixed(2)}%">${fmtCount(g.rawMax)}</span>` : '';
        return `<div class="exp-chart-hit${isPeak ? ' is-peak' : ''}" data-tip="1" tabindex="0" style="left:${p.xPct.toFixed(2)}%;width:${hitW.toFixed(2)}%">${tipHtml}<i class="exp-chart-vline" aria-hidden="true"></i><i class="exp-chart-dot" style="top:${p.yPct.toFixed(2)}%" aria-hidden="true"></i>${peakTag}</div>`;
      }).join('');
      const xAxisHtml = sparseAxisHtml(trace, (pt) => fmtTimeHM(pt.ts))
        .map((x) => x ? `<span style="left:${g.pts[x.i].xPct.toFixed(2)}%">${x.label}</span>` : '')
        .join('');
      const headHtml = `<span class="exp-chart-t">${L('今日实时走势', 'Today live trend')}</span><span class="exp-chart-cap">${L('累计曝光 · 本地记录', 'Cumulative · local')}</span>`;
      return renderWaveBox({ geo: g, headHtml, hitsHtml, xAxisHtml, dense: n > 12 });
    }

    const headHtml = `<span class="exp-chart-t">${L('今日实时走势', 'Today live trend')}</span><span class="exp-chart-cap">${L('本地同步记录', 'Local trace')}</span>`;
    if (rawTrace.length === 1) {
      const pt = rawTrace[0];
      return `<div class="exp-chart exp-chart-wait-box">
        <div class="exp-chart-h">${headHtml}</div>
        <div class="exp-chart-wait"><span>${esc(L(`已记下 ${fmtTimeHM(pt.ts, m.now)} 基准（${fmtCount(pt.total)}），下次同步后自动画出今日走势图`, `Baseline saved at ${fmtTimeHM(pt.ts, m.now)} (${fmtCount(pt.total)}); trend chart appears on the next sync`))}</span></div>
      </div>`;
    }
    return `<div class="exp-chart exp-chart-wait-box">
      <div class="exp-chart-h">${headHtml}</div>
      <div class="exp-chart-wait">
        <span>${esc(L('同步一次即可建立今日走势起点，之后每次同步自动描点画图。', 'Sync once to start recording today\'s live trend chart.'))}</span>
        <button type="button" class="exp-mini-btn" data-act="exp-sync"${ui && ui.syncing ? ' disabled' : ''}>${ui && ui.syncing ? L('同步中…', 'Syncing…') : L('立即同步', 'Sync now')}</button>
      </div>
    </div>`;
  }

  function buildExposureModalData(m, state, ui) {
    if (m.lang) setLang(m.lang);
    if (m.tz) setTimezone(m.tz);
    const st = state || {};
    const scope = st.scope === 'today' ? 'today' : '7d';
    const kind = st.kind === 'post' || st.kind === 'article' || st.kind === 'reply' ? st.kind : 'all';
    const expAll = m.exposure || {};
    const isToday = scope === 'today';

    let title;
    let note;
    let summaryCards = [];
    let modeHtml = '';
    let active;
    let isDelta = true;
    let untracked = 0;
    let baselineMode = 'no_snap';
    let sinceAt = null;

    let chartHtml = '';
    if (isToday) {
      const exp = expAll.today || { day: null, items: [], trackedSum: 0, replyDelta: 0, counts: { all: 0, post: 0, article: 0, reply: 0 }, baselineMode: 'no_snap', sinceAt: null };
      active = { items: exp.items, sum: exp.trackedSum, replySum: exp.replyDelta, counts: exp.counts };
      baselineMode = exp.baselineMode || 'no_snap';
      sinceAt = exp.sinceAt || null;
      title = L(`今日曝光明细 · ${fmtDay(exp.day)}`, `Today's views · ${fmtDay(exp.day)}`);
      if (baselineMode === 'no_snap') {
        note = L('本列表为本地预估数据（刚升级尚未建立老帖基准，当前仅列出今日新发），仅供参考', 'Estimated locally (baseline not yet synced for older posts; showing today\'s new posts only), for reference only');
      } else if (baselineMode === 'since_first' && sinceAt) {
        note = L(`本列表为本地预估数据（老帖自 ${fmtTimeHM(sinceAt, m.now)} 起追踪，新帖按全天计），仅供参考`, `Estimated locally (older posts tracked since ${fmtTimeHM(sinceAt, m.now)}; new posts full day), for reference only`);
      } else if (baselineMode === 'since_prev' && sinceAt) {
        note = L(`本列表为本地预估数据（自 ${fmtTimeHM(sinceAt, m.now)} 同步起估算），仅供参考`, `Estimated locally since ${fmtTimeHM(sinceAt, m.now)}, for reference only`);
      } else {
        note = L('本列表为本地预估数据，仅供参考', 'Estimated from local snapshots, for reference only');
      }

      const liveTotal = m.today ? m.today.total : null;
      untracked = liveTotal != null ? Math.max(0, liveTotal - exp.trackedSum) : 0;
      const overDiff = liveTotal != null && exp.trackedSum > liveTotal ? exp.trackedSum - liveTotal : 0;
      const liveSub = m.today && m.today.estVerified != null
        ? m.today.measuredToday ? L(`蓝V ${fmtCount(m.today.estVerified)}`, `${fmtCount(m.today.estVerified)} verified`) : L(`蓝V 约 ${fmtCount(m.today.estVerified)}`, `~${fmtCount(m.today.estVerified)} verified`)
        : '';
      summaryCards = [
        [L('今日实时总曝光', 'Today live total'), liveTotal != null ? fmtCount(liveTotal) : L('未知','Unknown'), liveSub, ''],
        [L('已归因到帖子', 'Attributed to posts'), '+' + fmtCount(exp.trackedSum), L(`${exp.counts.all} 篇`, `${exp.counts.all} posts`), 'hl'],
      ];
      if (liveTotal != null && untracked > 0) {
        const unSub = baselineMode === 'no_snap'
          ? L('待同步老帖基准', 'needs baseline sync')
          : baselineMode === 'since_first'
            ? L('建基准前老帖', 'before baseline')
            : L('旧帖或同步时差', 'older/sync lag');
        summaryCards.push([L('未归因曝光', 'Unattributed'), fmtCount(untracked), unSub, 'warn']);
      } else if (overDiff > 0) {
        summaryCards.push([L('接口时差', 'Sync offset'), '+' + fmtCount(overDiff), L('单帖更新更快', 'posts ahead of hourly'), '']);
      } else if (liveTotal != null) {
        summaryCards.push([L('归因覆盖', 'Coverage'), '100%', L('已与实时对齐', 'aligned with live'), '']);
      }
      chartHtml = renderExposureTodayChart(m, ui);
    } else {
      const r7 = expAll.range7 || { days: 7, published: { items: [], sum: 0, replySum: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } }, delta: { items: [], sum: 0, replySum: 0, coveredDays: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } } };
      const mode = st.mode === 'delta' || st.mode === 'published' ? st.mode : (r7.delta.coveredDays >= 7 ? 'delta' : 'published');
      isDelta = mode === 'delta';
      active = isDelta ? r7.delta : r7.published;
      title = L('近 7 天曝光明细', 'Last 7 days views');
      const d = r7.delta;
      const gainLabel = L('近 7 天新增', 'Gains (7d)');
      modeHtml = `<span class="segs exp-modes">
        <button type="button" class="seg${!isDelta ? ' on' : ''}" data-act="exp-mode" data-v="published">${L('近 7 天发布', 'Published (7d)')}</button>
        <button type="button" class="seg${isDelta ? ' on' : ''}" data-act="exp-mode" data-v="delta">${gainLabel}</button>
      </span>`;
      note = isDelta
        ? L(`本列表按近 ${Math.max(1, d.coveredDays)} 天本地同步预估，含老帖新增，仅供参考`, `Estimated from local sync snapshots (${Math.max(1, d.coveredDays)}d tracked, incl. older posts), for reference only`)
        : L('展示近 7 天发布内容的总曝光，不含老帖新增，仅供参考', 'Total views of content published in the last 7 days (excl. older posts), for reference only');
      const total7d = m.trendTotal ? m.trendTotal.sum : null;
      const totalSub = m.trend ? L(`蓝V ${fmtCount(m.trend.sum)}`, `${fmtCount(m.trend.sum)} verified`) : '';
      summaryCards = [
        [L('近 7 天总曝光', 'Total views (7d)'), total7d != null ? fmtCount(total7d) : L('未知','Unknown'), totalSub, ''],
        [
          isDelta ? L('已追踪新增合计', 'Tracked gains') : L('近 7 天发布总曝光', 'Published total'),
          (isDelta ? '+' : '') + fmtCount(active.sum),
          L(`${active.counts.all} 篇`, `${active.counts.all} items`),
          'hl',
        ],
      ];
      if (total7d != null && total7d > 0) {
        if (!isDelta && total7d > active.sum) {
          summaryCards.push([L('老帖贡献（估算）', 'Older posts (est.)'), fmtCount(total7d - active.sum), L('7天前旧帖带来', 'from pre-7d posts'), 'warn']);
        } else if (isDelta && d.coveredDays < 7) {
          summaryCards.push([L('快照进度', 'Snapshot span'), L(`${d.coveredDays} / 7 天`, `${d.coveredDays} / 7d`), L('满7天自动完整', 'full at 7 days'), '']);
        } else if (isDelta && d.coveredDays >= 7 && total7d > active.sum) {
          summaryCards.push([L('未归因曝光', 'Unattributed'), fmtCount(total7d - active.sum), L('90天外或时差', 'older/sync lag'), 'warn']);
        }
      }
      chartHtml = renderExposure7dChart(m, st.chartMetric);
    }

    const counts = active.counts || { all: 0, post: 0, article: 0, reply: 0 };
    const filterBtn = (k, label) => `<button type="button" class="seg${kind === k ? ' on' : ''}" data-act="exp-kind" data-v="${k}">${label}<em>${counts[k] || 0}</em></button>`;
    const filtersHtml = `<span class="segs exp-filters">
      ${filterBtn('all', L('全部', 'All'))}
      ${filterBtn('post', L('短帖', 'Posts'))}
      ${filterBtn('article', L('文章', 'Articles'))}
      ${filterBtn('reply', L('回复', 'Replies'))}
    </span>`;

    const allItems = active.items || [];
    const filtered = kind === 'all' ? allItems : allItems.filter((x) => x.kind === kind);
    const PAGE_SIZE = 30;
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const page = Math.max(1, Math.min(totalPages, Math.floor(Number(st.page) || 1)));
    const startIdx = (page - 1) * PAGE_SIZE;
    const shown = filtered.slice(startIdx, startIdx + PAGE_SIZE);
    const topVal = filtered.length ? (isDelta ? filtered[0].delta : filtered[0].impressions) : 0;
    const maxVal = Math.max(1, topVal, ...shown.map((x) => (isDelta ? x.delta : x.impressions)));

    const kindLabel = (k) => k === 'article' ? L('文章', 'Article') : k === 'reply' ? L('回复', 'Reply') : L('短帖', 'Post');
    const kindFallback = (k) => k === 'article' ? L('（文章）', '(Article)') : k === 'reply' ? L('（回复）', '(Reply)') : L('（无文字）', '(no text)');
    const showUntrackedRow = isToday && kind === 'all' && untracked > 0 && m.hasPosts && page === totalPages;

    let untrackedHtml = '';
    if (showUntrackedRow) {
      let unTitle;
      let unDesc;
      let unAct = '';
      if (baselineMode === 'no_snap') {
        unTitle = L('未归因曝光（老帖今日增量待建基准）', 'Unattributed views (older posts awaiting baseline)');
        unDesc = L('先同步一次建立今日老帖基准，之后老帖每次新增曝光都会自动列在上方。', 'Sync once to set today\'s baseline; subsequent gains on older posts will appear above.');
        unAct = `<button type="button" class="exp-mini-btn" data-act="exp-sync"${ui && ui.syncing ? ' disabled' : ''}>${ui && ui.syncing ? L('同步中…', 'Syncing…') : L('立即同步', 'Sync now')}</button>`;
      } else if (baselineMode === 'since_first') {
        const hm = fmtTimeHM(sinceAt, m.now);
        unTitle = L(`未归因曝光（${hm} 建基准前老帖）`, `Unattributed (older posts before ${hm})`);
        unDesc = L('建基准前产生的老帖曝光无法拆回单帖；明天起将自动衔接昨日基准覆盖全天。', 'Views on older posts before the first sync cannot be split per post; tomorrow will carry over automatically.');
      } else {
        unTitle = L('其他未归因曝光', 'Other unattributed views');
        unDesc = L('可能来自 90 天前旧帖、已删内容，或单帖与小时汇总之间的几分钟同步时差。', 'Likely from posts older than 90 days, deleted posts, or minor sync lag between endpoints.');
      }
      untrackedHtml = `<div class="exp-untracked">
        <div class="exp-untracked-b">
          <div class="exp-untracked-t">${esc(unTitle)}</div>
          <div class="exp-untracked-d">${esc(unDesc)}</div>
          ${unAct}
        </div>
        <div class="exp-untracked-v">${fmtCount(untracked)}</div>
      </div>`;
    }

    let listHtml;
    if (!m.hasPosts) {
      listHtml = `<div class="exp-empty"><p>${L('还没有内容数据，打开一次「数据分析 › 内容」页同步后即可查看每篇帖子曝光。', 'No post data yet. Open Analytics › Content once to load per-post views.')}</p><a class="exp-cta" href="${LINKS.content}">${L('打开内容页同步 →', 'Open Content page →')}</a></div>`;
    } else if (!allItems.length && !showUntrackedRow) {
      const msg = isDelta
        ? L('已记录当前曝光基准，后续新增曝光会在自动或手动同步后出现在这里。', 'Baseline recorded. New view gains will appear here after the next auto or manual sync.')
        : L('最近 7 天内暂无已发布内容。', 'No content published in the last 7 days.');
      const actionBtn = isDelta
        ? `<button type="button" class="exp-cta" data-act="exp-sync"${ui && ui.syncing ? ' disabled' : ''}>${ui && ui.syncing ? L('正在同步…', 'Syncing…') : L('立即同步', 'Sync now')}</button>`
        : '';
      listHtml = `<div class="exp-empty"><p>${msg}</p>${actionBtn}</div>`;
    } else if (!shown.length && !showUntrackedRow) {
      listHtml = `<div class="exp-empty"><p>${L(`当前筛选下暂无${kindLabel(kind)}曝光记录。`, `No ${kindLabel(kind).toLowerCase()} items in this view.`)}</p></div>`;
    } else {
      const rowsHtml = shown.map((item, i) => {
        const rank = startIdx + i + 1;
        const val = isDelta ? item.delta : item.impressions;
        const pctW = Math.max(4, Math.round((val / maxVal) * 100));
        const valText = (isDelta ? '+' : '') + fmtCount(val);
        const subTotal = isDelta ? `<span class="exp-total">${L(`累计 ${fmtCount(item.impressions)}`, `Total ${fmtCount(item.impressions)}`)}</span>` : '';
        const olderTag = isDelta && !isToday && item.isOlder ? `<span class="exp-chip k-older">${L('老帖', 'Older')}</span>` : '';
        const kindTag = `<span class="exp-chip${item.kind === 'reply' ? ' k-reply' : ''}">${kindLabel(item.kind)}</span>`;
        const metaParts = [
          item.createdDay ? fmtDay(item.createdDay) : null,
          `${L('互动', 'Eng.')} ${Number.isFinite(item.rate) ? (item.rate * 100).toFixed(1) + '%' : '—'}`,
          item.bookmarks ? `${L('藏', 'Saves')} ${fmtCount(item.bookmarks)}` : null,
        ].filter(Boolean).join(' · ');
        return `<a class="exp-item${rank <= 3 ? ` r${rank}` : ''}" href="${esc(item.url)}" target="_blank" rel="noopener">
          <span class="n">${rank}</span>
          <span class="exp-body">
            <span class="exp-txt">${esc(item.text || kindFallback(item.kind))}</span>
            <span class="exp-meta">${kindTag}${olderTag}<span>${metaParts}</span></span>
          </span>
          <span class="exp-val">
            <span class="exp-delta">${valText}</span>
            <span class="exp-pbar"><i style="width:${pctW}%"></i></span>
            ${subTotal}
          </span>
        </a>`;
      }).join('');
      listHtml = rowsHtml + untrackedHtml;
    }

    const totalSum = active.sum || 0;
    const replyRatio = totalSum > 0 ? (active.replySum || 0) / totalSum : 0;
    const footLeft = replyRatio >= 0.1
      ? L(`其中回复占 ${Math.round(replyRatio * 100)}%，回复不计入收益`, `Replies account for ${Math.round(replyRatio * 100)}% (excluded from rewards)`)
      : L('点击条目可直达原帖', 'Click any item to open on X');
    const footRight = totalPages > 1
      ? `<div class="exp-pager">
          <button type="button" class="exp-pg-btn" data-act="exp-page" data-v="${page - 1}"${page <= 1 ? ' disabled' : ''}>${L('上一页', 'Prev')}</button>
          <span class="exp-pg-num">${page} / ${totalPages}</span>
          <button type="button" class="exp-pg-btn" data-act="exp-page" data-v="${page + 1}"${page >= totalPages ? ' disabled' : ''}>${L('下一页', 'Next')}</button>
        </div>`
      : '';

    const inner = `<div class="exp-head">
      <div class="exp-title-row">
        <div class="exp-title">${esc(title)}</div>
        <div class="exp-actions">
          <button type="button" class="exp-share-btn" data-act="exp-share" title="${L('分享曝光卡片', 'Share views card')}" aria-label="${L('分享曝光卡片', 'Share views card')}">${ICONS.share}<span>${L('分享图片', 'Share')}</span></button>
          <button type="button" class="exp-close" data-act="close-exposure" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
        </div>
      </div>
      <div class="exp-note">${esc(note)}</div>
      <div class="exp-summary">${summaryCards.map((c) => `<div class="exp-kpi"><div class="exp-kpi-k">${esc(c[0])}</div><div class="exp-kpi-v${c[3] ? ` ${c[3]}` : ''}">${esc(c[1])}</div>${c[2] ? `<div class="exp-kpi-sub">${esc(c[2])}</div>` : ''}</div>`).join('')}</div>
      ${chartHtml}
      <div class="exp-toolbar">${filtersHtml}${modeHtml}</div>
    </div>
    <div class="exp-list">${listHtml}</div>
    <div class="exp-foot"><span>${esc(footLeft)}</span>${footRight}</div>`;

    return { title, inner };
  }

  function renderExposureModalInner(m, state, ui) {
    return buildExposureModalData(m, state, ui).inner;
  }

  function renderExposureModal(m, state, ui) {
    const { title, inner } = buildExposureModalData(m, state, ui);
    return `<div class="exp-backdrop" data-act="close-exposure">
      <div class="exp-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}" data-stop="1">${inner}</div>
    </div>`;
  }

  function clampFloatingPos(pos, panel, viewport, margin = 8) {
    const m = Number.isFinite(margin) && margin >= 0 ? margin : 8;
    const vw = Math.max(0, Number(viewport && viewport.width) || 0);
    const vh = Math.max(0, Number(viewport && viewport.height) || 0);
    const pw = Math.max(0, Number(panel && panel.width) || 0);
    const ph = Math.max(0, Number(panel && panel.height) || 0);
    const rawRight = pos && Number.isFinite(Number(pos.right)) ? Number(pos.right) : 96;
    const rawBottom = pos && Number.isFinite(Number(pos.bottom)) ? Number(pos.bottom) : 20;

    let bottom;
    if (vh >= ph + m * 2) bottom = Math.round(Math.max(m, Math.min(vh - ph - m, rawBottom)));
    else if (vh >= ph) bottom = Math.floor((vh - ph) / 2);
    else bottom = Math.round(vh - ph);

    let right;
    if (vw >= pw + m * 2) right = Math.round(Math.max(m, Math.min(vw - pw - m, rawRight)));
    else if (vw >= pw) right = Math.floor((vw - pw) / 2);
    else right = 0;

    return { right, bottom };
  }

  function rgReasonLabel(reason) {
    if (reason === 'bot') return L('AI 机器人', 'AI bot');
    if (reason === 'spam') return L('广告引流', 'Spam');
    return L('不再回复', 'Blocked');
  }

  function rgProviderBadge(settings) {
    const id = AB && typeof AB.resolveProviderId === 'function'
      ? AB.resolveProviderId(settings)
      : (settings && settings.aiProvider) || 'glm';
    if (id === 'glm') return 'GLM';
    if (id === 'grok-web') return L('X Grok 网页', 'Grok on X');
    if (id === 'openai-compatible') return L('自定义 API', 'Custom API');
    return 'Grok · xAI API';
  }

  function renderReplyGuardSettingsModal(m, ui) {
    const s = m.settings || {};
    const rgUi = (ui && ui.replyGuard) || {};
    const rgWin = Number(s.replyGuardWindowHours) || 24;
    const rgLimit = Number(s.replyGuardBatchLimit) || 5;
    const rgFreq = s.replyGuardPeekFreq === 'low' ? 'low' : 'normal';
    const winChoices = [[12, L('12 小时', '12h')], [24, L('24 小时', '24h')], [48, L('48 小时', '48h')], [168, L('7 天', '7d')]];
    const batchChoices = [[3, L('3 条', '3')], [5, L('5 条', '5')], [8, L('8 条', '8')], [10, L('10 条', '10')]];
    const freqChoices = [['normal', L('正常频率', 'Normal')], ['low', L('低打扰（每日最多 1 批）', 'Low (max 1/day)')]];
    const voicePickerHtml = renderVoicePicker(m, {
      scope: 'rg',
      extraClass: 'rg-voice-sec',
      label: L('回复风格分身', 'Reply Voice Persona'),
      selectedHandle: s.replyGuardVoiceHandle || '',
      quickOpen: Boolean(rgUi.quickVoiceOpen),
      quickDraft: rgUi.quickVoiceDraft || '',
      quickError: rgUi.quickVoiceError || '',
      syncing: Boolean(rgUi.voiceSyncing),
      fetchingHandle: ui && ui.bmFetchingHandle,
      styleBusyHandle: ui && ui.bmStyleBusyHandle,
      actions: {
        select: 'rg-voice',
        quickToggle: 'rg-quick-voice-toggle',
        quickSubmit: 'rg-quick-voice-submit',
        refresh: 'rg-voice-refresh',
        styleCard: 'rg-style-card-open',
        goBm: 'rg-go-bm',
      },
    });
    const bl = Array.isArray(m.replyGuardBlacklist) ? m.replyGuardBlacklist : [];
    const blChipsHtml = bl.length
      ? `<div class="rg-bl-chips">${bl.map((item) => `<span class="rg-bl-chip"><b>@${esc(item.handle)}</b><em>${esc(rgReasonLabel(item.reason))}</em><button type="button" class="rg-bl-del" data-act="rg-bl-remove" data-v="${esc(item.handle)}" title="${L('移出黑名单', 'Remove')}" aria-label="${L('移出黑名单', 'Remove')}">×</button></span>`).join('')}</div>`
      : `<div class="rg-bl-empty">${L('暂无拉黑账号；审查卡片点「不再回复」或下方添加都会自动过滤', 'No blocked accounts yet. Blocked bots and spam accounts are skipped automatically.')}</div>`;

    return `<div class="exp-backdrop rg-backdrop" data-act="rg-settings-close">
      <div class="rg-modal rg-set-modal" role="dialog" aria-modal="true" aria-label="${L('评论区巡检设置', 'Reply Patrol Settings')}" data-stop="1">
        <div class="rg-head">
          <div class="rg-title-row">
            <div class="rg-title-main">
              <span class="rg-head-mascot" aria-hidden="true">${MASCOT_MINI_SVG}</span>
              <div>
                <div class="rg-title">${L('评论区巡检设置', 'Reply Patrol Settings')}</div>
                <div class="rg-sub">${L('调整未回复回看时间、单批起草数与免回复黑名单', 'Configure lookback window, batch size & blocklist')}</div>
              </div>
            </div>
            <button type="button" class="exp-close" data-act="rg-settings-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
          </div>
        </div>
        <div class="rg-set-body">
          <div class="rg-set-row">
            <span class="rg-set-k">${L('未回复时间范围', 'Lookback window')}</span>
            <div class="segs rg-segs">
              ${winChoices.map(([v, label]) => `<button type="button" class="seg${rgWin === v ? ' on' : ''}" data-act="rg-set-opt" data-k="replyGuardWindowHours" data-v="${v}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="rg-set-row">
            <span class="rg-set-k">${L('每次生成卡片数', 'Cards per batch')}</span>
            <div class="segs rg-segs">
              ${batchChoices.map(([v, label]) => `<button type="button" class="seg${rgLimit === v ? ' on' : ''}" data-act="rg-set-opt" data-k="replyGuardBatchLimit" data-v="${v}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="rg-set-row">
            <span class="rg-set-k">${L('巡检提醒频率', 'Patrol frequency')}</span>
            <div class="segs rg-segs">
              ${freqChoices.map(([v, label]) => `<button type="button" class="seg${rgFreq === v ? ' on' : ''}" data-act="rg-set-opt" data-k="replyGuardPeekFreq" data-v="${v}">${label}</button>`).join('')}
            </div>
          </div>
          ${voicePickerHtml}
          <div class="rg-bl-box">
            <div class="rg-bl-head">
              <span>${L('免回复黑名单', 'Reply Blocklist')} <em>(${bl.length})</em></span>
            </div>
            ${blChipsHtml}
            <div class="rg-bl-add">
              <input type="text" class="set-inp rg-bl-inp" data-rg-bl-inp="1" placeholder="${L('输入 @handle 加入不再回复名单', '@handle to block')}">
              <button type="button" class="chip-xs pri" data-act="rg-bl-add">${L('拉黑', 'Block')}</button>
            </div>
          </div>
        </div>
        <div class="rg-foot">
          <button type="button" class="link-btn rg-foot-scan" data-act="rg-settings-scan">${L('立即巡检 →', 'Scan now →')}</button>
          <button type="button" class="rg-send-btn" data-act="rg-settings-close">${L('完成', 'Done')}</button>
        </div>
      </div>
    </div>`;
  }

  function renderReplyGuardPeek(m, ui) {
    const rgUi = ui && ui.replyGuard;
    if (!rgUi || !rgUi.peekOpen || rgUi.modalOpen || ui.showSettings) return '';
    const items = Array.isArray(rgUi.items) ? rgUi.items : [];
    const total = items.length;
    if (!total) return '';
    const isLow = Boolean(m && m.settings && m.settings.replyGuardPeekFreq === 'low');
    const muteOpen = Boolean(rgUi.muteMenuOpen);
    const previewHandles = items.slice(0, 3).map((x) => `@${esc(x.authorHandle)}`).join(' · ');
    const blFiltered = Number(rgUi.filteredBlacklistCount) || 0;
    const muteBtnHtml = `<div class="cp-mute-wrap">
      <button type="button" class="cp-mute cp-mute-bell${muteOpen ? ' open' : ''}" data-act="rg-mute-toggle" aria-haspopup="menu" aria-expanded="${muteOpen ? 'true' : 'false'}">${ICONS.bellOff}<span>${L('今日免打扰', 'Mute today')}</span><span class="cp-mute-chev" aria-hidden="true">▾</span></button>
      ${muteOpen ? `<div class="cp-mute-menu" role="menu">
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="today"><b>${L('今日暂不巡检', 'Not needed today')}</b><span>${L('今天不再弹出巡检提醒，明天恢复', 'Pause patrol until tomorrow')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="2h"><b>${L('2 小时后再查', 'Pause for 2 hours')}</b><span>${L('先专注其他事，2 小时后再提醒', 'Take a 2-hour break')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-peek-freq" data-v="${isLow ? 'normal' : 'low'}"><b>${isLow ? L('恢复正常频率', 'Restore normal frequency') : L('减少巡检频率', 'Show less often')}</b><span>${isLow ? L('当前已调低 · 恢复后及时提醒', 'Currently low · resume normal alerts') : L('每天最多 1 批巡检提醒', 'Max 1 patrol alert per day')}</span></button>
        <div class="cp-mm-sep" aria-hidden="true"></div>
        <button type="button" class="cp-mm-item is-off" role="menuitem" data-act="rg-peek-off"><b>${L('关闭自动巡检', 'Turn off auto-scan')}</b><span>${L('仍可点顶栏图标随时手动巡检', 'Still available in header anytime')}</span></button>
      </div>` : ''}
    </div>`;

    return `<div class="cp-bubble rg-peek" role="dialog" aria-label="${L('评论区待回复提醒', 'Reply Patrol Alert')}" data-stop="1">
      <div class="cp-mascot" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
      <div class="cp-top">
        <span class="cp-why">${esc(L(`巡检到 ${total} 条未回复评论，已批量草拟好回复`, `Found ${total} unreplied comments — drafts ready`))}</span>
        <button type="button" class="cp-x" data-act="rg-peek-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
      </div>
      <div class="rg-peek-meta">
        <span>${previewHandles}${total > 3 ? ` …` : ''}</span>
        ${blFiltered > 0 ? `<em>${esc(L(`已过滤 ${blFiltered} 条黑名单`, `${blFiltered} blocked skipped`))}</em>` : ''}
      </div>
      <div class="cp-foot">
        <div class="cp-foot-left">${muteBtnHtml}</div>
        <div class="cp-foot-right">
          <button type="button" class="cp-btn pri" data-act="rg-open-modal">${L('审查并批量回复 →', 'Review & Reply →')}</button>
        </div>
      </div>
    </div>`;
  }

  function renderReplyGuardModal(m, ui) {
    const rgUi = (ui && ui.replyGuard) || {};
    const s = (m && m.settings) || {};
    const winHours = Number(rgUi.windowHours || s.replyGuardWindowHours) || 24;
    const winText = winHours >= 168 ? L('近 7 天', '7d') : L(`近 ${winHours}h`, `${winHours}h`);
    const batchLimit = Number(s.replyGuardBatchLimit) || 5;
    const items = Array.isArray(rgUi.items) ? rgUi.items : [];
    const blFiltered = Number(rgUi.filteredBlacklistCount) || 0;
    const isBusy = Boolean(rgUi.loading);
    const isSending = Boolean(rgUi.sending);
    const stopRequested = Boolean(rgUi.stopRequested);
    const phase = String(rgUi.phase || '');
    const providerLabelText = rgProviderBadge(s);
    const rgBms = (m && m.benchmarks && Array.isArray(m.benchmarks.list)) ? m.benchmarks.list : [];
    const rgVoiceRaw = String(s.replyGuardVoiceHandle || '').replace(/^@+/, '').trim();
    const rgVoiceBm = rgVoiceRaw
      ? rgBms.find((b) => b && String(b.handle || '').toLowerCase() === rgVoiceRaw.toLowerCase()) || null
      : null;
    const rgVoiceName = rgVoiceBm ? (rgVoiceBm.name || rgVoiceBm.handle) : '';
    const isLow = s.replyGuardPeekFreq === 'low';
    const muteOpen = Boolean(rgUi.muteMenuOpen);
    const isSummon = !isBusy && !items.length && !rgUi.hasScanned && !rgUi.error;
    const isCompact = !items.length;

    let replyCount = 0;
    let skipCount = 0;
    let blCount = 0;
    let sentCount = 0;
    let pendingReplyCount = 0;
    for (const it of items) {
      if (it.sendStatus === 'sent') sentCount++;
      if (it.decision === 'reply') {
        replyCount++;
        if (it.sendStatus !== 'sent') pendingReplyCount++;
      } else if (it.decision === 'blacklist') {
        blCount++;
      } else {
        skipCount++;
      }
    }

    const subBar = isSummon ? '' : `<div class="rg-subbar">
      <div class="rg-sub-info">
        <span class="rg-chip">${esc(winText)}</span>
        <span class="rg-chip is-brain">${esc(providerLabelText)}</span>
        ${rgVoiceName ? `<span class="rg-chip is-voice">${esc(L(`分身：${rgVoiceName}`, `Voice: ${rgVoiceName}`))}</span>` : ''}
        ${blFiltered > 0 ? `<span class="rg-chip is-bl">${esc(L(`已自动过滤 ${blFiltered} 条黑名单`, `${blFiltered} blocked filtered`))}</span>` : ''}
      </div>
      ${items.length && !isBusy && !isSending ? `<div class="rg-sub-acts">
        <button type="button" class="link-btn" data-act="rg-select-normal">${L('仅选正常评论', 'Select clean only')}</button>
        <button type="button" class="link-btn" data-act="rg-skip-all">${L('全跳过', 'Skip all')}</button>
      </div>` : ''}
    </div>`;

    let bodyHtml = '';
    if (isBusy) {
      const busyCopy = phase === 'drafting'
        ? L(`AI 大脑（${providerLabelText}）正在批量起草回复并识别 AI 机器人…`, `AI Brain (${providerLabelText}) is drafting replies & checking bots…`)
        : L(`正在扫描 ${winText} 未回复评论并过滤黑名单…`, `Scanning ${winText} unreplied comments & filtering blocklist…`);
      bodyHtml = `<div class="cp-loading rg-magic-stage" data-rg-wave="1">
        <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
        <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
        <div class="rg-magic-mascot cp-mascot casting" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
        <div class="ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${esc(busyCopy)}</span></div>
      </div>`;
    } else if (rgUi.error && !items.length) {
      bodyHtml = `<div class="rg-empty">
        <p class="rg-err-txt">${esc(rgUi.error)}</p>
        <div class="rg-empty-acts">
          <button type="button" class="exp-cta" data-act="rg-rescan">${L('重新扫描', 'Retry')}</button>
          <button type="button" class="chip-xs" data-act="rg-open-settings">${L('配置 AI 大脑', 'AI Settings')}</button>
        </div>
      </div>`;
    } else if (isSummon) {
      bodyHtml = `<div class="rg-summon">
        <div class="rg-summon-art" aria-hidden="true">${MASCOT_CLOUD_SVG}</div>
        <div class="rg-summon-title">${L('你可以召唤精灵帮你自动巡查评论区，并编写回复文案', 'Summon the Spirit to patrol your comments and draft replies')}</div>
        <div class="rg-summon-desc">${esc(L(`自动筛查${winText}未回复评论 · 单批最多 ${batchLimit} 条 · 自动跳过 AI 机器人与黑名单`, `Checks unreplied comments from the last ${winText} · up to ${batchLimit} cards · filters AI bots & blocklist`))}</div>
        <button type="button" class="rg-summon-btn" data-act="rg-rescan">${ICONS.sparkle}<span>${L('立即召唤精灵', 'Summon Spirit Now')}</span></button>
        <div class="rg-summon-meta">
          <span>${esc(L(`当前大脑：${providerLabelText}${rgVoiceName ? ` · 分身：${rgVoiceName}` : ''}`, `AI Brain: ${providerLabelText}${rgVoiceName ? ` · Voice: ${rgVoiceName}` : ''}`))}</span>
          <span>·</span>
          <button type="button" class="link-btn" data-act="rg-settings-open">${L('调整巡检设置', 'Patrol settings')}</button>
        </div>
      </div>`;
    } else if (!items.length) {
      bodyHtml = `<div class="rg-empty">
        <p>${esc(L(`${winText} 内暂无未回复的新评论${blFiltered > 0 ? `（已自动屏蔽 ${blFiltered} 条黑名单留言）` : ''}。`, `No unreplied comments in ${winText}${blFiltered > 0 ? ` (${blFiltered} blocked skipped)` : ''}.`))}</p>
        <button type="button" class="exp-cta" data-act="rg-rescan">${L('重新扫描', 'Scan again')}</button>
      </div>`;
    } else {
      bodyHtml = `<div class="rg-cards">${items.map((it) => {
        const dec = it.decision === 'reply' || it.decision === 'blacklist' ? it.decision : 'skip';
        const risk = it.risk === 'bot' || it.risk === 'spam' || it.risk === 'review' ? it.risk : 'none';
        const riskLabel = risk === 'bot'
          ? L('🤖 疑似 AI 机器人', '🤖 Suspected AI Bot')
          : (risk === 'spam'
            ? L('⚠️ 广告/引流', '⚠️ Promo / Spam')
            : (risk === 'review' ? L('❓ 需人工核实', '❓ Needs Review') : ''));
        const riskTag = riskLabel
          ? `<span class="rg-risk-chip is-${esc(risk)}" title="${esc(it.riskNote || '')}">${esc(riskLabel)}${it.riskNote ? ` · ${esc(it.riskNote)}` : ''}</span>`
          : '';
        const avaHtml = it.authorAvatar && /^https?:\/\//i.test(it.authorAvatar)
          ? `<img class="rg-ava" src="${esc(it.authorAvatar)}" alt="">`
          : `<span class="rg-ava fb">${esc((it.authorName || it.authorHandle || '?').slice(0, 1).toUpperCase())}</span>`;
        const commentDisplay = it.translatedText || it.text || '';
        const parentLine = it.parentText
          ? `<div class="rg-parent"><span class="rg-parent-dot" aria-hidden="true"></span><span class="rg-parent-txt"><b>${L('原帖', 'Post')}</b> ${esc(it.parentText)}</span></div>`
          : '';
        const riskRow = riskTag ? `<div class="rg-risk-row">${riskTag}</div>` : '';
        const timeStr = it.createdAt ? fmtAgo(it.createdAt, m.now) : '';
        const sendBadge = it.sendStatus === 'sent'
          ? `<span class="rg-send-tag is-sent">${L('✓ 已回复', '✓ Sent')}</span>`
          : (it.sendStatus === 'sending'
            ? `<span class="rg-send-tag is-sending">${L('正在发送…', 'Sending…')}</span>`
            : (it.sendStatus === 'error'
              ? `<span class="rg-send-tag is-err">${esc(it.sendError || L('发送失败', 'Failed'))} · <a href="https://x.com/intent/post?in_reply_to=${encodeURIComponent(it.id)}&text=${encodeURIComponent(it.replyText || '')}" target="_blank" rel="noopener">${L('去 X 手动回 ↗', 'Reply on X ↗')}</a></span>`
              : ''));
        const blReasons = [['bot', L('AI 机器人', 'AI bot')], ['spam', L('广告引流', 'Spam')], ['skip', L('不再回复', 'No reply')]];
        const blReasonBar = dec === 'blacklist' && it.sendStatus !== 'sent'
          ? `<div class="rg-bl-reasons" role="group" aria-label="${L('拉黑原因', 'Block reason')}">
              ${blReasons.map(([rk, rl]) => `<button type="button" class="rg-reason-pill${it.blacklistReason === rk ? ' on' : ''}" data-act="rg-bl-reason" data-id="${esc(it.id)}" data-v="${rk}">${rl}</button>`).join('')}
            </div>`
          : '';
        const cardDisabled = isSending || it.sendStatus === 'sent';
        const showDraft = dec === 'reply' || it.sendStatus === 'sent';
        const draftAreaHtml = showDraft
          ? (it.regenBusy
            ? `<div class="rg-draft-wrap">
              <div class="cp-loading rg-draft-casting" data-rg-wave="1">
                <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
                <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
                <div class="rg-draft-cast-inner">
                  <span class="rg-mini-cast-mascot cp-mascot casting" aria-hidden="true">${MASCOT_CLOUD_SVG}</span>
                  <span class="ld-copy rg-mini-ld-copy"><span class="cp-spin" aria-hidden="true"></span><span>${L('小精灵重写中…', 'Spirit rewriting…')}</span></span>
                </div>
              </div>
            </div>`
            : `<div class="rg-draft-wrap">
              <textarea class="rg-draft-inp" rows="3" data-rg-draft="${esc(it.id)}"${cardDisabled ? ' disabled' : ''} placeholder="${L('可编辑要回复的文案…', 'Edit reply text…')}">${esc(it.replyText || '')}</textarea>
              <button type="button" class="rg-regen-btn" data-act="rg-regen-one" data-v="${esc(it.id)}"${cardDisabled ? ' disabled' : ''}>${L('重写', 'Rewrite')}</button>
            </div>`)
          : '';
        return `<div class="rg-card dec-${esc(dec)}${it.sendStatus ? ` status-${esc(it.sendStatus)}` : ''}" data-rg-card="${esc(it.id)}">
          <div class="rg-card-main">
            <div class="rg-card-top">
              <div class="rg-author">
                ${avaHtml}
                <div class="rg-author-meta">
                  <b>${esc(it.authorName || it.authorHandle)}</b>
                  <span>@${esc(it.authorHandle)}${timeStr ? ` · ${esc(timeStr)}` : ''}</span>
                </div>
              </div>
              <div class="rg-top-right">
                ${it.url ? `<a class="rg-ext" href="${esc(it.url)}" target="_blank" rel="noopener" title="${L('查看原评论', 'Open comment on X')}">↗</a>` : ''}
              </div>
            </div>
            ${riskRow}
            ${parentLine}
            <div class="rg-comment">${esc(commentDisplay)}</div>
          </div>
          ${draftAreaHtml}
          <div class="rg-card-foot">
            <div class="rg-dec-bar" role="group" aria-label="${L('审查结论', 'Decision')}">
              <button type="button" class="rg-dec-btn${dec === 'reply' ? ' on is-reply' : ''}" data-act="rg-decide" data-id="${esc(it.id)}" data-v="reply"${cardDisabled ? ' disabled' : ''}>✓ ${L('回复', 'Reply')}</button>
              <button type="button" class="rg-dec-btn${dec === 'skip' ? ' on is-skip' : ''}" data-act="rg-decide" data-id="${esc(it.id)}" data-v="skip"${cardDisabled ? ' disabled' : ''}>${L('跳过', 'Skip')}</button>
              <button type="button" class="rg-dec-btn${dec === 'blacklist' ? ' on is-bl' : ''}" data-act="rg-decide" data-id="${esc(it.id)}" data-v="blacklist"${cardDisabled ? ' disabled' : ''}>🚫 ${L('不再回复', 'Block')}</button>
            </div>
            ${sendBadge}
            ${blReasonBar}
          </div>
        </div>`;
      }).join('')}</div>`;
    }

    const summaryStats = items.length
      ? L(`回复 ${replyCount} · 跳过 ${skipCount} · 拉黑 ${blCount}`, `Reply ${replyCount} · Skip ${skipCount} · Block ${blCount}`)
      : L('可随时在设置关闭自动巡检或调整范围', 'Configure patrol or blocklist in Settings');
    const muteMenuHtml = `<div class="cp-mute-wrap">
      <button type="button" class="cp-mute cp-mute-bell${muteOpen ? ' open' : ''}" data-act="rg-mute-toggle" aria-haspopup="menu" aria-expanded="${muteOpen ? 'true' : 'false'}">${ICONS.bellOff}<span>${L('免打扰', 'Snooze')}</span><span class="cp-mute-chev" aria-hidden="true">▾</span></button>
      ${muteOpen ? `<div class="cp-mute-menu" role="menu">
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="today"><b>${L('今日暂不巡检', 'Not needed today')}</b><span>${L('今天不再自动弹出，明天恢复', 'Pause patrol until tomorrow')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-snooze" data-v="2h"><b>${L('2 小时后再查', 'Pause for 2 hours')}</b><span>${L('先专注其他事，2 小时后再提醒', 'Take a 2-hour break')}</span></button>
        <button type="button" class="cp-mm-item" role="menuitem" data-act="rg-peek-freq" data-v="${isLow ? 'normal' : 'low'}"><b>${isLow ? L('恢复正常频率', 'Restore normal frequency') : L('减少巡检频率', 'Show less often')}</b><span>${isLow ? L('当前已调低 · 恢复后及时提醒', 'Currently low · resume normal alerts') : L('每天最多 1 批巡检提醒', 'Max 1 patrol alert per day')}</span></button>
        <div class="cp-mm-sep" aria-hidden="true"></div>
        <button type="button" class="cp-mm-item is-off" role="menuitem" data-act="rg-peek-off"><b>${L('关闭自动巡检', 'Turn off auto-scan')}</b><span>${L('仍可点顶栏图标随时手动巡检', 'Still available in header anytime')}</span></button>
      </div>` : ''}
    </div>`;

    let primaryBtn = '';
    if (isSending) {
      primaryBtn = `<button type="button" class="rg-send-btn is-stop" data-act="rg-send-stop"${stopRequested ? ' disabled' : ''}>${stopRequested ? L('正在停止…', 'Stopping…') : L(`停止发送 (${sentCount}/${replyCount})`, `Stop (${sentCount}/${replyCount})`)}</button>`;
    } else if (rgUi.finished) {
      primaryBtn = `<button type="button" class="rg-send-btn" data-act="rg-close">${L('完成并关闭', 'Done')}</button>`;
    } else if (items.length) {
      const label = pendingReplyCount > 0
        ? L(`一键批量回复 (${pendingReplyCount})`, `Batch Reply (${pendingReplyCount})`)
        : L('保存跳过与黑名单', 'Apply Skips & Blocks');
      primaryBtn = `<button type="button" class="rg-send-btn" data-act="rg-send-batch"${isBusy ? ' disabled' : ''}>${ICONS.xLogo}<span>${label}</span></button>`;
    }

    const noticeStrip = rgUi.notice
      ? `<div class="rg-notice${rgUi.noticeKind === 'err' ? ' err' : ''}">${esc(rgUi.notice)}</div>`
      : '';

    return `<div class="exp-backdrop rg-backdrop" data-act="rg-close">
      <div class="rg-modal${isCompact ? ' is-compact' : ''}" role="dialog" aria-modal="true" aria-label="${L('评论区待回复审查', 'Batch Reply Review')}" data-stop="1">
        <div class="rg-head">
          <div class="rg-title-row">
            <div class="rg-title-main">
              <span class="rg-head-mascot" aria-hidden="true">${MASCOT_MINI_SVG}</span>
              <div>
                <div class="rg-title">${L('评论区待回复审查', 'Batch Reply Review')}</div>
                <div class="rg-sub">${L('AI 已批量草拟并标注风险，确认后将逐条自然间隔回复', 'Review drafts & block AI bots — confirmed replies send sequentially')}</div>
              </div>
            </div>
            <div class="exp-actions">
              ${isSummon ? '' : `<button type="button" class="chip-xs" data-act="rg-rescan"${isBusy || isSending ? ' disabled' : ''}>${L('重新巡检', 'Rescan')}</button>`}
              <button type="button" class="exp-close" data-act="rg-close" title="${L('关闭', 'Close')}" aria-label="${L('关闭', 'Close')}">✕</button>
            </div>
          </div>
          ${subBar}
        </div>
        <div class="rg-list">${bodyHtml}</div>
        ${noticeStrip}
        ${isSummon ? '' : `<div class="rg-foot">
          <div class="rg-foot-left">
            ${muteMenuHtml}
            <span class="rg-foot-stat">${esc(summaryStats)}</span>
          </div>
          ${primaryBtn}
        </div>`}
      </div>
    </div>`;
  }

  function resetOverlayShell(container) {
    if (!container) return;
    container.__xpOverlayHtml = '';
    container.innerHTML = '';
  }

  function isOverlayBackdrop(el) {
    if (!el || !el.classList) return false;
    return el.classList.contains('exp-backdrop') ||
      el.classList.contains('ob-backdrop') ||
      el.classList.contains('rg-backdrop') ||
      el.hasAttribute('data-modal-backdrop');
  }

  function syncOverlayAttrs(target, source, preserveClasses) {
    if (!target || !source || !target.attributes || !source.attributes) return;
    const kept = [];
    if (Array.isArray(preserveClasses)) {
      for (const cls of preserveClasses) {
        if (cls && target.classList && target.classList.contains(cls)) kept.push(cls);
      }
    }
    const nextNames = new Set();
    for (let i = 0; i < source.attributes.length; i++) {
      const attr = source.attributes[i];
      if (!attr || attr.name === 'style') continue;
      nextNames.add(attr.name);
      if (target.getAttribute(attr.name) !== attr.value) {
        target.setAttribute(attr.name, attr.value);
      }
    }
    for (let i = target.attributes.length - 1; i >= 0; i--) {
      const attr = target.attributes[i];
      if (!attr || attr.name === 'style' || nextNames.has(attr.name)) continue;
      target.removeAttribute(attr.name);
    }
    if (kept.length && target.classList) {
      for (const cls of kept) target.classList.add(cls);
    }
  }

  /**
   * 通用浮层/弹窗复用补丁器：
   * 仅首次挂载保留 backdrop + [role="dialog"] 外壳节点，后续状态或选项切换时只同步属性与内部 HTML，
   * 避免重建外壳节点触发入场淡入/弹窗缩放动画导致的整窗闪烁，并自动保留滚动位置与输入框焦点。
   */
  function patchOverlayShell(container, html, opts) {
    if (!container) return 'noop';
    const nextHtml = String(html || '');
    if (!nextHtml) {
      resetOverlayShell(container);
      return 'cleared';
    }
    if (container.__xpOverlayHtml === nextHtml && container.firstElementChild) {
      return 'unchanged';
    }
    const o = opts || {};
    const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
    const existingRoot = container.firstElementChild;
    let nextRoot = null;
    if (doc && typeof doc.createElement === 'function') {
      const tpl = doc.createElement('template');
      tpl.innerHTML = nextHtml;
      nextRoot = tpl.content ? tpl.content.firstElementChild : tpl.firstElementChild;
    }

    const canPatchBackdrop = Boolean(
      existingRoot && nextRoot &&
      isOverlayBackdrop(existingRoot) && isOverlayBackdrop(nextRoot) &&
      existingRoot.querySelector('[role="dialog"]') && nextRoot.querySelector('[role="dialog"]')
    );
    const canPatchFloating = Boolean(
      !canPatchBackdrop && existingRoot && nextRoot &&
      existingRoot.getAttribute('role') === 'dialog' && nextRoot.getAttribute('role') === 'dialog' &&
      existingRoot.classList.contains('rg-peek') === nextRoot.classList.contains('rg-peek') &&
      !existingRoot.classList.contains('exp-backdrop')
    );

    if (canPatchBackdrop || canPatchFloating) {
      const targetDialog = canPatchBackdrop ? existingRoot.querySelector('[role="dialog"]') : existingRoot;
      const nextDialog = canPatchBackdrop ? nextRoot.querySelector('[role="dialog"]') : nextRoot;
      const scrollMap = [];
      if (o.preserveScroll !== false && Array.isArray(o.scrollSelectors)) {
        for (const sel of o.scrollSelectors) {
          const el = existingRoot.querySelector(sel);
          if (el && el.scrollTop) scrollMap.push([sel, el.scrollTop]);
        }
      }
      let savedInp = null;
      if (o.preserveInputSelector) {
        const focusScope = o.rootShadow || doc;
        const activeEl = focusScope && focusScope.activeElement;
        const curInp = existingRoot.querySelector(o.preserveInputSelector);
        if (curInp && activeEl === curInp) {
          savedInp = {
            val: curInp.value,
            start: typeof curInp.selectionStart === 'number' ? curInp.selectionStart : null,
            end: typeof curInp.selectionEnd === 'number' ? curInp.selectionEnd : null,
          };
        }
      }
      if (canPatchBackdrop) {
        syncOverlayAttrs(existingRoot, nextRoot);
        syncOverlayAttrs(targetDialog, nextDialog, o.preserveClasses);
      } else {
        syncOverlayAttrs(targetDialog, nextDialog, Array.isArray(o.preserveClasses) ? o.preserveClasses : ['positioned']);
      }
      if (targetDialog.innerHTML !== nextDialog.innerHTML) {
        targetDialog.innerHTML = nextDialog.innerHTML;
      }
      for (const [sel, top] of scrollMap) {
        const el = existingRoot.querySelector(sel);
        if (el) el.scrollTop = top;
      }
      if (savedInp) {
        const nextInp = existingRoot.querySelector(o.preserveInputSelector);
        if (nextInp) {
          nextInp.value = savedInp.val;
          if (typeof nextInp.focus === 'function') nextInp.focus();
          if (savedInp.start != null && savedInp.end != null && typeof nextInp.setSelectionRange === 'function') {
            try { nextInp.setSelectionRange(savedInp.start, savedInp.end); } catch (e) { /* 忽略不支持选区的输入类型 */ }
          }
        }
      }
      container.__xpOverlayHtml = nextHtml;
      return 'patched';
    }

    container.innerHTML = nextHtml;
    container.__xpOverlayHtml = nextHtml;
    return 'mounted';
  }

  const api = { MASCOT_MINI_SVG, SCHOLAR_MASCOT_SVG, VELOCITY_MASCOT_SVGS, AI_ENGINE_SPIRITS, FLAG_SVGS, renderVelocityBadgeInner, renderVelocityPopover, buildModel, render, renderVoicePicker, renderCopilotBubble, renderCopilotParts, renderReplyGuardPeek, renderReplyGuardModal, renderReplyGuardSettingsModal, renderPackImportPreview, renderExposureModal, renderExposureModalInner, patchOverlayShell, resetOverlayShell, clampFloatingPos, fmtCount, fmtMoney, fmtDay, fmtAgo, esc, LINKS, resolveLang, setLang, resolveTimezone, setTimezone, getTimezone, L, brandName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { view: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
