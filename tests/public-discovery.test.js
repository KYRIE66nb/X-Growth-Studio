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
function setup({hot, customReady, denyClipboard, send, grokReady, defaultProvider, warning, current = () => true} = {}) {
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
    discovery: {
      isBlue: p => p.isBlueVerified, LIMIT: 30, MAX_BATCHES: 8,
      discover: find('similar'), popular: find('popular'),
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/content/discovery.js'), 'utf8'), {
    window: {XP}, document, setTimeout:fn=>fn(), chrome: {runtime: {id: 'test'}},
    navigator: {clipboard: {writeText: async text => {
      if (denyClipboard) throw new Error('Unavailable');
      copies.push(text);
    }}},
  });
  XP.openDiscovery({owner: 'Demo', hot, customReady, grokReady, defaultProvider, isCurrent: current,
    generate: async (_, opts) => { calls.push(opts.providerId); return {ok:true}; },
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
