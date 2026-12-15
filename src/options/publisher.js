'use strict';
const owner=new URL(location.href).searchParams.get('owner');
const find=selector=>document.querySelector(selector);
const valid=/^\w{1,15}$/.test(owner || '');
let zh=true,connected=false,canFollow=false,authBusy=false,followBusy=false,replyBusy=false;
let state=null;
const L=(cn,en)=>zh?cn:en;
const make=(tag,text)=>{
  const el=document.createElement(tag);
  el.textContent=text;
  return el;
};
function message(id,text='',error=false){
  find(id).textContent=text;
  find(id).classList.toggle('error',error);
}
function badge(id,text,active){
  find(id).textContent=text;
  find(id).classList.toggle('active',active);
}
async function call(action,fields={}){
  if(!valid)throw Error(L('账号无效','Invalid account'));
  const res=await chrome.runtime.sendMessage({type:'xgs:automation',owner,action,...fields});
  if(!res?.ok)throw Error(res?.error||L('请求失败，刷新页面后重试','Request failed. Reload this page.'));
  return res;
}
function controls(){
  const busy=authBusy||followBusy||replyBusy;
  for(const id of ['#connect','#client','#with-follows','#disconnect'])find(id).disabled=!valid||busy;
  find('#disconnect').hidden=!connected;
  find('#follow-permission').hidden=connected&&canFollow;
  for(const el of document.querySelectorAll('#load-followers,#followers button'))el.disabled=!connected||!canFollow||busy;
  const active=!!state?.active;
  const locked=!connected||!state||active||busy;
  find('#entries').disabled=locked;
  find('#confirmed').disabled=locked;
  find('#start-replies').hidden=active;
  find('#start-replies').disabled=locked||!find('#confirmed').checked||!find('#entries').value.trim();
  find('#stop-replies').hidden=!active;
  find('#stop-replies').disabled=replyBusy;
  find('#refresh-replies').disabled=!valid||authBusy||replyBusy;
}
async function update(action){
  if(!valid||authBusy||replyBusy||followBusy)return;
  authBusy=true;
  controls();
  message('#status',L('请稍候…','Working…'));
  try{
    const fields={};
    if(action==='connect'){
      fields.clientId=find('#client').value.trim();
      fields.withFollows=find('#with-follows').checked;
      const allowed=await chrome.permissions.request({permissions:['identity'],origins:['https://api.x.com/*']});
      if(!allowed)throw Error(L('未获得权限','Permission declined'));
    }
    const result=await call(action,fields);
    connected=!!result.connected;
    canFollow=!!result.canFollow;
    if(result.redirectUri)find('#callback').value=result.redirectUri;
    badge('#connection',connected?L('已连接','Connected'):L('未连接','Disconnected'),connected);
    if(action!=='status'){
      find('#followers').replaceChildren();
      find('#confirmed').checked=false;
      message('#follow-status');
    }
    message('#status',connected?L('返回自动化中心后请刷新。','Refresh the automation panel when you return.'):'');
  }catch(error){message('#status',error.message,true);}
  finally{authBusy=false;controls();}
  await replies('interactionStatus');
}

async function follow(person,button){
  if(followBusy||!canFollow||!connected||button.disabled)return;
  const {id,handle}=person;
  if(!window.confirm(L('确认用 @'+owner+' 在 X 上关注 @'+handle+'？','Follow @'+handle+' on X as @'+owner+'?')))return;
  followBusy=true;
  controls();
  message('#follow-status',L('正在提交…','Submitting…'));
  const result=make('span','');
  try{
    const res=await call('followBack',{id,handle,confirmed:true});
    if(!res.following&&!res.pending)throw Error(L('未确认关注结果，请到 X 核对。','Unconfirmed. Please check X.'));
    result.textContent=res.following?L('已关注','Following'):L('等待批准','Pending');
    message('#follow-status','@'+handle+' · '+result.textContent);
  }catch(error){
    result.textContent=L('请核实','Check X');
    message('#follow-status',error.message,true);
  }finally{
    button.replaceWith(result);
    followBusy=false;
    controls();
  }
}
async function loadFollowers(){
  if(followBusy||!canFollow||!connected)return;
  followBusy=true;
  controls();
  find('#followers').replaceChildren();
  message('#follow-status',L('正在读取…','Loading…'));
  try{
    const {followers}=await call('followers');
    const list=followers.slice(0,30);
    for(const person of list){
      const row=document.createElement('li');
      const details=make('div','@'+person.handle);
      details.append(make('small',person.name||''));
      const button=make('button',L('回关','Follow back'));
      button.type='button';
      button.setAttribute('aria-label',button.textContent+' @'+person.handle);
      button.onclick=()=>follow(person,button);
      row.append(details,button);
      find('#followers').append(row);
    }
    message('#follow-status',L('已读取 '+list.length+' 名粉丝','Followers loaded: '+list.length));
  }catch(error){message('#follow-status',error.message,true);}
  finally{followBusy=false;controls();}
}
function readEntries(){
  const lines=find('#entries').value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  if(!lines.length||lines.length>30)throw Error(L('请填写 1 到 30 名测试者。','Enter 1 to 30 testers.'));
  const people=new Set(),messages=new Set();
  return lines.map((line,i)=>{
    const parts=/^@(\w{1,15})\s+(.+)$/.exec(line);
    const number=i+1;
    const invalid=L('第 '+number+' 行','Line '+number);
    if(!parts)throw Error(invalid+L('需要 @用户名、空格和回复。',' needs @handle, a space and a reply.'));
    const [,handle,text]=parts;
    const key=handle.toLowerCase();
    const normalized=text.normalize('NFKC').replace(/[\s\u200b-\u200d\ufeff]+/g,'').toLowerCase();
    if(key===owner.toLowerCase()||people.has(key))throw Error(invalid+L('的账号重复或为本人。',' duplicates a tester or includes yourself.'));
    if(!normalized||Array.from(text).length>110||/@|https?:|www\.|\b[\w-]+\.[a-z]{2,}\b/i.test(text.normalize('NFKC')))
      throw Error(invalid+L('的回复需为 1–110 字，不能含 @ 或链接。',' must have 1–110 characters without @ or links.'));
    if(messages.has(normalized))throw Error(invalid+L('的文案重复。',' has duplicate wording.'));
    people.add(key);
    messages.add(normalized);
    return {handle,text};
  });
}
function showState(){
  const labels={
    waiting:L('等待指令','Waiting'),sending:L('发送中','Sending'),sent:L('已发送','Sent'),
    unknown:L('请在 X 核实','Check X'),failed:L('失败','Failed'),optedOut:L('已退订','Opted out'),stopped:L('已停止','Stopped')
  };
  const time=ms=>new Date(ms).toLocaleString(zh?'zh-CN':'en-US',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const rows=state.entries||[];
  badge('#test-badge',state.active?L('运行中','Active'):L('未启用','Inactive'),state.active);
  const summary=[];
  if(state.active&&state.until)summary.push(L('结束 ','Ends ')+time(state.until));
  if(state.lastCheck)summary.push(L('上次检查 ','Last checked ')+time(state.lastCheck));
  if(rows.length)summary.push(L('已回复 ','Sent ')+rows.filter(r=>r.status==='sent').length+' / '+rows.length);
  message('#reply-summary',summary.join(' · '));
  message('#reply-status',state.error||'',!!state.error);
  find('#results').replaceChildren();
  for(const item of rows){
    const row=document.createElement('li');
    const details=make('div','@'+item.handle);
    details.append(make('small',item.text));
    if(/^\d{1,25}$/.test(item.postId||''))details.append(make('small',L('帖子 ID ','Post ID ')+item.postId));
    row.append(details,make('span',labels[item.status]||labels.unknown));
    if(item.error){
      const reason=make('small',item.error);
      reason.className='error';
      row.append(reason);
    }
    find('#results').append(row);
  }
}
async function replies(action){
  if(!valid||replyBusy)return;
  const fields={};
  try{
    if(action==='startReplies'){
      if(!connected||!state||state.active||!find('#confirmed').checked||find('#start-replies').disabled)return;
      fields.entries=readEntries();
      fields.confirmed=true;
      find('#confirmed').checked=false;
    }
    replyBusy=true;
    controls();
    message('#reply-status',L('请稍候…','Working…'));
    const res=await call(action,fields);
    state=res.state||{active:false,entries:[]};
    if(state.active)find('#confirmed').checked=false;
    showState();
  }catch(error){message('#reply-status',error.message,true);}
  finally{replyBusy=false;controls();}
}
async function init(){
  let lang;
  try{lang=(await chrome.storage.local.get('settings')).settings?.lang;}catch{}
  zh=lang==='zh'||(lang!=='en'&&/^zh/i.test(chrome.i18n?.getUILanguage()||navigator.language));
  document.documentElement.lang=zh?'zh-CN':'en';
  if(!zh)for(const el of document.querySelectorAll('[data-en]'))el.textContent=el.dataset.en;
  find('#owner').textContent=valid?'@'+owner:L('账号无效','Invalid account');
  if(!valid){message('#status',L('请从自动化中心重新打开。','Reopen this page from Automation.'),true);return;}
  find('#callback').value='https://'+chrome.runtime.id+'.chromiumapp.org/x-oauth2';
  find('#callback').onclick=e=>e.target.select();
  find('#request-zh').textContent='@'+owner+' 测试回复';
  find('#request-en').textContent='@'+owner+' TEST REPLY';
  find('#stop-zh').textContent='@'+owner+' 退订';
  find('#stop-en').textContent='@'+owner+' STOP';
  find('#suffix').textContent='（退订请发送 @'+owner+' STOP）';
  find('#entries').placeholder=L('@Sample01 感谢你参与第一轮测试。','@Sample01 Thanks for joining the first test.');
  find('#confirmed').checked=find('#with-follows').checked=false;
  find('#connect-form').onsubmit=event=>{event.preventDefault();update('connect');};
  find('#disconnect').onclick=()=>update('disconnect');
  find('#load-followers').onclick=loadFollowers;
  find('#entries').oninput=()=>{find('#confirmed').checked=false;controls();};
  find('#confirmed').onchange=controls;
  find('#test-form').onsubmit=event=>{event.preventDefault();replies('startReplies');};
  find('#stop-replies').onclick=()=>replies('stopReplies');
  find('#refresh-replies').onclick=()=>replies('interactionStatus');
  await update('status');
}
init();
