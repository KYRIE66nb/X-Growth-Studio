/* Only the packaged options page edits model configuration. */
(async () => {
  const el = id => document.getElementById(id);
  const {settings = {}} = await chrome.storage.local.get('settings');
  const provider = el('provider');
  provider.value = settings.aiProvider || 'glm';
  el('language').value = settings.lang || 'auto';
  el('api-base').value = settings.aiBaseUrl || '';
  el('api-model').value = settings.aiModel || '';
  function update() {
    el('custom').hidden = provider.value !== 'openai-compatible';
    el('glm').hidden = !el('custom').hidden;
  }
  provider.onchange = update;
  update();
  el('save-model').onclick = async () => {
    const status = el('model-status');
    const custom = provider.value === 'openai-compatible';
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
      const next = {lang:el('language').value, aiProvider:provider.value, aiBaseUrl:api, aiModel:model};
      const changes = {settings:next};
      if (custom && (key || api !== settings.aiBaseUrl || el('forget').checked)) {
        changes.xgsModelKey = el('forget').checked ? '' : key;
      } else if (!custom && api !== settings.aiBaseUrl) {
        next.aiBaseUrl = settings.aiBaseUrl || '';
        next.aiModel = settings.aiModel || '';
      }
      await chrome.storage.local.set(changes);
      Object.assign(settings, next);
      el('api-key').value='';
      el('forget').checked=false;
      status.textContent = custom ? '已保存，请核对下方主机并允许访问。' : '已保存，请确认已设置智谱密钥。';
    } catch(e) {
      status.textContent = e.message;
    }
  };
})();
