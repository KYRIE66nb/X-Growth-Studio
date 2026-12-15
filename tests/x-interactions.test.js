'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {create} = require('../src/core/x-publisher');
const yes = async () => true;
const refused = err => err.needsCheck === false;
const uncertain = err => err.needsCheck === true;
const owner = 'StudioDemo';
const person = {id:'17', handle:'DemoGuest', name:'Guest'};
const target = {id:'708', authorId:'17', handle:person.handle, text:'测试通过（退订请发送 @StudioDemo STOP）'};
const redirectUri = 'https://demo.chromiumapp.org/x-oauth2';
const author = {id:person.id, username:person.handle, name:person.name};
const post = {id:target.id, text:'@StudioDemo 测试回复', author_id:person.id, created_at:'2026-12-10T01:20:01.000Z'};
const includes = {users:[author]};

function fixture() {
  const memory = {};
  const f = {
    requests:[], writes:[], now:Date.parse('2026-12-10T01:21:00.000Z'),
    profile:{id:'42', username:owner},
    followers:{data:[author]},
    source:{data:{...post}, includes},
    mentions:{data:[post], includes},
    receipt:() => Response.json({data:{id:'709'}}),
  };
  const api = {
    identity:{
      getRedirectURL:() => redirectUri,
      async launchWebAuthFlow({url}) {
        const params = new URL(url).searchParams;
        f.scope = params.get('scope');
        return redirectUri + '?code=demo&state=' + params.get('state');
      },
    },
    storage:{session:{
      async get(key) { return {[key]:structuredClone(memory[key])}; },
      async set(data) { Object.assign(memory,structuredClone(data)); },
      async remove(key) { delete memory[key]; },
    }},
  };
  const fetch = async (url, init) => {
    const {pathname, searchParams} = new URL(url);
    f.requests.push({url, init, pathname, searchParams});
    if (pathname === '/2/oauth2/token') return Response.json({scope:f.granted || f.scope, expires_in:3600,
      token_type:'bearer', access_token:'demo-access', refresh_token:'demo-renew'});
    if (init.method === 'POST') {
      f.writes.push({pathname,body:JSON.parse(init.body)});
      return f.receipt();
    }
    if (pathname === '/2/users/me') return Response.json({data:f.profile});
    if (f.onLookup) await f.onLookup();
    if (f.alternate && searchParams.has('tweet.fields')) return new Response('',{status:400});
    if (pathname === '/2/users/42/followers') return Response.json(f.followers);
    if (pathname === '/2/users/42/mentions') return Response.json(f.mentions);
    if (pathname === '/2/tweets/708') return Response.json(f.source);
    throw Error('Unexpected destination');
  };
  f.pub = create(api,{fetch,now:()=>f.now});
  f.connect = grant => f.pub.connect(owner,'demo-app',grant);
  return f;
}

test('follow permissions require explicit consent and can be removed on refresh', async () => {
  const f=fixture();
  assert.equal((await f.connect('true')).canFollow,false);
  assert.doesNotMatch(f.scope,/follows/);
  await assert.rejects(f.pub.followers(owner,yes),refused);
  await assert.rejects(f.pub.followBack(owner,person,yes),refused);
  const status=await f.connect(true);
  assert.equal(status.canFollow,true);
  assert.doesNotMatch(JSON.stringify(status),/demo-access|demo-renew/);
  assert.match(f.scope,/follows.read follows.write/);
  f.now+=3600001;
  assert.deepEqual(await f.pub.followers(owner,yes),[person]);
  f.granted='tweet.read users.read tweet.write follows.read';
  f.now+=3600001;
  await assert.rejects(f.pub.followBack(owner,person,yes),refused);
  assert.equal((await f.pub.status(owner)).canFollow,false);
  await assert.rejects(f.connect(true),refused);
  assert.equal(f.writes.length,0);
});

test('only the first page of eligible followers is shown and a stale selection is rejected',async()=>{
  const f=fixture();
  await f.connect(true);
  f.followers.data.push(f.profile,author,...['blocking','muting','following','follow_request_sent']
    .map((flag,i)=>({id:String(50+i),username:'Other'+i,connection_status:[flag]})));
  assert.deepEqual(await f.pub.followers(owner,yes),[person]);
  assert.equal(f.requests.at(-1).searchParams.get('max_results'),'30');
  for(const patch of [{id:'19'},{username:'NewName'},{connection_status:['following']}]){
    f.followers.data=[{...author,...patch}];
    await assert.rejects(f.pub.followBack(owner,person,yes),refused);
  }
  assert.equal(f.writes.length,0);
});

test('one confirmed follow is sent only after refreshing the list and a valid receipt is required',async()=>{
  for (const pending of [false,true]){
    const f=fixture();
    await f.connect(true);
    f.receipt=()=>Response.json({data:{following:!pending,pending_follow:pending}});
    assert.deepEqual(await f.pub.followBack(owner,person,yes),{following:!pending,pending});
    assert.equal(f.requests.at(-2).pathname,'/2/users/42/followers');
    assert.deepEqual(f.writes,[{pathname:'/2/users/42/following',body:{target_user_id:'17'}}]);
  }
});

test('mentions keep opt-outs, sort newest first, mark pagination and reject partial results',async()=>{
  const f=fixture();
  await f.connect();
  f.mentions.data.push({...post,id:'710',text:'@StudioDemo STOP',created_at:'2026-12-10T01:20:58.000Z'},
    {...post,id:'711',author_id:'42'});
  f.mentions.meta={next_token:'more'};
  const rows=await f.pub.mentions(owner,yes);
  assert.equal(rows.hasMore,true);
  assert.equal(f.requests.at(-1).searchParams.get('max_results'),'100');
  assert.equal(f.requests.at(-1).searchParams.get('expansions'),'author_id');
  assert.deepEqual(rows.map(r=>r.id),['710','708']);
  assert.deepEqual(rows[0],{id:'710',authorId:'17',handle:'DemoGuest',text:'@StudioDemo STOP',createdAt:f.now-2000});
  for (const patch of [{created_at:null},{author_id:'123'},{id:19},{text:''}]) {
    f.mentions.data=[post,{...post,...patch}];
    await assert.rejects(f.pub.mentions(owner,yes),refused);
  }
  f.mentions={meta:{result_count:0}};
  assert.deepEqual(await f.pub.mentions(owner,yes),[]);
});

test('both explicit test commands work, reply points only to the verified post and owner opt-out is allowed',async()=>{
  for(const command of ['   @studiodemo  测试回复 ','@STUDIODEMO Test  Reply']){
    const f=fixture();
    await f.connect();
    f.source.data.text=command;
    f.alternate=true;
    assert.deepEqual(await f.pub.reply(owner,target,yes),{postId:'709'});
    assert.equal(f.requests.at(-2).pathname,'/2/tweets/708');
    assert.ok(f.requests.at(-2).searchParams.has('post.fields'));
    assert.deepEqual(f.writes,[{pathname:'/2/tweets',body:{text:target.text,reply:{in_reply_to_tweet_id:'708'}}}]);
    for(const {url,init} of f.requests) {
      assert.equal(new URL(url).origin,'https://api.x.com');
      assert.equal(init.credentials,'omit');
      assert.equal(init.redirect,'error');
    }
  }
});

test('do not reply to another author, unclear requests, opt-outs, self, stale IDs or extra mentions',async()=>{
  const f=fixture();
  await f.connect();
  for (const text of ['@StudioDemo STOP','@StudioDemo 测试回复 别发','@StudioDemo2 test reply','测试回复','@StudioDemo test reply @other']){
    f.source.data.text=text;
    await assert.rejects(f.pub.reply(owner,target,yes),refused);
  }
  f.source.data={...post};
  for(const patch of [{authorId:'99'},{authorId:'42'},{handle:'Renamed'},{text:'@other hello'},{text:'  '}]){
    await assert.rejects(f.pub.reply(owner,{...target,...patch},yes),refused);
  }
  f.source.data.id='709';
  await assert.rejects(f.pub.reply(owner,target,yes),refused);
  assert.equal(f.writes.length,0);
});

test('disconnection, paused jobs and lock conflicts prevent an interaction',async()=>{
  for(const method of ['reply','followBack']) {
    const f=fixture();
    await f.connect(true);
    const item=method==='reply'?{...target}:{...person};
    let enabled=true;
    f.onLookup=()=>{enabled=false};
    await assert.rejects(f.pub[method](owner,item,async()=>enabled),refused);
    f.onLookup=()=>{item.handle='Changed'};
    await assert.rejects(f.pub[method](owner,item,yes),refused);
    item.handle=person.handle;
    let rejected=false;
    f.onLookup=async()=>{
      await assert.rejects(f.pub.mentions(owner,yes),refused);
      rejected=true;
      await f.pub.disconnect(owner);
    };
    await assert.rejects(f.pub[method](owner,item,yes),refused);
    assert.equal(rejected,true);
    assert.equal(f.writes.length,0);
  }
});

test('ambiguous or rejected writes never retry and never expose provider errors',async()=>{
  for(const method of ['reply','followBack']) for (const status of [200,400,429,503,0]) {
    const f=fixture();
    await f.connect(true);
    f.receipt=()=>{
      if(!status) throw Error('demo-access');
      return Response.json({data:{},errors:[{title:'demo-access'}]},{status});
    };
    await assert.rejects(f.pub[method](owner,method==='reply'?target:person,yes),err=>
      !err.message.includes('demo-access')&&([400,429].includes(status)?refused(err):uncertain(err)));
    assert.equal(f.writes.length,1);
  }
});
