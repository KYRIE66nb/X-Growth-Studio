/* Read rendered X post cards only when the extension requests a matching search or post. */
(function (root) {
  'use strict';
  const MAX_POSTS = 60;
  const MAX_SCROLLS = 6;

  function pageIdentity(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (!['https://x.com', 'https://twitter.com'].includes(url.origin)) return '';
      const status = /^\/(?:[A-Za-z0-9_]+|i\/web)\/status\/(\d{1,25})\/?$/.exec(url.pathname);
      if (status) return 'post:' + status[1];
      const q = url.searchParams.get('q');
      if (url.pathname === '/search' && q && (url.searchParams.get('f') || 'top') === 'top') {
        return 'search:' + q;
      }
    } catch { /* Ignore unrelated URLs. */ }
    return '';
  }

  function visible(el) {
    return !!el && !el.closest('[hidden], [aria-hidden="true"]') &&
      (!el.checkVisibility || el.checkVisibility({visibilityProperty:true, opacityProperty:true}));
  }

  function metric(node) {
    if (!node) return 0;
    const units = { K:1e3, M:1e6, B:1e9, 千:1e3, 万:1e4, 萬:1e4, 亿:1e8, 億:1e8 };
    for (const value of [node.getAttribute('aria-label'), node.innerText]) {
      const match = String(value || '').replace(/[,，](?=\d{3}\b)/g, '')
        .match(/(\d+(?:[.,]\d+)?)\s*([KMB千萬万億亿](?![a-z]))?/i);
      if (match) return Math.round(Number(match[1].replace(',', '.')) * (units[match[2]?.toUpperCase()] || 1));
    }
    return 0;
  }

  function hasBlueBadge(header, win) {
    const badge = header.querySelector('[data-testid="icon-verified"]');
    if (!visible(badge) || !win?.getComputedStyle) return false;
    // A generic "verified" label alone also appears on organization badges.
    if (/business|organization|government|企业|组织|政府/i.test(badge.getAttribute('aria-label') || '')) return false;
    const style = win.getComputedStyle(badge);
    const color = style.fill && style.fill !== 'none' ? style.fill : style.color;
    const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
    return !!rgb && +rgb[3] >= 180 && +rgb[3] - +rgb[2] >= 35 && +rgb[2] - +rgb[1] >= 35;
  }

  function timeline(doc) {
    return doc.querySelector('[data-testid="primaryColumn"]') || doc;
  }

  function extractDiscoveryPosts(doc) {
    const posts = new Map();
    const scope = timeline(doc);
    for (const card of scope.querySelectorAll('article[data-testid="tweet"]')) {
      if (card.parentElement?.closest('article') || !visible(card) ||
          card.closest('[data-testid="placementTracking"]') ||
          card.querySelector('[data-testid="socialContext"]') ||
          card.querySelector('[data-testid="promotedIndicator"], [data-testid="replyingTo"]')) continue;

      // Never attribute the quoted card's content, timestamp or badge to the outer author.
      const own = el => el.closest('article') === card && !el.closest('div[role="link"], [data-testid="quoteTweet"]') && visible(el);
      const first = selector => Array.from(card.querySelectorAll(selector)).find(own);
      const header = first('[data-testid="User-Name"]');
      const body = first('[data-testid="tweetText"]');
      const time = first('time[datetime]');
      const anchor = time?.closest('a[href]');
      if (!header || !body || !anchor || header.querySelector('[data-testid="icon-lock"]') ||
          header.querySelector('[aria-label*="Protected" i], [aria-label*="受保护"], [aria-label*="已保护"]')) continue;
      const excluded = Array.from(card.querySelectorAll('span')).some(span => {
        if (span.closest('[data-testid="tweetText"], [data-testid="User-Name"], [role="group"]')) return false;
        return /^(?:Ad|Promoted|Sponsored|广告|廣告|推广|推廣|Replying to(?:\s+@.*)?|回复(?:\s*@.*)?|回覆(?:\s*@.*)?)$/i.test(span.innerText?.trim()) && own(span);
      });
      if (excluded) continue;
      const text = body.innerText?.trim();
      if (!text || /^RT\s+@/i.test(text)) continue;
      let url;
      try { url = new URL(anchor.getAttribute('href'), 'https://x.com'); } catch { continue; }
      const path = /^\/([a-zA-Z0-9_]{1,15})\/status\/(\d{1,25})\/?$/.exec(url.pathname);
      if (!path || !pageIdentity(url.href) || posts.has(path[2])) continue;
      const [, authorHandle, id] = path;
      const displayed = header.innerText?.match(/@[a-zA-Z0-9_]{1,15}\b/g)?.at(-1);
      if (displayed && displayed.slice(1).toLowerCase() !== authorHandle.toLowerCase()) continue;
      const blue = hasBlueBadge(header, doc.defaultView);
      posts.set(id, {
        id, authorHandle, text:text.slice(0,12000), lang:body.getAttribute('lang') || '',
        createdAt:Date.parse(time.getAttribute('datetime')) || 0,
        isBlueVerified:blue, verifiedType:blue ? 'Blue' : '', protectedAuthor:false, inReplyToStatusId:'',
        likes:metric(first('[data-testid="like"], [data-testid="unlike"]')),
        reposts:metric(first('[data-testid="retweet"], [data-testid="unretweet"]')),
        replies:metric(first('[data-testid="reply"]')),
        views:metric(first('a[href*="/analytics"]')),
      });
      if (posts.size >= MAX_POSTS) break;
    }
    return [...posts.values()];
  }

  function mountDiscoveryReader(win, chromeApi, clock = Date.now) {
    const posts = new Map();
    let identity = '', changedAt = 0, lastScroll = 0, scrolls = 0;
    // The background reader owns the overall timeout and disposes of the inactive tab.
    function collect(msg, sender, respond) {
      if (msg?.type !== 'xguru:discover-collect' || sender?.id !== chromeApi.runtime.id) return false;
      const expected = msg.postId ? 'post:' + msg.postId :
        'search:' + String(msg.query || '').trim() + ' -filter:replies -filter:retweets';
      const current = pageIdentity(win.location.href);
      const doc = win.document;
      if (current !== expected || doc.visibilityState !== 'hidden') {
        respond({ok:false, error:'Discovery page changed or opened'});
        return false;
      }
      if (msg.owner && win.XP?.insights) {
        const currentOwner = win.XP.insights.account(doc);
        if (!currentOwner) { respond({ok:true,ready:false,posts:[]}); return false; }
        if (currentOwner.toLowerCase() !== msg.owner.toLowerCase()) {
          respond({ok:false,error:'X account changed'});
          return false;
        }
      }
      const now = clock();
      if (current !== identity) {
        posts.clear();
        identity = current;
        changedAt = now;
        lastScroll = scrolls = 0;
      }
      const limit = msg.postId ? 1 : msg.limit === MAX_POSTS ? MAX_POSTS : 25;
      for (const post of extractDiscoveryPosts(doc)) {
        if (msg.postId && post.id !== msg.postId) continue;
        if (!posts.has(post.id)) changedAt = now;
        posts.set(post.id, post);
        if (posts.size >= limit) break;
      }
      const scope = timeline(doc);
      const empty = visible(scope.querySelector('[data-testid="emptyState"]'));
      const loaded = !msg.postId && !!scope.querySelector('article[data-testid="tweet"]');
      const more = loaded && posts.size < limit && limit > 25 && scrolls < MAX_SCROLLS && !empty;
      if (more && now - changedAt >= 400 && now - lastScroll >= 800) {
        win.scrollBy(0, Math.max(1200, (win.innerHeight || 800) * 2));
        lastScroll = now;
        scrolls++;
      }
      const settled = !more && (posts.size > 0 || loaded || empty) &&
        now - changedAt >= 800 && (!lastScroll || now - lastScroll >= 1200);
      respond({ok:true, ready:posts.size >= limit || settled, posts:[...posts.values()].slice(0,limit)});
      return false;
    }
    chromeApi.runtime.onMessage.addListener(collect);
    return {dispose: () => chromeApi.runtime.onMessage.removeListener(collect)};
  }

  const api = {pageIdentity, extractDiscoveryPosts, mountDiscoveryReader};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.XP = Object.assign(root.XP || {}, {discoveryReader:api});
    if (root.chrome?.runtime?.onMessage) mountDiscoveryReader(root, root.chrome);
  }
})(typeof window !== 'undefined' ? window : globalThis);
