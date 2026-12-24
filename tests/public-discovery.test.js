const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Only the DOM surface used by the dialog. No browser, API keys or network needed.
function element() {
  const parts = new Map();
  return {
    value: '', children: [], querySelector(key) {
      if (!parts.has(key)) parts.set(key, element());
      return parts.get(key);
    },
    append(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
    showModal() { this.open = true; },
    close() { this.open = false; this.onclose(); },
    remove() {}, select() { this.selected = true; }, focus() {},
  };
}
function setup({hot, customReady, denyClipboard, send, grokReady, defaultProvider, warning, current = () => true, read, generate} = {}) {
  const shadow = element();
  const document = {
    createElement: () => ({ ...element(), attachShadow: () => shadow }),
    body: element(),
  };
  const calls = [], copies = [];
  const rows = Array.from({length: 35}, (_, i) => ({
    post: { id: String(i + 10), text: 'Example', isBlueVerified: true, authorHandle: 'demo' + i },
    reply: 'Draft ' + i,
  }));
  const find = mode => async opts => {
    opts.check();
    await opts.generate('Example');
    calls.push(mode);
    return {rows: [rows[0], rows[0], ...rows.slice(1)], warning};
  };
  const XP = {
    view: {L: (zh, en) => en, esc: String},
    discovery: read ? require('../src/core/discovery') : {
      isBlue: p => p.isBlueVerified, LIMIT: 30, MAX_BATCHES: 8,
      discover: find('similar'), popular: find('popular'),
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/content/discovery.js'), 'utf8'), {
    window: {XP}, document, setTimeout:fn=>fn(), chrome: {runtime: {id: 'test', sendMessage: read}},
    navigator: {clipboard: {writeText: async text => {
      if (denyClipboard) throw new Error('Unavailable');
      copies.push(text);
    }}},
  });
  XP.openDiscovery({owner: 'Demo', acct: {}, hot, customReady, grokReady, defaultProvider, isCurrent: current,
    generate: generate || (async (_, opts) => { calls.push(opts.providerId); return {ok:true}; }),
    send,
  });
  return {shadow, calls, copies, submit: () => shadow.querySelector('form').onsubmit({preventDefault(){}})};
}
test('Popular posts open with GLM and support individual edits, copy and source links', async () => {
  const {calls, copies, shadow, submit} = setup({hot: true});
  assert.deepEqual(calls, []);
  assert.match(shadow.innerHTML, /x-grok/);
  await submit();
  assert.deepEqual(calls, ['glm', 'popular']);
  const cards = shadow.querySelector('#results').children;
  assert.equal(cards.length, 30);
  assert.match(cards[1].innerHTML, /https:\/\/x.com\/demo1\/status\/11/);
  const field = cards[0].querySelector('textarea');
  const copy = cards[0].querySelector('button');
  field.value = '   ';
  field.oninput();
  assert.equal(copy.disabled, true);
  field.value = 'Edited draft';
  field.oninput();
  await copy.onclick();
  assert.deepEqual(copies, ['Edited draft']);
});
test('Similar posts require a configured custom API and allow manual copy on denial', async () => {
  const {shadow, calls, copies, submit} = setup({customReady:true, denyClipboard:true});
  const engine = shadow.querySelector('#engine');
  engine.value = 'openai-compatible';
  engine.onchange();
  await submit();
  assert.deepEqual(calls, ['openai-compatible', 'similar']);
  const row = shadow.querySelector('#results').children[0];
  await row.querySelector('button').onclick();
  assert.equal(row.querySelector('textarea').selected, true);
  assert.deepEqual(copies, []);
  const disabled = setup();
  const custom = disabled.shadow.querySelector('#engine');
  custom.value = 'openai-compatible';
  custom.onchange();
  await disabled.submit();
  assert.deepEqual(disabled.calls, []);
});

function confirmRun(shadow) {
  const ack = shadow.querySelector('#consent');
  ack.checked = true;
  ack.onchange();
  return shadow.querySelector('#confirm').onclick();
}
test('A preview and cancelled auto run never send. Each confirmed run stops at 30 unique posts', async () => {
  const sent = [];
  const {shadow, submit} = setup({hot:true,send: async (post, text, canSend) => {
    assert.ok(canSend());
    sent.push(post.id);
    return {ok:true};
  }});
  await submit();
  const auto = shadow.querySelector('#auto');
  auto.onclick();
  await shadow.querySelector('#confirm').onclick();
  shadow.querySelector('#cancel').onclick();
  assert.deepEqual(sent, []);
  auto.onclick();
  await confirmRun(shadow);
  assert.equal(sent.length, 30);
  assert.equal(new Set(sent).size, 30);
  await confirmRun(shadow);
  assert.equal(sent.length, 30);
  assert.equal(shadow.querySelector('#publish').disabled, true);
});
test('Batch confirmation uses only selected edits and stops on request', async () => {
  const sent = [];
  const {shadow, submit} = setup({send: async (post, text, canSend) => {
    sent.push([post.id, text]);
    shadow.querySelector('#stop').onclick();
    assert.equal(canSend(),false);
    return {ok:true};
  }});
  await submit();
  const rows = shadow.querySelector('#results').children;
  assert.equal(shadow.querySelector('#publish').disabled,true);
  for (const row of rows.slice(1,3)) {
    const box = row.querySelector('input');
    box.checked = true;
    box.onchange();
  }
  rows[1].querySelector('textarea').value='Edited reply';
  shadow.querySelector('#publish').onclick();
  assert.deepEqual(sent, []);
  await confirmRun(shadow);
  assert.deepEqual(sent, [['11','Edited reply']]);
  assert.equal(rows[1].querySelector('input').disabled,true);
  assert.equal(rows[2].querySelector('input').disabled,false);
});
test('Auto runs halt on an error or partial discovery results', async () => {
  for(const warning of ['partial','']) {
    const sent = [];
    const {shadow} = setup({hot:true, warning, send:async post => {
      sent.push(post.id);
      return {ok:false,error:'rate limited'};
    }});
    shadow.querySelector('#auto').onclick();
    await confirmRun(shadow);
    assert.deepEqual(sent,warning ? [] : ['10']);
  }
});
test('Account switches between staging and confirmation invalidate a batch', async () => {
  let same=true;
  const sent = [];
  const {shadow,submit} = setup({current:()=>same, send:async post=>{sent.push(post.id);return {ok:true}}});
  await submit();
  const box=shadow.querySelector('#results').children[0].querySelector('input');
  box.checked=true;
  box.onchange();
  shadow.querySelector('#publish').onclick();
  same=false;
  await confirmRun(shadow);
  assert.deepEqual(sent,[]);
});
test('Grok requires the configured provider before generation',async()=>{
  for(const grokReady of [false,true]) {
    const {shadow,calls,submit}=setup({grokReady, defaultProvider:'x-grok'});
    const engine=shadow.querySelector('#engine');
    assert.equal(engine.value,'x-grok');
    await submit();
    assert.deepEqual(calls,grokReady?['x-grok','similar']:[]);
  }
});
test('Closing a pending discovery prevents a later auto-publish',async()=>{
  const sent=[];
  const {shadow}=setup({hot:true,send:async post=>{sent.push(post.id);return {ok:true}}});
  shadow.querySelector('#auto').onclick();
  const task=confirmRun(shadow);
  shadow.querySelector('#close').onclick();
  await task;
  assert.deepEqual(sent,[]);
});

function grokDialog({ hot = true, generate, posts = 30 } = {}) {
  const requests = [], reads = [], sent = [];
  const source = Array.from({length:posts}, (_, i) => ({
    id: String(9007199254740992001n + BigInt(i)), text:'Topic ' + i, authorHandle:'user' + i,
    isBlueVerified:true, lang:'en', createdAt: Date.now(), likes:100 - i,
  }));
  const ui = setup({ hot, defaultProvider:'grok-web', grokReady:false,
    read: async request => {
      reads.push(request);
      return { ok:true, posts:request.postId ? [{id:'88',text:'Reference'}] : source };
    },
    generate: async (prompt, options) => {
      const { candidates } = JSON.parse(prompt.split('\n').at(-1));
      requests.push({prompt, options, candidates});
      return generate(candidates, requests.length);
    },
    send: async (post,text) => { sent.push([post.id,text]); return {ok:true}; },
  });
  const get = key => ui.shadow.querySelector(key);
  get('form').querySelector('input').value = 'https://x.com/user/status/88';
  get('#region').value = 'en';
  return {...ui, get, requests, reads, sent, cards: () => get('#results').children};
}

function numbered(candidates) {
  const lines = candidates.map(c => c.ref + '=What changed in topic ' + c.text.split(' ').at(-1) + '?');
  return {ok:true, text:lines.join(' ') + ' XGSEND'};
}

test('Grok web uses 120 seconds and complete references for search terms and similar post batches', async () => {
  const ui = grokDialog({hot:false,posts:2,generate:candidates => ({ok:true,text:candidates
    ? 'R02=Which benchmark did you use? R01=SKIP XGSEND' : 'Q01=Fees Q02=Costs XGSEND'})});
  assert.equal(ui.get('#trial-drafts').hidden, true);
  await ui.submit();
  assert.deepEqual(ui.reads.map(r => r.query), [undefined,'Fees','Costs']);
  assert.equal(ui.requests.length, 2);
  for (const { options } of ui.requests) {
    assert.equal(options.providerId,'grok-web');
    assert.equal(options.replyBatch,true);
    assert.equal(options.timeoutMs,120000);
    assert.equal(typeof options.check,'function');
  }
  assert.match(ui.requests[0].prompt, /Q01=.*Q02=.*XGSEND/);
  assert.deepEqual(ui.requests[1].candidates.map(c=>c.ref), ['R01','R02']);
  assert.equal(ui.cards().length, 1);
  assert.match(ui.cards()[0].innerHTML, /status\/9007199254740992002/);
  await ui.cards()[0].querySelector('button').onclick();
  assert.deepEqual(ui.copies, ['Which benchmark did you use?']);
  assert.deepEqual(ui.sent, []);
});

test('Grok web trial calls once, leaves drafts unchecked and cannot replace edits', async () => {
  const ui = grokDialog({generate:numbered});
  const trial = ui.get('#trial-drafts');
  assert.equal(trial.hidden, false);
  const first = trial.onclick();
  await trial.onclick();
  await first;
  assert.equal(ui.cards().length, 5);
  assert.equal(ui.requests[0].candidates.length, 5);
  assert.equal(ui.requests[0].options.trial, true);
  assert.ok(ui.cards().every(c => !c.querySelector('input').checked && c.querySelector('textarea').value));
  ui.cards()[0].querySelector('textarea').value = 'Edited draft';
  await trial.onclick();
  assert.equal(ui.requests.length, 1);
  assert.equal(ui.cards()[0].querySelector('textarea').value, 'Edited draft');
  assert.equal(ui.get('#publish').disabled, true);
  assert.deepEqual(ui.sent, []);
  for (const defaultProvider of ['glm','x-grok','openai-compatible']) {
    const { shadow } = setup({ hot:true, defaultProvider, grokReady:true, customReady:true });
    assert.equal(shadow.querySelector('#trial-drafts').hidden, true);
  }
});

test('incomplete second Grok batch halts a confirmed run and retries only blank drafts without posting', async () => {
  const ui = grokDialog({ generate:(candidates,n) => n === 2 ? {ok:true,text:'R01=A solid'} : numbered(candidates) });
  ui.get('#auto').onclick();
  await ui.get('#confirm').onclick();
  assert.equal(ui.requests.length, 0);
  await confirmRun(ui.shadow);
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.cards().length, 30);
  assert.equal(ui.cards().filter(c => c.querySelector('textarea').value).length, 15);
  assert.equal(ui.get('#raw-answer').textContent, 'R01=A solid');
  assert.match(ui.get('#notice').textContent, /cancelled/);
  assert.deepEqual(ui.sent, []);
  const manual = ui.cards()[15].querySelector('textarea');
  manual.value = 'Manual reply';
  manual.oninput();
  await ui.get('#retry-drafts').onclick();
  assert.equal(ui.reads.length, 1);
  assert.equal(ui.requests.length, 3);
  assert.equal(ui.requests[2].candidates.length, 14);
  assert.equal(ui.requests[2].options.replyBatch, true);
  assert.equal(ui.requests[2].options.timeoutMs, 120000);
  assert.equal(ui.get('#retry-drafts').hidden, true);
  assert.equal(manual.value, 'Manual reply');
  assert.ok(ui.cards().every(c => !c.querySelector('input').checked && c.querySelector('textarea').value));
  await ui.cards()[16].querySelector('button').onclick();
  assert.deepEqual(ui.copies, ['What changed in topic 16?']);
  assert.deepEqual(ui.sent, []);
});

test('Grok stalled output is local plain text only and clears on region change without another provider call', async () => {
  const partial = '<img src=x>R01=Longer';
  for (const hot of [true, false]) {
    const ui = grokDialog({hot, generate:() => ({ok:false, partial, timedOut:true, error:'Grok incomplete'})});
    if (hot) await ui.get('#trial-drafts').onclick();
    else await ui.submit();
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.requests[0].options.providerId, 'grok-web');
    assert.equal(ui.cards().length, hot ? 5 : 0);
    assert.ok(ui.cards().every(c => !c.querySelector('textarea').value && c.querySelector('button').disabled));
    assert.equal(ui.get('#raw-answer').textContent, partial);
    assert.equal(ui.get('#raw-answer').innerHTML, undefined);
    assert.equal(ui.get('#raw-panel').hidden, false);
    ui.get('#region').onchange();
    assert.equal(ui.get('#raw-panel').hidden, true);
    assert.equal(ui.get('#raw-answer').textContent, '');
    assert.deepEqual(ui.sent, []);
  }
});

test('stopping an active Grok request invalidates its check and prevents later batches or sends', async () => {
  const ui = grokDialog({generate:candidates => {
    ui.get('#stop').onclick();
    return numbered(candidates);
  }});
  ui.get('#auto').onclick();
  await confirmRun(ui.shadow);
  assert.equal(ui.requests.length, 1);
  assert.throws(ui.requests[0].options.check, /Stopped/);
  assert.equal(ui.cards().length, 0);
  assert.deepEqual(ui.sent, []);
});

test('existing API paths keep JSON payloads, original options and preview-only behavior', async () => {
  for (const defaultProvider of ['glm','x-grok','openai-compatible']) {
    const requests = [], sent = [];
    const {shadow,submit} = setup({hot:true,defaultProvider,customReady:true,grokReady:true,
      read: async () => ({ok:true,posts:[{id:'42', authorHandle:'demo42', isBlueVerified:true, text:'Topic 42',
        createdAt:Date.now(), lang:'en', likes:450}]}),
      generate: async (prompt,options) => {
        requests.push({prompt,options:{...options}});
        return {ok:true,text:'[{"id":"42","reply":"A specific detail"}]'};
      },
      send: async post => { sent.push(post.id); return {ok:true}; },
    });
    shadow.querySelector('#region').value = 'en';
    await submit();
    assert.equal(requests.length,1);
    assert.doesNotMatch(requests[0].prompt,/XGSEND|R01=/);
    assert.deepEqual(JSON.parse(requests[0].prompt.split('\n').at(-1)).candidates,[{id:'42',text:'Topic 42'}]);
    assert.deepEqual(requests[0].options,defaultProvider === 'openai-compatible'
      ? {providerId:defaultProvider,threadDraft:true} : {providerId:defaultProvider,timeoutMs:55000});
    assert.equal(shadow.querySelector('#results').children[0].querySelector('textarea').value,'A specific detail');
    assert.deepEqual(sent,[]);
  }
});

test('a complete Grok web run requires fresh consent and posts once per verified author', async () => {
  const ui = grokDialog({generate:numbered});
  ui.get('#auto').onclick();
  await ui.get('#confirm').onclick();
  assert.deepEqual(ui.sent, []);
  assert.deepEqual(ui.requests, []);
  await confirmRun(ui.shadow);
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.sent.length, 30);
  assert.equal(new Set(ui.sent.map(([id]) => id)).size, 30);
  assert.deepEqual(ui.sent[0], ['9007199254740992001','What changed in topic 0?']);
  await confirmRun(ui.shadow);
  assert.equal(ui.sent.length, 30);
});
