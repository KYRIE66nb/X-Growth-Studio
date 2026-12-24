'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const manifest=require('../manifest.json');
const ai=require('../src/core/ai-brain');
const web=()=>require('../src/core/grok-web');
const url='https://x.com/i/grok';
const msg={type:'xgs:grok-web',owner:'Demo',prompt:'测试写作',timeoutMs:55000};
const sender={id:'test',frameId:0,tab:{id:7},url:'https://x.com/home'};
function event(){
  const set=new Set();
  return {addListener:fn=>set.add(fn),removeListener:fn=>set.delete(fn),emit:(...args)=>set.forEach(fn=>fn(...args)),size:()=>set.size};
}
function fixture(custom={}) {
  const tab={id:15,active:false,url};
  const events=[],closed=[],created=[];
  const tabs={
    onActivated:event(), onRemoved:event(), onUpdated:event(),
    async get(id){assert.equal(id,tab.id);return {...tab};},
    async create(opts){created.push(opts);return {...tab};},
    async remove(id){closed.push(id);},
    async sendMessage(id,m,opts){
      assert.equal(id,tab.id);
      assert.equal(opts.frameId,0);
      events.push(m);
      if(m.type==='xgs:grok-probe')return {ok:true,ready:true};
      if(m.type==='xgs:grok-write')return {ok:true,text:'只读本次回答'};
      throw Error('Unexpected message '+m.type);
    }
  };
  return {tabs,tab,events,closed,created,run:()=>web().createTransport({tabs,runtime:{id:'test'}},{pollMs:1,timeoutMs:80,...custom})};
}

test('web Grok is wired to isolated content scripts and the background transport',()=>{
  const src=fs.readFileSync(require.resolve('../src/content/main'),'utf8');
  assert.match(src,/xgs:grok-web/);
  assert.doesNotMatch(src,/xguru:grok-req|xguru:grok-done/);
  assert.ok(manifest.content_scripts.some(s=>s.js.includes('src/content/grok-web.js') && s.world!=='MAIN'));
  const bg=fs.readFileSync(require.resolve('../src/background'),'utf8');
  assert.match(bg,/core\/grok-web.js/);
  assert.match(bg,/xgs:grok-web/);
});
test('new background tab waits for UI readiness, dispatches once, then closes just that tab',async()=>{
  const f=fixture();
  const send=f.tabs.sendMessage;
  let count=0;
  f.tabs.sendMessage=async(id,m,o)=>{
    if(++count===1)throw Error('Content not yet loaded');
    if(count===2)return {ok:true,ready:false};
    return send(id,m,o);
  };
  const res=await f.run()(msg,sender);
  assert.deepEqual(res,{ok:true,text:'只读本次回答'});
  assert.equal(count,4);
  assert.equal(f.created.length,1);
  assert.equal(f.created[0].active,false);
  assert.equal(f.created[0].url,url);
  assert.deepEqual(f.closed,[15]);
  assert.equal(f.events[0].prompt,undefined);
  assert.equal(f.events[1].prompt,msg.prompt);
  assert.equal(f.tabs.onActivated.size()+f.tabs.onRemoved.size()+f.tabs.onUpdated.size(),0);
});
test('invalid senders and prompts are rejected before opening Grok',async()=>{
  const f=fixture();
  const run=f.run();
  for(const patch of [{id:'other'},{frameId:3},{url:'https://x.com.evil.test/home'},{tab:undefined}]){
    assert.equal((await run(msg,{...sender,...patch})).ok,false);
  }
  for(const patch of [{owner:''},{prompt:''},{prompt:' '.repeat(5)},{prompt:'x'.repeat(180000)}]){
    assert.equal((await run({...msg,...patch},sender)).ok,false);
  }
  assert.deepEqual(f.created,[]);
});
test('never reuse, close or write to a tab the user took over or navigated elsewhere',async()=>{
  for(const kind of ['active','changed','redirect','closed']){
    const f=fixture();
    const send=f.tabs.sendMessage;
    f.tabs.sendMessage=async(id,m,o)=>{
      if(m.type==='xgs:grok-probe'){
        if(kind==='active') f.tabs.onActivated.emit({tabId:id});
        if(kind==='closed') f.tabs.onRemoved.emit(id);
        if(kind==='changed') f.tabs.onUpdated.emit(id,{url:'https://x.com/home'});
        if(kind==='redirect')f.tab.pendingUrl='https://example.invalid/';
      }
      return send(id,m,o);
    };
    const res=await f.run()(msg,sender);
    assert.equal(res.ok,false,kind);
    assert.equal(f.events.some(e=>e.type==='xgs:grok-write'),false,kind);
    assert.deepEqual(f.closed,[],kind);
  }
});
test('mismatched login, rate limits, discarded pages and uncertain send failures never resubmit or change engines',async()=>{
  for(const kind of ['owner','rate','discard','disconnect','timeout']){
    const f=fixture({timeoutMs:25});
    let calls=0;
    f.tabs.sendMessage=async(id,m)=>{
      if(m.type==='xgs:grok-probe'){
        if(kind==='owner')return {ok:false,error:'账号不匹配'};
        if(kind==='discard')f.tab.discarded=true;
        return {ok:true,ready:true};
      }
      calls++;
      if(kind==='rate')return {ok:false,rateLimited:true,error:'限流'};
      if(kind==='timeout')return new Promise(()=>{});
      throw new Error('Disconnected');
    };
    const run=f.run();
    const brain=ai.createBrain({callGrokWeb:()=>run(msg,sender),callGrok:()=>assert.fail('xAI fallback'),sendRuntimeMessage:()=>assert.fail('API fallback')});
    const result=await brain.generate('test',{providerId:'grok-web'});
    assert.equal(result.ok,false,kind);
    assert.equal(calls,['owner','discard'].includes(kind)?0:1,kind);
    if(kind==='rate')assert.equal(result.rateLimited,true);
  }
});
test('preserve a prefilled Grok page when either probe or write detects a previous draft',async()=>{
  for(const stage of ['xgs:grok-probe','xgs:grok-write']){
    const f=fixture();
    const send=f.tabs.sendMessage;
    f.tabs.sendMessage=async(id,m,o)=>m.type===stage?{ok:false,preserveTab:true,error:'已有输入'}:send(id,m,o);
    assert.equal((await f.run()(msg,sender)).ok,false);
    assert.deepEqual(f.closed,[]);
  }
});

test('an ambiguous error after submission cannot activate a second service',async()=>{
  const f=fixture();
  const send=f.tabs.sendMessage;
  f.tabs.sendMessage=async(id,m,o)=>m.type==='xgs:grok-write'
    ? {ok:false,error:"Cannot read properties of undefined (reading 'childNodes')",timedOut:true}
    : send(id,m,o);
  const run=f.run();
  const brain=ai.createBrain({callGrokWeb:()=>run(msg,sender),callGrok:()=>assert.fail('xAI fallback'),sendRuntimeMessage:()=>assert.fail('API fallback')});
  const result=await brain.generate('test',{providerId:'grok-web'});
  assert.equal(result.timedOut,true);
});
test('the transport distinguishes a pending page, a new private conversation and an unrelated navigation',async()=>{
  const f=fixture();
  f.tab.url='about:blank';
  f.tab.pendingUrl=url;
  const send=f.tabs.sendMessage;
  setTimeout(()=>{f.tab.url=url;delete f.tab.pendingUrl;},5);
  f.tabs.sendMessage=async(id,m,o)=>{
    if(m.type==='xgs:grok-write'){
      f.tab.url=url+'?conversation=1234-abcd';
      f.tabs.onUpdated.emit(id,{url:f.tab.url});
    }
    return send(id,m,o);
  };
  assert.equal((await f.run()(msg,sender)).ok,true);
  assert.deepEqual(f.closed,[15]);
});
test('an empty initial document is not interpreted as a takeover before the Grok page loads',async()=>{
  const f=fixture();
  f.tab.url='about:blank';
  f.tab.pendingUrl=url;
  setTimeout(()=>{
    f.tabs.onUpdated.emit(f.tab.id,{url:'about:blank'});
    f.tab.url=url;
    delete f.tab.pendingUrl;
  },3);
  assert.equal((await f.run()(msg,sender)).ok,true);
});
test('an inactive Grok draft tab cannot be selected as a scheduled posting tab',async()=>{
  const source=fs.readFileSync(require.resolve('../src/content/main'),'utf8');
  const bridge=source.slice(source.indexOf('  function activeOwner('),source.indexOf('  function cacheCurrentCopilotDraft('));
  let receive;
  const ctx={chrome:{runtime:{id:'test',onMessage:{addListener:f=>{receive=f;}}}},
    handle:'Demo',acct:{handle:'Demo'},settings:{},detectHandle:()=> 'Demo',
    location:{pathname:'/i/grok'},document:{visibilityState:'hidden'}};
  vm.runInNewContext(bridge,ctx);
  const ready=()=>new Promise(resolve=>receive({type:'xguru:schedule-ready',owner:'Demo'},{id:'test'},resolve));
  assert.equal((await ready()).ok,false);
  ctx.location.pathname='/home';
  assert.equal((await ready()).ok,true);
});
test('only a trial asks to leave an unreadable private response available for inspection',async()=>{
  for(const trial of [true,false]) {
    const f=fixture();
    const send=f.tabs.sendMessage;
    let keep;
    f.tabs.sendMessage=async(id,m,o)=>{
      if(m.type!=='xgs:grok-write')return send(id,m,o);
      keep=m.keepOnReadError;
      return {ok:false,error:'read error',preserveTab:keep};
    };
    const res=await f.run()({...msg,trial},sender);
    assert.equal(res.ok,false);
    assert.equal(Boolean(keep),trial);
    assert.deepEqual(f.closed,trial?[]:[15]);
  }
});

test('only the designated reply batch waits for its end marker in the private page',async()=>{
  for (const replyBatch of [true,false]){
    const f=fixture();
    await f.run()({...msg,replyBatch},sender);
    assert.equal(f.events[1].replyBatch,replyBatch);
  }
});
test('a trial still preserves its private response if the outer timeout or disconnection wins',async()=>{
  for(const mode of ['timer','disconnect']){
    const f=fixture({timeoutMs:35});
    const send=f.tabs.sendMessage;
    let writes=0;
    f.tabs.sendMessage=async(id,m,o)=>{
      if(m.type!=='xgs:grok-write')return send(id,m,o);
      writes++;
      if(mode==='timer')return new Promise(()=>{});
      throw new Error('channel closed');
    };
    const res=await f.run()({...msg,trial:true,replyBatch:true},sender);
    assert.equal(writes,1);
    assert.equal(res.ok,false);
    assert.deepEqual(f.closed,[]);
    assert.match(res.error,/私密对话/);
  }
});

test('read-only recovery shows one pending Grok tab only for its live initiator and restores that tab',async()=>{
  for(const mode of ['success','moved','stopped','manual','unrelated','typed','rate','late','review','restoreFailure','movedWindow']){
    const f=fixture(),updates=[];
    const origin={id:7,windowId:3,url:'https://x.com/Demo/status/99',active:mode!=='moved'};
    const runtime={id:'test',onMessage:event()};
    const originSender={...sender,tab:{...origin}}; // X moved on from the load URL. Chrome passes a snapshot.
    f.tab.windowId=3;
    f.tabs.get=async id=>{
      if (id===7 && f.tab.active && mode==='late') {
        f.tab.active=false;
        f.tabs.onActivated.emit({windowId:3,tabId:21});
      }
      return {...id===7?origin:f.tab};
    };
    f.tabs.update=async (id,params)=>{
      assert.deepEqual(params,{active:true});
      updates.push(id);
      if (mode==='restoreFailure' && id===7) throw Error('closed');
      f.tab.active=id===15;
      origin.active=id===7;
      f.tabs.onActivated.emit({windowId:3,tabId:id});
      return f.tabs.get(id);
    };
    const send=f.tabs.sendMessage;
    let writes=0;
    f.tabs.sendMessage=async(id,m,o)=>{
      if(id===7){
        assert.equal(m.type,'xgs:grok-can-render');
        assert.equal(m.renderId,'task');
        return {ok:mode!=='stopped'};
      }
      if(m.type!=='xgs:grok-write')return send(id,m,o);
      writes++;
      if(mode==='rate')return {ok:false,rateLimited:true,error:'限流'};
      if(!m.renderId)return {ok:false,error:'no rendering support'};
      if(mode==='unrelated'){
        runtime.onMessage.emit({type:'xgs:grok-render',renderId:'task'}, {...sender,tab:{id:13}},()=>{});
        return {ok:false,error:'ignored'};
      }
      const result=await new Promise(resolve=>runtime.onMessage.emit({type:'xgs:grok-render',renderId:m.renderId,owner:msg.owner},
        {...sender,tab:f.tab,url},resolve));
      if(!result.ok)return {ok:false,error:'not active'};
      if(mode==='manual'){f.tab.active=false;f.tabs.onActivated.emit({windowId:3,tabId:21});}
      if(mode==='movedWindow') f.tab.windowId=4;
      if(mode==='review')return {ok:false,timedOut:true,preserveTab:true,keepForReview:true,error:'incomplete'};
      if(mode==='typed')return {ok:false,preserveTab:true,error:'user took over'};
      return {ok:true,text:'R01=An exact response. XGSEND'};
    };
    const res=await web().createTransport({tabs:f.tabs,runtime},{timeoutMs:5000})({...msg,replyBatch:true,renderId:'task'},originSender);
    assert.equal(res.ok,mode==='success',mode);
    assert.equal(writes,1);
    assert.deepEqual(updates,['success','review','restoreFailure'].includes(mode)?[15,7]:['manual','typed','late','movedWindow'].includes(mode)?[15]:[],mode);
    assert.deepEqual(f.closed,['manual','typed','late','movedWindow','review','restoreFailure'].includes(mode)?[]:[15],mode);
    assert.equal(runtime.onMessage.size(),0);
  }
});

test('only the scheduled post protocol sets the post marker flag without enabling reply parsing',async()=>{
  const f=fixture();
  await f.run()({...msg,scheduledPost:true},sender);
  assert.equal(f.events[1].scheduledPost,true);
  assert.equal(f.events[1].replyBatch,false);
});

test('a temporarily backgrounded origin can resume the same request on return without stealing focus',async()=>{
  for(const mode of ['return','hidden','changed','cancelled']){
    const f=fixture();
    f.tab.windowId=3;
    const origin={id:7,windowId:3,url:'https://x.com/Demo/status/99',active:mode==='cancelled'};
    const runtime={id:'test',onMessage:event()};
    const updates=[],responses=[];
    let writes=0;
    const send=f.tabs.sendMessage;
    f.tabs.get=async id=>({...id===7?origin:f.tab});
    f.tabs.update=async id=>{
      updates.push(id);
      f.tab.active=id===15;
      origin.active=id===7;
      f.tabs.onActivated.emit({windowId:3,tabId:id});
      return f.tabs.get(id);
    };
    f.tabs.sendMessage=async(id,m,o)=>{
      if(id===7)return {ok:mode!=='cancelled'};
      if(m.type!=='xgs:grok-write')return send(id,m,o);
      writes++;
      const resume=()=>new Promise(resolve=>runtime.onMessage.emit({type:'xgs:grok-render',renderId:m.renderId,owner:msg.owner},
        {...sender,tab:f.tab,url},resolve));
      if(mode==='changed')origin.url='https://x.com/other';
      responses.push(await resume());
      if(!responses[0].retryable)return {ok:false};
      origin.active=mode==='return';
      responses.push(await resume());
      return responses[1].ok ? {ok:true,text:'XGSPOST A complete post. XGSEND'} : {ok:false};
    };
    const res=await web().createTransport({tabs:f.tabs,runtime},{timeoutMs:7000})({...msg,scheduledPost:true,renderId:'task'},{...sender,tab:{...origin}});
    assert.equal(res.ok,mode==='return',mode);
    assert.equal(writes,1);
    assert.equal(responses.length,mode==='return'||mode==='hidden'?2:1,mode);
    assert.deepEqual(updates,mode==='return'?[15,7]:[],mode);
    assert.equal(runtime.onMessage.size(),0);
  }
});

test('longer waits only apply to structured Grok requests, bounded by their actual caller deadline',async()=>{
  for(const [flags,budget] of [[{replyBatch:true},120000],[{scheduledPost:true},110000],[{},65000],[{replyBatch:true,timeoutMs:30000},30000]]) {
    const f=fixture();
    const start=Date.now();
    await web().createTransport({tabs:f.tabs,runtime:{id:'test'}})({...msg,timeoutMs:180000,...flags},sender);
    const deadline=f.events[1].deadline;
    assert.ok(deadline>=start+budget && deadline<=Date.now()+budget);
  }
});

test('selecting the web provider preserves the xAI API route and never requires an API key',async()=>{
  const calls=[];
  const brain=ai.createBrain({
    callGrokWeb:async (prompt,opts)=>{calls.push(['web',prompt,opts.timeoutMs]);return {ok:true,text:'web draft'};},
    callGrok:async prompt=>{calls.push(['xAI',prompt]);return {ok:true,text:'API draft'};},
    sendRuntimeMessage:()=>assert.fail('unexpected provider')
  });
  assert.equal(brain.resolveProviderId({aiProvider:'grok-web'}),'grok-web');
  assert.equal(brain.isProviderReady({aiProvider:'grok-web'}),true);
  const webResult=await brain.generate('batch',{providerId:'grok-web',replyBatch:true,timeoutMs:120000});
  assert.deepEqual(webResult,{provider:'grok-web',ok:true,text:'web draft'});
  assert.equal((await brain.generate('second',{providerId:'x-grok'})).text,'API draft');
  assert.deepEqual(calls,[['web','batch',120000],['xAI','second']]);
});
