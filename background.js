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
