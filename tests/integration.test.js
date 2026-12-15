const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const manifest = require('../manifest.json');

test('Manifest load order, toolbar toggle and scheduled draft dispatch work together', async () => {
  const listeners = [];
  const job = {id:'fixture', owner:'StudioDemo', when:Date.now()-1000, status:'running',
    topic:'用户访谈', providerId:'glm', baseUrl:'', model:''};
  let attached = false;
  const panel = {attachShadow:()=>({addEventListener(){}}),remove(){attached=false}};
  const ctx = vm.createContext({
    document:{
      body:{append(){attached=panel.isConnected=true}},
      createElement:()=>panel,
      querySelector:()=>({getAttribute:()=>'/StudioDemo'}),
      documentElement:{lang:'en'},
    },
    matchMedia:()=>({matches:false}),
    chrome:{
      runtime:{id:'demo',onMessage:{addListener:fn=>listeners.push(fn)},getURL:p=>p,getManifest:()=>manifest,
        async sendMessage(message){
          assert.equal(message.type,'xguru:glm-generate');
          return {ok:true,text:'Ask about the last time the problem occurred.'};
        }},
      storage:{onChanged:{addListener(){}},local:{get:async()=>({settings:{aiProvider:'glm'},xguruScheduledPosts:[job]})}}
    }
  });
  ctx.window=ctx;
  for (const file of manifest.content_scripts[0].js) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),ctx,{filename:file});
  }
  const send=msg=>new Promise(resolve=>listeners.forEach(fn=>fn(msg,{id:'demo'},resolve)));
  assert.equal((await send({type:'harvey:toggle-panel'})).ok,true);
  assert.equal(attached,true);
  await send({type:'harvey:toggle-panel'});
  assert.equal(attached,false);
  assert.equal((await send({type:'xguru:schedule-ready',owner:job.owner})).ok,true);
  assert.equal((await send({type:'xguru:schedule-ready',owner:'Elsewhere'})).ok,false);
  const result=await send({type:'xguru:schedule-run',job});
  assert.equal(result.draftText,'Ask about the last time the problem occurred.');
});
