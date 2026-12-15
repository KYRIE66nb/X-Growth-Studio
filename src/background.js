/*
 * 扩展后台 Service Worker：
 * 工具栏优先切换当前 X 页的面板。旧页面未加载脚本时保留原页并另开首页。
 */
if (typeof importScripts === 'function') {
  importScripts('core/x-publisher.js', 'core/reply-test.js', 'core/automation-service.js', 'core/scheduler.js', 'core/workspace.js');
}

(function (root) {
  'use strict';

  const X_HOME_URL = 'https://x.com/home';

  function isXDomainUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    let u;
    try {
      u = new URL(rawUrl);
    } catch (e) {
      return false;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com');
  }

  async function handleActionClick(tab, tabsApi) {
    const url = tab && (tab.url || tab.pendingUrl);
    if (isXDomainUrl(url)) {
      if (!Number.isInteger(tab.id)) return false;
      try {
        const response = await tabsApi.sendMessage(tab.id, { type: 'harvey:toggle-panel' });
        if (response?.ok) return false;
      } catch {
        // A tab opened before install or reload has no current content script.
      }
    }
    await tabsApi.create({ url: X_HOME_URL });
    return true;
  }

  function normalizeDiscoveryRequest(msg) {
    const owner = String((msg && msg.owner) || '').trim().replace(/^@/, '');
    const postId = String((msg && msg.postId) || '').trim();
    const query = String((msg && msg.query) || '').trim();
    if (!/^[A-Za-z0-9_]{1,15}$/.test(owner)) throw new Error('Invalid discovery account');
    if (Boolean(postId) === Boolean(query)) throw new Error('Provide a post ID or search query');
    if (postId && !/^\d{1,25}$/.test(postId)) throw new Error('Invalid discovery post ID');
    if (query.length > 500) throw new Error('Discovery query is too long');
    return query && msg.limit === 60 ? { owner, postId, query, limit: 60 } : { owner, postId, query };
  }

  function discoveryUrl(request) {
    if (request.postId) return `https://x.com/i/web/status/${request.postId}`;
    const url = new URL('https://x.com/search');
    url.searchParams.set('q', `${request.query} -filter:replies -filter:retweets`);
    url.searchParams.set('src', 'typed_query');
    url.searchParams.set('f', 'top');
    return url.href;
  }

  function matchesDiscoveryUrl(rawUrl, request) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'https:' || !['x.com', 'twitter.com'].includes(url.hostname)) return false;
      if (request.postId) {
        const match = /^\/(?:[A-Za-z0-9_]+|i\/web)\/status\/(\d+)\/?$/.exec(url.pathname);
        return !!match && match[1] === request.postId;
      }
      return url.pathname === '/search'
        && (!url.searchParams.get('f') || url.searchParams.get('f') === 'top')
        && url.searchParams.get('q') === `${request.query} -filter:replies -filter:retweets`;
    } catch (e) {
      return false;
    }
  }

  // Uses normal X pages and the rendered text; no API credentials or tab permission.
  function createDiscoveryTransport(tabsApi, options) {
    const opts = options || {};
    const timeoutMs = opts.timeoutMs || 20000;
    const pollMs = opts.pollMs || 400;
    let activeReads = 0;
    return async function readDiscovery(msg) {
      let request;
      try { request = normalizeDiscoveryRequest(msg); }
      catch (err) { return { ok: false, error: err.message }; }
      if (!tabsApi || !tabsApi.create || !tabsApi.get || !tabsApi.sendMessage || !tabsApi.remove) {
        return { ok: false, error: 'X page reading is unavailable' };
      }
      if (activeReads >= 3) return { ok: false, error: 'Too many X page reads; please retry' };
      activeReads++;
      try {
        return await new Promise((resolve) => {
          let tabId;
          let settled = false;
          let preserve = false;
          let committed = false;
          let pollTimer;
          const activated = new Set();
          const removers = [];
          const listen = (event, listener) => {
            if (event && event.addListener && event.removeListener) {
              event.addListener(listener);
              removers.push(() => event.removeListener(listener));
            }
          };
          const matchesTab = (tab) => {
            if (!tab || (tab.pendingUrl && !matchesDiscoveryUrl(tab.pendingUrl, request))) return false;
            // Chrome can expose the new tab before its requested URL has committed.
            if (!tab.url || tab.url === 'about:blank') return !committed;
            if (!matchesDiscoveryUrl(tab.url, request)) return false;
            committed = true;
            return true;
          };
          const finish = async (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(deadline);
            clearTimeout(pollTimer);
            try {
              if (tabId !== undefined && !preserve) {
                const current = await tabsApi.get(tabId);
                // Keep listeners through the final readback, so activation during it wins.
                if (!preserve && current.active === false && matchesTab(current)
                    && matchesDiscoveryUrl(current.pendingUrl || current.url, request)) await tabsApi.remove(tabId);
              }
            } catch (e) { /* Already closed or taken out of extension visibility. */ }
            removers.forEach((remove) => remove());
            resolve(result);
          };
          const deadline = setTimeout(() => finish({ ok: false, error: 'X page read timed out; check that X is signed in' }), timeoutMs);
          listen(tabsApi.onActivated, (info) => {
            activated.add(info.tabId);
            if (info.tabId !== tabId) return;
            preserve = true;
            finish({ ok: false, error: 'X page reading stopped because the tab was opened' });
          });
          listen(tabsApi.onUpdated, (id, change, tab) => {
            if (id !== tabId) return;
            const changedUrl = change && change.url;
            if ((changedUrl && (committed || changedUrl !== 'about:blank') && !matchesDiscoveryUrl(changedUrl, request))
                || (tab && (tab.active || !matchesTab(tab)))) {
              preserve = true;
              finish({ ok: false, error: 'X page changed while reading' });
            }
          });
          listen(tabsApi.onRemoved, (id) => {
            if (id !== tabId) return;
            preserve = true;
            finish({ ok: false, error: 'X page was closed while reading' });
          });
          const poll = async () => {
            if (settled) return;
            try {
              const current = await tabsApi.get(tabId);
              if (settled) return;
              if (current.active || !matchesTab(current)) {
                preserve = true;
                finish({ ok: false, error: 'X page changed while reading' });
                return;
              }
              const response = await tabsApi.sendMessage(tabId, Object.assign({ type: 'xguru:discover-collect' }, request), { frameId: 0 });
              if (settled) return;
              if (response && response.ok === false) {
                finish({ ok: false, error: String(response.error || 'X page could not be read') });
                return;
              }
              if (response && response.ok && response.ready) {
                const seen = new Set();
                const posts = [];
                for (const post of Array.isArray(response.posts) ? response.posts : []) {
                  const id = String((post && post.id) || '');
                  const authorHandle = String((post && post.authorHandle) || '');
                  const text = String((post && post.text) || '').trim();
                  if (!/^\d{1,25}$/.test(id) || !/^[A-Za-z0-9_]{1,15}$/.test(authorHandle) || !text || seen.has(id)) continue;
                  if (request.postId ? id !== request.postId : !!post.inReplyToStatusId) continue;
                  seen.add(id);
                  const clean = { id, authorHandle, text: text.slice(0, 12000), inReplyToStatusId: String(post.inReplyToStatusId || ''), protectedAuthor: !!post.protectedAuthor };
                  if (post.isBlueVerified === true) {
                    clean.isBlueVerified = true;
                    clean.verifiedType = String(post.verifiedType || '').slice(0, 40);
                    clean.lang = String(post.lang || '').slice(0, 16);
                    for (const key of ['likes', 'reposts', 'views', 'createdAt', 'replies']) {
                      clean[key] = Number.isFinite(post[key]) ? post[key] : 0;
                    }
                  }
                  posts.push(clean);
                  if (posts.length === (request.limit || 25)) break;
                }
                finish({ ok: true, posts });
                return;
              }
            } catch (e) { /* Content scripts may not be ready yet; retry within the deadline. */ }
            if (!settled) pollTimer = setTimeout(poll, pollMs);
          };
          Promise.resolve().then(() => tabsApi.create({ url: discoveryUrl(request), active: false })).then((tab) => {
            if (settled) return;
            if (!tab || tab.id === undefined) throw new Error('Could not open an X page');
            tabId = tab.id;
            if (tab.active || activated.has(tabId)) {
              preserve = true;
              finish({ ok: false, error: 'X page reading stopped because the tab was opened' });
              return;
            }
            poll();
          }).catch((err) => finish({ ok: false, error: err.message || 'Could not open an X page' }));
        });
      } finally {
        activeReads--;
      }
    };
  }

  async function getXaiConfig() {
    const saved = await chrome.storage.local.get(['settings','xgsXaiKey']);
    const model = String(saved.settings?.xaiModel || '').trim();
    const apiKey = String(saved.xgsXaiKey || '').trim();
    if (!model || !apiKey) throw new Error('请先在扩展选项中保存 xAI 模型和密钥 / Save your xAI model ID and key in extension options first');
    return {baseUrl:'https://api.x.ai/v1', model, apiKey, fixedXai:true};
  }

  async function callGrok(prompt) {
    return callOpenAiCompat({...await getXaiConfig(), prompt});
  }

  async function checkScheduleProvider(job) {
    if (job.providerId === 'glm') {
      const saved = await chrome.storage.local.get('xguruGlmKey');
      if (!String(saved.xguruGlmKey || '').trim()) throw new Error('请先在扩展选项中保存智谱密钥 / Save the GLM key in extension options first');
    } else if (job.providerId === 'x-grok') {
      const config = await getXaiConfig();
      if (job.model && config.model !== job.model) {
        throw new Error('xAI 模型已变化，请重新设置任务 / xAI model changed. Reschedule this post.');
      }
      if (!await chrome.permissions.contains({origins:['https://api.x.ai/*']})) {
        throw new Error('请先在扩展选项中授权 xAI / Grant xAI access in extension options first');
      }
    } else if (job.providerId === 'openai-compatible') {
      if (!job.baseUrl || !await chrome.permissions.contains({ origins: [new URL(job.baseUrl).origin + '/*'] })) {
        throw new Error('请先在扩展选项中授权当前 API / Grant this API access in extension options first');
      }
    }
  }

  async function callGlm(prompt) {
    // This key is never returned to the page or used with a configurable host.
    const saved = await chrome.storage.local.get('xguruGlmKey');
    const apiKey = saved.xguruGlmKey;
    if (!apiKey) throw new Error('请在扩展程序选项中保存智谱密钥');
    return callOpenAiCompat({
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-5.3-flash',
      apiKey, prompt, fixedGlm: true,
    });
  }

  async function callSavedCustom(payload) {
    const saved = await chrome.storage.local.get(['settings','xgsModelKey']);
    const baseUrl = String(saved.settings?.aiBaseUrl || '').trim().replace(/\/+$/, '');
    const model = String(saved.settings?.aiModel || '').trim();
    if (!baseUrl || !model || baseUrl !== String(payload?.baseUrl || '').trim().replace(/\/+$/, '') ||
        model !== String(payload?.model || '').trim()) {
      throw Error('自定义 API 配置已变化，请重新打开面板 / Reopen the panel after changing API settings.');
    }
    return callOpenAiCompat({baseUrl, model, apiKey:saved.xgsModelKey, prompt:payload.prompt});
  }

  async function callOpenAiCompat(payload) {
    const baseUrl = String((payload && payload.baseUrl) || '').trim().replace(/\/+$/, '');
    const model = String((payload && payload.model) || '').trim() || 'gpt-4o-mini';
    const apiKey = String((payload && payload.apiKey) || '').trim();
    const prompt = String((payload && payload.prompt) || '').trim();
    if (!baseUrl) throw new Error('请先在设置中填写 API Base URL');
    if (!prompt) throw new Error('提示词为空');
    if (!payload.fixedGlm) {
      const u = new URL(baseUrl);
      const local = u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
      if (u.search || u.hash || (!local && u.protocol !== 'https:') || u.username || u.password || u.hostname.includes('*')) {
        throw new Error('请使用 HTTPS 或本机回环 API / Use HTTPS or a loopback API');
      }
      if (!await chrome.permissions.contains({ origins: [`${u.origin}/*`] })) {
        throw new Error('请在扩展选项授权 API 后刷新帖子 / Grant API access in extension options and reload the post');
      }
    }
    const url = `${baseUrl}/chat/completions`;
    const headers = { 'content-type': 'application/json' };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.7,
        }),
      });
      if (!res.ok) {
        if (payload.fixedXai) {
          throw new Error(`xAI API 请求失败 (HTTP ${res.status}) / Check your xAI API key, model and quota.`);
        }
        if (payload.fixedGlm) {
          if (res.status === 401) throw new Error('智谱身份验证失败 (401)，请在扩展程序选项中更换智谱密钥');
          const data = await res.json().catch(() => null);
          const code = String(data?.error?.code || '').replace(/[^0-9]/g, '').slice(0, 8);
          throw new Error(`智谱 GLM 请求失败 (HTTP ${res.status}${code ? ', ' + code : ''})`);
        }
        throw new Error(`API 请求失败 (${res.status})`);
      }
      const data = await res.json();
      const choice = data?.choices?.[0];
      if (choice?.finish_reason === 'length') throw new Error('模型输出被截断');
      if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) {
        throw new Error('模型拒绝或过滤了本次请求');
      }
      const content = choice?.message?.content;
      const text = Array.isArray(content) ? content
        .filter(part => ['text', 'output_text'].includes(part?.type) && typeof part.text === 'string')
        .map(part => part.text).join('') : content;
      if (typeof text !== 'string' || !text.trim()) throw new Error('API 返回内容为空');
      return text.trim();
    } finally {
      clearTimeout(timer);
    }
  }

  if (typeof importScripts === 'function') {
    root.XP.automationService.install(chrome, root.XP.xPublisher.create(chrome), checkScheduleProvider);
  }

  if (typeof chrome !== 'undefined' && chrome.action && chrome.action.onClicked) {
    chrome.action.onClicked.addListener((tab) => {
      handleActionClick(tab, chrome.tabs).catch(err => console.warn('X Growth Studio toolbar:', err.message));
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    const readDiscovery = createDiscoveryTransport(chrome.tabs);
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || !msg.type) return false;
      if (msg.type === 'harvey:options') {
        chrome.runtime.openOptionsPage().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
        return true;
      }
      if (msg.type === 'xguru:discover-read') {
        readDiscovery(msg).then(sendResponse).catch((err) => sendResponse({ ok: false, error: err.message || 'X page read failed' }));
        return true;
      }
      if (msg.type === 'xguru:glm-generate' || msg.type === 'xgs:grok') {
        const generate = msg.type === 'xgs:grok' ? callGrok : callGlm;
        generate(msg.prompt)
          .then(text => sendResponse({ ok: true, text }))
          .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;
      }
      if (msg.type === 'xguru:byok-generate') {
        callSavedCustom(msg.payload)
          .then((text) => sendResponse({ ok: true, text }))
          .catch((err) => sendResponse({ ok: false, error: (err && err.message) || 'API 调用失败' }));
        return true;
      }
      return false;
    });
  }

  const api = { X_HOME_URL, isXDomainUrl, handleActionClick, normalizeDiscoveryRequest, discoveryUrl, matchesDiscoveryUrl, createDiscoveryTransport, checkScheduleProvider, callGlm, callOpenAiCompat };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { background: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
