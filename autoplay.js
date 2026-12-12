/* Coordinate and preflight checks, shared by the content script and tests. */
(function (global) {
  'use strict';
  function prepare(options) {
    var C = global.ChessAssistant;
    if (!options.armed || !options.visible || !options.player || options.player === 'auto') throw new Error('Автоход выключен или цвет не выбран вручную.');
    if (!options.fen || options.fen !== options.expectedFen) throw new Error('Позиция изменилась: автоход отменён.');
    var pos = C.parseFEN(options.fen), move = options.move;
    if (pos.turn !== options.player || !move) throw new Error('Сейчас не ваш ход.');
    if (move.promo) throw new Error('Превращение пешки выполните вручную: автоход остановлен.');
    var legal = C.legalMoves(pos).some(function (m) { return m.from === move.from && m.to === move.to && !m.promo; });
    if (!legal) throw new Error('Ход больше не является допустимым.');
    var r = options.rect;
    if (!r || r.width < 80 || r.height < 80 || Math.abs(r.width - r.height) > 4 || r.left < 0 || r.top < 0 || r.right > options.width || r.bottom > options.height) {
      throw new Error('Доска не полностью видна: автоход остановлен.');
    }
    function cell(index) {
      var rank = Math.floor(index / 8), file = index % 8;
      if (options.flipped) { rank = 7 - rank; file = 7 - file; }
      return {x:r.left + (file + 0.5) * r.width / 8, y:r.top + (rank + 0.5) * r.height / 8};
    }
    return {from:cell(move.from), to:cell(move.to)};
  }
  global.ChessAutoplay = {prepare:prepare};
})(typeof window !== 'undefined' ? window : globalThis);
