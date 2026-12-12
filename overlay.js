/* ============================================================
   overlay.js — UI оверлея (панель + подсветка на доске).
   Используется и в расширении (content script), и в демо.
   ============================================================ */
(function (global) {
  'use strict';

  var CA = global.ChessAssistant;

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  function accuracyClass(a) {
    if (a >= 85) return 'good';
    if (a >= 60) return 'ok';
    return 'bad';
  }

  function createOverlay(opts) {
    opts = opts || {};
    var onAnalyze = opts.onAnalyze; // fn(fen, settings) -> Promise<result>
    var onSettings = opts.onSettings || function () {};

    var settings = {
      skill: 0.6,        // 0..1
      maxPerfect: 2,     // ориентир, а не жёсткий лимит
      auto: false,       // авто-анализ при изменении позиции
      depth: 14,
      flipped: false     // доска перевёрнута (чёрные внизу)
    };

    var state = { perfectUsed: 0, lastFen: null, busy: false };

    // ---------- DOM ----------
    var root = el('div'); root.id = 'ca-overlay';
    root.innerHTML =
      '<div class="ca-panel">' +
        '<div class="ca-head"><span class="ca-title">♞ Chess Assistant</span>' +
        '<button class="ca-min" title="Свернуть">–</button>' +
        '<button class="ca-close" title="Скрыть">✕</button></div>' +
        '<div class="ca-body">' +
          '<div class="ca-row"><div><div class="ca-move">—</div><div class="ca-move-sub">Нажмите «Анализ»</div></div>' +
          '<div style="flex:1"></div><span class="ca-badge ok ca-acc">—</span></div>' +
          '<div class="ca-row"><span class="ca-label">Оценка (за вас)</span><div class="ca-evalbar"><div class="ca-evalfill" style="width:50%"></div></div><span class="ca-eval">50%</span></div>' +
          '<div class="ca-top">' +
            '<button class="ca-btn-analyze primary">▶ Анализ</button>' +
            '<button class="ca-btn-auto">Авто: выкл</button>' +
            '<button class="ca-btn-flip">⇅ Перевернуть</button>' +
          '</div>' +
          '<div class="ca-row"><span class="ca-label">Сила</span><input type="range" class="ca-slider ca-skill" min="0" max="100" step="1" value="60"><span class="ca-skill-val">60%</span></div>' +
          '<div class="ca-row"><label class="ca-label">Глубина поиска</label><select class="ca-depth"><option value="10">10 (быстро)</option><option value="14" selected>14</option><option value="20">20 (до 8 с)</option></select></div>' +
          '<div class="ca-row"><span class="ca-label">Цель лучших ходов</span><input type="range" class="ca-slider ca-maxperfect" min="0" max="5" value="2"><span class="ca-perfect">0 / 2</span></div>' +
          '<div class="ca-row ca-status"><span class="ca-hint">Готово</span></div>' +
          '<div class="ca-row"><span class="ca-hint">Оценки приблизительны. Цель лучших ходов не является строгим лимитом: сильная игра важнее. Используйте для обучения, а не в рейтинговых партиях.</span></div>' +
        '</div>' +
      '</div>';

    document.body.appendChild(root);

    var $ = function (sel) { return root.querySelector(sel); };
    var moveEl = $('.ca-move'), subEl = $('.ca-move-sub'), accEl = $('.ca-acc'),
        evalFill = $('.ca-evalfill'), evalEl = $('.ca-eval'), statusEl = $('.ca-status .ca-hint'),
        perfectEl = $('.ca-perfect'), skillVal = $('.ca-skill-val');

    function skillToElo(s) { return Math.round(800 + s * 1400); }
    function refreshSkill() { skillVal.textContent = Math.round(settings.skill * 100) + '%'; }

    // ---------- Drag ----------
    var head = root.querySelector('.ca-head');
    var dragging = false, dx = 0, dy = 0;
    head.addEventListener('mousedown', function (e) {
      if (e.target.tagName === 'BUTTON') return;
      dragging = true;
      var r = root.getBoundingClientRect();
      dx = e.clientX - r.left; dy = e.clientY - r.top;
      root.style.right = 'auto';
      root.style.left = r.left + 'px'; root.style.top = r.top + 'px';
    });
    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      root.style.left = (e.clientX - dx) + 'px';
      root.style.top = (e.clientY - dy) + 'px';
    });
    document.addEventListener('mouseup', function () { dragging = false; });

    // ---------- Кнопки ----------
    root.querySelector('.ca-min').addEventListener('click', function () {
      root.classList.toggle('ca-collapsed');
    });
    root.querySelector('.ca-close').addEventListener('click', function () {
      root.classList.add('ca-hidden');
    });
    root.querySelector('.ca-btn-flip').addEventListener('click', function () {
      settings.flipped = !settings.flipped;
      this.classList.toggle('active', settings.flipped);
      onSettings(settings);
    });
    var autoBtn = root.querySelector('.ca-btn-auto');
    autoBtn.addEventListener('click', function () {
      settings.auto = !settings.auto;
      autoBtn.textContent = 'Авто: ' + (settings.auto ? 'вкл' : 'выкл');
      autoBtn.classList.toggle('active', settings.auto);
      onSettings(settings);
    });
    root.querySelector('.ca-skill').addEventListener('input', function () {
      settings.skill = parseInt(this.value, 10) / 100;
      refreshSkill(); onSettings(settings);
    });
    root.querySelector('.ca-depth').addEventListener('change', function () {
      settings.depth = Number(this.value); onSettings(settings);
    });
    root.querySelector('.ca-maxperfect').addEventListener('input', function () {
      settings.maxPerfect = parseInt(this.value, 10);
      perfectEl.textContent = state.perfectUsed + ' / ' + settings.maxPerfect;
      onSettings(settings);
    });
    refreshSkill();

    // ---------- API ----------
    function setStatus(t, thinking) {
      statusEl.textContent = t;
      statusEl.className = thinking ? 'ca-thinking' : 'ca-hint';
    }

    function formatScore(score) {
      if (score == null) return '—';
      if (Math.abs(score) >= 99000) return (score > 0 ? '+' : '-') + 'мат';
      return (score >= 0 ? '+' : '') + (score / 100).toFixed(2);
    }
    function showResult(res) {
      if (!res || res.gameOver) {
        moveEl.textContent = res && res.inCheck ? 'Мат' : '—';
        subEl.textContent = res && res.inCheck ? 'Партия окончена (мат)' : 'Нет легальных ходов (пат)';
        accEl.textContent = '—';
        return;
      }
      if (res.blocked) {
        moveEl.textContent = '—'; subEl.textContent = 'Нет безопасной подсказки'; accEl.textContent = '—';
        setStatus(res.reason); return;
      }
      moveEl.textContent = res.san;
      subEl.textContent = CA.sqName(res.move.from) + ' → ' + CA.sqName(res.move.to) +
        (res.mate ? ' · мат!' : '');
      accEl.textContent = res.lossCp == null ? 'оценка ' + res.accuracy + '%' : 'потеря ~' + res.lossCp + ' cp';
      accEl.className = 'ca-badge ca-acc ' + accuracyClass(res.accuracy);
      evalFill.style.width = Math.round(res.eval) + '%';
      evalEl.textContent = formatScore(res.score);
      perfectEl.textContent = res.perfectUsed + ' / ' + res.maxPerfect;
      setStatus((res.targetExceeded ? 'Цель лучших ходов превышена: близкой альтернативы нет. · ' : '') + 'Расчёт ' + (res.thinkMs / 1000).toFixed(1) + ' с' + (res.depth ? ' · глубина ' + res.depth : '') + ' · топ-ходы: ' +
        res.scored.map(function (s) { return s.san + ' (' + formatScore(s.score) + ')'; }).join(', '));
    }

    function analyze(fen) {
      if (state.busy) return Promise.resolve(null);
      state.busy = true;
      setStatus('Думаю…', true);
      moveEl.textContent = '…';
      var t0 = Date.now();
      return Promise.resolve().then(function () { return onAnalyze(fen, {
        skill: settings.skill,
        depth: settings.depth,
        maxPerfect: settings.maxPerfect,
        state: state
      }); }).then(function (res) {
        state.busy = false;
        if (res) showResult(res);
        if (state.pendingFen) { var pending = state.pendingFen; state.pendingFen = null; analyze(pending); }
        return res;
      }).catch(function (err) {
        state.busy = false;
        setStatus('Ошибка: ' + err.message);
        if (state.pendingFen) { var pending = state.pendingFen; state.pendingFen = null; analyze(pending); }
      });
    }

    root.querySelector('.ca-btn-analyze').addEventListener('click', function () {
      if (opts.getFen) analyze(opts.getFen());
    });

    // Авто-анализ при смене позиции
    function notifyPosition(fen) {
      if (fen === state.lastFen) return;
      state.lastFen = fen;
      moveEl.textContent = '—'; subEl.textContent = 'Позиция изменилась'; accEl.textContent = '—';
      if (settings.auto) {
        if (state.busy) state.pendingFen = fen; else analyze(fen);
      }
    }

    function resetGame() {
      state.perfectUsed = 0;
      state.lastFen = null;
      state.lastPerfect = false;
      state.cachedFen = null;
      state.cachedResult = null;
      perfectEl.textContent = '0 / ' + settings.maxPerfect;
      moveEl.textContent = '—';
      subEl.textContent = 'Новая партия';
      accEl.textContent = '—';
    }

    function show() { root.classList.remove('ca-hidden'); }
    function hide() { root.classList.add('ca-hidden'); }
    function toggle() { root.classList.toggle('ca-hidden'); }

    return {
      root: root,
      settings: settings,
      state: state,
      analyze: analyze,
      notifyPosition: notifyPosition,
      showResult: showResult,
      setStatus: setStatus,
      resetGame: resetGame,
      show: show, hide: hide, toggle: toggle
    };
  }

  // ---------- Подсветка ходов на доске ----------
  function highlightMove(boardEl, move, flipped) {
    clearHighlight(boardEl);
    if (!boardEl || !move) return;
    var rect = boardEl.getBoundingClientRect();
    var sq = rect.width / 8;
    function cellCenter(sqIdx) {
      var r = Math.floor(sqIdx / 8), c = sqIdx % 8;
      if (flipped) { r = 7 - r; c = 7 - c; }
      return { x: c * sq + sq / 2, y: r * sq + sq / 2, left: c * sq, top: r * sq };
    }
    var from = cellCenter(move.from), to = cellCenter(move.to);
    var h1 = el('div', 'ca-hl from');
    h1.style.cssText = 'left:' + from.left + 'px;top:' + from.top + 'px;width:' + sq + 'px;height:' + sq + 'px';
    var h2 = el('div', 'ca-hl');
    h2.style.cssText = 'left:' + to.left + 'px;top:' + to.top + 'px;width:' + sq + 'px;height:' + sq + 'px';
    boardEl.appendChild(h1); boardEl.appendChild(h2);

    // Стрелка SVG
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'ca-arrow');
    svg.setAttribute('viewBox', '0 0 ' + rect.width + ' ' + rect.height);
    var line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', from.x); line.setAttribute('y1', from.y);
    line.setAttribute('x2', to.x); line.setAttribute('y2', to.y);
    line.setAttribute('stroke', 'rgba(255,183,3,0.85)');
    line.setAttribute('stroke-width', Math.max(4, sq * 0.14));
    line.setAttribute('stroke-linecap', 'round');
    svg.appendChild(line);
    boardEl.appendChild(svg);
  }

  function clearHighlight(boardEl) {
    if (!boardEl) return;
    boardEl.querySelectorAll('.ca-hl, .ca-arrow').forEach(function (n) { n.remove(); });
  }

  global.ChessOverlay = {
    createOverlay: createOverlay,
    highlightMove: highlightMove,
    clearHighlight: clearHighlight
  };
})(typeof window !== 'undefined' ? window : this);
