/* The originating tab owns the final decision. A temporary tab only edits its own page. */
(function(root) {
  'use strict';
  function install(win, runtime) {
    const {document:doc,XP}=win;
    const requests=new Map();
    let composing=false, held=null;
    const same=(a,b)=>!!a && !!b && String(a).toLowerCase()===String(b).toLowerCase();
    const active=owner=>same(XP.insights.account(doc),owner);
    const hidden=()=>doc.visibilityState==='hidden';
    const changed='Account, page or task changed';
    const pageMatches=msg=>{
      const url=new URL(win.location.href);
      const path=url.pathname.replace(/\/$/,'');
      return hidden() && url.origin==='https://x.com' && (same(path,msg.path) ||
        (msg.kind==='status' && /^\/\w{1,15}\/status\/(\d+)$/.exec(path)?.[1]===msg.target));
    };

    async function read(kind,owner,target) {
      if (!active(owner)) throw Error(changed);
      const url=win.location.href;
      const response=await runtime.sendMessage({type:'xgs:read',id:win.crypto.randomUUID(),kind,owner,target});
      if (response?.ok!==true) throw Error(response?.error || 'Unable to read X page');
      if (!same(response.snapshot?.handle,owner) || !active(owner) || win.location.href!==url) throw Error(changed);
      return response.snapshot;
    }

    async function send(job, controls={}) {
      const {owner,replyToId,authorHandle,text,scheduled}=job || {};
      const {current,beforeSubmit}=controls;
      const url=win.location.href;
      // Browsing X while a scheduled post goes out is fine. Interactive sends stay tied to their page.
      const valid=()=>(scheduled===true || win.location.href===url) && active(owner) && current(owner)===true;
      if (requests.size || typeof current!=='function' || typeof beforeSubmit!=='function')
        return {ok:false,error:'Missing confirmation or another post is pending'};
      const id=win.crypto.randomUUID();
      let approved=false;
      try {
        if (!valid()) return {ok:false,error:changed};
        requests.set(id,{owner,confirm:async()=>{
          if (!valid() || await beforeSubmit()!==true || !valid()) return false;
          approved=true;
          return true;
        }});
        const result=await runtime.sendMessage({type:'xgs:send',id,owner,replyToId,authorHandle,text,scheduled:scheduled===true});
        if (result?.ok===true && approved) return result;
        if (result?.ok===false) return result;
        return {ok:false,error:changed,needsCheck:approved};
      } catch (e) {
        return {ok:false,error:e.message || changed,needsCheck:approved};
      } finally {requests.delete(id);}
    }

    async function confirm(msg) {
      const task=requests.get(msg.id);
      if (!task || task.used || !same(task.owner,msg.owner)) return {ok:false};
      task.used=true;
      return {ok:await task.confirm()===true && requests.get(msg.id)===task};
    }

    function probe(msg) {
      if (!pageMatches(msg)) return {ok:false,error:changed};
      const handle=XP.insights.account(doc);
      if (!handle || !doc.querySelector('main, [data-testid="primaryColumn"]')) return {ok:true,ready:false};
      if (!same(handle,msg.owner)) return {ok:false,error:changed};
      if (msg.kind==='compose') {
        if (composing) return {ok:false,error:'Composer already used'};
        held=msg;
        return {ok:true,ready:true,handle};
      }
      const snapshot=XP.insights.read(doc);
      if (!same(snapshot.handle,handle)) return {ok:false,error:changed};
      const posts=snapshot.posts || [];
      const ready={
        profile:()=>posts.some(post=>same(post.authorHandle,msg.target || handle)) ||
          (same(handle,msg.target || handle) && snapshot.followers!=null),
        overview:()=>!!Object.keys(snapshot.daily || {}).length || snapshot.verifiedFollowers!=null || snapshot.followers!=null,
        content:()=>posts.some(post=>same(post.authorHandle,handle)),
        rewards:()=>!!snapshot.ocr,
        home:()=>posts.length>0,
        notifications:()=>snapshot.comments?.length>0 || !!doc.querySelector('[data-testid="emptyState"]'),
        status:()=>[...posts,...(snapshot.comments || [])].some(post=>post.id===msg.target),
      }[msg.kind]?.();
      if (!ready) return {ok:true,ready:false};
      const signature=JSON.stringify([posts.map(p=>p.id),snapshot.comments?.map(p=>p.id),snapshot.followers,
        snapshot.verifiedFollowers,snapshot.daily,snapshot.ocr]);
      if (held?.id!==msg.id || held.signature!==signature) {
        held={id:msg.id,signature};
        return {ok:true,ready:false};
      }
      return {ok:true,ready:true,handle,snapshot};
    }

    async function compose(msg) {
      const {job,id}=msg;
      if (composing || held?.kind!=='compose' || held.id!==id || !same(job.owner,held.owner) ||
          held.path!==msg.path || !pageMatches(msg) || !active(job.owner)) return {ok:false,error:changed};
      composing=true;
      let stopped=false, asked=false;
      const stop=()=>{stopped=true;};
      const visibility=()=>{if(!hidden())stop();};
      doc.addEventListener('visibilitychange',visibility);
      win.addEventListener('pagehide',stop);
      const current=owner=>!stopped && hidden() && same(owner,job.owner) && active(owner);
      try {
        return await XP.composer.send(job,{current,beforeSubmit:async()=>{
          if (asked || !current(job.owner)) return false;
          asked=true;
          const approval=await runtime.sendMessage({type:'xgs:approve',id});
          return approval?.ok===true && current(job.owner);
        }});
      } finally {
        // Leave composing set. This dedicated page must never submit another post.
        doc.removeEventListener('visibilitychange',visibility);
        win.removeEventListener('pagehide',stop);
      }
    }

    function listener(msg,sender,respond) {
      if (sender?.id!==runtime.id || sender.tab || !['xgs:probe','xgs:compose','xgs:confirm'].includes(msg?.type)) return false;
      const work=async()=> {
        if (msg.type==='xgs:confirm') return confirm(msg);
        if (msg.type==='xgs:compose') return compose(msg);
        return probe(msg);
      };
      work().then(respond,e=>respond({ok:false,error:e.message || changed}));
      return true;
    }
    runtime.onMessage.addListener(listener);
    return {read,send};
  }
  if (typeof module!=='undefined' && module.exports) module.exports={install};
  else root.XP.bridge=install(root,root.chrome.runtime);
})(typeof window!=='undefined'?window:globalThis);
