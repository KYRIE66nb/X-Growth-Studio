(function (root) {
  'use strict';
  const { discovery, view: V } = root.XP;
  const { L, esc } = V;

  function openDiscovery({ owner, acct, graph = new Map(), generate, isCurrent, dark, customReady, defaultGlm = true, hot = false }) {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      :host { all:initial }
      dialog { color-scheme:${dark ? 'dark' : 'light'}; --line:${dark ? '#39434e' : '#dbe3ea'};
        --muted:${dark ? '#afbdca' : '#526575'}; color:CanvasText; background:Canvas;
        font:14px/1.55 system-ui,sans-serif; border:none; width:min(640px,92vw); max-height:85vh;
        border-radius:18px; padding:0; box-shadow:0 18px 72px #0003 }
      dialog::backdrop { background:#08152570 }
      header,form,footer,.choices { display:flex; align-items:center; gap:10px }
      header,footer { justify-content:space-between }
      section { padding:18px 22px }
      h2 { font-size:18px; margin:0 }
      p { color:var(--muted); margin:8px 0 14px; font-size:13px }
      button,input,textarea,select { font:inherit; border-radius:10px; border:1px solid var(--line); padding:9px 12px; box-sizing:border-box }
      button { background:transparent; font-weight:600; cursor:pointer; flex:none; color:inherit }
      .primary { background:#0875c1; color:white; border-color:transparent }
      button:disabled { opacity:.55; cursor:default }
      a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible { outline:2px solid #1d9bf0; outline-offset:2px }
      label { display:flex; gap:10px; align-items:center; margin-top:12px; font-weight:600 }
      .choices { flex-wrap:wrap; gap:8px 18px }
      .choices label { flex:1; white-space:nowrap }
      select { padding:5px 10px; background:Canvas; color:inherit }
      input { flex:1; min-width:0 }
      input,textarea { background:Canvas; color:CanvasText }
      textarea { width:100%; resize:vertical; margin:12px 0 4px }
      [hidden] { display:none!important }
      .scope { display:inline-block; color:var(--muted); font-size:12px; margin-top:6px }
      #notice { color:${dark ? '#f2c86a' : '#855b00'}; font-size:12px }
      article footer { flex-wrap:wrap }
      article { padding:16px 22px; border-top:1px solid var(--line); overflow-wrap:anywhere }
      article header { margin-bottom:8px }
      .verified { color:#1d9bf0; font-size:12px; font-weight:600 }
      a { color:${dark ? '#78c8ff' : '#0669ac'}; font-weight:600; text-decoration:none }
      a:hover { text-decoration:underline }
      output { display:block; margin-top:10px; color:var(--muted) }
      output:empty { display:none }
      small { color:var(--muted) }
      @media(max-width:480px) { section,article { padding:16px } .choices label { flex-basis:100%; justify-content:space-between } }
    </style>
    <dialog aria-labelledby="title">
      <section>
        <header><h2 id="title">${hot ? L('发现热门帖', 'Discover popular posts') : L('找 30 条同类帖','Find 30 similar posts')}</h2>
        <button id="close" type="button" aria-label="${L('关闭','Close')}">×</button></header>
        <small class="scope">${hot ? L('蓝 V 原创 · 不同作者 · 最多 30 条', 'Blue verified originals · distinct authors · up to 30') : L('蓝 V 原创 · 搜索后可编辑评论', 'Blue verified originals · editable reply drafts')}</small>
        <div class="choices"><label>${L('本次使用', 'Use for this search')}
          <select id="engine">
            <option value="glm">GLM-5.3-Flash</option>
            <option value="openai-compatible">${L('自定义 API', 'Custom API')}</option>
          </select>
        </label>
        <label ${hot ? '' : 'hidden'}>${L('发现区域', 'Region')}
          <select id="region">
            <option value="auto">${L('自动（中英热门）', 'Auto (Chinese + English)')}</option>
            <option value="zh">${L('中文区', 'Chinese')}</option>
            <option value="en">${L('英文区', 'English')}</option>
          </select>
        </label></div>
        <p id="hint"></p>
        <form><input aria-label="${L('参考帖链接', 'Reference post URL')}" type="url" ${hot ? 'hidden' : 'required autofocus'} placeholder="https://x.com/…/status/…">
        <button class="primary">${hot ? L('预览并起草（最多 30 条）', 'Preview & draft (up to 30)') : L('搜索并起草','Find & draft')}</button></form>
        <button id="stop" type="button" hidden>${L('停止检索','Stop search')}</button>
        <output role="status" aria-live="polite"></output>
        <output id="notice" role="status"></output>
      </section>
      <div id="results"></div>
    </dialog>`;
    const dialog = shadow.querySelector('dialog');
    const form = shadow.querySelector('form');
    const input = form.querySelector('input');
    const engine = shadow.querySelector('#engine');
    const region = shadow.querySelector('#region');
    const submit = form.querySelector('button');
    const hint = shadow.querySelector('#hint');
    const output = shadow.querySelector('output');
    const results = shadow.querySelector('#results');
    const notice = shadow.querySelector('#notice');
    const progress = text => { output.textContent = text; };
    function showError(error) {
      if (error.stopped) {
        progress(L('已停止检索', 'Search stopped.'));
      } else if (/extension context invalidated/i.test(error.message)) {
        progress(L('扩展已重新加载。请复制参考帖链接，按 ⌘R 或 Ctrl+R 刷新 X 页面后重试。', 'Extension reloaded. Copy the link, refresh X with ⌘R or Ctrl+R, then retry.'));
      } else {
        progress(error.message);
      }
    }
    function check() {
      if (!chrome.runtime?.id) throw new Error('Extension context invalidated');
      if (stopped || !dialog.open) throw Object.assign(new Error('Stopped'), { stopped: true });
      if (!isCurrent()) throw new Error(L('账号或 API 设置已变化，请重新打开','Account or API settings changed. Reopen this tool.'));
    }
    const stop = shadow.querySelector('#stop');
    let finding = false;
    let stopped = false;
    const isBlue = post => discovery.isBlue?.(post) === true;
    function syncButtons() {
      input.disabled = engine.disabled = region.disabled = finding;
      submit.disabled = finding || (engine.value === 'openai-compatible' && !customReady);
      stop.hidden = !finding;
      stop.disabled = stopped;
    }
    stop.onclick = () => {
      if (!finding) return;
      stopped = true;
      stop.disabled = true;
      progress(L('当前请求完成后停止', 'Stopping after the current request'));
    };
    function renderRow({ post, reply }, i) {
      const card = document.createElement('article');
      const url = 'https://x.com/' + post.authorHandle + '/status/' + post.id;
      card.innerHTML = `<header><strong>${i + 1} · @${esc(post.authorHandle)} <span class="verified">✓ ${L('蓝 V', 'Blue verified')}</span></strong>
        <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${L('打开原帖 ↗', 'Open post ↗')}</a></header>
        <div>${esc(post.text.slice(0, 350))}${post.text.length > 350 ? '…' : ''}</div>
        <textarea rows="2" aria-label="${L('回复草稿','Draft reply to')} @${esc(post.authorHandle)}"></textarea>
        <footer><small role="status"></small><button type="button" class="primary">${L('复制草稿','Copy draft')}</button></footer>`;
      const field = card.querySelector('textarea');
      const button = card.querySelector('button');
      const status = card.querySelector('small');
      field.value = reply;
      field.oninput = () => {
        button.disabled = !field.value.trim();
        status.textContent = '';
      };
      field.oninput();
      button.onclick = async () => {
        const text = field.value.trim();
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          if (text === field.value.trim()) status.textContent = L('已复制，请打开原帖粘贴。', 'Copied. Open the post to paste.');
        } catch {
          field.focus();
          field.select();
          status.textContent = L('已选中，请按 ⌘C 或 Ctrl+C 复制。', 'Selected. Press ⌘C or Ctrl+C to copy.');
        }
      };
      results.append(card);
    }
    async function runDiscovery() {
      if (finding || (engine.value === 'openai-compatible' && !customReady)) return;
      stopped = false;
      finding = true;
      const options = engine.value === 'openai-compatible'
        ? { providerId: 'openai-compatible', threadDraft: true }
        : { providerId: 'glm', timeoutMs: 55000 };
      notice.textContent = '';
      syncButtons();
      results.replaceChildren();
      try {
        check();
        const discover = hot ? discovery.popular : discovery.discover;
        const { rows, warning } = await discover({
          link: input.value, region: region.value, owner, acct, graph, progress, check, L,
          generate: async prompt => {
            const result = await generate(prompt, options);
            if (options.threadDraft && !result?.ok && /\(405\)/.test(result?.error)) {
              return { ok: false, error: L(
                '自定义 API 不接受此请求（405）。请核对 Base URL，插件会自动追加 /chat/completions。',
                'Custom API returned 405. Check the base URL. The extension appends /chat/completions.') };
            }
            return result;
          },
          read: params => chrome.runtime.sendMessage({ type: 'xguru:discover-read', owner, ...params }),
        });
        check();
        const unique = new Set();
        const verifiedRows = rows.filter(({ post }) => {
          if (!isBlue(post) || unique.has(post.id)) return false;
          unique.add(post.id);
          return true;
        }).slice(0, discovery.LIMIT);
        progress(hot
          ? L(`找到 ${verifiedRows.length} / 30 条蓝 V 热门帖`, `Found ${verifiedRows.length} / 30 blue verified popular posts`)
          : L(`找到 ${verifiedRows.length} / 30 条同类帖`, `Found ${verifiedRows.length} / 30 similar posts`));
        notice.textContent = warning || (verifiedRows.length < discovery.LIMIT
          ? hot ? L('已放宽点赞要求，符合条件的草稿仍不足 30 条，可切换区域再试。', 'Fewer than 30 eligible drafts after lowering the likes threshold. Try another region.')
            : L('相关结果不足，可换一条参考帖。', 'Try a different reference for more matches.')
          : '');
        verifiedRows.forEach(renderRow);
      } catch (e) {
        showError(e);
      } finally {
        finding = false;
        syncButtons();
      }
    }
    form.onsubmit = event => {
      event.preventDefault();
      if (submit.disabled) return;
      return runDiscovery();
    };
    region.onchange = () => {
      if (finding) return;
      results.replaceChildren();
      notice.textContent = '';
      progress(L('区域已切换，请重新检索', 'Region changed. Run a new search.'));
      syncButtons();
    };
    function updateEngine() {
      const custom = engine.value === 'openai-compatible';
      const provider = custom ? L('自定义 API', 'your API') : L('智谱', 'Zhipu');
      const maxCalls = discovery.MAX_BATCHES + (hot ? 0 : 1);
      hint.textContent = hot
        ? L('先搜热门帖，候选不足时逐步降低点赞要求，最低不限点赞。', 'Searches prioritize popular posts, then relax the likes threshold as needed. ')
        : '';
      const source = hot ? L('候选帖', 'Candidate') : L('参考帖和候选帖', 'Reference and candidate');
      hint.textContent += L(`${source}正文将发给${provider}，最多调用模型 ${maxCalls} 次，可能计费。`,
        `${source} text goes to ${provider} for up to ${maxCalls} model calls. Charges may apply. `);
      hint.textContent += L('草稿可逐条修改、复制。请打开原帖，自行决定是否回复。', 'Edit and copy individual drafts. Open the original post to decide whether to reply.');
      syncButtons();
      progress(submit.disabled ? L('请先在设置中保存自定义 API，并在扩展选项中授权。', 'Save a custom API in settings and grant access in extension options.') : '');
    }
    engine.value = !defaultGlm && customReady ? 'openai-compatible' : 'glm';
    region.value = 'auto';
    engine.onchange = updateEngine;
    updateEngine();
    shadow.querySelector('#close').onclick = () => dialog.close();
    dialog.onclose = () => { stopped = true; host.remove(); };
    document.body.append(host);
    dialog.showModal();
  }
  root.XP.openDiscovery = openDiscovery;
})(window);
