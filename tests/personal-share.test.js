const {test} = require('node:test');
const assert = require('node:assert/strict');
const Share = require('../src/content/share.js');
const B = require('../src/core/benchmarks.js');
const V = require('../src/content/view.js');

test('中英分享仅输出数据正文，收益、进度和曝光模板不含商店引流', () => {
  try {
    for (const lang of ['en', 'zh']) {
      V.setLang(lang);
      for (const data of [
        { enrolled: true, total: 89 },
        { enrolled: false, progress: {impressions: {pct: 0.89}}, showProgress: true },
        { cardType: 'exposure', scope: 'today', heroHasValue: true, heroValue: 89 },
        { cardType: 'exposure', scope: '7d', heroHasValue: true, heroValue: 89 },
      ]) {
        const templates = Share.postTemplates(data);
        assert.equal(templates.length, 8);
        for (const tpl of templates) {
          assert.match(tpl.text, /89/);
          assert.doesNotMatch(tpl.text, /https?:|XGuru|蓝V大神|\n\n|安装|install|扫码/i);
          assert.equal(Share.postText(data, tpl.id), tpl.text);
        }
      }
    }
  } finally {
    V.setLang('zh');
  }
});

test('分享图不依赖二维码模块，保留用户名和曝光数据，底部留白与侧边一致', async (t) => {
  const printed = [];
  const ctx = new Proxy({
    measureText: text => ({ width: String(text).length * 18 }),
    fillText: text => printed.push(text),
  }, { get: (obj, key) => obj[key] || (() => {}) });
  const canvas = { getContext: () => ctx, toBlob: (fn, type) => fn(new Blob([], {type})) };
  const oldDoc = global.document;
  t.after(() => { global.document = oldDoc; });
  global.document = {createElement: () => canvas};
  const result = await Share.draw({handle: 'example', trend: {sum: 424}});
  assert.equal(result.type, 'image/png');
  assert.ok(printed.includes('@example'));
  assert.ok(printed.includes('+424'));
  assert.doesNotMatch(printed.join(' '), /扫码|Scan to join/);
  assert.equal(canvas.height, 980);
  const compact = Share.posterMetrics({cardType:'exposure', items:[]});
  assert.equal(compact.height, 700);
});

test('个人版分身包导出、分享、裸 JSON 和历史分享码可导入', () => {
  const input = [{handle:'writing', name:'写作', track:'custom', styleCard:{text:'简洁'}}];
  const legacy = 'XGURU-PACK:v1:' + Buffer.from(JSON.stringify({v:1, creators:[{handle:'writing',name:'写作',track:'custom',styleCard:'简洁'}]})).toString('base64url');
  const expected = [{handle:'writing', name:'写作', track:'custom', styleCard:'简洁'}];
  assert.deepEqual(B.parseBenchmarkPack('旧消息 ' + legacy).creators, expected);
  for (const lang of ['zh', 'en']) {
    const pack = B.exportBenchmarkPack(input, {lang});
    assert.match(pack.shareText, /X Growth Studio/);
    assert.doesNotMatch(pack.shareText, /XGuru|蓝V大神/i);
    for (const value of [pack.code, pack.shareText, pack.json]) {
      assert.deepEqual(B.parseBenchmarkPack(value).creators, expected);
    }
  }
});

test('原作者不再被预设推广，但用户仍可手工导入', () => {
  assert.ok(!B.PRESET_CREATORS.some(p => p.handle === 'Mileson07'));
  const acct = {};
  B.addBenchmark(acct, {handle:'Mileson07', name:'custom'});
  assert.equal(B.findBenchmark(acct, 'Mileson07').name, 'custom');
});
