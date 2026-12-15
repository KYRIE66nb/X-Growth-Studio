/* Background-only. Public OAuth client, no client secret or browser cookies. */
(function (root) {
  'use strict';

  const AUTHORIZE = 'https://x.com/i/oauth2/authorize';
  const TOKEN = 'https://api.x.com/2/oauth2/token';
  const USERS = 'https://api.x.com/2/users';
  const ACCOUNT = USERS + '/me';
  const POSTS = 'https://api.x.com/2/tweets';
  const POST_FIELDS = 'tweet.fields=author_id,created_at&expansions=author_id&user.fields=username';
  const SCOPES = ['users.read', 'tweet.read', 'tweet.write'];
  const FOLLOWS = ['follows.read', 'follows.write'];
  const changed = '任务已暂停或授权已变化 / Task paused or authorization changed';
  const reconnect = '请重新连接 X API / Reconnect the X API';
  const unknown = '请到 X 核对实际结果，未重试 / Check X before trying again';
  const followPermission = '请重新连接并授权回关 / Reconnect with follow permissions';
  const incomplete = 'X 返回的数据不完整，已停止 / Incomplete X response';
  const fail = (message, needsCheck = false) => Object.assign(new Error(message), { needsCheck });
  const validId = id => typeof id === 'string' && /^[1-9]\d{0,24}$/.test(id);
  const base64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const random = () => base64url(root.crypto.getRandomValues(new Uint8Array(32)));

  function account(value) {
    if (typeof value !== 'string' || !/^@?\w{1,15}$/.test(value)) throw fail('Invalid X account');
    return value.replace(/^@/, '').toLowerCase();
  }

  function list(response) {
    if (response?.errors?.length) throw fail(incomplete);
    if (Array.isArray(response?.data)) return response.data;
    if (response?.meta?.result_count === 0) return [];
    throw fail(incomplete);
  }

  function author(response, post, owner, userId) {
    if (!validId(post?.id) || !validId(post.author_id) || typeof post.text !== 'string' || !post.text.trim()) throw fail(incomplete);
    if (post.author_id === userId) return null;
    const users = response.includes?.users;
    const profile = Array.isArray(users) && users.find(u => u?.id === post.author_id);
    if (!profile || account(profile.username) === owner) throw fail(incomplete);
    return profile.username;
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
      const connected = !!(data?.access && (data.expiresAt > now() || refreshable));
      return {
        connected, canFollow: connected && data.canFollow === true,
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
      const post = init.method === 'POST' && url !== TOKEN;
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

    async function exchange(clientId, fields, withFollows) {
      const data = await request(TOKEN, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, ...fields }),
      });
      const granted = typeof data?.scope === 'string' ? data.scope.split(/\s+/) : null;
      if (typeof data?.access_token !== 'string' || !data.access_token ||
          !/^bearer$/i.test(data.token_type) || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0 ||
          (granted && !SCOPES.every(scope => granted.includes(scope)))) throw fail(reconnect);
      const canFollow = withFollows === true && (!granted || FOLLOWS.every(scope => granted.includes(scope)));
      if (withFollows === true && !canFollow && fields.grant_type === 'authorization_code') throw fail(followPermission);
      return {
        canFollow,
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

    async function connect(owner, clientId, withFollows = false) {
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
          scope: [...SCOPES, ...(withFollows === true ? FOLLOWS : []), 'offline.access'].join(' '), state,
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
        }, withFollows);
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

    // The same account lock covers scheduled posts, follower actions and replies.
    // Recheck after each lookup, immediately before making a change on X.
    async function authorized(owner, verify, action, needsFollows = false) {
      if (typeof verify !== 'function') throw fail(changed);
      return exclusive(owner, async check => {
        async function validate() {
          check();
          if (await verify() !== true) throw fail(changed);
          check();
        }
        await validate();
        let grant = await load(owner);
        if (!grant?.access || !validId(grant.userId)) throw fail(reconnect);
        if (needsFollows && !grant.canFollow) throw fail(followPermission);
        const userId = grant.userId;
        if (grant.expiresAt <= now() + 30000 && grant.refresh) {
          await validate();
          grant = await exchange(grant.clientId, { grant_type: 'refresh_token', refresh_token: grant.refresh }, grant.canFollow);
          check();
          grant.userId = userId;
          await session.set({ [key(owner)]: grant });
        }
        if (needsFollows && !grant.canFollow) throw fail(followPermission);
        if (grant.expiresAt <= now()) throw fail(reconnect);
        await validate();
        await identify(owner, grant, userId);
        async function recheck() {
          if ((await load(owner))?.access !== grant.access) throw fail(changed);
          await validate();
          if (grant.expiresAt <= now()) throw fail(reconnect);
          check();
        }
        await recheck();
        const headers = authorization(grant);
        const get = async url => {
          const result = await request(url, {headers});
          await recheck();
          return result;
        };
        const post = async (url, body) => {
          await recheck();
          check();
          return request(url, {
            method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
        };
        return action({ userId, get, post });
      }).catch(error => {
        if (typeof error?.needsCheck === 'boolean') throw error;
        throw fail('无法核对授权或排期 / Unable to verify X authorization or schedule');
      });
    }

    async function publish(job, verify) {
      const { owner: raw, id, batchId, approvedText: text } = job || {};
      const owner = account(raw);
      if (!id || !batchId || job.status !== 'running' || job.autoPublish !== true ||
          typeof text !== 'string' || !text.trim() || text !== text.trim() || Array.from(text).length > 280 ||
          job.replyToId || job.authorHandle || typeof verify !== 'function') throw fail('Invalid approved post');
      const ready = async () => await verify() === true && job.owner === raw && job.id === id &&
        job.batchId === batchId && job.approvedText === text && job.status === 'running' &&
        job.autoPublish === true && !job.replyToId && !job.authorHandle;
      return authorized(owner, ready, async ({post}) => {
        const response = await post(POSTS, { text });
        if (!validId(response?.data?.id)) throw fail(unknown, true);
        return { ok: true, published: true, draftText: text, postId: response.data.id };
      });
    }

    async function candidates(owner, {userId, get}) {
      const response = await get(USERS + '/' + userId + '/followers?max_results=30&user.fields=connection_status');
      const found = new Map();
      for (const user of list(response).slice(0, 30)) {
        if (!validId(user?.id) || user.id === userId || account(user.username) === owner) continue;
        if (user.connection_status?.some(s => ['blocking','muting','following','follow_request_sent'].includes(s))) continue;
        const name = typeof user.name === 'string' ? user.name.slice(0, 100) : user.username;
        found.set(user.id, { id:user.id, handle:user.username, name });
      }
      return [...found.values()];
    }

    async function followers(raw, verify) {
      const owner = account(raw);
      return authorized(owner, verify, api => candidates(owner, api), true);
    }

    async function followBack(raw, target, verify) {
      const owner = account(raw);
      const {id, handle} = target || {};
      const username = account(handle);
      if (!validId(id) || username === owner || typeof verify !== 'function') throw fail('Invalid follow target');
      const ready = async () => await verify() === true && target.id === id && target.handle === handle;
      return authorized(owner, ready, async api => {
        const current = await candidates(owner, api);
        if (!current.some(user => user.id === id && account(user.handle) === username)) {
          throw fail('粉丝名单已变更，请刷新 / Refresh the follower list');
        }
        const response = await api.post(USERS + '/' + api.userId + '/following', {target_user_id:id});
        const following = response?.data?.following === true;
        const pending = response?.data?.pending_follow === true;
        if ((!following && !pending) || response?.errors?.length) throw fail(unknown, true);
        return {following, pending};
      }, true);
    }

    async function lookup(get, path) {
      try {
        return await get(path + POST_FIELDS);
      } catch (error) {
        // X's fields guide and newer API references use different parameter names.
        if (error.message !== 'X API HTTP 400') throw error;
        return get(path + POST_FIELDS.replace('tweet.fields=', 'post.fields='));
      }
    }

    async function mentions(raw, verify) {
      const owner = account(raw);
      return authorized(owner, verify, async ({userId, get}) => {
        const response = await lookup(get, USERS + '/' + userId + '/mentions?max_results=100&');
        const items = [];
        for (const post of list(response)) {
          const handle = author(response, post, owner, userId);
          if (!handle) continue;
          const createdAt = Date.parse(post.created_at);
          // Partial data might hide a stop request. Discard the entire page.
          if (!Number.isFinite(createdAt)) throw fail(incomplete);
          items.push({id:post.id, authorId:post.author_id, handle, text:post.text, createdAt});
        }
        const page = items.sort((a,b) => b.createdAt - a.createdAt).slice(0, 100);
        if (response.meta?.next_token || items.length > 100) page.hasMore = true;
        return page;
      });
    }

    async function reply(raw, target, verify) {
      const owner = account(raw);
      const {id, authorId, handle, text} = target || {};
      const username = account(handle);
      if (!validId(id) || !validId(authorId) || username === owner || typeof text !== 'string' ||
          !text.trim() || text.trim() !== text || Array.from(text).length > 280 ||
          /[@＠]/.test(text.replace(new RegExp('@' + owner + '\\s+STOP\\b', 'ig'), '')) ||
          typeof verify !== 'function') throw fail('Invalid test reply');
      const ready = async () => await verify() === true && target.id === id && target.authorId === authorId &&
        target.handle === handle && target.text === text;
      return authorized(owner, ready, async ({userId, get, post}) => {
        const source = await lookup(get, POSTS + '/' + id + '?');
        const original = source?.data;
        const allowed = new RegExp('^@' + owner + '\\s+(测试回复|test\\s+reply)$', 'i');
        if (source?.errors?.length || original?.id !== id || original.author_id !== authorId ||
            authorId === userId || account(author(source, original, owner, userId)) !== username ||
            !allowed.test(original.text.trim())) {
          throw fail('未核实原帖的测试请求 / Test request no longer matches');
        }
        const response = await post(POSTS, {text, reply:{in_reply_to_tweet_id:id}});
        if (!validId(response?.data?.id) || response.data.id === id || response.errors?.length) throw fail(unknown, true);
        return {postId:response.data.id};
      });
    }

    return { status, connect, disconnect, publish, followers, followBack, mentions, reply };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { create };
  else root.XP = Object.assign(root.XP || {}, { xPublisher: { create } });
})(globalThis);
