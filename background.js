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
      // Attaching can change the viewport: obtain fresh board coordinates afterwards.
      async function verify() {
        var check = await chrome.tabs.sendMessage(sender.tab.id, {type:'CA_AUTOPLAY_VERIFY', fen:msg.fen, move:msg.move}, {frameId:sender.frameId || 0});
        if (!check || check.error) throw new Error(check && check.error || 'Проверка позиции не удалась.');
        [check.from, check.to].forEach(function (p) {
          if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0) throw new Error('Некорректные координаты.');
        });
        return check;
      }
      function pause(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
      async function click(point) {
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mouseMoved', x:point.x, y:point.y, button:'none', buttons:0});
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mousePressed', x:point.x, y:point.y, button:'left', buttons:1, clickCount:1});
        await pause(70);
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {type:'mouseReleased', x:point.x, y:point.y, button:'left', buttons:0, clickCount:1});
      }
      var before = await verify();
      await click(before.from);
      await pause(120);
      // Stop if the user moved, disabled autoplay, or the board shifted after selecting.
      var after = await verify();
      if (Math.abs(before.to.x - after.to.x) > 1 || Math.abs(before.to.y - after.to.y) > 1 ||
          Math.abs(before.from.x - after.from.x) > 1 || Math.abs(before.from.y - after.from.y) > 1) {
        throw new Error('Доска сдвинулась после выбора фигуры; второй клик отменён.');
      }
      await click(after.to);
    } finally { if (attached) await chrome.debugger.detach(target); }
    return {ok:true};
  })().then(sendResponse, function (error) { sendResponse({error:error.message}); });
  return true;
});
