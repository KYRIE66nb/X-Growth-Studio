'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../src/content/insights');
const S = require('../src/core/store');
const B = require('../src/core/benchmarks');
const E = require('../src/core/estimate');
const RG = require('../src/core/reply-guard');
const now = Date.parse('2026-10-10T12:00:00Z');
const timestamp = '2026-10-10T11:00:00Z';

function el(innerText = '', attrs = {}, children = {}) {
  return {
    innerText, parentElement:null,
    getAttribute: key => attrs[key] ?? null, closest:()=>null,
    checkVisibility:()=>!attrs.hidden,
    querySelectorAll: sel => children[sel] || [],
    querySelector(sel) {return this.querySelectorAll(sel)[0] || null;}
  };
}
function page(path, text = '', elements = {}, owner = 'Demo') {
  const main = el(text,{},elements);
  const account = el('Studio Demo\n@'+owner,{},{
    'img[src], img[srcset]':[el('',{src:'https://pbs.twimg.com/profile_images/1/demo.jpg'})]
  });
  const doc = el('', {}, {
    '[data-testid="primaryColumn"]':[main],
    '[data-testid="SideNav_AccountSwitcher_Button"]':[account],
    'a[data-testid="AppTabBar_Profile_Link"]':[el('',{href:'/Demo'})]
  });
  doc.location = {pathname:path};
  doc.defaultView={getComputedStyle:()=>({fill:'rgb(29, 155, 240)'})};
  return doc;
}
function tweet(id, handle='Demo', reply='', extras={}) {
  const text=el('A note on growth', {lang:'en'});
  const link=el('',{href:'/'+handle+'/status/'+id});
  const time=el('1h',{datetime:timestamp});
  const user=el('Display Name\n@'+handle,{}, {'[data-testid="icon-verified"]':[el()]});
  const labels=reply?[el('Replying to @'+reply)]:[];
  const metrics={
    'a[href*="/analytics"]':[el('15K')], '[data-testid="like"], [data-testid="unlike"]':[el('1,201')],
    '[data-testid="reply"]':[el('6')], '[data-testid="retweet"], [data-testid="unretweet"]':[el('21')]
  };
  const card = el('',{},{
    '[data-testid="tweetText"]':[text],'[data-testid="User-Name"]':[user], 'time[datetime]':[time],...metrics,
    'span':labels,'[data-testid="replyingTo"], div, span':labels,...extras
  });
  for (const node of [text,time,user,...labels,...Object.values(metrics).flat(),...Object.values(extras).flat()]) {
    node.closest = selector => selector==='article' ? card :
      (node===time && selector==='a[href]' ? link : null);
  }
  return card;
}

test('identifies only the signed-in profile, distinguishes follower labels and skips inconsistent accounts',()=>{
  const elements={'a[href*="/followers"], a[href*="/verified_followers"]':[
    el('3.4K Followers',{href:'/Demo/verified_followers'}),
    el('1,029 Verified followers',{href:'/Demo/verified_followers'}),
    el('17K Followers',{href:'/Other/followers'})]};
  const info=I.read(page('/Demo','',elements));
  assert.equal(info.handle,'Demo');
  assert.equal(info.avatar,'https://pbs.twimg.com/profile_images/1/demo.jpg');
  assert.equal(info.displayName,'Studio Demo');
  assert.equal(info.followers,3400);
  assert.equal(info.verifiedFollowers,1029);
  assert.equal(I.read(page('/Other','',elements)).followers,null);
  assert.equal(I.account(page('/Demo','',elements,'Other')),'');
  const foreign=S.emptyAccount('Other');
  I.merge(foreign,info,now);
  assert.deepEqual(foreign,S.emptyAccount('Other'));
});

test('account mentions in display names cannot mask a switch or replace the owner handle',()=>{
  const doc=page('/Demo');
  const button=doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  button.innerText='Jordan @Studio\n@Demo';
  assert.equal(I.read(doc).displayName,'Jordan @Studio');
  assert.equal(I.account(doc),'Demo');
  button.innerText='Jordan @Demo\n@Other';
  assert.equal(I.account(doc),'');
});

test('split reply labels work, but stale headers and quoted metrics never contribute',()=>{
  const reply=tweet('23','Friend','Demo');
  reply.querySelector('span').innerText='Replying to\n@Demo';
  const views=reply.querySelector('a[href*="/analytics"]');
  views.closest=selector=>selector==='article' ? reply : selector.includes('quoteTweet') ? el() : null;
  const stale=tweet('24','Writer','Demo');
  stale.querySelector('[data-testid="User-Name"]').innerText='From @Writer\n@Friend';
  const snap=I.read(page('/notifications/mentions','',{'article[data-testid="tweet"]':[reply,stale]}));
  assert.deepEqual(snap.comments.map(p=>[p.id,p.views]),[['23',null]]);
});

test('merges visible own tweets and replies without assigning public totals to daily analytics',()=>{
  const articles = [tweet('1'),tweet('2','Demo','Other'),tweet('3','Friend'),tweet('4','Alice')];
  const info = I.read(page('/Demo/with_replies','',{'article[data-testid="tweet"]':articles}));
  const acct = S.emptyAccount('Demo');
  B.addBenchmark(acct,{handle:'Friend'},now);
  assert.equal(I.merge(acct,info,now),acct);
  assert.equal(acct.posts.length,2);
  const post=acct.posts.find(p=>p.id==='1');
  assert.equal(post.impressions,15000);
  assert.equal(post.likes,1201);
  assert.equal(post.replies,6);
  assert.equal(post.reposts,21);
  assert.equal(post.createdAt,Date.parse(timestamp));
  assert.equal(acct.posts.find(p=>p.id==='2').kind,'reply');
  assert.deepEqual(acct.daily,{});
  assert.equal(acct.updated.content,now);
  assert.equal(acct.updated.overview,0);
  assert.equal(B.findBenchmark(acct,'friend').posts[0].views,15000);
  assert.deepEqual(acct.benchmarks.candidates.map(c=>c.handle),['Alice']);
  assert.equal(acct.radar.items.length,2);
});

test('visible notification replies preserve the addressed handle but never infer a parent ID',()=>{
  const articles=[tweet('5','Writer','Demo'),tweet('6','Other','Someone')];
  const info=I.read(page('/notifications/mentions','',{'article[data-testid="tweet"]':articles}));
  assert.equal(info.comments.length,1);
  const reply=info.comments[0];
  assert.equal(reply.inReplyToScreenName,'Demo');
  assert.equal(reply.inReplyToStatusId,'');
  assert.equal(reply.authorHandle,'Writer');
  assert.equal(reply.isBlueVerified,true);
  assert.equal(reply.text,'A note on growth');
  const acct=I.merge(S.emptyAccount('Demo'),info,now);
  assert.deepEqual(acct.posts,[]);
  assert.deepEqual(acct.radar.items,[]);
});

test('only visible, unambiguous replies on the focal status qualify as thread candidates',()=>{
  const multi=tweet('106','Multiple','Writer');
  multi.querySelector('span').innerText+=' and @Other';
  const wrongLink=tweet('107','Split','Writer');
  const link=el('@Writer',{href:'/Writer/status/987'});
  link.closest=sel=>sel==='article'?wrongLink:null;
  wrongLink.querySelector('span').querySelectorAll=sel=>sel==='a[href*="/status/"]'?[link]:[];
  const mention=tweet('108','Mention');
  mention.querySelector('[data-testid="tweetText"]').innerText='Thanks @Writer';
  const cards=[tweet('99','Before','Writer'),tweet('100','Writer'),tweet('101','Reader','writer'),
    tweet('102','Other','Reader'),multi,wrongLink,mention,tweet('109','Demo','Writer'),
    tweet('110','Writer','Reader'),tweet('111','Nested','Writer')];
  const doc=page('/Writer/status/100','',{'article[data-testid="tweet"]':cards});
  const snap=I.read(doc);
  const graph=new Map([...snap.posts,...snap.comments].map(post=>[post.id,post]));
  const acct=I.merge(S.emptyAccount('Demo'),snap,now);
  assert.deepEqual(snap.comments.map(c=>[c.id,c.inReplyToStatusId]),[['101','100']]);
  assert.deepEqual(RG.threadCandidates(graph,'100',[...graph.keys()],acct,'Demo'),[{id:'101',text:'A note on growth'}]);
  assert.equal(acct.posts.find(p=>p.id==='109').inReplyToStatusId,'100');
  assert.ok(!acct.radar.items.some(p=>p.id==='101'));
  for (const path of ['/home','/Writer/status/999','/Other/status/100','/Writer/status/100/quotes']) {
    const other=I.read(doc,path);
    assert.ok(![...other.posts,...other.comments].some(p=>p.inReplyToStatusId));
  }
});

test('focal replies are available to thread drafts without being counted as original posts',()=>{
  const cards=[tweet('201','Writer','Someone'),tweet('202','Friend','Writer')];
  const snap=I.read(page('/i/web/status/201','',{'article[data-testid="tweet"]':cards}));
  assert.deepEqual(snap.comments.map(c=>[c.id,c.inReplyToStatusId]),[['201',''],['202','201']]);
  assert.deepEqual(snap.posts,[]);
});

test('native articles upgrade short posts in the articles tab without losing impressions or titles',()=>{
  const ordinary=tweet('701');
  const acct=I.merge(S.emptyAccount('Demo'),I.read(page('/home','',{'article[data-testid="tweet"]':[ordinary]})),now);
  const native=tweet('701','Demo','',{
    '[data-testid="article-title"]':[el('Finding the right audience')],
    'a[href*="/article/"]':[el('Read article',{href:'/i/article/901'})],
    'a[href*="/analytics"]':[],
    '[data-testid="tweetText"]':[]
  });
  const doc=page('/Demo','',{'article[data-testid="tweet"]':[native]});
  const snap=I.read(doc);
  assert.equal(snap.posts[0].isArticle,true);
  assert.equal(snap.posts[0].views,null);
  I.merge(acct,snap,now);
  const top=E.topPosts(acct.posts,{kind:'article',rangeDays:7,now}).top;
  assert.deepEqual(top.map(p=>[p.id,p.title,p.articleId,p.text,p.impressions]),
    [['701','Finding the right audience','901','Finding the right audience',15000]]);
  I.merge(acct,I.read(page('/home','',{'article[data-testid="tweet"]':[ordinary]})),now);
  assert.equal(acct.posts[0].kind,'article');
  assert.equal(acct.posts[0].title,'Finding the right audience');
  assert.deepEqual(acct.daily,{});
});

test('analytics accepts native article permalinks and keeps analytics links scoped to the owner',()=>{
  const rows=['/Demo/article/810','/Demo/status/811/analytics','/Other/article/812'].map(href=>el('',{},{
    'td, [role="cell"], [role="gridcell"]':[el('Example entry'),el('14,500')],
    'time[datetime]':[el('1h',{datetime:timestamp})],
    [href.includes('/article/')?'a[href*="/article/"]':'a[href*="/status/"]']:[el('',{href})]
  }));
  const header=el('',{}, {'th, [role="columnheader"]':[el('Post'),el('Impressions')]});
  const table=el('',{}, {'tr, [role="row"]':[header,...rows]});
  const snap=I.read(page('/i/account_analytics/content','',{'table, [role="table"], [role="grid"]':[table]}));
  const acct=I.merge(S.emptyAccount('Demo'),snap,now);
  assert.deepEqual(acct.posts.map(p=>[p.id,p.kind,p.impressions]),[['810','article',14500],['811','post',14500]]);
  assert.deepEqual(acct.daily,{});
});

test('external links, inline article mentions, foreign and quoted cards stay out of the articles tab',()=>{
  const quoted=tweet('601','Demo','',{'[data-testid="article-title"]':[el('Quoted title')]});
  quoted.querySelector('[data-testid="article-title"]').closest=sel=>sel==='article'?quoted:sel.includes('quoteTweet')?el():null;
  const inline=tweet('602','Demo','',{'a[href*="/article/"]':[el('Article',{href:'/Demo/article/602'})]});
  inline.querySelector('a[href*="/article/"]').closest=sel=>sel==='article'?inline:sel.includes('tweetText')?el():null;
  const external=tweet('603','Demo','',{'a[href*="/article/"]':[el('Link',{href:'https://example.com/Demo/article/603'})]});
  const other=tweet('604','Demo','',{'a[href*="/article/"]':[el('Article',{href:'/Other/article/604'})]});
  const cards=[quoted,inline,external,other];
  const snap=I.read(page('/Demo','',{'article[data-testid="tweet"]':cards}));
  assert.equal(snap.posts.length,4);
  assert.ok(snap.posts.every(p=>!p.isArticle));
});

test('uses the current X image source without guessing another image size',()=>{
  const doc=page('/home');
  const image=doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]').querySelector('img[src], img[srcset]');
  const src='https://pbs.twimg.com/profile_images/1/demo_normal.jpg?format=jpg&name=small';
  image.getAttribute=()=>src;
  assert.equal(I.read(doc).avatar,src);
  image.currentSrc='https://pbs.twimg.com/profile_images/2/new.jpg';
  assert.equal(I.read(doc).avatar,image.currentSrc);
  const acct=S.emptyAccount('Demo');
  I.merge(acct,I.read(doc),now);
  assert.equal(acct.avatar,image.currentSrc);
  image.closest=selector=>selector.includes('UserAvatar-Container')?el('',{'data-testid':'UserAvatar-Container-Other'}):null;
  assert.equal(I.read(doc).avatar,'');
});

test('looks for a background portrait on the owner profile, never a post or another account',()=>{
  const src='https://pbs.twimg.com/profile_images/1/demo.png';
  const avatar=el();
  avatar.style={backgroundImage:'url("'+src+'")'};
  const doc=page('/demo','',{'[data-testid="UserAvatar-Container-Demo" i]':[avatar]});
  const button=doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  button.querySelectorAll=()=>[];
  assert.equal(I.read(doc).avatar,src);
  assert.equal(I.read(doc,'/Other').avatar,'');
  avatar.closest=sel=>sel.includes('article')?el():null;
  assert.equal(I.read(doc).avatar,'');
  button.style=avatar.style;
  assert.equal(I.read(doc,'/home').avatar,src);
  button.innerText='New Account\n@Other';
  assert.equal(I.read(doc).avatar,'');
});

test('uses the signed-in profile link before the main column is ready and ignores unrelated images',()=>{
  const src='https://pbs.twimg.com/default_profile_images/default_profile_normal.png';
  const profile=el('',{href:'/Demo'},{'img[src], img[srcset]':[
    el('',{src:'https://pbs.twimg.com/media/photo.jpg'}),
    el('',{src:'https://pbs.twimg.com/profile_images/../media/photo.jpg'}),
    el('',{src:'https://pbs.twimg.com.example.org/profile_images/1/wrong.png'}),
    el('',{src:'https://pbs.twimg.com/profile_images/1/hidden.png',hidden:true}),
    el('',{src})
  ]});
  const doc=el('',{},{'a[data-testid="AppTabBar_Profile_Link"]':[profile]});
  assert.equal(I.read(doc).avatar,src);
});

test('dated analytics rows preserve earlier fields and ignore unrelated totals, percentages and invalid dates',()=>{
  const text='Verified followers\n230\nFollowers\n1,203\nImpressions\n4M\n2026-10-09\nImpressions\n12.5K\nVerified impressions\n1,024\n2026年10月10日\n曝光量 123\n2026-02-30\n曝光量 777';
  const acct=S.emptyAccount('Demo');
  acct.daily['2026-10-10']={impV:98};
  I.merge(acct,I.read(page('/i/account_analytics',text)),now);
  assert.deepEqual(acct.daily,{'2026-10-09':{imp:12500,impV:1024},'2026-10-10':{imp:123,impV:98}});
  assert.equal(acct.followers,1203);
  assert.equal(acct.verifiedFollowers,230);
  assert.equal(acct.updated.overview,now);
  assert.deepEqual(I.read(page('/home',text)).daily,{});
  assert.deepEqual(I.read(page('/i/account_analytics','Past 28 days\nImpressions 98K\n+14%')).daily,{});
});

test('only merges labelled rewards on the rewards page, preserving the total when history is partial',()=>{
  const path='/i/jf/creators/original_content_rewards';
  const text='Total earnings\n$1,200.52\nNext payout\nOct 20, 2026\n$340.25\nOct 1, 2026';
  const acct=I.merge(S.emptyAccount('Demo'),I.read(page(path,text)),now);
  assert.equal(acct.ocr.total,1200.52);
  assert.equal(acct.ocr.nextPayoutDate,'2026-10-20');
  assert.deepEqual(acct.ocr.payouts,[{date:'2026-10-01',amount:340.25}]);
  I.merge(acct,I.read(page(path,'$120.40\nOct 2, 2026')),now);
  assert.equal(acct.ocr.total,1200.52);
  assert.equal(acct.ocr.payouts.length,2);
  assert.equal(I.read(page('/home',text)).ocr,null);
});

test('other pages can contribute public posts only, excluding protected, ads, replies and unknown metrics',()=>{
  const acct=S.emptyAccount('Demo');
  const sample={authorHandle:'Writer',createdAt:now-1000,text:'visible post',views:12000,reposts:8};
  const posts=[{}, {protectedAuthor:true}, {promoted:true}, {isReply:true}, {views:undefined},
    {authorHandle:'Demo'}, {inReplyToStatusId:'19'}, {createdAt:0}].map((fields,i)=>({...sample,id:String(i+10),...fields}));
  I.mergePublic(acct,posts,now);
  assert.deepEqual(acct.radar.items.map(p=>p.id),['10']);
  assert.equal(acct.radar.items[0].retweets,8);
  assert.equal(acct.radar.items[0].url,'https://x.com/Writer/status/10');
  assert.equal(acct.posts.length,0);
});

test('maps analytics tables by explicit headers instead of column position and rejects ambiguous dates',()=>{
  const row=(values, header=false)=>el('',{},{
    [header ? 'th, [role="columnheader"]' : 'td, [role="cell"], [role="gridcell"]']:values.map(v=>el(v))
  });
  const table=el('',{}, {'tr, [role="row"]':[
    row(['Verified impressions','Date','Impressions','Engagement rate'],true),
    row(['123','2026-10-08','10,023','3.2%']),
    row(['99','2026-10-09','4.3K','12.4%']),
    row(['103','Past 28 days','8000','3%']),
    row(['102','2026-10-33','4000','0%']),
  ]});
  const doc=page('/i/account_analytics','',{'table, [role="table"], [role="grid"]':[table]});
  assert.deepEqual(I.read(doc).daily, {'2026-10-08':{impV:123,imp:10023},'2026-10-09':{impV:99,imp:4300}});
});

test('date range headings never become a single day; timestamp-less repost metrics cannot replace full entries',()=>{
  const range=page('/i/account_analytics','2026-10-01\n–\n2026-10-08\nImpressions\n18,000');
  assert.deepEqual(I.read(range).daily,{});
  const info=I.read(page('/Demo','',{'article[data-testid="tweet"]':[tweet('7')]}));
  const acct=I.merge(S.emptyAccount('Demo'),info,now);
  I.merge(acct,{...info,posts:[{...info.posts[0],createdAt:0,views:99}]},now+1000);
  assert.equal(acct.posts[0].impressions,15000);
});

test('single-post analytics rows do not become daily totals or copy somebody else’s metrics',()=>{
  const row=(owner,id)=>{
    const post=el('One experiment',{},{'a[href*="/status/"]':[el('One experiment',{href:'/'+owner+'/status/'+id})]});
    return el('',{},{
      'td, [role="cell"], [role="gridcell"]':[post,el('2026-10-10'),el('12,340'),el('58'),el('7'),el('10'),el('122')],
      'time[datetime]':[el('1h',{datetime:timestamp})],
      'a[href*="/status/"]':post.querySelectorAll('a[href*="/status/"]')
    });
  };
  const header=el('',{}, {'th, [role="columnheader"]':['Post','Date','Impressions','Likes','Replies','Reposts','Engagements'].map(k=>el(k))});
  const table=el('',{}, {'tr, [role="row"]':[header,row('Demo','12'),row('Someone','13')]});
  const acct=I.merge(S.emptyAccount('Demo'),I.read(page('/i/account_analytics/content','',{'table, [role="table"], [role="grid"]':[table]})),now);
  assert.deepEqual(acct.daily,{});
  assert.equal(acct.posts.length,1);
  assert.deepEqual([acct.posts[0].id,acct.posts[0].impressions,acct.posts[0].likes,acct.posts[0].replies,acct.posts[0].reposts,acct.posts[0].engagements],
    ['12',12340,58,7,10,122]);
});

test('switching accounts and non-profile routes never attach a timeline avatar to the owner',()=>{
  const profileImages=el('',{}, {'img[src], img[srcset]':[el('',{src:'https://pbs.twimg.com/profile_images/2/other.jpg'})]});
  const scope={'[data-testid^="UserAvatar-Container-"]':[profileImages]};
  const doc = page('/Demo/status/1','',scope);
  const selector = doc.querySelector.bind(doc);
  doc.querySelector=key=>key.includes('AccountSwitcher')?null:selector(key);
  assert.equal(I.read(doc).avatar,'');
  assert.equal(I.account(doc),'Demo');
});

test('undeclared properties and unsafe URLs from a separate page do not reach stored public cards',()=>{
  const acct=S.emptyAccount('Demo');
  I.mergePublic(acct,[{id:'19',authorHandle:'Friend',createdAt:now-3000,views:31000,text:'Example',
    authorAvatar:'http://example.org/untrusted.png',extra:'nothing else should be saved'}],now);
  const [row]=acct.radar.items;
  assert.equal(row.extra,undefined);
  assert.ok(!row.authorAvatar);
});

test('today chart records measured changes, excluding unrelated days and missing totals',()=>{
  const acct=S.emptyAccount('Demo');
  for (const [index,imp] of [211,459,undefined].entries()) {
    I.merge(acct,{handle:'Demo',daily:{'2026-10-09':{imp:88},'2026-10-10':imp===undefined?{impV:27}:{imp}}},now+index*300000,'Asia/Shanghai');
  }
  assert.deepEqual(acct.todayTrace['2026-10-10'].map(p=>p.total),[211,459]);
  assert.equal(acct.todayTrace['2026-10-09'],undefined);
  assert.equal(acct.daily['2026-10-10'].imp,459);
});
