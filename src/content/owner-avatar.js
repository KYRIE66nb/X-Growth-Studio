/* Read the signed-in user's portrait only from X's own account controls. */
(function (root) {
  'use strict';

  function url(src) {
    if (typeof src !== 'string' || !/^https:\/\/pbs\.twimg\.com\/(?:profile_images|default_profile_images)\/[\w./-]+(?:\?[^\s"'<>#]*)?$/.test(src)) return '';
    return src.split('?')[0].split('/').includes('..') ? '' : src;
  }

  function imageIn(scope, handle) {
    if (!scope?.querySelectorAll || scope.closest('article, [data-testid="quoteTweet"]')) return '';
    function eligible(el) {
      if (el.closest('[hidden]') ||
          (el.checkVisibility && !el.checkVisibility({ visibilityProperty:true, opacityProperty:true }))) return false;
      const owner = el.closest('[data-testid^="UserAvatar-Container-"]');
      return !owner || owner.getAttribute('data-testid').toLowerCase() === 'useravatar-container-' + handle;
    }
    for (const img of scope.querySelectorAll('img[src], img[srcset]')) {
      if (!eligible(img)) continue;
      const src = url(img.currentSrc) || url(img.getAttribute('src'));
      if (src) return src;
    }
    // Some X layouts display the photo as a background with a hidden image.
    for (const el of [scope, ...scope.querySelectorAll('[style*="background-image"]')]) {
      const src = url(/^url\(["']?([^"')]+)["']?\)$/.exec(el.style?.backgroundImage)?.[1]);
      if (src && eligible(el)) return src;
    }
    return '';
  }

  function read(doc, handle, pathname = doc.location?.pathname || '') {
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle || '')) return '';
    const key = handle.toLowerCase();
    const button = doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    const profile = doc.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    const id = /^\/(\w{1,15})\/?$/.exec(profile?.getAttribute('href'))?.[1];
    const account = button?.innerText?.trim().match(/(?:^|\s)@(\w{1,15})$/)?.[1];
    if ((id && id.toLowerCase() !== key) || (account && account.toLowerCase() !== key)) return '';
    const nav = ((account || id) && imageIn(button, key)) || (id && imageIn(profile, key));
    if (nav) return nav;
    if (/^\/(\w{1,15})(?:\/(?:with_replies|media|highlights|articles|likes))?\/?$/.exec(pathname)?.[1]?.toLowerCase() !== key) return '';
    const main = doc.querySelector('[data-testid="primaryColumn"]') || doc.querySelector('main');
    return imageIn(main?.querySelector('[data-testid="UserAvatar-Container-' + handle + '" i]'), key)
      || imageIn(main?.querySelector('a[href="/' + handle + '/photo" i]'), key);
  }

  const api = { read, url };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { ownerAvatar: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
