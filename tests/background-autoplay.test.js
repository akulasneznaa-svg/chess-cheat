const assert = require('node:assert/strict');
const listeners = [], calls = [];
const chrome = global.chrome = {
 runtime:{onMessage:{addListener:f=>listeners.push(f)},getURL:s=>s,getContexts:async()=>[],sendMessage:async()=>({})},
 offscreen:{createDocument:async()=>{}},
 tabs:{get:async()=>({active:true}),sendMessage:async()=>({from:{x:10,y:20},to:{x:30,y:40}})},
 debugger:{attach:async()=>calls.push('attach'),detach:async()=>calls.push('detach'),sendCommand:async(t,cmd,p)=>calls.push(p.type+':'+p.x)}
};
require('../background.js');
function send(sender) { return new Promise(resolve => listeners[1]({type:'CA_PLAY_MOVE',fen:'x',move:{}},sender,resolve)); }
(async()=>{
  let res = await send({url:'https://www.chess.com/game/live/1',tab:{id:7}});
  assert.deepEqual(res,{ok:true});
  assert.deepEqual(calls,['attach','mouseMoved:10','mousePressed:10','mouseReleased:10','mouseMoved:30','mousePressed:30','mouseReleased:30','detach']);
  calls.length=0;
  res = await send({url:'https://evil.example/',tab:{id:7}}); assert.ok(res.error); assert.deepEqual(calls,[]);
  chrome.tabs.sendMessage = async()=>({error:'changed'});
  res = await send({url:'https://www.chess.com/game/live/1',tab:{id:7}}); assert.ok(res.error); assert.deepEqual(calls,['attach','detach']);
  calls.length=0; let checks=0;
  chrome.tabs.sendMessage = async()=> ++checks === 1 ? {from:{x:10,y:20},to:{x:30,y:40}} : {error:'changed'};
  res = await send({url:'https://www.chess.com/game/live/1',tab:{id:7}}); assert.ok(res.error);
  assert.deepEqual(calls,['attach','mouseMoved:10','mousePressed:10','mouseReleased:10','detach']);
  console.log('Autoplay background tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
