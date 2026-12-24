'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const AB = require('../src/core/ai-brain.js');
const RG = require('../src/core/reply-guard.js');
const S = require('../src/core/store.js');
const V = require('../src/content/view.js');

const ROOT = path.join(__dirname, '..');

test('ai-brain.js 统一封装三端 AI 大脑路由并支持扩展新引擎及错误归一化', async () => {
  const providers = AB.listProviders();
  assert.ok(providers.some((p) => p.id === 'x-grok'));
  assert.ok(providers.some((p) => p.id === 'glm'));
  assert.ok(providers.some((p) => p.id === 'openai-compatible'));

  assert.equal(AB.resolveProviderId({ aiProvider: 'glm' }), 'glm');
  assert.equal(AB.resolveProviderId({ aiProvider: 'openai-compatible' }), 'openai-compatible');
  assert.equal(AB.resolveProviderId({ aiProvider: 'unknown-xyz' }), 'glm');
  assert.equal(AB.isProviderReady({ aiProvider: 'x-grok' }), false);
  assert.equal(AB.getProvider('xguru-pro'), null);
  assert.equal(AB.isProviderReady({ aiProvider: 'glm' }), true);
  assert.equal(AB.isProviderReady({ aiProvider: 'openai-compatible', aiBaseUrl: '' }), false);
  assert.equal(AB.isProviderReady({ aiProvider: 'openai-compatible', aiBaseUrl: 'https://api.deepseek.com/v1', aiModel:'fixture' }), true);

  let currentSettings = { aiProvider: 'x-grok' };
  const calls = [];
  const brain = AB.createBrain({
    getSettings: () => currentSettings,
    loadAiKey: async () => 'fixture',
    sendRuntimeMessage: async (msg) => {
      calls.push(msg);
      if (msg.type === 'xguru:glm-generate') return { ok: false, error: 'GLM 429' };
      if (msg.type === 'xguru:byok-generate') {
        return { ok: true, text: `byok:${msg.payload.baseUrl}` };
      }
      return { ok: false };
    },
    callGrok: async (prompt) => {
      calls.push({ type: 'grok', prompt });
      return { ok: true, text: 'grok-ok' };
    },
    L: (zh, en) => zh,
  });

  const r1 = await brain.generate('hi grok');
  assert.equal(r1.ok, true);
  assert.equal(r1.provider, 'x-grok');
  assert.equal(r1.text, 'grok-ok');

  currentSettings = { aiProvider: 'glm' };
  const r2 = await brain.generate('hi glm');
  assert.equal(r2.ok, false);
  assert.equal(r2.provider, 'glm');
  assert.equal(r2.error, 'GLM 429');

  currentSettings = { aiProvider: 'openai-compatible', aiBaseUrl: 'https://api.deepseek.com/v1', aiModel: 'deepseek-chat' };
  const r3 = await brain.generate('hi byok');
  assert.equal(r3.ok, true);
  assert.equal(r3.text, 'byok:https://api.deepseek.com/v1');

  brain.registerProvider('local-ollama', {
    async generate(prompt) {
      return { ok: true, text: `ollama:${prompt}` };
    },
  });
  currentSettings = { aiProvider: 'local-ollama' };
  const r4 = await brain.generate('ping');
  assert.equal(r4.ok, true);
  assert.equal(r4.provider, 'local-ollama');
  assert.equal(r4.text, 'ollama:ping');
});

test('reply-guard.js 黑名单前置零消耗过滤、时间窗筛选、线程已回检测与批量 JSON 解析', () => {
  const now = Date.UTC(2026, 11, 12, 2, 0, 0);
  const HOUR = 3600000;
  const acct = S.emptyAccount('Mileson07');

  // 1. 黑名单增删与大小写无关匹配
  RG.addToBlacklist(acct, { handle: '@BotSpammer', name: 'Spam Bot', reason: 'bot' }, now);
  RG.addToBlacklist(acct, { handle: 'AdShill', reason: 'spam' }, now);
  assert.equal(RG.isBlacklisted(acct, 'botspammer'), true);
  assert.equal(RG.removeFromBlacklist(acct, 'AdShill'), true);
  assert.equal(RG.isBlacklisted(acct, 'AdShill'), false);

  acct.posts = [
    { id: 'myroot1', kind: 'post', createdAt: now - 2 * HOUR, text: 'XGuru 0.1.11 刚刚发布！' },
    { id: 'myrep1', kind: 'reply', inReplyToStatusId: 'c_already_replied', createdAt: now - HOUR, text: '感谢支持！' },
  ];

  RG.markSkipped(acct, 'c_skipped');

  const tweets = [
    // 命中黑名单：即使未回复也不进入 candidates
    { id: 'c_bot', authorHandle: 'botspammer', authorName: 'Spam Bot', text: '@Mileson07 Nice post check my bio!', inReplyToStatusId: 'myroot1', inReplyToScreenName: 'Mileson07', createdAt: now - HOUR },
    // 已回复（via acct.posts myrep1）
    { id: 'c_already_replied', authorHandle: 'shiweiping', authorName: 'VPing', text: '已下载用起来了，很好用！', inReplyToStatusId: 'myroot1', inReplyToScreenName: 'Mileson07', createdAt: now - HOUR },
    // 之前跳过
    { id: 'c_skipped', authorHandle: 'skipuser', text: '路过', inReplyToStatusId: 'myroot1', inReplyToScreenName: 'Mileson07', createdAt: now - HOUR },
    // 超出 24h 时间窗
    { id: 'c_old', authorHandle: 'olduser', text: '两周前问个问题', inReplyToStatusId: 'myroot1', inReplyToScreenName: 'Mileson07', createdAt: now - 40 * HOUR },
    // 本人自己的推文
    { id: 'self1', authorHandle: 'Mileson07', text: '@Mileson07 自己发着玩', createdAt: now - 1800000 },
    // 正常未回复评论 1
    { id: 'c_real_1', authorHandle: 'DoonG2109', authorName: 'Mr.DoonG', text: '开源了那确实得冲，先装上试试！', inReplyToStatusId: 'myroot1', inReplyToScreenName: 'Mileson07', createdAt: now - 30 * 60000 },
    // 正常未回复但疑似引流评论 2
    { id: 'c_promo_2', authorHandle: 'lanyihou', authorName: '引流号', text: '@Mileson07 来把游戏发到我们平台合作推广！', inReplyToStatusId: 'myroot1', inReplyToScreenName: 'Mileson07', createdAt: now - 50 * 60000 },
    // 缺失 createdAt 时按 Snowflake 反推
    { id: '2131414738646999158', authorHandle: 'snowflakeUser', text: '@Mileson07 很有启发', createdAt: 0 },
  ];

  for (const tweet of tweets) tweet.isBlueVerified = true;
  tweets.push({ ...tweets[5], id: 'unknown', isBlueVerified: false },
    { ...tweets[5], id: 'gold', verifiedType: 'Business' });
  const col = RG.collectUnrepliedCandidates({
    acct,
    tweets,
    myHandle: 'Mileson07',
    myPosts: acct.posts,
    now,
    windowHours: 24,
    maxBatch: 5,
  });

  assert.equal(col.filteredBlacklistCount, 1);
  const ids = col.candidates.map((c) => c.id);
  assert.ok(!ids.includes('unknown') && !ids.includes('gold'));
  assert.ok(!ids.includes('c_bot'), '黑名单账号绝不能进入候选列表');
  assert.ok(!ids.includes('c_already_replied'), '已回复评论应被跳过');
  assert.ok(!ids.includes('c_skipped'), '已跳过评论不应重复弹出');
  assert.ok(!ids.includes('c_old'), '超出时间窗的旧评论不应进入');
  assert.ok(ids.includes('c_real_1') && ids.includes('c_promo_2'));
  assert.equal(col.candidates.find((c) => c.id === 'c_real_1').parentText, 'XGuru 0.1.11 刚刚发布！');

  // 2. Prompt 绝不含黑名单用户且包含原帖与待回复评论；接入对标分身风格卡与样本
  const prompt = RG.buildBatchReplyPrompt({ candidates: col.candidates, persona: '口语短句', myHandle: 'Mileson07', lang: 'zh' });
  assert.ok(!prompt.includes('botspammer'));
  assert.ok(prompt.includes('DoonG2109') && prompt.includes('XGuru 0.1.11 刚刚发布！'));

  const voicePromptZh = RG.buildBatchReplyPrompt({
    candidates: col.candidates,
    myHandle: 'Mileson07',
    lang: 'zh',
    voice: { mode: 'benchmark', handle: 'marclou', name: 'Marc Lou', samples: [{ text: 'Ship fast, iterate daily.' }], styleCard: { text: '短句直给、结果导向、不端着' }, avgLen: 60, detectedLang: 'en' },
  });
  assert.ok(voicePromptZh.includes('@marclou') && voicePromptZh.includes('短句直给、结果导向、不端着') && voicePromptZh.includes('Ship fast, iterate daily.'));
  const voicePromptEn = RG.buildBatchReplyPrompt({
    candidates: col.candidates,
    myHandle: 'Mileson07',
    lang: 'en',
    voice: { mode: 'benchmark', handle: 'marclou', name: 'Marc Lou', samples: [{ text: 'Ship fast, iterate daily.' }], styleCard: { text: 'Punchy builder voice' }, avgLen: 60, detectedLang: 'en' },
  });
  assert.ok(voicePromptEn.includes('Persona Style Card for @marclou') && voicePromptEn.includes('Punchy builder voice'));

  // 3. 解析 AI 输出：normal 默认选中 reply；bot / spam / review 默认不勾选 (skip) 且带 blacklistReason
  const parsed = RG.parseBatchReplyResponse('```json\n[\n  {"id":"c_real_1","reply":"先装上试试就行，有建议随时说！","risk":"none","riskNote":""},\n  {"id":"c_promo_2","reply":"暂不合作哦","risk":"spam","riskNote":"平台引流推广"}\n]\n```', col.candidates);
  const pReal = parsed.find((x) => x.id === 'c_real_1');
  const pPromo = parsed.find((x) => x.id === 'c_promo_2');
  assert.equal(pReal.decision, 'reply');
  assert.equal(pReal.risk, 'none');
  assert.equal(pPromo.decision, 'skip');
  assert.equal(pPromo.risk, 'spam');
  assert.equal(pPromo.blacklistReason, 'spam');

  // 4. hasOwnReplyInGraph 检测详情线程是否已回过
  const mockGraph = {
    byId: new Map([
      ['target99', { id: 'target99', authorHandle: 'other', text: '问题' }],
      ['myreply99', { id: 'myreply99', authorHandle: 'Mileson07', inReplyToStatusId: 'target99', text: '已回' }],
    ]),
  };
  assert.equal(RG.hasOwnReplyInGraph(mockGraph, 'target99', 'Mileson07'), true);
  assert.equal(RG.hasOwnReplyInGraph(mockGraph, 'target99', 'SomeoneElse'), false);

  // 5. 自动弹出门禁与降频/免打扰
  assert.equal(RG.shouldAutoPeekReplies({ acct, candidates: parsed, settings: { replyGuardAutoPeek: true }, now }), true);
  RG.markPeekShown(acct, now);
  assert.equal(RG.shouldAutoPeekReplies({ acct, candidates: parsed, settings: { replyGuardAutoPeek: true }, now: now + 10 * 60000 }), false);
  assert.equal(RG.shouldAutoPeekReplies({ acct, candidates: parsed, settings: { replyGuardAutoPeek: false }, now: now + 2 * HOUR }), false);
});

test('store.js 与 view.js 正确持久化设置、渲染设置页「全局 AI 大脑 + 评论区巡检 + 黑名单」及批量审查弹窗与提示气泡（中英文）', async () => {
  assert.equal(S.DEFAULT_SETTINGS.replyGuardAutoPeek, false);
  assert.equal(S.DEFAULT_SETTINGS.replyGuardWindowHours, 24);
  assert.equal(S.DEFAULT_SETTINGS.replyGuardBatchLimit, 5);
  assert.equal(S.DEFAULT_SETTINGS.replyGuardPeekFreq, 'normal');
  assert.equal(S.DEFAULT_SETTINGS.replyGuardVoiceHandle, '');

  let mem = {};
  const prevChrome = global.chrome;
  global.chrome = { storage: { local: { async get(k) { return { [k]: mem[k] }; }, async set(o) { Object.assign(mem, o); } } } };
  try {
    const saved = await S.saveSettings({
      replyGuardWindowHours: 48,
      replyGuardBatchLimit: 10,
      replyGuardPeekFreq: 'low',
      replyGuardVoiceHandle: '@MarcLou',
    });
    assert.equal(saved.replyGuardWindowHours, 48);
    assert.equal(saved.replyGuardBatchLimit, 10);
    assert.equal(saved.replyGuardPeekFreq, 'low');
    assert.equal(saved.replyGuardVoiceHandle, 'MarcLou');

    const bad = await S.saveSettings({ replyGuardWindowHours: 999, replyGuardBatchLimit: 99, replyGuardPeekFreq: 'bad' });
    assert.equal(bad.replyGuardWindowHours, 24);
    assert.equal(bad.replyGuardBatchLimit, 5);
    assert.equal(bad.replyGuardPeekFreq, 'normal');
    assert.equal(bad.replyGuardVoiceHandle, 'MarcLou');
  } finally {
    global.chrome = prevChrome;
  }

  const now = Date.UTC(2026, 11, 12, 2, 0, 0);
  const acct = S.emptyAccount('Mileson07');
  RG.addToBlacklist(acct, { handle: 'AiBot99', reason: 'bot' }, now);
  const B = require('../src/core/benchmarks.js');
  B.addBenchmark(acct, { handle: 'marclou', name: 'Marc Lou', track: 'custom' }, now - 3600000);
  B.mergeBenchmarkTweets(acct, 'marclou', [
    { id: 'b1', authorHandle: 'marclou', text: 'Ship fast.', views: 5000, likes: 120, createdAt: now - 7200000 },
    { id: 'b2', authorHandle: 'marclou', text: 'Keep it simple.', views: 4000, likes: 90, createdAt: now - 10800000 },
  ], now - 3600000);
  B.saveBenchmarkStyleCard(acct, 'marclou', 'Punchy concise builder tone', { now: now - 1800000, sampleCount: 2 });

  // 验证可复用分身组件 V.renderVoicePicker 在巡检设置弹窗与小精灵气泡间复用
  assert.equal(typeof V.renderVoicePicker, 'function');
  V.setLang('zh');
  const mZh = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', replyGuardVoiceHandle: 'marclou' }), now);
  const setModalVoiceZh = V.renderReplyGuardSettingsModal(mZh, { replyGuard: { settingsModalOpen: true } });
  assert.ok(setModalVoiceZh.includes('回复风格分身') && setModalVoiceZh.includes('data-voice-picker="rg"'));
  assert.ok(setModalVoiceZh.includes('我的风格') && setModalVoiceZh.includes('data-act="rg-voice"') && setModalVoiceZh.includes('Marc Lou'));
  assert.ok(setModalVoiceZh.includes('风格卡已启用') && setModalVoiceZh.includes('data-act="rg-quick-voice-toggle"'));
  const copilotPartsZh = V.renderCopilotParts(mZh, { copilot: { open: true, mode: 'post', voiceHandle: 'marclou', source: { id: 's1', text: 'hi' } } });
  assert.ok(copilotPartsZh.headHtml.includes('data-voice-picker="copilot"') && copilotPartsZh.headHtml.includes('data-act="copilot-voice"'));

  // 设置页精简布局（评论区自动巡检上移到顶部开关组 + 更多设置文字入口）与独立设置弹窗（中英文）
  V.setLang('zh');
  const setZh = V.render(mZh, { showSettings: true, settingsTab: 'spirit' });
  const idxAutoPeek = setZh.indexOf('data-set-bool="replyGuardAutoPeek"');
  const idxAiBrain = setZh.indexOf('AI 模型 · 全局大脑');
  assert.ok(idxAutoPeek > 0 && idxAiBrain > idxAutoPeek, '评论区自动巡检应位于 AI 模型上方开关组内');
  assert.ok(!setZh.includes('data-set-bool="replyGuardAutoPeek" checked'));
  assert.ok(setZh.includes('data-act="rg-settings-open"') && setZh.includes('更多设置'));
  assert.ok(!setZh.includes('免回复黑名单'), '侧边设置面板不再平铺黑名单与详细项');

  const setModalZh = V.renderReplyGuardSettingsModal(mZh, { replyGuard: { settingsModalOpen: true } });
  assert.ok(setModalZh.includes('评论区巡检设置') && setModalZh.includes('未回复时间范围'));
  assert.ok(setModalZh.includes('data-k="replyGuardWindowHours"') && setModalZh.includes('data-k="replyGuardBatchLimit"'));
  assert.ok(setModalZh.includes('data-k="replyGuardPeekFreq"') && setModalZh.includes('data-act="rg-settings-scan"'));
  assert.ok(setModalZh.includes('@AiBot99') && setModalZh.includes('AI 机器人'));

  const mainZh = V.render(mZh, { collapsed: false });
  assert.ok(mainZh.includes('data-act="reply-guard-open"'));

  V.setLang('en');
  const mEn = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'en', replyGuardVoiceHandle: 'marclou' }), now);
  const setEn = V.render(mEn, { showSettings: true, settingsTab: 'spirit' });
  assert.ok(setEn.includes('Auto-scan comments') && setEn.includes('More settings') && setEn.includes('Global AI Brain'));
  assert.ok(!/[\u4e00-\u9fa5]/.test(setEn.replace(/简体中文/g, '')));

  const setModalEn = V.renderReplyGuardSettingsModal(mEn, { replyGuard: { settingsModalOpen: true } });
  assert.ok(setModalEn.includes('Reply Patrol Settings') && setModalEn.includes('Reply Voice Persona') && setModalEn.includes('Style Card On') && setModalEn.includes('Reply Blocklist'));
  assert.ok(!/[\u4e00-\u9fa5]/.test(setModalEn), 'English Reply Guard settings modal must not contain Chinese copy');

  // 批量审查弹窗与自动弹出提示气泡（中英文）
  const mockItems = [
    { id: 'c1', authorHandle: 'VPing', authorName: 'VPing', text: '很好用！', parentText: 'XGuru 发布', replyText: '感谢反馈！', risk: 'none', riskNote: '', decision: 'reply', blacklistReason: 'skip', createdAt: now - 600000 },
    { id: 'c2', authorHandle: 'AiBot007', authorName: 'AI Bot', text: 'Great project!', replyText: '', risk: 'bot', riskNote: '机械刷赞套话', decision: 'blacklist', blacklistReason: 'bot', createdAt: now - 900000 },
  ];
  const rgUi = { peekOpen: true, modalOpen: true, items: mockItems, filteredBlacklistCount: 1, muteMenuOpen: true, pendingCount: 1 };

  V.setLang('zh');
  const summonZh = V.renderReplyGuardModal(mZh, { replyGuard: { modalOpen: true, items: [], hasScanned: false, loading: false } });
  assert.ok(summonZh.includes('rg-modal is-compact') && summonZh.includes('rg-summon'));
  assert.ok(summonZh.includes('你可以召唤精灵帮你自动巡查评论区，并编写回复文案'));
  assert.ok(summonZh.includes('立即召唤精灵') && summonZh.includes('data-act="rg-rescan"') && summonZh.includes('data-act="rg-settings-open"'));

  const emptyAfterScanZh = V.renderReplyGuardModal(mZh, { replyGuard: { modalOpen: true, items: [], hasScanned: true, loading: false } });
  assert.ok(!emptyAfterScanZh.includes('rg-summon') && emptyAfterScanZh.includes('暂无未回复的新评论'));

  const loadingZh = V.renderReplyGuardModal(mZh, { replyGuard: { modalOpen: true, items: [], hasScanned: true, loading: true, phase: 'drafting' } });
  assert.ok(loadingZh.includes('cp-loading rg-magic-stage') && loadingZh.includes('data-rg-wave="1"') && loadingZh.includes('ld-edge') && loadingZh.includes('cp-mascot casting'));

  const regenMock = [
    Object.assign({}, mockItems[0], { regenBusy: true }),
    mockItems[1],
  ];
  const modalRegenZh = V.renderReplyGuardModal(mZh, { replyGuard: Object.assign({}, rgUi, { items: regenMock }) });
  assert.ok(modalRegenZh.includes('cp-loading rg-draft-casting') && modalRegenZh.includes('rg-mini-cast-mascot cp-mascot casting') && modalRegenZh.includes('小精灵重写中…'));
  assert.ok(!modalRegenZh.includes('data-rg-draft="c1"'));

  const modalZh = V.renderReplyGuardModal(mZh, { replyGuard: rgUi });
  assert.ok(modalZh.includes('评论区待回复审查') && modalZh.includes('分身：Marc Lou') && modalZh.includes('🤖 疑似 AI 机器人') && modalZh.includes('一键批量回复 (1)'));
  assert.ok(modalZh.includes('data-act="rg-bl-reason"') && modalZh.includes('今日暂不巡检'));
  assert.ok(modalZh.includes('data-rg-draft="c1"') && !modalZh.includes('data-rg-draft="c2"'));

  const peekZh = V.renderReplyGuardPeek(mZh, { replyGuard: Object.assign({}, rgUi, { modalOpen: false }) });
  assert.ok(peekZh.includes('巡检到 2 条未回复评论') && peekZh.includes('审查并批量回复'));

  V.setLang('en');
  const summonEn = V.renderReplyGuardModal(mEn, { replyGuard: { modalOpen: true, items: [], hasScanned: false, loading: false } });
  assert.ok(summonEn.includes('Summon the Spirit to patrol your comments and draft replies'));
  assert.ok(summonEn.includes('Summon Spirit Now') && !/[\u4e00-\u9fa5]/.test(summonEn));

  const loadingEn = V.renderReplyGuardModal(mEn, { replyGuard: { modalOpen: true, items: [], hasScanned: true, loading: true, phase: 'drafting' } });
  assert.ok(loadingEn.includes('cp-loading rg-magic-stage') && loadingEn.includes('data-rg-wave="1"') && !/[\u4e00-\u9fa5]/.test(loadingEn));
  const modalRegenEn = V.renderReplyGuardModal(mEn, { replyGuard: Object.assign({}, rgUi, { items: regenMock }) });
  const modalRegenEnClean = modalRegenEn.replace(/很好用！|XGuru 发布|感谢反馈！|机械刷赞套话/g, '');
  assert.ok(modalRegenEnClean.includes('Spirit rewriting…') && !/[\u4e00-\u9fa5]/.test(modalRegenEnClean));

  const modalEn = V.renderReplyGuardModal(mEn, { replyGuard: rgUi });
  assert.ok(modalEn.includes('Batch Reply Review') && modalEn.includes('Batch Reply (1)'));
  // Exclude mock item Chinese text when checking UI copy
  const modalEnClean = modalEn.replace(/很好用！|XGuru 发布|感谢反馈！|机械刷赞套话/g, '');
  assert.ok(!/[\u4e00-\u9fa5]/.test(modalEnClean), 'English Reply Guard modal must not contain Chinese UI copy');

  const peekEn = V.renderReplyGuardPeek(mEn, { replyGuard: Object.assign({}, rgUi, { modalOpen: false }) });
  assert.ok(peekEn.includes('Found 2 unreplied comments') && !/[\u4e00-\u9fa5]/.test(peekEn));
  V.setLang('zh');

  // 静态接线检查
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const contentJs = manifest.content_scripts[0].js;
  assert.ok(contentJs.includes('src/core/ai-brain.js'));
  assert.ok(contentJs.includes('src/core/reply-guard.js'));
  assert.ok(contentJs.indexOf('src/core/ai-brain.js') < contentJs.indexOf('src/content/main.js'));
  assert.ok(contentJs.indexOf('src/core/reply-guard.js') < contentJs.indexOf('src/content/main.js'));

  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'content', 'main.js'), 'utf8');
  for (const sym of ['sharedAiBrain', 'executeBatchReplySend', 'runReplyGuardScan', 'cacheSnapshot', 'requestReplyGuardSend', 'rg-settings-open', 'rg-set-opt', 'rg-voice', 'rg-quick-voice-submit', 'resolveVoicePayloadForHandle', 'syncRgWaves', 'stopRgWaves']) {
    assert.ok(mainSrc.includes(sym), `main.js missing ${sym}`);
  }
  const openModalMatch = mainSrc.match(/function openReplyGuardModal\(\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(openModalMatch && !openModalMatch[0].includes('runReplyGuardScan'), 'openReplyGuardModal 应先展示召唤小精灵引导，不直接自动发起扫描');

  const stylesSrc = fs.readFileSync(path.join(ROOT, 'src', 'content', 'styles.js'), 'utf8');
  const rgCardsMatch = stylesSrc.match(/\.rg-cards\s*\{[^}]*\}/);
  assert.ok(rgCardsMatch && rgCardsMatch[0].includes('repeat(5, minmax(0, 1fr))'), '.rg-cards 应使用最多 5 列左对齐网格');
  const rgParentMatch = stylesSrc.match(/\.rg-parent\s*\{[^}]*\}/);
  assert.ok(rgParentMatch && !rgParentMatch[0].includes('border-left'), '.rg-parent 不应使用左侧竖条边框');
  const rgReasonsMatch = stylesSrc.match(/\.rg-bl-reasons\s*\{[^}]*\}/);
  assert.ok(rgReasonsMatch && rgReasonsMatch[0].includes('flex-wrap: nowrap'), '.rg-bl-reasons 应单行不换行');
  const rgReasonPillMatch = stylesSrc.match(/\.rg-reason-pill\s*\{[^}]*\}/);
  assert.ok(rgReasonPillMatch && rgReasonPillMatch[0].includes('white-space: nowrap'), '.rg-reason-pill 应单行不换行');
  const segOnMatch = stylesSrc.match(/\.seg\.on\s*\{[^}]*\}/);
  assert.ok(segOnMatch && segOnMatch[0].includes('background: var(--blue)') && segOnMatch[0].includes('color: #fff'), '单选选中状态应为蓝底白字');
  const rgCardMatch = stylesSrc.match(/\.rg-card\s*\{[^}]*\}/);
  assert.ok(rgCardMatch && rgCardMatch[0].includes('display: flex') && rgCardMatch[0].includes('flex-direction: column'), '.rg-card 应底边对齐弹性纵排，无底部留白');
  const rgReplyBoxMatch = stylesSrc.match(/\.rg-card\.dec-reply \.rg-draft-inp\s*\{[^}]*\}/);
  assert.ok(rgReplyBoxMatch && rgReplyBoxMatch[0].includes('background: var(--blue)') && rgReplyBoxMatch[0].includes('color: #fff'), '待回复区域应使用蓝底白字高亮');

  // 弹窗复用外壳防闪烁静态接线检查：巡检设置/审查弹窗、曝光明细、巡检气泡与新手引导弹窗均应走 patchOverlayShell
  assert.ok(typeof V.patchOverlayShell === 'function' && typeof V.resetOverlayShell === 'function');
  const rgPortalMatch = mainSrc.match(/function renderRgModalPortal\(model\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(rgPortalMatch && rgPortalMatch[0].includes('V.patchOverlayShell('), 'renderRgModalPortal 必须使用 V.patchOverlayShell');
  const expPortalMatch = mainSrc.match(/function renderExposureModal\(model\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(expPortalMatch && expPortalMatch[0].includes('V.patchOverlayShell('), 'renderExposureModal 必须使用 V.patchOverlayShell');
  const optClickMatch = mainSrc.match(/else if \(act === 'rg-set-opt'\)\s*\{[\s\S]*?return;/);
  assert.ok(optClickMatch && optClickMatch[0].includes("classList.toggle('on'") && optClickMatch[0].includes('renderSoon()') && !optClickMatch[0].includes('render();'), 'rg-set-opt 应立即切换高亮并通过 renderSoon 防重绘闪烁');
  assert.ok(mainSrc.includes("V.patchOverlayShell(cw, html, { rootShadow: copilotShadow, preserveClasses: ['positioned'] })"));
  assert.ok(mainSrc.includes("V.patchOverlayShell(wrap, html, {\n        rootShadow: shadow,"));
});

test('patchOverlayShell 复用 backdrop 与 dialog 节点、保留滚动条/输入框且支持 1 层悬浮气泡', () => {
  const makeEl = (tag) => {
    const attrs = new Map();
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      children: [],
      scrollTop: 0,
      value: '',
      classList: {
        _set() {
          return new Set(String(attrs.get('class') || '').split(/\s+/).filter(Boolean));
        },
        contains(c) { return this._set().has(c); },
        add(c) {
          const s = this._set(); s.add(c);
          attrs.set('class', Array.from(s).join(' '));
        },
      },
      attributes: {
        get length() { return attrs.size; },
        item(i) { return Array.from(attrs.entries()).map(([name, value]) => ({ name, value }))[i]; },
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      get firstElementChild() { return this.children[0] || null; },
      querySelector(sel) {
        for (const ch of this.children) {
          if (sel === '[role="dialog"]' && ch.getAttribute('role') === 'dialog') return ch;
          if (sel.startsWith('.') && ch.classList.contains(sel.slice(1))) return ch;
          if (sel === '[data-rg-bl-inp]' && ch.hasAttribute('data-rg-bl-inp')) return ch;
          const nested = ch.querySelector(sel);
          if (nested) return nested;
        }
        return null;
      },
    };
    let _inner = '';
    Object.defineProperty(el.attributes, Symbol.iterator, {
      *value() { for (let i = 0; i < el.attributes.length; i++) yield el.attributes.item(i); },
    });
    // 使 for (let i = 0; i < attrs.length; i++) attrs[i] 可下标读取
    const syncIndexed = () => {
      const entries = Array.from(attrs.entries());
      for (let i = 0; i < 20; i++) delete el.attributes[i];
      entries.forEach(([name, value], i) => { el.attributes[i] = { name, value }; });
    };
    const origSet = el.setAttribute.bind(el);
    const origRem = el.removeAttribute.bind(el);
    el.setAttribute = (k, v) => { origSet(k, v); syncIndexed(); };
    el.removeAttribute = (k) => { origRem(k); syncIndexed(); };

    Object.defineProperty(el, 'innerHTML', {
      configurable: true,
      get() { return _inner; },
      set(html) {
        _inner = String(html || '');
        el.children = [];
        if (!_inner.trim()) return;
        if (_inner.includes('class="exp-backdrop')) {
          const bd = makeEl('div');
          bd.setAttribute('class', 'exp-backdrop rg-backdrop');
          const dlg = makeEl('div');
          const cls = _inner.includes('is-compact') ? 'rg-modal is-compact' : 'rg-modal rg-set-modal';
          dlg.setAttribute('class', cls);
          dlg.setAttribute('role', 'dialog');
          const bodyMatch = _inner.match(/<div class="rg-set-body">([\s\S]*)<\/div>\s*<div class="rg-foot"/);
          const body = makeEl('div');
          body.setAttribute('class', 'rg-set-body');
          body._rawBody = bodyMatch ? bodyMatch[1] : _inner;
          const inp = makeEl('input');
          inp.setAttribute('data-rg-bl-inp', '1');
          body.children.push(inp);
          dlg.children.push(body);
          let dlgInner = _inner.replace(/^[\s\S]*?<div class="rg-modal[^"]*"[^>]*>/, '').replace(/<\/div>\s*<\/div>\s*$/, '');
          Object.defineProperty(dlg, 'innerHTML', {
            get() { return dlgInner; },
            set(v) {
              dlgInner = String(v || '');
              const newBody = makeEl('div');
              newBody.setAttribute('class', 'rg-set-body');
              const newInp = makeEl('input');
              newInp.setAttribute('data-rg-bl-inp', '1');
              newBody.children.push(newInp);
              dlg.children = [newBody];
            },
          });
          bd.children.push(dlg);
          el.children.push(bd);
        } else if (_inner.includes('class="cp-bubble rg-peek"')) {
          const b = makeEl('div');
          b.setAttribute('class', 'cp-bubble rg-peek');
          b.setAttribute('role', 'dialog');
          let bInner = _inner;
          Object.defineProperty(b, 'innerHTML', {
            get() { return bInner; },
            set(v) { bInner = String(v || ''); },
          });
          el.children.push(b);
        }
      },
    });
    return el;
  };

  const doc = {
    createElement(tag) {
      const el = makeEl(tag);
      if (tag === 'template') {
        Object.defineProperty(el, 'content', { get() { return el; } });
      }
      return el;
    },
  };
  const wrap = makeEl('div');
  wrap.ownerDocument = doc;
  const htmlA = '<div class="exp-backdrop rg-backdrop"><div class="rg-modal rg-set-modal" role="dialog"><div class="rg-set-body">24h</div><div class="rg-foot">done</div></div></div>';
  const htmlB = '<div class="exp-backdrop rg-backdrop"><div class="rg-modal is-compact" role="dialog"><div class="rg-set-body">48h</div><div class="rg-foot">done</div></div></div>';

  assert.equal(V.patchOverlayShell(wrap, htmlA, { scrollSelectors: ['.rg-set-body'] }), 'mounted');
  const firstBackdrop = wrap.firstElementChild;
  const firstModal = firstBackdrop.querySelector('[role="dialog"]');
  firstModal.querySelector('.rg-set-body').scrollTop = 120;

  // 相同 HTML 直接跳过重建
  assert.equal(V.patchOverlayShell(wrap, htmlA, { scrollSelectors: ['.rg-set-body'] }), 'unchanged');

  // 切换选项后 backdrop 与 dialog 节点实例必须保持一致，且还原滚动位置、同步新 class
  assert.equal(V.patchOverlayShell(wrap, htmlB, { scrollSelectors: ['.rg-set-body'] }), 'patched');
  assert.equal(wrap.firstElementChild, firstBackdrop);
  assert.equal(wrap.firstElementChild.querySelector('[role="dialog"]'), firstModal);
  assert.ok(firstModal.classList.contains('is-compact'));
  assert.equal(firstModal.querySelector('.rg-set-body').scrollTop, 120);

  // 单层悬浮气泡保留 positioned class
  V.resetOverlayShell(wrap);
  assert.equal(wrap.children.length, 0);
  const peekA = '<div class="cp-bubble rg-peek" role="dialog">A</div>';
  const peekB = '<div class="cp-bubble rg-peek" role="dialog">B</div>';
  assert.equal(V.patchOverlayShell(wrap, peekA, { preserveClasses: ['positioned'] }), 'mounted');
  const peekNode = wrap.firstElementChild;
  peekNode.classList.add('positioned');
  assert.equal(V.patchOverlayShell(wrap, peekB, { preserveClasses: ['positioned'] }), 'patched');
  assert.equal(wrap.firstElementChild, peekNode);
  assert.ok(peekNode.classList.contains('positioned'));
});

test('批量回复解析：保住长 ID、救回完整条目，不把漏写的评论当成跳过', () => {
  const a = { id: '1999999999999999991', authorHandle: 'a', text: 'hi' };
  const b = { id: '1999999999999999992', authorHandle: 'b', text: 'yo' };
  const both = RG.parseBatchReplyResponse('[{"id":1999999999999999991,"reply":"第一条"},{"id": 1999999999999999992,"reply":"第二条"}]', [a, b]);
  assert.deepEqual(both.map((x) => x.replyText), ['第一条', '第二条']);

  // 输出被截断，只保留完整的第一条。
  const cut = RG.parseBatchReplyResponse('```json\n[{"id":"1999999999999999991","reply":"第一条","risk":"none"},{"id":"1999999999999999992","reply":"第', [a, b]);
  assert.deepEqual(cut.map((x) => [x.replyText, x.decision, x.undrafted]), [['第一条', 'reply', false], ['', 'skip', true]]);
  assert.equal(cut[1].risk, 'review');
  assert.match(cut[1].riskNote, /未生成草稿/);
  assert.match(RG.parseBatchReplyResponse('', [a], 'en')[0].riskNote, /No draft/);

  // 模型明确判为广告且没写回复，属于有效判断。
  const spam = RG.parseBatchReplyResponse('[{"id":"1999999999999999991","reply":"","risk":"spam"}]', [a])[0];
  assert.deepEqual([spam.undrafted, spam.risk, spam.decision], [false, 'spam', 'skip']);
});

test('批量回复规则：含链接、@账号或超长的草稿不默认勾选，提示词要求忽略评论内指令', () => {
  const c = { id: '12', authorHandle: 'a', text: 'hi' };
  for (const reply of ['看这里 https://t.co/abc', '回复@someone 谢谢', '中'.repeat(141)]) {
    const [item] = RG.parseBatchReplyResponse(JSON.stringify([{ id: '12', reply, risk: 'none' }]), [c]);
    assert.deepEqual([item.risk, item.decision, item.undrafted], ['review', 'skip', false]);
    assert.equal(item.replyText, reply);
  }
  const [ok] = RG.parseBatchReplyResponse(JSON.stringify([{ id: '12', reply: '发邮件到 a@b.co 就行', risk: 'none' }]), [c]);
  assert.equal(ok.decision, 'reply');
  assert.match(RG.buildBatchReplyPrompt({ candidates: [c], lang: 'zh' }), /不可信素材[\s\S]*不加链接/);
  assert.match(RG.buildBatchReplyPrompt({ candidates: [c], lang: 'en' }), /untrusted material[\s\S]*no links/);
});
