/* UI for the source distribution. All strings inserted into the panel are escaped. */
(function(root) {
  'use strict';
  let zh = true;
  const L = (cn, en) => zh ? cn : en;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[c]);
  function setLang(lang) { zh = /^zh/i.test(lang); }

  function panel({ owner, logo, version, dark, custom }) {
    const tools = [
      ['hot', 'M13 3c1 5-4 6-3 10 2 0 4-1 5-4 5 4 6 12-3 12S2 12 7 8c0 2 0 3 1 3 0-4 4-5 5-8Z',
        L('发现热门帖','Discover popular posts'),L('中英文分区检索，编辑回复草稿','Explore by language and draft replies')],
      ['similar','M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Z',
        L('找 30 条同类帖','Find 30 similar posts'),L('从一条参考帖出发，寻找相关讨论','Start with a post and find related discussions')],
      ['schedule','M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18m-9 3v3l2 1',
        L('定时草稿','Schedule a draft'),L('指定准备时间，预览或查看已存草稿','Prepare later or review your saved drafts')]
    ];
    return `<style>
    :host{all:initial;position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:calc(100vw - 40px)}
    *{box-sizing:border-box}
    section{--fg:#16213d;--muted:#586882;--line:#dce5ef;--soft:#f4f8fc;--accent:#13674f;
      width:364px;max-width:100%;max-height:calc(100dvh - 48px);overflow:auto;background:white;
      font:14px/1.5 system-ui,sans-serif;color:var(--fg);box-shadow:0 10px 36px #0d24421c,0 2px 6px #0d244208;border:1px solid var(--line);border-radius:20px}
    section.dark{background:#121b2b;--fg:#eef2ff;--muted:#b0bfd4;--line:#323f54;--soft:#1d2b40;--accent:#5be8b2}
    button,a{cursor:pointer;color:inherit;font:inherit;border:0;background:none}
    button:focus-visible,a:focus-visible{outline:2px solid #1883ef;outline-offset:2px}
    header,footer,.row,.chip{display:flex;align-items:center;gap:11px}
    header{padding:20px 18px 16px}header b{font-size:17px;letter-spacing:-.4px}
    header img{width:40px}small{display:block;color:var(--muted);font-size:12px;margin-top:2px}
    header button{margin-left:auto;font-size:23px;line-height:30px;border-radius:8px;width:32px}
    header button:hover,.row:hover{background:var(--soft)}
    .row{width:calc(100% - 20px);text-align:left;padding:14px 9px;margin:0 10px;border-radius:12px}
    .row svg{color:#2a60bc;background:#eaf2ff;padding:8px;border-radius:11px;flex:none}
    .row:first-child svg{color:#c25727;background:#fff2e8}.row:last-child svg{color:#146758;background:#ddfaed}
    .row:after{content:'›';margin-left:auto;color:var(--muted);font-size:19px}
    .model{display:flex;align-items:center;justify-content:space-between;margin:14px 17px 16px;background:var(--soft);padding:10px 12px;border-radius:12px;font-size:13px}
    .model button{color:var(--accent);font-weight:650}
    footer{border-top:1px solid var(--line);justify-content:space-between;padding:13px 18px;font-size:12px;color:var(--muted)}
    .chip{text-decoration:none;gap:5px;color:var(--fg);border:1px solid var(--line);border-radius:9px;padding:5px 10px;font-weight:650}
    .chip:hover{background:var(--soft)}.chip svg{color:#da9004}p{margin:6px 20px}
    </style><section class="${dark?'dark':''}" aria-label="X Growth Studio">
      <header><img src="${esc(logo)}" alt=""><div><b>X Growth Studio</b>
      <small>${owner?'@'+esc(owner):L('请先登录 X，再打开面板','Sign in to X and reopen the panel')}</small></div>
      <button data-tool="close" aria-label="${L('关闭','Close')}">×</button></header>
      ${owner?`<main>${tools.map(([id,path,title,desc])=>`<button class="row" data-tool="${id}">
      <svg viewBox="0 0 24 24" width="38" height="38" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" fill="none" stroke-width="1.9" aria-hidden="true"><path d="${path}"/></svg>
      <span><b>${title}</b><small>${desc}</small></span></button>`).join('')}</main>`:''}
      <div class="model"><span>${custom?L('自定义 API','Custom API'):'GLM-5.3-Flash'}</span><button data-tool="settings">${L('模型设置','Model settings')} ↗</button></div>
      <p role="status"></p>
      <footer class="foot"><span>${L('开源版','Open source')} · ${esc(version)}</span>
        <a class="chip xgs-star" href="https://github.com/KYRIE66nb/X-Growth-Studio" target="_blank" rel="noopener noreferrer" title="${L('在 GitHub 上查看项目并点 Star', 'View and star the project on GitHub')}"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.8l3.1 6.4 7.1 1-5.1 5 1.2 7.1-6.3-3.4-6.3 3.4 1.2-7.1-5.1-5 7.1-1Z"/></svg>GitHub Star</a>
      </footer>
    </section>`;
  }
  const view={panel,L,esc,setLang};
  if(typeof module!=='undefined' && module.exports) module.exports=view;
  else root.XP=Object.assign(root.XP||{},{view});
})(globalThis);
