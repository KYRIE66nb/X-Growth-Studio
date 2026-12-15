'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execute, config, draft } = require('../src/content/scheduled-posts');

function setup(...outputs) {
  const settings = { aiProvider:'glm' };
  const job = { owner:'alice', topic:'讨论 Solana 并行执行。请用英文写 100—180 个英文单词，避免广告。', when:Date.now(), ...config(settings) };
  const sent = [], prompts = [];
  const env = { L:zh=>zh, current:owner=>owner===job.owner, loadSettings:async()=>settings,
    generate:async prompt=>{
      prompts.push(prompt);
      const result = outputs.shift();
      return typeof result === 'string' ? { ok:true, text:result } : result;
    }, publish:async text=>{sent.push(text); throw Error('Unexpected publish call');} };
  return {settings,job,env,sent,prompts};
}

test('an overlong English article gets one rewrite into a whole single post without conflicting lengths', async()=>{
  const short='Solana can run transactions in parallel when their writes do not conflict.';
  const {job,env,sent,prompts}=setup('word '.repeat(120),short);
  assert.deepEqual(await execute(job,env),{ok:true,draftText:short});
  assert.deepEqual(sent,[]);
  assert.equal(prompts.length,2);
  for (const prompt of prompts) {
    assert.match(prompt,/Solana/);
    assert.match(prompt,/英文/);
    assert.doesNotMatch(prompt,/100—180/);
  }
  assert.notEqual(prompts[0],prompts[1]);
});

test('only the final post inside a supported wrapper becomes a draft', async()=>{
  for (const input of ['<think>private</think>\n正文：只发这段话。','```text\n只发这段话。\n```',
      '```json\n{"text":"只发这段话。"}\n```','{"post":"只发这段话。"}','“只发这段话。”']) {
    const {job,env,sent}=setup(input);
    assert.deepEqual(await execute(job,env),{ok:true,draftText:'只发这段话。'});
    assert.deepEqual(sent,[]);
  }
});

test('blank outputs, wrappers without a post and truncated completions can recover on the second attempt', async()=>{
  for (const input of ['  ', '<think>private</think>', {ok:false,error:'API 返回内容为空'}, {ok:false,error:'模型输出被截断'}]) {
    const {job,env,sent,prompts}=setup(input,'短帖');
    assert.deepEqual(await execute(job,env),{ok:true,draftText:'短帖'});
    assert.deepEqual(sent,[]);
    assert.equal(prompts.length,2);
  }
});

test('separate failure reasons and a strict limit on retries, never publish malformed or partial output', async()=>{
  for (const [value,reason] of [[' ',/空/],['x'.repeat(281),/281/],['字'.repeat(141),/282/],['<think>secret',/格式/],['<reasoning>private',/格式/],
      ['[object Object]',/格式/],['analysis: plan',/格式/],['{"text":"ok","reasoning":"hidden"}',/格式/],
      ['{"text":"@someone hello"}',/格式/],['```text\nhttps://example.org\n```',/格式/],['<think>secret</think><think>more',/格式/]]) {
    const {job,env,sent,prompts}=setup(value,value);
    await assert.rejects(execute(job,env),reason);
    assert.equal(prompts.length,2);
    assert.deepEqual(sent,[]);
  }
});

test('no retry for provider failures or changed account', async()=>{
  const denied=setup({ok:false,error:'API 429'},'unused');
  await assert.rejects(execute(denied.job,denied.env),/429/);
  assert.equal(denied.prompts.length,1);
  const changed=setup('', 'unused');
  await assert.rejects(execute(changed.job,{...changed.env,current:()=>changed.prompts.length===0}),/账号/);
  assert.equal(changed.prompts.length,1);
});

test('preview runs the same validation without a publish call', async()=>{
  const {settings,job,env,sent}=setup('', '预览正文');
  const post=await draft(job,{...env,verify:async()=>settings});
  assert.deepEqual(post,{text:'预览正文',length:8});
  assert.deepEqual(sent,[]);
});

test('truncated reasoning markers cannot be mistaken for a post', async()=>{
  for (const value of ['<think private text','<analysis','<think>plan</think>real<reasoning','<|analysis|>notes','**Analysis:** notes']) {
    const {job,env,sent}=setup(value,value);
    await assert.rejects(execute(job,env),/格式/);
    assert.deepEqual(sent,[]);
  }
});

test('fixed preview returns the approved body once, never generates and never falls back on invalid text',async()=>{
 const {job,env,sent,prompts}=setup('should never be generated');
 job.approvedText='The exact post I approved.';
 assert.deepEqual(await execute(job,env), {ok:true,draftText:job.approvedText});
 for(const bad of ['  ', 'text '.repeat(90), '<think>private</think>Hidden', '@me hello', null]){
   await assert.rejects(execute({...job,approvedText:bad},env));
 }
 await assert.rejects(execute(job,{...env,current:()=>false}),/账号/);
 await assert.rejects(execute({...job,when:Date.now()-901000},env),/时间/);
 assert.deepEqual(sent,[]);
 assert.deepEqual(prompts,[]);
});
test('placeholder text and a model refusal cannot become drafts', async()=>{
  for(const bad of ['null','undefined','N/A','**Here is your tweet:**','Sorry, I cannot fulfill this request.', '抱歉，我无法完成此请求。']) {
    const {job,env,sent}=setup(bad,bad);
    await assert.rejects(execute(job,env));
    assert.deepEqual(sent,[]);
  }
});
test('GLM is the default and a changed model cannot produce a draft', async()=>{
  assert.equal(config({}).providerId, 'glm');
  const {job,env,prompts}=setup('unreachable');
  await assert.rejects(execute({...job,providerId:'unavailable'},env), /配置/);
  assert.deepEqual(prompts,[]);
});

test('a review draft appears on storage update and only copies on click; composer link contains no draft text', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const copied = [];
  const nodes = new Map();
  const listeners = new Set();
  function node(tag) {
    return {
      tag, children: [],
      set textContent(value) { this.text = value; this.children = []; },
      get textContent() { return this.text; },
      set innerHTML(value) { this.html = value; this.firstChild = node('div'); },
      append(...items) { this.children.push(...items); },
      showModal() { this.open = true; },
      close() { this.open = false; this.onclose(); },
      remove() {},
      attachShadow() {
        return { querySelector(selector) {
          if (!nodes.has(selector)) nodes.set(selector, node(selector));
          return nodes.get(selector);
        } };
      },
    };
  }
  const context = vm.createContext({
    XP: { view: { L:zh=>zh, esc:String }, aiBrain: { getProvider:()=>null } },
    chrome: {
      runtime: { sendMessage: async () => ({ ok:true, jobs:[] }) },
      storage: { onChanged: { addListener:fn=>listeners.add(fn), removeListener:fn=>listeners.delete(fn) } },
    },
    document: { createElement:node, body:node('body') },
    navigator: { clipboard: { writeText:async text=>copied.push(text) } },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../src/content/scheduled-posts'),'utf8'),context);
  context.XP.scheduledPosts.open({ owner:'Demo', settings:{}, current:()=>true });
  await new Promise(resolve=>setImmediate(resolve));
  const ready = { owner:'demo', status:'ready', draftText:'Draft for review', when:Date.now() };
  for (const notify of listeners) notify({xguruScheduledPosts:{newValue:[ready,{...ready,owner:'Other'}]}},'local');
  const rows = nodes.get('section').children;
  assert.equal(rows.length,1);
  assert.match(rows[0].html,/待确认/);
  const [copy, link] = rows[0].firstChild.children[0].children;
  assert.deepEqual(copied,[]);
  assert.equal(link.href, 'https://x.com/compose/post');
  assert.equal(link.rel, 'noopener noreferrer');
  await copy.onclick();
  assert.deepEqual(copied,['Draft for review']);
  nodes.get('#close').onclick();
  assert.equal(listeners.size,0);
});
