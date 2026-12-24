'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { getPermissionTarget } = require('../src/options/permissions');
const source = path => fs.readFileSync(require.resolve(path), 'utf8');
function fixture() {
  const stored = {
    settings: {aiProvider:'glm', lang:'zh', aiModel:'custom', aiBaseUrl:'https://custom.example/v1', other:42},
    xgsModelKey:'mock-custom', xguruGlmKey:'mock-glm',
  };
  const local = {
    get:async keys=>Object.fromEntries([].concat(keys).map(k=>[k,structuredClone(stored[k])])),
    set:async patch=>Object.assign(stored,structuredClone(patch)),
  };
  const fields = new Map();
  const el = id=>{
    if (!fields.has(id)) fields.set(id,{value:'', checked:false});
    return fields.get(id);
  };
  const chrome = {storage:{local,onChanged:{addListener(fn){this.listener=fn}}}};
  const open = () => vm.runInNewContext(source('../src/options/settings.js'), {document:{getElementById:el},chrome,URL});
  return {el,stored,chrome,open};
}
test('xAI permission is scoped to its own host and only requested for a configured provider',()=>{
  const settings={aiProvider:'x-grok',aiBaseUrl:'https://custom.example/v1'};
  assert.equal(getPermissionTarget(settings),null);
  assert.deepEqual(getPermissionTarget({...settings,xaiModel:'my-model'}),{origin:'https://api.x.ai',pattern:'https://api.x.ai/*'});
});
test('Grok web saves without a key and hides API controls without changing other providers',async()=>{
  const html=source('../src/options/permissions.html');
  assert.match(html, /<option value="grok-web">/);
  assert.match(html, /<option value="x-grok">Grok · xAI API/);
  for (const id of ['glm-recheck','api-access']) assert.ok(html.includes(`id="${id}"`));
  const {el,stored,open}=fixture();
  stored.settings.aiProvider='x-grok';
  stored.settings.xaiModel='saved-model';
  stored.xgsXaiKey='mock-xai';
  const previous=structuredClone(stored);
  await open();
  assert.equal(el('api-access').hidden,false);
  el('provider').value='grok-web';
  el('provider').onchange();
  for (const id of ['glm','xai','custom','api-access']) assert.equal(el(id).hidden,true);
  await el('save-model').onclick();
  previous.settings.aiProvider='grok-web';
  assert.deepEqual(stored,previous);
  assert.match(el('model-status').textContent,/Grok/);
  await open();
  assert.equal(el('provider').value,'grok-web');
  assert.equal(el('api-access').hidden,true);
});
test('custom permissions follow the saved provider and clearing its key preserves xAI',async()=>{
  const {el,stored,open,chrome}=fixture();
  stored.xgsXaiKey='mock-xai';
  await open();
  el('provider').value='openai-compatible';
  el('provider').onchange();
  assert.equal(el('api-access').hidden,true);
  await el('save-model').onclick();
  assert.equal(el('api-access').hidden,false);
  assert.equal(stored.xgsModelKey,'mock-custom');
  el('forget').checked=true;
  await el('save-model').onclick();
  assert.equal(stored.xgsModelKey,'');
  assert.equal(stored.xgsXaiKey,'mock-xai');
  chrome.storage.onChanged.listener({settings:{newValue:{aiProvider:'x-grok'}}},'local');
  assert.equal(el('api-access').hidden,true);
});
test('Model settings preserve unrelated preferences, keep provider keys separate and allow forgetting xAI',async()=>{
  const {el,stored,open}=fixture();
  await open();
  el('provider').value='x-grok';
  el('provider').onchange();
  assert.equal(el('xai').hidden,false);
  assert.equal(el('glm').hidden,true);
  el('xai-model').value=' demo-model ';
  await el('save-model').onclick();
  assert.equal(stored.settings.aiProvider,'glm');
  el('xai-key').value=' xai-example ';
  stored.settings.other=84;
  await el('save-model').onclick();
  assert.equal(stored.settings.aiProvider,'x-grok');
  assert.equal(stored.settings.xaiModel,'demo-model');
  assert.equal(stored.settings.other,84);
  assert.equal(stored.xgsXaiKey,'xai-example');
  assert.equal(el('xai-key').value,'');
  assert.ok(!JSON.stringify(stored.settings).includes('xai-example'));
  assert.equal(stored.xgsModelKey,'mock-custom');
  assert.equal(stored.xguruGlmKey,'mock-glm');
  el('xai-model').value='another-model';
  await el('save-model').onclick();
  assert.equal(stored.settings.xaiModel,'another-model');
  assert.equal(stored.xgsXaiKey,'xai-example');
  el('xai-forget').checked=true;
  await el('save-model').onclick();
  assert.equal(stored.settings.xaiModel,'');
  assert.equal(stored.xgsXaiKey,'');
  assert.equal(stored.xgsModelKey,'mock-custom');
});
test('Switching custom endpoints does not pass a saved key to a new host',async()=>{
  const {el,stored,open}=fixture();
  stored.xgsXaiKey='previous';
  stored.settings.xaiModel='previous-model';
  await open();
  el('provider').value='openai-compatible';
  el('api-base').value='https://new.example/v1';
  await el('save-model').onclick();
  assert.equal(stored.xgsModelKey,'');
  assert.equal(stored.xgsXaiKey,'previous');
  assert.equal(stored.settings.xaiModel,'previous-model');
  assert.equal(stored.settings.other,42);
});
function worker() {
  const {stored,chrome}=fixture();
  let listener, nextStatus=200, granted=false;
  const calls=[];
  chrome.runtime={onMessage:{addListener:fn=>{listener=fn}}};
  chrome.permissions={contains:async({origins})=>granted && origins.length===1 && origins[0]==='https://api.x.ai/*'};
  const fetch=async(url,options)=>{
    calls.push({url,options});
    if(nextStatus!==200) return new Response('private server error',{status:nextStatus});
    return Response.json({choices:[{message:{content:'sample text'}}]});
  };
  const workerModule={exports:{}};
  const context={module:workerModule,chrome,fetch,URL,AbortController,setTimeout,clearTimeout};
  vm.runInNewContext(source('../src/background.js'),context);
  const generate = () => new Promise(resolve=>{
    const handled=listener({type:'xgs:grok',prompt:'example',baseUrl:'https://wrong.example/',model:'wrong'}, {}, resolve);
    assert.equal(handled,true);
  });
  return {stored,generate,calls,check:workerModule.exports.checkScheduleProvider,grant:()=>{granted=true},status:s=>{nextStatus=s}};
}
test('Grok uses only the saved model, separate xAI key, official endpoint and explicit host permission',async()=>{
  const w=worker();
  w.stored.settings.xaiModel='demo-model';
  const job={providerId:'x-grok',model:'demo-model'};
  await assert.rejects(()=>w.check(job),/xAI/);
  assert.equal((await w.generate()).ok,false);
  w.stored.xgsXaiKey='mock-official';
  await assert.rejects(()=>w.check(job),/授权/);
  assert.equal((await w.generate()).ok,false);
  assert.equal(w.calls.length,0);
  w.grant();
  await w.check(job);
  await assert.rejects(()=>w.check({...job,model:'stale-model'}),/模型/);
  const result=await w.generate();
  assert.equal(result.text,'sample text');
  const {url,options}=w.calls[0];
  assert.equal(url,'https://api.x.ai/v1/chat/completions');
  assert.equal(options.redirect,'error');
  assert.equal(options.headers.authorization,'Bearer mock-official');
  const data=JSON.parse(options.body);
  assert.equal(data.model,'demo-model');
  assert.deepEqual(data.messages,[{role:'user',content:'example'}]);
  w.status(401);
  const err=await w.generate();
  assert.equal(err.ok,false);
  assert.match(err.error,/401/);
  assert.doesNotMatch(err.error,/private server error|mock-official/);
});

test('the worker rejects stale custom API destinations and uses the saved origin and model together',async()=>{
  const {chrome,stored}=fixture();
  const calls=[];
  let handler;
  chrome.runtime={onMessage:{addListener:fn=>{handler=fn}}};
  chrome.permissions={contains:async()=>true};
  const fetch=async(url,options)=>{
    calls.push({url,options});
    return Response.json({choices:[{message:{content:'sample'}}]});
  };
  vm.runInNewContext(source('../src/background.js'),{chrome,fetch,URL,AbortController,setTimeout,clearTimeout});
  const ask=baseUrl=>new Promise(resolve=>handler({type:'xguru:byok-generate',payload:{baseUrl,model:'custom',prompt:'demo'}},{},resolve));
  assert.equal((await ask('https://old.example/v1')).ok,false);
  assert.equal(calls.length,0);
  assert.equal((await ask(stored.settings.aiBaseUrl)).ok,true);
  assert.equal(calls[0].url,'https://custom.example/v1/chat/completions');
  assert.equal(calls[0].options.headers.authorization,'Bearer mock-custom');
});
