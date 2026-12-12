function send(type) {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      if (tabs[0]) chrome.tabs.sendMessage(tabs[0].id, { type: type });
    });
  }
  document.getElementById('btn-analyze').addEventListener('click', function () { send('CA_ANALYZE'); });
  document.getElementById('btn-toggle').addEventListener('click', function () { send('CA_TOGGLE'); });
  document.getElementById('btn-reset').addEventListener('click', function () { send('CA_RESET'); });
