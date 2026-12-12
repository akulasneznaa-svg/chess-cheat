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

// Sends real browser input only to the active chess.com tab after a fresh content-script preflight.
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== 'CA_PLAY_MOVE') return;
  (async function () {
    if (!sender.tab || !sender.tab.id || !sender.url || !/^https:\/\/(?:www\.)?chess\.com\//i.test(sender.url)) throw new Error('Недопустимая вкладка.');
    var tab = await chrome.tabs.get(sender.tab.id);
    if (!tab.active) throw new Error('Вкладка не активна.');
    var target = {tabId: sender.tab.id}, attached = false;
    try {
      await chrome.debugger.attach(target, '1.3'); attached = true;
      // Re-check the DOM after attaching; do not trust coordinates from the request.
      var check = await chrome.tabs.sendMessage(sender.tab.id, {type:'CA_AUTOPLAY_VERIFY', fen:msg.fen, move:msg.move}, {frameId:sender.frameId || 0});
      if (!check || check.error) throw new Error(check && check.error || 'Проверка позиции не удалась.');
      var points = [check.from, check.to];
      for (var i = 0; i < points.length; i++) {
        var p = points[i];
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0) throw new Error('Некорректные координаты.');
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mousePressed', x:p.x, y:p.y, button:'left', clickCount:1});
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mouseReleased', x:p.x, y:p.y, button:'left', clickCount:1});
      }
    } finally { if (attached) await chrome.debugger.detach(target); }
    return {ok:true};
  })().then(sendResponse, function (error) { sendResponse({error:error.message}); });
  return true;
});
