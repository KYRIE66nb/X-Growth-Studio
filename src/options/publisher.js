'use strict';
const owner=new URL(location.href).searchParams.get('owner');
const find=selector=>document.querySelector(selector);
const valid=/^\w{1,15}$/.test(owner || '');
find('#owner').textContent=valid?'@'+owner:'Invalid account';
find('#callback').value='https://'+chrome.runtime.id+'.chromiumapp.org/x-oauth2';
find('#callback').onclick=e=>e.target.select();
async function update(action) {
  const status=find('#status');
  if(!valid) return;
  for(const button of document.querySelectorAll('button')) button.disabled=true;
  try {
    if(action==='connect') {
      const allowed=await chrome.permissions.request({permissions:['identity'],origins:['https://api.x.com/*']});
      if(!allowed) throw Error('未获得权限 / Permission declined');
    }
    status.textContent='请稍候… / Working…';
    const res=await chrome.runtime.sendMessage({type:'xgs:automation',owner,action,
      clientId:action==='connect'?find('#client').value.trim():undefined});
    if(!res?.ok) throw Error(res?.error || 'Connection unavailable');
    if(res.redirectUri) find('#callback').value=res.redirectUri;
    status.textContent=res.connected?'已连接。返回自动化中心并刷新。 / Connected. Refresh the automation panel.':'未连接 / Disconnected';
    find('#disconnect').hidden=!res.connected;
  } catch (error) { status.textContent=error.message; }
  finally { for(const button of document.querySelectorAll('button')) button.disabled=false; }
}
find('form').onsubmit=event=>{event.preventDefault();update('connect');};
find('#disconnect').onclick=()=>update('disconnect');
update('status');
