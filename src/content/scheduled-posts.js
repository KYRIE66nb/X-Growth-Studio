/* One-time drafts use the account and provider selected when the user scheduled them. */
(function (root) {
  'use strict';

  function config(settings) {
    const providerId = settings.aiProvider || 'glm';
    const custom = providerId === 'openai-compatible';
    const model = providerId === 'x-grok' ? settings.xaiModel : custom ? settings.aiModel : '';
    return { providerId, model: (model || '').trim(),
      baseUrl: custom ? (settings.aiBaseUrl || '').trim().replace(/\/+$/, '') : '' };
  }

  function shortBrief(topic) {
    // Replace long word targets without discarding language or unrelated numeric facts.
    return topic.replace(/(\d+)(?:\s*(?:[-–—~～至到]|to)\s*(\d+))?\s*(?:个\s*)?(英文单词|英语单词|单词|(?:English\s+)?words?\b|中文字|汉字|字(?!节|段|母|体|典|符串)符?)/gi,
      (match, low, high, unit) => {
        const words = /单词|word/i.test(unit);
        if (Math.max(+low, +(high || 0)) <= (words ? 40 : 120)) return match;
        if (/word/i.test(unit)) return /English/i.test(unit) ? '30 English words' : '30 words';
        if (words) return unit === '单词' ? '30 个单词' : '30 个英文单词';
        return /中文|汉字/.test(unit) ? '100 个汉字' : '100 字';
      });
  }

  function inspect(raw, L) {
    let text = typeof raw === 'string' ? raw.trim() : '';
    // Accept only a complete leading reasoning block. Any remaining markers fail closed.
    text = text.replace(/^<(think|thinking|reasoning|analysis)>[\s\S]*?<\/\1>/i, '').trim();
    const fence = /^\x60{3}(?:text|plaintext|markdown|json)?\s*\n([\s\S]*?)\n\s*\x60{3}$/i.exec(text);
    if (fence) text = fence[1].trim();
    if (text.startsWith('{')) {
      try {
        const data = JSON.parse(text);
        const [key] = Object.keys(data);
        if (Object.keys(data).length === 1 && ['text','post','tweet','content'].includes(key) &&
            typeof data[key] === 'string') text = data[key].trim();
      } catch (_) { /* An unparsed object is rejected below. */ }
    }
    text = text.replace(/^(?:正文|推文|短帖|最终正文|post|tweet|final answer)\s*[:：]\s*/i, '').trim();
    if (/^“[^“”]*”$|^"[^"]*"$/.test(text)) text = text.slice(1,-1).trim();
    if (!text || /^(?:null|undefined|n\/a)$/i.test(text)) return { error:L('模型返回的正文为空', 'The model returned no post text') };
    if (/^(?:(?:I(?:['’]m| am) )?sorry[,，.! ]*)?I (?:can(?:not|['’]t)|am unable to) (?:fulfill|comply|help|assist|generate|provide|write)\b|^(?:很?抱歉[，,。 ]*)?我(?:无法|不能)(?:完成|提供|协助|帮助|生成|撰写|满足)/i.test(text)) {
      return { error:L('模型未提供可用正文，请调整写作要求', 'No usable post. Adjust the instructions.'), refused:true };
    }
    const reasoning = /<[\/|]?(?:analysis|think(?:ing)?|reasoning)\b|^[\s*#]*(?:analysis|thinking|thoughts?|reasoning|思考(?:过程)?|分析过程)[\s*]*[:：]/im;
    if (!/[\p{L}\p{N}]/u.test(text) || reasoning.test(text) ||
        /^[*# ]*(?:here(?:'s| is) (?:your |the |a )?(?:tweet|post)|以下是.*(?:推文|短帖))[* ]*[:：]/i.test(text) ||
        /https?:\/\/|www\.|@\w|\x60{3}|<\/?\w+[^>]*>|^\s*[\[{]/im.test(text)) {
      return { error:L('格式不符，请只生成一条纯文本正文，去掉解释、链接和 @账号', 'Invalid format. Return only the post without explanations, links or mentions') };
    }
    const length = Array.from(text).reduce((n,c) => n + (c.codePointAt(0) <= 0x10ff ? 1 : 2), 0);
    if (length > 280) return { error:L('正文过长，加权长度 ' + length + '/280', 'Post too long, weighted length ' + length + '/280') };
    return {text,length};
  }

  // Preview and scheduled drafts use the same validation. Only generation may be retried.
  async function draft(job, { verify, generate, L }) {
    const prompt = [
      '写一条可直接发布的 X 原创短帖。使用要求指定的语言，否则沿用输入语言。',
      '写作主题与风格：' + shortBrief(job.topic),
      '单条短帖的长度限制优先于上述字数要求。只选一个具体细节和一个清晰观察，篇幅不足时省略次要要求。不要虚构个人经历、新闻、数据或引用。',
      '只输出最终正文，不加标题、引号、解释、链接、@账号或 Markdown。中文不超过 120 字，英文不超过 240 个字符（含空格，约 30 词）。',
    ].join('\n');
    let error;
    for (let attempt = 0; attempt < 2; attempt++) {
      const settings = await verify();
      const retry = attempt ? '\n上次未通过校验：' + error + '。请重新写一句完整的短帖，中文不超过 80 字，英文不超过 180 个字符。' : '';
      const result = await generate(prompt + retry, { settings, providerId: job.providerId, timeoutMs: 55000,
        threadDraft: job.providerId === 'openai-compatible' });
      if (job.providerId === 'x-grok' && ((!result?.ok && !result?.error) || (result?.provider && result.provider !== 'x-grok'))) {
        throw new Error(L('X Grok 当前不可用，请检查配置或选择其他模型。','X Grok is unavailable. Check the settings or choose another provider.'));
      }
      if (!result?.ok) {
        if (!['API 返回内容为空','模型输出被截断'].includes(result?.error)) {
          throw new Error(result?.error || L('生成失败', 'Generation failed'));
        }
        error = result.error;
      } else {
        const post = inspect(result.text, L);
        if (!post.error) return post;
        if (post.refused) throw new Error(post.error);
        error = post.error;
      }
    }
    throw new Error(error + L('。已重写一次，未发布。', '. Retried generation once. Nothing published.'));
  }

  async function execute(job, { current, loadSettings, generate, publish, L }) {
    async function verify() {
      const settings = await loadSettings();
      if (!current(job.owner)) throw new Error(L('请检查 X 登录账号', 'Check your X account'));
      const now = Date.now();
      if (!Number.isFinite(job.when) || now < job.when || now - job.when > 900000) {
        throw new Error(L('已超出计划时间窗口', 'Outside the scheduled window'));
      }
      const fields = config(settings);
      if (!['x-grok','glm','openai-compatible'].includes(job.providerId) ||
          Object.keys(fields).some(k => fields[k] !== job[k])) {
        throw new Error(L('模型配置已更改，请重新定时', 'AI configuration changed. Reschedule this post.'));
      }
      return settings;
    }
    let text;
    if (Object.hasOwn(job, 'approvedText')) {
      const post = inspect(job.approvedText, L);
      if (post.error || post.text !== job.approvedText) {
        throw new Error(L('保存的正文校验失败，未发布。请重新预览。', 'Saved post is invalid. Preview it again.'));
      }
      text = post.text;
    } else {
      ({text} = await draft(job, {verify, generate, L}));
    }
    await verify();
    if (job.autoPublish !== true) return { ok: true, draftText: text };
    if (typeof publish !== 'function') throw new Error(L('当前页面无法发布，请检查 X 编辑器。','The X composer is unavailable.'));
    // Single submission outside the model retry loop. An ambiguous result must never trigger a resend.
    const unknown = L('发布结果未知，请到 X 核对。未重试。', 'Publication unconfirmed. Check X. No retry was attempted.');
    let result;
    try { result = await publish(text); }
    catch { throw new Error(unknown); }
    if (result?.ok !== true) throw new Error(result?.error || unknown);
    return { ok: true, published: true, draftText: text };
  }

  function open({ owner, settings, dark, current, generate }) {
    const { L, esc } = root.XP.view;
    const provider = config(settings);
    const name = root.XP.aiBrain.getProvider(provider.providerId);
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      :host{all:initial}dialog{color-scheme:${dark?'dark':'light'};background:Canvas;color:CanvasText;border:0;
      border-radius:18px;padding:22px;width:min(480px,82vw);max-height:80vh;font:14px/1.5 system-ui,sans-serif}
      dialog::backdrop{background:#08152570}header,article{display:flex;align-items:center;justify-content:space-between;gap:12px}
      h2{font-size:18px;margin:0}p,small,output{color:${dark?'#b0c2d0':'#536471'}}label,output{display:block;margin:12px 0}
      input,textarea,button{font:inherit;border:1px solid #8195ab70;border-radius:10px;padding:8px 12px;color:inherit;background:Canvas}
      input,textarea{width:100%;box-sizing:border-box;display:block;margin-top:5px;resize:vertical}
      button{cursor:pointer;flex:none}button:disabled{opacity:.6}form button{width:100%;font-weight:bold}
      button[type=submit]{background:#0875c1;color:white;margin-top:8px}output{white-space:pre-wrap;overflow-wrap:anywhere}
      #fixed,.auto{display:flex;align-items:center;gap:8px;margin:10px 0;font-weight:600}#fixed[hidden]{display:none}
      #fixed input,.auto input{width:16px;height:16px;accent-color:#0875c1;margin:0}
      #scope{border-radius:10px;padding:10px 12px;background:${dark?'#392812':'#fff4df'};color:${dark?'#ffda95':'#724405'}}
      .review{display:flex;align-items:center;gap:12px;margin-top:8px;flex-wrap:wrap}
      .review button{font-weight:600;padding:5px 10px}.review a{text-decoration:underline}
      article>div{min-width:0}article .copy{white-space:pre-wrap}output:empty{display:none}
      output:not(:empty){padding:10px 12px;background:#6486a814;border-radius:10px;color:CanvasText}
      header.history{margin-top:16px}form p{font-size:13px;margin:8px 0 12px}
      @media(max-width:520px){dialog{padding:16px;width:calc(100vw - 52px)}article{flex-direction:column;align-items:flex-start}}
      article{border-top:1px solid #8195ab50;padding:14px 0;overflow-wrap:anywhere}a{color:${dark?'#79ceff':'#0064a3'}}
    </style><dialog aria-labelledby="scheduled-title"><header><h2 id="scheduled-title">${L('定时发帖','Schedule a post')}</h2>
    <button id="close" aria-label="${L('关闭','Close')}">×</button></header>
    <p>@${esc(owner)} · ${esc(name ? L(name.zh,name.en) : provider.providerId)} ${esc(provider.model)}</p>
    <form><label>${L('主题和写作要求','Topic and instructions')}
    <textarea required maxlength="1000" rows="3" placeholder="${L('例如，用中文聊聊独立开发者如何找到第一批用户，轻松一点','Example: A casual post on finding your first customers')}"></textarea></label>
    <label>${L('计划时间','Scheduled time')} · ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}
    <input type="datetime-local" required></label>
    <p>${L('单帖最多 280 加权字符。可先预览并选定正文，也可到时生成。默认仅保存到本机，供你确认。','Preview now or generate later, up to 280 weighted characters. By default, drafts are saved locally for review.')}</p>
    <p>${L('每次生成最多重写一次，模型可能计费。请保持浏览器运行、账号登录。延迟超过 15 分钟会跳过。','Invalid drafts are retried once. Fees may apply. Keep the browser running and stay signed in. Skipped if over 15 minutes late.')}</p>
    <button type="button" id="preview">${L('仅生成预览','Preview only')}</button>
    <output role="status"></output>
    <label id="fixed" hidden><input type="checkbox">${L('保留这条预览，到时不再调用模型','Keep this exact preview without calling the model again')}</label>
    <label class="auto"><input type="checkbox" id="auto-publish" aria-describedby="scope">${L('到时自动公开发布一条帖子','Automatically publish one public post')}</label>
    <p id="scope" role="status" hidden></p>
    <button type="submit">${L('添加定时草稿','Schedule draft')}</button></form>
    <header class="history"><b>${L('草稿与计划','Drafts and schedules')}</b>
    <button id="refresh">${L('刷新','Refresh')}</button></header><section></section></dialog>`;
    const find = s => shadow.querySelector(s);
    const dialog = find('dialog'), topic = find('textarea'), when = find('input'), status = find('output');
    const fixed = find('#fixed'), usePreview = find('#fixed input'), submit = find('button[type=submit]');
    const auto = find('#auto-publish'), scope = find('#scope');
    let preview = null;
    function syncMode() {
      scope.hidden = !auto.checked;
      if (auto.checked) {
        const time = when.value.replace('T',' ');
        const exact = preview && usePreview.checked;
        const mode = exact ? L('预览正文','the exact preview') : L('届时生成的内容，不再确认','a newly generated post without further review');
        scope.textContent = L(
          `@${owner} 将于 ${time} 公开发布${mode}。请保持浏览器运行、账号登录、X 编辑器可用。失败或结果不明时不会重发。`,
          `@${owner} will publicly share ${mode} at ${time}. Keep your browser open, stay signed in and leave the X composer available. Failed or unconfirmed submissions are never retried.`);
        submit.textContent = exact ? L('确认定时发布这条正文','Schedule this exact post') : L('确认到时生成并公开发布','Schedule generation and publication');
        return;
      }
      submit.textContent = preview && usePreview.checked ? L('定时保存这条正文','Schedule this exact draft')
        : preview ? L('到时重新生成草稿','Regenerate at the scheduled time') : L('添加定时草稿','Schedule draft');
    }
    function clearPreview() {
      preview = null;
      auto.checked = false;
      usePreview.checked = false;
      fixed.hidden = true;
      status.textContent = '';
      syncMode();
    }
    auto.checked = false;
    auto.onchange = syncMode;
    function resetApproval() {
      auto.checked = false;
      syncMode();
    }
    usePreview.onchange = resetApproval;
    const date = new Date(Date.now() + 10 * 60000);
    when.value = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
    const labels = { scheduled:L('已计划','Scheduled'),running:L('执行中','Running'),sent:L('已发布','Published'),ready:L('待确认','Ready for review'),
      failed:L('失败','Failed'),cancelled:L('已取消','Cancelled'),missed:L('已错过','Missed'),unknown:L('请到 X 核实','Check X') };
    function render(jobs) {
      const list = find('section');
      list.textContent = jobs.length ? '' : L('暂无任务','No drafts scheduled');
      const priority = j => ['scheduled', 'running'].includes(j.status) ? 0 : 1;
      const ordered = jobs.slice().sort((a,b) => priority(a)-priority(b) || (priority(a) ? b.when-a.when : a.when-b.when));
      for (const job of ordered) {
        const row = document.createElement('article');
        const mode = job.autoPublish ? L('自动发布','Auto-publish') : L('仅草稿','Draft only');
        row.innerHTML = `<div><small>${esc(new Date(job.when).toLocaleString())} · ${esc(labels[job.status] || job.status)}${job.status === 'sent' ? '' : ' · ' + mode}</small>
          <div class="copy">${esc(job.draftText || job.approvedText || job.topic)}</div>
          <small>${[job.approvedText ? L('已选定正文', 'Exact preview') : '', esc(job.error || '')].filter(Boolean).join(' · ')}</small></div>`;
        if (job.status === 'ready' && job.draftText) {
          const actions = document.createElement('div');
          actions.className = 'review';
          const copy = document.createElement('button');
          copy.type = 'button';
          copy.textContent = L('复制草稿','Copy draft');
          copy.onclick = async () => {
            if (!current()) {
              copy.textContent = L('请重新打开面板','Reopen panel');
              return;
            }
            try {
              await navigator.clipboard.writeText(job.draftText);
              copy.textContent = L('已复制','Copied');
            } catch {
              copy.textContent = L('请手动选择正文复制','Select the text to copy');
            }
          };
          const link = document.createElement('a');
          link.href = 'https://x.com/compose/post';
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = L('打开 X 撰写框','Open X composer');
          actions.append(copy, link);
          row.firstChild.append(actions);
        }
        if (job.status !== 'running') {
          const btn = document.createElement('button');
          const pending = job.status === 'scheduled';
          btn.textContent = pending ? L('取消','Cancel') : L('移除记录','Remove');
          btn.onclick = () => request(pending ? 'cancel' : 'remove', { id: job.id });
          row.append(btn);
        }
        list.append(row);
      }
    }
    let busy = false;
    function setBusy(value) {
      busy = value;
      find('#preview').disabled = submit.disabled = usePreview.disabled = auto.disabled = value;
      topic.readOnly = when.readOnly = value;
    }
    async function request(action, fields = {}) {
      if (busy) return;
      setBusy(true);
      try {
        if (!current()) throw new Error(L('账号或配置已改变，请重新打开','Account or settings changed. Reopen this panel.'));
        if (action === 'preview') {
          clearPreview();
          const verify = () => {
            if (!dialog.open || !current() || topic.value.trim() !== fields.topic) {
              throw new Error(L('内容、账号或配置已改变，请重新预览','Topic, account or settings changed. Preview again.'));
            }
            return settings;
          };
          status.textContent = L('正在生成预览…','Generating preview…');
          const post = await draft(fields, {verify, generate, L});
          verify();
          preview = {topic: fields.topic, text: post.text};
          usePreview.checked = true;
          fixed.hidden = false;
          syncMode();
          status.textContent = L('仅预览，未发布','Preview only, unpublished') + ' · ' + post.length + '/280\n' + post.text;
          return;
        }
        const res = await chrome.runtime.sendMessage({ type:'xguru:schedule', action, owner, ...fields });
        if (!res?.ok) throw new Error(res?.error || L('任务操作失败','Schedule unavailable'));
        if (!dialog.open || !current()) {
          dialog.close();
          return;
        }
        render(res.jobs);
        if (action === 'add') {
          topic.value = '';
          clearPreview();
          status.textContent = fields.autoPublish
            ? L('已安排自动公开发布，可在下方取消。','Public post scheduled. Cancel it below if needed.')
            : fields.approvedText ? L('已安排保存预览正文','Exact draft scheduled')
            : L('已安排到时生成草稿','Draft generation scheduled');
        }
      } catch (e) {
        clearPreview();
        status.textContent = e.message;
      }
      finally { setBusy(false); }
    }
    function prepare(action) {
      const time = new Date(when.value).getTime();
      if (!topic.value.trim()) {
        status.textContent = L('请填写主题','Enter a topic');
        return;
      }
      if (action === 'add' && !(time > Date.now())) {
        when.setCustomValidity(L('请选择未来时间','Choose a future time'));
        when.reportValidity();
        return;
      }
      if (provider.providerId === 'x-grok' && (!name || !root.XP.aiBrain.isProviderReady(settings))) {
        status.textContent = L('X Grok 暂不可用，请配置 xAI API 或选择其他模型。','X Grok unavailable. Configure the xAI API or choose another model.');
        return;
      }
      if (!root.XP.aiBrain.isProviderReady(settings)) {
        status.textContent = L('请先在设置里配置模型','Configure your AI provider in settings first');
        return;
      }
      const fields = { topic:topic.value.trim(), when:time, ...provider };
      if (action === 'add' && usePreview.checked) {
        if (!preview || fields.topic !== preview.topic) {
          clearPreview();
          status.textContent = L('主题已变更，请重新预览', 'Topic changed. Preview again.');
          return;
        }
        fields.approvedText = preview.text;
      }
      if (action === 'add' && auto.checked) fields.autoPublish = true;
      return request(action, fields);
    }
    when.oninput = () => {
      when.setCustomValidity('');
      resetApproval();
    };
    topic.oninput = clearPreview;
    find('#preview').onclick = () => prepare('preview');
    find('form').onsubmit = event => {
      event.preventDefault();
      return prepare('add');
    };
    find('#refresh').onclick = () => request('list');
    find('#close').onclick = () => dialog.close();
    function onStorageChange(changes, area) {
      if (area !== 'local' || !changes.xguruScheduledPosts || !dialog.open) return;
      if (!current()) {
        dialog.close();
        return;
      }
      const jobs = changes.xguruScheduledPosts.newValue;
      render(Array.isArray(jobs) ? jobs.filter(job => job?.owner?.toLowerCase?.() === owner.toLowerCase()) : []);
    }
    const changes = chrome.storage?.onChanged;
    changes?.addListener(onStorageChange);
    dialog.onclose = () => {
      changes?.removeListener(onStorageChange);
      host.remove();
    };
    document.body.append(host);
    dialog.showModal();
    request('list');
  }
  const api = { open, execute, config, draft };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XP.scheduledPosts = api;
})(globalThis);
