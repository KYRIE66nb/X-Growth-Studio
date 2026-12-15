/* Local fixtures only. No connection to the scheduler, publisher, account or storage. */
(function(root){
  'use strict';
  const base=Date.UTC(2026,0,1,12);
  const names=['DemoOne','DemoTwo'];
  const sizing=[6,30,60];
  function create({inbox,saveReply},options={}){
    const n=sizing.includes(options.count)?options.count:30;
    const fault=['switch','limit','unknown','move','none'].includes(options.fault)?options.fault:'none';
    const owner=names[0];
    const record=handle=>({handle,name:handle,createdAt:base});
    const first=inbox.merge(null,{owner,followers:[record('Earlier')],replies:[]},base);
    const events=[];
    for(let i=1;i<=n;i++){
      const handle='Sample'+String(i).padStart(2,'0');
      events.push({type:'follow',...record(handle)});
      events.push({type:'reply',id:String(1000+i),handle,text:'Example '+i,createdAt:base});
    }
    events.splice(2,0,{type:'follow',...record('Earlier')},events[0],events[1],
      {type:'follow',...record('Muted')},{type:'reply',id:'501',handle:owner,text:'Self'},
      {type:'reply',id:'502',handle:'Sample01',text:'New question'},
      {type:'reply',id:'503',handle:'Sample01',text:'Another question'},
      {type:'reply',id:'504',handle:'Sample02',text:'Duplicate wording'},
      {type:'reply',id:'505',handle:'Sample03',text:'Another post',target:'999'});
    let environment='A',state=first,account=owner,at=0,halt='',injected=false;
    const results=[];
    const follows=new Set(),replies=new Set();
    const report=()=>({environment,scenario:fault,account,owner,halt,at,total:events.length,complete:at===events.length,
      follows:follows.size,replies:replies.size,skips:results.filter(r=>r.status==='skip').length,
      unknown:results.filter(r=>r.status==='unknown').length,results:results.slice()});
    function step(){
      if(halt||at===events.length)return report();
      const item=events[at];
      if(item.type==='follow'&&item.handle==='Sample02'&&!injected&&['switch','move','limit'].includes(fault)){
        injected=true;
        halt=fault;
        if(fault==='switch')account=names[1];
        if(fault==='move'){
          // Only the synthetic queue moves. The destination starts signed out.
          state=JSON.parse(JSON.stringify(state));
          environment='B';
          account='';
        }
        results.push({status:'blocked',reason:fault,environment,account,...item});
        return report();
      }
      if(account!==owner){halt='switch';return report();}
      at++;
      const add=(status,reason,body='')=>{
        results.push({status,reason,body,account,environment,...item});
        return report();
      };
      const follow=item.type==='follow';
      const kind=follow?'followers':'replies';
      const id=follow?item.handle:item.id;
      const previous=state;
      state=inbox.merge(state,{owner,[kind]:[item]},base+at,'@Muted');
      if(!state[kind].length){
        const reason=item.handle===owner?'self':item.handle==='Earlier'?'old':item.handle==='Muted'?'filter':'seen';
        return add('skip',reason);
      }
      state=inbox.dismiss(state,kind,id);
      if(follow){
        follows.add(id);
        return add('ok','mutual');
      }
      if(item.target && item.target!==id)return add('skip','target');
      const body='Demo reply #'+(id==='504'?'1001':id);
      const draft=saveReply({...previous,replies:[item]},item,body,base+at);
      if(!draft)return add('skip',previous.draftHistory?.some(r=>r.text===body)?'duplicate':'cap');
      state.draftHistory=draft.draftHistory;
      if(fault==='unknown'&&id==='1002')return add('unknown','unknown',body);
      replies.add(id);
      return add('ok','reply',body);
    }
    function recover(){
      if(halt==='switch'||halt==='move')account=owner;
      halt='';
      return report();
    }
    return {step,report,recover};
  }

  function mount(el,api,L){
    el.addEventListener('click',e=>e.stopPropagation());
    el.addEventListener('input',e=>e.stopPropagation());
    const labels={
      move:L('队列已迁至 B，等待模拟登录','Queue moved to B. Simulated sign-in required'),
      mutual:L('模拟互关成功','Mutual follow simulated'),reply:L('模拟评论成功','Reply simulated'),
      old:L('已在首扫名单','Existing follower'),seen:L('重复通知','Repeated notice'),
      filter:L('已排除的账号','Excluded account'),self:L('本人评论','Own comment'),
      target:L('原帖编号不符','Wrong post ID'),duplicate:L('24 小时内文案重复','Repeated text within 24h'),
      cap:L('同一作者已达两条','Two replies per author'),switch:L('账号不符，队列已冻结','Wrong account. Queue frozen'),
      limit:L('模拟限流，等待恢复','Simulated rate limit. On hold'),
      unknown:L('结果未知，未重试','Unconfirmed. No retry')
    };
    const $=s=>el.querySelector(s);
    el.innerHTML=`<style>
      #lab .lab-info{border-left:3px solid var(--blue);padding:10px 13px;margin:10px 0 16px;background:var(--soft);border-radius:4px 10px 10px 4px}
      #lab .lab-info p{margin-top:4px}#lab .lab-row{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin-bottom:12px}
      #lab label{flex:1;min-width:120px;font-size:12px}#lab label:last-child{flex:1.6}
      #lab .lab-score{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:12px 0}
      #lab .lab-score div{padding:9px 11px;background:var(--soft);border-radius:10px}
      #lab .lab-score b{display:block;font-size:20px}#lab progress{width:100%;height:9px;accent-color:var(--blue)}
      #lab .lab-log{max-height:240px;overflow:auto;margin:9px 0 0;font-size:12px;line-height:1.6}
      #lab .lab-entry{display:grid;grid-template-columns:76px minmax(88px,1fr) 2fr;gap:6px;padding:7px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
      #lab .lab-entry i{color:var(--muted);font-style:normal}#lab .lab-entry.ok i{color:var(--blue)}
      #lab .lab-entry.blocked i,#lab .lab-entry.unknown i{color:#c57016}
      #lab .lab-progress{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
      @media(max-width:500px){#lab .lab-score{grid-template-columns:repeat(2,1fr)}#lab .lab-entry{grid-template-columns:55px 84px 1fr}}
    </style>
    <div class="lab-info"><b>${L('离线模拟 · 仅使用虚构账号','Offline simulation · Fictitious accounts only')}</b>
    <p>${L('测试批量回关、自动评论和切号保护。没有真实关注或发送，不读取登录数据。关闭后清空结果。','Test follow-backs, replies and account isolation. No live actions or login data. Results clear on close.')}</p></div>
    <div class="lab-row">
      <label>${L('模拟用户数','Sample users')}<select id="lab-count"><option>6</option><option selected>30</option><option>60</option></select></label>
      <label>${L('测试场景','Scenario')}<select id="lab-case">
        <option value="none">${L('自动跑完','Run to completion')}</option>
        <option value="switch">${L('中途切换账号','Switch accounts')}</option>
        <option value="move">${L('迁移测试队列并重新登录','Move queue and sign in again')}</option>
        <option value="limit">${L('触发限流','Rate limit')}</option>
        <option value="unknown">${L('评论结果未知','Unconfirmed reply')}</option>
      </select></label>
    </div>
    <div class="lab-progress"><b id="lab-status" role="status"></b><small id="lab-total"></small></div>
    <progress id="lab-progress" aria-label="${L('测试进度','Progress')}"></progress>
    <div class="lab-score">${[L('模拟互关','Mutual'),L('模拟评论','Replies'),L('已跳过','Skipped'),L('待核实','Unverified')].map((name,i)=>`<div><small>${name}</small><b id="lab-n${i}">0</b></div>`).join('')}</div>
    <div class="line"><button type="button" class="primary" id="lab-run"></button>
      <button type="button" id="lab-step">${L('单步执行','Step')}</button>
      <button type="button" id="lab-reset">${L('重置','Reset')}</button>
      <button type="button" class="link end" id="lab-save">${L('导出测试记录','Export log')}</button>
    </div>
    <div class="lab-log" tabindex="0" aria-label="${L('测试记录','Test results')}"></div>`;
    let sim,timer;
    const pause=()=>{clearInterval(timer);timer=null;};
    function paint(){
      const s=sim.report();
      if(s.complete||s.halt)pause();
      const running=!!timer;
      $('#lab-run').textContent=s.halt==='move'?L('模拟登录后继续','Simulate sign-in and resume'):s.halt==='switch'?L('切回 DemoOne 并继续','Restore DemoOne'):s.complete?L('重新运行','Run again'):running?L('暂停测试','Pause test'):s.at?L('继续测试','Resume test'):L('开始测试','Run test');
      $('#lab-status').textContent=(s.scenario==='move'?s.environment+' · ':'')+(s.account?'@'+s.account:L('未登录','Signed out'))+' · '+(labels[s.halt]||(s.complete?L('测试完成','Complete'):running?L('模拟中','Running'):s.at?L('已暂停','Paused'):L('准备就绪','Ready')));
      $('#lab-total').textContent=s.at+' / '+s.total+L(' 条模拟事件',' fixture events');
      $('#lab-progress').max=s.total;$('#lab-progress').value=s.at;
      [s.follows,s.replies,s.skips,s.unknown].forEach((n,i)=>$('#lab-n'+i).textContent=n);
      $('#lab-step').disabled=running||!!s.halt||s.complete;
      $('#lab-count').disabled=$('#lab-case').disabled=running;
      $('#lab-save').disabled=!s.results.length;
      $('.lab-log').innerHTML=s.results.length?s.results.slice().reverse().map(r=>{
        const action=r.type==='follow'?L('回关','Follow'):L('评论','Reply');
        const status={ok:action,skip:L('跳过','Skipped'),blocked:L('拦截','Blocked'),unknown:L('未知','Unknown')};
        return `<div class="lab-entry ${r.status}"><i>${status[r.status]}</i><span>@${r.handle}</span><span>${labels[r.reason]}${r.body?' · '+r.body:''}</span></div>`;
      }).join(''):`<p>${L('每个模拟用户各产生一条关注和一条评论，另含 9 条边界测试事件。','One follow and one comment per sample user, plus nine edge cases.')}</p>`;
    }
    function reset(){
      pause();
      sim=create(api,{count:Number($('#lab-count').value),fault:$('#lab-case').value});
      paint();
    }
    const advance=()=>{sim.step();paint();};
    $('#lab-count').onchange=$('#lab-case').onchange=$('#lab-reset').onclick=reset;
    $('#lab-step').onclick=advance;
    $('#lab-run').onclick=()=>{
      if(timer){pause();paint();return;}
      if(sim.report().complete)reset();
      sim.recover();timer=setInterval(advance,85);advance();
    };
    $('#lab-save').onclick=()=>{
      const file=new Blob([JSON.stringify({simulation:true,...sim.report()},null,2)],{type:'application/json'});
      const url=URL.createObjectURL(file);
      const a=el.ownerDocument.createElement('a');
      a.href=url;a.download='x-growth-studio-simulation.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    reset();
    return ()=>{pause();paint();};
  }
  const api={create,mount};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.XP.automationLab=api;
})(globalThis);
