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
  var selectedTurn = null;
  var playerChoice = 'auto';
  var previousPosition = null;
  var autoplayEnabled = false;
  var autoplayReady = false;
  var autoplayGeneration = 0;
  var attemptedFen = null;

  // ---------- Поиск доски ----------
  function findBoard() {
    return document.querySelector('wc-chess-board') ||
           document.querySelector('chess-board') ||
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

      // chess.com обычно указывает клетку классом square-XY: X — файл, Y — горизонталь.
      var square = cls.match(/\bsquare-([1-8])([1-8])\b/);
      if (square) {
        var index = (8 - Number(square[2])) * 8 + Number(square[1]) - 1;
        if (!grid[index]) found++;
        grid[index] = color + type;
        return;
      }

      // Запасной вариант для досок с координатами в стилях.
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
      var flipped = /\b(?:flipped|orientation-black)\b/.test(board.getAttribute('class') || '');
      if (flipped) { file = 7 - file; rank = 7 - rank; }
      var idx = rank * 8 + file;
      if (!grid[idx]) found++;
      grid[idx] = color + type;
    });

    // Позиция с одним королём каждой стороны может содержать всего две фигуры.
    if (grid.filter(function (p) { return p === 'wK'; }).length !== 1 ||
        grid.filter(function (p) { return p === 'bK'; }).length !== 1) return null;

    var placement = grid.join(',');
    if (previousPosition && previousPosition.board.join(',') !== placement) {
      var moves = CA.legalMoves(previousPosition);
      var next = null;
      for (var i = 0; i < moves.length; i++) {
        var candidate = CA.makeMove(previousPosition, moves[i]);
        if (candidate.board.join(',') === placement) { next = candidate; break; }
      }
      if (next) {
        previousPosition = next;
        selectedTurn = next.turn;
        var select = document.getElementById('ca-turn');
        if (select) select.value = selectedTurn;
        return CA.toFEN(next);
      }
      // Пропущенные ходы или переход на другую доску: пользователь задаёт ход вручную.
      previousPosition = null; selectedTurn = null;
      var turnSelect = document.getElementById('ca-turn');
      if (turnSelect) turnSelect.value = '';
      if (overlay) overlay.setStatus('Не удалось определить очередь хода. Выберите её вручную.');
    }
    if (!previousPosition) {
      var start = CA.parseFEN(CA.START_FEN);
      var isStart = start.board.join(',') === placement;
      if (isStart && !selectedTurn) selectedTurn = 'w';
      var initialSelect = document.getElementById('ca-turn');
      if (initialSelect) initialSelect.value = selectedTurn || '';
      if (!selectedTurn) return null;
      // Права известны только для начальной позиции.
      previousPosition = { board: grid, turn: selectedTurn, castling: isStart ? 'KQkq' : '-', ep: -1, halfmove: 0, fullmove: 1 };
    }
    return CA.toFEN(previousPosition);
  }

  function currentFen() {
    // Не используем статичные FEN из скриптов страницы и устаревшую позицию.
    return readPositionFromDOM();
  }

  // Автоматическое определение по ориентации доски — лишь предположение:
  // при просмотре чужой партии или перевороте нужно выбрать сторону вручную.
  function playerColor() {
    if (playerChoice !== 'auto') return playerChoice;
    var board = findBoard();
    if (!board) return null;
    return /\b(?:flipped|orientation-black)\b/.test(board.getAttribute('class') || '') ? 'b' : 'w';
  }

  // ---------- Подсветка ----------
  function drawHighlight(move) {
    var board = findBoard();
    if (!board) return;
    // wc-chess-board может иметь тень/внутренний контейнер — ищем позиционируемый родитель
    var host = board;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    var flipped = /\b(?:flipped|orientation-black)\b/.test(board.getAttribute('class') || '');
    CO.highlightMove(host, move, flipped !== overlay.settings.flipped);
  }

  function disableAutoplay(message) {
    var wasEnabled = autoplayEnabled;
    autoplayEnabled = false; autoplayReady = false; autoplayGeneration++;
    var input = document.getElementById('ca-autoplay');
    if (input) input.checked = false;
    if (wasEnabled) chrome.runtime.sendMessage({type:'CA_PLAY_STOP'}, function () { void chrome.runtime.lastError; });
    if (message && wasEnabled && overlay) overlay.setStatus(message);
  }

  function verifyAutoplay(fen, move) {
    var board = findBoard();
    if (!board) throw new Error('Доска не найдена.');
    var rect = board.getBoundingClientRect();
    var points = window.ChessAutoplay.prepare({
      armed: autoplayEnabled, visible: !document.hidden, player: playerChoice,
      fen: currentFen(), expectedFen: fen, move: move, rect: rect,
      flipped: /\b(?:flipped|orientation-black)\b/.test(board.getAttribute('class') || ''),
      width: window.innerWidth, height: window.innerHeight
    });
    [points.from, points.to].forEach(function (point) {
      var hit = document.elementFromPoint(point.x, point.y);
      if (!hit || (hit !== board && !board.contains(hit))) throw new Error('Доска закрыта другим элементом.');
    });
    return points;
  }

  function maybePlay(fen, result) {
    if (!autoplayEnabled || !autoplayReady || !result || !result.move || attemptedFen === fen) return Promise.resolve(result);
    try { verifyAutoplay(fen, result.move); }
    catch (error) { disableAutoplay(); return Promise.reject(error); }
    attemptedFen = fen;
    return new Promise(function (resolve, reject) {
      chrome.runtime.sendMessage({type:'CA_PLAY_MOVE', fen:fen, move:result.move}, function (response) {
        if (chrome.runtime.lastError || !response || response.error) {
          var error = chrome.runtime.lastError && chrome.runtime.lastError.message || response && response.error || 'Автоход не выполнен.';
          disableAutoplay(); return reject(new Error(error));
        }
        // Site may ignore automated input; stop rather than retrying blindly.
        setTimeout(function () {
          if (autoplayEnabled && currentFen() === fen) disableAutoplay('Ход не подтверждён доской. Автоигра выключена; сделайте ход вручную.');
        }, 3000);
        resolve(result);
      });
    });
  }

  // ---------- Инициализация ----------
  function init() {
    if (overlay) return;
    overlay = CO.createOverlay({
      getFen: function () { return currentFen(); },
      onAnalyze: function (fen, settings) {
        if (!fen) return Promise.reject(new Error('Не удалось определить позицию или очередь хода. Выберите, кто сейчас ходит.'));
        var pos = CA.parseFEN(fen);
        var player = playerColor();
        if (!player) return Promise.reject(new Error('Выберите свою сторону.'));
        if (pos.turn !== player) return Promise.reject(new Error('Сейчас ход соперника. Подсказка доступна только в ваш ход.'));
        if (settings.state.cachedFen === fen && settings.state.cachedResult) {
          drawHighlight(settings.state.cachedResult.move);
          return maybePlay(fen, settings.state.cachedResult);
        }
        // Расчёт выполняется вне страницы.
        return new Promise(function (resolve, reject) {
          chrome.runtime.sendMessage({type: 'CA_SEARCH', fen: fen, skill: settings.skill,
            depth: settings.depth, maxPerfect: settings.maxPerfect,
            perfectUsed: settings.state.perfectUsed, lastPerfect: !!settings.state.lastPerfect}, function (response) {
            if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
            if (!response || response.error) return reject(new Error(response && response.error || 'Движок недоступен'));
            // Не показывать и не учитывать результат для уже изменившейся позиции.
            if (currentFen() !== fen || playerColor() !== player) return resolve(null);
            var res = response.result;
            if (res && res.move) {
              if (res.perfectUsed != null) settings.state.perfectUsed = res.perfectUsed;
              settings.state.lastPerfect = res.isPerfect;
              settings.state.cachedFen = fen;
              settings.state.cachedResult = res;
              drawHighlight(res.move);
            }
            maybePlay(fen, res).then(resolve, reject);
          });
        });
      },
      onSettings: function () {}
    });
    window.__caOverlay = overlay;
    var body = document.querySelector('#ca-overlay .ca-body');
    var turnRow = document.createElement('div');
    turnRow.className = 'ca-row';
    turnRow.innerHTML = '<label for="ca-turn" class="ca-label">Сейчас ходят</label> <select id="ca-turn"><option value="">Неизвестно</option><option value="w">Белые</option><option value="b">Чёрные</option></select>';
    body.insertBefore(turnRow, body.firstChild);
    turnRow.querySelector('select').addEventListener('change', function () {
      disableAutoplay('Очередь изменена: автоигра выключена.');
      selectedTurn = this.value || null;
      if (previousPosition && selectedTurn) previousPosition.turn = selectedTurn;
      else previousPosition = null;
      lastFen = null;
      CO.clearHighlight(findBoard());
      overlay.notifyPosition(currentFen());
    });
    var playerRow = document.createElement('div');
    playerRow.className = 'ca-row';
    playerRow.innerHTML = '<label for="ca-player" class="ca-label">Моя сторона</label> <select id="ca-player"><option value="auto">Авто (по доске)</option><option value="w">Белые</option><option value="b">Чёрные</option></select>';
    body.insertBefore(playerRow, body.firstChild);
    playerRow.querySelector('select').addEventListener('change', function () {
      disableAutoplay('Цвет изменён: автоигра выключена.');
      playerChoice = this.value; CO.clearHighlight(findBoard());
    });
    var playRow = document.createElement('div'); playRow.className = 'ca-row';
    playRow.innerHTML = '<label><input type="checkbox" id="ca-autoplay"> Автоигра (только своя сторона)</label>';
    body.insertBefore(playRow, body.firstChild);
    playRow.querySelector('input').addEventListener('change', function () {
      if (!this.checked) { disableAutoplay('Автоигра выключена.'); return; }
      if (playerChoice === 'auto' || !currentFen() || document.hidden) {
        this.checked = false; overlay.setStatus('Для автоигры выберите свой цвет вручную и проверьте очередь хода.'); return;
      }
      autoplayEnabled = true; autoplayReady = false; attemptedFen = null;
      var generation = ++autoplayGeneration;
      overlay.setStatus('Подключение автоигры…');
      chrome.runtime.sendMessage({type:'CA_PLAY_START'}, function (response) {
        var error = chrome.runtime.lastError && chrome.runtime.lastError.message || response && response.error || (!response && 'Нет ответа от браузера.');
        if (generation !== autoplayGeneration || !autoplayEnabled) return;
        if (error) { disableAutoplay('Не удалось подключить автоигру: ' + error); return; }
        autoplayReady = true;
        var board = findBoard();
        if (board) board.scrollIntoView({block:'center', inline:'nearest', behavior:'instant'});
        if (!overlay.settings.auto) overlay.root.querySelector('.ca-btn-auto').click();
        var fen = currentFen();
        if (fen && CA.parseFEN(fen).turn === playerChoice) {
          if (overlay.state.busy) overlay.state.pendingFen = fen;
          else overlay.analyze(fen);
        } else overlay.setStatus('Автоигра подключена: ожидание вашего хода.');
      });
    });
    overlay.setStatus('Проверьте свою сторону и очередь хода. Авто определяет сторону по ориентации доски.');
  }

  // Следим за доской
  var debounce = null;
  function watch() {
    var board = findBoard();
    if (!board) { setTimeout(watch, 1500); return; }
    boardEl = board;
    currentFen();
    var obs = new MutationObserver(function () {
      clearTimeout(debounce);
      debounce = setTimeout(function () {
        var fen = currentFen();
        if (fen !== lastFen) {
          // Новая позиция = соперник сходил (или вы). Сбрасываем подсветку.
          CO.clearHighlight(boardEl);
          lastFen = fen;
          moveCount++;
          if (overlay) overlay.notifyPosition(fen);
        }
      }, 400);
    });
    obs.observe(board, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    // При навигации chess.com может заменить элемент доски целиком.
    var monitor = setInterval(function () {
      if (findBoard() !== board) {
        clearInterval(monitor); obs.disconnect(); disableAutoplay('Доска заменена: автоигра выключена.'); previousPosition = null; selectedTurn = null; lastFen = null; watch();
      }
    }, 1500);
  }

  document.addEventListener('visibilitychange', function () { if (document.hidden) disableAutoplay('Вкладка скрыта: автоигра выключена.'); });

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
  chrome.runtime && chrome.runtime.onMessage && chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg) return;
    if (msg.type === 'CA_AUTOPLAY_DETACHED') { disableAutoplay('Подключение браузера закрыто: автоигра выключена.'); return; }
    if (msg.type === 'CA_AUTOPLAY_VERIFY') {
      try { sendResponse(verifyAutoplay(msg.fen, msg.move)); }
      catch (error) { disableAutoplay(); sendResponse({error:error.message}); }
      return;
    }
    if (msg.type === 'CA_TOGGLE' && overlay) overlay.toggle();
    if (msg.type === 'CA_ANALYZE' && overlay) overlay.analyze(currentFen());
    if (msg.type === 'CA_RESET' && overlay) { disableAutoplay('Автоигра выключена.'); overlay.resetGame(); }
  });
})();
