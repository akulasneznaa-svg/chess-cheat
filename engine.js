/* ============================================================
   chess-assistant engine.js
   Лёгкий шахматный движок + "человеческая" модель игры.
   Без внешних зависимостей, работает офлайн в браузере.

   Ключевая идея "легитности":
   - движок НЕ всегда играет лучший ход;
   - у каждого хода своя точность (accuracy), она разная;
   - за партию разрешено максимум N "идеальных" (100%) ходов;
   - выбор хода — вероятностный (softmax по оценкам), как у человека;
   - есть задержка "подумал" перед подсказкой.
   ============================================================ */
(function (global) {
  'use strict';

  // ---------- Константы ----------
  var VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
  var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  // Piece-square таблицы (с точки зрения белых, a1 = индекс 56 при rank8 сверху)
  // Порядок: rank8 -> rank1, file a -> h
  var PST = {
    p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
    n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
    b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
    r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
    q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
    k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20]
  };

  // ---------- Утилиты ----------
  function opp(c) { return c === 'w' ? 'b' : 'w'; }
  function sqName(i) { return 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8)); }
  function sqFromName(s) { return (8 - parseInt(s[1], 10)) * 8 + (s.charCodeAt(0) - 97); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  // Гауссов шум (Box-Muller)
  function gauss() {
    var u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  // ---------- Позиция ----------
  // board: Array(64) строк вида 'wP','bN' или null. Индекс 0 = a8, 63 = h1.
  function parseFEN(fen) {
    var parts = (fen || START_FEN).trim().split(/\s+/);
    var rows = parts[0].split('/');
    var board = new Array(64).fill(null);
    for (var r = 0; r < 8; r++) {
      var c = 0;
      var row = rows[r] || '';
      for (var i = 0; i < row.length; i++) {
        var ch = row[i];
        if (ch >= '1' && ch <= '8') { c += parseInt(ch, 10); }
        else {
          var color = ch === ch.toUpperCase() ? 'w' : 'b';
          board[r * 8 + c] = color + ch.toUpperCase();
          c++;
        }
      }
    }
    return {
      board: board,
      turn: parts[1] === 'b' ? 'b' : 'w',
      castling: parts[2] || '-',
      ep: parts[3] && parts[3] !== '-' ? sqFromName(parts[3]) : -1,
      halfmove: parseInt(parts[4] || '0', 10),
      fullmove: parseInt(parts[5] || '1', 10)
    };
  }

  function toFEN(pos) {
    var out = '';
    for (var r = 0; r < 8; r++) {
      var empty = 0;
      for (var c = 0; c < 8; c++) {
        var p = pos.board[r * 8 + c];
        if (!p) empty++;
        else {
          if (empty) { out += empty; empty = 0; }
          out += p[0] === 'w' ? p[1] : p[1].toLowerCase();
        }
      }
      if (empty) out += empty;
      if (r < 7) out += '/';
    }
    return out + ' ' + pos.turn + ' ' + (pos.castling || '-') + ' ' +
      (pos.ep >= 0 ? sqName(pos.ep) : '-') + ' ' + pos.halfmove + ' ' + pos.fullmove;
  }

  function clonePos(pos) {
    return {
      board: pos.board.slice(),
      turn: pos.turn,
      castling: pos.castling,
      ep: pos.ep,
      halfmove: pos.halfmove,
      fullmove: pos.fullmove
    };
  }

  function findKing(board, color) {
    var k = color + 'K';
    for (var i = 0; i < 64; i++) if (board[i] === k) return i;
    return -1;
  }

  // ---------- Атаки / шах ----------
  function isAttacked(board, sq, byColor) {
    var r = Math.floor(sq / 8), c = sq % 8;
    // Пешки
    var dir = byColor === 'w' ? 1 : -1; // пешка белых бьёт "вверх" (r-1), значит атакующая пешка стоит на r+1
    var pr = r + dir;
    if (pr >= 0 && pr < 8) {
      var pawn = byColor + 'P';
      if (c > 0 && board[pr * 8 + c - 1] === pawn) return true;
      if (c < 7 && board[pr * 8 + c + 1] === pawn) return true;
    }
    // Кони
    var kn = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
    for (var i = 0; i < kn.length; i++) {
      var nr = r + kn[i][0], nc = c + kn[i][1];
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && board[nr * 8 + nc] === byColor + 'N') return true;
    }
    // Король
    for (var dr = -1; dr <= 1; dr++) for (var dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      var kr = r + dr, kc = c + dc;
      if (kr >= 0 && kr < 8 && kc >= 0 && kc < 8 && board[kr * 8 + kc] === byColor + 'K') return true;
    }
    // Скользящие: ладья/ферзь по прямым, слон/ферзь по диагоналям
    var rookDirs = [[-1,0],[1,0],[0,-1],[0,1]];
    var bishopDirs = [[-1,-1],[-1,1],[1,-1],[1,1]];
    var d, nr2, nc2, p;
    for (i = 0; i < rookDirs.length; i++) {
      nr2 = r; nc2 = c;
      while (true) {
        nr2 += rookDirs[i][0]; nc2 += rookDirs[i][1];
        if (nr2 < 0 || nr2 > 7 || nc2 < 0 || nc2 > 7) break;
        p = board[nr2 * 8 + nc2];
        if (p) {
          if (p[0] === byColor && (p[1] === 'R' || p[1] === 'Q')) return true;
          break;
        }
      }
    }
    for (i = 0; i < bishopDirs.length; i++) {
      nr2 = r; nc2 = c;
      while (true) {
        nr2 += bishopDirs[i][0]; nc2 += bishopDirs[i][1];
        if (nr2 < 0 || nr2 > 7 || nc2 < 0 || nc2 > 7) break;
        p = board[nr2 * 8 + nc2];
        if (p) {
          if (p[0] === byColor && (p[1] === 'B' || p[1] === 'Q')) return true;
          break;
        }
      }
    }
    return false;
  }

  function inCheck(pos, color) {
    var k = findKing(pos.board, color);
    return k >= 0 && isAttacked(pos.board, k, opp(color));
  }

  // ---------- Генерация ходов ----------
  // Ход: {from, to, promo, capture, ep, castle, double}
  function pseudoMoves(pos) {
    var moves = [];
    var b = pos.board, turn = pos.turn;
    for (var i = 0; i < 64; i++) {
      var p = b[i];
      if (!p || p[0] !== turn) continue;
      var type = p[1], r = Math.floor(i / 8), c = i % 8;
      var t, nr, nc, target;

      if (type === 'P') {
        var dir = turn === 'w' ? -1 : 1;
        var startRow = turn === 'w' ? 6 : 1;
        var promoRow = turn === 'w' ? 0 : 7;
        // вперёд
        nr = r + dir;
        if (nr >= 0 && nr < 8 && !b[nr * 8 + c]) {
          if (nr === promoRow) {
            ['Q','R','B','N'].forEach(function (pr) { moves.push({ from: i, to: nr * 8 + c, promo: pr }); });
          } else moves.push({ from: i, to: nr * 8 + c });
          // двойной
          if (r === startRow) {
            var nr2 = r + dir * 2;
            if (!b[nr2 * 8 + c]) moves.push({ from: i, to: nr2 * 8 + c, double: true });
          }
        }
        // взятия
        [-1, 1].forEach(function (dc) {
          nc = c + dc; nr = r + dir;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) return;
          target = b[nr * 8 + nc];
          if (target && target[0] !== turn) {
            if (nr === promoRow) ['Q','R','B','N'].forEach(function (pr) { moves.push({ from: i, to: nr * 8 + nc, promo: pr, capture: true }); });
            else moves.push({ from: i, to: nr * 8 + nc, capture: true });
          } else if (pos.ep === nr * 8 + nc) {
            moves.push({ from: i, to: nr * 8 + nc, capture: true, ep: true });
          }
        });
      } else if (type === 'N') {
        var kn = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
        for (var k = 0; k < kn.length; k++) {
          nr = r + kn[k][0]; nc = c + kn[k][1];
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          target = b[nr * 8 + nc];
          if (!target) moves.push({ from: i, to: nr * 8 + nc });
          else if (target[0] !== turn) moves.push({ from: i, to: nr * 8 + nc, capture: true });
        }
      } else if (type === 'K') {
        for (var dr = -1; dr <= 1; dr++) for (var dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          nr = r + dr; nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          target = b[nr * 8 + nc];
          if (!target) moves.push({ from: i, to: nr * 8 + nc });
          else if (target[0] !== turn) moves.push({ from: i, to: nr * 8 + nc, capture: true });
        }
        // Рокировка
        var cast = pos.castling || '';
        if (turn === 'w' && i === 60) {
          if (cast.indexOf('K') >= 0 && !b[61] && !b[62] && b[63] === 'wR' &&
              !isAttacked(b, 60, 'b') && !isAttacked(b, 61, 'b') && !isAttacked(b, 62, 'b'))
            moves.push({ from: 60, to: 62, castle: 'K' });
          if (cast.indexOf('Q') >= 0 && !b[59] && !b[58] && !b[57] && b[56] === 'wR' &&
              !isAttacked(b, 60, 'b') && !isAttacked(b, 59, 'b') && !isAttacked(b, 58, 'b'))
            moves.push({ from: 60, to: 58, castle: 'Q' });
        }
        if (turn === 'b' && i === 4) {
          if (cast.indexOf('k') >= 0 && !b[5] && !b[6] && b[7] === 'bR' &&
              !isAttacked(b, 4, 'w') && !isAttacked(b, 5, 'w') && !isAttacked(b, 6, 'w'))
            moves.push({ from: 4, to: 6, castle: 'k' });
          if (cast.indexOf('q') >= 0 && !b[3] && !b[2] && !b[1] && b[0] === 'bR' &&
              !isAttacked(b, 4, 'w') && !isAttacked(b, 3, 'w') && !isAttacked(b, 2, 'w'))
            moves.push({ from: 4, to: 2, castle: 'q' });
        }
      } else {
        var dirs = [];
        if (type === 'B' || type === 'Q') dirs = dirs.concat([[-1,-1],[-1,1],[1,-1],[1,1]]);
        if (type === 'R' || type === 'Q') dirs = dirs.concat([[-1,0],[1,0],[0,-1],[0,1]]);
        for (var d = 0; d < dirs.length; d++) {
          nr = r; nc = c;
          while (true) {
            nr += dirs[d][0]; nc += dirs[d][1];
            if (nr < 0 || nr > 7 || nc < 0 || nc > 7) break;
            target = b[nr * 8 + nc];
            if (!target) moves.push({ from: i, to: nr * 8 + nc });
            else {
              if (target[0] !== turn) moves.push({ from: i, to: nr * 8 + nc, capture: true });
              break;
            }
          }
        }
      }
    }
    return moves;
  }

  function makeMove(pos, m) {
    var np = clonePos(pos);
    var b = np.board;
    var piece = b[m.from];
    var captured = m.ep ? b[m.to + (pos.turn === 'w' ? 8 : -8)] : b[m.to];
    b[m.from] = null;
    if (m.ep) b[m.to + (pos.turn === 'w' ? 8 : -8)] = null;
    b[m.to] = m.promo ? piece[0] + m.promo : piece;
    if (m.castle === 'K') { b[61] = b[63]; b[63] = null; }
    if (m.castle === 'Q') { b[59] = b[56]; b[56] = null; }
    if (m.castle === 'k') { b[5] = b[7]; b[7] = null; }
    if (m.castle === 'q') { b[3] = b[0]; b[0] = null; }
    // Обновляем права рокировки
    var cast = np.castling || '';
    if (piece === 'wK') cast = cast.replace('K', '').replace('Q', '');
    if (piece === 'bK') cast = cast.replace('k', '').replace('q', '');
    if (m.from === 63 || m.to === 63) cast = cast.replace('K', '');
    if (m.from === 56 || m.to === 56) cast = cast.replace('Q', '');
    if (m.from === 7 || m.to === 7) cast = cast.replace('k', '');
    if (m.from === 0 || m.to === 0) cast = cast.replace('q', '');
    np.castling = cast || '-';
    np.ep = m.double ? (m.from + m.to) / 2 : -1;
    np.halfmove = (piece[1] === 'P' || captured) ? 0 : pos.halfmove + 1;
    np.fullmove = pos.turn === 'b' ? pos.fullmove + 1 : pos.fullmove;
    np.turn = opp(pos.turn);
    return np;
  }

  function legalMoves(pos) {
    var pseudo = pseudoMoves(pos);
    var legal = [];
    for (var i = 0; i < pseudo.length; i++) {
      var np = makeMove(pos, pseudo[i]);
      if (!inCheck(np, pos.turn)) legal.push(pseudo[i]);
    }
    return legal;
  }

  // ---------- Оценка ----------
  function evaluate(pos) {
    // Возвращает оценку в сантипешках с точки зрения стороны, чей ход.
    var score = 0;
    for (var i = 0; i < 64; i++) {
      var p = pos.board[i];
      if (!p) continue;
      var type = p[1];
      var pstIdx = p[0] === 'w' ? i : (7 - Math.floor(i / 8)) * 8 + (i % 8);
      var v = VALUES[type.toLowerCase()] + PST[type.toLowerCase()][pstIdx];
      score += p[0] === 'w' ? v : -v;
    }
    return pos.turn === 'w' ? score : -score;
  }

  function orderMoves(pos, moves) {
    // MVV-LVA: взятия с ценными жертвами первыми
    moves.sort(function (a, b2) {
      var sa = 0, sb = 0;
      if (a.capture) sa = 10 * VALUES[(pos.board[a.to] || 'wP')[1].toLowerCase()] - VALUES[pos.board[a.from][1].toLowerCase()] / 100;
      if (b2.capture) sb = 10 * VALUES[(pos.board[b2.to] || 'wP')[1].toLowerCase()] - VALUES[pos.board[b2.from][1].toLowerCase()] / 100;
      if (a.promo) sa += 900;
      if (b2.promo) sb += 900;
      return sb - sa;
    });
    return moves;
  }

  var MATE = 100000;

  function negamax(pos, depth, alpha, beta, ply) {
    var moves = orderMoves(pos, legalMoves(pos));
    if (moves.length === 0) {
      if (inCheck(pos, pos.turn)) return -MATE + ply;
      return 0; // пат
    }
    if (depth === 0) return evaluate(pos);
    var best = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var score = -negamax(makeMove(pos, moves[i]), depth - 1, -beta, -alpha, ply + 1);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  // Оценки всех корневых ходов
  function scoreRootMoves(pos, depth) {
    var moves = legalMoves(pos);
    var scored = [];
    for (var i = 0; i < moves.length; i++) {
      var np = makeMove(pos, moves[i]);
      var s;
      if (legalMoves(np).length === 0) {
        s = inCheck(np, np.turn) ? MATE : 0;
      } else {
        s = -negamax(np, depth - 1, -Infinity, Infinity, 1);
      }
      scored.push({ move: moves[i], score: s });
    }
    scored.sort(function (a, b2) { return b2.score - a.score; });
    return scored;
  }

  // ---------- SAN ----------
  function toSAN(pos, move) {
    var piece = pos.board[move.from];
    var type = piece[1];
    var dest = sqName(move.to);
    var isCap = !!move.capture;
    var san = '';
    if (type === 'P') {
      if (isCap) san += 'abcdefgh'[move.from % 8] + 'x';
      san += dest;
      if (move.promo) san += '=' + move.promo;
    } else {
      san += type === 'N' ? 'N' : type;
      // минимальная дизамбигуация
      var others = legalMoves(pos).filter(function (m) {
        return m.to === move.to && m.from !== move.from && pos.board[m.from] === piece;
      });
      if (others.length) {
        var sameFile = others.some(function (m) { return m.from % 8 === move.from % 8; });
        var sameRank = others.some(function (m) { return Math.floor(m.from / 8) === Math.floor(move.from / 8); });
        if (!sameFile) san += 'abcdefgh'[move.from % 8];
        else if (!sameRank) san += (8 - Math.floor(move.from / 8));
        else san += sqName(move.from);
      }
      if (isCap) san += 'x';
      san += dest;
    }
    if (move.castle) san = (move.castle === 'K' || move.castle === 'k') ? 'O-O' : 'O-O-O';
    var np = makeMove(pos, move);
    if (inCheck(np, np.turn)) san += legalMoves(np).length === 0 ? '#' : '+';
    return san;
  }

  // ---------- Человеческая модель ----------
  // skill: 0 (совсем слабый) .. 1 (сильный, но не идеальный)
  // state: { perfectUsed: number } — счётчик "идеальных" ходов за партию
  function winPercent(scoreCp) {
    // sigmoid: 0 cp -> 50%, +300 -> ~73%, +600 -> ~88%
    return 50 + 50 * (2 / (1 + Math.exp(-scoreCp / 300)) - 1);
  }

  function moveAccuracy(score, bestScore) {
    // Точность хода относительно лучшего: лучший = 100, хуже = меньше.
    // Шкала: потеря 100 cp ≈ -25% точности, 300 cp ≈ -60%.
    var loss = bestScore - score;
    if (loss <= 0) return 100;
    var acc = 100 - loss * 0.22 - Math.pow(loss / 100, 1.4) * 4;
    return clamp(Math.round(acc), 5, 99);
  }

  function humanPick(pos, opts) {
    opts = opts || {};
    var skill = clamp(opts.skill != null ? opts.skill : 0.6, 0, 1);
    var depth = opts.depth || (skill > 0.8 ? 3 : 2);
    var maxPerfect = opts.maxPerfect != null ? opts.maxPerfect : 2;
    var state = opts.state || { perfectUsed: 0 };

    var scored = scoreRootMoves(pos, depth);
    if (!scored.length) return { gameOver: true, inCheck: inCheck(pos, pos.turn) };

    var best = scored[0].score;

    // Температура softmax: слабый игрок "размазан" по ходам, сильный — почти всегда лучший
    var temp = lerp(220, 8, skill);
    // Шум оценки: человек не считает идеально
    var noise = lerp(90, 3, skill);
    scored.forEach(function (s) { s.noisy = s.score + gauss() * noise; });
    scored.sort(function (a, b2) { return b2.noisy - a.noisy; });

    // Вероятность грубого зевка (потеря > 150 cp)
    var blunderP = lerp(0.22, 0.005, skill);
    var pickIdx = 0;
    if (Math.random() < blunderP && scored.length > 3) {
      // выбираем из ходов с потерей 100..400 cp
      var pool = scored.filter(function (s) { return best - s.score >= 80 && best - s.score <= 450; });
      if (pool.length) pickIdx = scored.indexOf(pool[Math.floor(Math.random() * pool.length)]);
      else pickIdx = Math.min(scored.length - 1, 2 + Math.floor(Math.random() * 3));
    } else {
      // softmax sampling
      var weights = scored.map(function (s) {
        return Math.exp((s.noisy - scored[0].noisy) / temp);
      });
      var sum = weights.reduce(function (a, b2) { return a + b2; }, 0);
      var roll = Math.random() * sum, acc = 0;
      pickIdx = 0;
      for (var i = 0; i < weights.length; i++) {
        acc += weights[i];
        if (roll <= acc) { pickIdx = i; break; }
      }
    }

    var chosen = scored[pickIdx];

    // Лимит идеальных ходов: если выпал лучший ход, а бюджет исчерпан — перевыбираем
    var isPerfect = chosen.score >= best - 5;
    if (isPerfect && state.perfectUsed >= maxPerfect && scored.length > 1) {
      // берём лучший НЕидеальный ход
      var alternatives = scored.filter(function (s) { return s.score < best - 5; });
      if (alternatives.length) {
        alternatives.sort(function (a, b) { return b.score - a.score; });
        chosen = alternatives[0]; isPerfect = false;
      }
    }
    if (isPerfect && state.perfectUsed < maxPerfect) state.perfectUsed++;

    var accuracy = moveAccuracy(chosen.score, best);
    // Даже "идеальный" ход показываем как 96-100, чтобы не палить движок
    if (isPerfect) accuracy = 96 + Math.floor(Math.random() * 5);

    var np = makeMove(pos, chosen.move);
    var oppMoves = legalMoves(np);
    var mate = oppMoves.length === 0 && inCheck(np, np.turn);

    return {
      move: chosen.move,
      san: toSAN(pos, chosen.move),
      score: chosen.score,
      bestScore: best,
      accuracy: accuracy,
      isPerfect: isPerfect,
      perfectUsed: state.perfectUsed,
      maxPerfect: maxPerfect,
      eval: winPercent(chosen.score), // % выигрыша для стороны хода
      mate: mate,
      scored: scored.slice(0, 5).map(function (s) {
        return { san: toSAN(pos, s.move), score: s.score, accuracy: moveAccuracy(s.score, best) };
      }),
      // задержка "думания" — как у человека
      thinkMs: Math.round(lerp(2600, 900, skill) + Math.random() * 1400)
    };
  }

  // ---------- Экспорт ----------
  global.ChessAssistant = {
    START_FEN: START_FEN,
    parseFEN: parseFEN,
    toFEN: toFEN,
    clonePos: clonePos,
    legalMoves: legalMoves,
    makeMove: makeMove,
    inCheck: inCheck,
    evaluate: evaluate,
    scoreRootMoves: scoreRootMoves,
    toSAN: toSAN,
    humanPick: humanPick,
    sqName: sqName,
    sqFromName: sqFromName,
    winPercent: winPercent
  };
})(typeof window !== 'undefined' ? window : this);
