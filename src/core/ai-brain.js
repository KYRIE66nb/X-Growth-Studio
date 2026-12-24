/*
 * 公共 AI 大脑（Shared AI Brain）：
 * 统一封装「X Grok / 智谱 GLM / 自定义 OpenAI 兼容 API」调度与错误归一化，
 * 供小精灵写稿、爆款拆解、公式解读、风格卡提炼与评论区巡检共同调用，支持注册扩展更多引擎。
 */
(function (root) {
  'use strict';

  const BUILTIN_PROVIDERS = [
    { id: 'grok-web', zh: 'X Grok 网页', en: 'Grok on X', kind: 'web' },
    { id: 'x-grok', zh: 'Grok · xAI API', en: 'Grok · xAI API', kind: 'byok' },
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
    if (raw === 'openai-compatible' || raw === 'x-grok') return raw;
    return 'glm';
  }

  function isProviderReady(settings) {
    const id = resolveProviderId(settings);
    if (id === 'x-grok') return !!settings?.xaiModel?.trim();
    if (id === 'openai-compatible') return !!(settings?.aiBaseUrl?.trim() && settings?.aiModel?.trim());
    return true;
  }

  function isPageDomError(error) {
    return /cannot read (?:properties of (?:undefined|null) \(reading ['"]childNodes['"]\)|property ['"]childNodes['"] of (?:undefined|null))/i.test(String(error || ''));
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
      if (typeof t.sendRuntimeMessage !== 'function') {
        return { ok: false, provider: 'openai-compatible', error: L('当前环境不支持自定义 API', 'Custom API storage unavailable') };
      }
      try {
        const s = settings || {};
        const res = await t.sendRuntimeMessage({
          type: 'xguru:byok-generate',
          payload: { baseUrl: s.aiBaseUrl || '', model: s.aiModel || '', prompt, threadDraft: !!opts.threadDraft },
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

    async function runGrok(provider, prompt, opts) {
      const call = provider === 'grok-web' ? t.callGrokWeb : t.callGrok;
      if (typeof call !== 'function') {
        return { ok: false, provider, error: L('当前页面无法访问 X Grok', 'X Grok client unavailable') };
      }
      try {
        const res = await call(prompt, opts || {});
        if (!res || !res.ok) {
          return Object.assign({ provider }, res || { ok: false, error: L('Grok 调用失败', 'Grok request failed') });
        }
        return Object.assign({ provider }, res, { text: String(res.text || '') });
      } catch (e) {
        return { ok: false, provider, error: (e && e.message) || L('Grok 调用失败', 'Grok request failed') };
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
    for (const provider of ['x-grok', 'grok-web']) {
      registerLocalProvider(provider, { generate: (prompt, _s, opts) => runGrok(provider, prompt, opts) });
    }
    registerLocalProvider('openai-compatible', { generate: (prompt, s, opts) => runOpenAiCompat(prompt, s, opts) });

    async function generate(prompt, opts) {
      const o = opts || {};
      const settings = o.settings || (typeof t.getSettings === 'function' ? t.getSettings() : {}) || {};
      const providerId = o.providerId && localRegistry.has(o.providerId)
        ? o.providerId
        : resolveProviderId(settings, localRegistry);
      const adapter = localRegistry.get(providerId) || localRegistry.get('x-grok');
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
    isPageDomError,
    isProviderReady,
    createBrain,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { aiBrain: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
