/* Persist model preferences without resetting other panel settings. */
(async () => {
  const el = id => document.getElementById(id);
  const {settings = {}} = await chrome.storage.local.get('settings');
  const provider = el('provider');
  provider.value = settings.aiProvider || 'glm';
  let savedProvider = provider.value;
  el('language').value = settings.lang || 'auto';
  el('api-base').value = settings.aiBaseUrl || '';
  el('api-model').value = settings.aiModel || '';
  el('xai-model').value = settings.xaiModel || '';
  function update() {
    el('custom').hidden = provider.value !== 'openai-compatible';
    el('glm').hidden = provider.value !== 'glm';
    el('xai').hidden = provider.value !== 'x-grok';
    el('api-access').hidden = provider.value !== savedProvider || !['x-grok', 'openai-compatible'].includes(provider.value);
  }
  provider.onchange = () => {
    el('model-status').textContent = '';
    update();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    savedProvider = changes.settings.newValue?.aiProvider || 'glm';
    update();
  });
  update();
  el('save-model').onclick = async () => {
    const status = el('model-status');
    const choice = provider.value;
    const custom = choice === 'openai-compatible';
    const xai = choice === 'x-grok';
    const xaiModel = el('xai-model').value.trim();
    const xaiKey = el('xai-key').value.trim();
    const clearXai = el('xai-forget').checked;
    const api = el('api-base').value.trim().replace(/\/+$/, '');
    const model = el('api-model').value.trim();
    const key = el('api-key').value.trim();
    try {
      if (custom) {
        const url = new URL(api);
        const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
        if (!model || url.username || url.password || url.search || url.hash || url.hostname.includes('*')
            || !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
          throw Error('请检查模型名称和 HTTPS 地址。仅本机地址支持 HTTP。');
        }
      }
      const saved = await chrome.storage.local.get(xai ? ['settings','xgsXaiKey'] : 'settings');
      const next = {...saved.settings, lang:el('language').value, aiProvider:choice};
      const changes = {settings:next};
      if (custom) {
        if (key || api !== next.aiBaseUrl || el('forget').checked) {
          changes.xgsModelKey = el('forget').checked ? '' : key;
        }
        next.aiBaseUrl = api;
        next.aiModel = model;
      }
      if (xai) {
        if (!clearXai && (!xaiModel || !(xaiKey || saved.xgsXaiKey))) {
          throw Error('请输入 xAI 模型名和 API Key。 Enter your xAI model ID and API key.');
        }
        next.xaiModel = clearXai ? '' : xaiModel;
        if (clearXai || xaiKey) changes.xgsXaiKey = clearXai ? '' : xaiKey;
      }
      await chrome.storage.local.set(changes);
      savedProvider = choice;
      update();
      if (xai && clearXai) el('xai-model').value='';
      el('xai-key').value='';
      el('xai-forget').checked=false;
      el('api-key').value='';
      el('forget').checked=false;
      status.textContent = xai && clearXai ? '已清除 xAI 配置。 xAI configuration cleared.'
        : custom || xai ? '已保存，请核对下方主机并允许访问。 Saved. Check the host below and allow access.'
          : choice === 'grok-web' ? '已保存。X Grok 网页无需 API 密钥。 Saved. Grok Web needs no API key.'
            : '已保存，请确认已设置智谱密钥。 Saved. Check your GLM key below.';
    } catch(e) {
      status.textContent = e.message;
    }
  };
})();
