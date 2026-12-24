/* One X composer in a dedicated background tab. Only the page's visible controls are used. */
(function (root) {
  'use strict';

  const handle = /^[A-Za-z0-9_]{1,15}$/;
  const statusPath = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})\/?$/;
  const article = 'article[data-testid="tweet"]';
  const same = (a,b) => !!a && String(a).toLowerCase() === String(b).toLowerCase();
  const normalize = text => String(text || '').replace(/\s+/g,' ').trim();
  const L = (cn,en) => root.XP.view?.L ? root.XP.view.L(cn,en) : cn;
  let busy = false;

  function statusLink(href) {
    if (!href) return null;
    try {
      const url = new URL(href,'https://x.com');
      return url.origin === 'https://x.com' ? statusPath.exec(url.pathname) : null;
    } catch { return null; }
  }

  function own(card, selector) {
    return Array.from(card.querySelectorAll(selector)).find(el => el.closest('article') === card &&
      !el.closest('div[role="link"], [data-testid="quoteTweet"]') &&
      (!el.checkVisibility || el.checkVisibility({visibilityProperty:true,opacityProperty:true})));
  }

  function permalink(card) {
    return statusLink(own(card,'time[datetime]')?.closest('a[href]')?.getAttribute('href'));
  }

  function hasMedia(scope) {
    return Array.from(scope.querySelectorAll('[data-testid="attachments"]')).some(slot =>
      slot.querySelector('img, video, [role="progressbar"], [style*="blob:"]'));
  }

  function occupied(doc) {
    if (doc.querySelector('[role="dialog"]') || hasMedia(doc) || doc.querySelector('dialog[open], [data-testid="pollCreator"]')) return true;
    return Array.from(doc.querySelectorAll('[data-testid="tweetTextarea_0"]')).some(el =>
      el === doc.activeElement || normalize(el.innerText || el.textContent) || el.querySelector('img'));
  }

  function findTarget(doc, id, author, owner) {
    const scope = doc.querySelector('[data-testid="primaryColumn"]') || doc;
    const matches = Array.from(scope.querySelectorAll(article)).filter(card => {
      if (card.parentElement?.closest('article')) return false;
      const hit = permalink(card);
      return hit && hit[2] === id && same(hit[1],author);
    });
    if (!matches.length) return null;
    if (matches.length !== 1) throw Error(L('无法唯一识别原帖','Ambiguous target post'));
    let post = root.XP.discoveryReader.extractDiscoveryPosts(doc).find(p => p.id === id);
    // Notifications may refer to replies, which the discovery list intentionally excludes.
    if (!post && root.XP.insights?.read) {
      const snapshot = root.XP.insights.read(doc);
      if (same(snapshot.handle, owner)) {
        post = snapshot.comments.find(p => p.id === id && same(p.inReplyToScreenName,owner));
      }
    }
    if (!post || !same(post.authorHandle,author) || post.isBlueVerified !== true || post.protectedAuthor) {
      throw Error(L('无法确认原帖或作者的蓝色认证','The original post or blue verification could not be confirmed'));
    }
    const card = matches[0];
    const button = own(card,'[data-testid="reply"]');
    if (!button) return null;
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') throw Error(L('该帖不允许回复','Replies are unavailable'));
    return {card, button, original:normalize(post.text)};
  }

  function matchesDialog(doc, target, id, author) {
    const dialogs = doc.querySelectorAll('[role="dialog"]');
    if (dialogs.length !== 1) return false;
    const dialog = dialogs[0];
    if (hasMedia(dialog) || dialog.querySelector('[data-testid="pollCreator"], [data-testid="tweetTextarea_1"]')) return false;
    const cards = Array.from(dialog.querySelectorAll(article)).filter(card => !card.parentElement?.closest('article'));
    if (!target) return cards.length === 0;
    if (cards.length !== 1 || !target.card.isConnected || !target.button.isConnected) return false;
    const parent = cards[0];
    const link = permalink(parent);
    if (link) return link[2] === id && same(link[1],author);
    // Some reply previews omit the permalink. Require both the original author and full body.
    const names = own(parent,'[data-testid="User-Name"]')?.innerText?.match(/@[A-Za-z0-9_]{1,15}\b/g) || [];
    return names.some(name => same(name.slice(1),author)) && !!target.original &&
      normalize(own(parent,'[data-testid="tweetText"]')?.innerText) === target.original;
  }

  async function send(job, controls = {}) {
    if (busy) return {ok:false,error:L('此页面正在处理另一条帖子','Composer already in use')};
    const {owner, text, authorHandle:author, replyToId} = job || {};
    const {current,beforeSubmit} = controls;
    const id = String(replyToId ?? '');
    const doc = root.document;
    if (!handle.test(owner || '') || typeof text !== 'string' || !text.trim() ||
        typeof current !== 'function' || typeof beforeSubmit !== 'function' ||
        (id ? !/^\d{1,25}$/.test(id) || !handle.test(author || '') || same(owner,author) : !!author)) {
      return {ok:false,error:L('账号、正文或回复目标无效','Invalid account, text or reply target')};
    }
    const route = id ? '/' + author + '/status/' + id : '/home';
    const valid = (composing=false) => {
      const url = new URL(root.location.href);
      const path = url.pathname.replace(/\/$/,'');
      const account = root.XP.insights?.account ? root.XP.insights.account(doc)
        : /^\/(\w{1,15})\/?$/.exec(doc.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href'))?.[1];
      return doc.visibilityState === 'hidden' && url.origin === 'https://x.com' &&
        (same(path,route) || (composing && path === '/compose/post')) &&
        same(account,owner) && current(owner) === true;
    };
    const changed = L('账号、页面或任务已变化，已停止','Account, page or task changed');
    const uncertain = L('发布结果不明，请在 X 核对。未重试。','Check X for the result. No retry attempted.');
    let approved = false;
    busy = true;
    try {
      let target = null;
      const deadline = Date.now() + 10000;
      while (true) {
        if (!valid()) return {ok:false,error:changed};
        if (occupied(doc)) return {ok:false,error:L('检测到已有编辑器或草稿，已停止','An editor or draft is already open')};
        if (!id || (target = findTarget(doc,id,author,owner))) break;
        if (Date.now() >= deadline) return {ok:false,error:L('未找到目标原帖或回复按钮','Target post or Reply button unavailable')};
        await new Promise(resolve=>setTimeout(resolve,250));
      }
      let asked = false;
      const safe = () => valid(true) && matchesDialog(doc,target,id,author);
      const result = await root.XP.share.fillComposerText(text.trim(), {
        strict:true, autoPublish:true, replyToId:id, replyButton:target?.button,
        // Chrome runs timers in a hidden tab about once a second, so the visible-page limits are too short.
        timings:{textPasteTimeout:6000, confirmTimeout:20000},
        beforeSubmit:async()=>{
          if (asked || !safe()) return false;
          asked = true;
          approved = await beforeSubmit() === true && safe();
          return approved;
        },
      });
      if (approved && result?.ok === true && result.published === true) {
        const link = statusLink(result.publicUrl);
        return link && same(link[1],owner) && link[2] !== id
          ? {ok:true,publicUrl:'https://x.com/' + link[1] + '/status/' + link[2]} : {ok:true};
      }
      if (approved || result?.needsCheck) return {ok:false,error:uncertain,needsCheck:true};
      return {ok:false,error:result?.error || L('无法确认撰写框或发布条件，已停止','Composer or final confirmation unavailable')};
    } catch (error) {
      return approved ? {ok:false,error:uncertain,needsCheck:true}
        : {ok:false,error:error?.message || changed};
    } finally {
      busy = false;
    }
  }
  root.XP = Object.assign(root.XP || {}, {composer:{send}});
})(typeof window !== 'undefined' ? window : globalThis);
