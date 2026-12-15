const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const view = require('../src/content/view');
const manifest = require('../manifest.json');
for(const lang of ['zh','en']) test('Project link, controls and safe labels in '+lang,()=>{
  view.setLang(lang);
  const html = view.panel({owner:'demo<bad>',logo:'logo',version:manifest.version});
  assert.match(html,/demo&lt;bad&gt;/);
  assert.match(html,/data-tool="similar"/);
  assert.match(html,/data-tool="schedule"/);
  assert.match(html,/data-tool="hot"/);
  assert.ok(html.includes(lang==='zh'?'定时草稿':'Schedule a draft'));
  assert.ok(html.includes('href="https://github.com/KYRIE66nb/X-Growth-Studio" target="_blank" rel="noopener noreferrer"'));
  assert.equal((html.match(/GitHub Star/g)||[]).length,1);
  const unavailable=view.panel({owner:'',version:manifest.version});
  assert.ok(!unavailable.includes('data-tool="schedule"'));
  assert.ok(unavailable.includes('data-tool="settings"'));
});
test('All files referenced in the manifest are available locally',()=>{
 const files = [manifest.background.service_worker,manifest.options_ui.page,...Object.values(manifest.icons),
 ...manifest.content_scripts.flatMap(c=>c.js),...manifest.web_accessible_resources.flatMap(b=>b.resources)];
 for(const f of files)assert.ok(fs.existsSync(path.join(__dirname,'..',f)),f);
});
