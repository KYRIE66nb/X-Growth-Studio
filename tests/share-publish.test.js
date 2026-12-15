'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Share = require('../src/content/share.js');

const FAST_TIMINGS = {
  textPasteTimeout: 60,
  textFallbackTimeout: 60,
  textInterval: 10,
  textStableMatches: 3,
  mediaTimeout: 120,
  settleBeforeSendMs: 5,
  buttonTimeout: 120,
  buttonInterval: 10,
  confirmTimeout: 120,
  confirmInterval: 10,
};

function createFakeEnv(options) {
  const opts = options || {};
  const openedUrls = [];
  const copiedClipboard = [];
  const state = {
    decoyFileChanges: 0,
    dialogFileChanges: 0,
    decoyClicks: 0,
    dialogClicks: 0,
    execCommands: [],
    lastUploadedFileName: null,
  };

  function makeEl(tag, attrs) {
    const attrMap = new Map(Object.entries(attrs || {}));
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      isConnected: true,
      hidden: false,
      disabled: false,
      textContent: '',
      children: [],
      parentNode: null,
      files: null,
      _role: attrMap.get('role') || '',
      _testId: attrMap.get('data-testid') || '',
      _type: attrMap.get('type') || '',
      _accept: attrMap.get('accept') || '',
      _href: attrMap.get('href') || '',
      _src: attrMap.get('src') || '',
      get href() { return this._href; },
      set href(v) { this._href = v; },
      get src() { return this._src; },
      set src(v) { this._src = v; },
      getAttribute(name) {
        if (name === 'role') return this._role || null;
        if (name === 'data-testid') return this._testId || null;
        if (name === 'type') return this._type || null;
        if (name === 'accept') return this._accept || null;
        if (name === 'href') return this._href || null;
        if (name === 'src') return this._src || null;
        return attrMap.has(name) ? attrMap.get(name) : null;
      },
      setAttribute(name, value) {
        const s = String(value);
        attrMap.set(name, s);
        if (name === 'role') this._role = s;
        if (name === 'data-testid') this._testId = s;
        if (name === 'href') this._href = s;
        if (name === 'src') this._src = s;
      },
      getClientRects() {
        return this.hidden || !this.isConnected ? [] : [{ width: 100, height: 32 }];
      },
      focus() {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        const list = listeners.get(ev.type) || [];
        for (const fn of list) fn(ev);
        return true;
      },
      click() {
        this.dispatchEvent({ type: 'click', target: this });
      },
      appendChild(child) {
        child.parentNode = this;
        child.isConnected = this.isConnected;
        this.children.push(child);
        return child;
      },
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
        }
        this.isConnected = false;
      },
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        let cur = this;
        while (cur) {
          if (parts.some((p) => matchesSelector(cur, p))) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (node) => {
          for (const child of node.children || []) {
            if (parts.some((p) => matchesChain(child, p))) out.push(child);
            walk(child);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  }

  function matchesSelector(el, sel) {
    const s = sel.trim();
    if (s === '[role="dialog"]') return el._role === 'dialog';
    if (s === 'main') return el.tagName === 'MAIN';
    if (s === 'article') return el.tagName === 'ARTICLE';
    if (s === 'a[data-testid="AppTabBar_Profile_Link"]') return el.tagName === 'A' && el._testId === 'AppTabBar_Profile_Link';
    if (s === '[data-testid="tweetText"]') return el._testId === 'tweetText';
    if (s === 'time[datetime]') return el.tagName === 'TIME' && !!el.getAttribute('datetime');
    if (s === 'div') return el.tagName === 'DIV';
    if (s === 'button') return el.tagName === 'BUTTON';
    if (s === '[data-testid="tweetTextarea_0"]') return el._testId === 'tweetTextarea_0';
    if (s === '[role="textbox"][contenteditable="true"]') {
      return el._role === 'textbox' && el.getAttribute('contenteditable') === 'true';
    }
    if (s === 'div[data-contents="true"]') {
      return el.tagName === 'DIV' && el.getAttribute('data-contents') === 'true';
    }
    if (s === '[data-testid="fileInput"]') return el._testId === 'fileInput';
    if (s === 'input[data-testid="fileInput"]') return el.tagName === 'INPUT' && el._testId === 'fileInput';
    if (s === 'input[type="file"][accept*="image"]') {
      return el.tagName === 'INPUT' && el._type === 'file' && String(el._accept || '').includes('image');
    }
    if (s === 'input[type="file"]') return el.tagName === 'INPUT' && el._type === 'file';
    if (s === '[data-testid="tweetButton"]') return el._testId === 'tweetButton';
    if (s === '[data-testid="tweetButtonInline"]') return el._testId === 'tweetButtonInline';
    if (s === '[data-testid="attachments"]') return el._testId === 'attachments';
    if (s === 'img[src^="blob:"]') return el.tagName === 'IMG' && String(el._src || '').startsWith('blob:');
    if (s === 'img') return el.tagName === 'IMG';
    if (s === 'video') return el.tagName === 'VIDEO';
    if (s === '[role="progressbar"]') return el._role === 'progressbar';
    if (s === '[role="alert"]') return el._role === 'alert';
    if (s === '[role="status"]') return el._role === 'status';
    if (s === '[data-testid="toast"]') return el._testId === 'toast';
    if (s === 'a[href*="/status/"]') return el.tagName === 'A' && String(el._href || '').includes('/status/');
    if (s === '[style*="blob:"]') return String(el.getAttribute('style') || '').includes('blob:');
    return false;
  }

  function matchesChain(el, chain) {
    const tokens = chain.split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    if (!matchesSelector(el, tokens[tokens.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (cur && !matchesSelector(cur, tokens[i])) cur = cur.parentNode;
      if (!cur) return false;
      cur = cur.parentNode;
    }
    return true;
  }

  const rootDoc = makeEl('document');
  rootDoc.ownerDocument = rootDoc;

  const mainEl = makeEl('main');
  const decoyInput = makeEl('input', { type: 'file', accept: 'image/*' });
  decoyInput.addEventListener('change', () => { state.decoyFileChanges += 1; });
  const decoyBtn = makeEl('button', { 'data-testid': 'tweetButtonInline' });
  decoyBtn.textContent = 'Post';
  decoyBtn.addEventListener('click', () => { state.decoyClicks += 1; });
  mainEl.appendChild(decoyInput);
  mainEl.appendChild(decoyBtn);
  rootDoc.appendChild(mainEl);

  let dialog = null;
  let editor = null;
  let dialogInput = null;
  let attachments = null;
  let sendBtn = null;

  if (!opts.noComposer) {
    dialog = makeEl('div', { role: 'dialog' });
    editor = makeEl('div', { 'data-testid': 'tweetTextarea_0', role: 'textbox', contenteditable: 'true' });
    if (opts.initialEditorText) editor.textContent = opts.initialEditorText;
    editor.addEventListener('paste', (ev) => {
      if (opts.rejectPaste) return;
      const text = ev.clipboardData.getData('text/plain');
      if (opts.rollbackPaste) {
        editor.textContent = text;
        setTimeout(() => { editor.textContent = ''; }, 0);
        return;
      }
      editor.textContent = text;
    });
    dialog.appendChild(editor);

    attachments = makeEl('div', { 'data-testid': 'attachments' });
    if (opts.initialAttachment) {
      attachments.appendChild(makeEl(opts.initialAttachment, { src: 'blob:existing' }));
    }
    dialog.appendChild(attachments);

    dialogInput = makeEl('input', { type: 'file', accept: 'image/*' });
    dialogInput.addEventListener('change', () => {
      state.dialogFileChanges += 1;
      const firstFile = dialogInput.files && dialogInput.files[0];
      state.lastUploadedFileName = firstFile ? firstFile.name : null;
      if (opts.uploadErrorToast) {
        const toast = makeEl('div', { 'data-testid': 'toast' });
        toast.textContent = opts.uploadErrorToast;
        rootDoc.appendChild(toast);
        return;
      }
      if (!opts.noAttachmentPreview) {
        if (opts.previewDelayMs) {
          setTimeout(() => {
            attachments.appendChild(makeEl('img', { src: 'blob:card-preview' }));
          }, opts.previewDelayMs);
        } else {
          attachments.appendChild(makeEl('img', { src: 'blob:card-preview' }));
        }
      }
    });
    dialog.appendChild(dialogInput);

    if (!opts.noDialogSendButton) {
      sendBtn = makeEl('button', { 'data-testid': 'tweetButton' });
      sendBtn.textContent = opts.sendButtonLabel || 'Post';
      if (opts.initiallyDisabled) sendBtn.disabled = true;
      if (opts.enableButtonAfterMs) {
        sendBtn.disabled = true;
        setTimeout(() => { sendBtn.disabled = false; }, opts.enableButtonAfterMs);
      }
      sendBtn.addEventListener('click', () => {
        state.dialogClicks += 1;
        if (typeof opts.onSendClick === 'function') {
          opts.onSendClick({ rootDoc, dialog, editor, sendBtn, makeEl });
        }
      });
      dialog.appendChild(sendBtn);
    }

    rootDoc.appendChild(dialog);
  }

  rootDoc.execCommand = (cmd, _ui, value) => {
    state.execCommands.push({ cmd, value });
    if (cmd !== 'insertText' || !editor || opts.rejectExecCommand) return false;
    editor.textContent = String(value || '');
    return true;
  };

  class FakeDataTransfer {
    constructor() {
      this._files = [];
      this._data = {};
      const self = this;
      this.items = {
        add(f) { self._files.push(f); },
      };
    }
    get files() { return this._files; }
    setData(k, v) { this._data[k] = v; }
    getData(k) { return this._data[k] || ''; }
  }

  class FakeClipboardEvent {
    constructor(type, init) {
      this.type = type;
      this.clipboardData = init && init.clipboardData;
    }
  }

  class FakeEvent {
    constructor(type, init) {
      this.type = type;
      this.bubbles = Boolean(init && init.bubbles);
    }
  }

  class FakeClipboardItem {
    constructor(data) { this.data = data; }
  }

  const prev = {
    document: global.document,
    window: global.window,
    navigator: global.navigator,
    DataTransfer: global.DataTransfer,
    ClipboardEvent: global.ClipboardEvent,
    Event: global.Event,
    ClipboardItem: global.ClipboardItem,
  };

  global.document = rootDoc;
  global.window = {
    open(url) { openedUrls.push(url); },
  };
  Object.defineProperty(global, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'node-test',
      clipboard: {
        async write(items) {
          if (opts.clipboardReject) throw new Error('clipboard denied');
          copiedClipboard.push(items);
        },
      },
    },
  });
  global.DataTransfer = FakeDataTransfer;
  global.ClipboardEvent = FakeClipboardEvent;
  global.Event = FakeEvent;
  global.ClipboardItem = FakeClipboardItem;

  const restore = () => {
    global.document = prev.document;
    global.window = prev.window;
    Object.defineProperty(global, 'navigator', { configurable: true, value: prev.navigator });
    global.DataTransfer = prev.DataTransfer;
    global.ClipboardEvent = prev.ClipboardEvent;
    global.Event = prev.Event;
    global.ClipboardItem = prev.ClipboardItem;
  };

  return {
    rootDoc,
    mainEl,
    dialog,
    editor,
    dialogInput,
    sendBtn,
    decoyBtn,
    decoyInput,
    state,
    openedUrls,
    copiedClipboard,
    makeEl,
    restore,
  };
}

test('share.js 底部按钮包含「保存到本地」「填入到 X」「一键 X 发布」及对应英文文案和样式规则', () => {
  const shareSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'content', 'share.js'), 'utf8');
  const saveIdx = shareSrc.indexOf("data-act=\"save\"");
  const fillIdx = shareSrc.indexOf("data-act=\"fill\"");
  const postIdx = shareSrc.indexOf("data-act=\"post\"");
  assert.ok(saveIdx > 0 && fillIdx > saveIdx && postIdx > fillIdx, '按钮顺序应为 保存到本地 -> 填入到 X -> 一键 X 发布');
  assert.ok(shareSrc.includes("L('填入到 X', 'Fill in X')"));
  assert.ok(shareSrc.includes("L('一键 X 发布', '1-Click Post')"));
  assert.ok(!shareSrc.includes("L('发布到 X', 'Post to X')"), '原「发布到 X」按钮文案应全部替换为「一键 X 发布」');
  assert.ok(shareSrc.includes('.b:not(.pri) .spin'));
  assert.ok(shareSrc.includes('.ft { flex-wrap: wrap; justify-content: flex-end; gap: 8px; }'));
});

test('postToX autoPublish=false（填入到 X）：严格使用弹窗内文件框，不误用外层文件框且不点击发帖按钮', async () => {
  const env = createFakeEnv();
  try {
    const blob = new Blob(['png'], { type: 'image/png' });
    const res = await Share.postToX(blob, '今日曝光 7.6万，继续冲！', {
      autoPublish: false,
      timings: FAST_TIMINGS,
    });
    assert.deepEqual(res, { ok: true });
    assert.equal(env.state.dialogFileChanges, 1);
    assert.equal(env.state.decoyFileChanges, 0);
    assert.equal(env.state.dialogClicks, 0);
    assert.equal(env.state.decoyClicks, 0);
    assert.ok(env.editor.textContent.includes('今日曝光 7.6万'));
  } finally {
    env.restore();
  }
});

test('postToX 处理 粘贴失败，自动降级 insertText 并稳定读回', async () => {
  const env = createFakeEnv({ rollbackPaste: true });
  try {
    const blob = new Blob(['png'], { type: 'image/png' });
    const res = await Share.postToX(blob, '粘贴被清空后由 insertText 兜底', {
      autoPublish: false,
      timings: FAST_TIMINGS,
    });
    assert.deepEqual(res, { ok: true });
    assert.equal(env.state.execCommands.length, 1);
    assert.equal(env.state.execCommands[0].cmd, 'insertText');
    assert.equal(env.editor.textContent, '粘贴被清空后由 insertText 兜底');
  } finally {
    env.restore();
  }
});

test('postToX 找不到发帖框时复制图片并打开发帖 intent 页', async () => {
  const env = createFakeEnv({ noComposer: true });
  try {
    const blob = new Blob(['png'], { type: 'image/png' });
    const res = await Share.postToX(blob, '兜底跳转测试文案', {
      autoPublish: true,
      timings: FAST_TIMINGS,
    });
    assert.equal(res.ok, false);
    assert.equal(res.intent, true);
    assert.equal(res.copied, true);
    assert.equal(res.autoPublish, true);
    assert.equal(env.copiedClipboard.length, 1);
    assert.equal(env.openedUrls.length, 1);
    assert.ok(env.openedUrls[0].startsWith('https://x.com/intent/post?text='));
  } finally {
    env.restore();
  }
});

test('postToX autoPublish=true（一键 X 发布）：等待弹窗按钮就绪、忽略外部按钮并凭中文成功提示确认发布', async () => {
  const stages = [];
  const env = createFakeEnv({
    enableButtonAfterMs: 35,
    onSendClick: ({ rootDoc, makeEl }) => {
      const toast = makeEl('div', { role: 'status' });
      toast.textContent = '你的帖子已发送';
      rootDoc.appendChild(toast);
    },
  });
  try {
    const blob = new Blob(['png'], { type: 'image/png' });
    const res = await Share.postToX(blob, '这波流量起来了，今日总曝光 7.6万', {
      autoPublish: true,
      timings: FAST_TIMINGS,
      onStatus: (s) => stages.push(s),
    });
    assert.equal(res.ok, true);
    assert.equal(res.published, true);
    assert.equal(env.state.dialogFileChanges, 1);
    assert.equal(env.state.decoyFileChanges, 0);
    assert.equal(env.state.dialogClicks, 1);
    assert.equal(env.state.decoyClicks, 0);
    assert.deepEqual(stages, ['waiting_publish_button', 'submitting']);
  } finally {
    env.restore();
  }
});

test('postToX autoPublish=true：同时出现编辑区清空与弹窗关闭两个弱信号时确认发布并捕获新帖子链接', async () => {
  const env = createFakeEnv({
    onSendClick: ({ rootDoc, dialog, editor, makeEl }) => {
      editor.textContent = '';
      dialog.remove();
      const article = makeEl('article');
      article.textContent = '这波流量起来了，单条最高 +733';
      const link = makeEl('a', { href: 'https://x.com/Example/status/1234567890' });
      article.appendChild(link);
      rootDoc.appendChild(article);
    },
  });
  try {
    const blob = new Blob(['png'], { type: 'image/png' });
    const res = await Share.postToX(blob, '这波流量起来了，单条最高 +733', {
      autoPublish: true,
      timings: FAST_TIMINGS,
    });
    assert.equal(res.ok, true);
    assert.equal(res.published, true);
    assert.equal(res.publicUrl, 'https://x.com/Example/status/1234567890');
  } finally {
    env.restore();
  }
});

test('postToX autoPublish=true 在文案、图片、按钮、占用草稿或取消异常时均在点击发布前停止', async () => {
  // 1. 文案未稳定写入
  {
    const env = createFakeEnv({ rejectPaste: true, rejectExecCommand: true });
    try {
      const res = await Share.postToX(new Blob(['png']), '失败文案', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.stage, 'text');
      assert.equal(env.state.dialogClicks, 0);
    } finally { env.restore(); }
  }

  // 2. 图片预览超时
  {
    const env = createFakeEnv({ noAttachmentPreview: true });
    try {
      const res = await Share.postToX(new Blob(['png']), '有文案但图片没预览', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.stage, 'media');
      assert.equal(res.reason, 'media_timeout');
      assert.equal(env.state.dialogClicks, 0);
    } finally { env.restore(); }
  }

  // 3. 图片上传错误提示
  {
    const env = createFakeEnv({ uploadErrorToast: 'Upload failed' });
    try {
      const res = await Share.postToX(new Blob(['png']), '上传报错', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.stage, 'media');
      assert.equal(res.reason, 'upload_failed');
      assert.equal(env.state.dialogClicks, 0);
    } finally { env.restore(); }
  }

  // 4. 弹窗内无发布按钮时不得点击外层诱饵按钮
  {
    const env = createFakeEnv({ noDialogSendButton: true });
    try {
      const res = await Share.postToX(new Blob(['png']), '缺弹窗按钮', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.stage, 'publish_button');
      assert.equal(res.reason, 'button_not_found');
      assert.equal(env.state.decoyClicks, 0);
    } finally { env.restore(); }
  }

  // 5. 发布按钮持续禁用
  {
    const env = createFakeEnv({ initiallyDisabled: true });
    try {
      const res = await Share.postToX(new Blob(['png']), '按钮禁用', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.stage, 'publish_button');
      assert.equal(res.reason, 'button_disabled');
      assert.equal(env.state.dialogClicks, 0);
    } finally { env.restore(); }
  }

  // 6. 发帖框已有未发送草稿时不覆盖、不误发
  {
    const env = createFakeEnv({ initialEditorText: '用户写到一半的草稿' });
    try {
      const res = await Share.postToX(new Blob(['png']), '新文案', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.blocked, true);
      assert.equal(res.reason, 'composer_occupied');
      assert.equal(env.editor.textContent, '用户写到一半的草稿');
      assert.equal(env.state.dialogClicks, 0);
    } finally { env.restore(); }
  }

  // 7. 用户关闭弹窗取消时在发帖前停止
  {
    const env = createFakeEnv({ previewDelayMs: 30 });
    try {
      let checks = 0;
      const res = await Share.postToX(new Blob(['png']), '中途取消', {
        autoPublish: true,
        timings: FAST_TIMINGS,
        isCancelled: () => ++checks >= 2,
      });
      assert.equal(res.ok, false);
      assert.equal(res.cancelled, true);
      assert.equal(env.state.dialogClicks, 0);
    } finally { env.restore(); }
  }
});

test('postToX autoPublish=true 识别失败 toast 并在仅单个弱信号超时时返回 needsCheck 而非误报成功', async () => {
  // 1. 失败 toast
  {
    const env = createFakeEnv({
      onSendClick: ({ rootDoc, makeEl }) => {
        const alert = makeEl('div', { role: 'alert' });
        alert.textContent = 'Something went wrong, please try again.';
        rootDoc.appendChild(alert);
      },
    });
    try {
      const res = await Share.postToX(new Blob(['png']), '失败提示测试', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.published, false);
      assert.equal(res.publishFailed, true);
      assert.ok(res.detail.includes('Something went wrong'));
    } finally { env.restore(); }
  }

  // 2. 仅编辑区清空（单弱信号）超时 -> needsCheck，不误报 published
  {
    const env = createFakeEnv({
      onSendClick: ({ editor }) => {
        editor.textContent = '';
      },
    });
    try {
      const res = await Share.postToX(new Blob(['png']), '单弱信号测试', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, false);
      assert.equal(res.published, false);
      assert.equal(res.needsCheck, true);
      assert.equal(res.composerClosed, false);
    } finally { env.restore(); }
  }
});

test('fillComposerText 支持纯填入与一键发布/一键回复（含内联回复框）', async () => {
  // 1. autoPublish=false 只填入不点发布
  {
    const env = createFakeEnv();
    try {
      const res = await Share.fillComposerText('纯填入草稿内容', { autoPublish: false, timings: FAST_TIMINGS });
      assert.deepEqual(res, { ok: true });
      assert.equal(env.state.dialogClicks, 0);
      assert.equal(env.editor.textContent, '纯填入草稿内容');
    } finally { env.restore(); }
  }

  // 2. autoPublish=true 发帖一键发布
  {
    const env = createFakeEnv({
      onSendClick: ({ rootDoc, makeEl, dialog }) => {
        dialog.connected = false;
        const t = makeEl('div', { 'data-testid': 'toast' });
        t.textContent = 'Your post was sent';
        rootDoc.appendChild(t);
      },
    });
    try {
      const res = await Share.fillComposerText('一键发布草稿', { autoPublish: true, timings: FAST_TIMINGS });
      assert.equal(res.ok, true);
      assert.equal(res.published, true);
      assert.equal(env.state.dialogClicks, 1);
    } finally { env.restore(); }
  }

  // 3. autoPublish=true 内联回复框（识别「回复」按钮并凭回复成功 toast 确认）
  {
    const env = createFakeEnv();
    try {
      const container = env.makeEl('div', { 'data-testid': 'cellInnerDiv' });
      const inlineEditor = env.makeEl('div', { 'data-testid': 'tweetTextarea_0' });
      inlineEditor.addEventListener('paste', (ev) => {
        inlineEditor.textContent = ev.clipboardData.getData('text/plain');
      });
      const inlineSend = env.makeEl('button', {});
      let inlineClicks = 0;
      inlineSend.textContent = '回复';
      inlineSend.addEventListener('click', () => {
        inlineClicks += 1;
        inlineEditor.textContent = '';
        const toast = env.makeEl('div', { 'data-testid': 'toast' });
        toast.textContent = '你的回复已发送';
        env.rootDoc.appendChild(toast);
      });
      container.appendChild(inlineEditor);
      container.appendChild(inlineSend);
      env.mainEl.appendChild(container);
      const res = await Share.fillComposerText('牛逼这词得还给你 😂', {
        replyToId: '401',
        inlineComposerEl: container,
        autoPublish: true,
        timings: FAST_TIMINGS,
      });
      assert.equal(res.ok, true);
      assert.equal(res.published, true);
      assert.equal(inlineClicks, 1);
    } finally { env.restore(); }
  }
});

function strictFill(beforeSubmit=async()=>true) {
  return Share.fillComposerText('Only this draft', {strict:true, autoPublish:true, beforeSubmit, timings:FAST_TIMINGS});
}
function addNotice(doc,makeEl,message) {
  const toast=makeEl('div',{'data-testid':'toast'});
  toast.textContent=message;
  doc.appendChild(toast);
}
test('strict: missing editor never opens intent; an existing draft, attachment or incomplete paste is never replaced',async()=>{
  for(const options of [{noComposer:true},{initialEditorText:'Existing draft'},{initialEditorText:'Only this draft'},{initialAttachment:'img'},{initialAttachment:'video'},{rejectPaste:true}]){
    const env=createFakeEnv(options);
    try {
      const result=await strictFill();
      assert.equal(result.ok,false);
      assert.equal(env.state.dialogClicks,0);
      assert.equal(env.openedUrls.length,0);
      assert.deepEqual(env.state.execCommands,[]);
      if(options.initialEditorText)assert.equal(env.editor.textContent,options.initialEditorText);
    } finally {env.restore();}
  }
});
test('strict: submission requires explicit confirmation and unchanged text and button after the asynchronous check',async()=>{
  for(const mode of ['decline','throw','missing','changed','disabled','detached']){
    const env=createFakeEnv();
    try {
      let called=0;
      const result=await strictFill(mode==='missing'?null:async()=>{
        called++;
        if(mode==='throw') throw Error('Cancelled');
        if(mode==='changed') env.editor.textContent+=' Additional text';
        if(mode==='disabled') env.sendBtn.disabled=true;
        if(mode==='detached') env.editor.remove();
        return mode!=='decline';
      });
      assert.equal(result.ok,false);
      assert.equal(called,mode==='missing'?0:1);
      assert.equal(env.state.dialogClicks,0);
      assert.equal(env.openedUrls.length,0);
    } finally {env.restore();}
  }
});
test('strict: only a fresh strong confirmation is accepted, not an old toast or a closed empty composer',async()=>{
  for(const mode of ['old','closed','unrelated','success','failure']){
    const env=createFakeEnv({onSendClick:({rootDoc,makeEl,editor,dialog})=>{
      editor.textContent='';
      dialog.remove();
      if(mode==='success') addNotice(rootDoc,makeEl,'Your post was sent');
      if(mode==='unrelated') addNotice(rootDoc,makeEl,'消息已发送');
      if(mode==='failure') addNotice(rootDoc,makeEl,'Post failed');
    }});
    try {
      if(mode==='old') addNotice(env.rootDoc,env.makeEl,'Your post was sent');
      let count=0;
      const result=await strictFill(async()=>{count++;return true;});
      assert.equal(count,1);
      assert.equal(env.state.dialogClicks,1);
      assert.equal(env.state.decoyClicks,0);
      assert.equal(result.ok,mode==='success',mode);
      if(mode==='success') assert.equal(result.published,true);
      else if(mode==='failure') assert.equal(result.stage,'confirm');
      else assert.equal(result.needsCheck,true,mode);
    } finally {env.restore();}
  }
});

test('strict: a receipt URL must identify a new own post with the full matching text',async()=>{
  for(const mode of ['other','prefix','unrelatedLink','ok']){
    const env=createFakeEnv({onSendClick:({rootDoc,makeEl})=>{
      const card=makeEl('article');
      const author=mode==='other'?'Other':'Example';
      const link=makeEl('a',{href:'https://x.com/'+author+'/status/123'});
      if(mode!=='unrelatedLink') link.appendChild(makeEl('time',{datetime:'2026-01-15T11:30:00Z'}));
      card.appendChild(link);
      const body=makeEl('div',{'data-testid':'tweetText'});
      body.textContent=mode==='prefix'?'Only this draft with an unrelated ending':'Only this draft';
      card.appendChild(body);
      rootDoc.appendChild(card);
    }});
    try {
      env.rootDoc.appendChild(env.makeEl('a',{'data-testid':'AppTabBar_Profile_Link',href:'/Example'}));
      const result=await strictFill();
      assert.equal(result.ok,mode==='ok',mode);
      if (mode==='ok')assert.equal(result.publicUrl,'https://x.com/Example/status/123');
      else assert.equal(result.needsCheck,true);
      assert.equal(env.state.dialogClicks,1);
    } finally {env.restore();}
  }
});
