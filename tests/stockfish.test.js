const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
global.window = global;
require('../engine.js');
global.Worker = class {
  constructor(file) {
    this.process = spawn(process.execPath, [file], {stdio:['pipe','pipe','pipe']});
    readline.createInterface({input:this.process.stdout}).on('line', line => this.onmessage && this.onmessage({data:line}));
    this.process.on('error', e => this.onerror && this.onerror({message:e.message}));
  }
  postMessage(s) { this.process.stdin.write(s+'\n'); }
  terminate() { this.process.kill(); }
};
require('../stockfish-search.js');
(async function() {
  const C = global.ChessAssistant;
  const opts = {fen:C.START_FEN, skill:1, depth:10, maxPerfect:2, perfectUsed:0};
  const r = await StockfishSearch.analyze(opts);
  assert.ok(C.legalMoves(C.parseFEN(opts.fen)).some(m => m.from === r.move.from && m.to === r.move.to));
  assert.ok(r.depth >= 1 && r.scored.length > 1);
  assert.ok(Number.isFinite(r.accuracy));
  assert.ok(r.perfectUsed <= 1);
  const cap = await StockfishSearch.analyze({...opts, perfectUsed:2});
  assert.ok(cap.move);
  assert.ok(cap.perfectUsed <= 3);
  assert.ok(cap.isPerfect || cap.lossCp <= 8);
  // Free queen: preserving material advantage beats diversification.
  const tactic = await StockfishSearch.analyze({...opts, skill:0.65, perfectUsed:2,
    fen:'6k1/8/8/3q4/4P3/8/8/6K1 w - - 0 1'});
  assert.equal(tactic.san, 'exd5');
  console.log('Stockfish UCI integration tests passed (depth '+r.depth+')');
})().catch(e => {console.error(e); process.exitCode=1;});
