const assert = require('node:assert/strict');
global.window = global;
require('../engine.js');
require('../stockfish-search.js');
const C = global.ChessAssistant;
const fen = C.START_FEN;
const line = (rank, uci, score) => ({rank, uci, score, depth:10});
const opts = {skill:.65, maxPerfect:2, perfectUsed:0, lastPerfect:false};
const originalRandom = Math.random;
try {
  Math.random = () => .5;
  let r = StockfishSearch.buildResult(fen, {1:line(1,'e2e4',30),2:line(2,'d2d4',15),3:line(3,'g1f3',-400)}, 'e2e4', opts, 10);
  assert.equal(r.san, 'd4');
  assert.equal(r.lossCp, 15);
  assert.equal(r.perfectUsed, 0);
  // Only a disastrously bad alternative remains: do not recommend it.
  r = StockfishSearch.buildResult(fen, {1:line(1,'e2e4',30),2:line(2,'d2d4',-400)}, 'e2e4', {...opts,perfectUsed:2}, 10);
  assert.equal(r.blocked, true);
  // Use a budgeted best move if no safe alternative exists, but never twice in a row.
  r = StockfishSearch.buildResult(fen, {1:line(1,'e2e4',30),2:line(2,'d2d4',-400)}, 'e2e4', opts, 10);
  assert.equal(r.isPerfect, true); assert.equal(r.perfectUsed, 1);
  r = StockfishSearch.buildResult(fen, {1:line(1,'e2e4',30),2:line(2,'d2d4',-400)}, 'e2e4', {...opts,perfectUsed:1,lastPerfect:true}, 10);
  assert.equal(r.blocked, true);
  // Mathematically tied alternatives cannot safely satisfy the strict limit.
  r = StockfishSearch.buildResult(fen, {1:line(1,'e2e4',30),2:line(2,'d2d4',30)}, 'e2e4', {...opts,perfectUsed:2}, 10);
  assert.equal(r.blocked, true);
} finally { Math.random = originalRandom; }
console.log('Selection safety and budget tests passed');
