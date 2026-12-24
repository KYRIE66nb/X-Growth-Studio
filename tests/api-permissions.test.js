'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { getPermissionTarget, mount } = require('../src/options/permissions.js');

test('custom API permissions accept only the saved HTTPS or HTTP loopback host', () => {
  const target = (url, provider = 'openai-compatible') => getPermissionTarget({ aiProvider: provider, aiBaseUrl: url });
  assert.deepEqual(target('https://custom.example:8443/v1'), {
    origin: 'https://custom.example:8443', pattern: 'https://custom.example:8443/*',
  });
  assert.equal(target('https://custom.example/v1', 'x-grok'), null);
  for (const url of ['http://localhost:11434/v1', 'http://127.0.0.1:8000/v1', 'http://[::1]:8000/v1']) {
    assert.ok(target(url), url);
  }
  for (const url of ['', 'bad URL', 'http://custom.example/v1', 'http://localhost.evil.test/v1',
    'http://192.168.1.1/v1', 'file:///tmp/api', 'https://user:secret@custom.example/v1', 'https://*.example/v1']) {
    assert.equal(target(url), null, url);
  }
});

function fixture(initialSettings, permissionResult = true) {
  let settings = initialSettings;
  let granted = false;
  let insideClick = false;
  const requests = [];
  const elements = new Map();
  const storageListeners = [];
  const document = {
    documentElement: {},
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        disabled: false, value: '', textContent: '', handlers: {},
        addEventListener(type, fn) { this.handlers[type] = fn; },
      });
      return elements.get(id);
    },
  };
  const chrome = {
    i18n: { getUILanguage: () => 'en' },
    storage: {
      local: { get: async (key) => {
        assert.equal(key, 'settings');
        return { settings };
      } },
      onChanged: { addListener: (fn) => storageListeners.push(fn) },
    },
    permissions: {
      contains: async () => granted,
      request(options) {
        assert.equal(insideClick, true, 'request must run immediately within the click gesture');
        requests.push(options);
        granted = permissionResult;
        return Promise.resolve(granted);
      },
      onAdded: { addListener() {} },
      onRemoved: { addListener() {} },
    },
  };
  return {
    document, chrome, requests,
    async click() {
      insideClick = true;
      const pending = document.getElementById('grant').handlers.click();
      insideClick = false;
      await pending;
    },
    async saveSettings(next) {
      settings = next;
      storageListeners.forEach((fn) => fn({ settings: { newValue: next } }, 'local'));
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test('options never request on load and ask only for the saved custom origin on click', async () => {
  const f = fixture({ aiProvider: 'openai-compatible', aiBaseUrl: 'https://api.custom.example/v1' });
  await mount(f.document, f.chrome);
  assert.deepEqual(f.requests, []);
  assert.equal(f.document.getElementById('grant').disabled, false);
  await f.click();
  assert.deepEqual(f.requests, [{ origins: ['https://api.custom.example/*'] }]);
  assert.equal(f.document.getElementById('grant').disabled, true);
  assert.match(f.document.getElementById('status').textContent, /Access allowed/);
});

test('options disable grants after saved settings switch away from a custom API', async () => {
  const f = fixture({ aiProvider: 'openai-compatible', aiBaseUrl: 'http://localhost:11434/v1' });
  await mount(f.document, f.chrome);
  await f.saveSettings({ aiProvider: 'x-grok', aiBaseUrl: 'http://localhost:11434/v1' });
  assert.equal(f.document.getElementById('grant').disabled, true);
  await f.click();
  assert.deepEqual(f.requests, []);
});

test('permission denial leaves the grant button available for a deliberate retry', async () => {
  const f = fixture({ aiProvider: 'openai-compatible', aiBaseUrl: 'https://api.custom.example/v1' }, false);
  await mount(f.document, f.chrome);
  await f.click();
  assert.equal(f.document.getElementById('grant').disabled, false);
  assert.match(f.document.getElementById('status').textContent, /not granted/);
});

test('manifest keeps custom HTTPS access optional and exposes the packaged options page', () => {
  const root = path.join(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.ok(manifest.optional_host_permissions.includes('https://*/*'));
  assert.ok(!manifest.host_permissions.includes('https://*/*'));
  assert.ok(!manifest.host_permissions.includes('<all_urls>'));
  assert.equal(manifest.options_ui.open_in_tab, true);
  assert.ok(fs.existsSync(path.join(root, manifest.options_ui.page)));
});

test('GLM validates a new key in the worker without writing settings or repeating a pending request', async () => {
  const f = fixture({ aiProvider: 'x-grok', xaiModel: 'demo' });
  const messages = [], writes = [];
  f.chrome.storage.local.set = async data => writes.push(data);
  let finish;
  f.chrome.runtime = { sendMessage(message) {
    messages.push(message);
    return new Promise(resolve => { finish = resolve; });
  } };
  await mount(f.document, f.chrome);
  const field = f.document.getElementById('glm-key');
  const save = f.document.getElementById('glm-save');
  const recheck = f.document.getElementById('glm-recheck');
  field.value = '   ';
  await save.handlers.click();
  assert.deepEqual(messages, []);
  field.value = ' mock-glm-key ';
  const pending = save.handlers.click();
  assert.equal(field.value, '');
  for (const control of [field, save, recheck]) assert.equal(control.disabled, true);
  await recheck.handlers.click();
  assert.deepEqual(messages, [{ type: 'xgs:glm-setup', key: 'mock-glm-key' }]);
  finish({ ok: true, model: 'mock-flash' });
  await pending;
  for (const control of [field, save, recheck]) assert.equal(control.disabled, false);
  assert.match(f.document.getElementById('glm-status').textContent, /mock-flash/);
  assert.deepEqual(writes, []);
  assert.deepEqual(f.requests, []);
});

test('GLM recheck requests only the saved key and lets the user retry after errors', async () => {
  const f = fixture({ aiProvider: 'glm' });
  const messages = [];
  f.chrome.runtime = { sendMessage: async message => {
    messages.push(message);
    if (messages.length === 1) return { ok: false, error: 'GLM HTTP 401' };
    throw new Error('private transport error');
  } };
  await mount(f.document, f.chrome);
  const recheck = f.document.getElementById('glm-recheck');
  const status = f.document.getElementById('glm-status');
  f.document.getElementById('glm-key').value = 'unsaved';
  await recheck.handlers.click();
  assert.match(status.textContent, /401/);
  await recheck.handlers.click();
  assert.ok(status.textContent);
  assert.doesNotMatch(status.textContent, /private|unsaved|401/);
  assert.equal(recheck.disabled, false);
  assert.equal(f.document.getElementById('glm-save').disabled, false);
  assert.deepEqual(messages, Array(2).fill({ type: 'xgs:glm-setup', reuse: true }));
});

test('Grok web never requests API permissions with previously saved API settings', async () => {
  const f = fixture({ aiProvider: 'grok-web', xaiModel: 'demo', aiBaseUrl: 'https://custom.example/v1' });
  await mount(f.document, f.chrome);
  assert.equal(f.document.getElementById('grant').disabled, true);
  assert.match(f.document.getElementById('status').textContent, /Grok/);
  await f.click();
  assert.deepEqual(f.requests, []);
});
