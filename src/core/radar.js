/*
 * 个人圈层 24h 热点雷达：
 * 1. 从 X 时间线 / 探索 / 搜索 GraphQL 响应中提取推文（在 entry 层提前剔除广告）；
 * 2. 按曝光流速与综合互动指标打分，维持 24 小时滚动热帖池；
 * 3. 与当前创作者历史高表现内容做主题匹配，并从被动观测中发现潜在对标博主。
 */
(function (root) {
  'use strict';

  const HOUR_MS = 3600000;
  const DAY_MS = 86400000;
  const RADAR_WINDOW_MS = DAY_MS;
  const RADAR_MAX_ITEMS = 40;
  const RADAR_MIN_VIEWS = 500;
  const CANDIDATE_MAX = 8;

  const EN_STOPWORDS = new Set([
    'the', 'and', 'for', 'that', 'with', 'this', 'you', 'your', 'are', 'was', 'were',
    'from', 'have', 'has', 'had', 'not', 'but', 'can', 'will', 'just', 'like', 'about',
    'what', 'when', 'how', 'why', 'who', 'all', 'out', 'more', 'one', 'use', 'using',
    'into', 'than', 'then', 'they', 'their', 'them', 'been', 'being', 'here', 'there',
    'http', 'https', 'com', 'www',
  ]);

  const ZH_STOPWORDS = new Set([
    '这个', '那个', '我们', '你们', '他们', '自己', '就是', '不是', '可以', '一个', '一种',
    '还是', '因为', '所以', '如果', '但是', '然后', '或者', '已经', '现在', '今天', '最近',
    '其实', '真的', '觉得', '知道', '时候', '什么', '怎么', '为什么', '这样', '那样', '没有',
    '很多', '一些', '所有', '大家', '东西', '问题', '情况', '地方', '工作', '方式',
  ]);

  /** 判断 timeline entry / itemContent 是否为广告或推广帖 */
  function promotedTweetIdFrom(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const itemContent = (obj.content && obj.content.itemContent) || obj.itemContent || obj;
    const isPromoted = /^promoted-/i.test(String(obj.entryId || '')) ||
      !!(itemContent && (itemContent.promotedMetadata || itemContent.promoted_metadata)) ||
      !!obj.promotedMetadata ||
      !!obj.promoted_metadata;
    if (!isPromoted) return null;
    const res = (itemContent && (
      (itemContent.tweet_results && itemContent.tweet_results.result) ||
      (itemContent.tweetResult && itemContent.tweetResult.result) ||
      (itemContent.tweetResults && itemContent.tweetResults.result)
    )) || null;
    const tw = res && (res.tweet || res);
    const id = tw && (tw.rest_id || (tw.legacy && tw.legacy.id_str));
    return id ? String(id) : '';
  }

  function unwrapUser(tweet) {
    const uRes = tweet && (
      (tweet.core && tweet.core.user_results && tweet.core.user_results.result) ||
      (tweet.core && tweet.core.userResult && tweet.core.userResult.result) ||
      (tweet.author && tweet.author.result)
    );
    if (!uRes || typeof uRes !== 'object') return {};
    const legacy = uRes.legacy || {};
    const core = uRes.core || {};
    const avatar = (uRes.avatar && (uRes.avatar.image_url || uRes.avatar.imageUrl)) ||
      legacy.profile_image_url_https || legacy.profile_image_url || '';
    return {
      userId: String(uRes.rest_id || uRes.id || ''),
      handle: String(legacy.screen_name || core.screen_name || core.screenName || '').trim(),
      name: String(legacy.name || core.name || '').trim(),
      avatar: typeof avatar === 'string' && avatar.startsWith('http') ? avatar : '',
      verified: !!(uRes.is_blue_verified || legacy.verified),
      followers: Number(legacy.followers_count) || 0,
    };
  }

  function parseTweetCreatedAt(legacy, id) {
    if (legacy && legacy.created_at) {
      const ms = Date.parse(legacy.created_at);
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
    if (/^\d{15,20}$/.test(String(id || ''))) {
      try {
        return Number((BigInt(id) >> 22n) + 1288834974657n);
      } catch (e) { /* ignore */ }
    }
    return 0;
  }

  function detectMedia(legacy) {
    const list = (legacy && legacy.extended_entities && legacy.extended_entities.media) ||
      (legacy && legacy.entities && legacy.entities.media) || [];
    if (!Array.isArray(list) || !list.length) return 'none';
    if (list.some((m) => m && (m.type === 'video' || m.type === 'animated_gif'))) return 'video';
    return 'image';
  }

  function cleanTweetBody(raw) {
    return String(raw || '').replace(/https:\/\/t\.co\/\w+/g, '').trim();
  }

  /** 提取 X 平台内置 Grok 自动翻译结果（兼容 snake_case 与 Relay camelCase） */
  function extractTweetTranslation(tweet, originalText) {
    const trBox = (tweet && (tweet.grok_translated_post_with_availability || tweet.grokTranslatedPostWithAvailability)) || null;
    if (!trBox || typeof trBox !== 'object') {
      return { translatedText: '', translatedLang: '', sourceLang: '' };
    }
    const avail = trBox.is_available !== undefined ? trBox.is_available : trBox.isAvailable;
    if (avail === false) {
      return { translatedText: '', translatedLang: '', sourceLang: '' };
    }
    const data = (trBox.data && typeof trBox.data === 'object') ? trBox.data : trBox;
    const rawTrans = data.translation || data.preview_translation || data.previewTranslation || '';
    const translatedText = cleanTweetBody(rawTrans);
    if (!translatedText || translatedText === originalText) {
      return { translatedText: '', translatedLang: '', sourceLang: '' };
    }
    const translatedLang = String(data.destination_language || data.destinationLanguage || '').trim();
    const sourceLang = String(data.source_language || data.sourceLanguage || '').trim();
    return { translatedText, translatedLang, sourceLang };
  }

  /** 按当前界面语言挑选最适合展示的推文文本（优先使用 X 原生翻译，不匹配或无翻译时回退原文） */
  function pickDisplayText(tweet, lang) {
    if (!tweet) return '';
    const orig = String(tweet.text || '');
    const tr = String(tweet.translatedText || '').trim();
    if (!tr) return orig;
    const want = String(lang || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
    const dst = String(tweet.translatedLang || '').toLowerCase();
    if (!dst || dst.startsWith(want)) return tr;
    return orig;
  }

  /** 从单个 tweet_results.result 提取归一化推文结构 */
  function extractTweetResult(result) {
    if (!result || typeof result !== 'object') return null;
    const tweet = result.tweet || result;
    const legacy = tweet.legacy;
    if (!legacy || !legacy.id_str) return null;
    if (legacy.promotedMetadata || tweet.promotedMetadata) return null;

    const isRetweet = !!(legacy.retweeted_status_result || legacy.retweeted_status_id_str || /^RT\s+@/i.test(legacy.full_text || ''));
    const viewsRaw = tweet.views && tweet.views.count != null ? parseInt(tweet.views.count, 10) : NaN;
    const views = Number.isFinite(viewsRaw) && viewsRaw > 0 ? viewsRaw : 0;
    if (!views) return null;

    const user = unwrapUser(tweet);
    const id = String(legacy.id_str);
    const createdAt = parseTweetCreatedAt(legacy, id);
    if (!createdAt) return null;

    const noteText = tweet.note_tweet && tweet.note_tweet.note_tweet_results && tweet.note_tweet.note_tweet_results.result && tweet.note_tweet.note_tweet_results.result.text;
    const artRes = tweet.article && tweet.article.article_results && tweet.article.article_results.result;
    const articleTitle = artRes ? String(artRes.title || artRes.preview_text || '').trim() : '';
    const isArticle = !!artRes;
    const rawText = cleanTweetBody(noteText || legacy.full_text || articleTitle || '');
    const text = isArticle && articleTitle && !rawText.includes(articleTitle)
      ? `${articleTitle}${rawText ? ' — ' + rawText : ''}`
      : rawText;
    const tr = extractTweetTranslation(tweet, text);

    const likes = Math.max(0, Number(legacy.favorite_count) || 0);
    const retweets = Math.max(0, Number(legacy.retweet_count) || 0);
    const replies = Math.max(0, Number(legacy.reply_count) || 0);
    const bookmarks = Math.max(0, Number(legacy.bookmark_count) || 0);
    const isReply = !!(legacy.in_reply_to_status_id_str || legacy.in_reply_to_user_id_str);
    const qRes = (tweet.quoted_status_result && tweet.quoted_status_result.result) ||
      (tweet.quotedStatusResult && tweet.quotedStatusResult.result) || null;
    const qTw = qRes && (qRes.tweet || qRes);
    const quotedStatusId = String(
      legacy.quoted_status_id_str ||
      (qTw && (qTw.rest_id || (qTw.legacy && qTw.legacy.id_str))) ||
      ''
    );
    const authorHandle = user.handle || '';
    const url = authorHandle ? `https://x.com/${authorHandle}/status/${id}` : `https://x.com/i/web/status/${id}`;

    return {
      id,
      authorHandle,
      authorName: user.name || authorHandle,
      authorAvatar: user.avatar || '',
      authorVerified: !!user.verified,
      authorUserId: user.userId || '',
      authorFollowers: user.followers || 0,
      views,
      likes,
      retweets,
      replies,
      bookmarks,
      createdAt,
      text,
      translatedText: tr.translatedText,
      translatedLang: tr.translatedLang,
      sourceLang: tr.sourceLang,
      media: detectMedia(legacy),
      isReply,
      isRetweet,
      isArticle,
      quotedStatusId,
      url,
    };
  }

  /**
   * 递归从任意 X GraphQL 响应中提取非广告推文列表。
   * 在 timeline entry 层先检查 promotedMetadata，防止推广帖混入池中。
   */
  function extractTimelineTweets(json) {
    const byId = new Map();
    const promotedIds = new Set();

    function walk(obj) {
      if (!obj || typeof obj !== 'object') return;
      const promotedId = promotedTweetIdFrom(obj);
      if (promotedId !== null) {
        if (promotedId) {
          promotedIds.add(promotedId);
          byId.delete(promotedId);
        }
        return;
      }

      const res = (obj.tweet_results && obj.tweet_results.result) ||
        (obj.tweetResult && obj.tweetResult.result) ||
        (obj.tweetResults && obj.tweetResults.result) ||
        (obj.quoted_status_result && obj.quoted_status_result.result) ||
        (obj.quotedStatusResult && obj.quotedStatusResult.result);
      if (res) {
        const item = extractTweetResult(res);
        if (item && !promotedIds.has(item.id)) {
          const prev = byId.get(item.id);
          if (!prev || item.views >= prev.views) byId.set(item.id, item);
        }
      }

      if (Array.isArray(obj)) {
        for (let i = 0; i < obj.length; i++) walk(obj[i]);
      } else {
        const keys = Object.keys(obj);
        for (let i = 0; i < keys.length; i++) {
          const v = obj[keys[i]];
          if (v && typeof v === 'object') walk(v);
        }
      }
    }

    walk(json);
    return [...byId.values()];
  }

  /** 计算推文的曝光流速（views/h）与综合爆款分（0–100） */
  function scoreTweet(t, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const createdAt = Number(t && t.createdAt) || ts;
    const hours = Math.max((ts - createdAt) / HOUR_MS, 0.1);
    const views = Math.max(0, Number(t && t.views) || 0);
    const likes = Math.max(0, Number(t && t.likes) || 0);
    const retweets = Math.max(0, Number(t && t.retweets) || 0);
    const replies = Math.max(0, Number(t && t.replies) || 0);
    const bookmarks = Math.max(0, Number(t && t.bookmarks) || 0);

    const velocity = views / hours;
    const velocityScore = Math.min(velocity / 50000, 1) * 40;
    const engagements = likes + retweets + replies;
    const engRate = views > 0 ? engagements / views : 0;
    const engagementScore = Math.min(engRate / 0.1, 1) * 25;
    const rtRatio = likes > 0 ? retweets / likes : 0;
    const rtScore = Math.min(rtRatio / 0.5, 1) * 20;
    const bmRatio = likes > 0 ? bookmarks / likes : 0;
    const bmScore = Math.min(bmRatio / 0.3, 1) * 15;
    const score = Math.min(100, Math.round(velocityScore + engagementScore + rtScore + bmScore));

    return { velocity, engRate, score };
  }

  const VELOCITY_TIERS = [
    { id: 'sprout', min: 0, zh: '刚发芽', en: 'Sprout' },
    { id: 'surging', min: 1000, zh: '起量中', en: 'Trending' },
    { id: 'viral', min: 10000, zh: '核爆级', en: 'Viral' },
  ];

  /** 按曝光流速划分 3 档势能等级（<1K 绿 / 1K–10K 橙 / >=10K 红） */
  function classifyVelocityTier(velocity) {
    const v = Number(velocity) || 0;
    if (v >= 10000) return 'viral';
    if (v >= 1000) return 'surging';
    return 'sprout';
  }

  /** 格式化曝光流速展示（如 341/h、1.8k/h、128k/h、1.2M/h） */
  function formatVelocity(v) {
    const n = Math.max(0, Number(v) || 0);
    if (n < 1000) return `${Math.round(n)}/h`;
    if (n < 1000000) {
      const k = n / 1000;
      const s = k >= 100 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, '');
      return `${s}k/h`;
    }
    const m = n / 1000000;
    const s = m >= 100 ? String(Math.round(m)) : m.toFixed(1).replace(/\.0$/, '');
    return `${s}M/h`;
  }

  /** 生成单条推文的纯本地流速洞察、情绪状态语与数据归因 */
  function buildVelocityInsight(tweet, now, lang) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const isEn = String(lang || 'zh').toLowerCase().startsWith('en');
    const createdAt = Number(tweet && tweet.createdAt) || ts;
    const ageMs = Math.max(0, ts - createdAt);
    const views = Math.max(0, Number(tweet && tweet.views) || 0);
    const likes = Math.max(0, Number(tweet && tweet.likes) || 0);
    const retweets = Math.max(0, Number(tweet && tweet.retweets) || 0);
    const replies = Math.max(0, Number(tweet && tweet.replies) || 0);
    const bookmarks = Math.max(0, Number(tweet && tweet.bookmarks) || 0);

    const sc = scoreTweet(tweet, ts);
    const velocity = sc.velocity;
    const engRate = sc.engRate;
    const score = sc.score;
    const tier = classifyVelocityTier(velocity);
    const velocityLabel = formatVelocity(velocity);
    const bmRatio = likes > 0 ? bookmarks / likes : 0;
    const rtRatio = likes > 0 ? retweets / likes : 0;
    const replyRatio = likes > 0 ? replies / likes : 0;

    const moodMap = {
      sprout: isEn ? 'Warming up' : '刚冒头，还在热身',
      surging: isEn ? 'Trending fast' : '正在起量，势头很猛',
      viral: isEn ? 'Going viral!' : '流量起飞！超级大爆款',
    };
    const tierMood = moodMap[tier] || moodMap.sprout;

    let attribution;
    if (likes >= 5 && bmRatio >= 0.35) {
      const pct = Math.round(bmRatio * 100);
      attribution = isEn ? `Save-heavy · ${pct}% save/like` : `干货收藏型 · 藏赞比 ${pct}%`;
    } else if (likes >= 5 && rtRatio >= 0.28) {
      const pct = Math.round(rtRatio * 100);
      attribution = isEn ? `Share-driven · ${pct}% RT/like` : `裂变传播型 · 转赞比 ${pct}%`;
    } else if (likes >= 5 && replyRatio >= 0.35) {
      attribution = isEn ? 'High-debate · active replies' : '强讨论型 · 评论活跃';
    } else if (views >= 200 && engRate >= 0.05) {
      const pct = (engRate * 100).toFixed(1);
      attribution = isEn ? `Strong engagement · ${pct}%` : `高互动拉动 · 互动率 ${pct}%`;
    } else if (velocity >= 2000) {
      attribution = isEn ? 'Algo boost · rapid reach' : '算法强推中 · 曝光增速极快';
    } else if (ageMs < 2 * HOUR_MS) {
      attribution = isEn ? 'Fresh post · early momentum' : '发布初期 · 观察首波势能';
    } else {
      attribution = isEn ? 'Steady organic pace' : '自然扩散 · 势能平稳';
    }

    return {
      velocity,
      velocityLabel,
      score,
      tier,
      tierMood,
      attribution,
      engRate,
      bmRatio,
      rtRatio,
      replyRatio,
      ageMs,
      views,
      likes,
      retweets,
      replies,
      bookmarks,
      createdAt,
    };
  }

  /** 解析 DOM aria-label 或缩写计数（支持 K/M/B 与 万/亿） */
  function parseCompactMetricCount(raw) {
    const s = String(raw || '').trim();
    if (!s) return 0;
    const m = s.match(/(\d+(?:[.,\s\u00a0\u202f]\d{3})*(?:[.,]\d+)?|\d+(?:\.\d+)?)(?:\s*([KMBkmb](?![A-Za-z])|[万亿]))?/);
    if (!m) return 0;
    let numStr = m[1].replace(/[\s\u00a0\u202f]/g, '');
    const unit = m[2] ? m[2].toUpperCase() : '';
    if (unit) {
      if (numStr.includes(',') && !numStr.includes('.')) {
        const parts = numStr.split(',');
        numStr = parts.length === 2 && parts[1].length <= 2 ? `${parts[0]}.${parts[1]}` : parts.join('');
      } else {
        numStr = numStr.replace(/,/g, '');
      }
      const val = parseFloat(numStr);
      if (!Number.isFinite(val)) return 0;
      const mult = unit === 'K' ? 1e3 : unit === 'M' ? 1e6 : unit === 'B' ? 1e9 : unit === '万' ? 1e4 : unit === '亿' ? 1e8 : 1;
      return Math.round(val * mult);
    }
    const cleanInt = numStr.replace(/[.,]/g, '');
    const n = parseInt(cleanInt, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  /** 未命中 GraphQL 缓存时，从推文 DOM 节点提取基础计数与 Snowflake 时间作为兜底 */
  function extractDomTweetMetrics(target, now) {
    if (!target || !target.tweetContainer) return null;
    const container = target.tweetContainer;
    const tweetId = String((target.linkInfo && target.linkInfo.id) || '').trim();

    const isOwnNode = (el) => {
      if (!el) return false;
      if (typeof el.closest === 'function') {
        const owner = el.closest('article[data-testid="tweet"], article');
        if (owner && owner !== container) return false;
      }
      return true;
    };

    const queryOwn = (selector) => {
      if (typeof container.querySelectorAll !== 'function') return null;
      const list = container.querySelectorAll(selector);
      for (let i = 0; i < list.length; i++) {
        if (isOwnNode(list[i])) return list[i];
      }
      return null;
    };

    const readElMetric = (el) => {
      if (!el) return 0;
      const aria = typeof el.getAttribute === 'function' ? el.getAttribute('aria-label') : '';
      const fromAria = parseCompactMetricCount(aria);
      if (fromAria > 0) return fromAria;
      return parseCompactMetricCount(el.textContent || '');
    };

    const findByAria = (re) => {
      if (typeof container.querySelectorAll !== 'function') return null;
      const nodes = container.querySelectorAll('a[aria-label], button[aria-label]');
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (!isOwnNode(el)) continue;
        const aria = typeof el.getAttribute === 'function' ? String(el.getAttribute('aria-label') || '') : '';
        if (re.test(aria)) return el;
      }
      return null;
    };

    const viewsEl = queryOwn('a[href*="/analytics"], [data-testid="analytics"]') ||
      findByAria(/\bviews?\b|次查看|浏览|观看/i);
    const likesEl = queryOwn('[data-testid="like"], [data-testid="unlike"], [data-engagement-action="like"]') ||
      findByAria(/\blikes?\b|喜欢|点赞/i);
    const rtsEl = queryOwn('[data-testid="retweet"], [data-testid="unretweet"], [data-engagement-action="retweet"]') ||
      findByAria(/\breposts?\b|\bretweets?\b|转[发帖]/i);
    const repliesEl = queryOwn('[data-testid="reply"], [data-engagement-action="reply"]') ||
      findByAria(/\brepl(?:y|ies)\b|回复/i);
    const bmEl = queryOwn('[data-testid="bookmark"], [data-testid="removeBookmark"], [data-engagement-action="bookmark"]') ||
      findByAria(/\bbookmarks?\b|书签|收藏/i);

    const views = readElMetric(viewsEl);
    if (!views) return null;

    let createdAt = 0;
    const timeEl = target.timeEl || queryOwn('time[datetime]');
    if (timeEl && typeof timeEl.getAttribute === 'function') {
      const dt = timeEl.getAttribute('datetime');
      if (dt) {
        const ms = Date.parse(dt);
        if (Number.isFinite(ms) && ms > 0) createdAt = ms;
      }
    }
    if (!createdAt && tweetId) {
      createdAt = parseTweetCreatedAt(null, tweetId);
    }
    const maxFuture = (Number.isFinite(now) ? now : Date.now()) + DAY_MS;
    if (!createdAt || createdAt > maxFuture) return null;

    return {
      id: tweetId,
      views,
      likes: readElMetric(likesEl),
      retweets: readElMetric(rtsEl),
      replies: readElMetric(repliesEl),
      bookmarks: readElMetric(bmEl),
      createdAt,
      fromDom: true,
    };
  }

  function tokenizeText(text) {
    const s = String(text || '').toLowerCase();
    const tokens = new Set();
    const enMatches = s.match(/[a-z][a-z0-9_+-]{1,20}/g) || [];
    for (const w of enMatches) {
      if (!EN_STOPWORDS.has(w) && w.length >= 2) tokens.add(w);
    }
    const zhRuns = s.match(/[\u4e00-\u9fff]{2,}/g) || [];
    for (const run of zhRuns) {
      if (run.length <= 4 && !ZH_STOPWORDS.has(run)) tokens.add(run);
      for (let len = 2; len <= 3; len++) {
        for (let i = 0; i <= run.length - len; i++) {
          const gram = run.slice(i, i + len);
          if (!ZH_STOPWORDS.has(gram)) tokens.add(gram);
        }
      }
    }
    return tokens;
  }

  function detectDominantLang(text) {
    const s = String(text || '');
    const zhCount = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    const enCount = (s.match(/[A-Za-z]/g) || []).length;
    return zhCount >= 6 || zhCount * 3 >= enCount ? 'zh' : 'en';
  }

  /** 从用户历史高曝光/高互动原创帖提炼关键词与语言画像 */
  function extractCreatorProfile(myPosts) {
    const originals = (Array.isArray(myPosts) ? myPosts : [])
      .filter((p) => p && p.kind !== 'reply' && String(p.text || '').trim().length >= 8)
      .slice()
      .sort((a, b) => ((Number(b.impV) || Number(b.impressions) || 0) - (Number(a.impV) || Number(a.impressions) || 0)))
      .slice(0, 15);

    if (!originals.length) return { keywords: [], keywordWeights: {}, lang: 'zh' };

    const weights = new Map();
    let zhVotes = 0;
    originals.forEach((p, idx) => {
      const w = Math.max(1, 15 - idx);
      if (detectDominantLang(p.text) === 'zh') zhVotes++;
      for (const tok of tokenizeText(p.text)) {
        weights.set(tok, (weights.get(tok) || 0) + w);
      }
    });

    const sorted = [...weights.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 48);
    const keywordWeights = {};
    const keywords = [];
    for (const [k, v] of sorted) {
      keywordWeights[k] = v;
      keywords.push(k);
    }
    return {
      keywords,
      keywordWeights,
      lang: zhVotes >= Math.ceil(originals.length / 2) ? 'zh' : 'en',
    };
  }

  /** 计算单条热点帖与创作者历史方向的匹配度 */
  function matchRelevance(tweet, profile) {
    if (!profile || !profile.keywords || !profile.keywords.length) {
      return { matchScore: 0, isHighMatch: false, matchedTerms: [] };
    }
    const toks = tokenizeText(tweet && tweet.text);
    if (tweet && tweet.translatedText) {
      for (const tk of tokenizeText(tweet.translatedText)) toks.add(tk);
    }
    const matched = [];
    let weightSum = 0;
    for (const tok of toks) {
      const w = profile.keywordWeights[tok];
      if (w) {
        weightSum += w;
        if (matched.length < 4 && !matched.some((m) => m.includes(tok) || tok.includes(m))) {
          matched.push(tok);
        }
      }
    }
    const langMatch = detectDominantLang((tweet && (tweet.translatedText || tweet.text)) || '') === profile.lang;
    const matchScore = Math.min(100, Math.round(weightSum * 1.4 + (langMatch && matched.length ? 12 : 0)));
    const isHighMatch = matched.length >= 2 || matchScore >= 24;
    return { matchScore, isHighMatch, matchedTerms: matched };
  }

  /** 将新拦截到的时间线推文合并入 24h 本地热帖池 */
  function mergeRadar(prevRadar, incomingTweets, myPosts, myHandle, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const cutoff = ts - RADAR_WINDOW_MS;
    const selfLower = String(myHandle || '').toLowerCase();
    const profile = extractCreatorProfile(myPosts);
    const byId = new Map();

    const prevItems = prevRadar && Array.isArray(prevRadar.items) ? prevRadar.items : [];
    for (const item of prevItems) {
      if (!item || !item.id) continue;
      if (item.createdAt < cutoff) continue;
      if (selfLower && String(item.authorHandle || '').toLowerCase() === selfLower) continue;
      byId.set(item.id, Object.assign({}, item));
    }

    for (const raw of Array.isArray(incomingTweets) ? incomingTweets : []) {
      if (!raw || !raw.id) continue;
      if (raw.isRetweet || raw.isReply) continue;
      if (!raw.authorHandle || !raw.text) continue;
      if (selfLower && raw.authorHandle.toLowerCase() === selfLower) continue;
      if (raw.createdAt < cutoff || raw.views < RADAR_MIN_VIEWS) continue;

      const prev = byId.get(raw.id);
      if (prev) {
        const hasNewTrans = !!(raw && raw.translatedText);
        const merged = Object.assign({}, prev, raw, {
          views: Math.max(prev.views || 0, raw.views || 0),
          likes: Math.max(prev.likes || 0, raw.likes || 0),
          retweets: Math.max(prev.retweets || 0, raw.retweets || 0),
          replies: Math.max(prev.replies || 0, raw.replies || 0),
          bookmarks: Math.max(prev.bookmarks || 0, raw.bookmarks || 0),
          translatedText: hasNewTrans ? raw.translatedText : (prev.translatedText || ''),
          translatedLang: hasNewTrans ? (raw.translatedLang || '') : (prev.translatedLang || ''),
          sourceLang: hasNewTrans ? (raw.sourceLang || '') : (prev.sourceLang || ''),
          seenAt: ts,
        });
        byId.set(raw.id, merged);
      } else {
        byId.set(raw.id, Object.assign({}, raw, { seenAt: ts }));
      }
    }

    const scored = [...byId.values()].map((t) => {
      const sc = scoreTweet(t, ts);
      const rel = matchRelevance(t, profile);
      return Object.assign({}, t, sc, rel);
    });

    scored.sort((a, b) => {
      const rankA = a.velocity * (a.isHighMatch ? 1.15 : 1);
      const rankB = b.velocity * (b.isHighMatch ? 1.15 : 1);
      return rankB - rankA || b.score - a.score;
    });

    return {
      items: scored.slice(0, RADAR_MAX_ITEMS),
      updatedAt: ts,
      lastAutoSyncAt: (prevRadar && prevRadar.lastAutoSyncAt) || 0,
    };
  }

  /** 从时间线被动观测中筛选“同频高爆款博主”作为候选对标推荐 */
  function discoverCandidates(tweets, benchmarks, myHandle, prevCandidates, dismissed, now) {
    const ts = Number.isFinite(now) ? now : Date.now();
    const selfLower = String(myHandle || '').toLowerCase();
    const bmSet = new Set(
      (Array.isArray(benchmarks) ? benchmarks : [])
        .map((b) => String(b && b.handle || '').toLowerCase())
        .filter(Boolean)
    );
    const dismissedSet = new Set(
      (Array.isArray(dismissed) ? dismissed : [])
        .map((h) => String(h || '').toLowerCase())
        .filter(Boolean)
    );
    const byHandle = new Map();

    for (const c of Array.isArray(prevCandidates) ? prevCandidates : []) {
      if (!c || !c.handle) continue;
      const key = c.handle.toLowerCase();
      if (key === selfLower || bmSet.has(key) || dismissedSet.has(key)) continue;
      if (c.updatedAt && ts - c.updatedAt > 7 * DAY_MS) continue;
      byHandle.set(key, Object.assign({}, c));
    }

    for (const t of Array.isArray(tweets) ? tweets : []) {
      if (!t || t.isRetweet || t.isReply || !t.authorHandle) continue;
      const key = t.authorHandle.toLowerCase();
      if (key === selfLower || bmSet.has(key) || dismissedSet.has(key)) continue;
      const sc = scoreTweet(t, ts);
      if (sc.velocity < 1000 && (t.views || 0) < 10000) continue;

      const cur = byHandle.get(key) || {
        handle: t.authorHandle,
        name: t.authorName || t.authorHandle,
        avatar: t.authorAvatar || '',
        userId: t.authorUserId || '',
        maxViews: 0,
        maxVelocity: 0,
        hitIds: [],
        updatedAt: ts,
      };
      if (t.authorName) cur.name = t.authorName;
      if (t.authorAvatar) cur.avatar = t.authorAvatar;
      if (t.authorUserId) cur.userId = t.authorUserId;
      cur.maxViews = Math.max(cur.maxViews || 0, t.views || 0);
      cur.maxVelocity = Math.max(cur.maxVelocity || 0, Math.round(sc.velocity));
      cur.hitIds = Array.isArray(cur.hitIds) ? cur.hitIds : [];
      if (!cur.hitIds.includes(t.id)) cur.hitIds.push(t.id);
      if (cur.hitIds.length > 10) cur.hitIds = cur.hitIds.slice(-10);
      cur.hits = cur.hitIds.length;
      cur.updatedAt = ts;
      byHandle.set(key, cur);
    }

    return [...byHandle.values()]
      .sort((a, b) => (b.hits || 1) - (a.hits || 1) || (b.maxVelocity || 0) - (a.maxVelocity || 0))
      .slice(0, CANDIDATE_MAX);
  }

  const api = {
    RADAR_WINDOW_MS,
    RADAR_MAX_ITEMS,
    RADAR_MIN_VIEWS,
    VELOCITY_TIERS,
    promotedTweetIdFrom,
    extractTweetTranslation,
    pickDisplayText,
    extractTweetResult,
    extractTimelineTweets,
    scoreTweet,
    classifyVelocityTier,
    formatVelocity,
    buildVelocityInsight,
    parseCompactMetricCount,
    extractDomTweetMetrics,
    extractCreatorProfile,
    matchRelevance,
    mergeRadar,
    discoverCandidates,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { radar: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
