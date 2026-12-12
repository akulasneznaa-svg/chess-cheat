const assert = require('node:assert/strict');
const listeners = [], calls = [];
const event = () => ({addListener:f=>{}});
const chrome = global.chrome = {
 runtime:{onMessage:{addListener:f=>listeners.push(f)},getURL:s=>s,getContexts:async()=>[],sendMessage:async()=>({})},
 offscreen:{createDocument:async()=>{}},
 tabs:{get:async()=>({active:true}),sendMessage:async()=>({from:{x:10,y:20},to:{x:30,y:40}}),onRemoved:event(),onUpdated:event()},
 debugger:{attach:async()=>calls.push('attach'),detach:async()=>calls.push('detach'),sendCommand:async(t,cmd,p)=>calls.push(p.type+':'+p.x),onDetach:event()}
};
require('../background.js');
const sender = {url:'https://www.chess.com/game/live/1',tab:{id:7}};
function send(type, who=sender) { return new Promise(resolve => listeners[1]({type,fen:'x',move:{}},who,resolve)); }
(async()=>{
  let res = await send('CA_PLAY_MOVE'); assert.ok(res.error); assert.deepEqual(calls,[]);
  res = await send('CA_PLAY_START'); assert.deepEqual(res,{ok:true});
  res = await send('CA_PLAY_MOVE'); assert.deepEqual(res,{ok:true});
  res = await send('CA_PLAY_MOVE'); assert.deepEqual(res,{ok:true});
  assert.equal(calls.filter(x=>x==='attach').length,1);
  assert.equal(calls.filter(x=>x==='detach').length,0);
  assert.equal(calls.filter(x=>x==='mousePressed:30').length,2);
  // The board moves after selecting the piece: destination is recalculated.
  calls.length=0; let checks=0;
  chrome.tabs.sendMessage = async()=> ++checks === 1 ? {from:{x:10,y:20},to:{x:30,y:40}} : {from:{x:15,y:25},to:{x:35,y:45}};
  res = await send('CA_PLAY_MOVE'); assert.deepEqual(res,{ok:true}); assert.ok(calls.includes('mousePressed:35'));
  calls.length=0; checks=0;
  chrome.tabs.sendMessage = async()=> ++checks === 1 ? {from:{x:10,y:20},to:{x:30,y:40}} : {error:'changed'};
  res = await send('CA_PLAY_MOVE'); assert.ok(res.error);
  assert.deepEqual(calls,['mouseMoved:10','mousePressed:10','mouseReleased:10']);
  res = await send('CA_PLAY_STOP'); assert.deepEqual(res,{ok:true}); assert.equal(calls.at(-1),'detach');
  calls.length=0; res = await send('CA_PLAY_START',{url:'https://evil.example/',tab:{id:7}}); assert.ok(res.error); assert.deepEqual(calls,[]);
  // Stop during pending attach: no session is left attached.
  let release;
  chrome.debugger.attach = () => new Promise(resolve => {release=()=>{calls.push('attach');resolve();};});
  const starting = send('CA_PLAY_START');
  await new Promise(resolve => setImmediate(resolve));
  const stopping = send('CA_PLAY_STOP');
  release();
  assert.ok((await starting).error); assert.deepEqual(await stopping,{ok:true});
  assert.deepEqual(calls,['attach','detach']);
  console.log('Autoplay persistent-session tests passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
