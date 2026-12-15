/*
 * 估算：90 天达标进度、预计达标天数、近 7 天趋势、单价校准与收益预估、爆款榜。
 * daily: { 'yyyy-mm-dd': { imp, impV } }，impV = 认证用户带来的曝光。
 */
(function (root) {
  'use strict';

  const TZ = () => (root.XP && root.XP.tz) || (typeof require === 'function' ? require('./tz.js') : null);
  const DAY = 86400000;
  const HOUR = 3600000;
  const CYCLE = 14;
  /*
   * 计曝光截止：发放日（周五）前的周二，即发放日前 3 天（含当天）。
   * 例：12/18 发放 → 计 12/2–12/15 的曝光；12/4 发放 → 计 11/18–12/1。
   * 所以上期发放日前两天（12/2、12/3）以及发放日当天的曝光都算进下一期。
   */
  const CUTOFF_DAYS = 3;

  function toMs(d) {
    return Date.parse(d + 'T00:00:00Z');
  }
  function addDays(d, n) {
    return new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);
  }
  function diffDays(a, b) {
    return Math.round((toMs(b) - toMs(a)) / DAY);
  }

  function lastDay(daily) {
    const ks = Object.keys(daily || {}).sort();
    return ks.length ? ks[ks.length - 1] : null;
  }

  /** [from, to) 区间求和；covered = 有数据的天数 */
  function sumRange(daily, from, to, key) {
    let sum = 0;
    let covered = 0;
    const days = Math.max(0, diffDays(from, to));
    for (let i = 0; i < days; i++) {
      const v = daily[addDays(from, i)];
      if (Number.isFinite(v?.[key])) {
        sum += v[key] || 0;
        covered++;
      }
    }
    return { sum, covered, days };
  }

  /** 近 90 天认证曝光（截止到最新一天，含当天） */
  function rolling90(daily, key) {
    const end = lastDay(daily);
    if (!end) return null;
    const from = addDays(end, -89);
    const r = sumRange(daily, from, addDays(end, 1), key || 'impV');
    if (!r.covered) return null;
    return { value: r.sum, coveredDays: r.covered, from, to: end };
  }

  /** 最近 7 天与再往前 7 天对比 */
  function trend7(daily, key) {
    const end = lastDay(daily);
    if (!end) return null;
    const cur = sumRange(daily, addDays(end, -6), addDays(end, 1), key);
    if (!cur.covered) return null;
    const prev = sumRange(daily, addDays(end, -13), addDays(end, -6), key);
    return {
      sum: cur.sum,
      perDay: cur.covered ? cur.sum / cur.covered : 0,
      prev: prev.covered === 7 ? prev.sum : null,
      changePct: cur.covered === 7 && prev.covered === 7 && prev.sum > 0 ? (cur.sum - prev.sum) / prev.sum : null,
      to: end,
    };
  }

  /**
   * 预计几天后近 90 天认证曝光达到 target。
   * 未来每天按最近 7 天日均新增，同时扣掉滚出 90 天窗口的那天。
   * 返回 0 = 已达标；null = 180 天内达不到或数据不足。
   */
  function etaDays(daily, target) {
    const r = rolling90(daily, 'impV');
    const t = trend7(daily, 'impV');
    if (!r || !t) return null;
    if (r.value >= target) return { days: 0, rough: false };
    let value = r.value;
    const rough = r.coveredDays < 90;
    for (let i = 1; i <= 180; i++) {
      // 滚出窗口的那天：已有数据用实际值，未来的日子按预测值
      const dropDay = addDays(r.from, i - 1);
      const drop = dropDay > r.to ? t.perDay : daily[dropDay] ? daily[dropDay].impV || 0 : 0;
      value += t.perDay - drop;
      if (value >= target) return { days: i, rough };
    }
    return null;
  }

  function median(xs) {
    const s = xs.slice().sort((a, b) => a - b);
    const n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }

  /** 发放 P 对应的曝光区间 [from, to)：P-16 至 P-3（周二截止，含当天） */
  function cycleWindow(payDate) {
    const to = addDays(payDate, -CUTOFF_DAYS + 1);
    return { from: addDays(to, -CYCLE), to };
  }

  /** 截至 day 正在累计的那一期：{ from, to, payDate }，last 为最近一次发放日 */
  function currentWindow(lastPayDate, day) {
    let pay = addDays(lastPayDate, CYCLE);
    let w = cycleWindow(pay);
    for (let i = 0; i < 60 && day >= w.to; i++) {
      pay = addDays(pay, CYCLE);
      w = cycleWindow(pay);
    }
    return Object.assign(w, { payDate: pay });
  }

  /**
   * 用最近几期发放算"每千次蓝V曝光单价"（$/1K）：
   *   单价 = 这几期发放金额合计 ÷ 这几期对应的蓝V曝光合计 × 1000
   * 每期只认 P-16 至 P-3 的蓝V曝光。优先用 14 天都有数据的期（mode: 'exact'），
   * 都不完整时退而用至少 4 天有数据的期、按日均补全整期（mode: 'partial'）。
   * 区间 lo/hi 取各期单价的最低与最高（只有一期时上下浮动 25%）。
   */
  function calibrate(daily, payouts, maxPeriods) {
    const limit = maxPeriods || 3;
    function runPass(minCovered) {
      const samples = [];
      for (const p of payouts || []) {
        const w = cycleWindow(p.date);
        const r = sumRange(daily, w.from, w.to, 'impV');
        if (r.covered >= minCovered && r.sum > 0 && p.amount > 0) {
          const impV = r.covered === r.days ? r.sum : (r.sum * r.days) / r.covered;
          samples.push({
            date: p.date, amount: p.amount, from: w.from, to: w.to,
            impV, rawImpV: r.sum, covered: r.covered, days: r.days, rpm: (p.amount / impV) * 1000,
          });
        }
      }
      const recent = samples.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, limit);
      if (!recent.length) return { samples: [], rpm: null, mode: 'none' };
      const totalAmount = recent.reduce((t, x) => t + x.amount, 0);
      const totalImpV = recent.reduce((t, x) => t + x.impV, 0);
      const mid = (totalAmount / totalImpV) * 1000;
      const rpms = recent.map((x) => x.rpm);
      const rpm = recent.length >= 2
        ? { mid, lo: Math.min(...rpms), hi: Math.max(...rpms) }
        : { mid, lo: mid * 0.75, hi: mid * 1.25 };
      return { samples: recent, rpm, totalAmount, totalImpV, mode: minCovered === CYCLE ? 'exact' : 'partial' };
    }
    const exact = runPass(CYCLE);
    if (exact.rpm) return exact;
    const partial = runPass(4);
    if (partial.rpm) return partial;
    return exact;
  }

  /**
   * 统计单期已发放记录的对应曝光与折算单价：
   * - 区间固定为发放日前第 16 天至第 3 天（周二截止的 14 天）
   * - 至少覆盖 4 天且有正曝光与正金额时，推算每千次蓝V曝光、每百万总曝光及单次蓝V曝光收益
   */
  function payoutStats(daily, payout) {
    if (!payout || !payout.date) return null;
    const w = cycleWindow(payout.date);
    const rv = sumRange(daily || {}, w.from, w.to, 'impV');
    const rt = sumRange(daily || {}, w.from, w.to, 'imp');
    const days = rv.days || CYCLE;
    const covered = rv.covered;
    const partial = covered < days;
    const hasEnough = covered >= 4 && rv.sum > 0 && payout.amount > 0;
    const impV = hasEnough && partial ? (rv.sum * days) / covered : rv.sum;
    const hasTotal = rt.covered >= 4 && rt.sum > 0 && payout.amount > 0;
    const imp = hasTotal && rt.covered < days ? (rt.sum * days) / rt.covered : rt.sum;
    return {
      date: payout.date,
      amount: payout.amount,
      from: w.from,
      to: w.to,
      days,
      covered,
      partial,
      rawImpV: rv.sum,
      impV,
      rawImp: rt.sum,
      imp,
      hasRate: hasEnough,
      rpmV: hasEnough ? (payout.amount / impV) * 1000 : null,
      perViewV: hasEnough ? payout.amount / impV : null,
      viewsPerDollarV: hasEnough ? impV / payout.amount : null,
      per1MTotal: hasEnough && hasTotal ? (payout.amount / imp) * 1e6 : null,
    };
  }

  function estimateWindow(daily, w, rpm, fallbackPerDay, projectFull) {
    const r = sumRange(daily, w.from, w.to, 'impV');
    let usedImpV = r.sum;
    let projected = false;
    if (projectFull && r.covered < r.days) {
      const perDay = r.covered > 0 ? r.sum / r.covered : fallbackPerDay || 0;
      if (perDay > 0) {
        usedImpV = r.sum + (r.days - r.covered) * perDay;
        projected = true;
      }
    }
    const est = rpm && usedImpV > 0
      ? { mid: (usedImpV * rpm.mid) / 1000, lo: (usedImpV * rpm.lo) / 1000, hi: (usedImpV * rpm.hi) / 1000 }
      : null;
    const soFar = rpm && r.sum > 0 ? (r.sum * rpm.mid) / 1000 : null; // 只按已累计曝光算的金额
    const perDay = r.covered > 0 ? r.sum / r.covered : fallbackPerDay || 0;
    return { from: w.from, to: w.to, impV: r.sum, projectedImpV: projected ? Math.round(usedImpV) : r.sum, projected, perDay, covered: r.covered, days: r.days, est, soFar };
  }

  function historyFallbackEst(payouts) {
    const recent = (payouts || []).slice(0, 3).map((p) => p.amount).filter((n) => Number.isFinite(n) && n > 0);
    if (!recent.length) return null;
    const mid = median(recent);
    const lo = recent.length >= 2 ? Math.min(...recent) * 0.85 : mid * 0.75;
    const hi = recent.length >= 2 ? Math.max(...recent) * 1.15 : mid * 1.25;
    return { mid, lo, hi };
  }

  /**
   * 已加入奖励计划时的收益面板数据。
   * ocr: { total, nextPayoutDate, payouts }
   */
  function earnings(daily, ocr) {
    const payouts = (ocr.payouts || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    const last = payouts[0] || null;
    const next = ocr.nextPayoutDate || (last ? addDays(last.date, CYCLE) : null);
    const calib = calibrate(daily, payouts);
    const payoutStatsMap = {};
    for (const p of payouts) {
      const st = payoutStats(daily, p);
      if (st) payoutStatsMap[p.date] = st;
    }
    const t7 = trend7(daily, 'impV');
    const fallbackPerDay = t7 ? t7.perDay : 0;
    const out = { total: ocr.total, last, next, calib, payoutStats: payoutStatsMap, nextEst: null, accrual: null };
    if (!next) return out;
    out.nextEst = estimateWindow(daily, cycleWindow(next), calib.rpm, fallbackPerDay, true);
    if (!out.nextEst.est && payouts.length) {
      const hist = historyFallbackEst(payouts);
      if (hist) {
        out.nextEst.est = hist;
        out.nextEst.fromHistory = true;
        if (calib.mode === 'none') calib.mode = 'history';
      }
    }
    // 下次发放的截止日（周二）过后，新曝光开始累计到下下次发放；有数据才显示
    const afterNext = addDays(next, CYCLE);
    out.accrual = Object.assign(estimateWindow(daily, cycleWindow(afterNext), calib.rpm, 0, false), { payDate: afterNext });
    return out;
  }

  /* ---------- 爆款榜 ---------- */

  function rate(p) {
    return p.impressions > 0 && Number.isFinite(p.engagements) ? p.engagements / p.impressions : null;
  }

  /**
   * posts 中取 kind 类型、最近 rangeDays 天的 Top N。
   * sortBy: impressions | engagementRate | engagements
   */
  function topPosts(posts, opts) {
    const now = opts.now || Date.now();
    const since = now - opts.rangeDays * DAY;
    const pool = posts.filter((p) => p.kind === opts.kind && p.createdAt >= since);
    const key = opts.sortBy === 'engagementRate' ? rate : opts.sortBy === 'engagements' ? (p) => p.engagements : (p) => p.impressions;
    // 互动率排序时优先过滤掉曝光太少的帖子（避免 10 次曝光 3 个赞排第一），全部低于 1000 时逐级回退以免榜单误报为空
    let eligible = pool;
    if (opts.sortBy === 'engagementRate') {
      const high = pool.filter((p) => p.impressions >= 1000);
      if (high.length > 0) eligible = high;
      else {
        const nonZero = pool.filter((p) => p.impressions > 0);
        eligible = nonZero.length > 0 ? nonZero : pool;
      }
    }
    const top = eligible.slice().sort((a, b) => (key(b) ?? -1) - (key(a) ?? -1) || b.impressions - a.impressions).slice(0, opts.limit || 5);
    return { top, pool };
  }

  function hourBucket(ms, tz) {
    const T = TZ();
    const h = tz && T && typeof T.hourInTz === 'function' ? T.hourInTz(ms, tz) : new Date(ms).getHours();
    const start = Math.floor(h / 3) * 3;
    return `${String(start).padStart(2, '0')}:00–${String(start + 3).padStart(2, '0')}:00`;
  }

  /** 爆款公式解读：只陈述事实，最多 3 条 */
  function insights(top, pool, allPosts, rangeDays, now, lang, tz) {
    const en = lang === 'en';
    const out = [];
    if (top.length < 3) return out;
    const n = top.length;
    const rest = pool.filter((p) => !top.includes(p));

    const isArticle = top.every((p) => p.kind === 'article');
    const withMedia = top.filter((p) => p.media !== 'none').length;
    const video = top.filter((p) => p.media === 'video').length;
    const restMediaPct = rest.length ? rest.filter((p) => p.media !== 'none').length / rest.length : null;
    const all = (k) => (en ? (k === n ? `All ${n}` : `${k} of ${n}`) : k === n ? `${n} 篇都` : `${n} 篇里 ${k} 篇`);
    if (isArticle) {
      /* 文章自带封面卡片，图片维度没有区分度，跳过 */
    } else if (video >= Math.ceil(n / 2)) out.push(en ? `${all(video)} have video` : `${all(video)}带视频`);
    else if (withMedia >= Math.ceil(n * 0.6) && (restMediaPct == null || withMedia / n > restMediaPct + 0.15)) {
      out.push(en
        ? `${all(withMedia)} have images or video` + (restMediaPct != null ? ` (others ${Math.round(restMediaPct * 100)}%)` : '')
        : `${all(withMedia)}带图或视频` + (restMediaPct != null ? `（其余帖子 ${Math.round(restMediaPct * 100)}%）` : ''));
    } else if (withMedia <= Math.floor(n * 0.4)) out.push(en ? `${all(n - withMedia)} are text-only` : `${all(n - withMedia)}是纯文字`);

    const buckets = {};
    for (const p of top) buckets[hourBucket(p.createdAt, tz)] = (buckets[hourBucket(p.createdAt, tz)] || 0) + 1;
    const [bk, bc] = Object.entries(buckets).sort((a, b) => b[1] - a[1])[0];
    if (bc >= Math.ceil(n / 2)) out.push(en ? `${bc} posted at ${bk}` : `${bc} 篇发在 ${bk}`);

    const avgLen = Math.round(top.reduce((s, p) => s + [...p.text].length, 0) / n);
    const restLen = rest.length ? Math.round(rest.reduce((s, p) => s + [...p.text].length, 0) / rest.length) : null;
    if (avgLen > 0) {
      if (isArticle) {
        if (restLen != null && restLen > 0 && Math.abs(avgLen - restLen) / Math.max(restLen, 1) > 0.3) {
          out.push(en
            ? `avg ${avgLen}-char title, ${avgLen > restLen ? 'longer' : 'shorter'} than others (${restLen})`
            : `标题平均 ${avgLen} 字，比其余文章${avgLen > restLen ? '长' : '短'}（${restLen} 字）`);
        } else {
          out.push(en ? `avg ${avgLen}-char title` : `标题平均 ${avgLen} 字`);
        }
      } else if (restLen != null && Math.abs(avgLen - restLen) / Math.max(restLen, 1) > 0.3) {
        out.push(en
          ? `avg ${avgLen} chars, ${avgLen > restLen ? 'longer' : 'shorter'} than others (${restLen})`
          : `平均 ${avgLen} 字，比其余帖子${avgLen > restLen ? '长' : '短'}（${restLen} 字）`);
      } else {
        out.push(en ? `avg ${avgLen} chars` : `平均 ${avgLen} 字`);
      }
    }

    return out.slice(0, 3);
  }

  /** 回复在最近 rangeDays 天曝光中的占比（回复不计入奖励） */
  function replyShare(allPosts, rangeDays, now) {
    const since = (now || Date.now()) - rangeDays * DAY;
    const recent = allPosts.filter((p) => p.createdAt >= since);
    const total = recent.reduce((s, p) => s + p.impressions, 0);
    const rep = recent.filter((p) => p.kind === 'reply').reduce((s, p) => s + p.impressions, 0);
    return total ? rep / total : 0;
  }

  function isoUtcDay(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function resolveZone(tz) {
    const T = TZ();
    if (tz && T && typeof T.isValidTimezone === 'function' && T.isValidTimezone(tz)) return tz.trim();
    return 'UTC';
  }

  function tzDayKey(ms, zone) {
    const T = TZ();
    if (zone && zone !== 'UTC' && T && typeof T.dayKey === 'function') return T.dayKey(ms, zone);
    return isoUtcDay(ms);
  }

  function tzDayStartMs(ymd, zone) {
    const T = TZ();
    if (zone && zone !== 'UTC' && T && typeof T.dayStartMs === 'function') return T.dayStartMs(ymd, zone);
    return Date.parse(ymd + 'T00:00:00Z');
  }

  function tzUtcOffsetMinutes(ms, zone) {
    const T = TZ();
    if (zone && zone !== 'UTC' && T && typeof T.utcOffsetMinutes === 'function') return T.utcOffsetMinutes(ms, zone);
    return 0;
  }

  /**
   * 汇总指定统计时区下的「今日实时曝光」与逐小时 / 本地追踪曲线：
   * 1. 若有细粒度逐小时回填（hourly_backfill / backfillHourly），直接按目标时区当日 [00:00, 24:00) 求和与补零；
   * 2. 若官方只给 00:00Z 整日汇总（无逐小时点），且目标时区相对 UTC 存在偏移，
   *    通过跨 UTC 日的 todayTrace 线性插值扣除今日 00:00 之前属于昨天的曝光，再叠加后段 UTC 日新增。
   */
  function aggregateTodayLive(acct, daily, now, tz) {
    const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const zone = resolveZone(tz);
    const todayDay = tzDayKey(ts, zone);
    const prevDay = addDays(todayDay, -1);
    const dayStartMs = tzDayStartMs(todayDay, zone);
    const dayEndMs = tzDayStartMs(addDays(todayDay, 1), zone);
    const prevStartMs = tzDayStartMs(prevDay, zone);
    const recent = (acct && acct.recent && typeof acct.recent === 'object') ? acct.recent : {};
    const recentHourly = (acct && acct.recentHourly && typeof acct.recentHourly === 'object') ? acct.recentHourly : {};
    const backfillHourly = (acct && Array.isArray(acct.backfillHourly)) ? acct.backfillHourly : [];
    const traceMap = (acct && acct.todayTrace && typeof acct.todayTrace === 'object') ? acct.todayTrace : {};
    const dailyMap = daily && typeof daily === 'object' ? daily : {};

    const hourlyByTs = new Map();
    const recentHourlyDays = new Set();
    for (const d of Object.keys(recentHourly)) {
      recentHourlyDays.add(d);
      const arr = Array.isArray(recentHourly[d]) ? recentHourly[d] : [];
      for (const pt of arr) {
        if (pt && Number.isFinite(pt.ts)) {
          hourlyByTs.set(pt.ts, Math.max(0, Number(pt.imp) || 0));
        }
      }
    }
    for (const pt of backfillHourly) {
      if (!pt || !Number.isFinite(pt.ts)) continue;
      const uDay = isoUtcDay(pt.ts);
      if (recentHourlyDays.has(uDay) && hourlyByTs.has(pt.ts)) continue;
      if (!recentHourlyDays.has(uDay)) {
        hourlyByTs.set(pt.ts, Math.max(0, Number(pt.imp) || 0));
      }
    }

    const allHourly = [...hourlyByTs.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([hTs, imp]) => ({ ts: hTs, imp }));
    const hasGranularHourly = allHourly.some((pt) => (pt.ts % DAY) !== 0);
    const hasRecent = Object.keys(recent).some((d) => recent[d] != null);

    if (!hasRecent && !allHourly.length) {
      return { today: null, todayHourly: [], todayTrace: [] };
    }

    const clampMonotonicTrace = (arr) => {
      const sorted = arr
        .filter((pt) => pt && Number.isFinite(pt.ts))
        .map((pt) => ({ ts: pt.ts, total: Math.max(0, Number(pt.total) || 0) }))
        .sort((a, b) => a.ts - b.ts);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].total < sorted[i - 1].total) sorted[i].total = sorted[i - 1].total;
      }
      return sorted;
    };

    if (hasGranularHourly) {
      const dayPts = allHourly.filter((pt) => pt.ts >= dayStartMs && pt.ts < dayEndMs);
      const recentForDay = Array.isArray(recentHourly[todayDay]) ? recentHourly[todayDay] : null;
      let todayHourly = [];
      let total = 0;
      if (tzUtcOffsetMinutes(ts, zone) === 0 && recentForDay) {
        todayHourly = recentForDay.map((pt) => ({ ts: pt.ts, imp: Math.max(0, Number(pt.imp) || 0) }));
        total = recent[todayDay] != null
          ? (Number(recent[todayDay]) || 0)
          : todayHourly.reduce((s, pt) => s + pt.imp, 0);
      } else if (dayPts.length) {
        const byHour = new Map(dayPts.map((pt) => [pt.ts, pt.imp]));
        for (let t = dayPts[0].ts; t <= dayPts[dayPts.length - 1].ts; t += HOUR) {
          const imp = byHour.get(t) || 0;
          todayHourly.push({ ts: t, imp });
          total += imp;
        }
      }

      const prevPts = allHourly.filter((pt) => pt.ts >= prevStartMs && pt.ts < dayStartMs);
      const prevHourlySum = prevPts.reduce((s, pt) => s + pt.imp, 0);
      let prevTotal = null;
      if (prevPts.length >= 20) {
        prevTotal = prevHourlySum;
      } else if (dailyMap[prevDay] != null) {
        prevTotal = Number(dailyMap[prevDay].imp) || 0;
      } else if (prevHourlySum > 0) {
        prevTotal = prevHourlySum;
      } else if (recent[prevDay] != null) {
        prevTotal = Number(recent[prevDay]) || 0;
      }

      let todayTrace = [];
      if (tzUtcOffsetMinutes(ts, zone) === 0 && Array.isArray(traceMap[todayDay]) && traceMap[todayDay].length) {
        todayTrace = clampMonotonicTrace(traceMap[todayDay]);
      } else if (dayPts.length > 0) {
        let acc = 0;
        todayTrace = dayPts.map((pt) => {
          acc += pt.imp;
          return { ts: pt.ts, total: acc };
        });
      }

      return {
        today: { date: todayDay, total, prevDate: prevDay, prevTotal, isColdSplitStart: false },
        todayHourly,
        todayTrace,
      };
    }

    const offsetMin = tzUtcOffsetMinutes(ts, zone);
    if (offsetMin === 0) {
      const days = Object.keys(recent).filter((d) => recent[d] != null).sort();
      const date = days.length ? days[days.length - 1] : todayDay;
      const total = recent[date] != null ? (Number(recent[date]) || 0) : 0;
      const pDay = addDays(date, -1);
      const prevTotal = dailyMap[pDay]
        ? (Number(dailyMap[pDay].imp) || 0)
        : (recent[pDay] != null ? (Number(recent[pDay]) || 0) : null);
      const rawTrace = Array.isArray(traceMap[date]) ? traceMap[date] : [];
      const todayTrace = clampMonotonicTrace(rawTrace);
      return {
        today: { date, total, prevDate: pDay, prevTotal, isColdSplitStart: false },
        todayHourly: [],
        todayTrace,
      };
    }

    // 非 UTC 时区且 X 只给出单日汇总（无逐小时点）：按跨 UTC 日的本地 trace 拆分今日实时
    const evalUtcCounter = (uDay) => {
      const pts = clampMonotonicTrace(Array.isArray(traceMap[uDay]) ? traceMap[uDay] : []);
      const lastTrace = pts.length ? pts[pts.length - 1].total : 0;
      const rVal = recent[uDay] != null ? Math.max(0, Number(recent[uDay]) || 0) : 0;
      const dVal = dailyMap[uDay] != null ? Math.max(0, Number(dailyMap[uDay].imp) || 0) : 0;
      const latestVal = Math.max(rVal, dVal, lastTrace);
      return { pts, latestVal, hasData: recent[uDay] != null || dailyMap[uDay] != null || pts.length > 0 };
    };

    const u0 = isoUtcDay(dayStartMs);
    const u1 = isoUtcDay(dayEndMs - 1);
    const u0Start = Date.parse(u0 + 'T00:00:00Z');
    const u0End = u0Start + DAY;
    const u1Start = Date.parse(u1 + 'T00:00:00Z');

    const c0 = evalUtcCounter(u0);
    const beforePts = c0.pts.filter((pt) => pt.ts <= dayStartMs);
    const seg0Pts = c0.pts.filter((pt) => pt.ts >= dayStartMs && pt.ts <= u0End);

    let base0 = 0;
    let seg0Gain = 0;
    let isColdSplitStart = false;
    if (beforePts.length > 0) {
      const lastBefore = beforePts[beforePts.length - 1];
      let nextPt = seg0Pts.length ? seg0Pts[0] : null;
      if (!nextPt) {
        const endTs = ts >= u0End ? u0End : Math.max(dayStartMs + 1, ts);
        nextPt = { ts: endTs, total: Math.max(lastBefore.total, c0.latestVal) };
      }
      if (lastBefore.ts === dayStartMs || nextPt.ts <= lastBefore.ts) {
        base0 = lastBefore.total;
      } else {
        const ratio = Math.max(0, Math.min(1, (dayStartMs - lastBefore.ts) / (nextPt.ts - lastBefore.ts)));
        base0 = lastBefore.total + (nextPt.total - lastBefore.total) * ratio;
      }
      seg0Gain = Math.max(0, Math.round(c0.latestVal - base0));
    } else if (c0.hasData) {
      if (ts < u0End && u0 === todayDay) {
        // UTC 以西（如纽约下午）：本地今日从 u0 开始，在首个 UTC 日内无昨日残留
        base0 = 0;
        seg0Gain = c0.latestVal;
      } else {
        // UTC 以东凌晨（如北京 02:17，ts < u0End 且 u0 !== todayDay）或已跨过 u0End 且无零点前记录：
        // 无法把 00:00 前的老曝光从 u0 扣除，只能取首个当日观测点之后的增量
        base0 = seg0Pts.length ? seg0Pts[0].total : c0.latestVal;
        seg0Gain = Math.max(0, Math.round(c0.latestVal - base0));
        if (ts < u0End && u0 !== todayDay) isColdSplitStart = true;
      }
    }

    const seg0Trace = seg0Pts.map((pt) => ({
      ts: pt.ts,
      total: Math.max(0, Math.round(pt.total - base0)),
    }));

    let seg1Val = 0;
    const seg1Trace = [];
    if (u1 !== u0 && ts >= u0End) {
      const c1 = evalUtcCounter(u1);
      seg1Val = c1.latestVal;
      for (const pt of c1.pts) {
        if (pt.ts >= u1Start && pt.ts < dayEndMs) {
          seg1Trace.push({ ts: pt.ts, total: seg0Gain + pt.total });
        }
      }
    }

    const total = seg0Gain + seg1Val;
    const todayTrace = clampMonotonicTrace([...seg0Trace, ...seg1Trace]);

    let prevTotal = null;
    if (dailyMap[prevDay] != null) {
      prevTotal = Number(dailyMap[prevDay].imp) || 0;
    } else if (recent[prevDay] != null) {
      prevTotal = Number(recent[prevDay]) || 0;
    }

    return {
      today: { date: todayDay, total, prevDate: prevDay, prevTotal, isColdSplitStart },
      todayHourly: [],
      todayTrace,
    };
  }

  function countKinds(items) {
    const counts = { all: items.length, post: 0, article: 0, reply: 0 };
    for (const x of items) {
      const k = x.post && x.post.kind;
      if (k === 'article') counts.article++;
      else if (k === 'reply') counts.reply++;
      else counts.post++;
    }
    return counts;
  }

  /**
   * 今日各内容预估新增曝光明细（基于本地每日开盘基准快照）：
   * - 今日新发内容基准为 0，老内容按今日 open 基准作差；
   * - baselineMode 区分 full_day / since_prev / since_first / no_snap。
   */
  function todayPostBreakdown(posts, postSnaps, targetDay, now, tz) {
    const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const zone = resolveZone(tz);
    const todayInTz = tzDayKey(ts, zone);
    const day = targetDay || todayInTz;
    const dayStartMs = tzDayStartMs(day, zone);
    const rawSnap = postSnaps && postSnaps[day] ? postSnaps[day] : null;
    const snap = rawSnap && (zone === 'UTC' || !rawSnap.tz || rawSnap.tz === zone) ? rawSnap : null;
    const snapOpen = (snap && snap.open) || {};
    const snapLast = (snap && snap.last) || {};
    const useSnapLast = day < todayInTz && snap && snap.last;
    const items = [];
    for (const p of posts || []) {
      if (!p || !p.id) continue;
      const cur = useSnapLast && Object.prototype.hasOwnProperty.call(snapLast, p.id)
        ? Math.max(0, Number(snapLast[p.id]) || 0)
        : Math.max(0, Number(p.impressions) || 0);
      const createdDay = Number.isFinite(p.createdAt) ? tzDayKey(p.createdAt, zone) : '';
      const isNewToday = !!(createdDay && createdDay >= day);
      let base;
      if (snap) {
        base = Object.prototype.hasOwnProperty.call(snapOpen, p.id) ? snapOpen[p.id] : (isNewToday ? 0 : cur);
      } else {
        base = isNewToday ? 0 : cur;
      }
      const delta = Math.max(0, cur - base);
      if (delta > 0) items.push({ post: p, delta, base, isNewToday });
    }
    items.sort((a, b) => b.delta - a.delta || (b.post.impressions || 0) - (a.post.impressions || 0) || (b.post.createdAt || 0) - (a.post.createdAt || 0));
    let trackedSum = 0;
    let replyDelta = 0;
    for (const x of items) {
      trackedSum += x.delta;
      if (x.post.kind === 'reply') replyDelta += x.delta;
    }
    let baselineMode = 'no_snap';
    let sinceAt = null;
    if (snap) {
      if (snap.openSource === 'prev' && snap.openFromAt && snap.openFromAt <= dayStartMs && (dayStartMs - snap.openFromAt) <= 2 * HOUR) {
        baselineMode = 'full_day';
        sinceAt = dayStartMs;
      } else if (snap.openSource === 'prev') {
        baselineMode = 'since_prev';
        sinceAt = snap.openFromAt || snap.openAt || null;
      } else {
        baselineMode = 'since_first';
        sinceAt = snap.openAt || null;
      }
    }
    return {
      day,
      items,
      trackedSum,
      replyDelta,
      counts: countKinds(items),
      baselineMode,
      sinceAt,
      hasSnap: !!snap,
    };
  }

  /**
   * 近 N 天内容曝光明细：
   * - published：近 N 天发布的全部短帖/文章/回复按总曝光排序；
   * - delta：基于本地已记录的连续快照，算出期间实际涨曝光的内容（含老帖长尾）。
   */
  function rangePostBreakdown(posts, postSnaps, days, now, tz) {
    const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
    const zone = resolveZone(tz);
    const nDays = days || 7;
    const todayDay = tzDayKey(ts, zone);
    const sinceMs = ts - nDays * DAY;

    const publishedItems = [];
    for (const p of posts || []) {
      if (!p || !p.id || !Number.isFinite(p.createdAt) || p.createdAt < sinceMs) continue;
      publishedItems.push({ post: p, delta: Math.max(0, Number(p.impressions) || 0), isOlder: false });
    }
    publishedItems.sort((a, b) => b.delta - a.delta || (b.post.createdAt || 0) - (a.post.createdAt || 0));
    let pubSum = 0;
    let pubReplySum = 0;
    for (const x of publishedItems) {
      pubSum += x.delta;
      if (x.post.kind === 'reply') pubReplySum += x.delta;
    }
    const published = {
      items: publishedItems,
      sum: pubSum,
      replySum: pubReplySum,
      counts: countKinds(publishedItems),
    };

    const targetBaseDay = addDays(todayDay, -(nDays - 1));
    const targetBaseStartMs = tzDayStartMs(targetBaseDay, zone);
    const keys = Object.keys(postSnaps || {}).filter((k) => k >= targetBaseDay && k <= todayDay).sort();
    let delta;
    if (!keys.length) {
      delta = {
        items: [],
        sum: 0,
        replySum: 0,
        baseDay: null,
        baseAt: null,
        coveredDays: 0,
        isFull: false,
        counts: { all: 0, post: 0, article: 0, reply: 0 },
      };
    } else {
      const baseDay = keys[0];
      const baseSnap = postSnaps[baseDay];
      const coveredDays = Math.min(nDays, diffDays(baseDay, todayDay) + 1);
      const isFull = baseDay === targetBaseDay &&
        baseSnap.openSource === 'prev' &&
        baseSnap.openFromAt &&
        baseSnap.openFromAt <= targetBaseStartMs &&
        (targetBaseStartMs - baseSnap.openFromAt) <= 2 * HOUR;
      const firstOpenById = {};
      for (const k of keys) {
        const openMap = (postSnaps[k] && postSnaps[k].open) || {};
        for (const id of Object.keys(openMap)) {
          if (!Object.prototype.hasOwnProperty.call(firstOpenById, id)) {
            firstOpenById[id] = openMap[id];
          }
        }
      }
      const deltaItems = [];
      for (const p of posts || []) {
        if (!p || !p.id) continue;
        const cur = Math.max(0, Number(p.impressions) || 0);
        const createdDay = Number.isFinite(p.createdAt) ? tzDayKey(p.createdAt, zone) : '';
        let base;
        if (createdDay && createdDay >= baseDay) base = 0;
        else if (Object.prototype.hasOwnProperty.call(firstOpenById, p.id)) base = firstOpenById[p.id];
        else base = cur;
        const gain = Math.max(0, cur - base);
        if (gain > 0) {
          deltaItems.push({ post: p, delta: gain, base, isOlder: !!(createdDay && createdDay < targetBaseDay) });
        }
      }
      deltaItems.sort((a, b) => b.delta - a.delta || (b.post.impressions || 0) - (a.post.impressions || 0) || (b.post.createdAt || 0) - (a.post.createdAt || 0));
      let dSum = 0;
      let dReplySum = 0;
      for (const x of deltaItems) {
        dSum += x.delta;
        if (x.post.kind === 'reply') dReplySum += x.delta;
      }
      const baseAt = baseSnap.openSource === 'prev'
        ? (baseSnap.openFromAt || baseSnap.openAt || null)
        : (baseSnap.openAt || null);
      delta = {
        items: deltaItems,
        sum: dSum,
        replySum: dReplySum,
        baseDay,
        baseAt,
        coveredDays,
        isFull,
        counts: countKinds(deltaItems),
      };
    }

    return { days: nDays, published, delta };
  }

  const api = {
    addDays, diffDays, lastDay, sumRange, rolling90, trend7, etaDays, cycleWindow, currentWindow, calibrate, payoutStats, earnings,
    topPosts, insights, replyShare, rate, aggregateTodayLive, todayPostBreakdown, rangePostBreakdown, CYCLE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { estimate: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
