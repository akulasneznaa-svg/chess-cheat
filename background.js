/* Off-page search keeps the chess.com UI responsive. */
importScripts('engine.js');
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.type !== 'CA_SEARCH') return;
  try {
    var state = {perfectUsed: Math.max(0, Number(msg.perfectUsed) || 0)};
    var result = ChessAssistant.humanPick(ChessAssistant.parseFEN(msg.fen), {
      skill: Math.max(0, Math.min(1, Number(msg.skill) || 0)),
      depth: Math.max(2, Math.min(4, Number(msg.depth) || 3)),
      maxPerfect: Math.max(0, Math.min(5, Number(msg.maxPerfect) || 0)), state: state
    });
    sendResponse({result: result});
  } catch (error) { sendResponse({error: error.message}); }
});
