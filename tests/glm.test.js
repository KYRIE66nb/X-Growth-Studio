'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {callGlm} = require('../src/background');

test('GLM credentials only travel to the fixed host, missing keys stay offline and error bodies stay private', async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; delete global.chrome; });
  let override = '',invalid=false;
  global.chrome = {runtime:{getURL: name => 'extension:' + name},storage:{local:{get:async () => ({xguruGlmKey:override, xgsGlmInvalid:invalid}),set:async d=>{invalid=d.xgsGlmInvalid;}}}};
  let reads = 0;
  global.fetch = async (url, opts) => {
    reads++;
    assert.equal(url,'https://open.bigmodel.cn/api/paas/v4/chat/completions');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.authorization,'Bearer ' + (override || 'mock-key'));
    assert.equal(JSON.parse(opts.body).model,'glm-5.3-flash');
    if (override === "replacement") return Response.json({error:{message:'secret-do-not-leak'}},{status:401});
    return Response.json({choices:[{message:{content:'ok'}}]});
  };
  await assert.rejects(callGlm('test'), /保存智谱密钥/);
  override = 'local-key';
  assert.equal(await callGlm('test'),'ok');
  override = 'replacement';
  await assert.rejects(callGlm('test'), err => /401/.test(err.message) && !err.message.includes('secret'));
  assert.equal(invalid,true);
  await assert.rejects(callGlm('test'),/401/);
  assert.equal(reads,2);
});

test('validate a standard key with a minimal completion before saving locally', async t=>{
  const bg=require('../src/background');
  const original=global.fetch;
  t.after(()=>{global.fetch=original;delete global.chrome;});
  const local={xguruGlmKey:'prior',settings:{aiProvider:'x-grok'},xguruScheduledPosts:[{providerId:'x-grok'}]};
  global.chrome={storage:{local:{get:async()=>({...local}),set:async obj=>Object.assign(local,obj)}}};
  const calls=[];
  global.fetch=async(url,opts)=>{
    assert.equal(url,'https://open.bigmodel.cn/api/paas/v4/chat/completions');
    assert.equal(opts.redirect,'error');
    const body=JSON.parse(opts.body);
    calls.push(body);
    assert.equal(body.model,'glm-4.7-flash');
    assert.equal(body.thinking.type,'disabled');
    if(opts.headers.authorization==='Bearer invalid')return Response.json({error:{message:'secret-do-not-leak'}},{status:401});
    assert.equal(opts.headers.authorization,'Bearer verified');
    return Response.json({choices:[{message:{content:'OK'},finish_reason:'stop'}]});
  };
  assert.equal(typeof bg.configureGlm,'function');
  await assert.rejects(bg.configureGlm('invalid'),e=>/401/.test(e.message)&&!e.message.includes('secret'));
  assert.equal(local.xguruGlmKey,'prior');
  assert.equal(local.xgsGlmVerified,undefined);
  const result=await bg.configureGlm(' verified ');
  assert.equal(result.ok,true);
  assert.equal(local.xguruGlmKey,'verified');
  assert.equal(local.xgsGlmVerified,true);
  assert.equal(local.settings.aiProvider,'x-grok');
  assert.deepEqual(local.xguruScheduledPosts,[{providerId:'x-grok'}]);
  assert.ok(calls[1].max_tokens<=64);
  assert.equal(await bg.callGlm('draft'),'OK');
  assert.equal(calls.length,3);
  assert.equal(calls[2].messages[0].content,'draft');
  assert.equal(calls[2].max_tokens,undefined);
});

test('GLM setup rejects incomplete or non-OK checks, preserves previously working settings and stays offline on empty input',async t=>{
  const bg=require('../src/background');
  const original=global.fetch;
  t.after(()=>{global.fetch=original;delete global.chrome;});
  let calls=0,writes=0;
  global.chrome={storage:{local:{get:async()=>({}),set:async()=>{writes++;}}}};
  global.fetch=async()=>{calls++;return Response.json({choices:[{finish_reason:'stop',message:{content:'unrelated'}}]});};
  assert.equal(typeof bg.configureGlm,'function');
  await assert.rejects(bg.configureGlm('  '));
  assert.equal(calls,0);
  await assert.rejects(bg.configureGlm('fake-key'));
  assert.equal(writes,0);
});

test('revalidate the key already held by the extension without disclosing it to X or the options page', async t=>{
  const bg = require('../src/background');
  const old=global.fetch, saved={xguruGlmKey:'old-local'};
  t.after(()=>{global.fetch=old;delete global.chrome;});
  global.chrome={storage:{local:{get:async()=>({...saved}),set:async d=>Object.assign(saved,d)}}};
  let code=401;
  global.fetch=async(url,opts)=>{
    assert.equal(opts.headers.authorization,'Bearer old-local');
    assert.equal(JSON.parse(opts.body).model,'glm-4.7-flash');
    return Response.json({choices:[{finish_reason:'stop',message:{content:'OK'}}]},{status:code});
  };
  await assert.rejects(bg.configureGlm(undefined,true),/401/);
  assert.equal(saved.xgsGlmInvalid,true);
  await assert.rejects(bg.checkScheduleProvider({providerId:'glm'}),/401/);
  code=200;
  const result=await bg.configureGlm(undefined,true);
  assert.equal(saved.xgsGlmVerified,true);
  assert.equal(saved.xgsGlmInvalid,false);
  assert.equal(JSON.stringify(result).includes('old-local'),false);
  await bg.checkScheduleProvider({providerId:'glm'});
});
