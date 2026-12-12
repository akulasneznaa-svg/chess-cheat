const assert = require('node:assert/strict');
global.window = global;
require('../engine.js'); require('../autoplay.js');
const C = ChessAssistant;
const e4 = C.legalMoves(C.parseFEN(C.START_FEN)).find(m => C.sqName(m.from) === 'e2' && C.sqName(m.to) === 'e4');
const base = {armed:true, visible:true, player:'w', fen:C.START_FEN, expectedFen:C.START_FEN, move:e4,
  rect:{left:100,top:50,right:900,bottom:850,width:800,height:800},width:1000,height:900,flipped:false};
assert.deepEqual(ChessAutoplay.prepare(base),{from:{x:550,y:700},to:{x:550,y:500}});
assert.deepEqual(ChessAutoplay.prepare({...base,flipped:true}),{from:{x:450,y:200},to:{x:450,y:400}});
for (const change of [{armed:false},{visible:false},{player:'auto'},{player:'b'}, {expectedFen:'other'}, {width:500}, {move:{...e4,promo:'Q'}}, {move:{from:e4.from,to:0}}]) {
  assert.throws(() => ChessAutoplay.prepare({...base,...change}));
}
// A partially clipped board is valid when both relevant squares remain visible.
assert.deepEqual(ChessAutoplay.prepare({...base,width:800}),{from:{x:550,y:700},to:{x:550,y:500}});
// Coordinates adapt to a smaller board and changed origin.
assert.deepEqual(ChessAutoplay.prepare({...base,rect:{left:20,top:30,right:420,bottom:430,width:400,height:400}}),{from:{x:245,y:355},to:{x:245,y:255}});
console.log('Autoplay preflight tests passed');
