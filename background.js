/* Service workers cannot create workers; an offscreen extension document hosts Stockfish. */
var creatingOffscreen = null;
async function ensureOffscreen() {
  var url = chrome.runtime.getURL('offscreen.html');
  var contexts = await chrome.runtime.getContexts({contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url]});
  if (contexts.length) return;
  if (!creatingOffscreen) creatingOffscreen = chrome.offscreen.createDocument({
    url: 'offscreen.html', reasons: ['WORKERS'], justification: 'Run the local chess analysis worker without blocking the page.'
  }).finally(function () { creatingOffscreen = null; });
  await creatingOffscreen;
}
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== 'CA_SEARCH' || msg.target === 'offscreen') return;
  ensureOffscreen().then(function () {
    return chrome.runtime.sendMessage(Object.assign({}, msg, {target: 'offscreen'}));
  }).then(sendResponse, function (error) { sendResponse({error: error.message}); });
  return true;
});

// One debugging session per enabled tab. It stays attached between moves.
var playSessions = new Map();
function checkSender(sender) {
  if (!sender.tab || !sender.tab.id || !sender.url || !/^https:\/\/(?:www\.)?chess\.com\//i.test(sender.url)) throw new Error('Недопустимая вкладка.');
  return sender.tab.id;
}
async function stopSession(tabId) {
  var s = playSessions.get(tabId);
  if (!s) return;
  s.active = false;
  try { await s.starting; } catch (_) {}
  if (s.inFlight) try { await s.inFlight; } catch (_) {}
  if (s.attached) { s.attached = false; try { await chrome.debugger.detach({tabId:tabId}); } catch (_) {} }
  if (playSessions.get(tabId) === s) playSessions.delete(tabId);
}
async function startSession(tabId) {
  var old = playSessions.get(tabId);
  if (old && old.active) { await old.starting; return; }
  if (old) await stopSession(tabId);
  var s = {active:true, attached:false, inFlight:null};
  playSessions.set(tabId, s);
  s.starting = (async function () {
    var tab = await chrome.tabs.get(tabId);
    if (!s.active || !tab.active) throw new Error('Автоигра выключена или вкладка не активна.');
    await chrome.debugger.attach({tabId:tabId}, '1.3');
    s.attached = true;
  })();
  try { await s.starting; }
  catch (error) { if (playSessions.get(tabId) === s) playSessions.delete(tabId); throw error; }
  if (!s.active) throw new Error('Автоигра выключена во время подключения.');
}
async function playMove(tabId, sender, msg) {
  var s = playSessions.get(tabId);
  if (!s || !s.active) throw new Error('Автоигра не подключена.');
  await s.starting;
  if (!s.active || !s.attached) throw new Error('Соединение автоигры закрыто.');
  if (s.inFlight) throw new Error('Предыдущий автоход ещё выполняется.');
  var target = {tabId:tabId};
  async function verify() {
    if (!s.active) throw new Error('Автоигра выключена.');
    var tab = await chrome.tabs.get(tabId);
    if (!tab.active) throw new Error('Вкладка не активна.');
    var check = await chrome.tabs.sendMessage(tabId, {type:'CA_AUTOPLAY_VERIFY', fen:msg.fen, move:msg.move}, {frameId:sender.frameId || 0});
    if (!s.active || !check || check.error) throw new Error(check && check.error || 'Проверка позиции не удалась.');
    [check.from, check.to].forEach(function (p) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0) throw new Error('Некорректные координаты.');
    });
    return check;
  }
  function pause(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  async function click(point) {
    if (!s.active) throw new Error('Автоигра выключена.');
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mouseMoved', x:point.x, y:point.y, button:'none', buttons:0});
    if (!s.active) throw new Error('Автоигра выключена.');
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mousePressed', x:point.x, y:point.y, button:'left', buttons:1, clickCount:1});
    try { await pause(70); }
    finally { await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mouseReleased', x:point.x, y:point.y, button:'left', buttons:0, clickCount:1}); }
  }
  s.inFlight = (async function () {
    var before = await verify();
    await click(before.from);
    await pause(120);
    // Position and board geometry are re-read; use the new target after a resize.
    var after = await verify();
    await click(after.to);
  })();
  try { await s.inFlight; } finally { s.inFlight = null; }
}
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !['CA_PLAY_START','CA_PLAY_STOP','CA_PLAY_MOVE'].includes(msg.type)) return;
  (async function () {
    var tabId = checkSender(sender);
    if (msg.type === 'CA_PLAY_START') {
      await startSession(tabId);
    } else if (msg.type === 'CA_PLAY_STOP') await stopSession(tabId);
    else await playMove(tabId, sender, msg);
    return {ok:true};
  })().then(sendResponse, function (error) { sendResponse({error:error.message}); });
  return true;
});
chrome.debugger.onDetach.addListener(function (source) {
  var s = playSessions.get(source.tabId);
  if (!s) return;
  s.attached = false;
  var unexpected = s.active;
  s.active = false;
  playSessions.delete(source.tabId);
  if (unexpected) chrome.tabs.sendMessage(source.tabId, {type:'CA_AUTOPLAY_DETACHED'}).catch(function () {});
});
chrome.tabs.onRemoved.addListener(function (tabId) { stopSession(tabId); });
chrome.tabs.onUpdated.addListener(function (tabId, change) { if (change.status === 'loading') stopSession(tabId); });
