const test = require('node:test');
const assert = require('node:assert/strict');

const TZ = require('../src/core/tz.js');
const P = require('../src/core/parse.js');
const S = require('../src/core/store.js');
const E = require('../src/core/estimate.js');
const C = require('../src/core/copilot.js');
const RG = require('../src/core/reply-guard.js');
const V = require('../src/content/view.js');
const Share = require('../src/content/share.js');

const HOUR = 3600000;
const DAY = 86400000;

test('TZ.defaultTimezoneForBrowser 按浏览器语言默认映射，支持显式覆盖与非法回退', () => {
  assert.equal(TZ.defaultTimezoneForBrowser('zh-CN'), 'Asia/Shanghai');
  assert.equal(TZ.defaultTimezoneForBrowser('zh'), 'Asia/Shanghai');
  assert.equal(TZ.defaultTimezoneForBrowser('zh-TW'), 'Asia/Shanghai');
  assert.equal(TZ.defaultTimezoneForBrowser('en-US'), 'America/New_York');
  assert.equal(TZ.defaultTimezoneForBrowser('en-GB'), 'America/New_York');
  assert.equal(TZ.defaultTimezoneForBrowser('en'), 'America/New_York');
  assert.equal(TZ.defaultTimezoneForBrowser('', 'zh'), 'Asia/Shanghai');
  assert.equal(TZ.defaultTimezoneForBrowser('', 'en'), 'America/New_York');

  assert.equal(TZ.resolveTimezone('auto', { browserLang: 'zh-CN' }), 'Asia/Shanghai');
  assert.equal(TZ.resolveTimezone('auto', { browserLang: 'en-US' }), 'America/New_York');
  assert.equal(TZ.resolveTimezone('Asia/Tokyo', { browserLang: 'en-US' }), 'Asia/Tokyo');
  assert.equal(TZ.resolveTimezone('Invalid/Zone', { browserLang: 'zh-CN' }), 'Asia/Shanghai');
  assert.equal(TZ.isValidTimezone('Asia/Shanghai'), true);
  assert.equal(TZ.isValidTimezone('America/New_York'), true);
  assert.equal(TZ.isValidTimezone('auto'), false);
  assert.equal(TZ.isValidTimezone('Mars/Olympus'), false);
});

test('TZ.dayStartMs 与 nextMidnightMs 正确处理固定偏移与美东夏令时切换（23h / 25h）', () => {
  // 东八区 2026-12-12 00:00:00 +08:00 == 2026-12-11T16:00:00Z
  assert.equal(TZ.dayStartMs('2026-12-12', 'Asia/Shanghai'), Date.parse('2026-12-11T16:00:00Z'));
  assert.equal(TZ.dayKey(Date.parse('2026-12-11T18:17:34Z'), 'Asia/Shanghai'), '2026-12-12');
  assert.equal(TZ.dayKey(Date.parse('2026-12-11T18:17:34Z'), 'America/New_York'), '2026-12-11');
  assert.equal(TZ.hourInTz(Date.parse('2026-12-11T18:17:34Z'), 'Asia/Shanghai'), 2);
  assert.equal(TZ.hourInTz(Date.parse('2026-12-11T18:17:34Z'), 'America/New_York'), 13);

  // 美东 2026-03-08 启用夏令时（该日仅 23 小时）
  const springStart = TZ.dayStartMs('2026-03-08', 'America/New_York');
  const springNext = TZ.nextMidnightMs(springStart + 2 * HOUR, 'America/New_York');
  assert.equal(springNext - springStart, 23 * HOUR);

  // 美东 2026-11-01 结束夏令时（该日有 25 小时）
  const fallStart = TZ.dayStartMs('2026-11-01', 'America/New_York');
  const fallNext = TZ.nextMidnightMs(fallStart + 2 * HOUR, 'America/New_York');
  assert.equal(fallNext - fallStart, 25 * HOUR);
});

test('复现 2026-12-12 02:17 +08:00 跨天边界：细粒度逐小时回填按所选时区切日与回算', () => {
  const now = Date.parse('2026-12-11T18:17:34Z'); // 北京 12-12 02:17, 纽约 12-11 13:17, UTC 12-11 18:17
  const hourlyItems = [];
  // 2026-12-11 UTC 00:00 ~ 15:00（对应北京 12-11 08:00 ~ 23:00，属于北京昨天、纽约 12-11）
  for (let h = 0; h < 16; h++) {
    hourlyItems.push({ engagement_type: 'Displayed', timestamp: Date.UTC(2026, 11, 11, h), count: 5000 });
  }
  // 2026-12-11 UTC 16:00 ~ 18:00（对应北京 12-12 00:00 ~ 02:00，属于北京今天、纽约 12-11 11:00 ~ 13:00）
  hourlyItems.push({ engagement_type: 'Displayed', timestamp: Date.UTC(2026, 11, 11, 16), count: 1200 });
  hourlyItems.push({ engagement_type: 'Displayed', timestamp: Date.UTC(2026, 11, 11, 17), count: 2300 });
  hourlyItems.push({ engagement_type: 'Displayed', timestamp: Date.UTC(2026, 11, 11, 18), count: 3100 });

  const ov = {daily:{'2026-12-10':{imp:78000,impV:15000}}, backfillHourly:hourlyItems.map(x=>({ts:x.timestamp,imp:x.count}))};
  ov.recentHourly = {'2026-12-11':ov.backfillHourly};
  assert.equal(ov.backfillHourly.length, 19);

  let acct = S.emptyAccount('Mileson07');
  acct = S.mergeOverview(acct, ov, now);

  // 东八区：今日应为 12.12，仅统计 16:00Z/17:00Z/18:00Z（00:00~02:00 +08:00），总额 6,600
  const mSh = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Shanghai' }), now);
  assert.equal(mSh.today.date, '2026-12-12');
  assert.equal(mSh.today.total, 6600);
  assert.equal(mSh.todayHourly.length, 3);
  assert.equal(TZ.fmtHour(mSh.todayHourly[0].ts, 'Asia/Shanghai'), '00:00');
  assert.equal(TZ.fmtHour(mSh.todayHourly[2].ts, 'Asia/Shanghai'), '02:00');

  // 纽约：同一时刻仍为 12.11，统计 UTC 05:00~18:00（纽约 00:00~13:00 EST），总额 11*5000 + 6600 = 61,600
  const mNy = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'en', timezone: 'America/New_York' }), now);
  assert.equal(mNy.today.date, '2026-12-11');
  assert.equal(mNy.today.total, 61600);
  assert.equal(mNy.todayHourly.length, 14);
  assert.equal(TZ.fmtHour(mNy.todayHourly[0].ts, 'America/New_York'), '00:00');

  // UTC：12.11 全部 19 小时 86,600
  const mUtc = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'en', timezone: 'UTC' }), now);
  assert.equal(mUtc.today.date, '2026-12-11');
  assert.equal(mUtc.today.total, 86600);

  // 即使 daily 已覆盖了 12-11 UTC 日，backfillHourly 依然保留跨零点前后的小时点，不漏掉纽约时间昨夜今晨的数据
  const ovDailyClosed = {daily:{'2026-12-11':{imp:86600,impV:16000}}, backfillHourly:[
    {ts:Date.UTC(2026,11,11,20),imp:4000},{ts:Date.UTC(2026,11,12,1),imp:2500}]};
  let acctClosed = S.emptyAccount('Mileson07');
  acctClosed = S.mergeOverview(acctClosed, ovDailyClosed, Date.parse('2026-12-12T02:00:00Z'));
  const mNyLate = V.buildModel(acctClosed, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'en', timezone: 'America/New_York' }), Date.parse('2026-12-12T02:00:00Z'));
  assert.equal(mNyLate.today.date, '2026-12-11');
  assert.equal(mNyLate.today.total, 6500);

  // 非 UTC 时区在细粒度小时点 < 3 且 todayTrace 含 UTC 当日大额累计值时，todayTrace 仍按所选时区当日小时累计，不泄漏 UTC 总量
  acct.todayTrace = {
    '2026-12-11': [
      { ts: Date.UTC(2026, 11, 11, 16, 10), total: 96000 },
      { ts: Date.UTC(2026, 11, 11, 17, 10), total: 98912 },
    ],
  };
  const acctTwoBjHours = Object.assign({}, acct, {
    recentHourly: {
      '2026-12-11': (acct.recentHourly['2026-12-11'] || []).filter((pt) => pt.ts <= Date.UTC(2026, 11, 11, 17)),
    },
    backfillHourly: (acct.backfillHourly || []).filter((pt) => pt.ts <= Date.UTC(2026, 11, 11, 17)),
  });
  const mShTwo = V.buildModel(acctTwoBjHours, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Shanghai' }), Date.parse('2026-12-11T17:17:00Z'));
  assert.equal(mShTwo.today.date, '2026-12-12');
  assert.equal(mShTwo.today.total, 3500);
  assert.deepEqual(mShTwo.todayTrace.map((pt) => pt.total), [1200, 3500]);
});

test('单日 00:00Z 汇总模式（无逐小时点）按跨 UTC 日 trace 拆分及冷启动兜底', () => {
  const daily = { '2026-12-10': { imp: 78000, impV: 15000 } };

  // 场景 A：北京零点前后都有同步，16:00Z 读数为 92,000，18:17Z 升到 98,912 -> 今日(12.12) 应为 6,912 而非 98,912
  let acct = S.emptyAccount('Mileson07');
  acct.daily = daily;
  acct = S.mergeOverview(acct, { daily, recent: { '2026-12-11': 90000 }, recentHourly: {} }, Date.parse('2026-12-11T15:00:00Z'));
  acct = S.mergeOverview(acct, { daily, recent: { '2026-12-11': 94000 }, recentHourly: {} }, Date.parse('2026-12-11T17:00:00Z'));
  acct = S.mergeOverview(acct, { daily, recent: { '2026-12-11': 98912 }, recentHourly: {} }, Date.parse('2026-12-11T18:17:34Z'));

  const mSh = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Shanghai' }), Date.parse('2026-12-11T18:17:34Z'));
  assert.equal(mSh.today.date, '2026-12-12');
  assert.equal(mSh.today.total, 6912);

  // 场景 B：北京 02:17 冷启动（无 16:00Z 之前 trace），不把昨日 98,912 当成今日，且当今日新帖有追踪增量时按 trackedSum 托底
  let coldAcct = S.emptyAccount('Mileson07');
  coldAcct.daily = daily;
  const nowCold = Date.parse('2026-12-11T18:17:34Z');
  coldAcct = S.mergeOverview(coldAcct, { daily, recent: { '2026-12-11': 98912 }, recentHourly: {} }, nowCold);
  coldAcct = S.mergeContent(coldAcct, {
    posts: [
      { id: 'p_today', kind: 'post', createdAt: Date.parse('2026-12-11T17:10:00Z'), text: '凌晨新帖', media: 'none', impressions: 420, engagements: 10, likes: 3, replies: 0, reposts: 0, bookmarks: 1, follows: 0 },
    ],
  }, nowCold, 'Asia/Shanghai');

  const mCold = V.buildModel(coldAcct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Shanghai' }), nowCold);
  assert.equal(mCold.today.date, '2026-12-12');
  assert.equal(mCold.today.total, 420);

  // 场景 C：纽约晚上 21:00 EST（2026-12-12T02:00:00Z），横跨 12-11 UTC 尾段与 12-12 UTC 首段
  let nyAcct = S.emptyAccount('Mileson07');
  nyAcct.daily = daily;
  // 纽约 12-11 00:00 EST == 05:00Z；在 04:00Z 有 10,000，06:00Z 有 14,000 -> 05:00Z 基准约 12,000；12-11 UTC 结束时 50,000（本段 +38,000）
  nyAcct = S.mergeOverview(nyAcct, { daily, recent: { '2026-12-11': 10000 }, recentHourly: {} }, Date.parse('2026-12-11T04:00:00Z'));
  nyAcct = S.mergeOverview(nyAcct, { daily, recent: { '2026-12-11': 14000 }, recentHourly: {} }, Date.parse('2026-12-11T06:00:00Z'));
  nyAcct = S.mergeOverview(nyAcct, { daily, recent: { '2026-12-11': 50000, '2026-12-12': 8500 }, recentHourly: {} }, Date.parse('2026-12-12T02:00:00Z'));
  const mNy = V.buildModel(nyAcct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'en', timezone: 'America/New_York' }), Date.parse('2026-12-12T02:00:00Z'));
  assert.equal(mNy.today.date, '2026-12-11');
  assert.equal(mNy.today.total, 38000 + 8500);
});

test('recordPostSnaps、todayPostBreakdown、rangePostBreakdown 与时区切换重建', () => {
  // 北京 2026-12-11 23:40（15:40Z）记录昨日快照；2026-12-12 00:20（16:20Z）跨天延续
  let acct = S.emptyAccount('Mileson07');
  const t1 = Date.parse('2026-12-11T15:40:00Z'); // 12-11 23:40 +08:00
  const t2 = Date.parse('2026-12-11T16:20:00Z'); // 12-12 00:20 +08:00
  const postOld = { id: 'old', kind: 'post', createdAt: Date.parse('2026-12-09T10:00:00Z'), text: '老帖', media: 'none', impressions: 1000, engagements: 10, likes: 1, replies: 0, reposts: 0, bookmarks: 0, follows: 0 };
  const postNew = { id: 'new_bj', kind: 'post', createdAt: Date.parse('2026-12-11T16:05:00Z'), text: '北京零点后新帖', media: 'none', impressions: 300, engagements: 5, likes: 1, replies: 0, reposts: 0, bookmarks: 0, follows: 0 };

  acct = S.mergeContent(acct, { posts: [postOld] }, t1, 'Asia/Shanghai');
  assert.equal(acct.postSnaps['2026-12-11'].tz, 'Asia/Shanghai');
  assert.equal(acct.postSnaps['2026-12-11'].open.old, 1000);

  acct = S.mergeContent(acct, { posts: [Object.assign({}, postOld, { impressions: 1250 }), postNew] }, t2, 'Asia/Shanghai');
  assert.equal(acct.postSnaps['2026-12-12'].tz, 'Asia/Shanghai');
  assert.equal(acct.postSnaps['2026-12-12'].openSource, 'prev');
  assert.equal(acct.postSnaps['2026-12-12'].open.old, 1000);
  assert.equal(acct.postSnaps['2026-12-12'].open.new_bj, 0);

  const td = E.todayPostBreakdown(acct.posts, acct.postSnaps, '2026-12-12', t2, 'Asia/Shanghai');
  assert.equal(td.baselineMode, 'full_day');
  assert.equal(td.trackedSum, 250 + 300);

  // 切换到 America/New_York 时：t2 对应美东 12-11 11:20，桶 tz 不一致会安全重建为美东当日基准而不混用北京桶
  S.recordPostSnaps(acct, acct.posts, t2, 'America/New_York');
  assert.equal(acct.postSnaps['2026-12-11'].tz, 'America/New_York');
  assert.equal(acct.postSnaps['2026-12-11'].openSource, 'first');

  // 若存在旧版无 tz 的跨夜快照且 openFromAt 晚于目标时区 0 点，baselineMode 不应误标为 full_day
  const fakeLegacySnaps = {
    '2026-12-12': {
      openAt: Date.parse('2026-12-12T00:05:00Z'),
      openSource: 'prev',
      openFromAt: Date.parse('2026-12-11T23:55:00Z'),
      lastAt: Date.parse('2026-12-12T01:00:00Z'),
      open: { old: 1000 },
      last: { old: 1250 },
    },
  };
  const legacyCheck = E.todayPostBreakdown([Object.assign({}, postOld, { impressions: 1250 })], fakeLegacySnaps, '2026-12-12', Date.parse('2026-12-12T01:00:00Z'), 'Asia/Shanghai');
  assert.equal(legacyCheck.baselineMode, 'since_prev');
});

test('所有下游时间逻辑按所选时区计算：insights、copilot、replyGuard、velocityPopover 与 share', () => {
  // 1. E.insights 发帖时段桶按所选时区聚合
  const postTime = Date.parse('2026-12-11T02:00:00Z'); // 北京 10:00 (09:00–12:00) | 纽约 21:00 (21:00–24:00)
  const posts = [
    { id: '1', kind: 'post', createdAt: postTime, text: '帖子一内容略长一点以便计算字数', media: 'image', impressions: 5000, engagements: 200 },
    { id: '2', kind: 'post', createdAt: postTime + 1800000, text: '帖子二内容略长一点以便计算字数', media: 'image', impressions: 4000, engagements: 180 },
    { id: '3', kind: 'post', createdAt: postTime + 3600000, text: '帖子三内容略长一点以便计算字数', media: 'image', impressions: 3000, engagements: 150 },
  ];
  const insSh = E.insights(posts, posts, posts, 7, postTime + 7200000, 'zh', 'Asia/Shanghai');
  const insNy = E.insights(posts, posts, posts, 7, postTime + 7200000, 'en', 'America/New_York');
  assert.ok(insSh.some((x) => x.includes('09:00–12:00')), `Expected 09:00-12:00 in Shanghai, got ${insSh}`);
  assert.ok(insNy.some((x) => x.includes('21:00–24:00')), `Expected 21:00-24:00 in New York, got ${insNy}`);

  // 2. copilot.calcSnoozeUntil / shouldAutoPeek / buildTopFormulaPrompt
  const now = Date.parse('2026-12-11T17:00:00Z'); // 北京 12-12 01:00 | 纽约 12-11 12:00
  const snoozeSh = C.calcSnoozeUntil('today', now, 'Asia/Shanghai');
  const snoozeNy = C.calcSnoozeUntil('today', now, 'America/New_York');
  assert.equal(snoozeSh, TZ.dayStartMs('2026-12-13', 'Asia/Shanghai'));
  assert.equal(snoozeNy, TZ.dayStartMs('2026-12-12', 'America/New_York'));

  const cpAcct = {
    copilot: { peekDay: '2026-12-11', peekCount: 5, lastPeekAt: 0, mutedUntil: 0, seenIds: [], adopted: [] },
  };
  const radar = { items: [{ id: 'r1', views: 20000, velocity: 5000, isHighMatch: true }] };
  // 北京已进入 12-12，配额已重置；纽约仍是 12-11，今天已达 5 次上限
  assert.ok(C.shouldAutoPeek({ acct: cpAcct, radar, settings: { copilotAutoPeek: true, timezone: 'Asia/Shanghai' }, now }));
  assert.equal(C.shouldAutoPeek({ acct: cpAcct, radar, settings: { copilotAutoPeek: true, timezone: 'America/New_York' }, now }), null);

  const formulaPromptSh = C.buildTopFormulaPrompt({ topPosts: posts, statsFacts: insSh, lang: 'zh', tz: 'Asia/Shanghai' });
  const formulaPromptNy = C.buildTopFormulaPrompt({ topPosts: posts, statsFacts: insNy, lang: 'en', tz: 'America/New_York' });
  assert.ok(formulaPromptSh.includes('发布 10:00'));
  assert.ok(formulaPromptNy.includes('Time: 21:00'));

  // 3. replyGuard.calcSnoozeUntil / shouldAutoPeekReplies
  assert.equal(RG.calcSnoozeUntil('today', now, 'Asia/Shanghai'), TZ.dayStartMs('2026-12-13', 'Asia/Shanghai'));
  const rgAcct = {
    replyGuard: { blacklist: [], repliedIds: [], skippedIds: [], lastScanAt: 0, lastPeekAt: 0, peekDay: '2026-12-11', peekCount: 4, mutedUntil: 0 },
  };
  assert.equal(RG.shouldAutoPeekReplies({ acct: rgAcct, candidates: [{ id: 'c1' }], settings: { replyGuardAutoPeek: true, timezone: 'Asia/Shanghai' }, now }), true);
  assert.equal(RG.shouldAutoPeekReplies({ acct: rgAcct, candidates: [{ id: 'c1' }], settings: { replyGuardAutoPeek: true, timezone: 'America/New_York' }, now }), false);

  // 4. V.renderVelocityPopover 悬停精确时间戳按指定时区格式化
  const tw = { id: '555', authorHandle: 'a', views: 5000, likes: 100, retweets: 20, replies: 5, bookmarks: 10, createdAt: postTime };
  const popSh = V.renderVelocityPopover(tw, { tier: 'surging', velocityLabel: '2k/h', createdAt: postTime, ageMs: 3600000 }, 'zh', 'Asia/Shanghai');
  const popNy = V.renderVelocityPopover(tw, { tier: 'surging', velocityLabel: '2k/h', createdAt: postTime, ageMs: 3600000 }, 'en', 'America/New_York');
  assert.ok(popSh.includes('data-tip="2026-12-11 10:00:00"'));
  assert.ok(popNy.includes('data-tip="2026-12-10 21:00:00"'));

  // 5. share.collectExposure 小时标签按 m.tz 输出
  const mSh = {
    handle: 'Mileson07',
    lang: 'zh',
    tz: 'Asia/Shanghai',
    now,
    today: { date: '2026-12-12', total: 6600, estVerified: 1200, share: 0.18, changePct: null },
    todayHourly: [
      { ts: Date.UTC(2026, 11, 11, 16), imp: 1200 },
      { ts: Date.UTC(2026, 11, 11, 17), imp: 2300 },
      { ts: Date.UTC(2026, 11, 11, 18), imp: 3100 },
    ],
    todayTrace: [],
    exposure: { today: { day: '2026-12-12', items: [], trackedSum: 0, replyDelta: 0, counts: { all: 0, post: 0, article: 0, reply: 0 } } },
  };
  const col = Share.collectExposure(mSh, { scope: 'today', kind: 'all' });
  assert.deepEqual(col.chart.points.map((p) => p.label), ['00:00', '01:00', '02:00']);
});

test('设置页渲染时区选择，主面板与曝光弹窗不额外显示时区标识', () => {
  const now = Date.parse('2026-12-11T18:17:34Z');
  let acct = S.emptyAccount('Mileson07');
  const daily = {
    '2026-12-09': { imp: 60000, impV: 12000 },
    '2026-12-10': { imp: 78000, impV: 15000 },
  };
  acct = S.mergeOverview(acct, {
    daily,
    recent: { '2026-12-11': 6600 },
    recentHourly: {
      '2026-12-11': [
        { ts: Date.UTC(2026, 11, 11, 16), imp: 1200 },
        { ts: Date.UTC(2026, 11, 11, 17), imp: 2300 },
        { ts: Date.UTC(2026, 11, 11, 18), imp: 3100 },
      ],
    },
    backfillHourly: [
      { ts: Date.UTC(2026, 11, 11, 16), imp: 1200 },
      { ts: Date.UTC(2026, 11, 11, 17), imp: 2300 },
      { ts: Date.UTC(2026, 11, 11, 18), imp: 3100 },
    ],
  }, now);

  // 设置页中英文均包含带国旗圆形图标与模糊搜索的自定义时区选择器
  const mZh = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'zh', timezone: 'Asia/Shanghai' }), now);
  const setZh = V.render(mZh, { showSettings: true, settingsTab: 'general' });
  assert.ok(setZh.includes('data-set-select="timezone" data-val="Asia/Shanghai"'));
  assert.ok(setZh.includes('统计时区'));
  assert.ok(setZh.includes('tz-flag-wrap') && setZh.includes('class="tz-flag"'));
  assert.ok(setZh.includes('data-tz-search="1"'));
  assert.ok(setZh.includes('data-act="tz-pick" data-v="Asia/Shanghai"'));
  assert.ok(setZh.includes('aria-selected="true" data-act="tz-pick" data-v="Asia/Shanghai"'));
  assert.ok(setZh.includes('America/New_York'));

  const mEn = V.buildModel(acct, Object.assign({}, S.DEFAULT_SETTINGS, { lang: 'en', timezone: 'America/New_York' }), now);
  const setEn = V.render(mEn, { showSettings: true, settingsTab: 'general' });
  assert.ok(setEn.includes('data-set-select="timezone" data-val="America/New_York"'));
  assert.ok(setEn.includes('Time zone'));
  assert.ok(setEn.includes('aria-selected="true" data-act="tz-pick" data-v="America/New_York"'));
  const setEnNoZh = setEn.replace(/简体中文/g, '');
  assert.equal(/[\u4e00-\u9fa5]/.test(setEnNoZh), false);

  // 模糊搜索校验：支持中文、拼音、城市缩写、偏移量与子序列匹配
  const nyMeta = TZ.getOptionMeta('America/New_York', 'zh', now);
  const bjMeta = TZ.getOptionMeta('Asia/Shanghai', 'zh', now);
  const jpMeta = TZ.getOptionMeta('Asia/Tokyo', 'en', now);
  assert.equal(TZ.fuzzyMatchTimezone(nyMeta.searchText, 'ny'), true);
  assert.equal(TZ.fuzzyMatchTimezone(nyMeta.searchText, '纽约'), true);
  assert.equal(TZ.fuzzyMatchTimezone(nyMeta.searchText, 'meiguo'), true);
  assert.equal(TZ.fuzzyMatchTimezone(nyMeta.searchText, '-5'), true);
  assert.equal(TZ.fuzzyMatchTimezone(bjMeta.searchText, '东八区'), true);
  assert.equal(TZ.fuzzyMatchTimezone(bjMeta.searchText, 'utc8'), true);
  assert.equal(TZ.fuzzyMatchTimezone(bjMeta.searchText, 'bj'), true);
  assert.equal(TZ.fuzzyMatchTimezone(jpMeta.searchText, 'tko'), true);
  assert.equal(TZ.fuzzyMatchTimezone(jpMeta.searchText, 'tokyo'), true);
  assert.equal(TZ.fuzzyMatchTimezone(nyMeta.searchText, '东京'), false);

  // 设置页之外（主面板与今日/7天曝光弹窗）不显示 UTC / 时区 / 本地时间 / local time 等时区标注
  const mainZh = V.render(mZh, { collapsed: false });
  const modalTodayZh = V.renderExposureModal(mZh, { scope: 'today', kind: 'all' });
  const modal7dZh = V.renderExposureModal(mZh, { scope: '7d', kind: 'all' });
  const modalTodayEn = V.renderExposureModal(mEn, { scope: 'today', kind: 'all' });
  const modal7dEn = V.renderExposureModal(mEn, { scope: '7d', kind: 'all' });

  for (const html of [mainZh, modalTodayZh, modal7dZh]) {
    assert.equal(/\bUTC\b|时区|本地时间/.test(html), false);
  }
  for (const html of [modalTodayEn, modal7dEn]) {
    assert.equal(/\bUTC\b|time\s*zone|local time/i.test(html), false);
  }
});

test('S.loadSettings / saveSettings 校验并持久化 timezone 设置', async () => {
  const mem = { settings: { lang: 'en', timezone: 'Invalid/Zone' } };
  const prevChrome = global.chrome;
  try {
    global.chrome = {
      storage: {
        local: {
          async get(k) {
            return k === 'settings' ? { settings: mem.settings } : {};
          },
          async set(obj) {
            Object.assign(mem, obj);
          },
        },
      },
    };
    const loaded = await S.loadSettings();
    assert.equal(loaded.timezone, 'auto');
    const saved = await S.saveSettings({ timezone: 'America/New_York' });
    assert.equal(saved.timezone, 'America/New_York');
    assert.equal(mem.settings.timezone, 'America/New_York');
  } finally {
    global.chrome = prevChrome;
  }
});
