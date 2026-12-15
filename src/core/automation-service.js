/* Service worker. Only the extension's own connection page can initiate OAuth. */
(function(root) {
  'use strict';
  function install(api, publisher, checkProvider) {
    const setup = api.runtime.getURL('src/options/publisher.html');
    const grant = { permissions:['identity'], origins:['https://api.x.com/*'] };
    async function available(owner) {
      const state = await publisher.status(owner);
      return {...state, connected:state.connected && await api.permissions.contains(grant)};
    }
    async function browserReady(owner){
      const tabs=await api.tabs.query({url:['https://x.com/*','https://twitter.com/*']});
      const checks=await Promise.all(tabs.filter(tab=>tab.id!=null&&!tab.discarded).map(async tab=>{
        try{
          return await api.tabs.sendMessage(tab.id,{type:'xgs:automation-owner',owner},{frameId:0});
        }catch{return null;}
      }));
      return checks.some(reply=>reply?.ok===true)&&!checks.some(reply=>reply?.conflict===true);
    }
    const scheduler = root.XP.scheduler.install(api, {checkProvider, async publishBatch(job, verify) {
      if (!(await available(job.owner)).connected)
        return {ok:false,needsCheck:false,error:'请重新连接 X API / Reconnect the X API'};
      if(!await browserReady(job.owner))
        return {ok:false,needsCheck:false,error:'请保持本人 X 首页打开 / Keep the matching X Home tab open'};
      return publisher.publish(job, async()=>await browserReady(job.owner) && await verify());
    }});
    api.runtime.onMessage.addListener((msg, sender, respond)=>{
      if (msg?.type !== 'xgs:automation' || sender.id !== api.runtime.id || sender.frameId !== 0 ||
          !/^\w{1,15}$/.test(msg.owner || '')) return false;
      const owner=msg.owner;
      const page=setup+'?owner='+encodeURIComponent(owner);
      const local=sender.url===page;
      if (!local && !/^https:\/\/(x|twitter)\.com\//.test(sender.url || '')) return false;
      (async()=>{
        if (msg.action==='status') return available(owner);
        if (!local && msg.action==='setup') {
          await api.tabs.create({url:page});
          return {};
        }
        if (local && msg.action==='disconnect') return publisher.disconnect(owner);
        if (local && msg.action==='connect' && await api.permissions.contains(grant))
          return publisher.connect(owner,msg.clientId);
        throw Error('请在插件授权页完成连接 / Use the extension connection page');
      })().then(state=>respond({ok:true,...state}),err=>respond({ok:false,error:err.message}));
      return true;
    });
    return scheduler;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {install};
  else root.XP.automationService={install};
})(globalThis);
