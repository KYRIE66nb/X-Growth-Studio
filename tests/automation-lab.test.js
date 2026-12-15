'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const inbox=require('../src/content/automation-inbox');
const {saveReply}=require('../src/content/automation');
const {create}=require('../src/content/automation-lab');
const api={inbox,saveReply};
function run(sim){
  for(let i=0;i<140;i++){
    const result=sim.step();
    if(result.complete||result.halt)return result;
  }
  assert.fail('fixture did not terminate');
}
for(const count of [6,30,60])test('offline batch with '+count+' followers filters boundary cases',()=>{
  const sim=create(api,{count});
  const result=run(sim);
  assert.equal(result.at,count*2+9);
  assert.equal(result.follows,count);
  assert.equal(result.replies,count+1);
  assert.equal(result.skips,8);
  assert.deepEqual(result.results.filter(r=>r.status==='skip').map(r=>r.reason),
    ['old','seen','seen','filter','self','cap','duplicate','target']);
  assert.deepEqual(sim.step(),result);
});
for(const fault of ['switch','limit','move'])test(fault+' stops before the next item and resumes once',()=>{
  const sim=create(api,{fault});
  const stop=run(sim);
  assert.equal(stop.halt,fault);
  assert.equal(stop.at,11);
  assert.equal(stop.account,{switch:'DemoTwo',limit:'DemoOne',move:''}[fault]);
  assert.equal(stop.environment,fault==='move'?'B':'A');
  assert.deepEqual(sim.step(),stop);
  assert.equal(sim.recover().account,'DemoOne');
  const result=run(sim);
  const done=result.results.filter(r=>r.status==='ok');
  assert.equal(done.length,61);
  assert.equal(new Set(done.map(r=>r.id||r.handle)).size,61);
  assert.ok(done.every(r=>r.account==='DemoOne'));
  assert.equal(done.at(-1).environment,stop.environment);
  assert.equal(result.results.filter(r=>r.status==='blocked').length,1);
});
test('unconfirmed comment is isolated and never retried',()=>{
  const result=run(create(api,{fault:'unknown'}));
  assert.equal(result.replies,30);
  assert.equal(result.unknown,1);
  assert.deepEqual(result.results.filter(r=>r.id==='1002').map(r=>r.status),['unknown']);
});
test('lab is isolated from live APIs and loaded before the automation panel',()=>{
  const js=require('../manifest.json').content_scripts.flatMap(s=>s.js||[]);
  const index=js.indexOf('src/content/automation-lab.js');
  assert.ok(index>=0&&index<js.indexOf('src/content/automation.js'));
  const source=fs.readFileSync(require.resolve('../src/content/automation-lab'),'utf8');
  assert.doesNotMatch(source,/\b(chrome|browser|fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|cookie|sendMessage)\b/i);
  const a=create(api),b=create(api);
  a.step();
  assert.equal(b.report().at,0);
});
