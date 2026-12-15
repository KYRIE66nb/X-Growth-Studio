/* The only writer for short, opt-in X reply tests. No access from content scripts. */
(function(root){
  'use strict';
  const prefix='xgs:reply-test:';
  const windowMs=30*60000;
  const handleOf=value=>typeof value==='string'&&/^@?\w{1,15}$/.test(value)?value.replace(/^@/,'').toLowerCase():'';
  const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[\s\u200b-\u200d\ufeff]/g,'');
  const cancelled='测试已停止，请检查账号、暂停状态和 X 授权 / Check account, pause and X connection';
  const interrupted='请求中断，请到 X 核对，不会重发 / Interrupted. Check X before retrying';
  function validate(owner,entries){
    if(!Array.isArray(entries)||!entries.length||entries.length>30)throw Error('请填写 1–30 名测试用户 / Enter 1–30 testers');
    const people=new Set(),texts=new Set();
    return entries.map(entry=>{
      const handle=handleOf(entry?.handle);
      const text=typeof entry?.text==='string'?entry.text.trim():'';
      const key=normalize(text);
      if(!handle||owner===handle||people.has(handle))throw Error('请检查测试账号，不能重复或填写本人 / Check duplicate or own handles');
      if(!/[\p{L}\p{N}]/u.test(key)||Array.from(text).length>110||texts.has(key)||
        /@|:\/\/|www\.|[\w-]+\.[a-z]{2,}/i.test(key)||/[\r\n]/.test(text))
        throw Error('每人需单独撰写 1–110 字，不含链接或提及 / Unique replies only. No links or mentions');
      people.add(handle);texts.add(key);
      return {handle,text,status:'waiting'};
    });
  }

  function install(api,publisher,ready,now=Date.now){
    const store=api.storage.session;
    const busy=new Set();
    const key=owner=>prefix+owner;
    const read=async owner=>(await store.get(key(owner)))[key(owner)]||{active:false,entries:[]};
    const save=(owner,state)=>store.set({[key(owner)]:state});
    // Serialize only state changes. Stop must remain available while a network request is pending.
    let tail=Promise.resolve();
    function locked(action){
      const result=tail.then(action);
      tail=result.catch(()=>{});
      return result;
    }
    async function finish(owner,state,error=''){
      if(state.active){
        state.active=false;
        state.error=error;
        for(const row of state.entries){
          if(row.status==='waiting')row.status='stopped';
          if(row.status==='sending'){row.status='unknown';row.error=interrupted;}
        }
        await save(owner,state);
      }
      await api.alarms.clear(key(owner));
      return state;
    }
    const stop=owner=>locked(async()=>finish(owner,await read(owner)));
    const expired='测试窗口已结束 / Test window ended';
    const status=owner=>locked(async()=>{
      const state=await read(owner);
      if(state.active&&state.until<=now())return finish(owner,state,expired);
      if(state.active&&!busy.has(owner)&&state.entries.some(row=>row.status==='sending'))return finish(owner,state,interrupted);
      return state;
    });
    async function start(owner,msg){
      if(msg.confirmed!==true)throw Error('请先确认公开回复 / Confirm public replies first');
      const entries=validate(owner,msg.entries);
      return locked(async()=>{
        const prior=await read(owner);
        if(busy.has(owner)||prior.active&&prior.until>now())throw Error('已有测试正在运行 / Test already running');
        if(!await ready(owner))throw Error(cancelled);
        const startedAt=now();
        const state={active:true,startedAt,until:startedAt+windowMs,entries,lastCheck:0,error:''};
        await api.alarms.create(key(owner),{delayInMinutes:2,periodInMinutes:2});
        try{await save(owner,state);}catch(error){await api.alarms.clear(key(owner));throw error;}
        return state;
      });
    }

    async function poll(owner){
      if(busy.has(owner))return;
      busy.add(owner);
      let state;
      try{
        state=await locked(async()=>{
          const s=await read(owner);
          if(!s.active)return finish(owner,s);
          if(s.until<=now())return finish(owner,s,expired);
          if(s.entries.some(row=>row.status==='sending'))return finish(owner,s,interrupted);
          return s;
        });
        if(!state.active)return;
        const current=async()=>{
          const latest=await read(owner);
          return latest.active&&latest.startedAt===state.startedAt&&now()<state.until;
        };
        const verify=async()=>await ready(owner)&&await current();
        const persist=()=>locked(async()=>{
          if(!await current())throw Error(cancelled);
          if(!state.entries.some(row=>['waiting','sending'].includes(row.status)))return finish(owner,state);
          await save(owner,state);
        });
        if(!await verify())throw Error(cancelled);
        const items=await publisher.mentions(owner,verify);
        if(items.hasMore&&!items.some(m=>m.createdAt<=state.startedAt))
          throw Error('提及超出检查范围，无法核实退订 / Too many mentions to verify opt-outs');
        state.lastCheck=now();
        const fresh=items.filter(m=>m.createdAt>state.startedAt&&m.createdAt<=state.lastCheck);
        const request=new RegExp('^@'+owner+'\\s+(?:测试回复|test\\s+reply)$','i');
        const optOut=/(?:\bstop\b|退订|取消订阅|别再回复|停止回复|\bunsubscribe\b)/i;
        const queue=[];
        for(const row of state.entries){
          if(row.status!=='waiting')continue;
          const from=fresh.filter(m=>handleOf(m.handle)===row.handle);
          if(from.some(m=>optOut.test(m.text))){row.status='optedOut';continue;}
          const match=from.find(m=>request.test(m.text.trim()));
          if(match)queue.push({row,match});
        }
        await persist();
        for(const {row,match} of queue){
          if(!await verify())throw Error(cancelled);
          // Claim before dispatch. Never repeat a claimed request after a worker interruption.
          row.status='sending';
          await persist();
          try{
            const text=row.text+'（退订请发送 @'+owner+' STOP）';
            const result=await publisher.reply(owner,{id:match.id,authorId:match.authorId,handle:row.handle,text},verify);
            if(!/^[1-9]\d{0,24}$/.test(result?.postId||''))throw Object.assign(Error(interrupted),{needsCheck:true});
            row.status='sent';row.postId=result.postId;
          }catch(error){
            row.status=error.needsCheck===false?'failed':'unknown';
            row.error=error.message||interrupted;
            throw error;
          }
          await persist();
        }
      }catch(error){
        if(state)await locked(async()=>{
          const latest=await read(owner);
          if(latest.active&&latest.startedAt===state.startedAt)await finish(owner,state,error.message||cancelled);
        });
      }finally{busy.delete(owner);}
    }
    api.alarms.onAlarm.addListener(alarm=>{
      if(!alarm.name.startsWith(prefix))return;
      const owner=alarm.name.slice(prefix.length);
      if(owner&&handleOf(owner)===owner)poll(owner).catch(()=>{});
    });
    return {start,status,stop,poll};
  }
  const api={install};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.XP.replyTest=api;
})(globalThis);
