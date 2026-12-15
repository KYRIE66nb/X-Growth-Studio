/* GLM and user-configured model providers. */
(function (root) {
  'use strict';

  const BUILTIN_PROVIDERS = [
    { id: 'glm', zh: '智谱 GLM', en: 'GLM', kind: 'byok' },
    { id: 'openai-compatible', zh: '自定义 API', en: 'Custom API', kind: 'byok' },
  ];

  const defaultRegistry = new Map();
  for (const meta of BUILTIN_PROVIDERS) {
    defaultRegistry.set(meta.id, Object.assign({}, meta));
  }

  function registerProvider(id, adapter) {
    const key = String(id || '').trim();
    if (!key) throw new Error('Provider id is required');
    const prev = defaultRegistry.get(key) || { id: key };
    const next = Object.assign({}, prev, adapter || {}, { id: key });
    defaultRegistry.set(key, next);
    return next;
  }

  function getProvider(id) {
    const key = String(id || '').trim();
    return defaultRegistry.get(key) || null;
  }

  function listProviders() {
    return [...defaultRegistry.values()].map((p) => Object.assign({}, p));
  }

  function resolveProviderId(settings, registry) {
    const raw = settings && typeof settings.aiProvider === 'string' ? settings.aiProvider.trim() : '';
    const map = registry || defaultRegistry;
    if (raw && map.has(raw)) return raw;
    if (raw === 'openai-compatible') return raw;
    return 'glm';
  }

  function isProviderReady(settings) {
    const id = resolveProviderId(settings);
    if (id === 'openai-compatible') return Boolean(settings && settings.aiBaseUrl && String(settings.aiBaseUrl).trim());
    return true;
  }

  function createBrain(transport) {
    const t = transport || {};
    const L = typeof t.L === 'function' ? t.L : (zh, en) => (en || zh);
    const localRegistry = new Map();
    for (const [k, v] of defaultRegistry.entries()) localRegistry.set(k, Object.assign({}, v));

    function registerLocalProvider(id, adapter) {
      const key = String(id || '').trim();
      if (!key) throw new Error('Provider id is required');
      const prev = localRegistry.get(key) || { id: key };
      const next = Object.assign({}, prev, adapter || {}, { id: key });
      localRegistry.set(key, next);
      return next;
    }

    async function runOpenAiCompat(prompt, settings, opts) {
      if (typeof t.loadAiKey !== 'function' || typeof t.sendRuntimeMessage !== 'function') {
        return { ok: false, provider: 'openai-compatible', error: L('当前环境不支持自定义 API', 'Custom API storage unavailable') };
      }
      try {
        const apiKey = await t.loadAiKey();
        const s = settings || {};
        const res = await t.sendRuntimeMessage({
          type: 'xguru:byok-generate',
          payload: { baseUrl: s.aiBaseUrl || '', model: s.aiModel || '', apiKey, prompt, threadDraft: !!opts.threadDraft },
        });
        if (!res || !res.ok) {
          return {
            ok: false,
            provider: 'openai-compatible',
            code: (res && res.code) || 'byok_failed',
            error: (res && res.error) || L('自定义 API 请求失败', 'Custom API request failed'),
          };
        }
        return { ok: true, provider: 'openai-compatible', text: String(res.text || '') };
      } catch (e) {
        return { ok: false, provider: 'openai-compatible', error: (e && e.message) || L('API 调用失败', 'API error') };
      }
    }

    registerLocalProvider('glm', {
      async generate(prompt) {
        try {
          return await t.sendRuntimeMessage({ type: 'xguru:glm-generate', prompt });
        } catch (err) {
          return { ok: false, error: err.message };
        }
      },
    });
    registerLocalProvider('openai-compatible', { generate: (prompt, s, opts) => runOpenAiCompat(prompt, s, opts) });

    async function generate(prompt, opts) {
      const o = opts || {};
      const settings = o.settings || (typeof t.getSettings === 'function' ? t.getSettings() : {}) || {};
      const providerId = o.providerId && localRegistry.has(o.providerId)
        ? o.providerId
        : resolveProviderId(settings, localRegistry);
      const adapter = localRegistry.get(providerId) || localRegistry.get('glm');
      if (!adapter || typeof adapter.generate !== 'function') {
        return { ok: false, provider: providerId, error: L('未配置可用的 AI 引擎', 'No AI provider configured') };
      }
      const res = await adapter.generate(String(prompt || ''), settings, o);
      if (res && typeof res === 'object') {
        return Object.assign({ provider: providerId }, res);
      }
      return { ok: false, provider: providerId, error: L('AI 返回格式异常', 'Invalid AI response') };
    }

    return {
      generate,
      resolveProviderId: (s) => resolveProviderId(s, localRegistry),
      isProviderReady,
      listProviders: () => [...localRegistry.values()].map((p) => Object.assign({}, p)),
      registerProvider: registerLocalProvider,
    };
  }

  const api = {
    BUILTIN_PROVIDERS,
    registerProvider,
    getProvider,
    listProviders,
    resolveProviderId,
    isProviderReady,
    createBrain,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { aiBrain: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
