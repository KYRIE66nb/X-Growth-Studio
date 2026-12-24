(function (root) {
  'use strict';
  const { discovery, view: V } = root.XP;
  const { L, esc } = V;

  function openDiscovery({ owner, acct, graph = new Map(), generate, isCurrent, dark, customReady, defaultGlm = true, hot = false, send, grokReady = false, defaultProvider }) {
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
      .bar { position:sticky; bottom:0; background:Canvas; padding:12px 22px; border-top:1px solid var(--line) }
      .bar footer,article header,form { flex-wrap:wrap }
      #confirm-box { max-height:56vh; overflow:auto }
      #confirm-box label,article label { margin:0; font-size:13px }
      #confirm-box footer { margin-top:12px }
      #auto,#trial-drafts,#retry-drafts { margin-top:10px }
      #raw-panel { margin-top:10px }
      #raw-panel summary { cursor:pointer }
      #raw-answer { white-space:pre-wrap; overflow-wrap:anywhere; max-height:180px; overflow:auto; font:inherit }
      input[type=checkbox] { flex:none; accent-color:#0875c1 }
      article header strong { flex:1 }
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
            <option value="grok-web">${L('X Grok 网页', 'X Grok web')}</option>
            <option value="x-grok">Grok · xAI API</option>
            <option value="glm">GLM</option>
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
        <button type="button" id="trial-drafts" hidden>${L('试写 5 条（仅预览）','Try 5 drafts (preview only)')}</button>
        <button type="button" id="retry-drafts" hidden>${L('补写空白评论（仅预览）','Draft missing replies (preview only)')}</button>
        <button id="auto" type="button" hidden>${L('开始自动评论', 'Start auto-commenting')}</button>
        <output role="status" aria-live="polite"></output>
        <output id="notice" role="status"></output>
        <details id="raw-panel" hidden><summary>${L('查看 Grok 原文（仅本次窗口）','Show Grok response (this dialog only)')}</summary><pre id="raw-answer"></pre></details>
        <a id="warmup" hidden href="https://x.com/i/grok" target="_blank" rel="noopener noreferrer">${L('打开 Grok，发送一句话后回来重试', 'Open Grok, send a message and retry')}</a>
      </section>
      <div id="results"></div>
      <div id="batch" class="bar" hidden>
        <div id="confirm-box" hidden>
          <strong id="scope"></strong>
          <p>${L('公开回复会显示在 X。请遵守平台自动化规则，核实已获得所需的平台许可和接收方同意。停止不会撤回已发出的评论。',
            'Replies are public. Follow X automation rules and verify platform approval and recipient consent. Stopping will not retract posted replies.')}
            <a href="https://help.x.com/en/rules-and-policies/x-automation" target="_blank" rel="noopener noreferrer">${L('查看规则','View rules')}</a></p>
          <label><input id="consent" type="checkbox">${L('我已获得所需许可，并同意本次公开发送。','I have the required permissions and approve this run.')}</label>
          <footer><button id="cancel" type="button">${L('取消','Cancel')}</button>
          <button id="confirm" type="button" class="primary" disabled>${L('确认并开始','Confirm and start')}</button></footer>
        </div>
        <footer id="queue">
          <small id="count" role="status"></small>
          <button id="stop" type="button" hidden>${L('停止','Stop')}</button>
          <button id="publish" type="button" class="primary">${L('发布选中评论','Publish selected')}</button>
        </footer>
      </div>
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
    const trialButton = shadow.querySelector('#trial-drafts');
    const retry = shadow.querySelector('#retry-drafts');
    const warmup = shadow.querySelector('#warmup');
    const rawPanel = shadow.querySelector('#raw-panel');
    const rawAnswer = shadow.querySelector('#raw-answer');
    function showRaw(text = '') {
      rawAnswer.textContent = text;
      rawPanel.hidden = !text;
      rawPanel.open = false;
    }
    const progress = text => { output.textContent = text; };
    function showError(error) {
      if (error.stopped) {
        progress(L('已停止。请在 X 核对已发出的评论。', 'Stopped. Check X for any posted replies.'));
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
    const auto = shadow.querySelector('#auto');
    const batch = shadow.querySelector('#batch');
    const queue = shadow.querySelector('#queue');
    const count = shadow.querySelector('#count');
    const publish = shadow.querySelector('#publish');
    const confirmation = shadow.querySelector('#confirm-box');
    const confirm = shadow.querySelector('#confirm');
    const consent = shadow.querySelector('#consent');
    const rows = [];
    const attempted = new Set();
    const limit = Math.min(30, discovery.LIMIT);
    const hasSender = typeof send === 'function';
    let active = false;
    let pending = null;
    let stopped = false;
    const isBlue = post => discovery.isBlue?.(post) === true;
    const canDraft = () => engine.value === 'grok-web' || engine.value === 'glm' ||
      (engine.value === 'openai-compatible' && !!customReady) ||
      (engine.value === 'x-grok' && grokReady === true);
    const eligible = row => !attempted.has(row.post.id) && isBlue(row.post) && !!row.field.value.trim();
    const needsDraft = row => row.pending && !attempted.has(row.post.id) && isBlue(row.post) && !row.field.value.trim();
    const selected = () => rows.filter(row => row.box.checked && eligible(row)).slice(0, limit);
    function syncButtons() {
      const locked = active || !!pending;
      input.disabled = engine.disabled = region.disabled = locked;
      submit.disabled = locked || !canDraft();
      auto.hidden = !hot || !hasSender;
      auto.disabled = auto.hidden || submit.disabled;
      trialButton.hidden = !hot || engine.value !== 'grok-web' || rows.length > 0;
      trialButton.disabled = locked || trialButton.hidden;
      retry.hidden = !hot || !rows.some(needsDraft);
      retry.disabled = submit.disabled || retry.hidden;
      for (const row of rows) {
        row.field.disabled = locked;
        row.field.readOnly = attempted.has(row.post.id);
        row.box.disabled = locked || !eligible(row);
      }
      const size = selected().length;
      batch.hidden = !locked && (!hasSender || !rows.length);
      queue.hidden = !!pending;
      confirmation.hidden = !pending;
      confirm.disabled = !pending || !consent.checked;
      if (!active) count.textContent = L(`已选 ${size} 条`, `${size} selected`);
      publish.hidden = active || !hasSender;
      publish.disabled = locked || !size || !hasSender;
      stop.hidden = !active;
      stop.disabled = stopped;
    }
    stop.onclick = () => {
      if (!active) return;
      stopped = true;
      stop.disabled = true;
      count.textContent = L('当前请求完成后停止', 'Stopping after the current request');
    };
    function stage(automatic) {
      if (pending || active || !hasSender || (automatic && (!hot || !canDraft()))) return;
      const targets = automatic ? [] : selected();
      if (!automatic && !targets.length) return;
      stopped = false;
      try { check(); } catch (e) { showError(e); return; }
      pending = { automatic, targets };
      const area = region.value === 'auto' ? L('中英文', 'Chinese and English') : region.value === 'zh' ? L('中文','Chinese') : L('英文','English');
      shadow.querySelector('#scope').textContent = automatic
        ? L(`@${owner} 将重新搜索${area}热门帖，并用 ${providerName()} 起草后直接公开回复最多 ${limit} 位作者。仅执行一次，不逐条确认。`,
          `@${owner} will run one new ${area} search and publicly reply to up to ${limit} authors with ${providerName()} drafts without individual review.`)
        : L(`@${owner} 将公开发布选中的 ${targets.length} 条评论。仅执行一次。`, `@${owner} will publish ${targets.length} selected replies once.`);
      consent.checked = false;
      syncButtons();
      consent.focus();
    }
    auto.onclick = () => stage(true);
    publish.onclick = () => stage(false);
    consent.onchange = syncButtons;
    shadow.querySelector('#cancel').onclick = () => {
      pending = null;
      consent.checked = false;
      syncButtons();
    };
    confirm.onclick = () => {
      if (!pending || !consent.checked || active) return;
      const run = pending;
      pending = null;
      consent.checked = false;
      return runDiscovery(run);
    };
    async function sendRows(targets) {
      let sent = 0;
      for (const row of targets.slice(0, limit)) {
        check();
        if (!eligible(row)) continue;
        const text = row.field.value.trim();
        let inFlight = true;
        const canSend = () => inFlight && !!chrome.runtime?.id && active && !stopped && dialog.open && isCurrent() && isBlue(row.post);
        if (!canSend()) break;
        attempted.add(row.post.id);
        row.box.checked = false;
        row.status.textContent = L('发送中…','Sending…');
        count.textContent = L(`已发送 ${sent} / ${targets.length}`, `Sent ${sent} / ${targets.length}`);
        let result;
        try { result = await send(row.post, text, canSend); }
        catch { result = {ok:false}; }
        finally { inFlight = false; }
        if (!result?.ok) {
          row.status.textContent = result?.error || L('结果不明，请到 X 核对。','Unconfirmed. Check X.');
          progress(L(`已发送 ${sent} 条，任务已暂停。`, `Sent ${sent}. Run paused. `) + row.status.textContent);
          return;
        }
        row.status.textContent = L('已发送','Sent');
        sent++;
        if (stopped || !dialog.open) break;
        if (row !== targets[targets.length - 1]) await new Promise(resolve => setTimeout(resolve, 3000));
      }
      progress(stopped ? L(`已停止，本次已发送 ${sent} 条。`,`Stopped after ${sent} replies.`) :
        L(`本次已发送 ${sent} 条评论。`,`Published ${sent} replies this run.`));
    }
    function renderRow({ post, reply, pending = false }, i) {
      const card = document.createElement('article');
      const url = 'https://x.com/' + post.authorHandle + '/status/' + post.id;
      card.innerHTML = `<header><strong>${i + 1} · @${esc(post.authorHandle)} <span class="verified">✓ ${L('蓝 V', 'Blue verified')}</span></strong>
        <label ${hasSender ? '' : 'hidden'}><input type="checkbox">${L('选中','Include')}</label>
        <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${L('打开原帖 ↗', 'Open post ↗')}</a></header>
        <div>${esc(post.text.slice(0, 350))}${post.text.length > 350 ? '…' : ''}</div>
        <textarea rows="2" aria-label="${L('回复草稿','Draft reply to')} @${esc(post.authorHandle)}"></textarea>
        <footer><small role="status"></small><button type="button" class="primary">${L('复制草稿','Copy draft')}</button></footer>`;
      const field = card.querySelector('textarea');
      const button = card.querySelector('button');
      const box = card.querySelector('input');
      const status = card.querySelector('small');
      box.onchange = syncButtons;
      box.checked = false;
      field.value = reply;
      if (pending) field.placeholder = L('可手写，或选择可用模型后点“补写空白评论”', 'Write a reply, or choose a model and draft missing replies.');
      field.oninput = () => {
        button.disabled = !field.value.trim();
        status.textContent = '';
        syncButtons();
      };
      button.disabled = !field.value.trim();
      button.onclick = async () => {
        const text = field.value.trim();
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          if (!attempted.has(post.id) && text === field.value.trim()) status.textContent = L('已复制，请打开原帖粘贴。', 'Copied. Open the post to paste.');
        } catch {
          field.focus();
          field.select();
          status.textContent = L('已选中，请按 ⌘C 或 Ctrl+C 复制。', 'Selected. Press ⌘C or Ctrl+C to copy.');
        }
      };
      rows.push({post, box, field, status, button, pending});
      results.append(card);
    }
    retry.onclick = () => {
      if (!retry.disabled) return runDiscovery(null, { reuse: true });
    };
    trialButton.onclick = () => {
      if (!trialButton.disabled) return runDiscovery(null, { trial: true });
    };
    async function runDiscovery(run = null, { reuse = false, trial = false } = {}) {
      if (active || pending || ((!run || run.automatic) && !canDraft())) return;
      if ((trial || reuse) && (run || !hot)) return;
      if (trial && (engine.value !== 'grok-web' || rows.length || reuse)) return;
      stopped = false;
      active = true;
      count.textContent = L('正在处理…','Working…');
      const grokLines = engine.value === 'grok-web';
      const options = grokLines
        ? { providerId: 'grok-web', replyBatch: true, timeoutMs: 120000, check, trial }
        : engine.value === 'openai-compatible'
        ? { providerId: 'openai-compatible', threadDraft: true }
        : { providerId: engine.value, timeoutMs: 55000 };
      syncButtons();
      try {
        check();
        if (run && !run.automatic) {
          await sendRows(run.targets);
          return;
        }
        notice.textContent = '';
        warmup.hidden = true;
        showRaw();
        const cached = reuse ? rows.filter(needsDraft).map(row => row.post) : undefined;
        if (!reuse) {
          rows.length = 0;
          results.replaceChildren();
        }
        const draftLimit = trial ? discovery.TRIAL_LIMIT : limit;
        const callLimit = trial ? 1 : discovery.MAX_BATCHES + (hot ? 0 : 1);
        let calls = 0;
        const discover = hot ? discovery.popular : discovery.discover;
        const { rows: drafts, warning, pending: missing = [] } = await discover({
          link: input.value, region: region.value, owner, acct, graph, progress, check, L, cached, trial, grokLines, onUnparsed: showRaw,
          existingReplies: reuse ? rows.map(row => row.field.value.trim()).filter(Boolean) : [],
          generate: async prompt => {
            check();
            if (++calls > callLimit) throw new Error(L('已到本轮模型调用上限', 'Model call limit reached for this run.'));
            const result = await generate(prompt, options);
            check();
            if (grokLines && !result?.ok && result?.partial) showRaw(result.partial);
            if (grokLines && result?.needWarmup) warmup.hidden = false;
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
        const authors = new Set();
        const verifiedRows = [...drafts, ...missing.map(post => ({ post, reply: '', pending: true }))].filter(({ post }) => {
          const author = post.authorHandle.toLowerCase();
          if (!isBlue(post) || unique.has(post.id) || attempted.has(post.id) || authors.has(author)) return false;
          authors.add(author);
          unique.add(post.id);
          return true;
        }).slice(0, draftLimit);
        if (reuse) {
          const byId = new Map(verifiedRows.map(row => [row.post.id, row.reply]));
          let filled = 0;
          for (const row of rows) {
            const text = byId.get(row.post.id);
            if (!needsDraft(row) || !text) continue;
            row.field.value = text;
            row.pending = false;
            row.box.checked = false;
            row.button.disabled = false;
            filled++;
          }
          progress(filled
            ? L(`已补写 ${filled} 条，未发送。请检查后勾选。`, `Drafted ${filled} replies. Review and select them. Nothing sent.`)
            : L('未补写出可用评论，未发送。', 'No new drafts were available. Nothing sent.'));
          notice.textContent = warning || (rows.some(needsDraft)
            ? L('有些候选帖未通过筛选，已留空。', 'Some candidates were filtered out and left blank.') : '');
          return;
        }
        verifiedRows.forEach(renderRow);
        if (trial) {
          const drafted = verifiedRows.filter(row => !row.pending).length;
          progress(drafted
            ? L(`已试写 ${drafted} 条，未发送。草稿默认不勾选。`, `Previewed ${drafted} drafts. None selected or sent.`)
            : missing.length ? L('试写失败，未发送。', 'Preview failed. Nothing sent.')
            : calls ? L('没有通过筛选的草稿，未发送。', 'No drafts passed the filters. Nothing sent.')
            : L('未找到符合条件的帖子，未调用 Grok。', 'No eligible posts found. Grok was not called.'));
          notice.textContent = warning || '';
          if (missing.length) notice.textContent += L(' 已保留候选帖，补写空白评论会再次调用模型，仅供预览。',
            ' Candidates kept. Drafting missing replies uses the model again and only previews them.');
          return;
        }
        progress(hot
          ? L(`找到 ${verifiedRows.length} / 30 条蓝 V 热门帖`, `Found ${verifiedRows.length} / 30 blue verified popular posts`)
          : L(`找到 ${verifiedRows.length} / 30 条同类帖`, `Found ${verifiedRows.length} / 30 similar posts`));
        notice.textContent = warning || (verifiedRows.length < discovery.LIMIT
          ? hot ? L('已放宽点赞要求，符合条件的草稿仍不足 30 条，可切换区域再试。', 'Fewer than 30 eligible drafts after lowering the likes threshold. Try another region.')
            : L('相关结果不足，可换一条参考帖。', 'Try a different reference for more matches.')
          : '');
        if (missing.length) notice.textContent += L(' 已保留候选帖，可手写或补写空白评论。', ' Candidates kept. Write manually or draft missing replies.');
        if (run?.automatic && rows.length) {
          syncButtons();
          if (!warning && !missing.length) await sendRows(rows);
          else notice.textContent += L(' 自动评论已取消，请先检查草稿。',' Automatic run cancelled. Please review the drafts.');
        }
      } catch (e) {
        showError(e);
      } finally {
        active = false;
        syncButtons();
      }
    }
    form.onsubmit = event => {
      event.preventDefault();
      if (submit.disabled) return;
      return runDiscovery();
    };
    region.onchange = () => {
      if (active || pending) return;
      rows.length = 0;
      results.replaceChildren();
      notice.textContent = '';
      showRaw();
      warmup.hidden = true;
      progress(L('区域已切换，请重新检索', 'Region changed. Run a new search.'));
      syncButtons();
    };
    function providerName() {
      if (engine.value === 'grok-web') return L('X Grok 网页', 'X Grok web');
      if (engine.value === 'x-grok') return 'Grok · xAI API';
      return engine.value === 'openai-compatible' ? L('自定义 API', 'your API') : L('智谱', 'Zhipu');
    }
    function updateEngine() {
      const provider = providerName();
      warmup.hidden = true;
      showRaw();
      const maxCalls = discovery.MAX_BATCHES + (hot ? 0 : 1);
      hint.textContent = hot
        ? L('先搜热门帖，候选不足时逐步降低点赞要求，最低不限点赞。', 'Searches prioritize popular posts, then relax the likes threshold as needed. ')
        : '';
      const source = hot ? L('候选帖', 'Candidate') : L('参考帖和候选帖', 'Reference and candidate');
      if (engine.value === 'grok-web') {
        hint.textContent += L(`${source}正文将发给当前 X 账号的 Grok 网页，无需 API 密钥。请留在本页，Grok 标签页可能短暂显示后自动返回。`,
          `${source} text goes to Grok on your X account. No API key required. Stay here. The Grok tab may appear briefly and return automatically. `);
        hint.textContent += hot
          ? L(`试写最多调用 Grok 1 次，常规起草最多 ${maxCalls} 次。`, `Try 5 uses Grok at most once. Regular runs use up to ${maxCalls} calls. `)
          : L(`最多调用 Grok ${maxCalls} 次。`, `Up to ${maxCalls} Grok calls. `);
      } else {
        hint.textContent += L(`${source}正文将发给${provider}，最多调用模型 ${maxCalls} 次，可能计费。`,
          `${source} text goes to ${provider} for up to ${maxCalls} model calls. Charges may apply. `);
      }
      hint.textContent += L('预览不会发送。你可以编辑、复制草稿，或打开原帖自行回复。', 'Preview never posts. Edit and copy drafts or open the post to reply.');
      syncButtons();
      progress(canDraft() ? '' : engine.value === 'x-grok'
        ? L('请先在设置中配置自己的 xAI 官方 API。', 'Configure your own official xAI API in settings.')
        : L('请先在设置中保存自定义 API，并在扩展选项中授权。', 'Save a custom API in settings and grant access in extension options.'));
    }
    engine.value = ['glm','grok-web','x-grok','openai-compatible'].includes(defaultProvider)
      ? defaultProvider : !defaultGlm && customReady ? 'openai-compatible' : 'glm';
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
