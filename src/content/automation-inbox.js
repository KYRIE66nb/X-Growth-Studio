/* Visible notification cards only. This module does not navigate, click or send. */
(function (root) {
  'use strict';

  const MAX_PENDING = 100, MAX_SEEN = 1000;
  const user = value => /^@?(\w{1,15})$/.exec(String(value || '').trim())?.[1] || '';
  const key = value => user(value).toLowerCase();
  const visible = el => !!el && !el.closest('[hidden], [aria-hidden="true"]') &&
    (!el.checkVisibility || el.checkVisibility({visibilityProperty:true, opacityProperty:true}));
  const text = el => (el?.innerText || '').trim();
  const linkPath = el => {
    const href = el?.getAttribute('href') || '';
    return /^(?:https:\/\/(?:x|twitter)\.com)?(\/[^?#]*)/i.exec(href)?.[1] || '';
  };
  const profile = el => /^\/(\w{1,15})\/?$/.exec(linkPath(el))?.[1] || '';
  const quoted = 'div[role="link"], [data-testid="quoteTweet"]';
  const blocked = card => !visible(card) || card.parentElement?.closest('article, [data-testid="notification"]') ||
    card.closest('[data-testid="placementTracking"], [data-testid="quoteTweet"]') ||
    card.querySelector('[data-testid="promotedIndicator"], [data-testid="socialContext"]');

  function isOwner(doc, owner) {
    const link = profile(doc.querySelector('a[data-testid="AppTabBar_Profile_Link"]'));
    const label = text(doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]'));
    const button = label.split(/[\n\t]+/).map(line=>line.trim()).filter(line=>/^@\w{1,15}$/.test(line)).at(-1)
      || label.match(/(?:^|\s)@(\w{1,15})$/)?.[1];
    return owner && (link || button) && (!link || key(link) === key(owner)) && (!button || key(button) === key(owner));
  }

  function followers(card, owner, now) {
    if (blocked(card) || card.querySelector('[data-testid="tweetText"], article[data-testid="tweet"], [data-testid="quoteTweet"]')) return [];
    const time = card.querySelector('time[datetime]');
    const createdAt = time ? Date.parse(time.getAttribute('datetime')) : now;
    if (!Number.isFinite(createdAt) || createdAt > now) return [];
    let label = text(card).replace(/\s+/g,' ');
    const stamp = text(time);
    if (stamp && label.endsWith(stamp)) label = label.slice(0,-stamp.length).replace(/\s*·?\s*$/,'');
    if (!/(?:\bfollowed you|(?:开始|開始)?(?:关注|關注|追蹤)了?你)[.。!！]?$/i.test(label) ||
        /(?:^|\s)(?:unfollowed|no longer|hasn't|never|not)\b|取消关注|取消關注|取消追蹤|不再关注|不再關注|不再追蹤/i.test(label)) return [];
    const found = new Map();
    for (const a of card.querySelectorAll('a[href]')) {
      const handle = profile(a);
      if (!handle || key(handle) === key(owner) || !visible(a) ||
          /^(?:home|notifications|explore|search|settings|messages|i|compose|login|signup)$/i.test(handle)) continue;
      const name = text(a).slice(0,80) || found.get(key(handle))?.name || handle;
      found.set(key(handle), {handle,name,createdAt});
    }
    return [...found.values()];
  }

  function directReply(card, owner, now) {
    if (blocked(card)) return null;
    const own = el => el.closest('article') === card && !el.closest(quoted) && visible(el);
    const first = selector => Array.from(card.querySelectorAll(selector)).find(own);
    const time = first('time[datetime]');
    const match = /^\/(\w{1,15})\/status\/(\d{1,25})\/?$/.exec(linkPath(time?.closest('a[href]')));
    if (!match || key(match[1]) === key(owner)) return null;
    const [,handle,id] = match;
    const createdAt = Date.parse(time.getAttribute('datetime'));
    if (!Number.isFinite(createdAt) || createdAt > now) return null;
    const header = first('[data-testid="User-Name"]');
    const author = text(header).match(/@\w{1,15}\b/g)?.at(-1);
    if (key(author) !== key(handle) || header.querySelector('[data-testid="icon-lock"]')) return null;
    const body = text(first('[data-testid="tweetText"]'));
    if (!body || /^RT\s+@/i.test(body)) return null;
    let addressed = false;
    for (const el of card.querySelectorAll('[data-testid="replyingTo"], div, span')) {
      if (el.closest('[data-testid="tweetText"], [data-testid="User-Name"], [role="group"]') ||
          el.querySelector('[data-testid="tweetText"], time, [role="group"]') || !own(el)) continue;
      const label = text(el);
      if (/^(?:Ad|Promoted|Sponsored|广告|廣告|推广|推廣)$/i.test(label)) return null;
      const to = /^(?:Replying\s+to|正在回复|回复|回覆|回復)\s*@(\w{1,15})\b/i.exec(label);
      if (!to) continue;
      if (key(to[1]) !== key(owner) || label.slice(to[0].length).trim()) return null;
      for (const a of el.querySelectorAll('a[href]')) {
        const ref = /^\/(\w{1,15})(?:\/status\/\d+)?\/?$/.exec(linkPath(a));
        if (!ref || key(ref[1]) !== key(owner)) return null;
      }
      addressed = true;
    }
    return addressed ? {id,handle,text:body.slice(0,2000),createdAt} : null;
  }

  function scan(doc, owner, now=Date.now()) {
    const result = {owner:user(owner),ok:false,baselineEligible:false,followers:[],replies:[]};
    const path = doc?.location?.pathname || '';
    if (!/^\/notifications(?:\/mentions)?\/?$/.test(path) ||
        (doc.location.origin && !['https://x.com','https://twitter.com'].includes(doc.location.origin)) ||
        !isOwner(doc,result.owner)) return result;
    const main = doc.querySelector('[data-testid="primaryColumn"]') || doc.querySelector('main');
    if (!visible(main)) return result;
    const found = new Map(), comments = new Map();
    let loaded = false;
    // Undated notification cards lower in the timeline may be much older than the baseline.
    const atTop = (doc.scrollingElement?.scrollTop || 0) < 200;
    if (!path.includes('/mentions') && atTop) {
      for (const card of main.querySelectorAll('[data-testid="notification"]')) {
        if (!visible(card)) continue;
        loaded = true;
        for (const item of followers(card,owner,now)) found.set(key(item.handle),item);
      }
    }
    for (const card of main.querySelectorAll('article[data-testid="tweet"]')) {
      if (!visible(card)) continue;
      loaded = true;
      const item = directReply(card,owner,now);
      if (item) comments.set(item.id,item);
    }
    result.ok = loaded || visible(main.querySelector('[data-testid="emptyState"]'));
    result.baselineEligible = result.ok && !path.includes('/mentions') && atTop;
    result.followers = [...found.values()];
    result.replies = [...comments.values()];
    return result;
  }

  const array = x => Array.isArray(x) ? x : [];
  const identity = (kind,item) => kind === 'followers' ? key(item?.handle) : String(item?.id || '');
  const history = kind => kind === 'followers' ? 'seenFollowers' : 'seenReplies';
  const remember = (seen,id) => { seen.delete(id); seen.add(id); };

  function merge(state, snapshot, now=Date.now(), keywords='') {
    const owner = user(snapshot?.owner || state?.owner);
    if (!snapshot || snapshot.ok === false || (state?.owner && key(state.owner) !== key(owner))) return {...state};
    const denied = String(keywords || '').toLowerCase().split(/[\s,，;；、]+/).filter(Boolean);
    const excluded = item => denied.some(word => word.startsWith('@') ? key(item.handle) === key(word)
      : [item.handle,item.name,item.text].some(v=>v?.toLowerCase().includes(word)));
    const result = {...state,owner,lastScanAt:now,baselineAt:state?.baselineAt || 0};
    const all = snapshot.baselineEligible !== false;
    for (const kind of ['followers','replies']) {
      const followers = kind === 'followers';
      const seen = new Set(array(state?.[history(kind)]));
      const pending = [];
      for (const item of array(state?.[kind])) {
        remember(seen,identity(kind,item));
        if (!excluded(item)) pending.push(item);
      }
      for (const item of array(snapshot[kind])) {
        const id = identity(kind,item);
        if (!user(item?.handle) || (owner && key(item.handle) === key(owner)) ||
            (followers ? !all : !/^\d{1,25}$/.test(id) || !item.text?.trim())) continue;
        if (!seen.has(id) && !excluded(item) && (!followers ||
            (result.baselineAt && (!item.createdAt || item.createdAt >= result.baselineAt)))) pending.push({...item});
        remember(seen,id);
      }
      result[kind] = pending.sort((a,b)=>b.createdAt-a.createdAt).slice(0,MAX_PENDING);
      result[history(kind)] = [...seen].slice(-MAX_SEEN);
    }
    if (all && !result.baselineAt) result.baselineAt = now;
    return result;
  }

  function dismiss(state, kind, value) {
    if (kind !== 'followers' && kind !== 'replies') return {...state};
    const id = kind === 'followers' ? key(value) : String(value || '');
    if (!id || (kind === 'replies' && !/^\d{1,25}$/.test(id))) return {...state};
    const seen = new Set(array(state?.[history(kind)]));
    remember(seen,id);
    return {...state,[kind]:array(state?.[kind]).filter(item=>identity(kind,item) !== id),
      [history(kind)]:[...seen].slice(-MAX_SEEN)};
  }

  const api = {scan,merge,dismiss};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, {automationInbox:api});
})(typeof globalThis !== 'undefined' ? globalThis : this);
