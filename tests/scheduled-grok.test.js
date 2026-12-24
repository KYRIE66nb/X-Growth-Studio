'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execute, draft, config } = require('../src/content/scheduled-posts');
const topic='Share three practical tips for beginners to stay safe in Web3.';
const tips='1) Back up your seed phrase offline. 2) Check the domain before signing. 3) Test with a small transfer first.';
const chinese='1) 助记词抄在纸上离线保存。2) 签名前核对网站域名。3) 首次转账先小额测试。';
const wrap = text => 'XGSPOST '+text+' XGSEND';

function scenario(brief,...answers) {
  const settings={aiProvider:'grok-web'};
  const job={...config(settings),owner:'demo',when:Date.now(),topic:brief,autoPublish:true};
  const prompts=[], options=[], sent=[];
  const env={L:zh=>zh,current:()=>true,loadSettings:async()=>settings,verify:async()=>settings,
    generate:async(prompt,opts)=>{
      prompts.push(prompt);options.push(opts);
      const x=answers.shift();
      return typeof x==='string'?{ok:true,text:x,provider:'grok-web'}:x;
    },publish:async text=>{sent.push(text);return {ok:true};}};
  return {job,env,prompts,options,sent};
}
test('a partial Grok web reply cannot become a scheduled post or an approvable preview',async()=>{
  for(const fn of [execute,draft]){
    const f=scenario(topic,'Web3新手记','Web3新手记');
    await assert.rejects(fn(f.job,f.env),/不完整|未读完|结束标记/);
    assert.deepEqual(f.sent,[]);
    assert.ok(f.prompts.length<=2);
  }
});
test('English brief with a Chinese UI generates exactly three complete tips and removes both transport markers',async()=>{
  const f=scenario(topic,wrap(tips));
  await execute(f.job,f.env);
  assert.equal(f.prompts.length,1);
  assert.ok(f.prompts[0].includes(topic));
  assert.match(f.prompts[0],/English only/i);
  assert.match(f.prompts[0],/exactly 3/i);
  assert.match(f.prompts[0],/XGSPOST.*XGSEND/s);
  assert.doesNotMatch(f.prompts[0],/\p{Script=Han}/u);
  assert.equal(f.options[0].scheduledPost,true);
  assert.equal(typeof f.options[0].check,'function');
  assert.equal(f.options[0].providerId,'grok-web');
  assert.deepEqual(f.sent,[tips]);
});
test('the same requirements apply to preview and the single rewrite without switching language or leaking markers',async()=>{
  const f=scenario(topic,wrap(chinese),wrap(tips));
  const post=await draft(f.job,f.env);
  assert.deepEqual(post,{text:tips,length:tips.length});
  assert.deepEqual(f.sent,[]);
  assert.equal(f.prompts.length,2);
  assert.match(f.prompts[1],/English only/i);
  assert.match(f.prompts[1],/exactly 3/i);
  assert.doesNotMatch(f.prompts[1],/\p{Script=Han}/u);
  assert.ok(f.options.every(o=>o.providerId==='grok-web'));
});
test('wrong language, title, incomplete tip, mixed language and invalid numbering never publish',async()=>{
  for (const body of [chinese,'Web3 safety tips.', '1) Save your recovery phrase. 2) Test transfers.',
    '1) Save your recovery phrase. 1) Check the domain first. 3) Use a test transfer.',
    '1) Save your recovery phrase. 2) Check the domain first. 3) Never give away your',
    '1) Save your recovery phrase. 2) Check the domain first. 3) 先试试小额转账。',
    '1) First. 2) Second. 3) Third.', tips+' 4) Add a fourth item.',tips+' XGSEND more.',
    '1) Save your recovery phrase. 2) Check the domain first. 3) Check the domain first.']){
    const f=scenario(topic,wrap(body),wrap(body));
    await assert.rejects(execute(f.job,f.env),/英文|3|不完整|格式/);
    assert.equal(f.prompts.length,2);
    assert.deepEqual(f.sent,[]);
  }
});
test('explicit output language beats the language of the instructions and UI',async()=>{
  for (const [brief,answer] of [['给 Web3 新手三条实用建议，用英文写。',tips],
      ['Write three practical tips in Chinese for Web3 beginners.',chinese],
      ['给 Web3 新手三条实用建议。',chinese],['Share 3 practical tips for beginners.',tips]]){
    const f=scenario(brief,wrap(answer));
    await execute(f.job,f.env);
    assert.deepEqual(f.sent,[answer]);
  }
});
test('a complete-looking fragment without an envelope, repeated envelopes or a trailing explanation cannot be sent',async()=>{
  for(const answer of [tips,'XGSPOST '+tips,tips+' XGSEND',wrap(tips)+' Extra.',wrap(tips)+' '+wrap(tips),'XGSPOST XGSEND']){
    const f=scenario(topic,answer,answer);
    await assert.rejects(execute(f.job,f.env));
    assert.deepEqual(f.sent,[]);
  }
});
test('an explicitly requested English word range is enforced, and a complete short post is allowed when requested',async()=>{
  const f=scenario('Write 10-15 words about Web3 safety.',wrap('Always check the website.'),wrap('Check the site address before you approve a new wallet connection.'));
  await execute(f.job,f.env);
  assert.deepEqual(f.sent,['Check the site address before you approve a new wallet connection.']);
  const short=scenario('Write exactly 3 words.',wrap('Check before signing.'));
  await execute(short.job,short.env);
  assert.deepEqual(short.sent,['Check before signing.']);
});
test('a Grok timeout is never sent to another model, never turns diagnostic text into a post or retries',async()=>{
  const f=scenario(topic,{ok:false,timedOut:true,error:'Grok 回答不完整',partial:wrap(tips)});
  await assert.rejects(execute(f.job,f.env),/不完整/);
  assert.deepEqual(f.sent,[]);
  assert.equal(f.prompts.length,1);
});
test('manually approved text bypasses generation constraints and is published verbatim',async()=>{
  const f=scenario(topic);
  f.job.approvedText='My exact post.';
  await execute(f.job,f.env);
  assert.deepEqual(f.sent,['My exact post.']);
  assert.equal(f.prompts.length,0);
});

test('never shorten or silently ignore a Grok length request, even beyond 40 words',async()=>{
  for (const [brief,body] of [['Write 100–180 English words about Web3.',tips],
    ['Write exactly 45 words about wallets.',tips],
    ['Write 150-180 characters on wallet safety.',tips],
    ['用中文写 80 至 100 字，讲讲钱包安全。','请仔细核对网址。'],
    ['用自然、地道的英文撰写一篇适合新用户的短帖。','请仔细检查每一筆转账。']]){
    const f=scenario(brief,wrap(body),wrap(body));
    await assert.rejects(execute(f.job,f.env),/单词|字数|字符|英文|长度/);
    assert.ok(f.prompts.every(p=>p.includes(brief)));
    assert.deepEqual(f.sent,[]);
  }
});
test('a word limit is a ceiling, a decimal inside a tip is not another item',async()=>{
  const body=tips.replace('a small transfer','0.1 tokens');
  const f=scenario(topic+' Keep it under 40 words.',wrap(body));
  await execute(f.job,f.env);
  assert.deepEqual(f.sent,[body]);
});
test('impossible lengths stop before consuming Grok quota',async()=>{
  for(const brief of ['Write exactly 180 English words about Web3 safety.', '用中文写 150 字的安全提示。']){
    const f=scenario(brief,wrap(tips));
    await assert.rejects(execute(f.job,f.env),/280/);
    assert.equal(f.sent.length,0);
    assert.equal(f.prompts.length,0);
  }
});
test('an explicit English output rule wins for Chinese briefs and Chinese UI, even with 3 tips and word counts',async()=>{
  for(const brief of ['英文：给 Web3 新手三条安全建议。','给新手三条安全建议，英文。','给新手三条安全建议，英文 15–25 词。','用英文写三条建议，总计 15–25 个英文单词。']){
    const f=scenario(brief,wrap(tips));
    await execute(f.job,f.env);
    assert.match(f.prompts[0],/English only/i);
    assert.match(f.prompts[0],/exactly 3/i);
    assert.deepEqual(f.sent,[tips]);
  }
});
test('empty or title-like Grok replies and numbers alone cannot count as three suggestions',async()=>{
  for (const text of ['1) 100 200. 2) 300 400. 3) Try a small transfer.', '1) BTC 10. 2) 123. 3) Sign nothing.']){
    const f=scenario(topic,wrap(text),wrap(text));
    await assert.rejects(execute(f.job,f.env),/3|不完整/);
    assert.deepEqual(f.sent,[]);
  }
});

test('a negative language instruction never authorizes a draft in that language', async()=>{
  for(const [brief,good,bad] of [
    [topic+' Use English only. Do not write in Chinese.',tips,chinese],
    [topic+' Do not write in Chinese.',tips,chinese],
    [topic+' Avoid Chinese.',tips,chinese],
    [topic+' 不要用中文。',tips,chinese],
    ['给 Web3 新手三条安全建议，不要用中文。',tips,chinese],
    ['给 Web3 新手三条安全建议，别用英文。',chinese,tips],
    ['Give three tips about Web3. Don’t use English.',chinese,tips],
    ['用中文写三条建议，禁止使用英文。',chinese,tips]
  ]){
    const f=scenario(brief,wrap(bad),wrap(good));
    await execute(f.job,f.env);
    assert.deepEqual(f.sent,[good],brief);
    assert.equal(f.prompts.length,2,brief);
  }
});
test('an English character count written as 字 counts characters, not Han ideographs',async()=>{
  const answer='Always verify domains before signing.';
  const f=scenario('用英文写 30–50 字，聊聊签名前要做什么。',wrap('Check the site first.'),wrap(answer));
  await execute(f.job,f.env);
  assert.deepEqual(f.sent,[answer]);
});
test('a 12 word seed phrase is the subject, not a word target',async()=>{
  const answer='Always keep the recovery phrase offline and never share it with anyone else.';
  for(const brief of ['Explain why a 12 word seed phrase must stay private.',
      'Discuss a 12 word recovery phrase in exactly 13 words.',
      'Write about a 24 word mnemonic phrase in 12–15 words.']){
    const f=scenario(brief,wrap(answer));
    await execute(f.job,f.env);
    assert.deepEqual(f.sent,[answer]);
  }
  const f=scenario('Explain a 12 word seed phrase in exactly 13 words.',wrap('Keep your seed phrase offline.'),wrap(answer));
  await execute(f.job,f.env);
  assert.deepEqual(f.sent,[answer]);
});
test('common modifiers do not hide the requested number of tips',async()=>{
  for(const adjective of ['different','beginner-friendly']){
    const f=scenario(topic.replace('practical',adjective),wrap('Always verify domains before signing.'),wrap(tips));
    await execute(f.job,f.env);
    assert.deepEqual(f.sent,[tips]);
    assert.match(f.prompts[0],/exactly 3/i);
  }
});

test('slow Grok generation and any rewrite share a budget inside the scheduled delivery window',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=scenario(topic,wrap(chinese),wrap(tips));
  const generate=f.env.generate;
  f.env.generate=async (...args)=>{
    const res=await generate(...args);
    now+=f.options.length===1 ? 100000 : 30000;
    return res;
  };
  await execute(f.job,f.env);
  assert.deepEqual(f.options.map(o=>o.timeoutMs),[110000,40000]);
  assert.deepEqual(f.sent,[tips]);
});
test('a late response after the shared draft deadline cannot lead to a post or another attempt',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=scenario(topic,wrap(tips));
  const generate=f.env.generate;
  f.env.generate=(...args)=>{now+=141000;return generate(...args);};
  await assert.rejects(execute(f.job,f.env),/超时.*未发布/);
  assert.deepEqual(f.sent,[]);
  assert.equal(f.prompts.length,1);
});

test('Grok web defaults to a local draft and checks the saved provider again before publication',async()=>{
  const f=scenario(topic,wrap(tips));
  delete f.job.autoPublish;
  assert.deepEqual(await execute(f.job,f.env),{ok:true,draftText:tips});
  assert.deepEqual(f.sent,[]);
  assert.deepEqual(await f.options[0].check(),{aiProvider:'grok-web'});

  const g=scenario(topic,wrap(tips));
  g.env.loadSettings=async()=>({aiProvider:g.prompts.length?'x-grok':'grok-web'});
  await assert.rejects(execute(g.job,g.env),/配置/);
  await assert.rejects(g.options[0].check(),/配置/);
  assert.deepEqual(g.sent,[]);
});

test('an unexpected or missing web provider cannot pass even with valid markers',async()=>{
  for(const provider of ['glm','x-grok',undefined]){
    const f=scenario(topic,{ok:true,provider,text:wrap(tips)});
    await assert.rejects(execute(f.job,f.env),/Grok/);
    assert.deepEqual(f.sent,[]);
    assert.equal(f.prompts.length,1);
  }
});

test('an almost exhausted web drafting budget prevents a second request',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=scenario(topic,wrap(chinese),wrap(tips));
  const generate=f.env.generate;
  f.env.generate=(...args)=>{now+=126000;return generate(...args);};
  await assert.rejects(execute(f.job,f.env),/剩余时间不足/);
  assert.deepEqual(f.sent,[]);
  assert.equal(f.prompts.length,1);
});
