/* Shared filters for visible posts and model suggestions. */
(function(root) {
  'use strict';
  const BLACKLIST_REASONS = ['bot', 'spam', 'skip'];
  const MAX_BLACKLIST_ITEMS = 500;
  const MAX_HISTORY_IDS = 400;
  function normalizeHandle(raw) {
    const s = String(raw || '').trim().replace(/^@+/, '');
    return /^[A-Za-z0-9_]{1,15}$/.test(s) ? s : '';
  }
  function normalizeReason(reason) {
    return BLACKLIST_REASONS.includes(reason) ? reason : 'skip';
  }

  function ensureReplyGuardState(acct) {
    if (!acct || typeof acct !== 'object') {
      return { blacklist: [], repliedIds: [], skippedIds: [], lastScanAt: 0, lastPeekAt: 0, peekDay: '', peekCount: 0, mutedUntil: 0 };
    }
    if (!acct.replyGuard || typeof acct.replyGuard !== 'object') {
      acct.replyGuard = { blacklist: [], repliedIds: [], skippedIds: [], lastScanAt: 0, lastPeekAt: 0, peekDay: '', peekCount: 0, mutedUntil: 0 };
    }
    const rg = acct.replyGuard;
    if (!Array.isArray(rg.blacklist)) rg.blacklist = [];
    if (!Array.isArray(rg.repliedIds)) rg.repliedIds = [];
    if (!Array.isArray(rg.skippedIds)) rg.skippedIds = [];
    rg.lastScanAt = Number(rg.lastScanAt) || 0;
    rg.lastPeekAt = Number(rg.lastPeekAt) || 0;
    rg.peekDay = typeof rg.peekDay === 'string' ? rg.peekDay : '';
    rg.peekCount = Number(rg.peekCount) || 0;
    rg.mutedUntil = Number(rg.mutedUntil) || 0;
    return rg;
  }

  function isBlacklisted(acct, handle) {
    const clean = normalizeHandle(handle);
    if (!clean) return false;
    const low = clean.toLowerCase();
    const rg = ensureReplyGuardState(acct);
    return rg.blacklist.some((item) => item && String(item.handle || '').toLowerCase() === low);
  }

  function addToBlacklist(acct, entry, now) {
    const o = typeof entry === 'string' ? { handle: entry } : (entry || {});
    const clean = normalizeHandle(o.handle);
    if (!clean) return null;
    const rg = ensureReplyGuardState(acct);
    const low = clean.toLowerCase();
    const ts = Number.isFinite(now) ? now : Date.now();
    const nextItem = {
      handle: clean,
      name: String(o.name || '').trim().slice(0, 64),
      reason: normalizeReason(o.reason),
      addedAt: ts,
    };
    const idx = rg.blacklist.findIndex((x) => x && String(x.handle || '').toLowerCase() === low);
    if (idx >= 0) {
      rg.blacklist[idx] = Object.assign({}, rg.blacklist[idx], nextItem);
    } else {
      rg.blacklist.unshift(nextItem);
      if (rg.blacklist.length > MAX_BLACKLIST_ITEMS) {
        rg.blacklist = rg.blacklist.slice(0, MAX_BLACKLIST_ITEMS);
      }
    }
    return nextItem;
  }

  function removeFromBlacklist(acct, handle) {
    const clean = normalizeHandle(handle);
    if (!clean) return false;
    const low = clean.toLowerCase();
    const rg = ensureReplyGuardState(acct);
    const prevLen = rg.blacklist.length;
    rg.blacklist = rg.blacklist.filter((x) => !x || String(x.handle || '').toLowerCase() !== low);
    return rg.blacklist.length !== prevLen;
  }

  function pushUniqueLimited(list, id, maxLen) {
    const s = String(id || '').trim();
    if (!s) return;
    if (!list.includes(s)) {
      list.push(s);
      if (list.length > maxLen) list.splice(0, list.length - maxLen);
    }
  }

  function markReplied(acct, tweetId) {
    const rg = ensureReplyGuardState(acct);
    pushUniqueLimited(rg.repliedIds, tweetId, MAX_HISTORY_IDS);
    return rg;
  }

  function markSkipped(acct, tweetId) {
    const rg = ensureReplyGuardState(acct);
    pushUniqueLimited(rg.skippedIds, tweetId, MAX_HISTORY_IDS);
    return rg;
  }

  function isBlue(post) {
    return post?.isBlueVerified === true && !post.protectedAuthor &&
      /^(blue|individual|none)?$/i.test(String(post.verifiedType || ''));
  }
  function hasOwnReplyInGraph(graph, targetTweetId, myHandle) {
    const tid = String(targetTweetId || '').trim();
    const myLow = normalizeHandle(myHandle).toLowerCase();
    if (!tid || !myLow || !graph || !graph.byId) return false;
    const iter = graph.byId instanceof Map ? graph.byId.values() : Object.values(graph.byId);
    for (const node of iter) {
      if (!node || !node.id) continue;
      if (String(node.authorHandle || '').toLowerCase() !== myLow) continue;
      if (String(node.inReplyToStatusId || '') === tid) return true;
    }
    return false;
  }
  function extractJsonArrayText(rawText) {
    const raw = String(rawText || '').trim();
    if (!raw) return '';
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      const inner = fenced[1].trim();
      if (inner.startsWith('[')) return inner;
    }
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    if (start >= 0 && end > start) return raw.slice(start, end + 1);
    return '';
  }
  const api={normalizeHandle,ensureReplyGuardState,isBlacklisted,addToBlacklist,removeFromBlacklist,markReplied,markSkipped,isBlue,hasOwnReplyInGraph,extractJsonArrayText};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  else root.XP=Object.assign(root.XP||{},{replyGuard:api});
})(globalThis);
