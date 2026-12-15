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
function setup({hot, customReady, denyClipboard} = {}) {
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
    return {rows: [rows[0], rows[0], ...rows.slice(1)]};
  };
  const XP = {
    view: {L: (zh, en) => en, esc: String},
    discovery: {
      isBlue: p => p.isBlueVerified, LIMIT: 30, MAX_BATCHES: 8,
      discover: find('similar'), popular: find('popular'),
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/content/discovery.js'), 'utf8'), {
    window: {XP}, document, chrome: {runtime: {id: 'test'}},
    navigator: {clipboard: {writeText: async text => {
      if (denyClipboard) throw new Error('Unavailable');
      copies.push(text);
    }}},
  });
  XP.openDiscovery({owner: 'Demo', hot, customReady, isCurrent: () => true,
    generate: async (_, opts) => { calls.push(opts.providerId); return {ok:true}; },
    send: () => assert.fail('Opening and editing drafts must not publish'),
  });
  return {shadow, calls, copies, submit: () => shadow.querySelector('form').onsubmit({preventDefault(){}})};
}
test('Popular posts open with GLM and support individual edits, copy and source links', async () => {
  const {calls, copies, shadow, submit} = setup({hot: true});
  assert.deepEqual(calls, []);
  assert.doesNotMatch(shadow.innerHTML, /Grok|auto-comment|id="publish"/i);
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
