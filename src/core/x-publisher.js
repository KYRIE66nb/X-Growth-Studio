/* Background-only. Public OAuth client, no client secret or browser cookies. */
(function (root) {
  'use strict';

  const AUTHORIZE = 'https://x.com/i/oauth2/authorize';
  const TOKEN = 'https://api.x.com/2/oauth2/token';
  const ACCOUNT = 'https://api.x.com/2/users/me';
  const POSTS = 'https://api.x.com/2/tweets';
  const SCOPES = ['users.read', 'tweet.read', 'tweet.write'];
  const changed = '任务已暂停或授权已变化 / Task paused or authorization changed';
  const reconnect = '请重新连接 X API / Reconnect the X API';
  const unknown = '请到 X 核对实际发布结果，未重试 / Check X before trying again';
  const fail = (message, needsCheck = false) => Object.assign(new Error(message), { needsCheck });
  const validId = id => typeof id === 'string' && /^[1-9]\d{0,24}$/.test(id);
  const base64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const random = () => base64url(root.crypto.getRandomValues(new Uint8Array(32)));

  function account(value) {
    if (typeof value !== 'string' || !/^@?\w{1,15}$/.test(value)) throw fail('Invalid X account');
    return value.replace(/^@/, '').toLowerCase();
  }

  function create(chromeApi, options = {}) {
    const session = chromeApi.storage?.session;
    const now = options.now || Date.now;
    const fetchApi = options.fetch || ((url, init) => root.fetch(url, init));
    const active = new Map();
    const key = owner => 'xgs:oauth:' + owner;
    const redirect = () => chromeApi.identity?.getRedirectURL?.('x-oauth2') || '';

    async function load(owner) {
      if (!session) throw fail('Browser session storage unavailable');
      return (await session.get(key(owner)))[key(owner)];
    }

    async function status(owner) {
      const data = await load(account(owner));
      const refreshable = !!data?.refresh;
      return {
        connected: !!(data?.access && (data.expiresAt > now() || refreshable)),
        redirectUri: redirect(),
        expiresAt: data?.expiresAt || 0,
        refreshable,
      };
    }

    // Only the service worker owns the grant. Disconnect invalidates in-flight work immediately.
    async function exclusive(owner, action) {
      if (active.has(owner)) throw fail('X authorization or publication in progress');
      const check = () => {
        if (active.get(owner) !== check) throw fail(changed);
      };
      active.set(owner, check);
      try {
        return await action(check);
      } finally {
        if (active.get(owner) === check) active.delete(owner);
      }
    }

    async function request(url, init) {
      const post = url === POSTS;
      let response;
      try {
        response = await fetchApi(url, {
          ...init, redirect: 'error', credentials: 'omit', cache: 'no-store',
          referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
        });
      } catch {
        throw fail(post ? unknown : 'X API 请求失败 / Could not reach X API', post);
      }
      if (!response.ok) {
        if (post && (response.status >= 500 || response.status === 408 || response.status < 400)) throw fail(unknown, true);
        if (response.status === 401 || (url === TOKEN && response.status === 400)) throw fail(reconnect);
        if (response.status === 429) throw fail('X API 限流 / X API rate limit (429)');
        throw fail('X API HTTP ' + response.status);
      }
      // Do not expose response bodies, tokens or provider-supplied error messages to the page.
      try { return await response.json(); }
      catch { throw fail(post ? unknown : 'Invalid X API response', post); }
    }

    async function exchange(clientId, fields) {
      const data = await request(TOKEN, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, ...fields }),
      });
      const granted = typeof data?.scope === 'string' ? data.scope.split(/\s+/) : null;
      if (typeof data?.access_token !== 'string' || !data.access_token ||
          !/^bearer$/i.test(data.token_type) || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0 ||
          (granted && !SCOPES.every(scope => granted.includes(scope)))) throw fail(reconnect);
      return {
        clientId, access: data.access_token, expiresAt: now() + data.expires_in * 1000,
        refresh: typeof data.refresh_token === 'string' ? data.refresh_token : fields.refresh_token || '',
      };
    }

    const authorization = grant => ({ Authorization: 'Bearer ' + grant.access });
    async function identify(owner, grant, expectedId) {
      const profile = await request(ACCOUNT, { headers: authorization(grant) });
      const user = profile?.data;
      if (!validId(user?.id) || account(user.username) !== owner || (expectedId && expectedId !== user.id)) {
        throw fail('X 授权账号不匹配 / X account mismatch');
      }
      return user.id;
    }

    async function connect(owner, clientId) {
      owner = account(owner);
      if (typeof clientId !== 'string' || !/^[A-Za-z0-9._~-]{1,256}$/.test(clientId)) throw fail('Invalid public Client ID');
      const {identity} = chromeApi;
      const redirectUri = redirect();
      if (!session || !redirectUri || !identity.launchWebAuthFlow) throw fail('X OAuth unavailable in this browser');
      return exclusive(owner, async check => {
        const state = random(), verifier = random();
        const digest = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
        const params = new URLSearchParams({
          response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
          scope: [...SCOPES, 'offline.access'].join(' '), state,
          code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 'S256',
        });
        check();
        let callback;
        try {
          callback = new URL(await identity.launchWebAuthFlow({
            interactive: true, url: AUTHORIZE + '?' + params.toString().replaceAll('+', '%20'),
          }));
        } catch { throw fail('授权未完成 / Authorization not completed'); }
        const reply = callback.searchParams;
        if (callback.origin + callback.pathname !== redirectUri || callback.hash || callback.username || callback.password ||
            reply.has('error') || reply.getAll('state').length !== 1 || reply.get('state') !== state ||
            reply.getAll('code').length !== 1 || !reply.get('code')) throw fail('Invalid X authorization callback');
        check();
        const grant = await exchange(clientId, {
          grant_type: 'authorization_code', code: reply.get('code'), redirect_uri: redirectUri, code_verifier: verifier,
        });
        check();
        grant.userId = await identify(owner, grant);
        check();
        await session.set({ [key(owner)]: grant });
        return status(owner);
      });
    }

    async function disconnect(owner) {
      owner = account(owner);
      active.delete(owner);
      await session.remove(key(owner));
      return status(owner);
    }

    async function publish(job, verify) {
      const { owner: raw, id, batchId, approvedText: text } = job || {};
      const owner = account(raw);
      if (!id || !batchId || job.status !== 'running' || job.autoPublish !== true ||
          typeof text !== 'string' || !text.trim() || text !== text.trim() || Array.from(text).length > 280 ||
          job.replyToId || job.authorHandle || typeof verify !== 'function') throw fail('Invalid approved post');
      return exclusive(owner, async check => {
        async function validate() {
          check();
          if (await verify() !== true) throw fail(changed);
          check();
          if (job.owner !== raw || job.id !== id || job.batchId !== batchId || job.approvedText !== text ||
              job.status !== 'running' || job.autoPublish !== true) throw fail(changed);
        }
        await validate();
        let grant = await load(owner);
        if (!grant?.access || !validId(grant.userId)) throw fail(reconnect);
        const userId = grant.userId;
        if (grant.expiresAt <= now() + 30000 && grant.refresh) {
          await validate();
          grant = await exchange(grant.clientId, { grant_type: 'refresh_token', refresh_token: grant.refresh });
          check();
          grant.userId = userId;
          await session.set({ [key(owner)]: grant });
        }
        if (grant.expiresAt <= now()) throw fail(reconnect);
        await validate();
        await identify(owner, grant, userId);
        // Recheck both the grant and the durable, unpaused job after all preparation.
        if ((await load(owner))?.access !== grant.access) throw fail(changed);
        await validate();
        check();
        if (grant.expiresAt <= now()) throw fail(reconnect);
        const response = await request(POSTS, {
          method: 'POST', headers: { ...authorization(grant), 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (!validId(response?.data?.id)) throw fail(unknown, true);
        return { ok: true, published: true, draftText: text, postId: response.data.id };
      }).catch(error => {
        if (typeof error?.needsCheck === 'boolean') throw error;
        throw fail('无法核对授权或排期 / Unable to verify X authorization or schedule');
      });
    }

    return { status, connect, disconnect, publish };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create };
  else root.XP = Object.assign(root.XP || {}, { xPublisher: { create } });
})(globalThis);
