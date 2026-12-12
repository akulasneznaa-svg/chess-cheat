chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== 'CA_SEARCH' || msg.target !== 'offscreen') return;
  StockfishSearch.analyze(msg).then(function (result) { sendResponse({result: result}); },
    function (error) { sendResponse({error: error.message}); });
  return true;
});
