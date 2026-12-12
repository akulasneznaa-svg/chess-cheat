const assert = require('node:assert/strict');
global.window = global;
require('../engine.js');
const C = global.ChessAssistant;
let p = C.parseFEN(C.START_FEN);
assert.equal(C.legalMoves(p).length, 20);
for (const depth of [2, 3, 4]) {
  const scored = C.scoreRootMoves(p, depth);
  assert.equal(scored.length, 20);
  assert.ok(scored.every(x => Number.isFinite(x.score)));
}
// A mate in one must be recognised at the horizon, including at depth 1.
p = C.parseFEN('7k/5Q2/6K1/8/8/8/8/8 w - - 0 1');
assert.ok(C.scoreRootMoves(p, 1).some(x => x.score >= 99999));
console.log('engine search tests passed');
