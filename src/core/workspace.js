/* Temporary X tabs. All page work stays in the extension's isolated content scripts. */
(function (root) {
  'use strict';
  const paths = {
    overview:'/i/account_analytics', content:'/i/account_analytics/content',
    rewards:'/i/jf/creators/original_content_rewards', home:'/home',
    notifications:'/notifications/mentions',
  };
  const handle = s => typeof s==='string' && /^\w{1,15}$/.test(s);
  const status = s => typeof s==='string' && /^[1-9]\d{0,24}$/.test(s);
  const same = (a,b) => !!a && !!b && String(a).toLowerCase()===String(b).toLowerCase();
  const error = (message, needsCheck=false) => needsCheck ?
    {ok:false,needsCheck:true,error:'Check the result on X before continuing. No retry attempted.'} :
    {ok:false,error:message};

  function destination(request) {
    if (!handle(request.owner)) throw Error('Invalid X account');
    if (request.type==='xgs:send') {
      const {text,replyToId,authorHandle}=request;
      if (typeof text!=='string' || !text.trim() || text.length>25000) throw Error('Invalid post');
      if (replyToId) {
        if (!status(replyToId) || !handle(authorHandle) || same(authorHandle,request.owner)) throw Error('Invalid reply target');
        return '/'+authorHandle+'/status/'+replyToId;
      }
      if (authorHandle || (replyToId!=null && replyToId!=='')) throw Error('Unexpected target');
      return '/home';
    }
    if (request.kind==='profile' && handle(request.target ?? request.owner)) return '/'+(request.target ?? request.owner);
    if (request.kind==='status' && status(request.target)) return '/i/web/status/'+request.target;
    if (!request.target && Object.hasOwn(paths,request.kind)) return paths[request.kind];
    throw Error('Invalid X page');
  }

  function matches(raw,task) {
    try {
      const url = new URL(raw);
      if (url.origin!=='https://x.com') return false;
      const path=url.pathname.replace(/\/$/,'');
      if (same(path,task.path)) return true;
      if (task.sending) return task.dispatched && path==='/compose/post';
      if (task.request.kind==='status') return /^\/\w{1,15}\/status\/(\d+)$/.exec(path)?.[1]===task.request.target;
    } catch { /* Unavailable or unrelated page. */ }
    return false;
  }

  function install(api,options={}) {
    const {runtime,tabs}=api;
    const pending=new Map();
    const seen=new Set();
    const poll=options.pollMs || 400;
    const sleep=()=>new Promise(resolve=>setTimeout(resolve,poll));
    // X navigates with the history API. Chrome keeps sender.url at the address the document
    // was loaded from, while sender.tab.url follows the page, so the two often differ.
    const onX=url=>/^https:\/\/(?:x|twitter)\.com\//.test(url || '');
    const validSender=s=>s?.id===runtime.id && s.frameId===0 && Number.isInteger(s.tab?.id) &&
      onX(s.url) && onX(s.tab.url);

    async function eligible(t) {
      const [tab,source]=await Promise.all([tabs.get(t.id),tabs.get(t.source)]);
      return !t.done && (t.detached || (source.url===t.origin.url &&
          (!source.pendingUrl || source.pendingUrl===t.origin.url) &&
          (!t.sending || t.origin.active===source.active))) &&
        tab.active===false && !t.preserve && matches(tab.url,t) &&
        (!tab.pendingUrl || matches(tab.pendingUrl,t));
    }
    async function approve(t,sender) {
      if (!t?.sending || !t.dispatched || t.done || t.asked || t.id!==sender.tab.id ||
          !matches(sender.tab.url,t)) return {ok:false};
      t.asked=true;
      if (!await eligible(t)) return {ok:false};
      const response=await tabs.sendMessage(t.source,{type:'xgs:confirm',id:t.request.id,owner:t.request.owner},
        t.documentId ? {documentId:t.documentId} : {frameId:0});
      if (response?.ok!==true || !await eligible(t)) return {ok:false};
      t.approved=true;
      return {ok:true};
    }

    async function start(request,sender) {
      const path=destination(request);
      const sending=request.type==='xgs:send';
      if (!/^[\w-]{8,80}$/.test(request.id || '') || seen.has(request.id) || pending.has(request.id))
        return error('Invalid or repeated request');
      if (pending.size>=6 || (sending && [...pending.values()].some(t=>t.sending))) return error('Another task is running');
      seen.add(request.id);
      if (seen.size>500) seen.delete(seen.values().next().value);
      // A scheduled post was approved in advance, so the user may keep browsing in the source tab.
      // Its document still has to confirm the account and the saved task before submission.
      const detached=sending && request.scheduled===true && !request.replyToId;
      const t={request,path,sending,detached,source:sender.tab.id,origin:sender.tab,documentId:sender.documentId};
      pending.set(request.id,t);
      return new Promise(resolve=>{
        const activated=new Set();
        const changed='Account, task or X page changed';
        const onActivated=({tabId,windowId})=>{
          if (t.id==null) activated.add(tabId);
          if (tabId===t.id) { t.preserve=true; finish(error(changed,t.approved)); }
          // An interactive request must not continue after the initiating user changes tabs.
          if (sending && !detached && t.origin.windowId===windowId && t.origin.active!==(tabId===t.source))
            finish(error(changed,t.approved));
        };
        const onRemoved=id=>{
          if (id===t.id) t.preserve=true;
          if (id===t.source || id===t.id) finish(error(changed,t.approved));
        };
        const onUpdated=(id,change)=>{
          if (id===t.source && !detached && (change.status==='loading' || (change.url && change.url!==t.origin.url))) {
            finish(error(changed,t.approved));
          }
          if (id!==t.id || !change.url || (!t.committed && change.url==='about:blank')) return;
          if (!matches(change.url,t)) { t.preserve=true; finish(error(changed,t.approved)); }
          else t.committed=true;
        };
        const events=[[tabs.onActivated,onActivated],[tabs.onRemoved,onRemoved],[tabs.onUpdated,onUpdated]];
        events.forEach(([event,fn])=>event.addListener(fn));
        const timeout=setTimeout(()=>finish(error('X page timed out',t.approved)),
          options.timeoutMs || (sending ? 80000 : 20000));
        const detach=()=>events.forEach(([event,fn])=>event.removeListener(fn));

        async function cleanup() {
          try {
            if (t.id==null || t.preserve) return;
            const current=await tabs.get(t.id);
            if (!t.preserve && current.active===false && matches(current.url,t) &&
                (!current.pendingUrl || matches(current.pendingUrl,t))) await tabs.remove(t.id);
          } catch { /* Removed or no longer accessible. */ }
          finally { detach(); }
        }
        async function finish(result) {
          if (t.done) return;
          t.done=true;
          clearTimeout(timeout);
          pending.delete(request.id);
          if (!t.opening) await cleanup();
          resolve(result);
        }
        async function run() {
          t.opening=true;
          let tab;
          try { tab=await tabs.create({url:'https://x.com'+path,active:false}); }
          finally { t.opening=false; }
          if (!Number.isInteger(tab?.id) || tab.id===t.source) throw Error('Could not open a temporary tab');
          t.id=tab.id;
          t.preserve=tab.active!==false || activated.has(tab.id);
          if (t.done) return cleanup();
          while (!t.done) {
            const page=await tabs.get(t.id);
            if (t.done) return;
            if (t.preserve || page.active!==false || (page.pendingUrl && !matches(page.pendingUrl,t))) {
              t.preserve=true;
              return finish(error(changed));
            }
            if (!t.committed && (!page.url || page.url==='about:blank')) { await sleep(); continue; }
            if (!matches(page.url,t)) { t.preserve=true; return finish(error(changed)); }
            t.committed=true;
            let probe;
            try {
              probe=await tabs.sendMessage(t.id,{type:'xgs:probe',id:request.id,owner:request.owner,
                kind:sending?'compose':request.kind,target:request.target,path}, {frameId:0});
            } catch { /* Only read-only probes can be repeated during initial load. */ }
            if (t.done) return;
            if (probe?.ok===false) return finish(error(probe.error || changed));
            if (!probe?.ready) { await sleep(); continue; }
            if (!same(probe.handle,request.owner) || !await eligible(t)) return finish(error(changed));
            if (!sending) {
              if (!same(probe.snapshot?.handle,request.owner)) return finish(error(changed));
              return finish({ok:true,snapshot:probe.snapshot});
            }
            // Exactly one dispatch. Only a probe is safe to retry.
            t.dispatched=true;
            const result=await tabs.sendMessage(t.id,{type:'xgs:compose',id:request.id,path,
              job:{owner:request.owner,text:request.text,replyToId:request.replyToId,authorHandle:request.authorHandle}},
              {frameId:0});
            if (t.done) return;
            if (result?.ok===true && t.approved) return finish(result);
            return finish(error(result?.error || 'Submission not confirmed',t.approved || !!result?.needsCheck));
          }
        }
        run().catch(e=>{ if(t.done) detach(); else finish(error(e.message,t.approved)); });
      });
    }
    const listener=(msg,sender,respond)=>{
      if (!['xgs:read','xgs:send','xgs:approve'].includes(msg?.type) || !validSender(sender)) return false;
      const work=msg.type==='xgs:approve' ? approve(pending.get(msg.id),sender) : start(msg,sender);
      work.then(respond,e=>respond(error(e.message)));
      return true;
    };
    runtime.onMessage.addListener(listener);
    return {dispose:()=>runtime.onMessage.removeListener(listener)};
  }
  if (typeof module!=='undefined' && module.exports) module.exports={install,destination};
  else install(root.chrome);
})(globalThis);
