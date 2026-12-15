/* Content script in the extension's isolated world. */
(() => {
  'use strict';
  const {view, aiBrain, scheduledPosts, openDiscovery} = window.XP;
  const {L} = view;
  const runtime = chrome.runtime;
  let panel = null;
  let revision = 0;
  const account = () => {
    const link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    return /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(link?.getAttribute('href'))?.[1] || '';
  };
  const sameAccount = owner => !!owner && account().toLowerCase() === owner.toLowerCase();
  async function loadSettings() {
    const {settings} = await chrome.storage.local.get('settings');
    return {aiProvider:'glm', lang:'auto', ...settings};
  }
  function brain(settings) {
    return aiBrain.createBrain({
      getSettings:()=>settings, L,
      sendRuntimeMessage:msg=>runtime.sendMessage(msg),
      loadAiKey:async()=> (await chrome.storage.local.get('xgsModelKey')).xgsModelKey || ''
    });
  }
  function close() { panel?.remove(); panel = null; }
  async function toggle() {
    if (panel?.isConnected) { close(); return; }
    const settings = await loadSettings();
    const owner = account();
    const currentRevision = revision;
    const current = () => currentRevision === revision && sameAccount(owner);
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const custom = settings.aiProvider === 'openai-compatible';
    view.setLang(settings.lang === 'auto' ? document.documentElement.lang || navigator.language : settings.lang);
    panel = document.createElement('div');
    const shadow = panel.attachShadow({mode:'closed'});
    shadow.innerHTML = view.panel({owner, logo:runtime.getURL('icons/icon48.png'),
      version:runtime.getManifest().version, dark, custom});
    shadow.addEventListener('click', async event => {
      const tool = event.target.closest('[data-tool]')?.dataset.tool;
      if (!tool) return;
      if (tool === 'close') return close();
      if (tool === 'settings') return runtime.sendMessage({type:'harvey:options'});
      if (!current()) {
        shadow.querySelector('[role=status]').textContent=L('账号或设置已变化，请重新打开。','Account or settings changed. Reopen the panel.');
        return;
      }
      const generate = brain(settings).generate;
      if (tool === 'schedule') return scheduledPosts.open({owner, settings, dark, current, generate});
      openDiscovery({owner, acct:{}, generate, isCurrent:current, dark,
        customReady:custom && aiBrain.isProviderReady(settings), defaultGlm:!custom, hot:tool==='hot'});
    });
    document.body.append(panel);
  }
  chrome.storage.onChanged.addListener((changes, area)=>{
    if (area==='local' && (changes.settings || changes.xgsModelKey || changes.xguruGlmKey)) {
      revision++;
      close();
    }
  });
  runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== runtime.id) return false;
    if (msg?.type === 'harvey:toggle-panel') {
      toggle().then(()=>respond({ok:true}),()=>respond({ok:false}));
      return true;
    }
    if (msg?.type === 'xguru:schedule-ready') {
      respond({ok:sameAccount(msg.owner)});
      return false;
    }
    if (msg?.type !== 'xguru:schedule-run') return false;
    const job = msg.job;
    const verify = async () => {
      const {xguruScheduledPosts:jobs} = await chrome.storage.local.get('xguruScheduledPosts');
      if (!jobs?.some(j=>j.id===job.id && j.owner===job.owner && j.when===job.when && j.status==='running')) {
        throw Error('Schedule is no longer active');
      }
      return loadSettings();
    };
    scheduledPosts.execute(job,{current:sameAccount,loadSettings:verify,L,
      generate:(prompt,options)=>brain(options.settings).generate(prompt,options)
    }).then(respond, error=>respond({ok:false,error:error.message}));
    return true;
  });
})();
