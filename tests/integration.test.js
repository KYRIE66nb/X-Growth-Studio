'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const manifest = require('../manifest.json');
const {handleActionClick} = require('../'+manifest.background.service_worker);

const owner = 'StudioDemo';
const generated = 'Ask about the last time the problem occurred.';
const approved = 'The strongest signal is a real customer story.';
const noop = () => {};

async function boot(overrides = {}, beforeConfirm = noop) {
  const job = {id:'fixture', owner, when:Date.now()-1000, status:'running',
    topic:'用户访谈', providerId:'glm', baseUrl:'', model:'', ...overrides};
  // Chrome messages and stored records are independent copies.
  const storage = {settings:{lang:'en',aiProvider:'glm',collapsed:true,embedSidebar:true},
    xguruScheduledPosts:[{...job}]};
  const listeners = [], outgoing = [], confirmations = [], panels = [];
  const wrap = {querySelector:()=>null, classList:{remove:noop}};
  const shadow = {addEventListener:noop, querySelector:s=>s==='.wrap' ? wrap : null};
  const location = new URL('https://x.com/search?q=interviews');
  const document = {
    location, visibilityState:'visible', body:{querySelectorAll:()=>[]}, addEventListener:noop,
    documentElement:{lang:'en',dataset:{},appendChild(el){
      el.isConnected = true;
      el.parentElement = this;
      if (el.id === 'xguru-root') panels.push(el);
    }},
    createElement:()=>({style:{},attachShadow:()=>shadow,
      getBoundingClientRect:()=>({width:330,height:500})}),
    querySelectorAll:()=>[], getElementById:()=>null,
    querySelector(s) {
      if (s === 'a[data-testid="AppTabBar_Profile_Link"]') return {getAttribute:()=>'/'+owner};
      if (s === '[data-testid="primaryColumn"], main[role="main"], main') return this.body;
      return null;
    },
  };

  function dispatch(message) {
    return new Promise((resolve,reject)=>{
      let handled = false;
      const respond = reply => {handled = true; resolve(reply);};
      for (const listener of listeners) {
        if (listener(message,{id:'demo'},respond) === true) handled = true;
      }
      if (!handled) reject(Error('No response to '+message.type));
    });
  }
  const runtime = {
    id:'demo', onMessage:{addListener:fn=>listeners.push(fn)}, getURL:p=>p, getManifest:()=>manifest,
    sendMessage(msg, callback) {
      outgoing.push(msg);
      if (msg.type==='xguru:glm-generate') return callback({ok:true,text:generated});
      if (msg.type==='xgs:send') {
        beforeConfirm(storage);
        // Simulate the background asking the originating tab to revalidate immediately before submission.
        return dispatch({type:'xgs:confirm',id:msg.id,owner:msg.owner}).then(reply=>{
          confirmations.push(reply.ok);
          return reply.ok ? {ok:true} : {ok:false,error:'Approval denied'};
        });
      }
      throw Error('Unexpected message '+msg.type);
    },
  };
  const ctx = vm.createContext({
    document, location, URL, CSS:{escape:String}, crypto:{randomUUID:()=>'fixture-id'},
    innerHeight:900, innerWidth:1440, addEventListener:noop, getComputedStyle:()=>({}),
    MutationObserver:class {observe(){} disconnect(){}},
    // Freeze periodic page scans and unrelated UI animation.
    setInterval:noop, clearInterval:noop, setTimeout:noop, clearTimeout:noop, requestAnimationFrame:()=>1,
    chrome:{runtime,storage:{onChanged:{addListener:noop},local:{
      async get(key){return {[key]:structuredClone(storage[key])};},
      async set(changes){Object.assign(storage,structuredClone(changes));},
    }}},
  });
  ctx.window = ctx;
  for (const file of manifest.content_scripts.flatMap(entry=>entry.js)) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),ctx,{filename:file});
  }
  await new Promise(resolve=>setImmediate(resolve)); // settle async settings and account initialization
  return {dispatch, storage, outgoing, confirmations, panels, wrap, location,
    run:()=>dispatch({type:'xguru:schedule-run',job})};
}

test('manifest scripts open, collapse and reopen the panel on search without changing preferences',async()=>{
  const {dispatch,panels,wrap,storage,location} = await boot();
  const tab = {id:31,url:location.href};
  const tabs = {
    sendMessage:(id,msg)=>{assert.equal(id,tab.id); return dispatch(msg);},
    create:()=>assert.fail('The current tab should handle the click'),
  };
  assert.equal(panels.length,0);
  for (const expanded of [true,false,true]) {
    await handleActionClick(tab,tabs);
    assert.equal(panels.length,1);
    assert.equal(wrap.innerHTML.includes('data-act="schedule-posts"'),expanded);
    assert.equal(wrap.innerHTML.includes('data-act="expand"'),!expanded);
    assert.equal(wrap.innerHTML.includes('GitHub Star'),expanded);
  }
  assert.equal(storage.settings.collapsed,true);
  assert.equal(storage.settings.embedSidebar,true);
});

test('only the active account is ready and a legacy scheduled job returns a draft without sending',async()=>{
  const {dispatch,outgoing,run} = await boot();
  assert.equal((await dispatch({type:'xguru:schedule-ready',owner})).ok,true);
  assert.equal((await dispatch({type:'xguru:schedule-ready',owner:'Elsewhere'})).ok,false);
  const result = await run();
  assert.equal(result.ok,true,result.error);
  assert.equal(result.draftText,generated);
  assert.equal(result.published,undefined);
  assert.deepEqual(outgoing.map(m=>m.type),['xguru:glm-generate']);
});

test('a confirmed schedule passes the approved text to the bridge once and requires final approval',async()=>{
  const {run,outgoing,confirmations,dispatch} = await boot({approvedText:approved,autoPublish:true});
  const result = await run();
  assert.equal(result.ok,true,result.error);
  assert.equal(result.published,true);
  assert.deepEqual(outgoing.map(m=>m.type),['xgs:send']);
  assert.equal(outgoing[0].text,approved);
  assert.equal(outgoing[0].owner,owner);
  assert.equal(outgoing[0].scheduled,true);
  assert.deepEqual(confirmations,[true]);
  assert.equal((await dispatch({type:'xgs:confirm',id:outgoing[0].id,owner})).ok,false);
});

test('revoking a schedule or modifying saved text before final confirmation stops submission without retry',async()=>{
  for (const revoke of [
    storage=>storage.xguruScheduledPosts.pop(),
    storage=>storage.xguruScheduledPosts[0].autoPublish=false,
    storage=>storage.xguruScheduledPosts[0].approvedText='Changed by the user',
    storage=>storage.settings.aiProvider='x-grok',
  ]) {
    const {run,outgoing,confirmations} = await boot({approvedText:approved,autoPublish:true},revoke);
    const result = await run();
    assert.equal(result.ok,false);
    assert.equal(result.published,undefined);
    assert.equal(result.needsCheck,false);
    assert.deepEqual(confirmations,[false]);
    assert.deepEqual(outgoing.map(m=>m.type),['xgs:send']);
  }
});
