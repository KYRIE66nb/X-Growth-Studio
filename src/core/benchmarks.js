/*
 * 对标账号库：
 * 1. 内置赛道预设对标包（解决冷启动与破圈）；
 * 2. 支持手动/刷推顺手收录、候选博主一键加入、按账号归档近期推文；
 * 3. 计算 7/30 天爆款 Top N 与特征摘要，并提供后台低频轮转拉取选择器。
 */
(function (root) {
  'use strict';

  const DAY_MS = 86400000;
  const HOUR_MS = 3600000;
  const KEEP_BENCH_DAYS = 30;
  const MAX_POSTS_PER_BM = 60;
  const CACHE_TTL_MS = 6 * HOUR_MS;
  const VOICE_SAMPLE_MAX_COUNT = 10;
  const VOICE_SAMPLE_RECENT_DAYS = 7;
  const VOICE_SAMPLE_RECENT_RATIO = 0.6;
  const VOICE_SAMPLE_MAX_CHARS = 2800;
  const VOICE_SAMPLE_MAX_POST_CHARS = 450;
  const VOICE_SAMPLE_MIN_CLEAN_CHARS = 25;
  const MAX_STYLE_CARD_LEN = 800;
  const PACK_PREFIX = 'X-GROWTH-STUDIO-PACK:v1:';

  const PRESET_TRACKS = [
    { id: 'ai_tools', zh: 'AI 工具', en: 'AI Tools' },
    { id: 'indie', zh: '独立出海', en: 'Indie & SaaS' },
    { id: 'growth', zh: '蓝V运营', en: 'X Growth' },
    { id: 'ai_global', zh: '英文 AI 源头', en: 'Global AI' },
  ];

  const PRESET_CREATORS = [
    { handle: 'op7418', name: '归藏', track: 'ai_tools', avatar: 'https://pbs.twimg.com/profile_images/1636981205504786434/xDl77JIw_bigger.jpg', bioZh: 'AI 工具与工作流实测', bioEn: 'AI tools & workflows' },
    { handle: 'dotey', name: '宝玉', track: 'ai_tools', avatar: 'https://pbs.twimg.com/profile_images/561086911561736192/6_g58vEs_bigger.jpeg', bioZh: 'AI 前沿翻译与深度拆解', bioEn: 'AI insights & engineering' },
    { handle: 'oran_ge', name: 'Orange', track: 'ai_tools', avatar: 'https://pbs.twimg.com/profile_images/1760074488073629696/ceSsuVCY_bigger.png', bioZh: 'AI 产品与提示词工程', bioEn: 'AI products & prompts' },
    { handle: 'Vista8', name: '向阳乔木', track: 'ai_tools', avatar: 'https://pbs.twimg.com/profile_images/1960882043249942533/h4J39ERy_bigger.jpg', bioZh: 'AI 效率工具与开源实践', bioEn: 'AI productivity & open source' },
    { handle: 'levelsio', name: 'Pieter Levels', track: 'indie', avatar: 'https://pbs.twimg.com/profile_images/2077111020305162240/PwddgOau_bigger.jpg', bioZh: '独立开发与高收入微产品', bioEn: 'Indie maker & profitable apps' },
    { handle: 'marc_louvion', name: 'Marc Lou', track: 'indie', avatar: '', bioZh: '快速上线与出海增长实操', bioEn: 'Ship fast & SaaS growth' },
    { handle: 'tdinh_me', name: 'Tony Dinh', track: 'indie', avatar: 'https://pbs.twimg.com/profile_images/1995658612677771266/TPla_3lg_bigger.jpg', bioZh: '一人公司工具与变现复盘', bioEn: 'Solo founder & SaaS metrics' },
    { handle: 'gregisenberg', name: 'Greg Isenberg', track: 'indie', avatar: 'https://pbs.twimg.com/profile_images/1577116785656139776/5mi0qgTz_bigger.jpg', bioZh: '细分需求与产品选题点子', bioEn: 'Startup ideas & internet niches' },
    { handle: 'EXM7777', name: 'EXM7777', track: 'growth', avatar: 'https://pbs.twimg.com/profile_images/1922574051580563456/-OFXIxnm_bigger.jpg', bioZh: 'AI 长帖爆款结构拆解', bioEn: 'AI threads & viral hooks' },
    { handle: 'bentossell', name: 'Ben Tossell', track: 'growth', avatar: 'https://pbs.twimg.com/profile_images/1878086921726943233/vOx1kjeP_bigger.jpg', bioZh: 'AI 工具简报与社群分发', bioEn: 'AI creator curation & growth' },
    { handle: 'karpathy', name: 'Andrej Karpathy', track: 'ai_global', avatar: 'https://pbs.twimg.com/profile_images/1296667294148382721/9Pr6XrPB_bigger.jpg', bioZh: '大模型底层原理与编程实践', bioEn: 'LLM fundamentals & coding' },
    { handle: 'swyx', name: 'swyx', track: 'ai_global', avatar: 'https://pbs.twimg.com/profile_images/2073162797354217472/hNny55eF_bigger.jpg', bioZh: 'AI Engineer 趋势与工程实战', bioEn: 'AI engineering trends' },
    { handle: 'rowancheung', name: 'Rowan Cheung', track: 'ai_global', avatar: 'https://pbs.twimg.com/profile_images/2074937954930163712/OhHIBRV7_bigger.jpg', bioZh: '全球每日 AI 动态高频速递', bioEn: 'Daily global AI breakthroughs' },
  ];

  /** 从输入串或 x.com URL 提取合法 @handle */
  function normalizeHandle(raw) {
    let s = String(raw || '').trim();
    if (!s) return null;
    s = s.replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i, '');
    s = s.split(/[/?#]/)[0].replace(/^@+/, '').trim();
    return /^[A-Za-z0-9_]{1,15}$/.test(s) ? s : null;
  }

  function trackLabel(trackId, lang) {
    const hit = PRESET_TRACKS.find((t) => t.id === trackId);
    if (hit) return lang === 'en' ? hit.en : hit.zh;
    return lang === 'en' ? 'Custom' : '自定义';
  }

  function ensureBenchmarksState(acct) {
    if (!acct.benchmarks || typeof acct.benchmarks !== 'object') {
      acct.benchmarks = { list: [], candidates: [], dismissed: [], updatedAt: 0, lastAutoSyncAt: 0 };
    }
    const b = acct.benchmarks;
    if (!Array.isArray(b.list)) b.list = [];
    if (!Array.isArray(b.candidates)) b.candidates = [];
    if (!Array.isArray(b.dismissed)) b.dismissed = [];
    if (!Number.isFinite(b.updatedAt)) b.updatedAt = 0;
    if (!Number.isFinite(b.lastAutoSyncAt)) b.lastAutoSyncAt = 0;
    return b;
  }

  function findBenchmark(acct, handle) {
    const b = ensureBenchmarksState(acct);
    const low = String(handle || '').toLowerCase();
    return b.list.find((item) => item && String(item.handle || '').toLowerCase() === low) || null;
  }

  function addBenchmark(acct, item, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const b = ensureBenchmarksState(acct);
    const h = normalizeHandle(item && item.handle);
    if (!h) return null;
    const low = h.toLowerCase();
    const preset = PRESET_CREATORS.find((p) => p.handle.toLowerCase() === low);

    b.candidates = b.candidates.filter((c) => String(c && c.handle || '').toLowerCase() !== low);
    b.dismissed = b.dismissed.filter((d) => String(d || '').toLowerCase() !== low);

    let existing = findBenchmark(acct, h);
    if (existing) {
      if (item.name && (!existing.name || existing.name === existing.handle)) existing.name = item.name;
      if (item.avatar && !existing.avatar) existing.avatar = item.avatar;
      if (item.userId && !existing.userId) existing.userId = item.userId;
      if (item.track && (!existing.track || existing.track === 'custom')) existing.track = item.track;
      b.updatedAt = ts;
      return existing;
    }

    const entry = {
      handle: preset ? preset.handle : h,
      name: String((item && item.name) || (preset && preset.name) || h),
      avatar: String((item && item.avatar) || (preset && preset.avatar) || ''),
      userId: String((item && item.userId) || ''),
      track: String((item && item.track) || (preset && preset.track) || 'custom'),
      followers: Number(item && item.followers) || 0,
      addedAt: ts,
      updatedAt: 0,
      lastUsedAsVoiceAt: 0,
      styleCard: null,
      posts: [],
      maxViews7d: 0,
      lastError: null,
    };
    b.list.unshift(entry);
    b.updatedAt = ts;
    return entry;
  }

  function addPresetTrack(acct, trackId, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const targets = PRESET_CREATORS.filter((p) => p.track === trackId);
    let added = 0;
    for (const p of targets) {
      const existed = !!findBenchmark(acct, p.handle);
      const res = addBenchmark(acct, p, ts);
      if (res && !existed) added++;
    }
    return added;
  }

  function removeBenchmark(acct, handle) {
    const b = ensureBenchmarksState(acct);
    const low = String(handle || '').toLowerCase();
    const before = b.list.length;
    b.list = b.list.filter((item) => item && String(item.handle || '').toLowerCase() !== low);
    return b.list.length !== before;
  }

  function dismissCandidate(acct, handle) {
    const b = ensureBenchmarksState(acct);
    const low = String(handle || '').toLowerCase();
    if (!low) return;
    b.candidates = b.candidates.filter((c) => String(c && c.handle || '').toLowerCase() !== low);
    if (!b.dismissed.some((d) => String(d || '').toLowerCase() === low)) {
      b.dismissed.push(low);
      if (b.dismissed.length > 200) b.dismissed = b.dismissed.slice(-200);
    }
  }

  function mergeBenchmarkProfile(acct, handle, profile, now) {
    const bm = findBenchmark(acct, handle);
    if (!bm || !profile) return null;
    if (profile.userId) bm.userId = String(profile.userId);
    if (profile.name) bm.name = String(profile.name);
    if (profile.avatar) bm.avatar = String(profile.avatar);
    if (Number.isFinite(Number(profile.followers)) && Number(profile.followers) > 0) {
      bm.followers = Number(profile.followers);
    }
    if (Number.isFinite(now)) bm.profileUpdatedAt = now;
    return bm;
  }

  function computeMaxViews7d(posts, now) {
    const cutoff7d = now - 7 * DAY_MS;
    let maxV = 0;
    for (const p of Array.isArray(posts) ? posts : []) {
      if (p && p.createdAt >= cutoff7d && (p.views || 0) > maxV) maxV = p.views;
    }
    return maxV;
  }

  /** 将抓取或被动观测到的某账号推文归档入该对标账号 */
  function mergeBenchmarkTweets(acct, handle, tweets, now, opts) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const bm = findBenchmark(acct, handle);
    if (!bm) return null;
    const low = String(bm.handle).toLowerCase();
    const cutoff = ts - KEEP_BENCH_DAYS * DAY_MS;
    const byId = new Map();

    for (const p of Array.isArray(bm.posts) ? bm.posts : []) {
      if (!p || !p.id || p.createdAt < cutoff) continue;
      byId.set(p.id, Object.assign({}, p));
    }

    for (const t of Array.isArray(tweets) ? tweets : []) {
      if (!t || !t.id || t.isRetweet || t.isReply) continue;
      if (String(t.authorHandle || '').toLowerCase() !== low) continue;
      if (t.createdAt < cutoff) continue;
      if (!bm.userId && t.authorUserId) bm.userId = String(t.authorUserId);
      if (t.authorName && (!bm.name || bm.name === bm.handle)) bm.name = t.authorName;
      if (t.authorAvatar && !bm.avatar) bm.avatar = t.authorAvatar;
      if (t.authorFollowers && !bm.followers) bm.followers = t.authorFollowers;

      const prev = byId.get(t.id);
      const hasNewTrans = !!(t && t.translatedText);
      const compact = {
        id: t.id,
        text: String(t.text || '').slice(0, 600),
        translatedText: String((hasNewTrans ? t.translatedText : (prev && prev.translatedText)) || '').slice(0, 600),
        translatedLang: String((hasNewTrans ? t.translatedLang : (prev && prev.translatedLang)) || ''),
        sourceLang: String((hasNewTrans ? t.sourceLang : (prev && prev.sourceLang)) || ''),
        views: Math.max(prev ? prev.views || 0 : 0, t.views || 0),
        likes: Math.max(prev ? prev.likes || 0 : 0, t.likes || 0),
        retweets: Math.max(prev ? prev.retweets || 0 : 0, t.retweets || 0),
        replies: Math.max(prev ? prev.replies || 0 : 0, t.replies || 0),
        bookmarks: Math.max(prev ? prev.bookmarks || 0 : 0, t.bookmarks || 0),
        media: t.media || 'none',
        isArticle: !!t.isArticle,
        createdAt: t.createdAt,
        url: t.url || `https://x.com/${bm.handle}/status/${t.id}`,
      };
      byId.set(t.id, compact);
    }

    bm.posts = [...byId.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_POSTS_PER_BM);
    bm.maxViews7d = computeMaxViews7d(bm.posts, ts);
    if (!opts || opts.passive !== true) {
      bm.updatedAt = ts;
      bm.lastError = null;
      acct.benchmarks.updatedAt = ts;
    }
    return bm;
  }

  /** 将时间线被动观测到的已收录对标博主推文顺手沉淀到本地 */
  function ingestPassiveTweets(acct, tweets, now) {
    const b = ensureBenchmarksState(acct);
    if (!b.list.length || !Array.isArray(tweets) || !tweets.length) return 0;
    const byHandle = new Map();
    for (const bm of b.list) {
      if (bm && bm.handle) byHandle.set(bm.handle.toLowerCase(), []);
    }
    for (const t of tweets) {
      if (!t || !t.authorHandle || t.isRetweet || t.isReply) continue;
      const bucket = byHandle.get(t.authorHandle.toLowerCase());
      if (bucket) bucket.push(t);
    }
    let updated = 0;
    for (const [low, list] of byHandle.entries()) {
      if (!list.length) continue;
      mergeBenchmarkTweets(acct, low, list, now, { passive: true });
      updated++;
    }
    return updated;
  }

  function buildFeatureSummary(top, lang) {
    if (!top || !top.length) return '';
    const n = top.length;
    const withMedia = top.filter((p) => p.media && p.media !== 'none').length;
    const withList = top.filter((p) => /\n\s*(?:\d+[.)、]|[-*•])/.test(p.text || '')).length;
    const avgLen = Math.round(top.reduce((s, p) => s + [...String(p.text || '')].length, 0) / n);
    const parts = [];
    if (withMedia >= Math.ceil(n * 0.6)) {
      parts.push(lang === 'en' ? `${withMedia}/${n} with media` : `${n} 篇里 ${withMedia} 篇带图或视频`);
    } else if (withMedia === 0 && n >= 3) {
      parts.push(lang === 'en' ? 'text-only focus' : '全部为纯文字表达');
    }
    if (withList >= Math.max(2, Math.floor(n / 2))) {
      parts.push(lang === 'en' ? 'structured lists' : '多为分点清单体');
    }
    if (avgLen > 0) {
      parts.push(lang === 'en' ? `avg ${avgLen} chars` : `平均 ${avgLen} 字`);
    }
    return parts.join(' · ');
  }

  /** 获取单个对标账号在指定天数窗口与排序方式下的近期爆款 */
  function getBenchmarkTopPosts(bm, opts) {
    const o = opts || {};
    const now = Number.isFinite(o.now) ? o.now : Date.now();
    const rangeDays = o.rangeDays === 30 ? 30 : 7;
    const sortBy = o.sortBy === 'velocity' ? 'velocity' : 'views';
    const limit = Math.max(1, Number(o.limit) || 5);
    const lang = o.lang === 'en' ? 'en' : 'zh';
    const cutoff = now - rangeDays * DAY_MS;

    const pool = (bm && Array.isArray(bm.posts) ? bm.posts : [])
      .filter((p) => p && p.createdAt >= cutoff)
      .map((p) => {
        const hours = Math.max((now - p.createdAt) / HOUR_MS, 0.1);
        const views = Math.max(0, Number(p.views) || 0);
        const eng = (p.likes || 0) + (p.retweets || 0) + (p.replies || 0);
        return Object.assign({}, p, {
          velocity: views / hours,
          engRate: views > 0 ? eng / views : 0,
        });
      });

    pool.sort((a, b) => (sortBy === 'velocity' ? b.velocity - a.velocity : b.views - a.views) || b.createdAt - a.createdAt);
    const top = pool.slice(0, limit);
    return {
      totalCount: pool.length,
      top,
      summary: buildFeatureSummary(top, lang),
    };
  }

  /** 清洗推文文本以提取风格样本：移除 t.co 链接与多余空行，严格保留原始单/双换行节奏 */
  function cleanVoiceTweetText(raw) {
    const lines = String(raw || '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/https?:\/\/t\.co\/\S+/gi, '').replace(/[ \t]+$/g, ''));
    return lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function effectiveVoiceCharLen(cleaned) {
    const stripped = String(cleaned || '')
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/@[A-Za-z0-9_]+/g, '')
      .replace(/\s+/g, '');
    return [...stripped].length;
  }

  function clampPostChars(text, maxChars) {
    const chars = [...String(text || '')];
    if (chars.length <= maxChars) return String(text || '');
    return chars.slice(0, Math.max(1, maxChars - 1)).join('').trimEnd() + '…';
  }

  function detectSampleLang(samples) {
    let cjk = 0;
    let ascii = 0;
    for (const s of samples || []) {
      const txt = String((s && s.text) || '');
      const cjkMatches = txt.match(/[\u4e00-\u9fff]/g);
      const asciiMatches = txt.match(/[A-Za-z]/g);
      if (cjkMatches) cjk += cjkMatches.length;
      if (asciiMatches) ascii += asciiMatches.length;
    }
    const total = cjk + ascii;
    if (!total) return 'zh';
    return (cjk / total) >= 0.25 ? 'zh' : 'en';
  }

  /**
   * 混合抽取对标账号写作样本（目标 8-10 条，总字符预算 <= 2800，单条 <= 450）：
   * - 60% 近 7 天最新原创帖（抓当前口癖与关注切面）；
   * - 40% 近 30 天高互动/高曝光代表作（去重补齐，防近期水帖带偏）；
   * - 保留换行节奏，自动剔除当前正在改写的原帖与短链接水帖。
   */
  function extractBenchmarkVoiceSamples(bm, opts) {
    if (!bm || !bm.handle) return null;
    const o = opts || {};
    const ts = Number.isFinite(o.now) ? o.now : Date.now();
    const excludeId = o.excludeTweetId != null ? String(o.excludeTweetId) : '';
    const maxCount = Math.max(1, Number(o.maxCount) || VOICE_SAMPLE_MAX_COUNT);
    const maxTotalChars = Math.max(100, Number(o.maxTotalChars) || VOICE_SAMPLE_MAX_CHARS);
    const maxPostChars = Math.max(40, Math.min(maxTotalChars, Number(o.maxPostChars) || VOICE_SAMPLE_MAX_POST_CHARS));
    const minCleanChars = Number.isFinite(o.minCleanChars) ? Math.max(0, o.minCleanChars) : VOICE_SAMPLE_MIN_CLEAN_CHARS;

    const rawPosts = Array.isArray(bm.posts) ? bm.posts : [];
    const recentCutoff = ts - VOICE_SAMPLE_RECENT_DAYS * DAY_MS;

    const candidates = [];
    for (const p of rawPosts) {
      if (!p || !p.id || p.isRetweet || p.isReply) continue;
      if (excludeId && String(p.id) === excludeId) continue;
      const baseText = String(p.text || p.translatedText || '');
      const cleaned = cleanVoiceTweetText(baseText);
      if (!cleaned || effectiveVoiceCharLen(cleaned) < minCleanChars) continue;
      const text = clampPostChars(cleaned, maxPostChars);
      const len = [...text].length;
      const views = Math.max(0, Number(p.views) || 0);
      const likes = Math.max(0, Number(p.likes) || 0);
      const retweets = Math.max(0, Number(p.retweets) || 0);
      const replies = Math.max(0, Number(p.replies) || 0);
      const engRate = views > 0 ? (likes + retweets + replies) / views : 0;
      const hitScore = views * (1 + Math.min(0.25, engRate) * 8) + likes * 15;
      candidates.push({
        id: String(p.id),
        text,
        len,
        views,
        likes,
        createdAt: Number(p.createdAt) || 0,
        isRecent: Number(p.createdAt) >= recentCutoff,
        hitScore,
      });
    }

    const poolRecent = candidates
      .filter((c) => c.isRecent)
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt || b.hitScore - a.hitScore);
    const poolHits = candidates
      .slice()
      .sort((a, b) => b.hitScore - a.hitScore || b.createdAt - a.createdAt);

    const recentCap = Math.max(1, Math.round(maxCount * VOICE_SAMPLE_RECENT_RATIO));
    const picked = [];
    const pickedIds = new Set();
    let usedChars = 0;

    const tryPick = (c) => {
      if (!c || pickedIds.has(c.id) || picked.length >= maxCount) return false;
      if (usedChars + c.len > maxTotalChars) return false;
      pickedIds.add(c.id);
      picked.push(c);
      usedChars += c.len;
      return true;
    };

    for (const c of poolRecent) {
      if (picked.length >= recentCap) break;
      tryPick(c);
    }
    for (const c of poolHits) {
      if (picked.length >= maxCount) break;
      tryPick(c);
    }
    if (picked.length < maxCount) {
      for (const c of poolRecent) {
        if (picked.length >= maxCount) break;
        tryPick(c);
      }
    }

    const n = picked.length;
    const avgLen = n ? Math.round(usedChars / n) : 0;
    const listCnt = picked.filter((s) => /\n\s*(?:\d+[.)、]|[-*•])/.test(s.text)).length;
    const newlineCnt = picked.reduce((sum, s) => sum + ((s.text.match(/\n/g) || []).length), 0);
    const recent7dCount = picked.filter((s) => s.isRecent).length;
    const styleCard = bm.styleCard && typeof bm.styleCard === 'object' && String(bm.styleCard.text || '').trim()
      ? bm.styleCard
      : null;

    return {
      handle: bm.handle,
      name: bm.name || bm.handle,
      samples: picked.map((s) => ({
        id: s.id,
        text: s.text,
        views: s.views,
        createdAt: s.createdAt,
        isRecent: s.isRecent,
      })),
      totalChars: usedChars,
      recent7dCount,
      totalArchived: rawPosts.length,
      avgLen,
      listRate: n ? listCnt / n : 0,
      newlineDensity: n ? newlineCnt / n : 0,
      detectedLang: detectSampleLang(picked),
      updatedAt: bm.updatedAt || 0,
      styleCard,
    };
  }

  function markBenchmarkVoiceUsed(acct, handle, now) {
    const bm = findBenchmark(acct, handle);
    if (!bm) return null;
    bm.lastUsedAsVoiceAt = Number.isFinite(now) ? now : Date.now();
    return bm;
  }

  function saveBenchmarkStyleCard(acct, handle, text, opts) {
    const bm = findBenchmark(acct, handle);
    if (!bm) return null;
    const o = opts || {};
    const ts = Number.isFinite(o.now) ? o.now : Date.now();
    const clean = String(text || '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_STYLE_CARD_LEN);
    bm.styleCard = clean
      ? {
          text: clean,
          updatedAt: ts,
          sampleCount: Number(o.sampleCount) || 0,
          isEdited: !!o.isEdited,
        }
      : null;
    return bm;
  }

  function sortBenchmarksForVoice(list) {
    return (Array.isArray(list) ? list : [])
      .filter((b) => b && b.handle)
      .slice()
      .sort((a, b) => {
        const ua = Number(a.lastUsedAsVoiceAt) || 0;
        const ub = Number(b.lastUsedAsVoiceAt) || 0;
        if (ua !== ub) return ub - ua;
        const ha = Array.isArray(a.posts) && a.posts.length > 0 ? 1 : 0;
        const hb = Array.isArray(b.posts) && b.posts.length > 0 ? 1 : 0;
        if (ha !== hb) return hb - ha;
        const va = Number(a.maxViews7d) || 0;
        const vb = Number(b.maxViews7d) || 0;
        if (va !== vb) return vb - va;
        return (Number(b.addedAt) || 0) - (Number(a.addedAt) || 0);
      });
  }

  /** 选择最久未更新的 1–2 个对标账号，供后台低频轮转同步（优先保鲜常用写作分身） */
  function pickNextStaleBenchmarks(acct, now, opts) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const b = ensureBenchmarksState(acct);
    const staleMs = (opts && opts.staleMs) || HOUR_MS;
    const maxCount = Math.max(1, Number(opts && opts.maxCount) || 2);
    return b.list
      .filter((item) => item && item.handle && (!item.updatedAt || ts - item.updatedAt >= staleMs))
      .slice()
      .sort((a, bItem) => {
        const ua = Number(a.lastUsedAsVoiceAt) || 0;
        const ub = Number(bItem.lastUsedAsVoiceAt) || 0;
        if ((ua > 0) !== (ub > 0)) return ub > 0 ? 1 : -1;
        if (ua > 0 && ub > 0 && ua !== ub) return ub - ua;
        return (a.updatedAt || 0) - (bItem.updatedAt || 0);
      })
      .slice(0, maxCount);
  }

  function isCacheFresh(bm, now) {
    if (!bm || !bm.updatedAt) return false;
    return (Number.isFinite(now) ? now : Date.now()) - bm.updatedAt < CACHE_TTL_MS;
  }

  function encodeBase64UrlUtf8(str) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(str, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeBase64UrlUtf8(code) {
    const b64 = String(code || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(pad, 'base64').toString('utf8');
    }
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  const VALID_TRACK_SET = new Set(PRESET_TRACKS.map((t) => t.id));

  /** 导出分身分享包（仅含轻配置 handle/name/track/可选 styleCard，不含任何推文、隐私或个人数据） */
  function exportBenchmarkPack(list, opts) {
    const o = opts || {};
    const includeStyleCards = o.includeStyleCards !== false;
    const lang = o.lang === 'en' ? 'en' : 'zh';
    const seen = new Set();
    const creators = [];
    for (const bm of Array.isArray(list) ? list : []) {
      const h = normalizeHandle(bm && bm.handle);
      if (!h) continue;
      const low = h.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      const track = VALID_TRACK_SET.has(bm && bm.track) ? bm.track : 'custom';
      const item = {
        handle: h,
        name: String((bm && bm.name) || h).trim().slice(0, 60) || h,
        track,
      };
      const cardText = includeStyleCards && bm && bm.styleCard && String(bm.styleCard.text || '').trim();
      if (cardText) {
        item.styleCard = cardText.slice(0, MAX_STYLE_CARD_LEN);
      }
      creators.push(item);
    }
    const title = String(o.title || (lang === 'en' ? 'X Growth Studio Persona Pack' : 'X Growth Studio · 写作分身包')).trim().slice(0, 60);
    const payload = { v: 1, title, creators };
    const json = JSON.stringify(payload);
    const code = PACK_PREFIX + encodeBase64UrlUtf8(json);
    const namesPreview = creators.slice(0, 8).map((c) => `${c.name}(@${c.handle})`).join(lang === 'en' ? ', ' : '、')
      + (creators.length > 8 ? (lang === 'en' ? `, +${creators.length - 8} more` : ` 等 ${creators.length} 位`) : '');
    const shareText = lang === 'en'
      ? `[${title} (${creators.length})]\nIncludes: ${namesPreview}\nCopy this message and open X Growth Studio → Watch → Import:\n${code}`
      : `【${title}（${creators.length}位）】\n含：${namesPreview}\n复制整段消息，打开 X Growth Studio「对标 → 导入」即可一键加入：\n${code}`;
    return { code, shareText, count: creators.length, json };
  }

  /** 解析粘贴的分身分享包（支持新旧版分享码和裸 JSON） */
  function parseBenchmarkPack(rawInput) {
    const raw = String(rawInput || '').trim();
    if (!raw) return { ok: false, error: 'empty' };
    let obj = null;
    const match = raw.match(/(?:X-GROWTH-STUDIO|HARVEY-X|XGURU)-PACK:v1:([A-Za-z0-9_-]+)/);
    if (match) {
      try {
        obj = JSON.parse(decodeBase64UrlUtf8(match[1]));
      } catch (e) {
        return { ok: false, error: 'invalid_code' };
      }
    } else if (raw.startsWith('{')) {
      try {
        obj = JSON.parse(raw);
      } catch (e) {
        return { ok: false, error: 'invalid_json' };
      }
    } else {
      return { ok: false, error: 'not_found' };
    }

    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.creators)) {
      return { ok: false, error: 'invalid_schema' };
    }
    const seen = new Set();
    const creators = [];
    for (const c of obj.creators) {
      const h = normalizeHandle(c && c.handle);
      if (!h) continue;
      const low = h.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      const track = VALID_TRACK_SET.has(c && c.track) ? c.track : 'custom';
      const cardText = c && typeof c.styleCard === 'string'
        ? c.styleCard.replace(/\r\n?/g, '\n').trim().slice(0, MAX_STYLE_CARD_LEN)
        : '';
      creators.push({
        handle: h,
        name: String((c && c.name) || h).trim().slice(0, 60) || h,
        track,
        styleCard: cardText || '',
      });
    }
    if (!creators.length) return { ok: false, error: 'no_valid_creators' };
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 60) : '';
    return { ok: true, title, creators };
  }

  /** 将解析后的分身包去重合并入本地对标库 */
  function importBenchmarkPack(acct, pack, opts) {
    const o = opts || {};
    const ts = Number.isFinite(o.now) ? o.now : Date.now();
    const updateExistingStyleCard = !!o.updateExistingStyleCard;
    const list = pack && Array.isArray(pack.creators) ? pack.creators : [];
    const addedHandles = [];
    const updatedHandles = [];
    const skippedHandles = [];
    for (const c of list) {
      const h = normalizeHandle(c && c.handle);
      if (!h) continue;
      const existing = findBenchmark(acct, h);
      const avatar = typeof c.avatar === 'string' ? c.avatar.trim() : '';
      if (!existing) {
        const entry = addBenchmark(acct, { handle: h, name: c.name || h, avatar, track: c.track || 'custom' }, ts);
        if (entry) {
          if (c.styleCard) {
            saveBenchmarkStyleCard(acct, entry.handle, c.styleCard, { now: ts, isEdited: false });
          }
          addedHandles.push(entry.handle);
        }
      } else {
        if (!existing.avatar && avatar) existing.avatar = avatar;
        if (updateExistingStyleCard && c.styleCard) {
          saveBenchmarkStyleCard(acct, existing.handle, c.styleCard, { now: ts, isEdited: false });
          updatedHandles.push(existing.handle);
        } else {
          skippedHandles.push(existing.handle);
        }
      }
    }
    return { addedHandles, updatedHandles, skippedHandles };
  }

  const api = {
    CACHE_TTL_MS,
    VOICE_SAMPLE_MAX_COUNT,
    VOICE_SAMPLE_MAX_CHARS,
    VOICE_SAMPLE_MAX_POST_CHARS,
    MAX_STYLE_CARD_LEN,
    PACK_PREFIX,
    PRESET_TRACKS,
    PRESET_CREATORS,
    normalizeHandle,
    trackLabel,
    ensureBenchmarksState,
    findBenchmark,
    addBenchmark,
    addPresetTrack,
    removeBenchmark,
    dismissCandidate,
    mergeBenchmarkProfile,
    mergeBenchmarkTweets,
    ingestPassiveTweets,
    getBenchmarkTopPosts,
    cleanVoiceTweetText,
    extractBenchmarkVoiceSamples,
    markBenchmarkVoiceUsed,
    saveBenchmarkStyleCard,
    sortBenchmarksForVoice,
    pickNextStaleBenchmarks,
    isCacheFresh,
    exportBenchmarkPack,
    parseBenchmarkPack,
    importBenchmarkPack,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { benchmarks: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
