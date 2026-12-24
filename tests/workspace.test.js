'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const workspace=require('../src/core/workspace');
const bridge=require('../src/content/bridge');

function event() {
  const listeners=new Set();
  return {addListener:f=>listeners.add(f), removeListener:f=>listeners.delete(f),
    emit(...args){for(const f of listeners) f(...args);},size:()=>listeners.size,
    ask(msg,sender){return new Promise(resolve=>{
      for(const f of listeners) if(f(msg,sender,resolve))return;
      resolve(undefined);
    })}};
}

function fixture(opts={}) {
  const background={id:'extension',onMessage:event()};
  const pages=new Map(), created=[], removed=[], calls=[];
  const source={id:1,active:true,url:'https://x.com/search?q=demo'};
  let requestId=0;
  function mount(tab) {
    const snapshot={handle:'Owner',followers:100,verifiedFollowers:2,daily:{'2026-10-01':{imp:500}},
      posts:[{id:'99',authorHandle:'Owner'},{id:'55',authorHandle:'Friend'}],comments:[{id:'35'}],ocr:{total:500}};
    const win={
      location:{href:tab.url},crypto:{randomUUID:()=>('request-'+(++requestId))},
      addEventListener(){}, removeEventListener(){},
      document:{visibilityState:tab.active?'visible':'hidden',
        addEventListener(){},removeEventListener(){},querySelector:()=>({})},
      XP:{insights:{account:()=>win.owner,read:()=>snapshot},
        composer:{async send(job,controls){
          calls.push('compose');
          if(opts.onCompose) return opts.onCompose(job,controls,tab);
          if(!await controls.beforeSubmit())return {ok:false,error:'cancelled'};
          calls.push('submit');
          return {ok:true,publicUrl:'https://x.com/Owner/status/234'};
        }}},
      owner:'Owner'
    };
    // Chrome keeps sender.url at the load address while X changes tab.url through the history API.
    const sender=()=>({id:background.id,frameId:0,tab:{...tab},url:'https://x.com/',documentId:'doc-'+tab.id});
    const runtime={id:background.id,onMessage:event(),sendMessage:m=>background.onMessage.ask(m,sender())};
    const result={tab,win,runtime,snapshot,sender,bridge:bridge.install(win,runtime)};
    pages.set(tab.id,result);
    return result;
  }
  const origin=mount(source);
  const tabs={
    onActivated:event(), onUpdated:event(), onRemoved:event(),
    async create(params){
      const tab={id:created.length+2,...params};
      created.push(tab);
      const target=mount(tab);
      if(opts.onCreate)await opts.onCreate(target,tabs);
      return {...tab};
    },
    async get(id){
      const page=pages.get(id);
      if(!page)throw Error('No tab');
      return {...page.tab};
    },
    async remove(id){removed.push(id);pages.delete(id);tabs.onRemoved.emit(id);},
    async sendMessage(id,msg,options) {
      calls.push(msg.type);
      if(id===1)assert.deepEqual(options,{documentId:'doc-1'});
      else assert.deepEqual(options,{frameId:0});
      if(opts.onMessage) await opts.onMessage(id,msg,pages,tabs);
      const target=pages.get(id);
      if(!target)throw Error('No tab');
      return target.runtime.onMessage.ask(msg,{id:background.id});
    }
  };
  workspace.install({runtime:background,tabs},{timeoutMs:opts.timeout || 500,pollMs:1});
  const job={owner:'Owner',text:'Example short post'};
  const controls={current:owner=>owner==='Owner',beforeSubmit:async()=>{calls.push('confirm');return true;}};
  return {tabs,created,removed,calls,job,controls,pages,origin,background,source,
    send:()=>origin.bridge.send(job,controls),
    read:(kind,target)=>origin.bridge.read(kind,'Owner',target)};
}

test('routes allowlisted X pages and returns only stable, matching snapshots',async()=>{
  const f=fixture();
  for(const [kind,target,path] of [
    ['home',null,'home'],['profile',undefined,'Owner'],['profile','Friend','Friend'],
    ['overview',null,'i/account_analytics'],['content',null,'i/account_analytics/content'],
    ['notifications',null,'notifications/mentions'],['rewards',null,'i/jf/creators/original_content_rewards'],
    ['status','99','i/web/status/99']
  ]) {
    const data=await f.read(kind,target);
    assert.equal(data.handle,'Owner');
    assert.equal(f.created.at(-1).url,'https://x.com/'+path);
    assert.equal(f.created.at(-1).active,false);
    assert.equal(f.removed.at(-1),f.created.at(-1).id);
  }
  assert.equal(f.calls.filter(c=>c==='xgs:probe').length,16);
  assert.equal(f.tabs.onActivated.size()+f.tabs.onRemoved.size()+f.tabs.onUpdated.size(),0);
});
test('ignores unrelated pages, frames, and malformed targets before creating any tab',async()=>{
  const f=fixture();
  await assert.rejects(f.read('profile','../x'));
  await assert.rejects(f.read('status','1?'));
  await assert.rejects(f.read('constructor'));
  for(const fields of [{id:'not-this-extension'},{frameId:2},{url:'https://example.org/home'},
    {tab:{...f.source,url:'https://example.org/home'}}]) {
    assert.equal(await f.background.onMessage.ask({type:'xgs:read',kind:'home',owner:'Owner',id:'good-id-01'},
      {...f.origin.sender(),...fields}),undefined);
  }
  for(const bad of [{replyToId:'4'}, {replyToId:'4',authorHandle:'Owner'}, {authorHandle:'Friend'}, {text:' '}]) {
    assert.equal((await f.origin.bridge.send({...f.job,...bad},f.controls)).ok,false);
  }
  assert.equal(f.created.length,0);
});
test('retries only readiness checks; accepts the same status after an X canonical redirect',async()=>{
  let once=true;
  const f=fixture({onCreate:({win,tab})=>{tab.url=win.location.href='https://x.com/Demo/status/99';},
    onMessage(){if(once){once=false;throw Error('Not loaded');}}});
  assert.equal((await f.read('status','99')).posts[0].id,'99');
  assert.deepEqual(f.removed,[2]);
});
test('rejects page or owner changes and preserves a tab that was opened even briefly',async()=>{
  const wrong=fixture({onCreate:target=>{target.win.owner='Other';}});
  await assert.rejects(wrong.read('home'),/changed/);
  assert.deepEqual(wrong.removed,[2]);
  const opened=fixture({onCreate:({tab},tabs)=>tabs.onActivated.emit({tabId:tab.id})});
  await assert.rejects(opened.read('home'),/changed/);
  assert.deepEqual(opened.removed,[]);
  const moved=fixture({onMessage:(id,msg,pages,tabs)=>{
    pages.get(id).tab.url='https://x.com/settings';
    tabs.onUpdated.emit(id,{url:'https://x.com/settings'});
  }});
  await assert.rejects(moved.read('home'),/changed/);
  assert.deepEqual(moved.removed,[]);
});
test('timeout cleans up a non-activated tab without sending anything',async()=>{
  const f=fixture({timeout:30,onCreate:target=>{target.win.owner='';}});
  await assert.rejects(f.read('home'),/timed out/);
  assert.deepEqual(f.removed,[2]);
  assert.equal(f.calls.includes('compose'),false);
});
test('forwards a single original or reply only after confirmation in the exact initiating document',async()=>{
  for(const reply of [false,true]){
    const f=fixture();
    if(reply)Object.assign(f.job,{authorHandle:'Friend',replyToId:'55'});
    assert.deepEqual(await f.send(),{ok:true,publicUrl:'https://x.com/Owner/status/234'});
    assert.equal(f.created[0].url,'https://x.com/'+(reply?'Friend/status/55':'home'));
    assert.deepEqual(f.calls,['xgs:probe','xgs:compose','compose','xgs:confirm','confirm','submit']);
    assert.deepEqual(f.removed,[2]);
  }
});
test('no current task, non-boolean confirmations, owner changes or disappearing source prevent submission',async()=>{
  for(const setup of [
    f=>{f.controls.current=()=>1;}, f=>{f.controls.beforeSubmit=async()=>1;},
    f=>{f.controls.beforeSubmit=async()=>{f.origin.win.owner='Other';return true;};},
    f=>{f.controls.beforeSubmit=async()=>{f.pages.get(2).win.owner='Other';return true;};},
    f=>{f.controls.beforeSubmit=async()=>{f.tabs.onRemoved.emit(1);return true;};},
    f=>{f.controls.beforeSubmit=async()=>{f.tabs.onUpdated.emit(1,{url:'https://x.com/home'});return true;};},
    f=>{f.controls.beforeSubmit=async()=>{f.tabs.onActivated.emit({tabId:2});return true;};}
  ]){
    const f=fixture();
    setup(f);
    assert.equal((await f.send()).ok,false);
    assert.ok(!f.calls.includes('submit'));
  }
});
test('one-shot approval cannot be reused, forged by another tab, or replayed',async()=>{
  const f=fixture({onCompose:async(job,controls)=>{
    const request={type:'xgs:approve',id:'request-1'};
    assert.equal((await f.background.onMessage.ask(request,f.origin.sender())).ok,false);
    assert.equal(await controls.beforeSubmit(),true);
    assert.equal(await controls.beforeSubmit(),false);
    assert.equal((await f.background.onMessage.ask(request,f.pages.get(2).sender())).ok,false);
    return {ok:true};
  }});
  assert.equal((await f.send()).ok,true);
  assert.equal(f.calls.filter(c=>c==='confirm').length,1);
  const result=await f.background.onMessage.ask({type:'xgs:send',id:'request-1',...f.job},f.origin.sender());
  assert.equal(result.ok,false);
  assert.equal(f.created.length,1);
});
test('a lost response after approval requires checking X, and never dispatches twice',async()=>{
  const f=fixture({onCompose:async(job,c)=>{
    await c.beforeSubmit();
    throw Error('Result lost');
  }});
  const result=await f.send();
  assert.equal(result.ok,false);
  assert.equal(result.needsCheck,true);
  assert.equal(f.calls.filter(c=>c==='xgs:compose').length,1);
});
test('an unconfirmed success or a failed compose operation is never retried',async()=>{
  for(const onCompose of [async()=>({ok:true}),async()=>{throw Error('Not available');}]){
    const f=fixture({onCompose});
    assert.equal((await f.send()).ok,false);
    assert.equal(f.calls.filter(c=>c==='xgs:compose').length,1);
  }
});

test('turning an interactive tab away, an unseen pending navigation or a changed target blocks approval',async()=>{
  for (const change of [
    f=>f.tabs.onActivated.emit({tabId:3,windowId:f.source.windowId}),
    f=>{f.source.pendingUrl='https://x.com/settings';},
    f=>{f.pages.get(2).tab.pendingUrl='https://x.com/Other';}
  ]) {
    const f=fixture();
    f.controls.beforeSubmit=async()=>{change(f);return true;};
    assert.equal((await f.send()).ok,false);
    assert.ok(!f.calls.includes('submit'));
  }
});

test('a temporary page sitting in the composer is allowed only after a successful probe',async()=>{
  const f=fixture({onCompose:async(job,c,tab)=>{
    const page=f.pages.get(tab.id);
    page.tab.url=page.win.location.href='https://x.com/compose/post';
    f.tabs.onUpdated.emit(tab.id,{url:page.tab.url});
    return {ok:await c.beforeSubmit()};
  }});
  assert.equal((await f.send()).ok,true);
  assert.deepEqual(f.removed,[2]);
  const early=fixture({onCreate:({win,tab})=>{tab.url=win.location.href='https://x.com/compose/post';}});
  assert.equal((await early.send()).ok,false);
  assert.deepEqual(early.removed,[]);
});

test('a late tabs.create result is closed only if the new tab was not opened by the user',async()=>{
  for(const opened of [false,true]){
    let release;
    const f=fixture({timeout:15,onCreate:async({tab},tabs)=>{
      if(opened)tabs.onActivated.emit({tabId:tab.id});
      await new Promise(r=>{release=r;});
    }});
    await assert.rejects(f.read('home'),/timed out/);
    release();
    await new Promise(r=>setImmediate(r));
    assert.deepEqual(f.removed,opened?[]:[2]);
    assert.equal(f.tabs.onUpdated.size(),0);
  }
});

test('an inactive scheduled source can submit while untouched, but not after the user enters it',async()=>{
  for (const activate of [false,true]) {
    const f=fixture();
    f.source.active=false;
    f.controls.beforeSubmit=async()=>{
      if(activate){
        f.source.active=true;
        f.tabs.onActivated.emit({tabId:f.source.id,windowId:f.source.windowId});
      }
      return true;
    };
    assert.equal((await f.send()).ok,!activate);
    assert.equal(f.calls.includes('submit'),!activate);
  }
});

test('an approved scheduled post goes out while the user browses X or changes tabs',async()=>{
  for (const browse of [
    f=>{f.source.url=f.origin.win.location.href='https://x.com/explore';
      f.tabs.onUpdated.emit(1,{status:'loading',url:f.source.url});},
    f=>{f.source.active=false;f.tabs.onActivated.emit({tabId:9,windowId:f.source.windowId});}
  ]) for (const scheduled of [true,false]) {
    const f=fixture();
    f.job.scheduled=scheduled;
    f.controls.beforeSubmit=async()=>{browse(f);return true;};
    const result=await f.send();
    assert.equal(result.ok,scheduled);
    assert.equal(f.calls.filter(c=>c==='submit').length,scheduled?1:0);
  }
});

test('a scheduled flag never relaxes replies, account checks, a closed source or an opened temporary tab',async()=>{
  for (const setup of [
    f=>{Object.assign(f.job,{authorHandle:'Friend',replyToId:'55'});
      f.controls.beforeSubmit=async()=>{f.tabs.onActivated.emit({tabId:9,windowId:f.source.windowId});return true;};},
    f=>{f.controls.beforeSubmit=async()=>{f.origin.win.owner='Other';return true;};},
    f=>{f.controls.beforeSubmit=async()=>{f.tabs.onRemoved.emit(1);return true;};},
    f=>{f.controls.beforeSubmit=async()=>{f.tabs.onActivated.emit({tabId:2});return true;};},
    f=>{f.controls.beforeSubmit=async()=>false;}
  ]) {
    const f=fixture();
    f.job.scheduled=true;
    setup(f);
    assert.equal((await f.send()).ok,false);
    assert.ok(!f.calls.includes('submit'));
  }
});

test('a probe with unreadable or unrelated notifications does not manufacture comments',async()=>{
  const f=fixture({onCreate:target=>{
    target.snapshot.comments=[];
    target.win.document.querySelector=selector=>selector.includes('emptyState')?null:{};
  },timeout:25});
  await assert.rejects(f.read('notifications'),/timed out/);
  assert.deepEqual(f.removed,[2]);
});
