/* Visible X page text and routes. */
(function (root) {
  'use strict';

  const DAY = 86400000;

  function isoDay(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  const ALLOWED_STATIC_ROUTES = [
    '/home',
    '/explore',
    '/notifications',
    '/i/history',
    '/i/jf/creators/studio',
    '/i/jf/creators/original_content_rewards',
    '/i/jf/creators/subscriptionsv2/dashboard',
    '/i/jf/creators/creator_academy',
    '/i/jf/creators/analytics_paywall',
    '/i/account_analytics',
  ];
  const OWN_PROFILE_TABS = new Set(['with_replies', 'highlights', 'articles', 'media', 'likes', 'affiliates', 'subs']);

  function normalizePathname(rawPath) {
    const clean = String(rawPath || '').split(/[?#]/)[0].trim();
    if (!clean) return '/';
    const withSlash = clean.startsWith('/') ? clean : '/' + clean;
    const trimmed = withSlash.length > 1 ? withSlash.replace(/\/+$/, '') : withSlash;
    return trimmed || '/';
  }

  /** 判断当前路径是否在允许展示浮层/引导的白名单路由内 */
  function isAllowedPanelRoute(pathname, handle) {
    const p = normalizePathname(pathname);
    const low = p.toLowerCase();
    for (const prefix of ALLOWED_STATIC_ROUTES) {
      if (low === prefix || low.startsWith(prefix + '/')) return true;
    }
    const h = String(handle || '').trim().replace(/^@/, '');
    if (!h) return false;
    const segs = p.slice(1).split('/');
    if (!segs[0] || segs[0].toLowerCase() !== h.toLowerCase()) return false;
    if (segs.length === 1) return true;
    if (segs.length === 2) {
      const sub = segs[1].toLowerCase();
      return sub === 'lists' || sub === 'communities' || OWN_PROFILE_TABS.has(sub);
    }
    return false;
  }

  /* ---------- 原创内容奖励页（页面文字） ---------- */

  const MONEY_RE = /^\$\s?([\d,]+(?:\.\d{1,2})?)$/;
  const EN_DATE_RE = /^([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})$/;
  const ZH_DATE_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/;
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  function parseMoney(s) {
    const m = MONEY_RE.exec(String(s).trim());
    return m ? Number(m[1].replace(/,/g, '')) : null;
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  /** "Dec 18, 2026" / "2026年12月18日" / "2026/12/18" → "2026-12-18" */
  function parseDate(s) {
    s = String(s).trim();
    let m = EN_DATE_RE.exec(s);
    if (m) {
      const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
      if (mi >= 0) return `${m[3]}-${pad(mi + 1)}-${pad(m[2])}`;
    }
    m = ZH_DATE_RE.exec(s);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(s);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    return null;
  }

  /** "1.2万" "41万" "3,343" "412.3K" "1.2M" → number */
  function parseCount(s) {
    s = String(s).replace(/\s/g, '');
    const m = /^([\d,]+(?:\.\d+)?)([KkMm万亿]?)$/.exec(s);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    const mul = { K: 1e3, k: 1e3, M: 1e6, m: 1e6, 万: 1e4, 亿: 1e8 }[m[2]] || 1;
    return Math.round(n * mul);
  }

  const TOTAL_LABEL = /累计|总计|Total|Lifetime|All[- ]time/i;
  const NEXT_LABEL = /下次|Next/i;
  const PAUSED_RE = /暂停|已停用|suspended|paused/i;
  const APPLY_RE = /^(申请|立即申请|Apply|Apply now|Join)$/i;
  const PENDING_RE = /审核中|正在审核|Under review|In review|Pending/i;
  const NOT_ELIGIBLE_RE = /check back later|few steps away from joining|to enroll,\s*you must|稍后再回来查看|离加入.*奖励.*还有|要加入.*必须/i;
  const REQ_TARGET_RE = /(?:at least|至少(?:拥有|有)?)\s*([\d.,]+\s*[KkMm万亿]?)/i;

  /**
   * 收益页文字 → { status, total, nextPayoutDate, payouts:[{date, amount}], progress:[{label, current, target}] }
   * lines：页面主区域 innerText 按行切分（去空行）。
   */
  function parseOcrLines(lines) {
    lines = lines.map((l) => String(l).trim()).filter(Boolean);
    const out = { status: 'unknown', total: null, nextPayoutDate: null, payouts: [], progress: [] };

    // 累计收益：带"累计/Total"标签的金额（标签在金额前后一行内）
    for (let i = 0; i < lines.length; i++) {
      const v = parseMoney(lines[i]);
      if (v == null) continue;
      if (TOTAL_LABEL.test(lines[i + 1] || '') || TOTAL_LABEL.test(lines[i - 1] || '')) {
        out.total = v;
        break;
      }
    }

    // 下次发放日期：标签后 3 行内的第一个日期
    let nextIdx = -1;
    for (let i = 0; i < lines.length && nextIdx < 0; i++) {
      if (!NEXT_LABEL.test(lines[i])) continue;
      for (let j = i + 1; j <= i + 3 && j < lines.length; j++) {
        const d = parseDate(lines[j]);
        if (d) {
          out.nextPayoutDate = d;
          nextIdx = j;
          break;
        }
      }
    }

    // 发放记录：紧挨着的「金额 + 日期」对
    for (let i = Math.max(0, nextIdx + 1); i < lines.length - 1; i++) {
      const amount = parseMoney(lines[i]);
      const date = parseDate(lines[i + 1]);
      if (amount != null && date) {
        out.payouts.push({ date, amount });
        i++;
      }
    }
    if (out.total == null && out.payouts.length) {
      out.total = Math.round(out.payouts.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    }

    // 达标进度：
    // 1) "412.3K / 500K" 或 "3,343 / 500"（同一行或拆成"a"、"/ b"两行）
    for (let i = 0; i < lines.length; i++) {
      let m = /^([\d.,]+[KkMm万]?)\s*\/\s*([\d.,]+[KkMm万]?)$/.exec(lines[i]);
      let cur;
      let tgt;
      if (m) {
        cur = parseCount(m[1]);
        tgt = parseCount(m[2]);
      } else if (/^\/\s*[\d.,]+[KkMm万]?$/.test(lines[i]) && i > 0) {
        cur = parseCount(lines[i - 1]);
        tgt = parseCount(lines[i].replace(/^\/\s*/, ''));
      }
      if (cur != null && tgt) {
        const label = findLabel(lines, i);
        out.progress.push({ label, current: cur, target: tgt });
      }
    }

    // 2) X 真实未达标页结构：要求文案行（如 "Have at least 500 Verified followers"）+ 下一行当前数值（如 "0"）
    const seenKinds = new Set();
    for (const p of out.progress) {
      if (/曝光|展示|impression/i.test(p.label)) seenKinds.add('impressions');
      else if (/粉丝|关注者|follower/i.test(p.label)) seenKinds.add('followers');
    }
    for (let i = 0; i < lines.length - 1; i++) {
      const kind = /曝光|展示|impression/i.test(lines[i]) ? 'impressions' : /粉丝|关注者|follower/i.test(lines[i]) ? 'followers' : null;
      if (!kind || seenKinds.has(kind)) continue;
      const rm = REQ_TARGET_RE.exec(lines[i]);
      if (!rm) continue;
      const tgt = parseCount(rm[1]);
      const cur = parseCount(lines[i + 1]);
      if (cur != null && tgt > 0) {
        seenKinds.add(kind);
        out.progress.push({ label: lines[i], current: cur, target: tgt });
        i++;
      }
    }

    if (lines.some((l) => PAUSED_RE.test(l)) && !out.payouts.length) out.status = 'paused';
    else if (out.total != null || out.payouts.length || out.nextPayoutDate) out.status = 'enrolled';
    else if (lines.some((l) => PENDING_RE.test(l))) out.status = 'pending';
    else if (lines.some((l) => APPLY_RE.test(l))) out.status = 'eligible';
    else if (out.progress.length || lines.some((l) => NOT_ELIGIBLE_RE.test(l))) out.status = 'not_eligible';
    return out;
  }

  function findLabel(lines, i) {
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      if (/[A-Za-z一-龥]{2,}/.test(lines[k]) && parseCount(lines[k]) == null) return lines[k];
    }
    return '';
  }

  /** 把进度项归类成 impressions / followers */
  function classifyProgress(progress) {
    const out = {};
    for (const p of progress || []) {
      if (/曝光|展示|impression/i.test(p.label)) out.impressions = p;
      else if (/粉丝|关注者|follower/i.test(p.label)) out.followers = p;
    }
    return out;
  }

  /** 从账号切换器文本行中提取真实昵称：跳过头像区第三方插件注入的徽章，取紧邻 @handle 上方的一行 */
  function extractDisplayNameFromLines(lines, handle) {
    const clean = (lines || []).map((s) => String(s || '').trim()).filter(Boolean);
    if (!clean.length) return null;
    const target = handle ? '@' + String(handle).toLowerCase() : null;
    const atIdx = target
      ? clean.findIndex((l) => l.toLowerCase() === target)
      : clean.findIndex((l) => /^@[A-Za-z0-9_]{1,15}$/.test(l));
    if (atIdx > 0) {
      const cand = clean[atIdx - 1];
      if (cand && !cand.startsWith('@')) return cand;
    }
    return null;
  }

  const PAYWALL_RE = /advanced analytics with (?:plus|x premium)|upgrade to continue|订阅\s*x\s*premium|升级.*继续.*分析|升级.*高级分析/i;
  const PAYWALL_PATH_RE = /^\/i\/jf\/creators\/analytics_paywall/;
  const OCR_PREMIUM_ROW_RE = /subscribe to a paid x subscription|premium business|订阅.*付费.*x|订阅.*x\s*premium|订阅.*premium/i;

  /** 判断当前路径或页面/弹窗文案是否命中 X 非蓝V数据分析付费墙 */
  function isAnalyticsPaywall(pathname, texts) {
    if (PAYWALL_PATH_RE.test(String(pathname || ''))) return true;
    const list = Array.isArray(texts) ? texts : [texts];
    return list.some((t) => PAYWALL_RE.test(String(t || '')));
  }

  /** 判断原创内容奖励页的文本行是否对应"开通 X 蓝V / 订阅计划"门槛行 */
  function isOcrPremiumRow(text) {
    return OCR_PREMIUM_ROW_RE.test(String(text || ''));
  }

  /** 根据门槛行左侧状态 SVG 的 path d 列表判断该项已满足（met）/ 未满足（unmet）/ 未知（unknown） */
  function classifyOcrRequirementIcon(paths) {
    const list = (Array.isArray(paths) ? paths : []).map((d) => String(d || '').trim()).filter(Boolean);
    if (!list.length) return 'unknown';
    if (list.some((d) => /3\.54\s+3\.22\s+5\.41-6\.84/.test(d))) return 'met';
    if (list.some((d) => /^M15\.7\s+9\.7\b|13\.42\s+12\b/.test(d)) ||
      (list.length >= 2 && list.some((d) => /m0\s+2a8\s+8\s+0/.test(d)))) {
      return 'unmet';
    }
    return 'unknown';
  }

  const api = {
    parseOcrLines, isAllowedPanelRoute, classifyProgress, extractDisplayNameFromLines,
    isAnalyticsPaywall, isOcrPremiumRow, classifyOcrRequirementIcon, parseMoney, parseDate, parseCount, isoDay, DAY,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { parse: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
