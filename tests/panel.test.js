const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const view = require('../src/content/view');
const manifest = require('../manifest.json');
const store = require('../src/core/store');
function render(lang, tab='me', account={}, settings={}, ui={}) {
  const data = {...store.emptyAccount('demo<bad>'), ...account};
  const prefs = {...store.DEFAULT_SETTINGS, lang, panelTab:tab, ...settings};
  return view.render(view.buildModel(data,prefs,Date.parse('2026-12-15T08:00:00Z')),ui);
}
for (const lang of ['zh','en']) {
  for (const tab of ['me','radar','benchmarks']) test('All tabs stay available with missing or restricted analytics in '+lang+' / '+tab,()=>{
    for(const analyticsLocked of [false,true]){
      const html=render(lang,tab,{analyticsLocked});
      assert.ok(html.includes('demo&lt;bad&gt;'));
      assert.ok(!html.includes('demo<bad>'));
      for(const item of ['me','radar','benchmarks']) {
        assert.ok(html.includes('data-act="panel-tab" data-v="'+item+'"'));
      }
      for(const tool of ['reply-guard-open','sync-now','settings','schedule-posts','automation','hot-posts','discover-posts']) {
        assert.ok(html.includes('data-act="'+tool+'"'), tool);
      }
      assert.ok(html.includes(lang==='zh'?'定时发帖':'Schedule'));
      assert.ok(html.includes('href="https://github.com/KYRIE66nb/X-Growth-Studio" target="_blank" rel="noopener noreferrer"'));
      assert.equal((html.match(/GitHub Star/g)||[]).length,1);
      assert.ok(html.includes((lang==='zh'?'开源版 · ':'Open source · ')+manifest.version));
      assert.ok(!html.includes('premium_sign_up'));
      if (tab==='me') {
        assert.ok(html.includes(lang==='zh'?'未知':'Unknown'));
        assert.ok(html.includes('data-act="open-exposure" data-v="7d"'));
        assert.ok(html.includes('data-act="open-exposure" data-v="today"'));
        assert.ok(html.includes('data-act="sort"'));
        assert.ok(html.includes('data-act="range"'));
        assert.ok(html.includes(view.LINKS.rewards));
      } else if(tab==='radar') {
        assert.ok(html.includes('data-act="radar-sync"'));
      } else {
        assert.ok(html.includes('data-act="bm-add-submit"'));
        assert.ok(html.includes('data-act="bm-pack-import-open"'));
      }
    }
  });
  test('Settings offer official xAI setup without webpage quota claims in '+lang,()=>{
    const html=render(lang,'me',{grokQuota:{remainingPct:0}},{aiProvider:'x-grok',xaiModel:'model<abc>'},{showSettings:true,settingsTab:'spirit'});
    for (const id of ['x-grok','grok-web','glm','openai-compatible']) assert.ok(html.includes('data-v="'+id+'"'));
    assert.ok(html.includes('xAI'));
    assert.ok(html.includes('model&lt;abc&gt;'));
    assert.ok(html.includes('data-act="open-api-options"'));
    assert.ok(html.includes('data-act="save-settings"'));
    assert.ok(html.includes('data-set-str="aiBaseUrl"'));
    assert.ok(!/免费|额度|refresh-grok-quota|free usage|weekly quota|no key needed/i.test(html));
  });
  test('Populated overview preserves real views and share controls in '+lang,()=>{
    const html=render(lang,'me',{followers:1101,verifiedFollowers:57,daily:{'2026-12-14':{imp:9900,impV:1234}}});
    assert.ok(html.includes('1,101'));
    assert.ok(html.includes('1,234'));
    assert.ok(html.includes('data-act="share"'));
  });
}
test('All files referenced in the manifest are available locally',()=>{
 const files = [manifest.background.service_worker,manifest.options_ui.page,...Object.values(manifest.icons),
 ...manifest.content_scripts.flatMap(c=>c.js),...manifest.web_accessible_resources.flatMap(b=>b.resources)];
 for(const f of files)assert.ok(fs.existsSync(path.join(__dirname,'..',f)),f);
});
test('Unreported metrics are not shown as zero or replaced by another metric',()=>{
  const m = view.buildModel({...store.emptyAccount('demo'),daily:{'2026-12-14':{impV:531},'2026-12-15':{impV:0}}}, {...store.DEFAULT_SETTINGS,lang:'en'},Date.parse('2026-12-15T08:00:00Z'));
  assert.equal(m.daily7.at(-1).impV,0);
  assert.equal(m.daily7.at(-1).imp,null);
  assert.equal(m.daily7[0].impV,null);
  const html=view.renderExposureModalInner(m,{scope:'7d', chartMetric:'imp'},{});
  assert.ok(html.includes('Unknown'));
  assert.ok(!html.includes('exp-chart-peak'));
  assert.ok(html.includes('531 verified'));
  assert.ok(!html.includes('+531'));
});

test('a visible daily total needs no hourly history and unknown interactions stay unknown', () => {
  const now = Date.parse('2026-12-15T08:00:00Z');
  const account = {...store.emptyAccount('Demo'), daily:{'2026-12-15':{imp:6549,impV:412}},
    posts:[{id:'123',text:'sample',createdAt:now-5000,impressions:1200,kind:'post'}]};
  const settings = {...store.DEFAULT_SETTINGS,lang:'zh',timezone:'Asia/Shanghai'};
  const m = view.buildModel(account,settings,now);
  assert.equal(m.today.total,6549);
  assert.equal(m.today.estVerified,412);
  assert.equal(m.today.measuredToday,true);
  assert.equal(m.top[0].rate,null);
  const html = view.render(m,{});
  assert.match(html,/互动 —/);
  assert.doesNotMatch(html,/NaN|undefined/);
  assert.match(html,/认证粉丝/);
  const next = view.buildModel(account,settings,now+86400000);
  assert.equal(next.today,null);
});

test('an article that only has a native article ID keeps its article link',()=>{
  const now = Date.parse('2026-12-15T08:00:00Z');
  const account={...store.emptyAccount('Demo'),posts:[{kind:'article',id:'321',articleId:'321',text:'Article',createdAt:now-15000,impressions:340}]};
  assert.equal(view.buildModel(account,{...store.DEFAULT_SETTINGS,tab:'article'},now).top[0].url,'https://x.com/Demo/article/321');
});

test('the panel, collapsed view, welcome badge and share cards use the owner portrait',()=>{
  const share=require('../src/content/share');
  const avatar='https://pbs.twimg.com/profile_images/1/demo_normal.jpg';
  const account={...store.emptyAccount('Demo'),avatar,displayName:'Studio Demo'};
  const m=view.buildModel(account,store.DEFAULT_SETTINGS,Date.now());
  for(const ui of [{},{collapsed:true},{celebrateModal:true}]) {
    assert.ok(view.render(m,ui).includes('src="'+avatar+'"'));
  }
  assert.equal(share.collect(m).avatar,avatar);
  assert.equal(share.collectExposure(m,{scope:'7d'}).avatar,avatar);
  for(const avatar of ['', 'chrome-extension://demo/icons/icon128.png','https://example.org/other.png']){
    const html=render('zh','me',{...account,avatar});
    assert.match(html,/class="avatar owner-initial"[^>]*>D<\/span>/);
    assert.doesNotMatch(html,/icon128.png|example.org/);
  }
});
