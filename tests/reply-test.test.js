'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {install}=require('../src/core/reply-test');
const owner='studio', key='xgs:reply-test:studio';
const entries=[{handle:'A',text:'First response'},{handle:'B',text:'Second response'}];
const item=(handle,text='@Studio 测试回复',createdAt=1020)=>({id:'123',authorId:'42',handle,text,createdAt});
function fixture(){
  const memory={},alarms=new Map();
  const f={now:1000,ready:true,items:[],sent:[],memory,alarms};
  f.api={storage:{session:{
    get:async k=>({[k]:structuredClone(memory[k])}),set:async data=>Object.assign(memory,structuredClone(data))
  }},alarms:{create:async(k,data)=>alarms.set(k,data),clear:async k=>alarms.delete(k),onAlarm:{addListener:fn=>{f.listener=fn;}}}};
  f.pub={mentions:async()=>f.items,reply:async(o,target,verify)=>{
    if(!await verify())throw Error('Cancelled');
    f.sent.push(target);return {postId:'789'};
  }};
  f.create=()=>install(f.api,f.pub,async()=>f.ready,()=>f.now);
  f.service=f.create();
  f.start=async()=>{await f.service.start(owner,{confirmed:true,entries});f.now=1500;};
  f.state=()=>f.service.status(owner);
  f.poll=()=>f.service.poll(owner);
  return f;
}

test('only a confirmed and unique list starts a 30-minute test, without sending posts',async()=>{
  const f=fixture();
  for(const args of [{entries},{confirmed:true,entries:[]},{confirmed:true,entries:[{handle:'studio',text:'test'}]},
    {confirmed:true,entries:[...entries,{handle:'a',text:'again'}]},
    {confirmed:true,entries:[...entries,{handle:'c',text:'FirstResponse'}]},
    {confirmed:true,entries:[{handle:'c',text:'https://example.com'}]},
    {confirmed:true,entries:Array.from({length:31},(_,i)=>({handle:'u'+i,text:'t'+i}))}]){
    await assert.rejects(f.service.start(owner,args));
  }
  assert.equal(f.alarms.size,0);
  await f.start();
  assert.equal(f.alarms.get(key).periodInMinutes,2);
  assert.equal((await f.state()).until,1801000);
  await assert.rejects(f.start());
  assert.equal(f.sent.length,0);
});

test('exact requests only, once per tester, with a STOP instruction, no overlap',async()=>{
  const f=fixture();await f.start();
  f.items=[item('other'),item('b','@studio 测试回复？'),item('b','@studio 测试回复',999),item('a'),item('a')];
  await Promise.all([f.poll(),f.poll()]);
  assert.equal(f.sent.length,1);
  assert.deepEqual(f.sent[0],{id:'123',authorId:'42',handle:'a',text:'First response（退订请发送 @studio STOP）'});
  await f.poll();assert.equal(f.sent.length,1);
  f.items=[{...item('B','@Studio TEST REPLY'),id:'654',authorId:'11'}];
  await f.poll();assert.equal(f.sent.length,2);
  assert.equal((await f.state()).active,false);
  assert.equal(f.alarms.size,0);
});

test('opt-out takes precedence over a request and persists through polling',async()=>{
  const f=fixture();await f.start();
  f.items=[item('a'),item('a','@studio STOP')];await f.poll();
  f.items=[item('a'),item('b','@studio 退订'),item('b')];await f.poll();
  assert.deepEqual((await f.state()).entries.map(e=>e.status),['optedOut','optedOut']);
  assert.equal(f.sent.length,0);
});

test('failed, ambiguous and interrupted claims are not sent twice',async()=>{
  for(const needsCheck of [true,false]){
    const f=fixture();await f.start();
    f.items=[item('a'),item('b')];
    f.pub.reply=async()=>{f.sent.push(1);throw Object.assign(Error('Broken'),{needsCheck});};
    await f.poll();await f.poll();
    assert.equal(f.sent.length,1);
    assert.deepEqual((await f.state()).entries.map(e=>e.status),[needsCheck?'unknown':'failed','stopped']);
  }
  const f=fixture();await f.start();f.items=[item('a')];f.memory[key].entries[0].status='sending';
  await f.create().poll(owner);
  assert.equal((await f.state()).entries[0].status,'unknown');
  assert.equal(f.sent.length,0);
});

test('disconnect, expiry or missing mentions prevent any submission',async()=>{
  for(const reason of ['expiry','gap','account']){
    const f=fixture();await f.start();f.items=[item('a')];
    if(reason==='expiry')f.now+=1800000;
    if(reason==='gap')f.items.hasMore=true;
    if(reason==='account')f.ready=false;
    await f.poll();assert.equal(f.sent.length,0);assert.equal((await f.state()).active,false);
  }
});

test('manual stop during the network lookup is effective before dispatch',async()=>{
  const f=fixture();await f.start();f.items=[item('a')];
  const reply=f.pub.reply;
  f.pub.reply=async(...args)=>{await f.service.stop(owner);return reply(...args);};
  await f.poll();
  assert.equal(f.sent.length,0);assert.equal((await f.state()).active,false);
  assert.equal(f.alarms.size,0);
});

test('only the setup page may request a reply run or follow a selected user',async()=>{
  const fs=require('node:fs'), vm=require('node:vm');
  const f=fixture();
  const context=vm.createContext({XP:{replyTest:{install},scheduler:{install(){return {};}}}});
  vm.runInContext(fs.readFileSync(require.resolve('../src/core/automation-service'),'utf8'),context);
  let onMessage,followed=0;
  f.api.runtime={id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:fn=>{onMessage=fn;}}};
  f.api.permissions={contains:async()=>true};
  f.api.tabs={query:async()=>[{id:1}],sendMessage:async()=>({ok:true})};
  f.api.storage.local={get:async()=>({})};
  f.pub.status=async()=>({connected:true,canFollow:true});
  f.pub.followBack=async(o,t,verify)=>{if(await verify())followed++;return {following:true}};
  context.XP.automationService.install(f.api,f.pub);
  const msg=(action,fields={},url='chrome-extension://test/src/options/publisher.html?owner=Studio')=>new Promise(resolve=>{
    if(!onMessage({type:'xgs:automation',owner:'Studio',action,...fields},{id:'test',frameId:0,url},resolve))resolve(null);
  });
  for(const action of ['interactionStatus','startReplies','followBack','followers'])
    assert.equal((await msg(action,{entries,confirmed:true},'https://x.com/home')).ok,false);
  assert.equal((await msg('followBack')).ok,false);assert.equal(followed,0);
  assert.equal((await msg('followBack',{confirmed:true,id:'1',handle:'A'})).following,true);
  assert.equal(followed,1);
  assert.equal((await msg('startReplies',{entries,confirmed:true})).state.active,true);
  assert.equal((await msg('stopReplies')).state.active,false);
});
