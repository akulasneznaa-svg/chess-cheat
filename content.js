/* ============================================================
   content.js — интеграция с chess.com
   - находит доску <wc-chess-board>,
   - читает позицию из DOM (фигуры .piece),
   - следит за изменениями (MutationObserver),
   - рисует подсветку рекомендованного хода.
   ============================================================ */
(function () {
  'use strict';
  var CA = window.ChessAssistant;
  var CO = window.ChessOverlay;
  if (!CA || !CO) return;

  var overlay = null;
  var boardEl = null;
  var lastFen = null;
  var moveCount = 0;

  // ---------- Поиск доски ----------
  function findBoard() {
    return document.querySelector('wc-chess-board') ||
           document.querySelector('.board') ||
           document.querySelector('[data-board-id]');
  }

  // ---------- Чтение позиции из DOM chess.com ----------
  // Фигуры: <div class="piece wp|wn|wb|wr|wq|wk|bp|...">, позиция — transform: translate(x,y)
  // или left/top в процентах. Координаты — в клетках от левого верхнего угла доски.
  function readPositionFromDOM() {
    var board = findBoard();
    if (!board) return null;
    var pieces = board.querySelectorAll('.piece');
    if (!pieces.length) return null;

    var rect = board.getBoundingClientRect();
    if (!rect.width) return null;
    var sqSize = rect.width / 8;

    var grid = new Array(64).fill(null);
    var found = 0;

    pieces.forEach(function (el) {
      var cls = el.className || '';
      var m = cls.match(/\b([wb])([pnbrqk])\b/);
      if (!m) return;
      var color = m[1], type = m[2].toUpperCase();

      // Позиция: пробуем transform, затем left/top
      var x = null, y = null;
      var tr = el.style.transform || '';
      var tm = tr.match(/translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/);
      if (tm) { x = parseFloat(tm[1]); y = parseFloat(tm[2]); }
      else {
        var lm = (el.style.left || '').match(/([\d.]+)%/);
        var tp = (el.style.top || '').match(/([\d.]+)%/);
        if (lm && tp) { x = parseFloat(lm[1]) / 100 * rect.width; y = parseFloat(tp[1]) / 100 * rect.height; }
      }
      if (x == null || y == null) return;

      var file = Math.floor(x / sqSize);
      var rank = Math.floor(y / sqSize);
      if (file < 0 || file > 7 || rank < 0 || rank > 7) return;

      // chess.com рисует доску с точки зрения белых по умолчанию (a8 сверху).
      // Если доска перевёрнута — оверлей попросит нажать «Перевернуть»,
      // но для чтения FEN мы исходим из стандартной ориентации.
      var idx = rank * 8 + file;
      grid[idx] = color + type;
      found++;
    });

    if (found < 4) return null; // слишком мало фигур — доска ещё не готова

    // Определяем сторону хода: по числу сделанных полуходов.
    // Эвристика: если белых больше/меньше — не надёжно, поэтому считаем
    // по количеству фигур и чередованию: берём из DOM chess.com, если есть.
    var turn = guessTurn(grid);

    // Рокировка/en passant из DOM не читаются — для подсказок это допустимо:
    // движок просто не предложит рокировку, если не уверен. Для точности
    // можно ввести FEN вручную в демо/попапе.
    var pos = { board: grid, turn: turn, castling: '-', ep: -1, halfmove: 0, fullmove: 1 };
    return CA.toFEN(pos);
  }

  function guessTurn(grid) {
    // chess.com хранит текущую партию; самый надёжный сигнал — класс доски
    // или наличие индикатора хода. Пробуем несколько эвристик:
    var board = findBoard();
    if (board) {
      var cls = (board.className || '') + ' ' + (board.getAttribute('class') || '');
      if (/black|flipped|orientation-black/i.test(cls)) {
        // доска перевёрнута — ход белых всё равно определяется по счёту полуходов,
        // но без истории мы не знаем. Оставляем эвристику ниже.
      }
    }
    // Эвристика по балансу материала: если белых фигур больше — скорее всего ход чёрных
    // (белые уже сходили). Это несовершенно, поэтому в оверлее есть ручной ввод FEN.
    var w = 0, b = 0;
    grid.forEach(function (p) { if (p) (p[0] === 'w' ? w++ : b++); });
    // В начальной позиции ход белых. После каждого хода разница меняется на ±1.
    // Используем чётность: если w == b -> ход белых, иначе ход чёрных.
    return w === b ? 'w' : 'b';
  }

  // Альтернатива: вытащить FEN из страницы, если chess.com его отдаёт
  function tryReadFenFromPage() {
    try {
      var scripts = document.querySelectorAll('script');
      for (var i = 0; i < scripts.length; i++) {
        var t = scripts[i].textContent || '';
        var m = t.match(/([rnbqkpRNBQKP1-8]+\/[rnbqkpRNBQKP1-8]+\/[rnbqkpRNBQKP1-8]+\/[rnbqkpRNBQKP1-8]+\/[rnbqkpRNBQKP1-8]+\/[rnbqkpRNBQKP1-8]+\/[rnbqkpRNBQKP1-8]+\/[rnbqkpRNBQKP1-8]+ [wb] [KQkq-]+ [a-h0-9-]+ \d+ \d+)/);
        if (m) return m[1];
      }
    } catch (e) {}
    return null;
  }

  function currentFen() {
    return tryReadFenFromPage() || readPositionFromDOM() || lastFen;
  }

  // ---------- Подсветка ----------
  function drawHighlight(move) {
    var board = findBoard();
    if (!board) return;
    // wc-chess-board может иметь тень/внутренний контейнер — ищем позиционируемый родитель
    var host = board;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    CO.highlightMove(host, move, overlay.settings.flipped);
  }

  // ---------- Инициализация ----------
  function init() {
    if (overlay) return;
    overlay = CO.createOverlay({
      getFen: function () { return currentFen(); },
      onAnalyze: function (fen, settings) {
        if (!fen) return Promise.reject(new Error('Не удалось прочитать позицию. Откройте партию на chess.com.'));
        var pos = CA.parseFEN(fen);
        // "Думаем" с человеческой задержкой
        return new Promise(function (resolve) {
          var res = CA.humanPick(pos, {
            skill: settings.skill,
            maxPerfect: settings.maxPerfect,
            state: settings.state
          });
          setTimeout(function () {
            if (res.move) drawHighlight(res.move);
            resolve(res);
          }, res.thinkMs || 800);
        });
      },
      onSettings: function () {}
    });
    window.__caOverlay = overlay;
    overlay.setStatus('На chess.com: нажмите «Анализ» или включите «Авто». Alt+H — показать/скрыть.');
  }

  // Следим за доской
  var debounce = null;
  function watch() {
    var board = findBoard();
    if (!board) { setTimeout(watch, 1500); return; }
    boardEl = board;
    var obs = new MutationObserver(function () {
      clearTimeout(debounce);
      debounce = setTimeout(function () {
        var fen = currentFen();
        if (fen && fen !== lastFen) {
          // Новая позиция = соперник сходил (или вы). Сбрасываем подсветку.
          CO.clearHighlight(boardEl);
          lastFen = fen;
          moveCount++;
          if (overlay) overlay.notifyPosition(fen);
        }
      }, 400);
    });
    obs.observe(board, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  }

  // Горячая клавиша: Alt+H — показать/скрыть оверлей
  document.addEventListener('keydown', function (e) {
    if (e.altKey && (e.key === 'h' || e.key === 'H' || e.key === 'р' || e.key === 'Р')) {
      e.preventDefault();
      if (overlay) overlay.toggle();
    }
  });

  // Ждём загрузки страницы
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { init(); watch(); });
  } else { init(); watch(); }

  // Сообщение от попапа
  chrome.runtime && chrome.runtime.onMessage && chrome.runtime.onMessage.addListener(function (msg) {
    if (!msg) return;
    if (msg.type === 'CA_TOGGLE' && overlay) overlay.toggle();
    if (msg.type === 'CA_ANALYZE' && overlay) overlay.analyze(currentFen());
    if (msg.type === 'CA_RESET' && overlay) overlay.resetGame();
  });
})();
