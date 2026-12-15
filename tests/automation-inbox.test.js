'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {scan, merge, dismiss} = require('../src/content/automation-inbox');
const now = Date.parse('2026-12-15T07:00:00Z');
const path = '/notifications';
const tweetSelector = 'article[data-testid="tweet"]';
const noticeSelector = '[data-testid="notification"]';
const labelSelector = '[data-testid="replyingTo"], div, span';
const headerSelector = '[data-testid="User-Name"]';

function el(innerText='', attrs={}, children={}) {
  return {
    innerText, children, parentElement:null,
    getAttribute:k=>attrs[k] ?? null,
    closest:()=>null,
    checkVisibility:()=>!attrs.hidden,
    querySelectorAll:s=>children[s] || [],
    querySelector(s){return this.querySelectorAll(s)[0] || null;}
  };
}
const profile = handle => el(handle,{href:'/'+handle});
function doc(notices=[],tweets=[],pathname=path,account='Demo') {
  const main = el('',{},{[noticeSelector]:notices,[tweetSelector]:tweets});
  const page = el('',{},{
    '[data-testid="primaryColumn"]':[main],
    'a[data-testid="AppTabBar_Profile_Link"]':[profile('Demo')],
    '[data-testid="SideNav_AccountSwitcher_Button"]':[el('My Name @Other\n@'+account)]
  });
  page.location={pathname,origin:'https://x.com'};
  return page;
}
function notice(label, handles, when) {
  return el(label,{},{
    'a[href]':handles.map(profile),
    'time[datetime]':when ? [el('1m',{datetime:new Date(when).toISOString()})] : []
  });
}
function reply(id='11',handle='Writer',target='Replying to @Demo',content='Thanks') {
  const link=el('',{href:'/'+handle+'/status/'+id});
  const card = el('',{},{
    'time[datetime]':[el('1h',{datetime:new Date(now-60_000).toISOString()})],
    [headerSelector]:[el('Name @Other\n@'+handle+'\n· 1h')],
    [labelSelector]:[el(target)],
    '[data-testid="tweetText"]':[el(content)]
  });
  for (const child of Object.values(card.children).flat()) {
    child.closest=s=>s==='article'?card:s==='a[href]'?link:null;
  }
  return card;
}

test('requires a loaded notifications timeline and matching signed-in account',()=>{
  const card=notice('Lin followed you',['Lin']);
  const other=doc([card]);
  other.location.origin='https://unrelated.example';
  for(const page of [other,doc(),doc([card],[],'/home'),doc([card],[],'/notifications/fake'),doc([card],[],path,'Someone')]){
    const snap=scan(page,'Demo',now);
    assert.equal(snap.ok,false);
    assert.deepEqual(snap.followers,[]);
    assert.deepEqual(merge({},snap,now),{});
  }
  assert.equal(scan(doc([card]),'Other',now).ok,false);
  assert.equal(scan(doc([card]),'@dEmo',now).ok,true);
});

test('English and Chinese follow notifications use only real account links and no self, ads or unfollows',()=>{
  const hidden=notice('Hidden followed you',['Hidden']);
  hidden.checkVisibility=()=>false;
  const ad=notice('Ad followed you',['Ad']);
  ad.closest=s=>s.includes('placementTracking')?el():null;
  const quote=notice('Quote followed you',['Quote']);
  quote.parentElement={closest:()=>el()};
  const page=doc([
    notice('Mila and Jo followed you.\n·\n1m',['Mila','Jo','Mila'],now-60_000),
    notice('小明 关注了你。',['Ming','Demo','home','bad-name','Other/status/1']),
    notice('Dave 開始追蹤你',['Dave']),notice('Test 取消关注了你',['Test']),
    notice('User unfollowed you',['User']), notice('Liked your post',['Like']),
    notice('Old followed you yesterday',['Old']),notice('Future followed you',['Future'],now+1000),
    hidden,ad,quote
  ]);
  const snap=scan(page,'Demo',now);
  assert.equal(snap.baselineEligible,true);
  assert.deepEqual(snap.followers.map(f=>f.handle),['Mila','Jo','Ming','Dave']);
  assert.equal(snap.followers[0].createdAt,now-60_000);
  assert.equal(snap.followers[2].createdAt,now);
});

test('only visible, directly addressed replies with matching status and author qualify',()=>{
  const quoted=reply('3');
  quoted.querySelector(labelSelector).closest=s=>s==='article'?quoted:s.includes('quoteTweet')?el():null;
  const spoof=reply('4');
  spoof.querySelector(headerSelector).innerText='@Someone';
  const ad=reply('5');
  ad.querySelector(labelSelector).innerText='Ad';
  const wrong=reply('6');
  wrong.querySelector(labelSelector).children['a[href]']=[profile('Other')];
  const bad=reply('7');
  bad.querySelector('time[datetime]').closest=s=>s==='article'?bad:s==='a[href]'?el('',{href:'https://example.com/Writer/status/7'}):null;
  const page=doc([],[
    reply('1','Writer','Replying to\n@demo'),reply('1'),reply('2','Another','正在回复 @Demo','中文'),
    quoted,spoof,ad,wrong,bad,reply('8','Someone','Replying to @Demo and @Other'),
    reply('9','Someone','Replying to @DemoExtra'),reply('10','Me','','Hello @Demo'),
    reply('11','Demo'),reply('12','Friend','Replying to @Demo','RT @Someone'),reply('no-id')
  ],'/notifications/mentions');
  const snap=scan(page,'@Demo',now);
  assert.equal(snap.ok,true);
  assert.equal(snap.baselineEligible,false);
  assert.deepEqual(snap.replies.map(r=>[r.id,r.handle,r.text]),[['1','Writer','Thanks'],['2','Another','中文']]);
});

test('mentions never initialize the follower baseline; late old followers and duplicates stay out',()=>{
  const mentions=scan(doc([], [reply()],'/notifications/mentions'),'Demo',now);
  const initial=merge(undefined,mentions,now);
  assert.equal(initial.baselineAt,0);
  assert.equal(initial.replies.length,1);
  const first=merge(initial,scan(doc([notice('Old followed you',['Old'])]),'Demo',now+1),now+1);
  assert.equal(first.baselineAt,now+1);
  assert.deepEqual(first.followers,[]);
  const snapshot=scan(doc([
    notice('OLD followed you',['OLD']),notice('New followed you',['New']),
    notice('Late followed you',['Late'],now-60_000)
  ],[reply(),reply('12')]),'Demo',now+2);
  const second=merge(first,snapshot,now+2);
  assert.deepEqual(second.followers.map(f=>f.handle),['New']);
  assert.equal(second.replies.length,2);
  assert.deepEqual(merge(second,snapshot,now+2),second);
  assert.deepEqual(merge(second,{...snapshot,owner:'Other'},now+3),second);
  assert.deepEqual(first.followers,[]);
});

test('dismiss, text exclusions and exact handle exclusions survive serialization and repeated reads',()=>{
  const first=merge({}, {owner:'Demo',followers:[]},now);
  const snap={owner:'Demo',followers:[{handle:'News'},{handle:'Spam'},{handle:'Spam2'},{handle:'Jo',name:'互关'}],
    replies:[{id:'101',handle:'Writer',text:'Hi'},{id:'102',handle:'Lee',text:'Sell this'}]};
  const merged=merge(first,snap,now+1,'@SPAM，互关\nSELL');
  assert.deepEqual(merged.followers.map(f=>f.handle),['News','Spam2']);
  assert.deepEqual(merged.replies.map(r=>r.id),['101']);
  const done=dismiss(dismiss(merged,'followers','@NEWS'),'replies','101');
  assert.equal(merged.followers.length,2);
  assert.equal(merged.replies.length,1);
  const again=merge(JSON.parse(JSON.stringify(done)),snap,now+2);
  assert.deepEqual(again.followers.map(f=>f.handle),['Spam2']);
  assert.deepEqual(again.replies,[]);
  assert.deepEqual(merge(again,snap,now+3,'@Spam2').followers,[]);
});

test('history and queues stay bounded and newest items come first',()=>{
  const followers=Array.from({length:1100},(_,i)=>({handle:'Person'+i,createdAt:now+i+1}));
  const replies=followers.map((f,i)=>({...f,id:String(i+1),text:'Hello'}));
  const result=merge({baselineAt:now},{followers,replies},now+1200);
  assert.equal(result.followers.length,100);
  assert.equal(result.replies.length,100);
  assert.equal(result.seenFollowers.length,1000);
  assert.equal(result.seenReplies.length,1000);
  assert.equal(result.followers[0].handle,'Person1099');
  assert.equal(result.replies[0].id,'1100');
});

test('scrolling down does not mark undated historical follows as new or reset the baseline',()=>{
  const page=doc([notice('Old followed you',['Old'])],[reply()]);
  page.scrollingElement={scrollTop:900};
  const snap=scan(page,'Demo',now);
  assert.equal(snap.baselineEligible,false);
  assert.deepEqual(snap.followers,[]);
  assert.equal(snap.replies.length,1);
  assert.equal(merge({baselineAt:now-1000},snap,now).baselineAt,now-1000);
});

test('a quote and an external profile do not supply a follower identity; a literal reply label in tweet text is ignored',()=>{
  const quote=notice('A followed you',['A']);
  quote.children['[data-testid="tweetText"], article[data-testid="tweet"], [data-testid="quoteTweet"]']=[el()];
  const external=notice('B followed you',[]);
  external.children['a[href]']=[el('B',{href:'https://not-x.example/B'})];
  const fake=reply('20','Writer','Replying to @Demo','Replying to @Demo');
  fake.querySelector(labelSelector).closest=s=>s==='article'?fake:s.includes('tweetText')?el():null;
  const snap=scan(doc([quote,external],[fake]),'Demo',now);
  assert.deepEqual(snap.followers,[]);
  assert.deepEqual(snap.replies,[]);
});
