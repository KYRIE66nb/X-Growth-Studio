/* Send a single writing request to a fresh, private Grok page via extension messaging. */
(function (root) {
  'use strict';
  const START = 'https://x.com/i/grok';
  const stopped = () => ({ok:false, error:'Grok 标签页已被接管、关闭或跳转，本次已停止。'});
  const timeout = () => ({ok:false, timedOut:true, error:'Grok 页面加载或回答超时，本次未重试。'});
  function matches(url, submitted) {
    try {
      const u = new URL(url);
      return u.origin === 'https://x.com' && u.pathname === '/i/grok' && !u.hash &&
        (!u.search || (submitted && /^\?conversation=[a-zA-Z0-9_-]+$/.test(u.search)));
    } catch { return false; }
  }

  function createTransport({tabs, runtime}, options = {}) {
    const poll = options.pollMs || 300;
    return async (msg, sender) => {
      if (sender?.id !== runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
          !/^https:\/\/(?:x|twitter)\.com\//.test(sender.url || '') ||
          !/^\w{1,15}$/.test(msg.owner || '') || typeof msg.prompt !== 'string' ||
          !msg.prompt.trim() || msg.prompt.length > 64000) {
        return {ok:false, error:'请检查当前 X 账号或缩短 Grok 提示词。'};
      }
      const cap = msg.scheduledPost === true ? 110000 : msg.replyBatch === true ? 120000 : 65000;
      const ms = options.timeoutMs || Math.min(cap,Math.max(15000,Number(msg.timeoutMs) || 55000));
      const deadline = Date.now() + ms;
      const {owner} = msg;
      let id, committed = false, submitted = false, preserve = false, timer, heartbeat;
      let interrupt;
      const abort = new Promise(resolve => { interrupt = resolve; });
      function stop() {
        preserve = true;
        interrupt(stopped());
      }
      const scheduledPost = msg.scheduledPost === true;
      const renderId = (msg.replyBatch === true || scheduledPost) && typeof msg.renderId === 'string' && msg.renderId;
      let showing = false, returning = false, requested = false;
      const activated = info => {
        if (info.tabId === id) {
          if (!showing || returning) stop();
        } else if (showing && info.windowId === sender.tab.windowId &&
                   !(returning && info.tabId === sender.tab.id)) stop();
      };
      const removed = tabId => {
        if (tabId === id) stop();
        else if (tabId === sender.tab.id) { if (showing) stop(); else interrupt(stopped()); }
      };
      const updated = (tabId, changes) => {
        if (tabId !== id || (!committed && changes.url === 'about:blank')) return;
        if (changes.discarded || (changes.url && !matches(changes.url, submitted))) stop();
      };
      async function inspect() {
        if (preserve) return false;
        const tab = await tabs.get(id);
        if (preserve || (tab.active && !showing) || tab.discarded || (tab.pendingUrl && !matches(tab.pendingUrl,submitted))) {
          stop();
          return false;
        }
        if (!tab.url || tab.url === 'about:blank') return false;
        if (!matches(tab.url,submitted)) { stop(); return false; }
        committed = true;
        return true;
      }
      let done = false;
      // Only a known, already submitted request can request a single read-only
      // activation. A stopped dialog, changed tab or unrelated window cannot.
      async function showPending() {
        const origin = await tabs.get(sender.tab.id);
        if (origin.windowId !== sender.tab.windowId || origin.url !== sender.tab.url ||
            origin.pendingUrl || origin.discarded) return false;
        // An alarm can start from a background X tab. Wait for the user to
        // return to that same tab. Never activate it over an unrelated tab.
        if (!origin.active) return {ok:false,retryable:true};
        const ready = await tabs.sendMessage(origin.id, {type:'xgs:grok-can-render',renderId}, {frameId:0});
        if (!ready?.ok) return ready?.retryable ? {ok:false,retryable:true} : false;
        if (!await inspect()) return false;
        const [source, target] = await Promise.all([tabs.get(origin.id), tabs.get(id)]);
        if (done || preserve || Date.now() >= deadline-3000 || !source.active || source.url !== origin.url ||
            source.pendingUrl || source.windowId !== origin.windowId || target.windowId !== origin.windowId ||
            target.active || target.pendingUrl || !matches(target.url,true)) return false;
        showing = true;
        const shown = await tabs.update(id,{active:true});
        if (!shown?.active || done || preserve) { stop(); return false; }
        return true;
      }
      const render = (request, from, respond) => {
        if (request?.type !== 'xgs:grok-render' || !renderId || request.renderId !== renderId ||
            request.owner !== owner || from.id !== runtime.id || from.tab?.id !== id || from.frameId !== 0 ||
            !matches(from.url,true) || !submitted || done || preserve || requested) return;
        requested = true;
        showPending().then(shown => {
          if (shown?.retryable && !showing && !done && !preserve && Date.now()<deadline-6000) {
            requested = false;
            respond({ok:false,retryable:true});
          } else respond({ok:shown===true});
        }, () => {
          if (showing) stop();
          respond({ok:false});
        });
        return true;
      };
      async function run() {
        while (!done && !preserve && Date.now() < deadline) {
          if (await inspect()) {
            if (done || preserve) return stopped();
            // Probe is read-only and may race document_start. Never retry the writing message.
            const ready = await tabs.sendMessage(id,{type:'xgs:grok-probe',owner},{frameId:0}).catch(()=>null);
            if (ready?.ok === false) return ready;
            if (ready?.ready === true && ready.ok && await inspect()) {
              if (done || preserve || Date.now() >= deadline) return stopped();
              submitted = true;
              heartbeat = setInterval(() => { inspect().catch(stop); },10000);
              const result = await tabs.sendMessage(id,{
                type:'xgs:grok-write', owner, prompt:msg.prompt, deadline, keepOnReadError:msg.trial===true,
                replyBatch:!scheduledPost && msg.replyBatch===true, scheduledPost, renderId
              },{frameId:0});
              if (done || preserve || !await inspect()) return stopped();
              if (result?.ok === false) return result;
              if (result?.ok === true && typeof result.text === 'string' && result.text.trim()) {
                return {ok:true, text:result.text.trim()};
              }
              return {ok:false,error:'Grok 未返回完整回答，请先预览重试。'};
            }
          }
          await new Promise(resolve => setTimeout(resolve, poll));
        }
        return preserve ? stopped() : timeout();
      }
      function interruptedWrite(result) {
        if (!submitted || msg.trial!==true || preserve) return result;
        return {...result,preserveTab:true,keepForReview:true,error:result.error+' 请到保留的 Grok 私密对话查看结果。'};
      }
      async function restoreOrigin() {
        const [source, target] = await Promise.all([tabs.get(sender.tab.id), tabs.get(id)]);
        if (preserve || !target.active || source.windowId !== sender.tab.windowId ||
            source.windowId !== target.windowId || !matches(target.url,true) || target.pendingUrl ||
            source.url !== sender.tab.url || source.pendingUrl || source.discarded) return false;
        returning = true;
        const restored = await tabs.update(source.id,{active:true});
        if (preserve || !restored?.active || restored.url !== sender.tab.url) return false;
        const current = await tabs.get(id);
        if (preserve || current.active || !matches(current.url,true) || current.pendingUrl) return false;
        showing = false;
        return true;
      }
      let result;
      try {
        const tab = await tabs.create({url:START,active:false, ...(Number.isInteger(sender.tab.windowId) ? {windowId:sender.tab.windowId} : {})});
        id = tab?.id;
        if (!Number.isInteger(id) || tab.active || id===sender.tab.id) { preserve=true;return stopped(); }
        if (renderId) runtime.onMessage.addListener(render);
        tabs.onActivated.addListener(activated);
        tabs.onUpdated.addListener(updated);
        tabs.onRemoved.addListener(removed);
        timer = setTimeout(() => interrupt(interruptedWrite(timeout())), Math.max(1, deadline-Date.now()));
        result = await Promise.race([run(),abort]);
      } catch {
        result = interruptedWrite({ok:false,error:submitted?'Grok 页面连接中断，为避免重复提问已停止。':'无法打开 Grok，请检查 X 登录状态并刷新页面。'});
      } finally {
        done = true;
        clearTimeout(timer);
        clearInterval(heartbeat);
        if (renderId) runtime.onMessage.removeListener(render);
        // A trial diagnostic stays available in the background. If the user
        // took over the tab, leave both the active tab and the page untouched.
        if (result?.preserveTab && !result.keepForReview) preserve = true;
        if (showing && !preserve && !await restoreOrigin().catch(()=>false)) stop();
        if (result?.preserveTab) preserve = true;
        if (Number.isInteger(id) && !preserve) {
          try {
            if (await inspect() && !preserve) {
              tabs.onRemoved.removeListener(removed);
              await tabs.remove(id);
            } else preserve = true;
          } catch { preserve = true; }
        }
        tabs.onActivated.removeListener(activated);
        tabs.onUpdated.removeListener(updated);
        tabs.onRemoved.removeListener(removed);
      }
      return preserve && (result.ok || result.code === 'grok_incomplete') && !result.keepForReview ? stopped() : result;
    };
  }

  const api={createTransport};
  if (typeof module !== 'undefined' && module.exports) module.exports=api;
  else root.XP=Object.assign(root.XP||{}, {grokWeb:api});
})(globalThis);
