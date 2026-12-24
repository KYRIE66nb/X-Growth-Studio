'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require.resolve('../src/content/grok-web'),'utf8');
const prompt='评论各不相同。\n只输出 JSON。\n'+JSON.stringify({candidates:[{id:'1001',text:'Hello 👋 你好'}]});
function composer(mode, response, preceding=[], render) {
  const listeners=new Map();
  let now=1000, listener, clicks=0, pasted=0, focus, caret, pressed=false, toggles=0;
  const el=props=>({isConnected:true,getClientRects:()=>[{}],closest:()=>null,...props});
  const button=(name,click)=>el({click,getAttribute:key=>key==='aria-label'?name:key==="aria-pressed"?String(pressed):null});
  const privacy=button('Private',()=>{toggles++;pressed=mode!=='privateOff';});
  const submit=button('Send',()=>{clicks++;});
  const fieldset=el({querySelectorAll:()=>mode==='missing'?[]:[submit]});
  function blank() {
    return el({tagName:'DIV',isContentEditable:true,innerText:'',closest:s=>s==='fieldset'?fieldset:null,
      matches:s=>s.includes('data-lexical-editor'),focus(){focus=this;},querySelector:()=>null,
      contains(node){return node===this;},
      dispatchEvent(e) {
        if(e.type!=='paste')return;
        assert.equal(pressed,true);
        assert.equal(focus,this);assert.equal(caret,this);
        const data=e.clipboardData.getData('text/plain');
        assert.equal(data,prompt);
        pasted++;
        if(mode==='empty')return;
        if(mode==='remount'&&pasted===1){field=blank();return;}
        this.innerText=mode==='partial'?data.slice(5):data;
        submit.disabled=mode==='disabled';
      }
    });
  }
  let field=blank();
  const retry=button('Regenerate',()=>{});
  const paragraph=el({tagName:'P'});
  Object.defineProperty(paragraph,'innerText',{get:()=>response(now)});
  const trace=el({parentElement:{nextElementSibling:null},querySelector:()=>null,
    querySelectorAll:s=>s==='p,pre'?[paragraph]:[],
    cloneNode:()=>({querySelectorAll:()=>[],textContent:''})});
  const traces=preceding.map(text=>({...trace,querySelectorAll:s=>s==='p,pre'?[{...paragraph,innerText:text}]:[]}));
  traces.push(trace);
  const hidden=()=>document.visibilityState==='hidden';
  const answer=el({querySelectorAll:s=>s.startsWith('button')?(mode==='toolbar' && hidden()?[]:[retry]):traces});
  const user=el({nextElementSibling:answer,querySelectorAll:()=>mode==='noQuote' || (mode==='lostQuote' && now>=19000)
    ? [] : [{textContent:mode==='wrongQuote'?'another request':prompt}]});
  const region=el({getAttribute:()=> 'Conversation',querySelector:()=>mode==='busy' && hidden(),querySelectorAll:()=>[user]});
  const stop=button('Stop generating',()=>{});
  const scope=el({querySelectorAll:s=>s.includes('fieldset')?[field]:s.startsWith('button')?
    (mode==='stop' && clicks && hidden()?[privacy,stop]:[privacy]):
    clicks && response ? [region]:[]});
  const document={
    visibilityState:'hidden',addEventListener(k,fn){listeners.set(k,fn);},removeEventListener(k){listeners.delete(k);},
    querySelector:()=>el({getAttribute:()=>'/Demo'}),
    querySelectorAll:s=>s.includes('Grok')?[scope]:[],
    execCommand(){return true;}, // Browser reports success without the editor accepting any text.
    createRange:()=>({selectNodeContents(el){this.el=el;},collapse(){}})
  };
  const window={getSelection:()=>({anchorNode:caret,removeAllRanges(){caret=null;},addRange(range){caret=range.el;}})};
  const chrome={runtime:{id:'test',sendMessage:async msg=>render(msg,document,listeners,now),onMessage:{addListener:fn=>{listener=fn;}}}};
  const ctx={location:new URL('https://x.com/i/grok'),document,window,top:window,chrome,
    Date:{now:()=>now},setTimeout(fn,ms){now+=mode==='throttled' && now>=18000?5000:ms;queueMicrotask(fn);},
    DataTransfer:class extends Map {setData(k,v){this.set(k,v);}getData(k){return this.get(k);}},
    ClipboardEvent:class {constructor(type,opts){this.type=type;Object.assign(this,opts);}}};
  vm.runInNewContext(src,ctx);
  const write=(extra={})=>new Promise(resolve=>listener({...extra,type:'xgs:grok-write',owner:'Demo',prompt,deadline:extra.deadline ?? now+20000},{id:'test'},resolve));
  return {write,stats:()=>({clicks,pasted,toggles})};
}
test('a private Lexical composer receives the entire multiline batch once and never resubmits on answer timeout',async()=>{
  const f=composer('ok');
  const res=await f.write();
  assert.equal(res.timedOut,true);
  assert.equal(res.code,undefined);
  assert.deepEqual(f.stats(),{clicks:1,pasted:1,toggles:1});
  assert.match((await f.write()).error,/重复提交/);
  assert.equal(f.stats().clicks,1);
});
test('an empty replacement editor also gets one complete paste, with only one submit',async()=>{
  const f=composer('remount');
  await f.write();
  assert.deepEqual(f.stats(),{clicks:1,pasted:2,toggles:1});
});
test('a closed private mode, empty/partial text and unavailable send controls fail at distinct stages, without submission',async()=>{
  for(const [mode,why] of [['privateOff',/私密模式/],['partial',/不完整/],['empty',/未接收/],['disabled',/未启用/],['missing',/未找到.*发送按钮/]]) {
    const f=composer(mode);
    const res=await f.write();
    assert.equal(res.code,'grok_page_incompatible');
    assert.match(res.error,why);
    assert.equal(f.stats().clicks,0);
    if(mode==='privateOff')assert.equal(f.stats().pasted,0);
    if(mode==='partial')assert.equal(f.stats().pasted,1);
  }
});

test('opening X cannot start any page-load analysis or automatic patrol in the web Grok provider',()=>{
  const source=fs.readFileSync(require.resolve('../src/content/main'),'utf8');
  const ctx={settings:{aiProvider:'grok-web'},handle:'Demo',acct:{handle:'Demo'},activeOwner:()=>true,AB:require('../src/core/ai-brain'),RG:{shouldAutoPeekReplies:()=>true},HOME_PATH:/home/,
    location:{pathname:'/home'},document:{visibilityState:'visible'},ui:{replyGuard:{}},isRateLimited:()=>false,
    currentTz:()=> 'Asia/Shanghai',rgLastAutoCheckAt:0,scans:0};
  ctx.runReplyGuardScan=()=>ctx.scans++;
  vm.runInNewContext(source.slice(source.indexOf('  function isAiProviderAutoReady'),source.indexOf('  function scheduleTopFormulaCheck'))+
    source.slice(source.indexOf('  function checkReplyGuardAutoScan'),source.indexOf('  async function regenerateOneReplyGuardCard')),ctx);
  for (const provider of ['grok-web','glm','openai-compatible']) {
    ctx.settings={autoFormula:true,aiModel:'test',aiProvider:provider,aiBaseUrl:'https://example.org'};
    ctx.scans=0;ctx.rgLastAutoCheckAt=0;
    ctx.checkReplyGuardAutoScan();
    const optIn=['glm','openai-compatible'].includes(provider);
    assert.equal(ctx.scans,optIn?1:0);
    assert.equal(ctx.isAiProviderAutoReady(),optIn);
  }
});

test('early Regenerate and repeated identical frames never close a streaming reply batch',async()=>{
  const complete='R01=A solid way to compare both fees.\nXGSEND';
  const f=composer('ok',now=>now<4200?'R01=A solid':complete);
  const result=await f.write({replyBatch:true,keepOnReadError:true});
  assert.equal(result.text,complete);
  assert.equal(f.stats().clicks,1);
});
test('a stalled last line times out once without returning it as a finished reply',async()=>{
  const f=composer('ok',()=> 'R01=Why is the same fee charged on both');
  const result=await f.write({replyBatch:true,keepOnReadError:true});
  assert.equal(result.ok,false);
  assert.equal(result.timedOut,true);
  assert.equal(result.preserveTab,true);
  assert.equal(f.stats().clicks,1);
});
test('ordinary short posts also wait past a short pause, without needing a reply marker',async()=>{
  const f=composer('ok',now=>now<2600?'Almost':'Almost ready to test the new feature.');
  const result=await f.write();
  assert.equal(result.text,'Almost ready to test the new feature.');
  assert.equal(f.stats().clicks,1);
});

test('a rendered reply split into adjacent numbered blocks includes neither earlier analysis nor suggestions',async()=>{
  const rows=['R01=How does this compare to last month?', 'R02=SKIP'];
  const f=composer('ok',()=> 'XGSEND',['Earlier analysis',...rows]);
  const result=await f.write({replyBatch:true});
  assert.equal(result.ok,true);
  assert.equal(result.text.split(/\s*\n\s*/).join(' '),rows.join(' ')+' XGSEND');
  assert.equal(f.stats().clicks,1);
});
test('other kinds of writing continue to use only the final answer block',async()=>{
  const f=composer('ok',()=> 'A final post.', ['R01=Do not include this.']);
  const result=await f.write();
  assert.equal(result.text,'A final post.');
});

test('a hidden final paragraph stops at Longer until the same tab is shown for reading only',async()=>{
  const partial='R01=SKIP R02=What about fees? R03=Does that include gas? R04=Any recent updates? R05=Longer';
  const complete=partial+' sessions take some planning. XGSEND';
  let renders=0,live=false;
  const f=composer('ok',()=>live?complete:partial,[],async(msg,doc,listeners)=>{
    assert.equal(msg.type,'xgs:grok-render');
    renders++;
    doc.visibilityState='visible';
    listeners.get('visibilitychange')();
    live=true;
    return {ok:true};
  });
  const res=await f.write({replyBatch:true,renderId:'task'});
  assert.equal(res.text,complete);
  assert.equal(renders,1);
  assert.equal(f.stats().clicks,1);
});
test('clicking a temporarily shown Grok reply keeps the tab and stops reading',async()=>{
  let live=false;
  const f=composer('ok',()=>live?'R01=Please keep this draft. XGSEND':'R01=Please',[],async(msg,doc,listeners)=>{
    doc.visibilityState='visible';
    listeners.get('visibilitychange')();
    listeners.get('pointerdown')({isTrusted:true});
    live=true;
    return {ok:true};
  });
  const res=await f.write({replyBatch:true,renderId:'task'});
  assert.equal(res.ok,false);
  assert.equal(res.preserveTab,true);
  assert.equal(res.text,undefined);
  assert.equal(f.stats().clicks,1);
});
test('numbered keyword traces are joined, and fully rendered responses need no activation',async()=>{
  let renders=0;
  const f=composer('ok',()=> 'XGSEND',['analysis','Q01=ETH','Q02=Ethereum'],async()=>{renders++;});
  const res=await f.write({replyBatch:true,renderId:'task'});
  assert.equal(res.text,'Q01=ETH\nQ02=Ethereum\nXGSEND');
  assert.equal(renders,0);
});
test('timed out partial text is diagnostic only and never an accepted result',async()=>{
  const f=composer('ok',()=> 'Q01=BTC Q02=block');
  const res=await f.write({replyBatch:true});
  assert.equal(res.ok,false);
  assert.equal(res.text,undefined);
  assert.equal(res.partial,'Q01=BTC Q02=block');
  assert.equal(f.stats().clicks,1);
});

test('a paused scheduled post waits through a long freeze even with Regenerate shown',async()=>{
  const complete='XGSPOST Check the site address before signing. XGSEND';
  const f=composer('ok',now=>now<5400?'Web3新手记':complete);
  const res=await f.write({scheduledPost:true});
  assert.equal(res.ok,true);
  assert.equal(res.text,complete);
  assert.equal(f.stats().clicks,1);
});
test('a scheduled post needs both delimiters, not an apparent ending, skip or JSON',async()=>{
  for (const text of ['Web3新手记','XGSPOST Do not sign.', 'Never sign first. XGSEND','SKIP','["pretend post"]']) {
    const f=composer('ok',()=>text);
    const res=await f.write({scheduledPost:true});
    assert.equal(res.ok,false,text);
    assert.equal(res.timedOut,true);
    assert.equal(res.text,undefined);
    assert.equal(f.stats().clicks,1);
  }
});
test('a scheduled post can span adjacent blocks with an explicit start, excluding earlier analysis',async()=>{
  const f=composer('ok',()=> 'XGSEND',['Analysis to exclude','XGSPOST','Check the address before signing.']);
  const res=await f.write({scheduledPost:true});
  assert.equal(res.ok,true);
  assert.equal(res.text.replace(/\s+/g,' '),'XGSPOST Check the address before signing. XGSEND');
});
test('a frozen schedule resumes on the same tab and submits once',async()=>{
  let shows=0;
  const f=composer('ok',()=> shows?'XGSPOST Always check the site address before signing. XGSEND':'XGSPOST Always check',[],async(msg,doc,events)=>{
    shows++;
    doc.visibilityState='visible';
    events.get('visibilitychange')();
    return {ok:true};
  });
  const res=await f.write({scheduledPost:true,renderId:'task'});
  assert.equal(res.text,'XGSPOST Always check the site address before signing. XGSEND');
  assert.equal(shows,1);
  assert.equal(f.stats().clicks,1);
});

test('a verified pending conversation can resume even without a finished answer toolbar',async()=>{
  for (const mode of ['toolbar','busy','stop']) {
    let renders=0;
    const text='XGSPOST Never open an unknown link. XGSEND';
    const f=composer(mode,()=>text,[],async(msg,doc,events)=>{
      renders++;
      doc.visibilityState='visible';
      events.get('visibilitychange')();
      return {ok:true};
    });
    const res=await f.write({scheduledPost:true,renderId:'task'});
    assert.equal(renders,1,mode);
    assert.equal(res.text,text,mode);
    assert.equal(f.stats().clicks,1);
  }
});
test('only an explicit temporary denial retries showing the same page, never the prompt',async()=>{
  const partial='Q01=城市骑行 周末路线 Q';
  const full='Q01=城市骑行 Q02=周末路线 XGSEND';
  for (const retry of [true,false]) {
    const calls=[];
    const f=composer('ok',now=>calls.length===2 && now-calls[1]>=4200?full:partial,[],async(msg,doc,events,now)=>{
      calls.push(now);
      if (calls.length===1) return {ok:false,retryable:retry};
      doc.visibilityState='visible';
      events.get('visibilitychange')();
      return {ok:true};
    });
    const res=await f.write({replyBatch:true,renderId:'task'});
    assert.equal(calls.length,retry?2:1);
    if (retry) {
      assert.ok(calls[1]-calls[0]>=3000);
      assert.equal(res.text,full);
    } else {
      assert.equal(res.partial,partial);
      assert.equal(res.timedOut,true);
    }
    assert.equal(f.stats().clicks,1);
  }
});
test('incomplete response is classified only after a verified, marked draft times out',async()=>{
  for (const [text,scheduledPost] of [['Q01=城市骑行 周末路线 Q',false],['R01=Longer',false],['XGSPOST Here is',true]]) {
    const f=composer('ok',()=>text);
    const res=await f.write({scheduledPost,replyBatch:!scheduledPost});
    assert.equal(res.code,'grok_incomplete',text);
    assert.equal(res.timedOut,true);
    assert.equal(res.ok,false);
    assert.equal(res.text,undefined);
    assert.equal(res.partial,scheduledPost?undefined:text);
    assert.equal(f.stats().clicks,1);
  }
});
test('an unverified prompt, generator still busy, service refusal or other text never qualifies for backup',async()=>{
  for (const [mode,text,scheduledPost] of [
    ['noQuote','Q01=ETH'],['throttled','Q01=ETH'],['lostQuote','R01=Half'],['wrongQuote','R01=Half'],
    ['toolbar','R01=A complete-looking message XGSEND'],['busy','Q01=ETH'],['stop','R01=Half'],
    ['ok',''],['ok','No answer yet.'],['ok','XGSPOST Unrelated'],['ok','Q01=ETH',true],
    ['ok','Q02=Second'],['ok','Q01=Rate limit reached'],['ok','R01=抱歉，我无法提供这类信息。'],
    ['ok',"XGSPOST I can't help with that.",true],['ok','XGSPOST 已达上限',true],
    ['ok','XGSPOST text XGSEND trailing',true],['ok','XGSPOST HTTP 429',true],
    ['ok','R01=请求过于频繁，请稍后再试'],['ok','Q01=I’m unable to help']
  ]) {
    let renders=0;
    const f=composer(mode,()=>text,[],async()=>{renders++;return {ok:false};});
    const res=await f.write({replyBatch:!scheduledPost,scheduledPost,renderId:'task'});
    assert.equal(res.ok,false,mode+' '+text);
    assert.equal(res.code,undefined,mode+' '+text);
    if (mode==='noQuote'||mode==='wrongQuote') assert.equal(renders,0);
    assert.equal(f.stats().clicks,1);
  }
});

test('a private batch can still be Thinking after 65s and finish once before the caller deadline',async()=>{
  for (const scheduledPost of [false,true]) {
    let shown=0;
    const full=scheduledPost?'XGSPOST This is a complete answer. XGSEND':'R01=值得关注的是第三点。 XGSEND';
    const f=composer('stop',now=>now<84000?'':full,[],async(msg,doc,events)=>{
      ++shown;
      doc.visibilityState='visible';
      events.get('visibilitychange')();
      return {ok:true};
    });
    const result=await f.write({scheduledPost,replyBatch:!scheduledPost,renderId:'slow',deadline:111000});
    assert.equal(result.text,full);
    assert.equal(shown,1);
    assert.equal(f.stats().clicks,1);
  }
});
test('a generator still showing Stop at the deadline reports slow generation, without guessing or retrying',async()=>{
  const f=composer('stop',()=> 'R01=Not ready. XGSEND');
  const res=await f.write({replyBatch:true});
  assert.equal(res.timedOut,true);
  assert.match(res.error,/仍在生成/);
  assert.equal(res.text,undefined);
  assert.equal(res.code,undefined);
  assert.equal(f.stats().clicks,1);
});
