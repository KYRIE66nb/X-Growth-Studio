const test = require('node:test');
const assert = require('node:assert/strict');
const {handleActionClick} = require('../src/background');

for (const url of ['https://x.com/search?q=follow%20train','https://x.com/demo/status/12','https://twitter.com/home']) {
  test('H targets the clicked tab without replacing it on ' + url, async () => {
    const events = [];
    await handleActionClick({id:31,url},{
      sendMessage:async (id,msg)=>{events.push([id,msg]);return {ok:true}},
      create:opts=>events.push(opts)
    });
    assert.deepEqual(events,[[31,{type:'harvey:toggle-panel'}]]);
  });
}
for (const stale of ['unreachable','no response']) {
  test('H opens a working home tab without reloading the original if ' + stale, async()=>{
    const opened=[];
    await handleActionClick({id:77,url:'https://x.com/search?q=follow'},{
      sendMessage:async()=>{if(stale==='unreachable') throw Error('Receiving end does not exist')},
      create:opts=>opened.push(opts)
    });
    assert.deepEqual(opened,[{url:'https://x.com/home'}]);
  });
}
