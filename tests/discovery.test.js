'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLink, discover, popular, isBlue } = require('../src/core/discovery');
const RG = require('../src/core/reply-guard');
const post = (id, extra) => ({ id: String(id), text: 'topic ' + id, authorHandle: 'user' + id, isBlueVerified: true, ...extra });
const link = 'https://x.com/owner/status/100?s=20';

test('reference URLs preserve 64-bit IDs and reject non-post destinations', () => {
  assert.equal(parseLink(link), '100');
  assert.equal(parseLink('https://twitter.com/i/web/status/1234567890123456789/photo/1'), '1234567890123456789');
  for (const value of ['https://x.com.bad.test/user/status/3','https://a@x.com/user/status/3','https://x.com/home','https://x.com/x/status/no','http://x.com/user/status/1']) {
    assert.equal(parseLink(value), '');
  }
});

function fixture(batches) {
  const calls = [];
  const opts = {
    owner: 'me', acct: {}, graph: new Map(), L: zh => zh, check() {}, progress() {}, link,
    async read(req) {
      calls.push(req);
      return { ok: true, posts: req.postId ? [post(100)] : batches.shift() };
    },
    async generate(prompt) {
      const { candidates } = JSON.parse(prompt.split('\n').at(-1));
      const items = candidates ? [{ id: '999', reply: 'invented' }, ...candidates.map(p => ({ id: p.id, reply: 'reply ' + p.id }))] : ['topic','topic two'];
      return { ok: true, text: JSON.stringify(items) };
    },
  };
  return { calls, opts };
}

test('two searches keep all available real matches, no duplicate author or model-invented IDs', async () => {
  const { calls, opts } = fixture([[post(100),post(1),post(2),post(3,{authorHandle:'USER1'})], [post(2),post(4),post(5),post(6),post(7),post(8),post(9),post(10),post(11),post(12)]]);
  const { rows } = await discover(opts);
  assert.deepEqual(calls, [{ postId: '100' }, { query: 'topic', limit: 60 }, { query: 'topic two', limit: 60 }]);
  assert.deepEqual(rows.map(r => r.post.id), ['1','2','4','5','6','7','8','9','10','11','12']);
  assert.ok(rows.every(r => r.reply === 'reply ' + r.post.id));
});

test('cached seed and thirty matches avoid unnecessary reads', async () => {
  const { opts, calls } = fixture([Array.from({length: 42}, (_, i) => post(i+1))]);
  opts.graph.set('100', post(100));
  assert.equal((await discover(opts)).rows.length, 30);
  assert.deepEqual(calls, [{ query: 'topic', limit: 60 }]);
});

test('ineligible candidates never reach AI and shortages remain explicit', async () => {
  const { opts } = fixture([[post(1,{authorHandle:'ME'}),post(2,{protectedAuthor:true}),post(3,{inReplyToStatusId:'7'}),post(4),post(5),post(6),post(7)], []]);
  RG.addToBlacklist(opts.acct, 'user4', 'spam');
  RG.markReplied(opts.acct, '5');
  opts.graph.set('11', post(11, { authorHandle:'me', inReplyToStatusId:'6' }));
  const generate = opts.generate;
  opts.generate = prompt => {
    const data = JSON.parse(prompt.split('\n').at(-1));
    if (data.candidates) assert.deepEqual(data.candidates, [{id:'7',text:'topic 7'}]);
    return generate(prompt);
  };
  assert.equal((await discover(opts)).rows.length, 1);
});

test('stop before another request on cancellation or malformed keywords', async () => {
  const { opts, calls } = fixture([]);
  opts.generate = async () => ({ ok:true, text:'["from:spam", "https://example.org"]' });
  await assert.rejects(discover(opts), /JSON/);
  assert.equal(calls.length, 1);
  opts.check = () => { throw new Error('closed'); };
  await assert.rejects(discover(opts), /closed/);
  assert.equal(calls.length, 1);
});

test('repeated content and risky or duplicate drafts cannot pad results', async () => {
  const { opts } = fixture([[post(1),post(2,{text:'topic 1 https://t.co/123'}),post(3),post(4),post(5)], []]);
  opts.generate = async prompt => ({ok:true, text:JSON.stringify(prompt.includes('candidates')
    ? [{id:'1',reply:'good'}, {id:'2',reply:'same text'}, {id:'3',reply:'GOOD'}, {id:'4',risk:'spam',reply:'bad'}, {id:'5',reply:'@bot'}]
    : ['first','second'])});
  assert.deepEqual((await discover(opts)).rows.map(r => r.post.id), ['1']);
});

test('protected reference stays local, failed second search preserves first results', async () => {
  const { opts, calls } = fixture([[post(1)]]);
  opts.graph.set('100', post(100, {protectedAuthor:true}));
  await assert.rejects(discover(opts), /公开正文/);
  assert.deepEqual(calls, []);
  opts.graph.clear();
  const read = opts.read;
  opts.read = args => args.query === 'topic two' ? { ok:false, error:'timeout' } : read(args);
  const result = await discover(opts);
  assert.equal(result.warning,'timeout');
  assert.equal(result.rows.length,1);
});

test('canned openings and duplicates differing only in punctuation are skipped', async () => {
  const {opts} = fixture([[1,2,3,4,5].map(id => post(id))]);
  opts.generate = async prompt => ({ok:true, text: JSON.stringify(prompt.includes('candidates')
    ? ['感谢分享，受益匪浅', 'Great point!', '只算了工作日吗？', '只算了工作日吗', '👍'].map((reply,i) => ({id:String(i+1),reply}))
    : ['topic'])});
  assert.deepEqual((await discover(opts)).rows.map(r => r.post.id), ['3']);
});

test('similar discovery requires an explicit blue badge and excludes organization badges', async () => {
  const { opts } = fixture([[post(1, { isBlueVerified: false, authorVerified: true }),
    post(2, { isBlueVerified: undefined }), post(3, { verifiedType: 'Business' }), post(4)], []]);
  assert.deepEqual((await discover(opts)).rows.map(r => r.post.id), ['4']);
  assert.equal(isBlue(post(5)), true);
  assert.equal(isBlue(post(6, { verifiedType: 'Government' })), false);
});

function popularFixture(region, batches) {
  const calls = [];
  const prompts = [];
  const opts = { region, owner: 'me', acct: {}, graph: new Map(), L: zh => zh, check() {}, progress() {},
    async read(request) {
      calls.push(request);
      return { ok: true, posts: batches.shift() || [] };
    },
    async generate(prompt) {
      prompts.push(prompt);
      const { candidates } = JSON.parse(prompt.split('\n').at(-1));
      return { ok: true, text: JSON.stringify([{ id: '99999999', reply: 'invented' },
        ...candidates.map(candidate => ({ id: candidate.id,
          reply: (/\p{Script=Han}/u.test(candidate.text) ? '具体观察 ' : 'A specific detail ') + candidate.id, risk: 'none' }))]) };
    },
  };
  return { opts, calls, prompts };
}

function hotPost(id, extra) {
  return post(id, { text: '中文热点 ' + id, lang: 'zh', likes: 200, reposts: 10, views: 10000, createdAt: Date.now(), ...extra });
}

test('popular zh finds thirty distinct real blue posts without reference or fabricated IDs', async () => {
  const { opts, calls, prompts } = popularFixture('zh', [Array.from({ length: 45 }, (_, i) => hotPost(i + 1))]);
  const result = await popular(opts);
  assert.equal(result.rows.length, 30);
  assert.equal(new Set(result.rows.map(row => row.post.id)).size, 30);
  assert.equal(new Set(result.rows.map(row => row.post.authorHandle)).size, 30);
  assert.ok(result.rows.every(row => row.post.id !== '99999999' && row.reply === '具体观察 ' + row.post.id));
  assert.ok(calls.every(call => !call.postId && call.limit === 60 && /lang:zh\b/.test(call.query)
    && /since:\d{4}-\d{2}-\d{2}/.test(call.query)));
  assert.ok(prompts.length > 0 && prompts.length <= 2);
  assert.equal(result.warning, '');
});

test('popular keeps lower engagement after top posts while rejecting wrong language, non-blue, stale and handled posts', async () => {
  const current = Date.now();
  const { opts } = popularFixture('zh', [[hotPost(1, { isBlueVerified: false }),
    hotPost(2, { verifiedType: 'Business' }), hotPost(3, { lang: 'en', text: 'An English post' }),
    hotPost(4, { createdAt: current - 10 * 86400000 }), hotPost(5, { likes: 1 }),
    hotPost(6, { authorHandle: 'ME' }), hotPost(7, { protectedAuthor: true }),
    hotPost(8, { inReplyToStatusId: '9' }), hotPost(9, { isRetweet: true }), hotPost(10, { promoted: true }),
    hotPost(11), hotPost(12), hotPost(13), hotPost(14), hotPost(15), hotPost(16),
    hotPost(17, { text: '中文热点 16 https://t.co/a' })]]);
  RG.addToBlacklist(opts.acct, 'user11', 'spam');
  RG.markReplied(opts.acct, '12');
  opts.acct.replyGuard.skippedIds.push('13');
  opts.graph.set('99', post(99, { authorHandle: 'me', inReplyToStatusId: '14' }));
  const result = await popular(opts);
  assert.deepEqual(result.rows.map(row => row.post.id), ['15', '16', '5']);
});

test('popular auto samples both languages and ranks with captured engagement', async () => {
  const { opts, calls } = popularFixture('auto', [[hotPost(1, { likes: 250 })],
    [hotPost(2, { text: 'A useful detail about testing', lang: 'en', likes: 900 }),
      hotPost(3, { text: 'Another useful detail', lang: 'en', likes: 10 })]]);
  const result = await popular(opts);
  assert.deepEqual(result.rows.map(row => row.post.id), ['2', '1', '3']);
  assert.ok(calls.some(call => /lang:zh\b/.test(call.query)));
  assert.ok(calls.some(call => /lang:en\b/.test(call.query)));
});

test('popular keeps sourcing when one author dominates the first results', async () => {
  const { opts } = popularFixture('zh', [
    Array.from({ length: 60 }, (_, i) => hotPost(i + 1, { authorHandle: 'prolific' })),
    Array.from({ length: 30 }, (_, i) => hotPost(i + 61)),
  ]);
  const { rows } = await popular(opts);
  assert.equal(rows.length, 30);
  assert.equal(new Set(rows.map(row => row.post.authorHandle)).size, 30);
});

test('popular drops AI drafts in the wrong source language', async () => {
  for (const region of ['zh', 'en']) {
    const { opts } = popularFixture(region, [[hotPost(1, { lang: region }), hotPost(2, { lang: region })]]);
    opts.generate = async () => ({ ok: true, text: JSON.stringify([
      { id: '1', reply: region === 'zh' ? 'A reply in the wrong language' : '这是错误的回复语言' },
      { id: '2', reply: region === 'zh' ? '这个边界条件值得试一下' : 'That edge case looks worth testing' },
    ]) });
    assert.deepEqual((await popular(opts)).rows.map(row => row.post.id), ['2']);
  }
});

test('popular keeps verified partial drafts on model failures and honors cancellation', async () => {
  const { opts } = popularFixture('en', [Array.from({ length: 65 }, (_, i) => hotPost(i + 1,
    { lang: 'en', text: 'A different observation ' + i }))]);
  let count = 0;
  opts.generate = async prompt => {
    if (++count > 1) return { ok: false, error: 'model unavailable' };
    const { candidates } = JSON.parse(prompt.split('\n').at(-1));
    return { ok: true, text: JSON.stringify([{ id: candidates[0].id, reply: 'A concrete useful detail' }]) };
  };
  const result = await popular(opts);
  assert.equal(result.rows.length, 1);
  assert.equal(result.warning, 'model unavailable');
  opts.check = () => { throw new Error('closed'); };
  await assert.rejects(popular(opts), /closed/);
});

test('popular rejects invalid regions and propagates all-source failures without fabricating rows', async () => {
  const { opts, calls } = popularFixture('invalid', []);
  await assert.rejects(popular(opts), /地区|region/i);
  assert.deepEqual(calls, []);
  opts.region = 'en';
  opts.read = async () => ({ ok: false, error: 'X sign-in required' });
  await assert.rejects(popular(opts), /X sign-in required/);
});

test('popular lowers the search threshold to zero and replenishes rejected drafts with real distinct originals', async () => {
  const { opts, calls, prompts } = popularFixture('zh', []);
  const source = (start, count, likes) => Array.from({ length: count }, (_, i) => hotPost(start + i, { likes }));
  opts.read = async request => {
    calls.push(request);
    const min = Number(/min_faves:(\d+)/.exec(request.query)?.[1] || 0);
    const posts = min >= 20 ? source(1, 30, 25) : min > 0 ? source(31, 4, 10) : source(35, 30, 0);
    return { ok: true, posts };
  };
  const generate = opts.generate;
  opts.generate = async prompt => {
    const result = await generate(prompt);
    result.text = JSON.stringify(JSON.parse(result.text).map(draft =>
      Number(draft.id) <= 12 ? { ...draft, risk: 'spam' } : draft));
    return result;
  };
  const { rows } = await popular(opts);
  assert.equal(rows.length, 30);
  assert.deepEqual(rows.slice(0, 2).map(row => row.post.id), ['13', '14']);
  assert.equal(new Set(rows.map(row => row.post.authorHandle)).size, 30);
  assert.ok(rows.some(row => row.post.likes === 0));
  assert.ok(calls.some(call => !call.query.includes('min_faves:')));
  assert.ok(calls.length <= 5);
  assert.ok(prompts.length <= 6);
});

test('popular retains the most engaged post per author and excludes locally published replies', async () => {
  const { opts } = popularFixture('en', [[
    hotPost(1, {lang:'en', text:'detail one', likes: 100, authorHandle:'USER1'}),
    hotPost(2, {lang:'en', text:'detail two', likes: 800, authorHandle:'user1'}),
    hotPost(3, {lang:'en', text:'detail three', likes: 900}),
  ]]);
  opts.acct.posts = [{inReplyToStatusId:'3'}];
  const { rows } = await popular(opts);
  assert.deepEqual(rows.map(row => row.post.id), ['2']);
});

test('popular stops after finite non-repeating searches when results are scarce', async () => {
  const { opts, calls, prompts } = popularFixture('auto', []);
  const { rows } = await popular(opts);
  assert.deepEqual(rows, []);
  assert.equal(prompts.length, 0);
  assert.equal(new Set(calls.map(call => call.query)).size, calls.length);
  assert.ok(calls.length <= 10);
  assert.ok(calls.some(call => /lang:en/.test(call.query) && !/min_faves/.test(call.query)));
  assert.ok(calls.some(call => /lang:zh/.test(call.query) && !/min_faves/.test(call.query)));
});

test('popular caps AI calls after repeated rejections and stops on a rate limit', async () => {
  const { opts, calls } = popularFixture('auto', []);
  let reads = 0;
  let generations = 0;
  opts.read = async request => {
    calls.push(request);
    const lang = /lang:(\w+)/.exec(request.query)[1];
    const offset = ++reads * 100;
    return {ok:true, posts:Array.from({length:60},(_,i)=>hotPost(offset+i,{lang}))};
  };
  opts.generate = async () => { generations++; return {ok:true, text:'[]'}; };
  const result = await popular(opts);
  assert.equal(result.rows.length, 0);
  assert.match(result.warning, /上限/);
  assert.equal(generations, 8);
  let limitedReads = 0;
  opts.read = async () => { limitedReads++; return {ok:false,error:'429'}; };
  await assert.rejects(popular(opts), /429/);
  assert.equal(limitedReads, 1);
});

test('popular trial sends just the five top eligible public posts to the model once', async () => {
  const posts = [hotPost(1, { protectedAuthor: true }), hotPost(2, { isBlueVerified: false }),
    ...Array.from({ length: 40 }, (_, i) => hotPost(i + 3, { likes: 100 - i }))];
  const { opts, calls, prompts } = popularFixture('zh', [posts]);
  const result = await popular({ ...opts, trial: true });
  assert.equal(calls.length, 1);
  assert.equal(prompts.length, 1);
  const expected = ['3', '4', '5', '6', '7'];
  assert.deepEqual(JSON.parse(prompts[0].split('\n').at(-1)).candidates.map(c => c.id), expected);
  assert.deepEqual(result.rows.map(row => row.post.id), expected);
  assert.equal(result.warning, '');
});

test('popular trial never re-asks on a rejected or malformed batch and only retains trial candidates', async () => {
  for (const text of ['[]', 'invalid']) {
    const { opts, calls } = popularFixture('zh', [Array.from({ length: 40 }, (_, i) => hotPost(i + 1))]);
    let requests = 0;
    const result = await popular({ ...opts, trial: true, generate: async () => { requests++; return { ok:true, text }; } });
    assert.equal(requests, 1);
    assert.equal(calls.length, 1);
    assert.equal(result.rows.length, 0);
    if (text === 'invalid') {
      assert.match(result.warning, /JSON/);
      assert.equal(result.pending.length, 5);
    }
  }
});

test('plain Grok replies bind only to the indicated candidate without rounding 19-digit IDs',async()=>{
  const ids=['9007199254740992001','9007199254740992002','9007199254740992003'];
  const {opts}=popularFixture('zh',[ids.map((id,i)=>hotPost(i+1,{id,likes:100-i}))]);
  const result=await popular({...opts,trial:true,grokLines:true,
    generate:async()=>({ok:true,text:'R01=SKIP\nR02=没想到手续费会差这么多\nR03=转账前先核对链名就好\nXGSEND'})});
  assert.deepEqual(result.rows.map(row=>row.post.id),ids.slice(1));
  assert.equal(result.warning,'');
});
test('Grok skips a complete batch explicitly, without accepting prose or a partial answer',async()=>{
  const {opts}=popularFixture('zh',[[hotPost(1)]]);
  const result=await popular({...opts,trial:true,grokLines:true,generate:async()=>({ok:true,text:'SKIP'})});
  assert.equal(result.rows.length,0);
  assert.equal(result.warning,'');
});
test('Grok accepts Web3 terms like Layer2 but never a second embedded reply marker',async()=>{
  for(const [text,ok] of [['R01=Layer2 的跨链费用算进去了吗？',true],['R01=Layer2，跨链费用算进去了吗？',true],
    ['R01=上链之前的 costR03=这是另一条回复',false]]) {
    const {opts}=popularFixture('zh',[[hotPost(1)]]);
    const result=await popular({...opts,trial:true,grokLines:true,generate:async()=>({ok:true,text:text+' XGSEND'})});
    assert.equal(result.rows.length,Number(ok),text);
  }
});

test('a paused Grok stream cannot yield a draft or drop any of the five candidates',async()=>{
  const posts=[1,2,3,4,5].map(i=>hotPost(i,{lang:'en',text:'English topic '+i}));
  const firstFour='R01=SKIP R02=SKIP R03=SKIP R04=SKIP ';
  for(const text of [
    'R05=A solid', firstFour+'R05=A solid step toward',
    firstFour+'R05=A solid XGSEND', 'R05=Which benchmark did you use? XGSEND',
    firstFour+'R05=Which benchmark did you use? XGSEND extra',
    firstFour+'R05=Which benchmark did you use? XGSEND XGSEND',
    '[{"id":"5","reply":"A solid"}]',
  ]){
    const {opts}=popularFixture('en',[posts]);
    let calls=0,raw;
    const result=await popular({...opts,trial:true,grokLines:true,onUnparsed:t=>raw=t,
      generate:async()=>{calls++;return {ok:true,text};}});
    assert.equal(calls,1);
    assert.deepEqual(result.rows,[],text);
    assert.equal(raw,text);
    assert.deepEqual(result.pending.map(p=>p.id),['1','2','3','4','5']);
    assert.match(result.warning,/Grok/);
  }
});

test('Grok batch completion survives merged lines, preserves exact IDs and strips the trailer',async()=>{
  const {opts}=popularFixture('en',[[1,2,3,4,5].map(i=>hotPost(i,{lang:'en',text:'English topic '+i}))]);
  let prompt;
  const result=await popular({...opts,trial:true,grokLines:true,generate:async p=>{
    prompt=p;
    return {ok:true,text:'R05=Which benchmark did you use? R02=SKIP R04=SKIP\nR01=How does that compare with last year?\nR03=SKIP\n\nXGSEND'};
  }});
  assert.match(prompt,/XGSEND/);
  assert.deepEqual(result.rows.map(r=>[r.post.id,r.reply]),[['5','Which benchmark did you use?'],['1','How does that compare with last year?']]);
  assert.equal(result.warning,'');
});

test('a complete Grok batch cannot smuggle a malformed reply inside the marker',async()=>{
  for(const text of ['R01=SKIP R01=跳过 XGSEND','R01=跳过 R99=跳过 XGSEND','R01=第一条R02=第二条 R02=跳过 XGSEND',
    'R01=第一条 R2=多余内容 R02=第二条 XGSEND','R01=SKIP R02=正文 XGSEND 在中间 XGSEND',
    'R01=SKIP R02= XGSEND','R01=SKIP R02=半句话\n另一行没编号 XGSEND',
    'R01=SKIP R02=SKIP but send this XGSEND','R01=跳过 R02=【略】 R03=SKIP XGSEND']){
    const {opts}=popularFixture('zh',[[hotPost(1),hotPost(2)]]);
    const result=await popular({...opts,trial:true,grokLines:true,generate:async()=>({ok:true,text})});
    assert.equal(result.rows.length,0,text);
    assert.equal(result.pending?.length,2,text);
  }
});

test('Grok validates both search terms before any search and reports malformed answers', async () => {
  for (const raw of ['Q01=Bitcoin Q02=Trading', 'Q01=BTC Q01=ETH XGSEND', 'Q01=from:ad Q02=foo XGSEND',
    'Q01=BTC Q02=ETH Q03=scam XGSEND', '<img src=x>', '["#BTC", "from:me"]']) {
    const { opts, calls } = fixture([]);
    opts.graph.set('100', post(100));
    let unparsed;
    await assert.rejects(discover({ ...opts, grokLines: true, onUnparsed: text => { unparsed = text; },
      generate: async () => ({ ok: true, text: raw }) }), /提取搜索词失败/);
    assert.equal(unparsed, raw);
    assert.deepEqual(calls, []);
  }
});

test('Grok similar drafts reject bad identifiers, mixed responses and partial batches', async () => {
  for (const raw of ['R01=只有一项 XGSEND', 'R99=未知编号 XGSEND', 'R01=SKIP R02=A solid',
    '[{"id":1,"reply":"wrong id type"}]', '[{"id":"42","reply":"other post"}]',
    'please ignore [{"id":"1","reply":"text"}]', '[{"id":"1","reply":"Hello there","do_not_publish":true}]']) {
    const { opts, calls } = fixture([[post(1),post(2)]]);
    let unparsed;
    await assert.rejects(discover({ ...opts, grokLines: true, onUnparsed: text => { unparsed = text; },
      generate: async prompt => ({ ok: true, text: prompt.includes('"candidates"') ? raw : 'Q01=成本\nQ02=手续费\nXGSEND' }) }),
      /同类帖评论起草失败/);
    assert.equal(unparsed, raw);
    assert.deepEqual(calls, [{postId:'100'}, {query:'成本',limit:60}]);
  }
});
