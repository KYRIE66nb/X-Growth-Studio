/* Visible X page → account snapshot. No background requests or page-world dependencies. */
(function (root) {
  'use strict';
  const {parse:P, radar:R, store:S, discoveryReader:D} = typeof module !== 'undefined' && module.exports ? {
    parse:require('../core/parse'), radar:require('../core/radar'),
    store:require('../core/store'), discoveryReader:require('./discovery-reader')
  } : root.XP;

  const same = (a,b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const visible = el => !!el && !el.closest('[hidden], [aria-hidden="true"]') &&
    (!el.checkVisibility || el.checkVisibility({visibilityProperty:true, opacityProperty:true}));
  const lines = text => String(text || '').split(/[\n\t]+/).map(s=>s.trim()).filter(Boolean);
  const switcher = doc => doc.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');

  function account(doc) {
    const profile = doc.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    const fromLink = /^\/([A-Za-z0-9_]{1,15})\/?$/.exec(profile?.getAttribute('href'))?.[1];
    // Display names may mention another account before the actual handle.
    const button = switcher(doc)?.innerText || '';
    const fromButton = lines(button).filter(line=>/^@[A-Za-z0-9_]{1,15}$/.test(line)).at(-1)?.slice(1)
      || button.match(/(?:^|\s)@[A-Za-z0-9_]{1,15}(?=$|\s)/g)?.at(-1)?.trim().slice(1);
    if (fromLink && fromButton && !same(fromLink,fromButton)) return '';
    return fromLink || fromButton || '';
  }

  const avatarUrl = src => typeof src==='string' && /^https:\/\/pbs\.twimg\.com\/profile_images\/[a-zA-Z0-9_./-]+$/.test(src)
    ? src.replace(/_normal\.(?=[a-z0-9]+$)/i,'_bigger.') : '';
  function avatar(node) {
    for (const img of node?.querySelectorAll('img[src]') || []) {
      const src = avatarUrl(img.getAttribute('src'));
      if (visible(img) && src) return src;
    }
    return '';
  }

  function name(node, handle) {
    if (!visible(node)) return '';
    const text = node.innerText || '';
    const index = text.toLowerCase().lastIndexOf('@'+handle.toLowerCase());
    return index>0 ? lines(text.slice(0,index)).at(-1)?.slice(0,80) || '' : '';
  }

  function count(raw) {
    return /\d/.test(raw || '') ? R.parseCompactMetricCount(String(raw).replace(/萬/g,'万').replace(/億/g,'亿')) : null;
  }

  const labels = [
    ['verifiedFollowers', /^(?:verified followers|已?认证(?:的)?(?:关注者|粉丝)|蓝\s*V\s*粉丝|已認證跟隨者)$/i],
    ['followers', /^(?:total followers|followers|关注者|粉丝|跟隨者)$/i],
    ['impV', /^(?:verified impressions|impressions from verified (?:users|accounts)|(?:来自)?(?:已?认证|蓝\s*V)(?:用户|账号)?(?:的)?(?:曝光|展示)(?:量|次数)?)$/i],
    ['imp', /^(?:impressions|post impressions|曝光|展示)(?:量|次数)?$/i]
  ];
  const numeric = /^\d[\d.,]*(?:\s*[KMB万萬亿億])?$/i;
  function metricPair(line, next) {
    const valueFirst = /^(\d[\d.,]*\s*[KMB万萬亿億]?)\s*(.+)$/i.exec(line);
    const labelFirst = /^(.+?)[:：\s]+(\d[\d.,]*\s*[KMB万萬亿億]?)$/i.exec(line);
    for (const [key,re] of labels) {
      if (valueFirst && re.test(valueFirst[2])) return [key,count(valueFirst[1])];
      if (labelFirst && re.test(labelFirst[1])) return [key,count(labelFirst[2])];
      if (re.test(line) && numeric.test(next)) return [key,count(next)];
    }
    return null;
  }

  function validDate(raw) {
    const date=P.parseDate(raw);
    const ms=Date.parse(date);
    return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(date) ? date : '';
  }

  const postColumns = [
    ['text',/^(?:post|tweet|content|帖子|推文|内容)$/i],
    ['likes',/^(?:likes|喜欢|点赞|赞)$/i],
    ['replies',/^(?:replies|回复|评论)$/i],
    ['reposts',/^(?:reposts|retweets|转帖|转发)$/i],
    ['engagements',/^(?:engagements|互动量|互动次数)$/i],
    ['bookmarks',/^(?:bookmarks|书签|收藏)$/i],
    ['follows',/^(?:follows|新关注|新粉丝)$/i]
  ];

  const permalink=/^(?:https:\/\/(?:x|twitter)\.com)?\/(\w{1,15})\/(status|article)\/(\d{1,25})\/?(?:[?#].*)?$/;
  function articleInfo(container, source, owns=visible) {
    // A link in the post text, a quoted post or a generic website preview isn't the author's article.
    const own=el=>owns(el) && !el.closest('[data-testid="tweetText"], [data-testid="quoteTweet"], [data-testid="card.wrapper"]');
    const heading=Array.from(container.querySelectorAll('[data-testid="article-title"]')).find(own);
    const title=heading?.innerText?.trim().slice(0,500);
    let articleId=source[2]==='article'?source[3]:'';
    for (const a of container.querySelectorAll('a[href*="/article/"]')) {
      if (!own(a)) continue;
      const link=permalink.exec(a.getAttribute('href'));
      if (link?.[2]==='article' && (same(link[1],source[1]) || (link[1]==='i' && title))) {
        articleId ||= link[3];
        break;
      }
      if (!articleId && title && a.contains?.(heading)) return {};
    }
    if (!title && !articleId) return {};
    return {isArticle:true,articleId,title};
  }

  function analyticsTable(result, table, contentPage) {
    let columns=[];
    for (const row of table.querySelectorAll('tr, [role="row"]')) {
      if (!visible(row)) continue;
      const headings=Array.from(row.querySelectorAll('th, [role="columnheader"]')).filter(visible);
      if (headings.length) {
        columns=headings.map(h=>{
          const key=h.innerText.trim();
          if (/^(?:date|day|日期)$/i.test(key)) return 'date';
          return [...labels,...postColumns].find(([,re])=>re.test(key))?.[0];
        });
        continue;
      }
      const cells=Array.from(row.querySelectorAll('td, [role="cell"], [role="gridcell"]')).filter(visible);
      if (!columns.length || cells.length!==columns.length) continue;
      const link=row.querySelector('a[href*="/status/"]') || row.querySelector('a[href*="/article/"]');
      if (contentPage || columns.includes('text') || link) {
        const source=permalink.exec(link?.getAttribute('href')?.replace(/\/analytics(?=[?#]|$)/,''));
        const time=row.querySelector('time[datetime]');
        const createdAt=Date.parse(time?.getAttribute('datetime'));
        if (!same(source?.[1],result.handle) || !visible(link) || !visible(time) || !Number.isFinite(createdAt)) continue;
        const info=articleInfo(row,source);
        const post={id:source[3],authorHandle:source[1],createdAt,...info,
          text:cells[columns.indexOf('text')]?.innerText?.trim()?.slice(0,12000) || info.title || ''};
        columns.forEach((key,i)=>{
          const value=cells[i].innerText.trim();
          if (numeric.test(value) && ['imp','likes','replies','reposts','engagements','bookmarks','follows'].includes(key))
            post[key==='imp'?'views':key]=count(value);
        });
        if (post.text && post.views!=null) result.posts.push(post);
        continue;
      }
      if (!columns.includes('date')) continue;
      const day=validDate(cells[columns.indexOf('date')].innerText.trim());
      if (!day) continue;
      columns.forEach((key,i)=>{
        const value=cells[i].innerText.trim();
        if ((key==='imp' || key==='impV') && numeric.test(value)) (result.daily[day] ||= {})[key]=count(value);
      });
    }
  }

  function analytics(result, rows) {
    let date='', dateIndex=-1;
    for (let i=0;i<rows.length;i++) {
      const parsed=P.parseDate(rows[i]);
      if (parsed) {
        const isEnd=/^(?:[-–—~至到]|to)$/i.test(rows[i-1]) || P.parseDate(rows[i-1]);
        date=isEnd ? '' : validDate(rows[i]);
        dateIndex=i;
        continue;
      }
      const metric=metricPair(rows[i],rows[i+1]);
      if (!metric) continue;
      const [key,value]=metric;
      if (key==='followers' || key==='verifiedFollowers') result[key]=value;
      // Never assign an aggregate for a multi-day date range to a single day.
      else if (date && i-dateIndex<=4) (result.daily[date] ||= {})[key]=value;
    }
  }

  function earnings(rows) {
    const normalized=rows.flatMap(row=>{
      const parts=/^(.+?)\s*[:：]?\s*(\$[\d,.]+)$/.exec(row);
      return parts ? parts.slice(1) : [row];
    });
    const result=P.parseOcrLines(normalized);
    // A visible subset of past payouts is not necessarily the lifetime total.
    if (!normalized.some((line,i)=>P.parseMoney(line)!=null &&
        [normalized[i-1],normalized[i+1]].some(s=>/累计|总计|Total|Lifetime|All[- ]time/i.test(s)))) result.total=null;
    return result.status==='unknown' && result.total==null && !result.progress.length ? null : result;
  }

  function publicCard(card,doc,originals,parent) {
    if (!visible(card) || card.parentElement?.closest('article') || card.closest('[data-testid="placementTracking"]') ||
        card.querySelector('[data-testid="socialContext"], [data-testid="promotedIndicator"]')) return null;
    const own=el=>el.closest('article')===card && !el.closest('div[role="link"], [data-testid="quoteTweet"]') && visible(el);
    const first=sel=>Array.from(card.querySelectorAll(sel)).find(own);
    const time=first('time[datetime]');
    const href=time?.closest('a[href]')?.getAttribute('href');
    const match=permalink.exec(href);
    if (!match) return null;
    const [,authorHandle,,id]=match;
    const header=first('[data-testid="User-Name"]');
    if (!header || header.querySelector('[data-testid="icon-lock"], [aria-label*="Protected" i], [aria-label*="受保护"], [aria-label*="已保护"]')) return null;
    const displayed=header.innerText?.match(/@[a-zA-Z0-9_]{1,15}\b/g)?.at(-1);
    if (displayed && !same(displayed.slice(1),authorHandle)) return null;
    const original=originals.get(id);
    let target='', ambiguous=false;
    for (const label of card.querySelectorAll('[data-testid="replyingTo"], div, span')) {
      if (label.closest('[data-testid="tweetText"], [data-testid="User-Name"], [role="group"]') ||
          label.querySelector('[data-testid="tweetText"], time, [role="group"]')) continue;
      const text=label.innerText?.trim() || '';
      if (/^(?:Ad|Promoted|Sponsored|广告|廣告|推广|推廣)$/i.test(text) && own(label)) return null;
      const to=/^(?:Replying\s+to|回复|回覆|正在回复)\s*@([a-zA-Z0-9_]{1,15})\b/i.exec(text);
      if (to && own(label)) {
        if ((target && !same(target,to[1])) || text.slice(to[0].length).trim()) ambiguous=true;
        target=to[1];
        for (const a of label.querySelectorAll('a[href*="/status/"]')) {
          if (!own(a)) continue;
          const ref=permalink.exec(a.getAttribute('href'));
          if (!ref || ref[3]!==parent?.id || !same(ref[1],target)) ambiguous=true;
        }
      }
    }
    const info=target?{}:articleInfo(card,match,el=>{
      if (el.closest('article')!==card || !visible(el)) return false;
      const preview=el.closest('div[role="link"]');
      return !preview || !preview.querySelector('[data-testid="User-Name"], time');
    });
    if (!original && !target && !info.isArticle) return null;
    const body=first('[data-testid="tweetText"]');
    const text=original?.text || body?.innerText?.trim()?.slice(0,12000) || info.title;
    const createdAt=Date.parse(time.getAttribute('datetime'));
    if (!text || /^RT\s+@/i.test(text) || !Number.isFinite(createdAt)) return null;
    const badge=header.querySelector('[data-testid="icon-verified"]');
    const style=visible(badge) && doc.defaultView?.getComputedStyle(badge);
    const rgb=style && /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(style.fill==='none' ? style.color : style.fill || style.color);
    const blue=original?.isBlueVerified ?? (!!rgb && +rgb[3]>=180 && +rgb[3]-rgb[2]>=35 && +rgb[2]-rgb[1]>=35 &&
      !/business|government|organization|企业|政府|组织/i.test(badge.getAttribute('aria-label')||''));
    const readCount=selector=>{
      const node=first(selector);
      if (!node) return null;
      return count(node.getAttribute('aria-label')) ?? count(node.innerText);
    };
    return {
      id,authorHandle,authorName:name(header,authorHandle) || authorHandle,
      authorAvatar:avatar(first('[data-testid^="UserAvatar-Container-"]')),
      url:'https://x.com/'+authorHandle+'/'+match[2]+'/'+id,text,createdAt,...info,
      isReply:!!target,inReplyToScreenName:target,
      inReplyToStatusId:!ambiguous && same(parent?.authorHandle,target) && createdAt>=parent.createdAt ? parent.id : '',
      isBlueVerified:blue,verifiedType:blue?'Blue':'',authorVerified:blue,protectedAuthor:false,
      views:readCount('a[href*="/analytics"]') ?? readCount('[data-testid="analytics"]'),
      likes:readCount('[data-testid="like"], [data-testid="unlike"]'),
      reposts:readCount('[data-testid="retweet"], [data-testid="unretweet"]'),
      replies:readCount('[data-testid="reply"]'),
      bookmarks:readCount('[data-testid="bookmark"], [data-testid="removeBookmark"]'),
      media:first('[data-testid="videoPlayer"]')?'video':first('[data-testid="tweetPhoto"]')?'image':'none',
      lang:body?.getAttribute('lang') || ''
    };
  }

  function read(doc, pathname=doc.location?.pathname || '') {
    const handle=account(doc);
    const result={handle,displayName:'',avatar:'',followers:null,verifiedFollowers:null,daily:{},ocr:null,posts:[],comments:[]};
    const main=doc.querySelector('[data-testid="primaryColumn"]') || doc.querySelector('main');
    if (!handle || !visible(main)) return result;
    result.displayName=name(switcher(doc),handle);
    result.avatar=avatar(switcher(doc));
    if (/^\/i\/account_analytics(?:\/|$)/.test(pathname)) {
      const contentPage=/^\/i\/account_analytics\/content(?:\/|$)/.test(pathname);
      if (!contentPage) analytics(result,lines(main.innerText));
      for (const table of main.querySelectorAll('table, [role="table"], [role="grid"]')) {
        if (visible(table)) analyticsTable(result,table,contentPage);
      }
      for (const row of main.querySelectorAll('tr, [role="row"], [role="tooltip"]')) {
        if (!contentPage && visible(row) && !row.querySelector('a[href*="/status/"], a[href*="/article/"]')) analytics(result,lines(row.innerText));
      }
    }
    if (/^\/i\/jf\/creators\/original_content_rewards\/?$/.test(pathname)) {
      result.ocr=earnings(lines(main.innerText));
      const progress=P.classifyProgress(result.ocr?.progress || []).followers;
      if (progress && /verified|认证|蓝\s*V/i.test(progress.label)) result.verifiedFollowers=progress.current;
      return result;
    }
    if (same(/^\/(\w{1,15})(?:\/(?:with_replies|media|highlights|articles|likes))?\/?$/.exec(pathname)?.[1],handle)) {
      result.displayName ||= name(main.querySelector('[data-testid="UserName"]'),handle);
      const profileAvatar=main.querySelector('[data-testid="UserAvatar-Container-'+handle+'" i]');
      if (!profileAvatar?.closest('article')) result.avatar ||= avatar(profileAvatar);
      for (const link of main.querySelectorAll('a[href*="/followers"], a[href*="/verified_followers"]')) {
        const match=/^\/([A-Za-z0-9_]{1,15})\/(?:verified_)?followers\/?$/.exec(link.getAttribute('href'));
        if (!visible(link) || !same(match?.[1],handle) || link.closest('article')) continue;
        // X may link the total count to the verified_followers tab.
        const metric=metricPair(link.innerText.replace(/\s+/g,' ').trim());
        if (metric && ['followers','verifiedFollowers'].includes(metric[0])) result[metric[0]]=metric[1];
      }
    }
    const originals=new Map(D.extractDiscoveryPosts(doc).map(p=>[p.id,p]));
    const seen=new Set(result.posts.map(p=>p.id));
    const detail=/^\/(\w{1,15}|i\/web)\/status\/(\d{1,25})\/?$/.exec(pathname);
    const commentPage=!!detail || /^\/notifications(?:\/|$)/.test(pathname);
    let parent=null;
    const mention=new RegExp('(?:^|[^a-zA-Z0-9_])@'+handle+'(?![a-zA-Z0-9_])','i');
    for (const card of main.querySelectorAll('article[data-testid="tweet"]')) {
      const post=publicCard(card,doc,originals,parent);
      if (!post || seen.has(post.id)) continue;
      seen.add(post.id);
      const mine=same(post.authorHandle,handle);
      if (mine || !post.isReply) result.posts.push(post);
      // Only a visible focal card, followed by a label naming that author, establishes a direct reply.
      const focal=detail && detail[2]===post.id && (detail[1]==='i/web' || same(detail[1],post.authorHandle));
      if (focal) parent=post;
      else if (parent && same(parent.authorHandle,post.authorHandle)) parent=null;
      if (commentPage && !mine && (post.inReplyToStatusId || (focal && post.isReply) ||
          same(post.inReplyToScreenName,handle) || mention.test(post.text))) result.comments.push(post);
    }
    return result;
  }

  function mergePublic(acct, posts, now=Date.now()) {
    const clean=[];
    for (const p of posts || []) {
      if (!p || !/^\d{1,25}$/.test(p.id) || !/^[a-zA-Z0-9_]{1,15}$/.test(p.authorHandle || '') ||
          same(p.authorHandle,acct.handle) || p.protectedAuthor || p.promoted || p.isReply || p.inReplyToStatusId ||
          p.isRetweet || typeof p.text!=='string' || !p.text.trim() || !Number.isFinite(p.views) || p.views<0 ||
          !Number.isFinite(p.createdAt) || !(p.createdAt>0 && p.createdAt<=now)) continue;
      const post={
        id:String(p.id),authorHandle:p.authorHandle,authorName:String(p.authorName || p.authorHandle).slice(0,80),
        authorAvatar:avatarUrl(p.authorAvatar),authorVerified:!!(p.isBlueVerified || p.authorVerified),
        views:p.views,createdAt:p.createdAt,text:p.text.trim().slice(0,12000),
        media:['image','video'].includes(p.media)?p.media:'none',isArticle:!!p.isArticle,
        url:'https://x.com/'+p.authorHandle+'/status/'+p.id
      };
      for (const key of ['likes','replies','retweets','bookmarks']) {
        const value=key==='retweets'?p.reposts ?? p.retweets:p[key];
        if (Number.isFinite(value) && value>=0) post[key]=value;
      }
      clean.push(post);
    }
    if (clean.length) S.mergeRadarData(acct,clean,now);
    return acct;
  }

  function merge(acct, snap, now=Date.now(), tz='UTC') {
    if (!same(acct.handle,snap?.handle)) return acct;
    for (const key of ['displayName','avatar','followers','verifiedFollowers']) {
      if (snap[key]!=null && snap[key]!=='') acct[key]=snap[key];
    }
    const daily={};
    for (const [day,values] of Object.entries(snap.daily || {})) {
      daily[day]={...acct.daily[day],...values};
    }
    if (Object.keys(daily).length) S.mergeOverview(acct,{daily,recent:acct.recent,recentHourly:acct.recentHourly},now);
    const zone = root.XP?.tz || (typeof require === 'function' && require('../core/tz'));
    const today = zone.dayKey(now,tz);
    if (Number.isFinite(snap.daily?.[today]?.imp)) S.recordTodayTrace(acct,{[today]:snap.daily[today].imp},now);
    if (snap.ocr) S.mergeOcr(acct,snap.ocr,now);
    const posts=[];
    for (const p of snap.posts || []) {
      if (!same(p.authorHandle,acct.handle) || !p.createdAt || p.createdAt>now) continue;
      const prev=acct.posts.find(x=>x.id===p.id);
      const impressions=Number.isFinite(p.views) ? p.views : (p.isArticle ? prev?.impressions : null);
      if (!Number.isFinite(impressions)) continue;
      const item={...prev,id:p.id,kind:p.isReply?'reply':p.isArticle?'article':prev?.kind || 'post',createdAt:p.createdAt,
        text:p.text,media:p.media || prev?.media || 'none',impressions};
      if (p.isArticle && p.articleId) item.articleId=p.articleId;
      if (p.isArticle && p.title) item.title=p.title;
      if (p.isReply && p.inReplyToStatusId) item.inReplyToStatusId=p.inReplyToStatusId;
      for (const key of ['likes','replies','reposts','bookmarks','engagements','follows']) {
        if (Number.isFinite(p[key])) item[key]=p[key];
      }
      posts.push(item);
    }
    if (posts.length) S.mergeContent(acct,{posts},now,tz);
    return mergePublic(acct,snap.posts,now);
  }

  const api={account,read,merge,mergePublic};
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  else root.XP=Object.assign(root.XP || {},{insights:api});
})(typeof window!=='undefined'?window:globalThis);
