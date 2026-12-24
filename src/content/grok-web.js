/* Runs in the extension's isolated world. Only use the Grok composer on a fresh, private page. */
(function () {
  'use strict';
  if (location.origin !== 'https://x.com' || location.pathname !== '/i/grok' || window !== top) return;
  const fail = (error, extra) => ({ok:false, error, ...extra});
  const incompatible = error => fail(error, {code:'grok_page_incompatible'});
  const pause = () => new Promise(resolve => setTimeout(resolve,200));
  const normalized = text => String(text || '').replace(/\s+/gu,' ').trim();
  const one = nodes => nodes.length === 1 ? nodes[0] : null;
  const visible = el => !!el && el.isConnected && !!el.getClientRects().length && !el.closest('[hidden],[aria-hidden="true"]');
  const button = (el, label) => one([...el.querySelectorAll('button[aria-label]')].filter(
    b => visible(b) && label.test(b.getAttribute('aria-label').trim())));
  const privateMode = /^(?:private(?: chat)?|私密(?:对话|聊天)?|隐私(?:模式)?|私人(?:对话|聊天)?|私密對話)$/i;
  const sendLabel = /^(?:send(?: message)?|发送(?:消息)?|傳送(?:訊息)?|發送)$/i;
  const stopLabel = /^(?:stop(?: generating)?|停止(?:生成)?)$/i;
  const regenerate = /^(?:regenerate(?: response)?|重新生成(?:回答|回复)?|重新產生|重新產生回覆)$/i;
  const conversation = scope => one([...scope.querySelectorAll('[role="region"]')].filter(el =>
    visible(el) && /^(?:conversation|对话|会话|聊天|對話|交談)$/i.test(el.getAttribute('aria-label') || '')));
  const page = () => one([...document.querySelectorAll('main [aria-label="Grok"]')].filter(visible));
  const editor = scope => one([...scope.querySelectorAll('fieldset [contenteditable="true"][role="textbox"], fieldset textarea')].filter(visible));
  const contents = el => el.tagName === 'TEXTAREA' ? el.value : el.innerText;
  const problem = () => {
    const alerts=[...document.querySelectorAll('main [role="alert"],[role="alertdialog"]')].filter(visible);
    if (!alerts.length) return null;
    const text = alerts.map(n=>n.innerText).join(' ');
    if (/rate limit|usage limit|out of requests|too many requests|限流|次数上限|已达上限/i.test(text)) {
      return fail('Grok 当前额度或频率受限，本次已停止。',{rateLimited:true});
    }
    return fail('Grok 页面有提示或验证要求，请打开 Grok 查看。');
  };

  let claimed = false, interrupted = false;
  function guard(owner, sent=false, readingVisible=false) {
    if (interrupted || (!(sent && readingVisible) && document.visibilityState !== 'hidden') || location.pathname !== '/i/grok' ||
        location.hash || (location.search && !(sent && /^\?conversation=[\w-]+$/.test(location.search)))) {
      return fail('Grok 标签页已打开或跳转，已停止本次起草。', {preserveTab:true});
    }
    const identity = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    const user = /^\/(\w{1,15})\/?$/.exec(identity?.getAttribute('href') || '')?.[1];
    if (!user || user.toLowerCase()!==owner.toLowerCase()) return fail('Grok 登录账号与当前 X 账号不匹配，请检查登录状态。');
    return problem();
  }

  function probe(owner) {
    if (claimed) return fail('Grok 标签页已使用，本次不会重复提交。');
    if (!document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')) return {ok:true,ready:false};
    const error=guard(owner);
    if (error) return error;
    const scope=page();
    if (!scope) return {ok:true,ready:false};
    const field=editor(scope);
    if (conversation(scope) || (field && normalized(contents(field)))) return fail('Grok 页面已有内容，已保留并停止。', {preserveTab:true});
    return {ok:true,ready:!!field && !!button(scope,privateMode)};
  }

  function focusEditor(field) {
    field.focus({preventScroll:true});
    if (!field.isContentEditable || normalized(contents(field))) return;
    // The inactive tab can have no selection. Place the caret in its empty paragraph
    // and let the editor process selectionchange before passing it any text.
    const range=document.createRange();
    range.selectNodeContents(field.querySelector('p') || field);
    range.collapse(true);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function fill(field, prompt, firstAttempt) {
    if (field.tagName==='TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,prompt);
    } else {
      if (field.matches('[data-lexical-editor="true"]') && firstAttempt) {
        // Lexical handles multi-line text in a single paste transaction. Do not
        // use the system clipboard or assign innerText behind its back.
        const data=new DataTransfer();
        data.setData('text/plain',prompt);
        field.dispatchEvent(new ClipboardEvent('paste',{
          bubbles:true, cancelable:true, composed:true, clipboardData:data
        }));
        return;
      }
      if (!field.contains(window.getSelection()?.anchorNode)) return;
      if (document.execCommand('insertText',false,prompt) || normalized(contents(field)) ||
          field.matches('[data-lexical-editor="true"]')) return;
      field.innerText=prompt;
    }
    field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:prompt}));
  }

  function readAnswer(scope, prompt, replyBatch, scheduledPost) {
    const region=conversation(scope);
    if (!region) return null;
    const user=one(region.querySelectorAll('[class~="group/user"]'));
    const quoted=user && one(user.querySelectorAll('.whitespace-pre-wrap'));
    if (!quoted) return null;
    if (normalized(quoted.textContent)!==normalized(prompt) && normalized(quoted.innerText)!==normalized(prompt)) {
      return fail('Grok 对话与本次输入不一致，未使用回答。');
    }
    // A matching prompt is enough to resume rendering the same page. Reading
    // text still requires the final answer toolbar and no streaming indicator.
    const waiting={pending:true};
    if (button(scope,stopLabel) || region.querySelector('[aria-busy="true"]')) return {pending:true, generating:true};
    // Suggested follow-ups duplicate the answer in buttons outside this sibling.
    const answer=user.nextElementSibling;
    if (!answer || !button(answer,regenerate)) return waiting;
    const traces=[...answer.querySelectorAll('.grok-trace-soft-enter')].filter(visible);
    const final=traces.at(-1);
    if (!final || !button(final.parentElement.nextElementSibling || answer,regenerate)) return waiting;
    const result=readBlock(final,replyBatch || scheduledPost);
    if (!result?.text || normalized(result.text)===normalized(prompt)) return result?.ok===false ? result : waiting;
    // A post can end in a separate paragraph. Never use the last paragraph
    // alone or cross over the explicit start of the current response.
    if (scheduledPost && !/^XGSPOST(?:\s|$)/u.test(result.text) && /\bXGSEND$/u.test(result.text)) {
      const parts=[result.text];
      for (let i=traces.length-2;i>=0;i--) {
        if (traces[i].parentElement!==final.parentElement) break;
        const previous=readBlock(traces[i],true);
        if (!previous?.text || previous.text.includes('XGSEND')) break;
        parts.unshift(previous.text);
        if (/^XGSPOST(?:\s|$)/u.test(previous.text)) {
          result.text=parts.join('\n');
          break;
        }
      }
    }
    // A batch can be split across sibling traces. Only walk back over adjacent
    // numbered paragraphs in the same final response, never into reasoning.
    if (replyBatch && traces.length>1 && /^(?:[RQ]\d{2}\s*[=＝:：]|XGSEND$)/u.test(result.text)) {
      const parts=[result.text];
      for (let i=traces.length-2;i>=0;i--) {
        const trace=traces[i];
        if (trace.parentElement!==final.parentElement) break;
        const previous=readBlock(trace,true);
        if (!previous?.text || !/^[RQ]\d{2}\s*[=＝:：]/u.test(previous.text)) break;
        parts.unshift(previous.text);
      }
      result.text=parts.join('\n');
    }
    return result;
  }

  function readBlock(final, structured) {
    if (final.closest('button,[role="button"],details') || final.querySelector('details,[role="status"],[aria-busy="true"]')) return null;
    const blocks=[...final.querySelectorAll('p,pre')].filter(el=>visible(el) && !el.closest('button,details,[role="button"]'));
    if (!blocks.length) return null;
    // Never turn a partial list, table, explanation or citation into a public post.
    const invalid = () => fail('Grok 回答含无法还原的格式，请要求只输出纯文本正文或 JSON。');
    if (final.querySelector('ul,ol,table,h1,h2,h3,h4,h5,h6,blockquote,figure,img,video,iframe')) return invalid();
    const remaining=final.cloneNode(true);
    remaining.querySelectorAll('p,pre,button,[role="button"],[aria-hidden="true"]').forEach(el=>el.remove());
    if (normalized(remaining.textContent)) return invalid();
    if (blocks.some(el=>el.tagName==='PRE' && el.querySelectorAll('code').length!==1)) return invalid();
    if (blocks.some(el=>el.tagName==='PRE') && blocks.length!==1) {
      if (!structured || blocks.length!==2 || blocks[0].tagName!=='P' ||
          blocks[1].tagName!=='PRE' || !/^Result:$/i.test(blocks[0].innerText.trim())) return invalid();
      blocks.shift();
    }
    const text = blocks.map(el=>{
      if (el.tagName==='PRE') return el.querySelector('code').textContent;
      // Grok's whitespace-normal paragraphs flatten Q/R line boundaries.
      // Preserve those boundaries on plain text only, never hidden markup.
      return structured && el.childElementCount===0 && normalized(el.textContent)===normalized(el.innerText)
        ? el.textContent : el.innerText;
    })
      .map(s=>s.trim()).filter(Boolean).join('\n\n');
    return text ? {ok:true,text} : null;
  }

  // Regenerate can appear while the text is still streaming. A quiet interval
  // alone cannot distinguish a pause in the last reply from the end of a batch.
  function hasBatchEnd(text) {
    return /\sXGSEND$/u.test(text) || /^(?:skip|跳过)[\s\p{P}]*$/iu.test(text) ||
      (text.startsWith('[') && text.endsWith(']'));
  }

  function markedFragment(text, scheduledPost) {
    const start=scheduledPost ? /^XGSPOST\s+\S/u : /^[QR]01\s*=\s*\S/u;
    if (!start.test(text) || /XGSEND/i.test(text)) return false;
    // Never interpret an explicit refusal or a service limit as a stalled draft.
    const blocked=/\b(?:401|403|429|rate limit\w*|usage limit|out of requests|too many requests|limit reached|quota exceeded|sign in|unauthorized|forbidden)\b|限流|上限|过于频繁|额度不足|登录|验证/iu;
    const refused=/\b(?:sorry|I can(?:not|['’]t)|I(?: am|['’]m) unable to)\b|抱歉|无法|不能|拒绝/iu;
    return !blocked.test(text) && !refused.test(text);
  }

  async function write({owner,prompt,deadline,keepOnReadError,replyBatch,scheduledPost,renderId}) {
    const structured=replyBatch || scheduledPost;
    if (typeof prompt!=='string' || !prompt.trim() || prompt.length>64000 ||
        !Number.isFinite(deadline) || deadline<=Date.now()) return fail('Grok 请求已过期或内容为空。');
    const ready=probe(owner);
    if (!ready.ready) return ready.ok ? incompatible('Grok 输入框未就绪，请打开 Grok 检查。') : ready;
    claimed=true;
    let readingVisible=false, nextRender=0, waitingSince=0;
    const takeover=()=>{
      if (document.visibilityState!=='hidden' && !readingVisible) interrupted=true;
    };
    const interaction=event=>{ if (event.isTrusted && readingVisible) interrupted=true; };
    const inputs=['pointerdown','keydown','beforeinput','wheel'];
    for (const type of inputs) document.addEventListener(type,interaction,true);
    document.addEventListener('visibilitychange',takeover);
    try {
      let sent=false, last='', focused=null, attempts=0, toggles=0, nextToggle=0;
      let previousField=null, stableSince=0, incomplete=false, generating=false;
      const expected=normalized(prompt);
      // Preserve only an explicit trial's unreadable response. Never resubmit it.
      const readFailure=result=>keepOnReadError ? {
        ...result, preserveTab:true, keepForReview:true, error:result.error+' 已保留试写的私密对话，可切到 Grok 查看。'
      } : result;
      // The transport caps each request. A second 65 s cap here used to
      // discard slow, still-generating answers before the caller's deadline.
      const until=deadline;
      const prepareBy=Math.min(until,Date.now()+15000);
      let reason='Grok 输入框未就绪';
      while (Date.now()<until) {
        const error=guard(owner,sent,readingVisible);
        if (error) return error;
        const finishing=sent && (keepOnReadError || structured) && Date.now()>=until-2000;
        const scope=page();
        if (!sent && Date.now()>=prepareBy) break;
        if (scope && !sent) {
          if (conversation(scope)) return fail('Grok 对话已变化，未提交请求。', {preserveTab:true});
          const field=editor(scope);
          const privacy=button(scope,privateMode);
          const pressed=privacy?.getAttribute('aria-pressed');
          const text=field && normalized(contents(field));
          if (text && !attempts) return fail('Grok 输入框已有内容，未覆盖。', {preserveTab:true});
          if (pressed!=='true') {
            reason='Grok 私密模式未开启';
            if (pressed==='false' && !attempts && toggles<2 && Date.now()>=nextToggle) {
              toggles++;
              nextToggle=Date.now()+1500;
              privacy.click();
            }
          } else if (!field) {
            reason='未找到 Grok 输入框';
          } else if (!text) {
            reason='Grok 输入框未接收提示词';
            if (attempts<3) {
              if (focused!==field) {
                focusEditor(field);
                focused=field;
              } else {
                fill(field,prompt,previousField!==field);
                previousField=field;
                attempts++;
                focused=null;
              }
            }
          } else if (text!==expected) {
            reason='Grok 输入框里的提示词不完整';
          } else {
            const submit=button(field.closest('fieldset'),sendLabel);
            reason=submit ? 'Grok 发送按钮未启用' : '未找到 Grok 发送按钮';
            if (submit && !submit.disabled && submit.getAttribute('aria-disabled')!=='true') {
              if (guard(owner) || Date.now()>=prepareBy) return fail('Grok 页面状态已改变，未提交。');
              sent=true;
              submit.click();
            }
          }
        } else if (scope && sent) {
          const result=readAnswer(scope,prompt,replyBatch,scheduledPost);
          if (result?.ok===false) return readFailure(result);
          const text=result?.text || '';
          if (!text || text!==last) stableSince=Date.now();
          last=text;
          const complete=text && (scheduledPost ? /^XGSPOST\s+[\s\S]+?\s+XGSEND$/u.test(text)
            : !replyBatch || hasBatchEnd(text));
          if (complete && Date.now()-stableSince>=1200) return result;
          if (finishing) {
            // Only classify the current verified frame. A suspended tab may
            // otherwise carry stale text past the deadline.
            generating=result?.generating===true;
            incomplete=structured && markedFragment(text,scheduledPost);
            break;
          }
          if (!result || complete) waitingSince=0;
          else if (!waitingSince) waitingSince=Date.now();
          // Only retry an explicitly temporary denial. Showing the tab once
          // ends all render requests, even if the answer remains incomplete.
          if (structured && renderId && waitingSince && Date.now()>=nextRender &&
              ((text && Date.now()-stableSince>=4000) || Date.now()-waitingSince>=10000)) {
            nextRender=Infinity;
            readingVisible=true;
            const shown=await chrome.runtime.sendMessage({type:'xgs:grok-render',owner,renderId}).catch(()=>null);
            readingVisible=shown?.ok===true;
            if (shown?.ok===false && shown.retryable===true) nextRender=Date.now()+3000;
            if (!readingVisible && document.visibilityState!=='hidden') interrupted=true;
          }
        } else {
          last='';
          waitingSince=0;
          if (finishing) break;
        }
        await pause();
      }
      const error=guard(owner,sent,readingVisible);
      if (error) return error;
      const slow = scheduledPost ? 'Grok 到时仍在生成，未发布。' : 'Grok 到时仍在生成，本次已停止，未重复提问。';
      return sent ? readFailure(fail(generating ? slow : scheduledPost ? 'Grok 正文不完整，未读到完整的起止标记，未发布。' : replyBatch && last ? 'Grok 回答不完整，未使用这次结果。' :
        '未能确认 Grok 完整回答，已停止。',{timedOut:true,...(incomplete ? {code:'grok_incomplete'} : {}),
          ...(replyBatch && last ? {partial:last} : {})})) :
        incompatible(reason+'，未提交问题。');
    } finally {
      document.removeEventListener('visibilitychange',takeover);
      for (const type of inputs) document.removeEventListener(type,interaction,true);
    }
  }

  chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
    if (sender.id!==chrome.runtime.id || sender.tab || !/^\w{1,15}$/.test(msg?.owner || '')) return;
    if (msg.type==='xgs:grok-probe') {
      respond(probe(msg.owner));
      return false;
    }
    if (msg.type!=='xgs:grok-write') return;
    write(msg).then(respond,()=>respond(fail('Grok 页面结构有变化，已停止本次起草。')));
    return true;
  });
})();
