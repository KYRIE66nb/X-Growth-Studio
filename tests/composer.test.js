'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const reader = require('../src/content/discovery-reader');
const source = fs.readFileSync(require.resolve('../src/content/composer'), 'utf8');

function element(attrs={}, children={}, text='') {
  return {isConnected:true, innerText:text, textContent:text, getAttribute:k=>attrs[k]??null,
    closest:()=>null, checkVisibility:()=>!attrs.hidden,
    querySelectorAll:s=>children[s]||[], querySelector(s){return this.querySelectorAll(s)[0]||null;}};
}
function card(id,opts={}) {
  const button=element({'aria-disabled':opts.disabled?'true':'false'});
  const badge=element();
  const header=element({}, {'[data-testid="icon-verified"]':opts.unverified ? [] : [badge]}, 'Author @author');
  const body=element({}, {}, opts.body||'Testing this product');
  const link=element({href:'/author/status/'+id});
  const time=element({datetime:'2026-01-15T10:30:00Z'});
  const node=element({},{
    '[data-testid="promotedIndicator"], [data-testid="replyingTo"]':opts.comment?[element()]:[],
    '[data-testid="User-Name"]':[header], '[data-testid="tweetText"]':[body],
    'time[datetime]':[time], '[data-testid="reply"]':[button],
  });
  for(const el of [header,body,time,button]) {
    el.closest=s=>s==='article'?node:el===time&&s==='a[href]'?link:null;
  }
  return {node,button};
}
function fixture(opts={}) {
  const reply=opts.reply!==false;
  const job={owner:'Demo',text:'Sample note', ...(reply?{replyToId:'42',authorHandle:'author'}:{})};
  const location=new URL('https://x.com/'+(reply?'author/status/42':'home'));
  const target=card('42',opts);
  const cards=[card('41').node,target.node];
  const attachment = element({}, opts.media ? { 'img, video, [role="progressbar"], [style*="blob:"]':[element()] } : {});
  const children={
    'article[data-testid="tweet"]':cards,
    '[data-testid="attachments"]':opts.placeholder?[attachment]:[],
    'a[data-testid="AppTabBar_Profile_Link"]':[element({href:'/Demo'})],
    '[role="dialog"]':opts.busy?[element()]:[],
    '[data-testid="tweetTextarea_0"]':[element({}, {}, opts.draft||'')],
  };
  const document=element({},children);
  document.defaultView={getComputedStyle:()=>({fill:'rgb(29, 155, 240)'})};
  document.visibilityState='hidden';
  const calls=[];
  let authorizations=0;
  const controls={
    current:owner=>owner==='Demo',
    beforeSubmit:async()=>{authorizations++;return true;},
  };
  const XP={discoveryReader:reader,insights:opts.insights,share:{async fillComposerText(text,config){
    calls.push({text,config});
    location.pathname='/compose/post';
    const modalCard=card(opts.modalId||'42');
    children['[role="dialog"]']=[element({},{
      'article[data-testid="tweet"]':reply?[modalCard.node]:[],
      '[data-testid="attachments"]':opts.modalPlaceholder?[attachment]:[],
    })];
    if (opts.onOpen) opts.onOpen({location,document,controls,children,target});
    if(!await config.beforeSubmit())return {ok:false,reason:'cancelled'};
    if (opts.throw) throw Error('Interrupted');
    return opts.result||{ok:true,published:true,publicUrl:'https://x.com/Demo/status/100'};
  }}};
  const context=vm.createContext({document,location,XP,URL,Date,setTimeout,clearTimeout});
  context.window=context;
  vm.runInContext(source,context);
  return {job,controls,document,location,target,calls,children,authorizations:()=>authorizations,
    run:()=>context.XP.composer.send(job,controls)};
}

test('post and reply use strict mode and require one last approval',async()=>{
  for(const reply of [false,true]){
    const f=fixture({reply});
    const res=await f.run();
    assert.equal(res.ok,true,res.error);
    assert.equal(res.publicUrl,'https://x.com/Demo/status/100');
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].text,f.job.text);
    assert.equal(f.calls[0].config.strict,true);
    assert.equal(f.calls[0].config.autoPublish,true);
    // Hidden-tab timers fire about once a second. Three matching reads need well over three seconds.
    assert.ok(f.calls[0].config.timings.textPasteTimeout>=5000);
    assert.equal(f.calls[0].config.replyButton,reply?f.target.button:undefined);
    assert.equal(f.authorizations(),1);
  }
});

test('refuses an occupied composer, existing draft, disabled reply, non-blue target and self-reply',async()=>{
  for(const opts of [{busy:true},{draft:'Do not replace'},{disabled:true},{unverified:true},{self:true}]){
    const f=fixture(opts);
    if(opts.self)f.job.authorHandle='Demo';
    assert.equal((await f.run()).ok,false,JSON.stringify(opts));
    assert.equal(f.calls.length,0);
  }
});

test('a malformed command, account, different destination or visible tab never opens an editor',async()=>{
  for(const change of [f=>f.job.owner='Other',f=>f.job.replyToId='44',f=>f.job.authorHandle='Other',
    f=>f.job.text='   ', f=>f.location.hostname='example.com',f=>f.document.visibilityState='visible',
    f=>delete f.controls.beforeSubmit,f=>delete f.job.authorHandle]){
    const f=fixture();
    change(f);
    assert.equal((await f.run()).ok,false);
    assert.equal(f.calls.length,0);
  }
});

test('refuses confirmation if the target or account changes, user activates a tab, or approval fails',async()=>{
  for(const opts of [{modalId:'43'},{onOpen:({document})=>document.visibilityState='visible'},
    {onOpen:({location})=>location.pathname='/search'},{onOpen:({target})=>target.node.isConnected=false},
    {cancel:true},{switch:true}]){
    const f=fixture(opts);
    if(opts.cancel)f.controls.beforeSubmit=async()=>false;
    if(opts.switch)f.controls.beforeSubmit=async()=>{f.children['a[data-testid="AppTabBar_Profile_Link"]']=[element({href:'/Other'})];return true;};
    assert.equal((await f.run()).ok,false,JSON.stringify(opts));
    assert.equal(f.calls.length,1);
  }
});

test('waits for a late target and prevents concurrent submission on one page',async()=>{
  const f=fixture();
  const cards=f.children['article[data-testid="tweet"]'];
  const late=cards.pop();
  const first=f.run();
  const second=f.run();
  cards.push(late);
  assert.equal((await second).ok,false);
  assert.equal((await first).ok,true);
  assert.equal(f.calls.length,1);
});

test('ambiguous outcomes are never retried and external or unrelated receipt links are discarded',async()=>{
  for(const opts of [{throw:true},{result:{ok:true}},{result:{ok:false,needsCheck:true}}]){
    const f=fixture(opts);
    const res=await f.run();
    assert.equal(res.ok,false);
    assert.equal(res.needsCheck,true);
    assert.equal(f.calls.length,1);
  }
  for(const publicUrl of ['https://example.org/Demo/status/1','https://x.com/other/status/2']){
    const f=fixture({result:{ok:true,published:true,publicUrl}});
    const res=await f.run();
    assert.equal(res.publicUrl,undefined);
  }
});

test('reply patrol accepts blue comments addressed to the owner only for the exact selected comment', async()=>{
  const comment={id:'42',authorHandle:'author',text:'Testing this product',isReply:true,isBlueVerified:true,inReplyToScreenName:'Demo'};
  for(const [patch,ok] of [[{},true],[{isBlueVerified:false},false],[{id:'41'},false],[{authorHandle:'wrong'},false],[{inReplyToScreenName:'SomeoneElse'},false]]){
    const f=fixture({comment:true,insights:{read:()=>({handle:'demo',comments:[{...comment,...patch}]})}});
    assert.equal((await f.run()).ok,ok);
    assert.equal(f.calls.length,Number(ok));
  }
});

test('an empty attachment slot is idle, a pending upload in the page or dialog blocks submission',async()=>{
  for(const opts of [{placeholder:true},{modalPlaceholder:true}]){
    for(const media of [false,true]){
      const f=fixture({...opts,media});
      assert.equal((await f.run()).ok,!media);
      assert.equal(f.authorizations(),Number(!media));
    }
  }
});
