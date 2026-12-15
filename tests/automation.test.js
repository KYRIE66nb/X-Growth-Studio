'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {windows,problem,saveReply}=require('../src/content/automation');
const date='2026-12-12';
const t=+new Date(date+'T00:00');
const L=(cn,en)=>en;
test('hour planner spreads windows, skips occupied slots and preserves local boundaries',()=>{
  const full=windows(date,0,23,24,[],t-60000,()=>.9999);
  assert.equal(full.length,24);
  assert.ok(full.every((n,i)=>new Date(n).getHours()===i&&new Date(n).getMinutes()===54));
  const three=windows(date,9,20,3,[{when:full[9]}],t,()=>0);
  assert.deepEqual(three.map(ms=>new Date(ms).getHours()),[10,15,20]);
  assert.equal(windows(date,0,1,2,[],t+53*60000).length,1);
  assert.equal(windows('2026-02-31',0,1,1,[],t).length,0);
  assert.deepEqual(windows(date,12,9,3),[]);
});
test('preview blocks stale, duplicate, unreviewable and overweight posts',()=>{
  const issue=(text,others=[])=>problem({when:t,approvedText:text},others,t-1,L);
  assert.equal(issue('今天 · hello'),'');
  assert.ok(issue('Ａ B',[{when:t+7200000,approvedText:'ab'}]));
  assert.equal(issue('ab',[{when:t+86400000,approvedText:'ab'}]),'');
  assert.ok(issue('字'.repeat(141)));
  assert.ok(issue('hi @someone'));
  assert.ok(issue('  '));
  assert.ok(problem({when:t,approvedText:'OK'},[],t,L));
});
test('reply drafts stay paired to the original author, with a rolling duplicate and per-user cap',()=>{
  const a={id:'1',handle:'Demo',text:'Is there a demo?'};
  const b={...a,id:'2'};
  const initial={replies:[a,b]};
  const first=saveReply(initial,a,'One',t);
  assert.equal(first.replies[0].draft,'One');
  assert.equal(initial.replies[0].draft,undefined);
  assert.equal(saveReply(first,{...a,handle:'Other'},'Second',t),null);
  assert.equal(saveReply(first,b,'O NE',t),null);
  const second=saveReply(first,b,'Two',t+1);
  assert.equal(saveReply(second,b,'Three',t+2),null);
  assert.ok(saveReply(second,b,'Three',t+86400000));
});
test('only the setup page can connect a publisher, with an optional permission and a matching browser account',async()=>{
  let onMessage,send,connects=0,granted=false;
  const calls=[];
  const context=vm.createContext({XP:{scheduler:{install(_,opts){send=opts.publishBatch;return {};}}}});
  vm.runInContext(fs.readFileSync(require.resolve('../src/core/automation-service'),'utf8'),context);
  const client={runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>{onMessage=f;}}},
    permissions:{contains:async()=>granted},tabs:{query:async()=>[{id:1}],sendMessage:async()=>({ok:true}),create:async o=>calls.push(o.url)}};
  const publisher={status:async()=>({connected:true}),connect:async()=>{connects++;return {};},publish:async(j,verify)=>({ok:await verify()})};
  context.XP.automationService.install(client,publisher);
  const msg=(action,url='https://x.com/home')=>new Promise(resolve=>{
    const accepted=onMessage({type:'xgs:automation',owner:'Demo',action},{id:'test',frameId:0,url},resolve);
    if(!accepted)resolve(null);
  });
  assert.equal((await msg('status')).connected,false);
  assert.ok((await msg('setup')).ok);
  assert.equal(calls[0],'chrome-extension://test/src/options/publisher.html?owner=Demo');
  assert.equal((await msg('connect',calls[0])).ok,false);
  granted=true;
  assert.equal((await msg('connect')).ok,false);
  assert.equal(await msg('connect','https://example.org/'),null);
  assert.ok((await msg('connect',calls[0])).ok);
  assert.equal(connects,1);
  assert.ok((await send({owner:'Demo'},async()=>true)).ok);
  client.tabs.sendMessage=async()=>({ok:false,conflict:true});
  assert.equal((await send({owner:'Demo'},async()=>true)).ok,false);
});
