const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
global.window = global;
require('../engine.js');
let pieces = [];
const board = {
  querySelectorAll: () => pieces,
  getBoundingClientRect: () => ({width: 800, height: 800}),
  getAttribute: () => '',
};
const document = {
  querySelector: s => s === 'wc-chess-board' ? board : null,
  getElementById: () => null,
  addEventListener: () => {}, readyState: 'loading'
};
const context = { window: {ChessAssistant: global.ChessAssistant, ChessOverlay: {}}, document,
  chrome: {}, setTimeout, clearTimeout, setInterval, clearInterval, console };
let source = fs.readFileSync('content.js', 'utf8');
source = source.replace('  // ---------- Подсветка ----------', '  window.readPositionForTest = currentFen;\n  window.setTurnForTest = function(t) { selectedTurn = t; previousPosition = null; };\n  // ---------- Подсветка ----------');
vm.runInNewContext(source, context);
function set(placements) {
  pieces = placements.map(([type, square]) => ({className: `piece ${type} square-${square}`, style: {}}));
}
set([['wk','51'],['bk','58'],['wp','52']]);
assert.equal(context.window.readPositionForTest(), null);
context.window.setTurnForTest('w');
assert.equal(context.window.readPositionForTest().split(' ').slice(0, 2).join(' '), '4k3/8/8/8/8/8/4P3/4K3 w');
set([['wk','51'],['bk','58'],['wp','54']]);
assert.equal(context.window.readPositionForTest().split(' ').slice(0, 4).join(' '), '4k3/8/8/8/4P3/8/8/4K3 b - e3');
set([['wk','51'],['bk','58']]);
context.window.setTurnForTest('b');
assert.equal(context.window.readPositionForTest().split(' ')[1], 'b');
set([['wk','51']]);
assert.equal(context.window.readPositionForTest(), null);
console.log('content position tests passed');
