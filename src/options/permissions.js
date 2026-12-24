(function (root) {
  'use strict';

  function getPermissionTarget(settings) {
    if (settings?.aiProvider === 'x-grok' && String(settings.xaiModel || '').trim()) {
      return { origin: 'https://api.x.ai', pattern: 'https://api.x.ai/*' };
    }
    if (!settings || settings.aiProvider !== 'openai-compatible') return null;
    try {
      const url = new URL(String(settings.aiBaseUrl || '').trim());
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (url.username || url.password || url.hostname.includes('*')) return null;
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
      return { origin: url.origin, pattern: `${url.origin}/*` };
    } catch (_) {
      return null;
    }
  }

  function mount(document, chrome) {
    let zh = false;
    const L = (cn, en) => zh ? cn : en;
    const keyInput = document.getElementById('glm-key');
    const keyStatus = document.getElementById('glm-status');
    const save = document.getElementById('glm-save');
    const recheck = document.getElementById('glm-recheck');
    async function validate(reuse) {
      if (save.disabled) return;
      const key = reuse ? '' : keyInput.value.trim();
      if (!reuse && !key) {
        keyStatus.textContent = L('请输入智谱标准 API 密钥。', 'Enter a standard GLM API key.');
        return;
      }
      save.disabled = recheck.disabled = keyInput.disabled = true;
      keyInput.value = '';
      keyStatus.textContent = L('正在验证智谱连接…', 'Verifying GLM connection…');
      try {
        const result = await chrome.runtime.sendMessage(reuse
          ? { type: 'xgs:glm-setup', reuse: true } : { type: 'xgs:glm-setup', key });
        const model = result?.model || 'GLM';
        keyStatus.textContent = result?.ok
          ? L(`${model} 验证成功，密钥已保存在本机。`, `${model} verified. Key saved locally.`)
          : result?.error || L('验证失败，未更改原配置。', 'Verification failed. Your configuration is unchanged.');
      } catch (_) {
        keyStatus.textContent = L('验证失败，请重新打开扩展程序选项。', 'Verification failed. Reopen extension options to retry.');
      } finally {
        save.disabled = recheck.disabled = keyInput.disabled = false;
      }
    }
    save.addEventListener('click', () => validate(false));
    recheck.addEventListener('click', () => validate(true));
    const button = document.getElementById('grant');
    const status = document.getElementById('status');
    let target = null;
    let revision = 0;
    let requesting = false;

    async function refresh(message) {
      const current = ++revision;
      button.disabled = true;
      target = null;
      try {
        const stored = await chrome.storage.local.get('settings');
        if (current !== revision) return;
        const settings = stored.settings || {};
        zh = settings.lang === 'zh' || ((!settings.lang || settings.lang === 'auto') && /^zh/i.test(chrome.i18n.getUILanguage()));
        document.documentElement.lang = zh ? 'zh-CN' : 'en';
        document.getElementById('heading').textContent = L('模型 API 访问权限', 'Model API access');
        document.getElementById('instructions').textContent = L('请先保存模型设置，再核对下方地址并允许访问。', 'Save model settings first, then check the host and allow access below.');
        document.getElementById('origin-label').textContent = L('已保存的 API 来源', 'Saved API origin');
        document.getElementById('scope-note').textContent = L('权限适用于此 API 主机；Chrome 可能同时授权该主机的其他端口。', 'Permission applies to this API host. Chrome may grant access across its ports.');
        button.textContent = L('允许访问 API', 'Allow API access');
        const saved = getPermissionTarget(settings);
        document.getElementById('origin').textContent = saved ? saved.origin : '—';
        if (!saved) {
          status.textContent = settings.aiProvider === 'x-grok'
            ? L('请先保存 xAI 模型名和密钥。', 'Save your xAI model ID and key first.')
            : settings.aiProvider === 'openai-compatible'
              ? L('请先保存 HTTPS 地址或 HTTP 本机回环地址。', 'Save an HTTPS URL or an HTTP loopback URL.')
              : settings.aiProvider === 'grok-web'
                ? L('X Grok 网页无需额外授权。', 'Grok Web needs no additional host permissions.')
                : L('智谱无需额外授权。', 'GLM needs no additional host permissions.');
          return;
        }
        const granted = await chrome.permissions.contains({ origins: [saved.pattern] });
        if (current !== revision) return;
        target = saved;
        button.disabled = granted || requesting;
        status.textContent = message || (granted
          ? L('已允许访问。返回 X Growth Studio 即可生成草稿。', 'Access allowed. Return to X Growth Studio to generate drafts.')
          : L('点击按钮，仅为上方已保存的 API 申请访问权限。', 'Click the button to request access to the saved API shown above.'));
      } catch (_) {
        if (current === revision) status.textContent = L('无法读取 API 权限，请重新打开此页面。', 'Could not read API permissions. Reopen this page to retry.');
      }
    }

    button.addEventListener('click', async () => {
      if (!target || requesting || button.disabled) return;
      const saved = target;
      requesting = true;
      button.disabled = true;
      try {
        // Keep request directly inside the click gesture; storage was read before enabling the button.
        const granted = await chrome.permissions.request({ origins: [saved.pattern] });
        requesting = false;
        await refresh(granted ? undefined : L('未授权。再次点击按钮可重试。', 'Access was not granted. Click the button to retry.'));
      } catch (_) {
        requesting = false;
        await refresh(L('申请权限失败，请重试。', 'Permission request failed. Please retry.'));
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.settings) refresh();
    });
    chrome.permissions.onAdded.addListener(() => refresh());
    chrome.permissions.onRemoved.addListener(() => refresh());
    return refresh();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { getPermissionTarget, mount };
  else mount(root.document, root.chrome);
})(typeof globalThis !== 'undefined' ? globalThis : this);
