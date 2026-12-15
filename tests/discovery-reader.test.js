'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const reader = require('../src/content/discovery-reader');

// Minimal, offline DOM surface. Rows disappear as a virtualized timeline scrolls.
function element(text = '', attrs = {}, children = {}) {
  return {
    innerText: text, getAttribute: key => attrs[key] ?? null,
    checkVisibility: () => !attrs.hidden,
    closest: () => null,
    querySelectorAll: sel => children[sel] || [],
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
  };
}

function article(id, opts = {}) {
  const time = element('2h', {datetime: '2026-01-15T10:30:00Z'});
  const anchor = element('', {href: opts.href || '/alice/status/' + id});
  const badge = element('', {'aria-label': 'Verified account'});
  badge.color = opts.color || 'rgb(29, 155, 240)';
  const head = element('Alice @alice', {}, {
    '[data-testid="icon-verified"]': opts.plain ? [] : [badge],
    '[data-testid="icon-lock"]': opts.locked ? [element()] : [],
  });
  const text = element(opts.text ?? 'Good morning!', {lang: 'en', hidden: opts.hidden});
  const labels = opts.label ? [element(opts.label)] : [];
  const metrics = {
    '[data-testid="like"], [data-testid="unlike"]': [element('1.2K', {'aria-label':'1,218 Likes. Like'})],
    '[data-testid="retweet"], [data-testid="unretweet"]': [element('2.3万')],
    '[data-testid="reply"]': [element('7')],
    'a[href*="/analytics"]': [element('10.5K')],
  };
  const post = element('', {}, {
    '[data-testid="User-Name"]': [head],
    '[data-testid="tweetText"]': [text],
    'time[datetime]': [time],
    'span': labels,
    '[data-testid="socialContext"]': opts.repost ? [element('Someone reposted')] : [],
    ...metrics,
  });
  post.parentElement = element();
  for (const el of [head, text, time, ...labels, ...Object.values(metrics).flat()]) {
    el.closest = sel => sel === 'article' ? post :
      (el === time && sel === 'a[href]') ? anchor : null;
  }
  if (opts.quote) text.closest = sel => sel === 'article' ? post : element();
  return post;
}
function page(rows) {
  const doc = element('', {}, {'article[data-testid="tweet"]': rows});
  doc.defaultView = {getComputedStyle: el => ({color: el.color})};
  doc.visibilityState = 'hidden';
  return doc;
}

test('extracts public author, permalink, visible text and localized metrics once', () => {
  const rows = [article('42'), article('42'), article('43',{plain:true}),
    article('44',{color:'rgb(255, 200, 0)'})];
  const posts = reader.extractDiscoveryPosts(page(rows));
  assert.deepEqual(posts.map(p => p.id), ['42','43','44']);
  assert.deepEqual(posts[0], {
    id:'42', authorHandle:'alice', text:'Good morning!', lang:'en', createdAt:Date.UTC(2026,0,15,10,30),
    isBlueVerified:true, verifiedType:'Blue', protectedAuthor:false, inReplyToStatusId:'',
    likes:1218, reposts:23000, views:10500, replies:7
  });
  assert.equal(posts[1].isBlueVerified, false);
  assert.equal(posts[2].isBlueVerified, false);
});
test('rejects unsafe links, hidden bodies, private posts, quotes, ads, reposts and reply markers', () => {
  const blocked = [{href:'https://example.org/a/status/1'}, {hidden:true}, {locked:true}, {quote:true},
    {label:'Ad'}, {label:'推广'}, {label:'Replying to @alice'}, {repost:true}, {text:'RT @alice'}, {text:' '}];
  assert.deepEqual(reader.extractDiscoveryPosts(page(blocked.map((o,i)=>article(String(i+1),o)))), []);
});
function fixture(query='topic') {
  let listener, clock=0;
  const scrolls=[];
  const win = {location:new URL('https://x.com/search?f=top'),
    document: page([]), scrollBy(...args){ scrolls.push(args); }};
  win.location.searchParams.set('q', query+' -filter:replies -filter:retweets');
  const runtime = {id:'demo',onMessage:{addListener(fn){listener=fn;},removeListener(fn){if(listener===fn)listener=null;}}};
  const {dispose}=reader.mountDiscoveryReader(win,{runtime},()=>clock);
  return {win, scrolls, dispose,
    poll(msg={query,limit:60},sender='demo') {
      clock+=1000;
      let result;
      listener?.({type:'xguru:discover-collect', ...msg},{id:sender},r=>{result=r;});
      return result;
    }};
}
test('matches exact search, reads only from internal requests, caps at 60 across virtualized rows',()=>{
  const f=fixture();
  assert.equal(f.poll().ready,false);
  f.win.document=page(Array.from({length:20},(_,i)=>article(String(i+1))));
  assert.equal(f.poll(undefined,'other'),undefined);
  assert.equal(f.poll({query:'other'}).ok,false);
  assert.equal(f.poll().ready,false);
  f.poll();
  assert.equal(f.scrolls.length,1);
  f.win.document=page(Array.from({length:50},(_,i)=>article(String(i+11))));
  const result=f.poll();
  assert.equal(result.ready,true);
  assert.equal(result.posts.length,60);
  assert.equal(result.posts[59].id,'60');
  f.dispose();
  assert.equal(f.poll(),undefined);
});
test('respects the default limit, refuses an active tab and bounds extra scrolling',()=>{
  const f=fixture();
  f.win.document=page(Array.from({length:31},(_,i)=>article(String(i+1))));
  assert.equal(f.poll({query:'topic'}).posts.length,25);
  f.win.document.visibilityState='visible';
  assert.equal(f.poll().ok,false);
  assert.equal(f.scrolls.length,0);
  const other=fixture();
  other.win.document=page([article('9')]);
  let result;
  for(let i=0;i<16;i++){result=other.poll();if(result.ready) break;}
  assert.equal(result.ready,true);
  assert.equal(other.scrolls.length,6);
  assert.deepEqual(result.posts.map(p=>p.id),['9']);
});
test('matches only exact seed on canonical redirects and never mixes queries or routes',()=>{
  const f=fixture();
  f.win.document=page([article('6'),article('7')]);
  f.poll();
  f.win.location=new URL('https://twitter.com/alice/status/7');
  assert.deepEqual(f.poll({postId:'7'}).posts.map(p=>p.id),['7']);
  assert.equal(f.poll().ok,false);
  assert.equal(reader.pageIdentity('https://x.com/i/web/status/7'),'post:7');
  assert.equal(reader.pageIdentity('https://x.com/search?f=live&q=topic'),'');
  assert.equal(reader.pageIdentity('https://x.com.evil.test/alice/status/7'),'');
});

test('does not treat a loading page as an empty search; ignores unrelated sidebar cards',()=>{
  const f = fixture();
  assert.equal(f.poll().ready,false);
  assert.equal(f.poll().ready,false);
  const primary = element('', {}, {'[data-testid="emptyState"]':[element('No results')]});
  f.win.document = page([article('1')]);
  const bySelector = f.win.document.querySelector.bind(f.win.document);
  f.win.document.querySelector = key => key==='[data-testid="primaryColumn"]' ? primary : bySelector(key);
  assert.deepEqual(f.poll(), {ok:true,ready:true,posts:[]});
  assert.equal(f.scrolls.length,0);
});

test('author and timestamp must agree; explicit protected and promoted markers override the card text',()=>{
  const mismatch = article('1', {href:'/bob/status/1'});
  const ad = article('2');
  ad.closest = selector => selector==='[data-testid="placementTracking"]' ? element() : null;
  const locked = article('3',{locked:true});
  assert.deepEqual(reader.extractDiscoveryPosts(page([mismatch,ad,locked])),[]);
});

test('quoted analytics links and hidden actions cannot supply another card’s metrics',()=>{
  const post = article('51');
  const quoted = element('2M');
  quoted.closest = sel => sel === 'article' ? post : sel.includes('quoteTweet') ? element() : null;
  post.querySelectorAll('a[href*="/analytics"]').unshift(quoted);
  post.querySelector('[data-testid="reply"]').checkVisibility = () => false;
  const [result] = reader.extractDiscoveryPosts(page([post]));
  assert.equal(result.views,10500);
  assert.equal(result.replies,0);
});
test('search waits for the account and stops on a different account',()=>{
  const f=fixture();
  f.win.document=page([article('1')]);
  f.win.XP={insights:{account:()=>''}};
  const req={query:'topic',owner:'demo'};
  assert.equal(f.poll(req).ready,false);
  f.win.XP.insights.account=()=>'Other';
  assert.equal(f.poll(req).ok,false);
  f.win.XP.insights.account=()=>'Demo';
  assert.equal(f.poll(req).posts.length,1);
});
