/*
 * 分享卡片：用 Canvas 画一张数据海报，
 * 在页面中央弹窗预览，支持「一键 X 发布」（自动填入图文并提交发布）、「填入到 X」（自动打开 X 发帖框、附上图片和文案，由用户自己点发布）与「保存到本地」。
 */
(function (root) {
  'use strict';

  const W = 1080;
  const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif';
  const BLUE = '#1d9bf0';
  const INK = '#0f1419';
  const MUTE = '#536471';
  const LINE = '#eff3f4';

  const V = () => (root.XP && root.XP.view) || (typeof require === 'function' ? require('./view.js') : null);
  const TZ = () => (root.XP && root.XP.tz) || (typeof require === 'function' ? require('../core/tz.js') : null);
  const L = (zh, en) => V().L(zh, en);

  function moodIconUrl(id) {
    try {
      return chrome.runtime.getURL(`icons/mood-${id}.png`);
    } catch (e) {
      return '';
    }
  }

  /* ---------- 数据 ---------- */

  function collect(m) {
    const e = m.earnings;
    const ne = e && e.nextEst;
    const s = m.sincePayout;
    const topPosts = (m.top || []).slice(0, 3).map((p) => ({ text: p.text, impressions: p.impressions }));
    return {
      handle: m.handle,
      displayName: m.displayName || null,
      avatar: m.avatar,
      followers: m.followers != null ? m.followers : null,
      verifiedFollowers: m.verifiedFollowers != null ? m.verifiedFollowers : (m.progress && m.progress.followers && m.progress.followers.current != null ? m.progress.followers.current : null),
      enrolled: !!(m.isEnrolled && e && (e.total != null || (m.payouts && m.payouts.length))),
      total: e ? e.total : null,
      next: e ? e.next : null,
      nextEst: ne && ne.est ? ne.est.mid : null,
      payouts: (m.payouts || []).slice(0, 3).reverse(),
      periodVerified: s ? s.verified : m.trend ? m.trend.sum : null,
      share: s ? s.share : null,
      trend: m.trend,
      spark: m.spark,
      progress: m.progress,
      showProgress: m.showThresholdProgress,
      top: topPosts[0] || null,
      topPosts,
      range: m.settings.range,
      dataTo: m.dataTo,
      now: m.now,
      tz: m.tz || null,
    };
  }

  function fmtHour(ms, tz) {
    if (!ms || !Number.isFinite(ms)) return '—';
    const T = TZ();
    if (tz && T && typeof T.fmtHour === 'function') return T.fmtHour(ms, tz);
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:00`;
  }
  function fmtHM(ms, tz) {
    if (!ms || !Number.isFinite(ms)) return '—';
    const T = TZ();
    if (tz && T && typeof T.fmtHM === 'function') return T.fmtHM(ms, tz);
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function niceMax(v) {
    if (!Number.isFinite(v) || v <= 0) return 10;
    const exp = Math.pow(10, Math.floor(Math.log10(v)));
    for (const s of [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10]) {
      if (s * exp >= v) return s * exp;
    }
    return 10 * exp;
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
      out.push({ ts: hours[i], imp });
    }
    return out;
  }

  function collectExposure(m, state) {
    const V_ = V();
    if (m && m.lang && typeof V_.setLang === 'function') V_.setLang(m.lang);
    const tz = (m && m.tz) || (V_ && typeof V_.getTimezone === 'function' ? V_.getTimezone() : null);
    const st = state || {};
    const scope = st.scope === 'today' ? 'today' : '7d';
    const kind = st.kind === 'post' || st.kind === 'article' || st.kind === 'reply' ? st.kind : 'all';
    const expAll = (m && m.exposure) || {};
    const verifiedFollowers = m.verifiedFollowers != null
      ? m.verifiedFollowers
      : (m.progress && m.progress.followers && m.progress.followers.current != null ? m.progress.followers.current : null);
    const base = {
      cardType: 'exposure',
      scope,
      kind,
      handle: m.handle,
      displayName: m.displayName || null,
      avatar: m.avatar,
      followers: m.followers != null ? m.followers : null,
      verifiedFollowers,
      now: m.now,
      tz,
    };

    if (scope === 'today') {
      const exp = expAll.today || { day: null, items: [], trackedSum: 0, replyDelta: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } };
      const day = exp.day || (m.today && m.today.date) || null;
      const liveTotal = m.today && m.today.total != null ? m.today.total : null;
      const estVerified = m.today && m.today.estVerified != null ? m.today.estVerified : null;
      const changePct = m.today && m.today.changePct != null ? m.today.changePct : null;
      const share = m.today && m.today.share != null ? m.today.share : null;
      const trackedSum = exp.trackedSum || 0;
      const untracked = liveTotal != null ? Math.max(0, liveTotal - trackedSum) : 0;
      const itemCount = (exp.counts && exp.counts.all) || 0;

      const officialH = m.todayHourly && m.todayHourly.length >= 3 ? m.todayHourly : null;
      const derivedH = !officialH ? deriveHourlyFromTrace(m.todayTrace) : null;
      const hours = officialH || (derivedH && derivedH.length >= 3 ? derivedH : null);
      let chart = null;
      if (hours) {
        chart = {
          mode: 'hourly',
          title: L('今日增长趋势', "Today's growth trend"),
          cap: '',
          zoom: false,
          points: hours.map((h) => ({ val: h.imp || 0, label: fmtHour(h.ts, tz) })),
        };
      } else if (m.todayTrace && m.todayTrace.length >= 2) {
        const rawTrace = m.todayTrace;
        let trace = rawTrace;
        if (rawTrace.length > 24) {
          trace = [];
          for (let i = 0; i < 23; i++) trace.push(rawTrace[Math.round((i / 23) * (rawTrace.length - 1))]);
          trace.push(rawTrace[rawTrace.length - 1]);
        }
        chart = {
          mode: 'trace',
          title: L('今日增长趋势', "Today's growth trend"),
          cap: '',
          zoom: true,
          points: trace.map((pt) => ({ val: pt.total || 0, label: fmtHM(pt.ts, tz) })),
        };
      }

      const rawItems = exp.items || [];
      const filtered = kind === 'all' ? rawItems : rawItems.filter((x) => x.kind === kind);
      const items = filtered.slice(0, 5).map((item) => ({
        text: item.text,
        kind: item.kind || 'post',
        value: item.delta || 0,
        total: item.impressions || 0,
        isDelta: true,
        rate: item.rate || 0,
      }));

      const stats = [
        [m.today?.measuredToday ? L('蓝V曝光', 'Verified views') : L('蓝V曝光（估算）', 'Est. verified'), estVerified != null ? V_.fmtCount(estVerified) : '—', BLUE],
        [L('今日总曝光', "Today's views"), '+' + V_.fmtCount(trackedSum), INK, L(`${itemCount} 篇`, `${itemCount} posts`), true],
        changePct != null
          ? [L('较昨日同期', 'vs yesterday'), `${changePct >= 0 ? '+' : ''}${Math.round(changePct * 100)}%`, changePct >= 0 ? '#00a36c' : '#e0245e']
          : share != null
            ? [L('蓝V占比', 'Verified share'), `${Math.round(share * 100)}%`, INK]
            : [L('未归因曝光', 'Unattributed'), V_.fmtCount(untracked), MUTE],
      ];

      return Object.assign(base, {
        day,
        scopeBadge: day ? L(`今日曝光 · ${V_.fmtDay(day)}`, `Today · ${V_.fmtDay(day)}`) : L('今日曝光明细', "Today's views"),
        heroLabel: L('今日实时总曝光', 'Today live total views'),
        heroValue: liveTotal != null ? liveTotal : trackedSum,
        heroHasValue: liveTotal != null || trackedSum > 0,
        heroDeltaPct: changePct,
        estVerified,
        trackedSum,
        itemCount,
        share,
        isDelta: true,
        chart,
        items,
        stats,
      });
    }

    const r7 = expAll.range7 || {
      days: 7,
      published: { items: [], sum: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } },
      delta: { items: [], sum: 0, coveredDays: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } },
    };
    const mode = st.mode === 'delta' || st.mode === 'published' ? st.mode : (r7.delta && r7.delta.coveredDays >= 7 ? 'delta' : 'published');
    const isDelta = mode === 'delta';
    const chartMetric = st.chartMetric === 'imp' ? 'imp' : 'impV';
    const active = (isDelta ? r7.delta : r7.published) || { items: [], sum: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } };
    const days = m.daily7 || [];
    const dateRange = days.length >= 2
      ? L(`${V_.fmtDay(days[0].date)} ～ ${V_.fmtDay(days[days.length - 1].date)}`, `${V_.fmtDay(days[0].date)} ~ ${V_.fmtDay(days[days.length - 1].date)}`)
      : '';
    const total7d = m.trendTotal && m.trendTotal.sum != null ? m.trendTotal.sum : null;
    const verified7d = m.trend && m.trend.sum != null ? m.trend.sum : null;
    const share7d = total7d > 0 && verified7d != null ? verified7d / total7d : null;
    const changePct = (m.trendTotal && m.trendTotal.changePct != null)
      ? m.trendTotal.changePct
      : (m.trend && m.trend.changePct != null ? m.trend.changePct : null);
    const chart = days.length >= 2 && days.every(pt => Number.isFinite(pt[chartMetric]))
      ? {
          mode: 'daily7',
          metric: chartMetric,
          title: L('近 7 天每日走势', 'Daily trend (7d)'),
          cap: chartMetric === 'imp' ? L('总曝光 · 每日', 'Total views · daily') : L('蓝V曝光 · 每日', 'Verified views · daily'),
          zoom: false,
          points: days.map((pt) => ({ val: pt[chartMetric], label: V_.fmtDay(pt.date) })),
        }
      : null;

    const rawItems = active.items || [];
    const filtered = kind === 'all' ? rawItems : rawItems.filter((x) => x.kind === kind);
    const items = filtered.slice(0, 5).map((item) => ({
      text: item.text,
      kind: item.kind || 'post',
      value: isDelta ? (item.delta || 0) : (item.impressions || 0),
      total: item.impressions || 0,
      isDelta,
      rate: item.rate || 0,
    }));

    const itemCount = (active.counts && active.counts.all) || 0;
    const ratio = share7d != null ? share7d / 0.1 : null;
    const stats = [
      [L('近 7 天蓝V曝光', 'Verified views'), verified7d != null ? V_.fmtCount(verified7d) : '—', BLUE],
      [
        L('蓝V占比', 'Verified share'),
        share7d != null ? `${Math.round(share7d * 100)}%` : '—',
        INK,
        ratio != null ? `×${ratio.toFixed(1)}` : '',
        ratio != null && ratio < 1,
      ],
      [
        isDelta ? L('追踪新增合计', 'Tracked gains') : L('7天发布总曝光', 'Published total'),
        (isDelta ? '+' : '') + V_.fmtCount(active.sum || 0),
        INK,
        L(`${itemCount} 篇`, `${itemCount} items`),
        true,
      ],
    ];

    return Object.assign(base, {
      scopeBadge: dateRange ? L(`近 7 天 · ${dateRange}`, `Last 7d · ${dateRange}`) : L('近 7 天曝光明细', 'Last 7 days views'),
      heroLabel: total7d != null ? L('近 7 天总曝光', 'Total views · last 7 days') : L('近 7 天蓝V曝光', 'Verified views · last 7 days'),
      heroValue: total7d != null ? total7d : (verified7d != null ? verified7d : 0),
      heroHasValue: total7d != null || verified7d != null,
      heroDeltaPct: changePct,
      total7d,
      verified7d,
      share7d,
      activeSum: active.sum || 0,
      itemCount,
      mode,
      isDelta,
      chartMetric,
      dateRange,
      chart,
      items,
      stats,
    });
  }

  function exposureTemplates(d, joinEn, cap) {
    const V_ = V();
    const isToday = d.scope === 'today';
    const hasHero = !!d.heroHasValue && d.heroValue != null && Number.isFinite(d.heroValue) && d.heroValue > 0;
    const hero = hasHero ? V_.fmtCount(d.heroValue) : null;
    const verifiedNum = isToday ? d.estVerified : d.verified7d;
    const hasVerified = verifiedNum != null && Number.isFinite(verifiedNum) && verifiedNum > 0;
    const verified = hasVerified ? V_.fmtCount(verifiedNum) : null;
    const topItem = Array.isArray(d.items) && d.items.length ? d.items[0] : null;
    const hasTop = !!(topItem && topItem.value > 0);
    const topVal = hasTop ? `${topItem.isDelta ? '+' : ''}${V_.fmtCount(topItem.value)}` : null;
    const count = d.itemCount > 0 ? d.itemCount : null;

    const zhParts = (leadTotal, leadVerified, leadTop, leadCount) => {
      const arr = [];
      if (hero) arr.push(leadTotal(hero));
      if (verified) arr.push(leadVerified(verified));
      if (topVal) arr.push(leadTop(topVal));
      else if (count) arr.push(leadCount(count));
      return arr;
    };
    const enParts = (leadTotal, leadVerified, leadTop) => {
      const arr = [];
      if (hero) arr.push(leadTotal(hero));
      if (verified) arr.push(leadVerified(verified));
      if (!verified && topVal) arr.push(leadTop(topVal));
      return arr;
    };

    const specs = isToday
      ? [
          {
            id: 'shock',
            zhLabel: '天塌了体',
            enLabel: 'Plot twist',
            zhLine: (() => {
              const p = zhParts((v) => `实时总曝光已经冲到 ${v}`, (v) => `蓝V曝光也有 ${v}`, (v) => `单条最高贡献了 ${v}`, (c) => `已经跑出 ${c} 篇有曝光的内容`);
              return p.length ? `😭 天塌了，刚看了眼今天的 X 曝光明细，${p.join('，')}。` : '😭 天塌了，刚看了眼今天的 X 实时曝光明细。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} live views`, (v) => `~${v} verified`, (v) => `${v} from my top post`);
              return p.length ? `😭 No way, today's X views hit ${joinEn(p)}.` : "😭 No way, just checked today's live X views breakdown.";
            })(),
          },
          {
            id: 'flex',
            zhLabel: '直接晒数',
            enLabel: 'Straight flex',
            zhLine: (() => {
              const p = zhParts((v) => `今日总曝光 ${v}`, (v) => `其中蓝V曝光约 ${v}`, (v) => `单条最高新增 ${v}`, (c) => `共追踪到 ${c} 篇贡献曝光的内容`);
              return p.length ? `晒一下今天的 X 实时曝光数据，${p.join('，')}。` : '晒一下今天的 X 实时曝光明细。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} total views`, (v) => `~${v} verified`, (v) => `${v} on the top post`);
              return p.length ? `Sharing today's live X views. ${cap(joinEn(p))}.` : "Sharing today's live X views breakdown.";
            })(),
          },
          {
            id: 'humble',
            zhLabel: '轻松凡尔赛',
            enLabel: 'Humblebrag',
            zhLine: (() => {
              const p = zhParts((v) => `总曝光不知不觉到了 ${v}`, (v) => `蓝V曝光约 ${v}`, (v) => `跑得最好的一条拿了 ${v}`, (c) => `已经有 ${c} 篇都在持续出曝光`);
              return p.length ? `今天也就是在 X 上随手发了几条，刚看一眼曝光明细，${p.join('，')}。` : '今天也就是在 X 上随手发了几条，刚看了一眼实时曝光分布还挺稳。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} live views`, (v) => `~${v} verified`, (v) => `${v} on one post`);
              return p.length ? `Posted casually on X today and somehow reached ${joinEn(p)}.` : "Posted casually on X today and the live views breakdown surprised me.";
            })(),
          },
          {
            id: 'milestone',
            zhLabel: '阶段打卡',
            enLabel: 'Milestone',
            zhLine: (() => {
              const p = zhParts((v) => `实时总曝光 ${v}`, (v) => `蓝V曝光约 ${v}`, (v) => `榜首单条贡献 ${v}`, (c) => `${c} 篇内容贡献曝光`);
              return p.length ? `今日 X 创作曝光小打卡，${p.join('，')}，继续稳定输出。` : '今日 X 创作曝光小打卡，继续保持日常稳定更新。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views today`, (v) => `~${v} verified`, (v) => `${v} top gain`);
              return p.length ? `Quick X check-in. Sitting at ${joinEn(p)} today.` : "Quick X check-in. Tracking today's live views.";
            })(),
          },
          {
            id: 'omg',
            zhLabel: '太夸张了',
            enLabel: 'Unbelievable',
            zhLine: (() => {
              const p = zhParts((v) => `总曝光直接冲到 ${v}`, (v) => `蓝V曝光也有 ${v}`, (v) => `最爆那条一条就贡献了 ${v}`, (c) => `足足 ${c} 篇都在拉增量`);
              return p.length ? `😱 太夸张了，刚点开今天的 X 曝光明细，${p.join('，')}。` : '😱 太夸张了，刚点开今天的 X 曝光明细吓一跳。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views today`, (v) => `~${v} verified`, (v) => `${v} from one post`);
              return p.length ? `😱 Wild numbers. Opened today's breakdown and saw ${joinEn(p)}.` : "😱 Wild numbers in today's X views breakdown.";
            })(),
          },
          {
            id: 'mindblown',
            zhLabel: '我惊呆了',
            enLabel: 'Mind blown',
            zhLine: (() => {
              const p = zhParts((v) => `今日实时总曝光 ${v}`, (v) => `蓝V曝光约 ${v}`, (v) => `榜首单条直接贡献 ${v}`, (c) => `一共有 ${c} 篇都在持续放量`);
              return p.length ? `🤯 我惊呆了，不拆不知道今天哪条在拉流量，${p.join('，')}。` : '🤯 我惊呆了，拆完今天每条帖子的实时曝光变化才看明白流量从哪来。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views`, (v) => `~${v} verified`, (v) => `${v} top gain`);
              return p.length ? `🤯 Mind blown breaking down today's X traffic. ${cap(joinEn(p))}.` : "🤯 Mind blown seeing where today's X traffic actually came from.";
            })(),
          },
          {
            id: 'speechless',
            zhLabel: '绝了体',
            enLabel: 'No kidding',
            zhLine: (() => {
              const p = zhParts((v) => `实时总曝光到了 ${v}`, (v) => `蓝V曝光约 ${v}`, (v) => `单条最高贡献 ${v}`, (c) => `${c} 篇都在稳稳涨曝光`);
              return p.length ? `😅 绝了，本来只是随便看看今天的 X 曝光明细，结果发现 ${p.join('，')}。` : '😅 绝了，没想到今天的 X 曝光曲线走得这么稳。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views`, (v) => `~${v} verified`, (v) => `${v} top post`);
              return p.length ? `😅 Did not expect today's X views to climb like this. ${cap(joinEn(p))}.` : "😅 Did not expect today's X views curve to move like this.";
            })(),
          },
          {
            id: 'hype',
            zhLabel: '冲起来',
            enLabel: "Let's go",
            zhLine: (() => {
              const p = zhParts((v) => `实时总曝光 ${v}`, (v) => `蓝V曝光约 ${v}`, (v) => `单条最高 ${v}`, (c) => `${c} 篇同步涨量`);
              return p.length ? `🔥 这波流量起来了，今天 X 曝光直接起飞，${p.join('，')}，继续冲！` : '🔥 这波流量起来了，今天 X 实时曝光走势拉满，继续冲！';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views today`, (v) => `~${v} verified`, (v) => `${v} top gain`);
              return p.length ? `🔥 Momentum is kicking in. Hit ${joinEn(p)} on X today!` : "🔥 Today's live X views curve is picking up fast!";
            })(),
          },
        ]
      : [
          {
            id: 'shock',
            zhLabel: '天塌了体',
            enLabel: 'Plot twist',
            zhLine: (() => {
              const p = zhParts((v) => `近 7 天总曝光冲到 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `最猛一条直接拿了 ${v}`, (c) => `共有 ${c} 篇内容贡献曝光`);
              return p.length ? `😭 天塌了，刚拉了下近 7 天的 X 曝光明细，${p.join('，')}。` : '😭 天塌了，刚看了眼近 7 天的 X 曝光明细。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} total views`, (v) => `${v} verified`, (v) => `${v} on my top post`);
              return p.length ? `😭 No way, my last 7 days on X hit ${joinEn(p)}.` : '😭 No way, just pulled my 7-day X views breakdown.';
            })(),
          },
          {
            id: 'flex',
            zhLabel: '直接晒数',
            enLabel: 'Straight flex',
            zhLine: (() => {
              const p = zhParts((v) => `总曝光 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `最高单条 ${v}`, (c) => `共计 ${c} 篇上榜`);
              return p.length ? `晒一下近 7 天的 X 曝光成绩单，${p.join('，')}。` : '晒一下近 7 天的 X 曝光明细。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} total views`, (v) => `${v} verified`, (v) => `${v} top post`);
              return p.length ? `Sharing my 7-day X views breakdown. ${cap(joinEn(p))}.` : 'Sharing my 7-day X views breakdown.';
            })(),
          },
          {
            id: 'humble',
            zhLabel: '轻松凡尔赛',
            enLabel: 'Humblebrag',
            zhLine: (() => {
              const p = zhParts((v) => `总曝光不知不觉跑到了 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `代表作一条就拿了 ${v}`, (c) => `有 ${c} 篇都在持续贡献`);
              return p.length ? `这周也就是在 X 上照常发发内容，刚复盘近 7 天曝光明细，${p.join('，')}。` : '这周也就是在 X 上照常发发内容，刚复盘近 7 天曝光趋势还挺稳。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views`, (v) => `${v} verified`, (v) => `${v} on one post`);
              return p.length ? `Posting as usual this week and somehow reached ${joinEn(p)} in 7d.` : 'Posting as usual this week and my 7-day breakdown looks solid.';
            })(),
          },
          {
            id: 'milestone',
            zhLabel: '阶段打卡',
            enLabel: 'Milestone',
            zhLine: (() => {
              const p = zhParts((v) => `近 7 天总曝光 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `单条最高 ${v}`, (c) => `累计 ${c} 篇贡献曝光`);
              return p.length ? `本周 X 内容曝光小复盘，${p.join('，')}，摸清节奏继续发。` : '本周 X 内容曝光小复盘，稳住节奏继续更新。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views`, (v) => `${v} verified`, (v) => `${v} top post`);
              return p.length ? `Weekly X check-in. Closed 7 days with ${joinEn(p)}.` : 'Weekly X check-in. Reviewing my 7-day views breakdown.';
            })(),
          },
          {
            id: 'omg',
            zhLabel: '太夸张了',
            enLabel: 'Unbelievable',
            zhLine: (() => {
              const p = zhParts((v) => `总曝光直接干到 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `榜首一条就贡献了 ${v}`, (c) => `${c} 篇一起发力`);
              return p.length ? `😱 太夸张了，刚点开近 7 天的 X 曝光明细，${p.join('，')}。` : '😱 太夸张了，刚点开近 7 天的 X 曝光明细有点震撼。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} total views`, (v) => `${v} verified`, (v) => `${v} from one post`);
              return p.length ? `😱 Wild week on X. Pulled ${joinEn(p)} over the last 7 days.` : '😱 Wild week on X looking at my 7-day breakdown.';
            })(),
          },
          {
            id: 'mindblown',
            zhLabel: '我惊呆了',
            enLabel: 'Mind blown',
            zhLine: (() => {
              const p = zhParts((v) => `7天总曝光 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `单条最高竟然贡献了 ${v}`, (c) => `一共统计到 ${c} 篇贡献`);
              return p.length ? `🤯 我惊呆了，复盘完这 7 天每条内容的贡献分布才发现，${p.join('，')}。` : '🤯 我惊呆了，把近 7 天每条内容的曝光摊开看，规律太清楚了。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views`, (v) => `${v} verified`, (v) => `${v} top contributor`);
              return p.length ? `🤯 Mind blown seeing the 7-day breakdown. ${cap(joinEn(p))}.` : '🤯 Mind blown seeing what really drove my 7-day views on X.';
            })(),
          },
          {
            id: 'speechless',
            zhLabel: '绝了体',
            enLabel: 'No kidding',
            zhLine: (() => {
              const p = zhParts((v) => `近 7 天总曝光 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `单条最高 ${v}`, (c) => `${c} 篇持续贡献`);
              return p.length ? `😅 绝了，差点没注意到这周 X 的曝光涨得这么集中，${p.join('，')}。` : '😅 绝了，没想到近 7 天的 X 曝光明细这么直观。';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views`, (v) => `${v} verified`, (v) => `${v} top post`);
              return p.length ? `😅 Did not expect my 7-day X reach to add up like that. ${cap(joinEn(p))}.` : '😅 Did not expect my 7-day X breakdown to jump like this.';
            })(),
          },
          {
            id: 'hype',
            zhLabel: '冲起来',
            enLabel: "Let's go",
            zhLine: (() => {
              const p = zhParts((v) => `总曝光 ${v}`, (v) => `蓝V曝光 ${v}`, (v) => `榜首一条 ${v}`, (c) => `${c} 篇持续冲量`);
              return p.length ? `🔥 这周手感太顺了，近 7 天 X 曝光直接拉满，${p.join('，')}，继续冲！` : '🔥 这周手感太顺了，近 7 天 X 曝光走势拉满，继续冲！';
            })(),
            enLine: (() => {
              const p = enParts((v) => `${v} views`, (v) => `${v} verified`, (v) => `${v} on top`);
              return p.length ? `🔥 What a 7-day run on X. Closed out ${joinEn(p)}!` : '🔥 Strong 7-day views run on X. Keeping the streak going!';
            })(),
          },
        ];

    return specs.map((sp) => ({
      id: sp.id,
      label: L(sp.zhLabel, sp.enLabel),
      iconPath: `icons/mood-${sp.id}.png`,
      icon: moodIconUrl(sp.id),
      text: L(sp.zhLine, sp.enLine),
    }));
  }

  /** 填入 X 发帖框的多组分享文案，只保留用户的数据正文 */
  function postTemplates(d) {
    const V_ = V();
    const joinEn = (arr) => (arr.length <= 1 ? arr[0] || '' : arr.length === 2 ? `${arr[0]} and ${arr[1]}` : `${arr.slice(0, -1).join(', ')}, and ${arr[arr.length - 1]}`);
    const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
    if (d && d.cardType === 'exposure') return exposureTemplates(d, joinEn, cap);

    if (d.enrolled) {
      const hasTotal = d.total != null && Number.isFinite(d.total);
      const hasViews = d.periodVerified != null && Number.isFinite(d.periodVerified) && d.periodVerified > 0;
      const hasNext = d.nextEst != null && Number.isFinite(d.nextEst);
      const total = hasTotal ? V_.fmtMoney(d.total, 0) : null;
      const views = hasViews ? V_.fmtCount(d.periodVerified) : null;
      const next = hasNext ? V_.fmtMoney(d.nextEst, 0) : null;

      // 1) 天塌了体（默认）
      const zhShockRest = [];
      if (hasViews) zhShockRest.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhShockRest.push(`下一笔内容奖励预估还有 ${next}`);
      const zhShock = hasTotal
        ? `😭 天塌了，我的近期 X 收益，竟然累计已经拿到 ${total} 了${zhShockRest.length ? `，${zhShockRest.join('，')}` : ''}。`
        : zhShockRest.length
          ? `😭 天塌了，我的近期 X 收益，${zhShockRest.join('，')}。`
          : '😭 天塌了，刚看了下我最近的 X 收益数据。';

      const enShockParts = [];
      if (hasTotal) enShockParts.push(`hit ${total} total`);
      if (hasViews) enShockParts.push(`${hasTotal ? '' : 'hit '}${views} verified views this period`);
      if (hasNext) enShockParts.push(`${!hasTotal && !hasViews ? 'has ' : ''}est. ${next} coming next payout`);
      const enShock = enShockParts.length
        ? `😭 No way, my X Creator Rewards already ${joinEn(enShockParts)}.`
        : '😭 No way, just checked my latest X Creator Rewards numbers.';

      // 2) 直接晒数
      const zhFlexParts = [];
      if (hasTotal) zhFlexParts.push(`累计已经拿到 ${total} 了`);
      if (hasViews) zhFlexParts.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhFlexParts.push(`下一笔内容奖励预估还有 ${next}`);
      const zhFlex = zhFlexParts.length ? `晒一下我最近的 X 收益，${zhFlexParts.join('，')}。` : '晒一下我最近的 X 收益数据。';

      const enFlexParts = [];
      if (hasTotal) enFlexParts.push(`earned ${total} so far`);
      if (hasViews) enFlexParts.push(`${views} verified views this period`);
      if (hasNext) enFlexParts.push(`est. ${next} coming on the next payout`);
      const enFlex = enFlexParts.length ? `Sharing my latest X numbers. ${cap(joinEn(enFlexParts))}.` : 'Sharing my latest X Creator Rewards numbers.';

      // 3) 轻松凡尔赛
      const zhHumbleParts = [];
      if (hasTotal) zhHumbleParts.push(`累计已经拿到 ${total} 了`);
      if (hasViews) zhHumbleParts.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhHumbleParts.push(`下一笔预估还有 ${next}`);
      const zhHumble = zhHumbleParts.length
        ? `平时也就是在 X 上随手发发内容，刚看了一眼${zhHumbleParts.join('，')}，咖啡钱算是稳了。`
        : '平时也就是在 X 上随手发发内容，刚看了一眼最近的收益数据还挺惊喜。';

      const enHumbleParts = [];
      if (hasTotal) enHumbleParts.push(`at ${total} earned`);
      if (hasViews) enHumbleParts.push(`${hasTotal ? '' : 'hit '}${views} verified views this period`);
      if (hasNext) enHumbleParts.push(`${!hasTotal && !hasViews ? 'seeing ' : ''}est. ${next} coming next payout`);
      const enHumble = enHumbleParts.length
        ? `Just posting on X for fun and somehow already ${joinEn(enHumbleParts)}.`
        : 'Just posting on X for fun and the latest Creator Rewards numbers surprised me.';

      // 4) 阶段打卡
      const zhMileParts = [];
      if (hasTotal) zhMileParts.push(`累计收益来到 ${total}`);
      if (hasViews) zhMileParts.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhMileParts.push(`下一笔内容奖励预估 ${next}`);
      const zhMile = zhMileParts.length
        ? `做 X 内容的一小步记录，${zhMileParts.join('，')}，继续稳定输出。`
        : '做 X 内容的一小步记录，晒一下最近的收益进展，继续稳定输出。';

      const enMileParts = [];
      if (hasTotal) enMileParts.push(`${total} total earned`);
      if (hasViews) enMileParts.push(`${views} verified views this period`);
      if (hasNext) enMileParts.push(`est. ${next} for the next payout`);
      const enMile = enMileParts.length
        ? `Quick X creator check-in. Reached ${joinEn(enMileParts)}. Keeping at it.`
        : 'Quick X creator check-in. Sharing my latest Creator Rewards progress.';

      // 5) 太夸张了 😱
      const zhOmgParts = [];
      if (hasTotal) zhOmgParts.push(`累计竟然已经拿到 ${total} 了`);
      if (hasViews) zhOmgParts.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhOmgParts.push(`下一笔预估还有 ${next}`);
      const zhOmg = zhOmgParts.length
        ? `😱 太夸张了，刚看了眼我最近的 X 收益，${zhOmgParts.join('，')}。`
        : '😱 太夸张了，刚看了眼我最近的 X 收益数据。';

      const enOmgParts = [];
      if (hasTotal) enOmgParts.push(`hit ${total} total`);
      if (hasViews) enOmgParts.push(`${hasTotal ? '' : 'hit '}${views} verified views this period`);
      if (hasNext) enOmgParts.push(`${!hasTotal && !hasViews ? 'see ' : ''}est. ${next} next payout`);
      const enOmg = enOmgParts.length
        ? `😱 Wild numbers. Just checked my X earnings and ${joinEn(enOmgParts)}.`
        : '😱 Wild numbers. Just checked my latest X Creator Rewards.';

      // 6) 我惊呆了 🤯
      const zhMindParts = [];
      if (hasTotal) zhMindParts.push(`累计收益已经进账 ${total}`);
      if (hasViews) zhMindParts.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhMindParts.push(`下一笔内容奖励预估还有 ${next}`);
      const zhMind = zhMindParts.length
        ? `🤯 我惊呆了，发 X 真能拿到这个数，${zhMindParts.join('，')}。`
        : '🤯 我惊呆了，刚看了下我最近的 X 收益数据。';

      const enMindParts = [];
      if (hasTotal) enMindParts.push(`${total} earned so far`);
      if (hasViews) enMindParts.push(`${views} verified views this period`);
      if (hasNext) enMindParts.push(`est. ${next} next payout`);
      const enMind = enMindParts.length
        ? `🤯 Mind blown that posting on X adds up like this. ${cap(joinEn(enMindParts))}.`
        : '🤯 Mind blown by my latest X Creator Rewards numbers.';

      // 7) 绝了体 😅
      const zhSpeechParts = [];
      if (hasTotal) zhSpeechParts.push(`累计已经拿到 ${total} 了`);
      if (hasViews) zhSpeechParts.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhSpeechParts.push(`下一笔预估还有 ${next}`);
      const zhSpeech = zhSpeechParts.length
        ? `😅 绝了，没想到最近 X 的收益涨得这么快，${zhSpeechParts.join('，')}。`
        : '😅 绝了，刚看了一眼我最近的 X 收益数据。';

      const enSpeechParts = [];
      if (hasTotal) enSpeechParts.push(`already ${total} earned`);
      if (hasViews) enSpeechParts.push(`${views} verified views this period`);
      if (hasNext) enSpeechParts.push(`est. ${next} next`);
      const enSpeech = enSpeechParts.length
        ? `😅 Did not expect my X payouts to grow this fast. ${cap(joinEn(enSpeechParts))}.`
        : '😅 Did not expect my latest X Creator Rewards to look like this.';

      // 8) 冲起来 🔥
      const zhHypeParts = [];
      if (hasTotal) zhHypeParts.push(`累计已经拿到 ${total}`);
      if (hasViews) zhHypeParts.push(`这期蓝V曝光 ${views}`);
      if (hasNext) zhHypeParts.push(`下一笔内容奖励预估 ${next}`);
      const zhHype = zhHypeParts.length
        ? `🔥 太牛了，这波 X 收益直接起飞，${zhHypeParts.join('，')}，继续冲！`
        : '🔥 太牛了，这波 X 收益直接起飞，继续冲！';

      const enHypeParts = [];
      if (hasTotal) enHypeParts.push(`${total} earned so far`);
      if (hasViews) enHypeParts.push(`${views} verified views this period`);
      if (hasNext) enHypeParts.push(`est. ${next} next payout`);
      const enHype = enHypeParts.length
        ? `🔥 Let's go, my X earnings are taking off. ${cap(joinEn(enHypeParts))}.`
        : "🔥 Let's go, my X Creator Rewards are taking off.";

      return [
        {
          id: 'shock',
          label: L('天塌了体', 'Plot twist'),
          iconPath: 'icons/mood-shock.png',
          icon: moodIconUrl('shock'),
          text: L(zhShock, enShock),
        },
        {
          id: 'flex',
          label: L('直接晒数', 'Straight flex'),
          iconPath: 'icons/mood-flex.png',
          icon: moodIconUrl('flex'),
          text: L(zhFlex, enFlex),
        },
        {
          id: 'humble',
          label: L('轻松凡尔赛', 'Humblebrag'),
          iconPath: 'icons/mood-humble.png',
          icon: moodIconUrl('humble'),
          text: L(zhHumble, enHumble),
        },
        {
          id: 'milestone',
          label: L('阶段打卡', 'Milestone'),
          iconPath: 'icons/mood-milestone.png',
          icon: moodIconUrl('milestone'),
          text: L(zhMile, enMile),
        },
        {
          id: 'omg',
          label: L('太夸张了', 'Unbelievable'),
          iconPath: 'icons/mood-omg.png',
          icon: moodIconUrl('omg'),
          text: L(zhOmg, enOmg),
        },
        {
          id: 'mindblown',
          label: L('我惊呆了', 'Mind blown'),
          iconPath: 'icons/mood-mindblown.png',
          icon: moodIconUrl('mindblown'),
          text: L(zhMind, enMind),
        },
        {
          id: 'speechless',
          label: L('绝了体', 'No kidding'),
          iconPath: 'icons/mood-speechless.png',
          icon: moodIconUrl('speechless'),
          text: L(zhSpeech, enSpeech),
        },
        {
          id: 'hype',
          label: L('冲起来', "Let's go"),
          iconPath: 'icons/mood-hype.png',
          icon: moodIconUrl('hype'),
          text: L(zhHype, enHype),
        },
      ];
    }

    const views7 = d.trend && Number.isFinite(d.trend.sum) && d.trend.sum > 0 ? V_.fmtCount(d.trend.sum) : null;
    const pct = d.showProgress && d.progress && d.progress.impressions && d.progress.impressions.pct != null
      ? Math.round(d.progress.impressions.pct * 100)
      : null;

    let zhShock = '😭 天塌了，刚看了下我最近的 X 账号数据。';
    if (views7 && pct != null) zhShock = `😭 天塌了，我近 7 天的 X 蓝V曝光竟然涨了 ${views7}，内容奖励门槛已经完成 ${pct}% 了。`;
    else if (views7) zhShock = `😭 天塌了，我近 7 天的 X 蓝V曝光竟然涨了 ${views7}。`;
    else if (pct != null) zhShock = `😭 天塌了，我的 X 内容奖励门槛竟然已经完成 ${pct}% 了。`;

    let enShock = '😭 No way, just checked my latest X stats.';
    if (views7 && pct != null) enShock = `😭 No way, I picked up ${views7} verified views in 7 days and I'm already ${pct}% to the Creator Rewards goal.`;
    else if (views7) enShock = `😭 No way, I picked up ${views7} verified views on X in the last 7 days.`;
    else if (pct != null) enShock = `😭 No way, I'm already ${pct}% of the way to the X Creator Rewards goal.`;

    let zhFlex = '晒一下我最近的 X 账号数据。';
    if (views7 && pct != null) zhFlex = `晒一下我近 7 天的 X 数据，蓝V曝光涨了 ${views7}，内容奖励门槛已经完成 ${pct}% 了。`;
    else if (views7) zhFlex = `晒一下我近 7 天的 X 数据，蓝V曝光涨了 ${views7}。`;
    else if (pct != null) zhFlex = `晒一下我最近的 X 进度，内容奖励门槛已经完成 ${pct}% 了。`;

    let enFlex = 'Sharing my latest X stats.';
    if (views7 && pct != null) enFlex = `My last 7 days on X. Picked up ${views7} verified views, now ${pct}% of the way to the Creator Rewards goal.`;
    else if (views7) enFlex = `My last 7 days on X. Picked up ${views7} verified views.`;
    else if (pct != null) enFlex = `My X progress lately. Now ${pct}% of the way to the Creator Rewards goal.`;

    let zhHumble = '平时也就是在 X 上随手发发，刚看了下最近的数据走势还不错。';
    if (views7 && pct != null) zhHumble = `平时也就是在 X 上随手发发，没想到近 7 天蓝V曝光涨了 ${views7}，内容奖励门槛不知不觉都完成 ${pct}% 了。`;
    else if (views7) zhHumble = `平时也就是在 X 上随手发发，没想到近 7 天蓝V曝光就涨了 ${views7}。`;
    else if (pct != null) zhHumble = `平时也就是在 X 上随手发发，内容奖励门槛不知不觉都完成 ${pct}% 了。`;

    let enHumble = 'Just posting on X like usual and the recent numbers look better than expected.';
    if (views7 && pct != null) enHumble = `Just posting on X like usual and somehow added ${views7} verified views in 7 days, already ${pct}% to the Creator Rewards goal.`;
    else if (views7) enHumble = `Just posting on X like usual and somehow added ${views7} verified views in 7 days.`;
    else if (pct != null) enHumble = `Just posting on X like usual and somehow already ${pct}% of the way to Creator Rewards.`;

    let zhMile = '做 X 账号的阶段打卡，晒一下最近的数据，继续稳定输出。';
    if (views7 && pct != null) zhMile = `做 X 账号的阶段打卡，近 7 天蓝V曝光 +${views7}，内容奖励门槛推进到 ${pct}% 了，离开通又近一步。`;
    else if (views7) zhMile = `做 X 账号的阶段打卡，近 7 天蓝V曝光 +${views7}，继续稳定输出。`;
    else if (pct != null) zhMile = `做 X 账号的阶段打卡，内容奖励门槛推进到 ${pct}% 了，离开通又近一步。`;

    let enMile = 'Quick X creator check-in. Sharing my latest account stats and keeping at it.';
    if (views7 && pct != null) enMile = `Quick X creator check-in. Added ${views7} verified views in 7 days, now ${pct}% of the way to Creator Rewards. Getting closer.`;
    else if (views7) enMile = `Quick X creator check-in. Added ${views7} verified views in the last 7 days. Keeping at it.`;
    else if (pct != null) enMile = `Quick X creator check-in. Now ${pct}% of the way to Creator Rewards. Getting closer.`;

    let zhOmg = '😱 太夸张了，刚看了眼我最近的 X 账号数据。';
    if (views7 && pct != null) zhOmg = `😱 太夸张了，我近 7 天的 X 蓝V曝光竟然冲到了 ${views7}，内容奖励门槛已经完成 ${pct}% 了。`;
    else if (views7) zhOmg = `😱 太夸张了，我近 7 天的 X 蓝V曝光竟然冲到了 ${views7}。`;
    else if (pct != null) zhOmg = `😱 太夸张了，我的 X 内容奖励门槛已经完成 ${pct}% 了。`;

    let enOmg = '😱 Wild numbers. Just checked my latest X stats.';
    if (views7 && pct != null) enOmg = `😱 Wild numbers. Hit ${views7} verified views in the last 7 days, already ${pct}% of the way to X Creator Rewards.`;
    else if (views7) enOmg = `😱 Wild numbers. Hit ${views7} verified views on X in the last 7 days.`;
    else if (pct != null) enOmg = `😱 Wild numbers. Already ${pct}% of the way to X Creator Rewards.`;

    let zhMind = '🤯 我惊呆了，刚看了下我最近的 X 账号数据。';
    if (views7 && pct != null) zhMind = `🤯 我惊呆了，近 7 天 X 蓝V曝光直接涨了 ${views7}，内容奖励门槛已经推进到 ${pct}% 了。`;
    else if (views7) zhMind = `🤯 我惊呆了，近 7 天 X 蓝V曝光直接涨了 ${views7}。`;
    else if (pct != null) zhMind = `🤯 我惊呆了，X 内容奖励门槛已经推进到 ${pct}% 了。`;

    let enMind = '🤯 Mind blown by my latest X account stats.';
    if (views7 && pct != null) enMind = `🤯 Mind blown by the momentum. ${views7} verified views in 7 days and already ${pct}% to X Creator Rewards.`;
    else if (views7) enMind = `🤯 Mind blown by the momentum. ${views7} verified views on X in the last 7 days.`;
    else if (pct != null) enMind = `🤯 Mind blown by the momentum. Already ${pct}% of the way to X Creator Rewards.`;

    let zhSpeech = '😅 绝了，刚看了下最近 X 账号的曝光表现。';
    if (views7 && pct != null) zhSpeech = `😅 绝了，没想到近 7 天蓝V曝光一下涨了 ${views7}，内容奖励门槛不知不觉已经 ${pct}% 了。`;
    else if (views7) zhSpeech = `😅 绝了，没想到近 7 天蓝V曝光一下涨了 ${views7}。`;
    else if (pct != null) zhSpeech = `😅 绝了，内容奖励门槛不知不觉已经完成 ${pct}% 了。`;

    let enSpeech = '😅 Did not expect my recent X numbers to look like this.';
    if (views7 && pct != null) enSpeech = `😅 Did not expect this jump. ${views7} verified views in 7 days and already ${pct}% of the way to Creator Rewards.`;
    else if (views7) enSpeech = `😅 Did not expect this jump. Picked up ${views7} verified views on X in 7 days.`;
    else if (pct != null) enSpeech = `😅 Did not expect this jump. Already ${pct}% of the way to X Creator Rewards.`;

    let zhHype = '🔥 太牛了，这波 X 账号数据直接起飞，继续冲！';
    if (views7 && pct != null) zhHype = `🔥 太牛了，近 7 天蓝V曝光直接冲了 +${views7}，内容奖励门槛已经完成 ${pct}% 了，继续冲！`;
    else if (views7) zhHype = `🔥 太牛了，近 7 天蓝V曝光直接冲了 +${views7}，继续冲！`;
    else if (pct != null) zhHype = `🔥 太牛了，内容奖励门槛已经完成 ${pct}% 了，继续冲！`;

    let enHype = "🔥 Let's go, my X stats are picking up fast.";
    if (views7 && pct != null) enHype = `🔥 Let's go, +${views7} verified views in the last 7 days and ${pct}% of the way to X Creator Rewards.`;
    else if (views7) enHype = `🔥 Let's go, +${views7} verified views on X in the last 7 days.`;
    else if (pct != null) enHype = `🔥 Let's go, already ${pct}% of the way to X Creator Rewards.`;

    return [
      {
        id: 'shock',
        label: L('天塌了体', 'Plot twist'),
        iconPath: 'icons/mood-shock.png',
        icon: moodIconUrl('shock'),
        text: L(zhShock, enShock),
      },
      {
        id: 'flex',
        label: L('直接晒数', 'Straight flex'),
        iconPath: 'icons/mood-flex.png',
        icon: moodIconUrl('flex'),
        text: L(zhFlex, enFlex),
      },
      {
        id: 'humble',
        label: L('轻松凡尔赛', 'Humblebrag'),
        iconPath: 'icons/mood-humble.png',
        icon: moodIconUrl('humble'),
        text: L(zhHumble, enHumble),
      },
      {
        id: 'milestone',
        label: L('阶段打卡', 'Milestone'),
        iconPath: 'icons/mood-milestone.png',
        icon: moodIconUrl('milestone'),
        text: L(zhMile, enMile),
      },
      {
        id: 'omg',
        label: L('太夸张了', 'Unbelievable'),
        iconPath: 'icons/mood-omg.png',
        icon: moodIconUrl('omg'),
        text: L(zhOmg, enOmg),
      },
      {
        id: 'mindblown',
        label: L('我惊呆了', 'Mind blown'),
        iconPath: 'icons/mood-mindblown.png',
        icon: moodIconUrl('mindblown'),
        text: L(zhMind, enMind),
      },
      {
        id: 'speechless',
        label: L('绝了体', 'No kidding'),
        iconPath: 'icons/mood-speechless.png',
        icon: moodIconUrl('speechless'),
        text: L(zhSpeech, enSpeech),
      },
      {
        id: 'hype',
        label: L('冲起来', "Let's go"),
        iconPath: 'icons/mood-hype.png',
        icon: moodIconUrl('hype'),
        text: L(zhHype, enHype),
      },
    ];
  }

  function orderTemplates(list, lastUsedId) {
    if (!lastUsedId) return list.map((t) => Object.assign({}, t, { recent: false }));
    const idx = list.findIndex((t) => t.id === lastUsedId);
    if (idx < 0) return list.map((t) => Object.assign({}, t, { recent: false }));
    const hit = Object.assign({}, list[idx], { recent: true });
    return [hit, ...list.filter((_, i) => i !== idx).map((t) => Object.assign({}, t, { recent: false }))];
  }

  async function loadLastTemplateId() {
    try {
      if (root.XP && root.XP.store && root.XP.store.loadSettings) {
        const s = await root.XP.store.loadSettings();
        return s.lastShareTemplate || null;
      }
      const r = await chrome.storage.local.get('settings');
      return (r && r.settings && r.settings.lastShareTemplate) || null;
    } catch (e) {
      return null;
    }
  }

  async function saveLastTemplateId(id) {
    if (!id) return;
    try {
      if (root.XP && root.XP.store && root.XP.store.saveSettings) {
        await root.XP.store.saveSettings({ lastShareTemplate: id });
        return;
      }
      const r = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: Object.assign({}, (r && r.settings) || {}, { lastShareTemplate: id }) });
    } catch (e) { /* 忽略非扩展环境 */ }
  }

  function postText(d, tplId) {
    const list = postTemplates(d);
    const hit = tplId ? list.find((t) => t.id === tplId) : null;
    return (hit || list[0]).text;
  }

  /* ---------- 绘制 ---------- */

  async function loadBitmap(url) {
    if (!url) return null;
    try {
      const r = await fetch(url, { credentials: 'omit' });
      if (!r.ok) return null;
      return await createImageBitmap(await r.blob());
    } catch (e) {
      return null;
    }
  }

  function rr(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function font(g, size, weight) {
    g.font = `${weight || 400} ${size}px ${FONT}`;
  }
  function fitText(g, text, maxW) {
    if (g.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }
  function wrapLines(g, text, maxW, maxLines) {
    const chars = [...String(text || '')];
    const lines = [];
    let cur = '';
    for (const ch of chars) {
      if (ch === '\n') { lines.push(cur); cur = ''; continue; }
      if (g.measureText(cur + ch).width > maxW && cur) {
        lines.push(cur);
        cur = ch;
      } else cur += ch;
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      lines[maxLines - 1] = fitText(g, lines[maxLines - 1] + '…', maxW);
    }
    return lines;
  }
  function verifiedBadge(g, cx, cy, r) {
    g.save();
    g.fillStyle = BLUE;
    g.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (Math.PI * 2 * i) / 16;
      const rad = i % 2 ? r * 0.86 : r;
      g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
    }
    g.closePath();
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = r * 0.22;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(cx - r * 0.38, cy + r * 0.02);
    g.lineTo(cx - r * 0.1, cy + r * 0.3);
    g.lineTo(cx + r * 0.42, cy - r * 0.3);
    g.stroke();
    g.restore();
  }
  function shadowCard(g, x, y, w, h, r) {
    g.save();
    g.shadowColor = 'rgba(15, 20, 25, 0.05)';
    g.shadowBlur = 28;
    g.shadowOffsetY = 8;
    g.fillStyle = '#fff';
    rr(g, x, y, w, h, r);
    g.fill();
    g.restore();
    g.save();
    g.strokeStyle = '#e6ecef';
    g.lineWidth = 1.5;
    rr(g, x + 0.75, y + 0.75, w - 1.5, h - 1.5, r - 0.75);
    g.stroke();
    g.restore();
  }

  function posterMetrics(d) {
    if (d && d.cardType === 'exposure') {
      const hasChart = !!(d.chart && Array.isArray(d.chart.points) && d.chart.points.length >= 2);
      const cy = 230;
      const ch = hasChart ? 690 : 410;
      const items = Array.isArray(d.items) ? d.items.slice(0, 5) : [];
      const ty = cy + ch + 30;
      const rowH = 72;
      const th = items.length ? 90 + items.length * rowH + 18 : 0;
      const bottom = items.length ? ty + th : cy + ch;
      return { isExposure: true, hasChart, cy, ch, items, ty, rowH, th, width: W, height: bottom + 60 };
    }
    const topPosts = Array.isArray(d.topPosts) ? d.topPosts.slice(0, 3) : (d.top ? [d.top] : []);
    const ty = 950;
    const rowH = 68;
    const th = topPosts.length ? 90 + topPosts.length * rowH + 16 : 0;
    const bottom = topPosts.length ? ty + th : ty - 30;
    return { isExposure: false, topPosts, ty, rowH, th, width: W, height: bottom + 60 };
  }

  function drawHeader(g, d, avatar, logo, V_) {
    const ax = 72, ay = 72, as = 104;
    g.save();
    g.beginPath();
    g.arc(ax + as / 2, ay + as / 2, as / 2, 0, Math.PI * 2);
    g.closePath();
    g.fillStyle = '#cfe8fc';
    g.fill();
    g.clip();
    if (avatar) g.drawImage(avatar, ax, ay, as, as);
    else {
      g.fillStyle = BLUE;
      font(g, 46, 800);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText((d.displayName || d.handle || '?').slice(0, 1).toUpperCase(), ax + as / 2, ay + as / 2 + 2);
    }
    g.restore();
    g.save();
    g.strokeStyle = '#fff';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(ax + as / 2, ay + as / 2, as / 2, 0, Math.PI * 2);
    g.stroke();
    g.restore();

    const hasFollowers = d.followers != null || d.verifiedFollowers != null;
    const nameY = hasFollowers ? 114 : 138;

    font(g, 23, 700);
    const brand = V_.brandName();
    const bh = 42;
    const iconSize = 26;
    const bw = 9 + iconSize + 7 + g.measureText(brand).width + 16;

    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = INK;
    font(g, 42, 800);
    const headerName = d.displayName || (d.handle ? '@' + d.handle : '');
    const maxNameW = Math.max(200, W - 72 - 204 - 18 - bw);
    const handleLabel = fitText(g, headerName, maxNameW);
    g.fillText(handleLabel, 204, nameY);
    const nameW = g.measureText(handleLabel).width;

    const bx = 204 + nameW + 18;
    const by = nameY - 36;
    g.save();
    g.fillStyle = 'rgba(29, 155, 240, 0.13)';
    rr(g, bx, by, bw, bh, bh / 2);
    g.fill();
    g.restore();
    if (logo) g.drawImage(logo, bx + 9, by + (bh - iconSize) / 2, iconSize, iconSize);
    else verifiedBadge(g, bx + 9 + iconSize / 2, by + bh / 2, 12);
    g.fillStyle = BLUE;
    g.textBaseline = 'middle';
    font(g, 23, 700);
    g.fillText(brand, bx + 9 + iconSize + 7, by + bh / 2 + 1);

    if (hasFollowers) {
      let fx = 204;
      const midY = 154;
      if (d.followers != null) {
        const fNum = Math.round(d.followers).toLocaleString('en-US');
        font(g, 26, 700);
        g.fillStyle = INK;
        g.fillText(fNum, fx, midY);
        fx += g.measureText(fNum).width;
        const fUnit = L(' 粉丝', ' followers');
        font(g, 24, 500);
        g.fillStyle = MUTE;
        g.fillText(fUnit, fx, midY);
        fx += g.measureText(fUnit).width;
      }
      if (d.followers != null && d.verifiedFollowers != null) {
        const sep = '  ·  ';
        font(g, 24, 500);
        g.fillStyle = MUTE;
        g.fillText(sep, fx, midY);
        fx += g.measureText(sep).width;
      }
      if (d.verifiedFollowers != null) {
        verifiedBadge(g, fx + 11, midY - 1, 11);
        fx += 28;
        const vNum = Math.round(d.verifiedFollowers).toLocaleString('en-US');
        font(g, 26, 700);
        g.fillStyle = BLUE;
        g.fillText(vNum, fx, midY);
        fx += g.measureText(vNum).width;
        const vUnit = L(' 蓝 V 粉丝', ' verified');
        font(g, 24, 500);
        g.fillStyle = MUTE;
        g.fillText(vUnit, fx, midY);
      }
    }
    g.textBaseline = 'alphabetic';
  }

  function drawStatsStrip(g, cx, cw, px, sy, stats) {
    g.strokeStyle = LINE;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(px, sy - 34);
    g.lineTo(cx + cw - 56, sy - 34);
    g.stroke();
    const colWd = (cw - 112) / 3;
    stats.forEach(([k, v, col, sub, muted], i) => {
      const x = px + i * colWd;
      if (i) {
        g.strokeStyle = LINE;
        g.beginPath();
        g.moveTo(x - 20, sy - 6);
        g.lineTo(x - 20, sy + 86);
        g.stroke();
      }
      g.fillStyle = MUTE;
      font(g, 26, 500);
      g.fillText(fitText(g, k, colWd - 24), x, sy + 10);

      let subW = 0;
      if (sub) {
        font(g, 20, 700);
        subW = g.measureText(sub).width + 18;
      }
      const maxColW = colWd - 24;
      let valSize = 52;
      let showSub = !!sub;
      for (const sz of [52, 46, 40, 36, 32]) {
        font(g, sz, 800);
        const totalW = g.measureText(v).width + (sub ? 10 + subW : 0);
        valSize = sz;
        if (totalW <= maxColW) break;
      }
      font(g, valSize, 800);
      if (sub && g.measureText(v).width + 10 + subW > maxColW) {
        showSub = false;
        for (const sz of [52, 46, 40, 36]) {
          font(g, sz, 800);
          valSize = sz;
          if (g.measureText(v).width <= maxColW) break;
        }
      }
      g.fillStyle = col;
      const vText = fitText(g, v, showSub ? maxColW - subW - 10 : maxColW);
      g.fillText(vText, x, sy + 72);
      if (showSub) {
        const vw = g.measureText(vText).width;
        const bx = x + vw + 10;
        const by = sy + 37;
        const bh = 34;
        font(g, 20, 700);
        g.fillStyle = muted ? 'rgba(83,100,113,0.10)' : 'rgba(0,186,124,0.12)';
        rr(g, bx, by, subW, bh, bh / 2);
        g.fill();
        g.fillStyle = muted ? MUTE : '#00a36c';
        g.textBaseline = 'middle';
        g.fillText(sub, bx + 9, by + bh / 2 + 1);
        g.textBaseline = 'alphabetic';
      }
    });
  }

  function drawWaveFrame(g, x, y, w, h, chart, V_) {
    const ptsRaw = chart.points || [];
    if (ptsRaw.length < 2) return;

    g.save();
    g.fillStyle = '#f7f9f9';
    rr(g, x, y, w, h, 24);
    g.fill();
    g.strokeStyle = '#e8eef2';
    g.lineWidth = 1.5;
    rr(g, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 23.25);
    g.stroke();
    g.restore();

    g.textBaseline = 'middle';
    g.fillStyle = MUTE;
    font(g, 22, 700);
    g.fillText(chart.title || '', x + 26, y + 32);
    if (chart.cap) {
      g.textAlign = 'right';
      font(g, 20, 500);
      g.fillText(chart.cap, x + w - 26, y + 32);
      g.textAlign = 'left';
    }
    g.textBaseline = 'alphabetic';

    const vals = ptsRaw.map((p) => Number(p.val) || 0);
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals, 0);
    let yMin = 0;
    let yMax = niceMax(rawMax);
    if (chart.zoom) {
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

    const plotX = x + 108;
    const plotR = x + w - 28;
    const plotW = plotR - plotX;
    const plotTop = y + 86;
    const plotBot = y + h - 50;
    const plotH = plotBot - plotTop;

    // 左侧 3 档刻度 & 水平虚线网格
    const yTicks = [
      [plotTop, V_.fmtCount(yMax)],
      [(plotTop + plotBot) / 2, V_.fmtCount(yMid)],
      [plotBot, V_.fmtCount(yMin)],
    ];
    yTicks.forEach(([tyLine, label]) => {
      g.save();
      g.setLineDash([5, 6]);
      g.strokeStyle = '#dce4e9';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(plotX, tyLine);
      g.lineTo(plotR, tyLine);
      g.stroke();
      g.restore();

      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillStyle = MUTE;
      font(g, 19, 500);
      g.fillText(label, plotX - 14, tyLine);
    });
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';

    const n = vals.length;
    const padX = n <= 7 ? 20 : 12;
    const pts = vals.map((v, i) => ({
      px: plotX + padX + (n > 1 ? (i / (n - 1)) * (plotW - padX * 2) : (plotW - padX * 2) / 2),
      py: plotBot - ((v - yMin) / ySpan) * plotH,
    }));

    // 渐变动效填充区域
    const fill = g.createLinearGradient(0, plotTop, 0, plotBot);
    fill.addColorStop(0, 'rgba(29, 155, 240, 0.24)');
    fill.addColorStop(1, 'rgba(29, 155, 240, 0.01)');
    g.beginPath();
    g.moveTo(pts[0].px, plotBot);
    g.lineTo(pts[0].px, pts[0].py);
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const mx = (p0.px + p1.px) / 2;
      g.bezierCurveTo(mx, p0.py, mx, p1.py, p1.px, p1.py);
    }
    g.lineTo(pts[pts.length - 1].px, plotBot);
    g.closePath();
    g.fillStyle = fill;
    g.fill();

    // 主曲线
    g.beginPath();
    g.moveTo(pts[0].px, pts[0].py);
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const mx = (p0.px + p1.px) / 2;
      g.bezierCurveTo(mx, p0.py, mx, p1.py, p1.px, p1.py);
    }
    g.strokeStyle = BLUE;
    g.lineWidth = 4.5;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.stroke();

    // 节点圆点 + 峰值标注气泡
    pts.forEach((p, i) => {
      if (i === peakIdx) {
        g.save();
        g.fillStyle = 'rgba(29, 155, 240, 0.20)';
        g.beginPath();
        g.arc(p.px, p.py, 12, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = BLUE;
        g.beginPath();
        g.arc(p.px, p.py, 6, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#fff';
        g.lineWidth = 2.5;
        g.stroke();

        const peakTxt = V_.fmtCount(rawMax);
        font(g, 20, 800);
        const pw = g.measureText(peakTxt).width + 20;
        const ph = 30;
        const minCx = plotX + pw / 2;
        const maxCx = plotR - pw / 2;
        const pillCx = Math.max(minCx, Math.min(maxCx, p.px));
        const pillY = Math.max(y + 48, p.py - 12 - ph);
        g.shadowColor = 'rgba(15, 20, 25, 0.08)';
        g.shadowBlur = 8;
        g.shadowOffsetY = 2;
        g.fillStyle = '#fff';
        rr(g, pillCx - pw / 2, pillY, pw, ph, 15);
        g.fill();
        g.shadowBlur = 0;
        g.shadowOffsetY = 0;
        g.fillStyle = BLUE;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(peakTxt, pillCx, pillY + ph / 2 + 1);
        g.restore();
      } else if (n <= 14) {
        g.save();
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc(p.px, p.py, 4.5, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = BLUE;
        g.lineWidth = 2.5;
        g.stroke();
        g.restore();
      }
    });

    // X 轴标签
    const step = n <= 7 ? 1 : Math.ceil((n - 1) / 5);
    g.fillStyle = MUTE;
    font(g, 19, 500);
    g.textBaseline = 'alphabetic';
    ptsRaw.forEach((pt, i) => {
      const show = n <= 7 || i === 0 || i === n - 1 || (i % step === 0 && (n - 1 - i) >= Math.ceil(step * 0.6));
      if (!show || !pt.label) return;
      g.textAlign = i === 0 && n > 7 ? 'left' : (i === n - 1 && n > 7 ? 'right' : 'center');
      g.fillText(pt.label, pts[i].px, y + h - 18);
    });
    g.textAlign = 'left';
  }

  function drawExposureCard(g, d, pm, V_) {
    const cx = 60, cy = pm.cy, cw = W - 120, ch = pm.ch;
    shadowCard(g, cx, cy, cw, ch, 44);
    const px = cx + 56;
    const rightX = cx + cw - 56;

    // 卡片头部：左标题 + 右时间范围胶囊
    g.fillStyle = MUTE;
    font(g, 30, 600);
    g.fillText(d.heroLabel, px, cy + 80);

    if (d.scopeBadge) {
      font(g, 22, 700);
      const badgeW = g.measureText(d.scopeBadge).width + 30;
      const badgeH = 40;
      const bx = rightX - badgeW;
      const by = cy + 49;
      g.fillStyle = 'rgba(29, 155, 240, 0.11)';
      rr(g, bx, by, badgeW, badgeH, 20);
      g.fill();
      g.fillStyle = BLUE;
      g.textBaseline = 'middle';
      g.textAlign = 'center';
      g.fillText(d.scopeBadge, bx + badgeW / 2, by + badgeH / 2 + 1);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
    }

    // 核心大数字 + 环比胶囊
    const heroStr = d.heroHasValue ? V_.fmtCount(d.heroValue) : '—';
    g.fillStyle = INK;
    font(g, 104, 800);
    g.fillText(heroStr, px - 4, cy + 194);

    if (d.heroDeltaPct != null && Number.isFinite(d.heroDeltaPct)) {
      const pct = Math.round(d.heroDeltaPct * 100);
      const up = pct >= 0;
      const pctLabel = `${up ? '▲ +' : '▼ '}${pct}%`;
      const numW = g.measureText(heroStr).width;
      font(g, 24, 700);
      const pw = g.measureText(pctLabel).width + 26;
      const ph = 42;
      const tx = px + numW + 20;
      if (tx + pw <= rightX) {
        const ty = cy + 144;
        g.fillStyle = up ? 'rgba(0, 186, 124, 0.13)' : 'rgba(224, 36, 94, 0.11)';
        rr(g, tx, ty, pw, ph, ph / 2);
        g.fill();
        g.fillStyle = up ? '#00a36c' : '#d62456';
        g.textBaseline = 'middle';
        g.fillText(pctLabel, tx + 13, ty + ph / 2 + 1);
        g.textBaseline = 'alphabetic';
      }
    }

    if (pm.hasChart) {
      drawWaveFrame(g, px, cy + 226, cw - 112, 262, d.chart, V_);
    }

    drawStatsStrip(g, cx, cw, px, cy + ch - 130, d.stats);

    // 底部贡献/发布排行卡片（最多 5 条）
    if (pm.items.length) {
      const ty = pm.ty;
      shadowCard(g, cx, ty, cw, pm.th, 36);
      font(g, 24, 800);
      const kindSuffix = d.kind === 'post'
        ? L(' · 短帖', ' · Posts')
        : d.kind === 'article'
          ? L(' · 文章', ' · Articles')
          : d.kind === 'reply'
            ? L(' · 回复', ' · Replies')
            : '';
      const tagBase = d.scope === 'today'
        ? L(`🔥 今日贡献 Top ${pm.items.length}`, `🔥 Today top ${pm.items.length}`)
        : d.isDelta
          ? L(`🔥 近 7 天新增 Top ${pm.items.length}`, `🔥 Top gainers (7d)`)
          : L(`🔥 近 7 天发布 Top ${pm.items.length}`, `🔥 Top published (7d)`);
      const tag = tagBase + kindSuffix;
      const tagW = g.measureText(tag).width + 32;
      g.fillStyle = 'rgba(245, 179, 1, 0.16)';
      rr(g, px, ty + 26, tagW, 42, 21);
      g.fill();
      g.fillStyle = '#8a5a00';
      g.textBaseline = 'middle';
      g.fillText(tag, px + 16, ty + 47);

      const rankCols = ['#f5b301', '#8fa0b2', '#d4824a', '#9aa7b4', '#9aa7b4'];
      const kindChip = (k) => (
        k === 'article' ? L('文章', 'Article') : k === 'reply' ? L('回复', 'Reply') : L('短帖', 'Post')
      );
      const fallbackTxt = (k) => (
        k === 'article' ? L('（文章）', '(Article)') : k === 'reply' ? L('（回复）', '(Reply)') : L('（无文字）', '(no text)')
      );

      pm.items.forEach((item, i) => {
        const ry = ty + 88 + i * pm.rowH;
        if (i > 0) {
          g.strokeStyle = LINE;
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(px, ry);
          g.lineTo(rightX, ry);
          g.stroke();
        }
        const midY = ry + pm.rowH / 2;

        // 右侧增量/曝光数值
        const unit = L('曝光', 'views');
        const valStr = `${item.isDelta ? '+' : ''}${V_.fmtCount(item.value)}`;
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        g.fillStyle = MUTE;
        font(g, 20, 500);
        const unitW = g.measureText(unit).width;
        g.fillText(unit, rightX, midY + 2);
        g.fillStyle = BLUE;
        font(g, 30, 800);
        const numW = g.measureText(valStr).width;
        g.fillText(valStr, rightX - unitW - 8, midY);

        // 左侧名次圆标
        const badgeR = 16;
        const badgeCx = px + badgeR;
        g.beginPath();
        g.arc(badgeCx, midY, badgeR, 0, Math.PI * 2);
        g.fillStyle = rankCols[i] || '#9aa7b4';
        g.fill();
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        font(g, 19, 800);
        g.fillText(String(i + 1), badgeCx, midY + 1);

        // 类型标签
        const chipX = px + badgeR * 2 + 12;
        const kLabel = kindChip(item.kind);
        font(g, 18, 700);
        const kw = g.measureText(kLabel).width + 18;
        const kh = 28;
        g.fillStyle = item.kind === 'reply' ? 'rgba(245, 179, 1, 0.16)' : '#eef2f5';
        rr(g, chipX, midY - kh / 2, kw, kh, 8);
        g.fill();
        g.fillStyle = item.kind === 'reply' ? '#9e6b00' : MUTE;
        g.textAlign = 'center';
        g.fillText(kLabel, chipX + kw / 2, midY + 1);

        // 帖子摘要
        const tx = chipX + kw + 12;
        const maxTitleW = Math.max(120, rightX - numW - unitW - 8 - 22 - tx);
        const cleanText = String(item.text || '').replace(/\s+/g, ' ').trim() || fallbackTxt(item.kind);
        g.textAlign = 'left';
        g.fillStyle = INK;
        font(g, 26, 600);
        g.fillText(fitText(g, cleanText, maxTitleW), tx, midY);
      });
      g.textBaseline = 'alphabetic';
      g.textAlign = 'left';
    }
  }

  async function draw(d) {
    const V_ = V();
    const pm = posterMetrics(d);
    const { topPosts, ty, rowH, th, width, height: canvasH } = pm;
    const c = document.createElement('canvas');
    c.width = width;
    c.height = canvasH;
    const g = c.getContext('2d');
    const [avatar, logo] = await Promise.all([
      loadBitmap(d.avatar),
      loadBitmap((() => { try { return chrome.runtime.getURL('icons/icon128.png'); } catch (e) { return null; } })()),
    ]);

    // 背景：与主面板卡片一致的简约质感浅灰（--soft: #f7f9f9）
    g.fillStyle = '#f7f9f9';
    g.fillRect(0, 0, W, canvasH);

    drawHeader(g, d, avatar, logo, V_);

    if (pm.isExposure) {
      drawExposureCard(g, d, pm, V_);
      return new Promise((res) => c.toBlob((b) => res(b), 'image/png'));
    }

    // 主卡片
    const cx = 60, cy = 230, cw = W - 120, ch = 690;
    shadowCard(g, cx, cy, cw, ch, 44);
    const px = cx + 56;
    if (d.enrolled) {
      g.fillStyle = MUTE;
      font(g, 30, 600);
      g.fillText(L('累计内容奖励收益', 'Total Creator Rewards earned'), px, cy + 82);
      g.fillStyle = INK;
      font(g, 112, 800);
      g.fillText(V_.fmtMoney(d.total), px - 4, cy + 200);

      // 柱状图：往期发放 + 下次预估（虚线）
      const bars = d.payouts.map((p) => ({ amt: p.amount, label: V_.fmtMoney(p.amount, 0), date: V_.fmtDay(p.date), kind: 'past' }));
      if (d.nextEst != null) bars.push({ amt: d.nextEst, label: V_.fmtMoney(d.nextEst, 0), date: V_.fmtDay(d.next), kind: 'next' });
      const top = cy + 250, base = cy + 470, colW = 150;
      const max = Math.max(1, ...bars.map((b) => b.amt));
      const gap = bars.length > 1 ? Math.min(90, (cw - 112 - colW * bars.length) / (bars.length - 1)) : 0;
      const startX = px + (cw - 112 - (colW * bars.length + gap * (bars.length - 1))) / 2;
      bars.forEach((b, i) => {
        const x = startX + i * (colW + gap);
        const h = Math.max(16, ((base - top - 56) * b.amt) / max);
        const y = base - h;
        if (b.kind === 'next') {
          g.fillStyle = 'rgba(29,155,240,0.12)';
          rr(g, x, y, colW, h, 18);
          g.fill();
          g.save();
          g.setLineDash([12, 9]);
          g.strokeStyle = BLUE;
          g.lineWidth = 3.5;
          rr(g, x + 1.5, y + 1.5, colW - 3, h - 3, 17);
          g.stroke();
          g.restore();
        } else {
          g.fillStyle = '#d6dee3';
          rr(g, x, y, colW, h, 18);
          g.fill();
        }
        g.textAlign = 'center';
        g.fillStyle = b.kind === 'next' ? BLUE : INK;
        font(g, 34, 800);
        g.fillText(b.label, x + colW / 2, y - 18);
        g.fillStyle = b.kind === 'next' ? INK : MUTE;
        font(g, 26, b.kind === 'next' ? 800 : 500);
        g.fillText(b.kind === 'next' ? L(`${b.date} 预估`, `${b.date} est.`) : b.date, x + colW / 2, base + 40);
        g.textAlign = 'left';
      });

      const avg = 0.1;
      const ratio = d.share != null ? d.share / avg : null;
      const stats = [
        [L('下次预估', 'Next payout est.'), d.nextEst != null ? V_.fmtMoney(d.nextEst, 0) : '—', BLUE],
        [L('本期蓝V曝光', 'Verified views'), V_.fmtCount(d.periodVerified), INK],
        [L('蓝V占比', 'Verified share'), d.share != null ? Math.round(d.share * 100) + '%' : '—', INK,
          ratio != null ? `×${ratio.toFixed(1)}` : '', ratio != null && ratio < 1],
      ];
      drawStatsStrip(g, cx, cw, px, cy + 560, stats);
    } else {
      // 未开通：近 7 天蓝V曝光 + 走势 + 达标进度
      g.fillStyle = MUTE;
      font(g, 30, 600);
      g.fillText(L('近 7 天蓝V曝光', 'Verified views · last 7 days'), px, cy + 82);
      g.fillStyle = INK;
      font(g, 112, 800);
      g.fillText('+' + V_.fmtCount(d.trend ? d.trend.sum : 0), px - 4, cy + 200);
      const sp = d.spark || [];
      if (sp.length > 1) {
        const x0 = px, x1 = cx + cw - 56, y0 = cy + 250, y1 = cy + 440;
        const mx = Math.max(...sp, 1);
        const pts = sp.map((v, i) => [x0 + ((x1 - x0) * i) / (sp.length - 1), y1 - ((y1 - y0) * v) / mx]);
        const fill = g.createLinearGradient(0, y0, 0, y1);
        fill.addColorStop(0, 'rgba(29,155,240,0.25)');
        fill.addColorStop(1, 'rgba(29,155,240,0)');
        g.beginPath();
        g.moveTo(pts[0][0], y1);
        pts.forEach((p) => g.lineTo(p[0], p[1]));
        g.lineTo(pts[pts.length - 1][0], y1);
        g.closePath();
        g.fillStyle = fill;
        g.fill();
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
        g.strokeStyle = BLUE;
        g.lineWidth = 5;
        g.lineJoin = 'round';
        g.stroke();
      }
      if (d.progress && d.showProgress) {
        const rows = [
          [L('90 天认证曝光', 'Verified views · 90d'), d.progress.impressions],
          [L('认证粉丝', 'Verified followers'), d.progress.followers],
        ];
        rows.forEach(([k, p], i) => {
          const y = cy + 510 + i * 84;
          g.fillStyle = MUTE;
          font(g, 26, 500);
          g.fillText(k, px, y);
          g.textAlign = 'right';
          g.fillStyle = INK;
          font(g, 26, 800);
          g.fillText(`${V_.fmtCount(p.current)} / ${V_.fmtCount(p.target)}`, cx + cw - 56, y);
          g.textAlign = 'left';
          g.fillStyle = LINE;
          rr(g, px, y + 18, cw - 112, 16, 8);
          g.fill();
          g.fillStyle = BLUE;
          rr(g, px, y + 18, Math.max(16, (cw - 112) * (p.pct || 0)), 16, 8);
          g.fill();
        });
      }
    }

    // 爆款卡片（最多 3 条，不足则按实际条数展示；右侧曝光数与左侧标题垂直居中对齐）
    if (topPosts.length) {
      shadowCard(g, cx, ty, cw, th, 36);
      font(g, 24, 800);
      const tag = L(`🔥 近 ${d.range} 天最爆`, topPosts.length > 1 ? `🔥 Top posts · ${d.range}d` : `🔥 Top post · ${d.range}d`);
      const tagW = g.measureText(tag).width + 32;
      g.fillStyle = 'rgba(245,179,1,0.16)';
      rr(g, px, ty + 26, tagW, 42, 21);
      g.fill();
      g.fillStyle = '#8a5a00';
      g.textBaseline = 'middle';
      g.fillText(tag, px + 16, ty + 47);

      const rankCols = ['#f5b301', '#8fa0b2', '#d4824a'];
      const rightX = cx + cw - 56;
      topPosts.forEach((item, i) => {
        const ry = ty + 88 + i * rowH;
        if (i > 0) {
          g.strokeStyle = LINE;
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(px, ry);
          g.lineTo(rightX, ry);
          g.stroke();
        }
        const midY = ry + rowH / 2;

        // 右侧曝光数 + 单位，与左侧标题垂直居中对齐
        const unit = L('曝光', 'views');
        const imp = V_.fmtCount(item.impressions);
        g.textAlign = 'right';
        g.textBaseline = 'middle';
        g.fillStyle = MUTE;
        font(g, 22, 500);
        const unitW = g.measureText(unit).width;
        g.fillText(unit, rightX, midY + 2);
        g.fillStyle = BLUE;
        font(g, 32, 800);
        const numW = g.measureText(imp).width;
        g.fillText(imp, rightX - unitW - 8, midY);

        // 左侧名次圆标 + 单行标题
        const badgeR = 16;
        const badgeCx = px + badgeR;
        g.beginPath();
        g.arc(badgeCx, midY, badgeR, 0, Math.PI * 2);
        g.fillStyle = rankCols[i] || '#8fa0b2';
        g.fill();
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        font(g, 20, 800);
        g.fillText(String(i + 1), badgeCx, midY + 1);

        const tx = px + badgeR * 2 + 16;
        const maxTitleW = Math.max(120, rightX - numW - unitW - 8 - 24 - tx);
        const cleanText = String(item.text || '').replace(/\s+/g, ' ').trim();
        g.textAlign = 'left';
        g.fillStyle = INK;
        font(g, 28, 600);
        g.fillText(fitText(g, cleanText, maxTitleW), tx, midY);
      });
      g.textBaseline = 'alphabetic';
      g.textAlign = 'left';
    }

    return new Promise((res) => c.toBlob((b) => res(b), 'image/png'));
  }

  /* ---------- 发布到 X ---------- */

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout) {
    const end = Date.now() + (timeout || 6000);
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  }

  function normalizeComparableText(value) {
    return String(value || '')
      .normalize('NFKC')
      .replace(/\p{Cf}+/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function readEditableValue(el) {
    if (!el) return '';
    if ('value' in el && el.tagName && /^(INPUT|TEXTAREA)$/i.test(el.tagName)) return String(el.value || '');
    return String(el.innerText || el.textContent || '');
  }

  function editableContains(el, expected) {
    const actualText = normalizeComparableText(readEditableValue(el));
    const expectedText = normalizeComparableText(expected);
    return Boolean(expectedText) && actualText.includes(expectedText);
  }

  function isVisibleElement(el) {
    if (!el || !el.isConnected || el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    if (typeof el.getClientRects === 'function') {
      if (el.getClientRects().length > 0) return true;
      const ua = el.ownerDocument && el.ownerDocument.defaultView && el.ownerDocument.defaultView.navigator && el.ownerDocument.defaultView.navigator.userAgent;
      return /jsdom/i.test(String(ua || ''));
    }
    return true;
  }

  function composerRoot(editor) {
    if (editor && editor.closest) {
      return editor.closest('[role="dialog"]') || editor.closest('main') || document;
    }
    return document;
  }

  function composerEditor() {
    const dialog = document.querySelector('[role="dialog"]');
    const eds = [...document.querySelectorAll('[data-testid="tweetTextarea_0"]')];
    const visibleByTestId = eds.find((e) => e.closest && e.closest('[role="dialog"]') && isVisibleElement(e));
    if (visibleByTestId) return visibleByTestId;
    if (dialog) {
      const visibleTb = [...dialog.querySelectorAll('[role="textbox"][contenteditable="true"]')].find((e) => isVisibleElement(e));
      if (visibleTb) return visibleTb;
      const visibleContents = [...dialog.querySelectorAll('div[data-contents="true"]')].find((e) => isVisibleElement(e));
      if (visibleContents) return visibleContents;
    }
    const byTestId = eds.find((e) => e.closest && e.closest('[role="dialog"]'));
    if (byTestId) return byTestId;
    return document.querySelector('[role="dialog"] [role="textbox"][contenteditable="true"]')
      || document.querySelector('[role="dialog"] div[data-contents="true"]')
      || null;
  }

  async function openComposer() {
    let ed = composerEditor();
    if (ed) return ed;
    const btn = document.querySelector(
      'a[data-testid="SideNav_NewTweet_Button"], a[href="/compose/post"], nav a[aria-label="Post" i], nav a[aria-label="发帖"], nav button[aria-label="Post" i], nav button[aria-label="发帖"], header a[aria-label="Post" i], header a[aria-label="发帖"]'
    );
    if (!btn) return null;
    btn.click();
    return waitFor(composerEditor, 6000);
  }

  function findFileInput(scope) {
    if (!scope || !scope.querySelector) return null;
    return scope.querySelector('input[data-testid="fileInput"]')
      || scope.querySelector('input[type="file"][accept*="image"]')
      || scope.querySelector('input[type="file"]')
      || null;
  }

  function attachImage(scope, file) {
    const input = findFileInput(scope);
    if (!input) return false;
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function insertText(editor, text) {
    editor.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }

  async function waitForStableEditorText(editor, text, opts) {
    const o = opts || {};
    const timeout = o.timeout != null ? o.timeout : 3000;
    const interval = o.interval != null ? o.interval : 100;
    const requiredMatches = o.requiredMatches != null ? o.requiredMatches : 3;
    let consecutive = 0;
    const end = Date.now() + Math.max(0, timeout);
    while (true) {
      if (editableContains(editor, text)) {
        consecutive += 1;
        if (consecutive >= requiredMatches) return true;
      } else {
        consecutive = 0;
      }
      if (Date.now() >= end) return false;
      await sleep(Math.min(interval, Math.max(0, end - Date.now())));
    }
  }

  function replaceEditorText(editor, text) {
    const doc = (editor && editor.ownerDocument) || document;
    if (!editor || typeof doc.execCommand !== 'function') return false;
    editor.focus();
    const sel = typeof doc.getSelection === 'function' ? doc.getSelection() : null;
    if (sel && typeof doc.createRange === 'function') {
      try {
        const range = doc.createRange();
        range.selectNodeContents(editor);
        sel.removeAllRanges();
        sel.addRange(range);
      } catch {}
    }
    let ok = false;
    try {
      ok = doc.execCommand('insertText', false, text) !== false;
    } catch {
      ok = false;
    }
    if (sel) {
      try { sel.removeAllRanges(); } catch {}
    }
    return ok;
  }

  async function fillEditorText(editor, text, timings) {
    const t = timings || {};
    const interval = t.textInterval != null ? t.textInterval : 100;
    const pasteTimeout = t.textPasteTimeout != null ? t.textPasteTimeout : 1800;
    const fallbackTimeout = t.textFallbackTimeout != null ? t.textFallbackTimeout : 3000;
    const requiredMatches = t.textStableMatches != null ? t.textStableMatches : 3;
    if (editableContains(editor, text)) {
      const alreadyStable = await waitForStableEditorText(editor, text, {
        timeout: Math.min(400, pasteTimeout),
        interval,
        requiredMatches,
      });
      if (alreadyStable) return true;
    }
    insertText(editor, text);
    if (await waitForStableEditorText(editor, text, { timeout: pasteTimeout, interval, requiredMatches })) {
      return true;
    }
    replaceEditorText(editor, text);
    return waitForStableEditorText(editor, text, { timeout: fallbackTimeout, interval, requiredMatches });
  }

  function hasAttachmentPreview(scope) {
    if (!scope || !scope.querySelector) return false;
    return Boolean(scope.querySelector('[data-testid="attachments"] img, [data-testid="attachments"] [style*="blob:"], img[src^="blob:"]'));
  }

  function hasUploadProgress(scope) {
    if (!scope || !scope.querySelector) return false;
    return Boolean(scope.querySelector('[data-testid="attachments"] [role="progressbar"]'));
  }

  function findUploadErrorNotice() {
    const notices = document.querySelectorAll('[role="alert"], [data-testid="toast"]');
    return [...notices].find((node) => /upload failed|failed to upload|could not be uploaded|media.*(?:invalid|unsupported)|上传失败|无法上传|不支持.*(?:图片|媒体)/i.test(node.textContent || '')) || null;
  }

  function findSendButton(editor, scopeOverride, isReply) {
    const rootScope = scopeOverride || composerRoot(editor);
    const testIdSelectors = ['[data-testid="tweetButton"]', '[data-testid="tweetButtonInline"]'];
    for (const sel of testIdSelectors) {
      const btn = rootScope.querySelector(sel);
      if (isVisibleElement(btn)) return btn;
    }
    const labelRe = isReply ? /^(回复|Reply|发帖|发布|Post)$/i : /^(发帖|发布|Post)$/i;
    return [...rootScope.querySelectorAll('button, [role="button"]')].find((btn) => {
      if (btn.hasAttribute && btn.hasAttribute('data-xguru-write-btn')) return false;
      if (!isVisibleElement(btn)) return false;
      const label = [btn.getAttribute('aria-label'), btn.textContent].filter(Boolean).join(' ').trim();
      return labelRe.test(label);
    }) || null;
  }

  function isButtonDisabled(btn) {
    return !btn || !btn.isConnected || Boolean(btn.disabled) || btn.getAttribute('aria-disabled') === 'true';
  }

  function collectPostLinks() {
    return new Set([...document.querySelectorAll('a[href*="/status/"]')].map((a) => a.href).filter(Boolean));
  }

  const noticeSelector = '[role="alert"], [role="status"], [data-testid="toast"]';

  function freshPostLink(link, expected) {
    if (!link.querySelector('time[datetime]') || link.closest('div[role="link"], [data-testid="quoteTweet"]')) return false;
    const profile = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href');
    const owner = /^\/(\w{1,15})\/?$/.exec(profile || '')?.[1];
    const match = /^https:\/\/x\.com\/(\w{1,15})\/status\/\d{1,25}(?:[/?#]|$)/i.exec(link.href);
    const card = link.closest('article');
    const body = card?.querySelector('[data-testid="tweetText"]');
    return !!card && isVisibleElement(card) && !!owner && owner.toLowerCase() === match?.[1]?.toLowerCase() &&
      !!body && normalizeComparableText(body.innerText || body.textContent) === expected;
  }

  async function waitForPublishConfirmation(opts) {
    const o = opts || {};
    const editor = o.editor || null;
    const dialog = o.dialog || null;
    const beforeLinks = o.beforeLinks || new Set();
    const expectedFull = normalizeComparableText(o.text || '');
    const expectedAnchor = expectedFull.length > 24 ? expectedFull.slice(0, 24) : expectedFull;
    const timeout = o.timeout != null ? o.timeout : 18000;
    const interval = o.interval != null ? o.interval : 250;
    const isCancelled = typeof o.isCancelled === 'function' ? o.isCancelled : () => false;
    const end = Date.now() + Math.max(0, timeout);

    while (true) {
      const observed = [];
      const notices = [...document.querySelectorAll(noticeSelector)].filter(node => !o.strict ||
        (isVisibleElement(node) && o.beforeNotices?.get(node) !== normalizeComparableText(node.textContent)));
      const failure = notices.find((node) => /not sent|failed|try again|something went wrong|发送失败|发布失败|出了点问题|请重试|duplicate|重复/i.test(node.textContent || ''));
      if (failure) {
        return {
          status: 'failed',
          reason: 'failure_toast',
          detail: normalizeComparableText(failure.textContent || '').slice(0, 120),
          evidence: [{ kind: 'failure_toast', strength: 'strong' }],
        };
      }
      const successPattern = o.strict
        ? /^(?:your (?:post|reply) was sent|(?:post|reply) sent|(?:你的|您的)?(?:帖子|推文|回复)已发送|发布成功|回复成功)(?:[.!。！\s]|View|查看|$)/i
        : /your post was sent|post sent|your reply was sent|reply sent|已发送|发布成功|回复成功/i;
      const successNotice = notices.find(node => successPattern.test(normalizeComparableText(node.textContent)));
      if (successNotice) {
        const noticeLink = successNotice.querySelector && successNotice.querySelector('a[href*="/status/"]');
        observed.push({
          kind: 'success_toast',
          strength: 'strong',
          publicUrl: noticeLink && noticeLink.href ? noticeLink.href : null,
        });
      }
      if (expectedAnchor) {
        const matchedLink = [...document.querySelectorAll('a[href*="/status/"]')]
          .filter((a) => a.href && !beforeLinks.has(a.href))
          .find((a) => {
            if (o.strict) return freshPostLink(a, expectedFull);
            const container = a.closest && a.closest('article, div');
            const body = normalizeComparableText(container ? container.textContent : '');
            return body && body.includes(expectedAnchor);
          });
        if (matchedLink) {
          observed.push({ kind: 'public_url', strength: 'strong', publicUrl: matchedLink.href });
        }
      }
      if (editor && normalizeComparableText(readEditableValue(editor)) === '') {
        observed.push({ kind: 'editor_cleared', strength: 'weak' });
      }
      const composerClosed = !dialog || !dialog.isConnected || !isVisibleElement(dialog);
      if (composerClosed) {
        observed.push({ kind: 'composer_closed', strength: 'weak' });
      }

      const strong = observed.find((item) => item.strength === 'strong');
      const weakKinds = new Set(observed.filter((item) => item.strength !== 'strong').map((item) => item.kind));
      if (strong || (!o.strict && weakKinds.size >= 2)) {
        const publicUrl = (observed.find((item) => item.publicUrl) || {}).publicUrl || null;
        return { status: 'published', publicUrl, evidence: observed };
      }
      if (isCancelled() || Date.now() >= end) {
        return {
          status: 'needs_check',
          composerClosed,
          evidence: observed,
        };
      }
      await sleep(Math.min(interval, Math.max(0, end - Date.now())));
    }
  }

  function findInlineEditor(container) {
    if (!container || !container.querySelector) return null;
    return container.querySelector('[data-testid="tweetTextarea_0"], [role="textbox"][contenteditable="true"], [contenteditable="true"]');
  }

  function strictEditorReady(editor, expected) {
    const dialog = editor.closest('[role="dialog"]');
    if (!dialog || !isVisibleElement(dialog) || !isVisibleElement(editor) || composerEditor() !== editor ||
        hasAttachmentPreview(dialog) || hasUploadProgress(dialog) ||
        dialog.querySelector('[data-testid="attachments"] video, [data-testid="pollCreator"], [data-testid="tweetTextarea_1"]')) return false;
    // Never accept a substring or silently replace extra draft text.
    const plain = value => value.replace(/\r\n?/g,'\n').trim();
    return plain(readEditableValue(editor)) === plain(expected);
  }

  async function fillComposerText(text, opts) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false };
    const o = opts || {};
    const autoPublish = o.autoPublish === true;
    const t = o.timings || {};
    const isReply = Boolean(o.replyToId);
    const strict = o.strict === true;
    if (strict && (o.inlineComposerEl || (autoPublish && typeof o.beforeSubmit !== 'function'))) {
      return { ok:false, reason:'confirmation_required' };
    }

    let editor = null;
    let publishScope = null;
    let isInline = false;

    if (o.replyToId) {
      if (o.inlineComposerEl && o.inlineComposerEl.isConnected) {
        editor = findInlineEditor(o.inlineComposerEl);
        if (!editor) {
          const trigger = o.inlineComposerEl.querySelector('[data-testid="tweetTextarea_0_label"], [role="textbox"], [data-testid="tweetTextarea_0"]')
            || [...o.inlineComposerEl.querySelectorAll('div, span')].find((el) => !el.closest('button, [role="button"]') && /发布你的回复|Post your reply/i.test(String(el.textContent || '')))
            || o.inlineComposerEl;
          try { trigger.click(); } catch {}
          editor = await waitFor(() => findInlineEditor(o.inlineComposerEl), t.editorTimeout != null ? t.editorTimeout : 2500);
        }
        if (editor) {
          publishScope = o.inlineComposerEl;
          isInline = true;
        }
      }
      if (!editor && o.replyButton && o.replyButton.isConnected) {
        try { o.replyButton.click(); } catch {}
        editor = await waitFor(composerEditor, t.editorTimeout != null ? t.editorTimeout : 6000);
      }
    } else {
      editor = await openComposer();
    }

    if (editor) {
      let textOk;
      if (strict) {
        if (!strictEditorReady(editor, '')) return {ok:false,reason:'editor_in_use'};
        insertText(editor, clean);
        textOk = await waitForStableEditorText(editor, clean, {
          timeout:t.textPasteTimeout ?? 1800, interval:t.textInterval, requiredMatches:t.textStableMatches,
        }) && strictEditorReady(editor, clean);
      } else textOk = await fillEditorText(editor, clean, t);
      if (!autoPublish) {
        if (textOk) return { ok: true };
      } else {
        if (!textOk) return { ok: false, partial: true, stage: 'text', reason: 'text_not_ready' };
        const settleMs = t.settleBeforeSendMs != null ? t.settleBeforeSendMs : 350;
        const buttonTimeout = t.buttonTimeout != null ? t.buttonTimeout : 8000;
        const buttonInterval = t.buttonInterval != null ? t.buttonInterval : 200;
        const confirmTimeout = t.confirmTimeout != null ? t.confirmTimeout : 12000;
        const confirmInterval = t.confirmInterval != null ? t.confirmInterval : 200;

        const beforeLinks = collectPostLinks();
        if (settleMs > 0) await sleep(settleMs);

        let sendButton = null;
        let readyCount = 0;
        const btnEnd = Date.now() + Math.max(0, buttonTimeout);
        while (true) {
          const cand = findSendButton(editor, publishScope, isReply);
          if (cand && !isButtonDisabled(cand)) {
            readyCount = sendButton === cand ? readyCount + 1 : 1;
            sendButton = cand;
            if (readyCount >= 2) break;
          } else {
            readyCount = 0;
            sendButton = cand;
          }
          if (Date.now() >= btnEnd) break;
          await sleep(Math.min(buttonInterval, Math.max(0, btnEnd - Date.now())));
        }

        if (!sendButton || isButtonDisabled(sendButton) || !editableContains(editor, clean)) {
          return {
            ok: false,
            partial: true,
            stage: 'publish_button',
            reason: !sendButton ? 'button_not_found' : 'button_disabled',
          };
        }

        let beforeNotices;
        if (strict) {
          const unchanged = () => strictEditorReady(editor, clean) && !isButtonDisabled(sendButton) &&
            sendButton.getAttribute('data-testid') === 'tweetButton' &&
            findSendButton(editor, publishScope, isReply) === sendButton;
          if (!unchanged()) return {ok:false, reason:'composer_changed'};
          let approved = false;
          try { approved = await o.beforeSubmit() === true; } catch { /* Missing approval stops submission. */ }
          if (!approved || !unchanged()) return {ok:false,reason:'submission_cancelled'};
          beforeNotices = new Map([...document.querySelectorAll(noticeSelector)].map(node =>
            [node, normalizeComparableText(node.textContent)]));
          for (const link of collectPostLinks()) beforeLinks.add(link);
        }
        try {
          sendButton.click();
        } catch {
          return { ok: false, partial: true, stage: 'click', reason: 'click_failed' };
        }

        const dialog = isInline ? publishScope : ((editor.closest && editor.closest('[role="dialog"]')) || null);
        const confirm = await waitForPublishConfirmation({
          editor,
          dialog,
          beforeLinks,
          strict,
          beforeNotices,
          text: clean,
          timeout: confirmTimeout,
          interval: confirmInterval,
        });
        if (confirm.status === 'published') {
          return { ok: true, published: true, publicUrl: confirm.publicUrl || null };
        }
        if (confirm.status === 'failed') {
          return { ok: false, partial: true, stage: 'confirm', reason: confirm.reason, detail: confirm.detail };
        }
        return { ok: false, needsCheck: true };
      }
    }

    if (strict) return {ok:false,reason:editor ? 'text_not_ready' : 'editor_unavailable'};
    const intentUrl = isReply
      ? `https://x.com/intent/post?in_reply_to=${encodeURIComponent(o.replyToId)}&text=${encodeURIComponent(clean)}`
      : (o.quoteUrl
        ? `https://x.com/intent/post?text=${encodeURIComponent(clean)}&url=${encodeURIComponent(o.quoteUrl)}`
        : `https://x.com/intent/post?text=${encodeURIComponent(clean)}`);
    window.open(intentUrl, '_blank', 'noopener');
    return { ok: false, intent: true };
  }

  async function postToX(blob, text, opts) {
    const o = opts || {};
    const autoPublish = o.autoPublish === true;
    const onStatus = typeof o.onStatus === 'function' ? o.onStatus : () => {};
    const isCancelled = typeof o.isCancelled === 'function' ? o.isCancelled : () => false;
    const t = o.timings || {};
    const mediaTimeout = t.mediaTimeout != null ? t.mediaTimeout : 12000;
    const settleBeforeSendMs = t.settleBeforeSendMs != null ? t.settleBeforeSendMs : 1200;
    const buttonTimeout = t.buttonTimeout != null ? t.buttonTimeout : 20000;
    const buttonInterval = t.buttonInterval != null ? t.buttonInterval : 250;
    const confirmTimeout = t.confirmTimeout != null ? t.confirmTimeout : 18000;
    const confirmInterval = t.confirmInterval != null ? t.confirmInterval : 250;

    const preExistingEditor = composerEditor();
    if (autoPublish && preExistingEditor) {
      const existingNorm = normalizeComparableText(readEditableValue(preExistingEditor));
      const targetNorm = normalizeComparableText(text);
      const existingRoot = composerRoot(preExistingEditor);
      if ((existingNorm && existingNorm !== targetNorm) || hasAttachmentPreview(existingRoot)) {
        return { ok: false, blocked: true, reason: 'composer_occupied' };
      }
    }

    const file = new File([blob], `x-growth-studio-card-${Date.now()}.png`, { type: 'image/png' });
    const editor = preExistingEditor || (await openComposer());
    if (editor) {
      const dialog = composerRoot(editor);
      const textOk = await fillEditorText(editor, text, t);
      if (isCancelled()) return { ok: false, cancelled: true };
      if (autoPublish && !textOk) {
        return { ok: false, partial: true, stage: 'text', textOk: false, attached: false };
      }

      let attached = false;
      if (attachImage(dialog, file)) {
        const mediaEnd = Date.now() + Math.max(0, mediaTimeout);
        while (true) {
          if (isCancelled()) return { ok: false, cancelled: true };
          if (findUploadErrorNotice()) {
            attached = false;
            break;
          }
          if (hasAttachmentPreview(dialog)) {
            attached = true;
            break;
          }
          if (Date.now() >= mediaEnd) break;
          await sleep(120);
        }
      }

      if (!autoPublish) {
        if (attached && textOk) return { ok: true };
        return { ok: false, partial: true, attached: !!attached, textOk };
      }

      if (!attached) {
        return {
          ok: false,
          partial: true,
          stage: 'media',
          reason: findUploadErrorNotice() ? 'upload_failed' : 'media_timeout',
          textOk: true,
          attached: false,
        };
      }

      if (isCancelled()) return { ok: false, cancelled: true };
      onStatus('waiting_publish_button');
      const beforeLinks = collectPostLinks();
      if (settleBeforeSendMs > 0) await sleep(settleBeforeSendMs);
      if (isCancelled()) return { ok: false, cancelled: true };

      let sendButton = null;
      let everFoundButton = false;
      let readyCount = 0;
      const btnEnd = Date.now() + Math.max(0, buttonTimeout);
      while (true) {
        if (isCancelled()) return { ok: false, cancelled: true };
        if (findUploadErrorNotice()) {
          return { ok: false, partial: true, stage: 'media', reason: 'upload_failed', textOk: true, attached: false };
        }
        const candidate = findSendButton(editor);
        if (candidate) everFoundButton = true;
        if (candidate && !isButtonDisabled(candidate) && !hasUploadProgress(dialog)) {
          readyCount = sendButton === candidate ? readyCount + 1 : 1;
          sendButton = candidate;
          if (readyCount >= 2) break;
        } else {
          readyCount = 0;
          sendButton = candidate;
        }
        if (Date.now() >= btnEnd) break;
        await sleep(Math.min(buttonInterval, Math.max(0, btnEnd - Date.now())));
      }

      if (!sendButton && !everFoundButton) {
        return { ok: false, partial: true, stage: 'publish_button', reason: 'button_not_found' };
      }
      if (!sendButton || isButtonDisabled(sendButton) || hasUploadProgress(dialog)) {
        return { ok: false, partial: true, stage: 'publish_button', reason: 'button_disabled' };
      }

      if (
        isCancelled() ||
        !editableContains(editor, text) ||
        !hasAttachmentPreview(dialog) ||
        findUploadErrorNotice() ||
        isButtonDisabled(sendButton)
      ) {
        return { ok: false, partial: true, stage: 'precheck', reason: 'state_changed' };
      }

      onStatus('submitting');
      try {
        sendButton.click();
      } catch (e) {
        return { ok: false, partial: true, stage: 'click', reason: 'click_failed' };
      }

      const confirmation = await waitForPublishConfirmation({
        editor,
        dialog: editor.closest ? editor.closest('[role="dialog"]') : null,
        beforeLinks,
        text,
        timeout: confirmTimeout,
        interval: confirmInterval,
        isCancelled,
      });

      if (confirmation.status === 'published') {
        return {
          ok: true,
          published: true,
          publicUrl: confirmation.publicUrl || null,
          evidence: confirmation.evidence,
        };
      }
      if (confirmation.status === 'failed') {
        const dialogEl = editor.closest ? editor.closest('[role="dialog"]') : null;
        return {
          ok: false,
          published: false,
          publishFailed: true,
          detail: confirmation.detail || '',
          composerClosed: !dialogEl || !dialogEl.isConnected || !isVisibleElement(dialogEl),
        };
      }
      return {
        ok: false,
        published: false,
        needsCheck: true,
        composerClosed: Boolean(confirmation.composerClosed),
      };
    }
    // 找不到发帖框：复制图片到剪贴板，并打开带文案的发帖页
    let copied = false;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    } catch (e) { /* 剪贴板不可用时只带文案 */ }
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    return { ok: false, intent: true, copied, autoPublish };
  }

  /* ---------- 弹窗 ---------- */

  const CSS = `
:host { all: initial; }
.bd { position: fixed; inset: 0; z-index: 2147483600; display: flex; align-items: center; justify-content: center;
  background: rgba(15, 20, 25, .58); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px);
  font: 14px/1.4 ${FONT}; color: #0f1419; animation: fade .18s ease; }
@keyframes fade { from { opacity: 0; } }
@keyframes pop { from { opacity: 0; transform: translateY(10px) scale(.98); } }
.dlg { width: min(820px, calc(100vw - 32px)); max-height: calc(100vh - 32px); display: flex; flex-direction: column; gap: 12px;
  background: #fff; border-radius: 22px; padding: 16px; box-sizing: border-box; box-shadow: 0 24px 60px rgba(0,0,0,.3); animation: pop .2s ease; }
.dk .dlg { background: #16181c; color: #e7e9ea; }
.hd { display: flex; align-items: center; justify-content: space-between; }
.tt { font-weight: 800; font-size: 16px; }
.x { width: 32px; height: 32px; border-radius: 50%; border: 0; background: transparent; color: inherit; font-size: 18px; cursor: pointer; }
.x:hover { background: rgba(15,20,25,.08); }
.dk .x:hover { background: rgba(255,255,255,.1); }
@keyframes ld-glow { from { background-position: 0% 50%; } to { background-position: 100% 50%; } }
@keyframes ld-spin { to { transform: rotate(360deg); } }
.main { flex: 1; min-height: 0; display: flex; gap: 16px; align-items: stretch; }
.pv { flex: 1; min-width: 0; min-height: 0; display: flex; justify-content: center; align-items: center; background: #eef1f3; border-radius: 16px; padding: 10px; box-sizing: border-box; overflow: hidden; }
.dk .pv { background: #202327; }
.pv-stage { position: relative; width: min(100%, calc((100vh - 176px) * var(--poster-w, 1080) / var(--poster-h, 1478))); aspect-ratio: var(--poster-w, 1080) / var(--poster-h, 1478); max-height: calc(100vh - 176px); border-radius: 12px; overflow: hidden; box-shadow: 0 4px 16px rgba(15,20,25,.08); }
.dk .pv-stage { box-shadow: 0 6px 22px rgba(0,0,0,.35); }
.pv img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: contain; border-radius: 12px; opacity: 0; transition: opacity .24s ease; }
.pv img.ready { opacity: 1; }
.ld { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; border-radius: 12px; background: #16181c; color: #8b98a5; font-size: 13px; box-sizing: border-box; transition: opacity .24s ease; }
.ld.out { opacity: 0; pointer-events: none; }
.ld-waves { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 0; }
.ld-edge-blur { position: absolute; inset: 0; filter: blur(10px); opacity: .9; pointer-events: none; z-index: 1; }
.ld-edge { box-sizing: border-box; position: absolute; inset: 0; padding: 6px; border-radius: 12px; background: linear-gradient(115deg,#bc82f3,#f5b9ea,#8d9fff,#ff6778,#ffba71,#c686ff,#bc82f3); background-size: 300% 300%; -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; animation: ld-glow 4.5s linear infinite alternate; pointer-events: none; z-index: 1; }
.ld-edge-crisp { padding: 2px; opacity: .92; }
.ld-copy { position: relative; z-index: 2; display: inline-flex; align-items: center; gap: 8px; padding: 9px 15px; border-radius: 999px; background: rgba(22,24,28,.88); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 6px 20px rgba(0,0,0,.35); color: #e7e9ea; font: 600 12px/1.3 ${FONT}; }
.ld-spin { width: 14px; height: 14px; flex: none; border-radius: 50%; border: 2px solid rgba(29,155,240,.22); border-top-color: #1d9bf0; animation: ld-spin .8s linear infinite; box-sizing: border-box; }
@media (prefers-reduced-motion: reduce) { .ld-edge, .ld-spin { animation: none; } }
.side { width: 344px; flex: none; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.side-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.side-tt { font-size: 13px; font-weight: 700; color: #536471; }
.dk .side-tt { color: #8b98a5; }
.cp-btn { position: absolute; right: 10px; bottom: 10px; z-index: 2; border: 1px solid rgba(29,155,240,.28); background: rgba(255,255,255,.92); color: #1d9bf0; font: 600 12px/1.2 ${FONT}; cursor: pointer; padding: 5px 10px; border-radius: 10px; backdrop-filter: blur(6px); box-shadow: 0 2px 8px rgba(15,20,25,.08); transition: color .15s, background .15s, border-color .15s, transform .1s; }
.dk .cp-btn { background: rgba(22,24,28,.88); border-color: rgba(29,155,240,.34); box-shadow: 0 2px 10px rgba(0,0,0,.32); }
.cp-btn:hover { background: rgba(29,155,240,.12); border-color: rgba(29,155,240,.55); }
.dk .cp-btn:hover { background: rgba(29,155,240,.2); border-color: rgba(29,155,240,.6); }
.cp-btn:active { transform: scale(.97); }
.cp-btn.ok { color: #00a36c; border-color: rgba(0,186,124,.4); background: rgba(0,186,124,.14); }
.cp-btn.err { color: #c77700; border-color: rgba(199,119,0,.4); background: rgba(199,119,0,.14); }
.tpls { display: flex; flex-wrap: nowrap; gap: 6px; padding: 9px 2px 4px; overflow-x: auto; scroll-snap-type: x proximity; scrollbar-width: none; }
.tpls::-webkit-scrollbar { display: none; }
.tpl { position: relative; flex: 0 0 76px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px; min-width: 0;
  scroll-snap-align: start; border: 1px solid #cfd9de; background: #fff; color: #0f1419; border-radius: 14px;
  padding: 8px 4px 7px; font: 600 11px/1.25 ${FONT}; text-align: center; cursor: pointer;
  transition: border-color .15s, background .15s, color .15s, transform .12s; }
.tpl:hover { background: #f7f9f9; }
.tpl:active { transform: scale(.97); }
.tpl.on { border-color: #1d9bf0; background: rgba(29,155,240,.1); color: #1d9bf0; font-weight: 700; }
.tpl-rec { position: absolute; top: -7px; right: 2px; padding: 1.5px 5px; border-radius: 999px;
  background: #1d9bf0; color: #fff; font: 700 9px/1.25 ${FONT}; white-space: nowrap;
  box-shadow: 0 2px 6px rgba(29,155,240,.28); pointer-events: none; }
.tpl-ic { width: 38px; height: 38px; object-fit: contain; display: block; pointer-events: none; transition: transform .15s ease; }
.tpl:hover .tpl-ic { transform: translateY(-1px) scale(1.05); }
.tpl.on .tpl-ic { transform: translateY(-1px) scale(1.08); }
.tpl-lb { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dk .tpl { border-color: #2f3336; background: #202327; color: #e7e9ea; }
.dk .tpl:hover { background: #2a2e33; }
.dk .tpl.on { border-color: #1d9bf0; background: rgba(29,155,240,.18); color: #5bc0ff; }
.bubble { position: relative; flex: 1; min-height: 150px; display: flex; flex-direction: column;
  margin-top: 4px; border-radius: 16px; border: 1px solid #e6ecf0; background: #f7f9f9;
  transition: border-color .15s, background .15s; }
.bubble:focus-within { border-color: #1d9bf0; background: #fff; }
.dk .bubble { background: #202327; border-color: #2f3336; }
.dk .bubble:focus-within { border-color: #1d9bf0; background: #16181c; }
.tail { position: absolute; top: -7px; left: var(--tail, 40px);
  width: 12px; height: 12px; margin-left: -6px;
  background: inherit; border-top: 1px solid; border-left: 1px solid; border-color: inherit;
  border-top-left-radius: 3px; transform: rotate(45deg);
  transition: opacity .15s, background .15s, border-color .15s;
  pointer-events: none; }
.tail.slide { transition: left .22s cubic-bezier(.34, 1.35, .64, 1), opacity .15s, background .15s, border-color .15s; }
.txt { position: relative; z-index: 1; flex: 1; width: 100%; height: 100%; min-height: 150px;
  box-sizing: border-box; resize: none; border: 0; background: transparent;
  color: #0f1419; padding: 13px 14px 44px 13px; font: 400 13px/1.55 ${FONT}; outline: none; }
.txt::-webkit-scrollbar { width: 6px; }
.txt::-webkit-scrollbar-track { background: transparent; }
.txt::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.txt.xp-scrolling::-webkit-scrollbar-thumb { background: rgba(83,100,113,.26); }
.txt::-webkit-scrollbar-thumb:hover { background: rgba(83,100,113,.42); }
.txt::-webkit-scrollbar-thumb:active { background: rgba(83,100,113,.54); }
.dk .txt { color: #e7e9ea; }
.dk .txt.xp-scrolling::-webkit-scrollbar-thumb { background: rgba(139,152,165,.32); }
.dk .txt::-webkit-scrollbar-thumb:hover { background: rgba(139,152,165,.48); }
.dk .txt::-webkit-scrollbar-thumb:active { background: rgba(139,152,165,.6); }
@media (max-width: 680px) {
  .dlg { width: min(460px, calc(100vw - 32px)); overflow: hidden; }
  .hd { flex: none; }
  .main { flex-direction: column; gap: 12px; overflow-y: auto; overscroll-behavior-y: contain; padding-right: 10px; }
  .main::-webkit-scrollbar { width: 6px; }
  .main::-webkit-scrollbar-track { background: transparent; }
  .main::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
  .main.xp-scrolling::-webkit-scrollbar-thumb { background: rgba(83,100,113,.26); }
  .main::-webkit-scrollbar-thumb:hover { background: rgba(83,100,113,.42); }
  .main::-webkit-scrollbar-thumb:active { background: rgba(83,100,113,.54); }
  .dk .main.xp-scrolling::-webkit-scrollbar-thumb { background: rgba(139,152,165,.32); }
  .dk .main::-webkit-scrollbar-thumb:hover { background: rgba(139,152,165,.48); }
  .dk .main::-webkit-scrollbar-thumb:active { background: rgba(139,152,165,.6); }
  .pv { flex: none; }
  .pv-stage { width: min(100%, calc(320px * var(--poster-w, 1080) / var(--poster-h, 1478))); max-height: 320px; }
  .side { width: 100%; }
  .tpl { padding: 7px 3px 6px; }
  .tpl-ic { width: 32px; height: 32px; }
  .bubble, .txt { min-height: 120px; }
  .ft { flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
  .ft { flex: none; padding-top: 10px; border-top: 1px solid #eff3f4; }
  .dk .ft { border-top-color: #2f3336; }
  .msg { flex: 1 0 100%; }
}
.ft { display: flex; align-items: center; gap: 10px; }
.msg { flex: 1; font-size: 12px; color: #536471; min-height: 16px; }
.msg.ok { color: #00a36c; } .msg.err { color: #c77700; }
button.b { height: 40px; padding: 0 16px; border-radius: 20px; font: 700 14px ${FONT}; cursor: pointer; display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; flex: none;
  border: 1px solid #cfd9de; background: #fff; color: #0f1419; transition: background .15s, transform .1s, opacity .22s ease; }
.dk button.b { background: transparent; color: #e7e9ea; border-color: #536471; }
button.b:hover { background: #f2f4f5; } .dk button.b:hover { background: rgba(255,255,255,.08); }
button.b:active { transform: scale(.97); }
button.b.pri { background: #1d9bf0; border-color: #1d9bf0; color: #fff; padding: 0 20px; box-shadow: 0 6px 16px rgba(29,155,240,.35); }
button.b.pri:hover { background: #1a8cd8; }
button.b:disabled { opacity: .55; cursor: default; }
@keyframes spin { to { transform: rotate(360deg); } }
button.b[hidden] { display: none; }
button.b.loading { opacity: .88; cursor: progress; }
.spin { width: 15px; height: 15px; border-radius: 50%; border: 2px solid rgba(255,255,255,.38); border-top-color: #fff; animation: spin .75s linear infinite; box-sizing: border-box; flex: none; }
.b:not(.pri) .spin { border-color: rgba(15,20,25,.2); border-top-color: currentColor; }
.dk .b:not(.pri) .spin { border-color: rgba(255,255,255,.24); border-top-color: currentColor; }
`;
  const IC_DL = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>';
  const IC_X = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z"/></svg>';

  let hostEl = null;
  let prevOverflow = null;
  let stopLoadingWaves = null;
  let stopAutoHideScrollbars = null;
  let activeOnClose = null;
  let activeOnPosted = null;

  function bindAutoHideScrollbars(root, delayMs = 1100) {
    if (!root || typeof root.addEventListener !== 'function') return () => {};
    const timers = new Map();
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
    const onScroll = (ev) => {
      const el = ev && ev.target;
      if (el && el.nodeType === 1) reveal(el);
    };
    const onWheel = (ev) => {
      let cur = ev && ev.target;
      while (cur && cur.nodeType === 1) {
        if (cur.matches && cur.matches('.txt, .main')) {
          if (cur.scrollHeight > cur.clientHeight + 1 || cur.scrollWidth > cur.clientWidth + 1) {
            reveal(cur);
            return;
          }
        }
        cur = cur.parentElement;
      }
    };
    root.addEventListener('scroll', onScroll, true);
    root.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      root.removeEventListener('scroll', onScroll, true);
      root.removeEventListener('wheel', onWheel);
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
    };
  }

  function startLoadingWaves(container, dark) {
    if (!container) return () => {};
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return () => {};
    canvas.className = 'ld-waves';
    canvas.setAttribute('aria-hidden', 'true');
    container.prepend(canvas);

    const motion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let lastDraw = -Infinity;
    let active = true;

    function drawFrame(time) {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, Math.round(container.clientWidth || rect.width || 400));
      const height = Math.max(1, Math.round(container.clientHeight || rect.height || 540));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      const step = Math.max(8, Math.ceil(Math.sqrt((width * height) / 3600)));
      const t = time / 1000;
      const dotColor = dark ? '#ffffff' : '#1d9bf0';
      const haloBase = dark ? 0.035 : 0.04;
      const haloGain = dark ? 0.13 : 0.12;
      const dotBase = dark ? 0.12 : 0.08;
      const dotGain = dark ? 0.65 : 0.38;
      for (let y = step / 2; y < height; y += step) {
        const v = y / height;
        for (let x = step / 2; x < width; x += step) {
          const u = x / width;
          const flow = Math.sin(u * 9 + v * 5 - t * 0.8) + 0.55 * Math.sin(v * 13 - u * 4 + t * 0.55);
          const ripple = Math.sin(Math.hypot(u - 0.35, v - 0.45) * 24 - t * 1.65 + flow);
          const intensity = 0.1 + 0.9 * Math.pow((ripple + 1) / 2, 3);
          const size = 1.1 + intensity * 1.3;
          ctx.fillStyle = '#6184c4';
          ctx.globalAlpha = haloBase + intensity * haloGain;
          ctx.fillRect(x - (size + 1) / 2, y - (size + 1) / 2, size + 1, size + 1);
          ctx.fillStyle = dotColor;
          ctx.globalAlpha = dotBase + intensity * dotGain;
          ctx.fillRect(x - size / 2, y - size / 2, size, size);
        }
      }
      ctx.globalAlpha = 1;
    }

    function tick(time) {
      if (!active) return;
      if (time - lastDraw >= 50) {
        drawFrame(time);
        lastDraw = time;
      }
      frame = window.requestAnimationFrame(tick);
    }

    function sync() {
      window.cancelAnimationFrame(frame);
      if (!active || document.hidden) return;
      lastDraw = -Infinity;
      if (motion && motion.matches) drawFrame(0);
      else frame = window.requestAnimationFrame(tick);
    }

    document.addEventListener('visibilitychange', sync);
    if (motion && motion.addEventListener) motion.addEventListener('change', sync);
    window.addEventListener('resize', sync);
    sync();

    return () => {
      active = false;
      window.cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', sync);
      if (motion && motion.removeEventListener) motion.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
      if (canvas.parentNode) canvas.remove();
    };
  }

  function close() {
    if (stopLoadingWaves) {
      stopLoadingWaves();
      stopLoadingWaves = null;
    }
    if (stopAutoHideScrollbars) {
      stopAutoHideScrollbars();
      stopAutoHideScrollbars = null;
    }
    const onCloseCb = activeOnClose;
    activeOnClose = null;
    activeOnPosted = null;
    if (!hostEl) return;
    const img = hostEl.shadowRoot.querySelector('.pv img');
    if (img && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    hostEl.remove();
    hostEl = null;
    if (prevOverflow) {
      document.documentElement.style.overflow = prevOverflow.html;
      document.body.style.overflow = prevOverflow.body;
      prevOverflow = null;
    }
    window.removeEventListener('keydown', onKey, true);
    if (typeof onCloseCb === 'function') onCloseCb();
  }
  function onKey(ev) {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      close();
    }
  }

  async function open(m, opts) {
    close();
    const d = opts && opts.exposure ? collectExposure(m, opts.exposure) : collect(m);
    const pm = posterMetrics(d);
    activeOnClose = opts && typeof opts.onClose === 'function' ? opts.onClose : null;
    activeOnPosted = opts && typeof opts.onPosted === 'function' ? opts.onPosted : null;
    const dialogTitle = d.cardType === 'exposure'
      ? (d.scope === 'today' ? L('分享今日曝光明细', "Share today's views card") : L('分享近 7 天曝光明细', 'Share 7-day views card'))
      : L('分享我的数据卡片', 'Share your stats card');
    const lastUsedId = opts && opts.lastTemplateId !== undefined ? opts.lastTemplateId : await loadLastTemplateId();
    const templates = orderTemplates(postTemplates(d), lastUsedId);
    let activeId = templates[0].id;
    hostEl = document.createElement('div');
    hostEl.id = 'xguru-share';
    hostEl.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483600;';
    const sh = hostEl.attachShadow({ mode: 'open' });
    sh.innerHTML = `<style>${CSS}</style>
      <div class="bd${opts && opts.dark ? ' dk' : ''}" data-close="1">
        <div class="dlg" role="dialog" aria-modal="true" aria-label="${dialogTitle}">
          <div class="hd"><span class="tt">${dialogTitle}</span><button class="x" data-close="1" aria-label="${L('关闭', 'Close')}">✕</button></div>
          <div class="main">
            <div class="pv" style="--poster-w:${pm.width};--poster-h:${pm.height}">
              <div class="pv-stage">
                <div class="ld">
                  <div class="ld-edge-blur" aria-hidden="true"><div class="ld-edge"></div></div>
                  <div class="ld-edge ld-edge-crisp" aria-hidden="true"></div>
                  <div class="ld-copy"><span class="ld-spin" aria-hidden="true"></span><span>${L('正在生成卡片…', 'Generating card…')}</span></div>
                </div>
              </div>
            </div>
            <div class="side">
              <div class="side-hd">
                <span class="side-tt">${L('发帖文案模板', 'Post copy template')}</span>
              </div>
              <div class="tpls" role="group" aria-label="${L('选择分享文案模板', 'Choose share copy template')}">
                ${templates.map((t, i) => `<button type="button" class="tpl${i === 0 ? ' on' : ''}" data-tpl="${t.id}" aria-pressed="${i === 0 ? 'true' : 'false'}">${t.recent ? `<span class="tpl-rec">${L('最近使用', 'Recent')}</span>` : ''}${t.icon ? `<img class="tpl-ic" src="${t.icon}" alt="" aria-hidden="true">` : ''}<span class="tpl-lb">${t.label}</span></button>`).join('')}
              </div>
              <div class="bubble">
                <span class="tail" aria-hidden="true"></span>
                <textarea class="txt" aria-label="${L('分享文案内容', 'Share post text')}"></textarea>
                <button type="button" class="cp-btn" data-act="copy-text">${L('复制文案', 'Copy text')}</button>
              </div>
            </div>
          </div>
          <div class="ft">
            <span class="msg"></span>
            <button class="b" data-act="save" disabled>${IC_DL}${L('保存到本地', 'Save image')}</button>
            <button class="b" data-act="fill" disabled>${IC_X}${L('填入到 X', 'Fill in X')}</button>
            <button class="b pri" data-act="post" disabled>${IC_X}${L('一键 X 发布', '1-Click Post')}</button>
          </div>
        </div>
      </div>`;
    document.documentElement.appendChild(hostEl);
    stopLoadingWaves = startLoadingWaves(sh.querySelector('.ld'), true);
    stopAutoHideScrollbars = bindAutoHideScrollbars(sh);
    prevOverflow = { html: document.documentElement.style.overflow, body: document.body ? document.body.style.overflow : '' };
    document.documentElement.style.overflow = 'hidden';
    if (document.body) document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey, true);

    const tplsEl = sh.querySelector('.tpls');
    const bubbleEl = sh.querySelector('.bubble');
    const tailEl = sh.querySelector('.tail');
    const updateTail = (animate) => {
      const activeBtn = sh.querySelector('.tpl.on');
      if (!activeBtn) return;
      const aRect = activeBtn.getBoundingClientRect();
      const bRect = bubbleEl.getBoundingClientRect();
      if (!bRect.width) return;
      const centerX = aRect.left + aRect.width / 2 - bRect.left;
      tailEl.classList.toggle('slide', !!animate);
      if (centerX < 14 || centerX > bRect.width - 14) {
        tailEl.style.opacity = '0';
      } else {
        tailEl.style.opacity = '1';
        bubbleEl.style.setProperty('--tail', `${Math.round(centerX)}px`);
      }
    };
    requestAnimationFrame(() => updateTail(false));
    tplsEl.addEventListener('scroll', () => updateTail(false), { passive: true });
    tplsEl.addEventListener('wheel', (ev) => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
        ev.preventDefault();
        tplsEl.scrollLeft += ev.deltaY;
      }
    }, { passive: false });

    const txtEl = sh.querySelector('.txt');
    txtEl.value = templates[0].text;
    const stopXHotkeys = (ev) => {
      if (ev.key !== 'Escape') ev.stopPropagation();
    };
    txtEl.addEventListener('keydown', stopXHotkeys);
    txtEl.addEventListener('keypress', stopXHotkeys);
    txtEl.addEventListener('keyup', stopXHotkeys);

    const msg = sh.querySelector('.msg');
    const say = (t, cls) => { msg.textContent = t; msg.className = 'msg' + (cls ? ' ' + cls : ''); };
    sh.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-close]') && (ev.target.dataset.close || ev.target.closest('.x'))) close();
    });
    const copyBtn = sh.querySelector('[data-act="copy-text"]');
    let copyTimer = null;
    const resetCopyBtn = () => {
      if (copyTimer) { clearTimeout(copyTimer); copyTimer = null; }
      copyBtn.classList.remove('ok', 'err');
      copyBtn.textContent = L('复制文案', 'Copy text');
    };
    const flashCopyBtn = (label, cls) => {
      if (copyTimer) clearTimeout(copyTimer);
      copyBtn.classList.remove('ok', 'err');
      copyBtn.classList.add(cls);
      copyBtn.textContent = label;
      copyTimer = setTimeout(() => { if (hostEl) resetCopyBtn(); }, 1800);
    };

    sh.querySelectorAll('[data-tpl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = templates.findIndex((t) => t.id === btn.dataset.tpl);
        if (idx < 0) return;
        const hit = templates[idx];
        activeId = hit.id;
        sh.querySelectorAll('[data-tpl]').forEach((b) => {
          const on = b.dataset.tpl === activeId;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        updateTail(true);
        resetCopyBtn();
        txtEl.value = hit.text;
      });
    });
    copyBtn.addEventListener('click', async () => {
      const currentText = (txtEl.value || '').trim() || postText(d, activeId);
      try {
        await navigator.clipboard.writeText(currentText);
        flashCopyBtn(L('已复制 ✓', 'Copied ✓'), 'ok');
      } catch (e) {
        flashCopyBtn(L('复制失败', 'Copy failed'), 'err');
      }
    });

    let blob;
    try {
      blob = await draw(d);
    } catch (e) {
      if (stopLoadingWaves) {
        stopLoadingWaves();
        stopLoadingWaves = null;
      }
      say(L('生成失败，请稍后重试', 'Could not generate the image'), 'err');
      return;
    }
    if (!hostEl) {
      if (stopLoadingWaves) {
        stopLoadingWaves();
        stopLoadingWaves = null;
      }
      return;
    }
    const url = URL.createObjectURL(blob);
    const stage = sh.querySelector('.pv-stage');
    const ld = stage && stage.querySelector('.ld');
    const img = document.createElement('img');
    img.alt = '';
    img.width = pm.width;
    img.height = pm.height;
    img.src = url;
    await img.decode().catch(() => {});
    if (!hostEl) {
      URL.revokeObjectURL(url);
      if (stopLoadingWaves) {
        stopLoadingWaves();
        stopLoadingWaves = null;
      }
      return;
    }
    if (stage) stage.appendChild(img);
    requestAnimationFrame(() => {
      if (!hostEl) return;
      img.classList.add('ready');
      if (ld) ld.classList.add('out');
      sh.querySelectorAll('button.b').forEach((b) => { b.disabled = false; });
      if (ld) {
        setTimeout(() => {
          if (stopLoadingWaves) {
            stopLoadingWaves();
            stopLoadingWaves = null;
          }
          if (ld.parentNode) ld.remove();
        }, 280);
      } else if (stopLoadingWaves) {
        stopLoadingWaves();
        stopLoadingWaves = null;
      }
    });

    const saveBtn = sh.querySelector('[data-act="save"]');
    const fillBtn = sh.querySelector('[data-act="fill"]');
    const postBtn = sh.querySelector('[data-act="post"]');
    let busy = null; // null | 'fill' | 'post' | 'published'
    let postLockedAfterNeedsCheck = false;
    const setBusy = (mode) => {
      busy = mode;
      const isBusy = Boolean(mode);
      saveBtn.disabled = isBusy;
      fillBtn.disabled = isBusy;
      postBtn.disabled = isBusy || postLockedAfterNeedsCheck;

      fillBtn.classList.toggle('loading', mode === 'fill');
      fillBtn.setAttribute('aria-busy', mode === 'fill' ? 'true' : 'false');
      fillBtn.innerHTML = mode === 'fill'
        ? `<span class="spin" aria-hidden="true"></span>${L('正在填入 X…', 'Filling X…')}`
        : `${IC_X}${L('填入到 X', 'Fill in X')}`;

      postBtn.classList.toggle('loading', mode === 'post');
      postBtn.setAttribute('aria-busy', mode === 'post' ? 'true' : 'false');
      if (mode === 'post') {
        postBtn.innerHTML = `<span class="spin" aria-hidden="true"></span>${L('正在发布…', 'Posting…')}`;
      } else if (mode === 'published') {
        postBtn.innerHTML = `${IC_X}${L('已发布 ✓', 'Posted ✓')}`;
      } else {
        postBtn.innerHTML = `${IC_X}${L('一键 X 发布', '1-Click Post')}`;
      }

      saveBtn.hidden = isBusy;
      fillBtn.hidden = mode === 'post' || mode === 'published';
      postBtn.hidden = mode === 'fill';
    };

    saveBtn.addEventListener('click', () => {
      if (busy) return;
      const a = document.createElement('a');
      const T = TZ();
      const ymd = d.tz && T && typeof T.dayKey === 'function'
        ? T.dayKey(Date.now(), d.tz).replace(/-/g, '')
        : (() => {
          const t = new Date();
          return `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;
        })();
      const prefix = d.cardType === 'exposure'
        ? (d.scope === 'today' ? L('X Growth Studio-今日曝光', 'X Growth Studio-today-views') : L('X Growth Studio-近7天曝光', 'X Growth Studio-7d-views'))
        : 'X Growth Studio';
      a.href = url;
      a.download = `${prefix}-${ymd}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      say(L('已保存到下载文件夹', 'Saved to your Downloads'), 'ok');
    });

    fillBtn.addEventListener('click', async () => {
      if (busy) return;
      setBusy('fill');
      saveLastTemplateId(activeId);
      say('');
      const currentText = (txtEl.value || '').trim() || postText(d, activeId);
      let r;
      try {
        r = await postToX(blob, currentText, { autoPublish: false });
      } catch (e) {
        if (!hostEl) return;
        setBusy(null);
        say(L('打开发帖框失败，请稍后重试', 'Could not open the X composer'), 'err');
        return;
      }
      if (!hostEl) return;
      if (r.ok || r.partial) {
        const onPostedCb = activeOnPosted;
        close();
        if (typeof onPostedCb === 'function') onPostedCb();
        return;
      }
      setBusy(null);
      if (r.intent) {
        say(
          r.copied
            ? L('已打开发帖页，图片已复制，按 ⌘V / Ctrl+V 粘贴即可', 'Composer opened. Image copied — paste it with ⌘V / Ctrl+V')
            : L('已打开发帖页，请手动添加图片', 'Composer opened. Please attach the image manually'),
          'err',
        );
      }
    });

    postBtn.addEventListener('click', async () => {
      if (busy || postLockedAfterNeedsCheck) return;
      setBusy('post');
      saveLastTemplateId(activeId);
      say(L('正在打开发帖框并填入图文…', 'Opening composer and attaching card…'));
      const currentText = (txtEl.value || '').trim() || postText(d, activeId);
      let r;
      try {
        r = await postToX(blob, currentText, {
          autoPublish: true,
          isCancelled: () => !hostEl,
          onStatus: (stage) => {
            if (!hostEl) return;
            if (stage === 'waiting_publish_button') {
              say(L('图文已填入，等待图片上传完成…', 'Card attached, waiting for upload…'));
            } else if (stage === 'submitting') {
              say(L('正在提交发布到 X…', 'Publishing to X…'));
            }
          },
        });
      } catch (e) {
        if (!hostEl) return;
        setBusy(null);
        say(L('一键发布失败，请改用「填入到 X」或稍后重试', '1-click post failed — try Fill in X or retry'), 'err');
        return;
      }
      if (!hostEl) return;
      if (r.ok && r.published) {
        setBusy('published');
        say(L('已一键发布到 X ✓', 'Posted to X ✓'), 'ok');
        const onPostedCb = activeOnPosted;
        setTimeout(() => {
          if (!hostEl) return;
          close();
          if (typeof onPostedCb === 'function') onPostedCb();
        }, 1200);
        return;
      }
      if (r.blocked && r.reason === 'composer_occupied') {
        setBusy(null);
        say(L('X 发帖框已有未发送内容，为避免覆盖请先处理后再试', 'X composer already has an unsent draft — clear or post it first'), 'err');
        return;
      }
      if (r.intent) {
        setBusy(null);
        say(
          r.copied
            ? L('当前页未找到发帖框，已打开发帖页并复制图片，请粘贴后发布', 'Opened compose page & copied image — paste and post manually')
            : L('当前页未找到发帖框，已打开发帖页，请手动添加图片并发布', 'Opened compose page — attach the image and post manually'),
          'err',
        );
        return;
      }
      if (r.needsCheck) {
        postLockedAfterNeedsCheck = true;
        setBusy(null);
        say(
          r.composerClosed
            ? L('已提交发布但未确认回执，请到个人主页核对是否已发出（避免重复发布）', 'Submitted, awaiting confirmation — check your profile before retrying')
            : L('已触发发布但未确认结果，请关闭弹窗检查 X 发帖框（避免重复发布）', 'Publish clicked, awaiting confirmation — close modal to check X composer'),
          'err',
        );
        return;
      }
      if (r.publishFailed) {
        setBusy(null);
        say(
          r.detail
            ? L(`X 返回发布失败：${r.detail}`, `X reported publish failure: ${r.detail}`)
            : L('X 返回发布失败，请检查发帖框后重试', 'X reported publish failure — check the composer and retry'),
          'err',
        );
        return;
      }
      if (r.partial) {
        setBusy(null);
        if (r.stage === 'text') {
          say(L('文案未能稳定写入 X 发帖框，已停止发布', 'Could not verify post text in X composer — stopped before posting'), 'err');
        } else if (r.stage === 'media') {
          say(
            r.reason === 'upload_failed'
              ? L('图片上传失败，已停止发布，可改用「填入到 X」', 'Image upload failed — stopped before posting; try Fill in X')
              : L('图片预览未就绪，已停止发布，可改用「填入到 X」', 'Image preview timed out — stopped before posting; try Fill in X'),
            'err',
          );
        } else if (r.stage === 'publish_button') {
          say(
            r.reason === 'button_disabled'
              ? L('X 发布按钮长时间不可用，已停止自动发布，可点击「填入到 X」检查', 'X Post button stayed disabled — stopped; click Fill in X to inspect')
              : L('未找到 X 发布按钮，已填入图文请改用「填入到 X」', 'X Post button not found — click Fill in X to review'),
            'err',
          );
        } else {
          say(L('发帖框状态变化，已停止发布，请检查或改用「填入到 X」', 'Composer state changed — stopped before posting; try Fill in X'), 'err');
        }
        return;
      }
      setBusy(null);
      say(L('未能完成一键发布，请稍后重试', 'Could not complete 1-click post — please retry'), 'err');
    });
  }

  const api = {
    open,
    fillComposerText,
    postToX,
    findSendButton,
    findFileInput,
    editableContains,
    normalizeComparableText,
    waitForPublishConfirmation,
    startLoadingWaves,
    postTemplates,
    orderTemplates,
    postText,
    collect,
    collectExposure,
    posterMetrics,
    draw,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { share: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
