/* UCI controller for the bundled Stockfish.js single-threaded build. */
(function (global) {
  'use strict';
  var C = global.ChessAssistant;
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function accuracy(loss) { return clamp(Math.round(100 - loss * 0.22 - Math.pow(loss / 100, 1.4) * 4), 5, 100); }
  function buildResult(fen, lines, bestUci, options, elapsed) {
    var pos = C.parseFEN(fen), moves = C.legalMoves(pos);
    if (!moves.length) return {gameOver: true, inCheck: C.inCheck(pos, pos.turn)};
    function find(uci) { return moves.find(function (m) {
      return C.sqName(m.from) + C.sqName(m.to) + (m.promo ? m.promo.toLowerCase() : '') === uci;
    }); }
    var candidates = Object.keys(lines).map(function (key) { return lines[key]; }).filter(function (line) { return find(line.uci); });
    // Do not return partial-depth lines, which have incomparable scores.
    var depth = Math.max.apply(null, candidates.map(function (x) { return x.depth; }));
    candidates = candidates.filter(function (x) { return x.depth === depth; }).sort(function (a,b) { return a.rank - b.rank; });
    if (!candidates.length || !find(bestUci)) throw new Error('Stockfish не вернул корректный ход.');
    var best = candidates[0].score;
    var used = Math.max(0, Number(options.perfectUsed) || 0), max = clamp(Number(options.maxPerfect) || 0, 0, 5);
    var skill = clamp(Number(options.skill) || 0, 0, 1);
    // Avoid manufacturing blunders just to exhaust a "perfect move" budget.
    // Scores and ranking are only Stockfish's estimates at the completed depth.
    var maxLoss = 20 + Math.round(40 * (1 - skill));
    var safe = candidates.filter(function (x) {
      var loss = best - x.score;
      return loss > 5 && loss <= maxLoss;
    });
    var canUseBest = used < max && !options.lastPerfect;
    var chosen;
    if (safe.length) {
      // Reserve the rare best-move budget instead of spending it immediately.
      if (canUseBest && Math.random() < 0.08) chosen = candidates[0];
      else {
        var temperature = 4 + 18 * (1 - skill);
        var weights = safe.map(function (x) { return Math.exp(clamp((x.score - best) / temperature, -60, 0)); });
        var total = weights.reduce(function (a,b) { return a+b; }, 0), roll = Math.random() * total;
        chosen = safe[safe.length - 1];
        for (var i=0;i<safe.length;i++) { roll -= weights[i]; if (roll <= 0) { chosen = safe[i]; break; } }
      }
    } else if (canUseBest) {
      chosen = candidates[0];
    } else {
      return {blocked: true, reason: 'Нет безопасной альтернативы в пределах ' + maxLoss + ' сантипешек без нарушения лимита лучших ходов. Подсказка не показана.',
        perfectUsed: used, maxPerfect: max};
    }
    var perfect = chosen.score >= best - 5;
    if (perfect) used++;
    var move = find(chosen.uci), next = C.makeMove(pos, move);
    var cp = chosen.score;
    return {
      move: move, san: C.toSAN(pos, move), score: cp, bestScore: best,
      accuracy: accuracy(Math.max(0, best - cp)), lossCp: Math.max(0, best - cp), isPerfect: perfect, perfectUsed: used,
      maxPerfect: max, eval: C.winPercent(cp), mate: !C.legalMoves(next).length && C.inCheck(next, next.turn),
      scored: candidates.map(function (x) { return {san:C.toSAN(pos, find(x.uci)), score:x.score, accuracy:accuracy(Math.max(0,best-x.score))}; }),
      thinkMs: elapsed, depth: depth
    };
  }
  function analyze(options) {
    return new Promise(function (resolve, reject) {
      var worker, start = Date.now(), depths = {}, done = false, ready = false;
      var timer = setTimeout(function () { finish(new Error('Время ожидания Stockfish истекло.')); }, 30000);
      function finish(error, result) { if (done) return; done = true; clearTimeout(timer); if (worker) worker.terminate(); error ? reject(error) : resolve(result); }
      try { worker = new Worker('vendor/stockfish/stockfish-19-lite-single.js'); }
      catch (e) { finish(e); return; }
      worker.onerror = function (event) { finish(new Error('Не удалось загрузить Stockfish: ' + (event.message || 'ошибка worker'))); };
      worker.onmessage = function (event) {
        String(event.data).split(/\r?\n/).forEach(function (line) {
          if (done) return;
          if (line === 'uciok') {
            worker.postMessage('setoption name MultiPV value 5');
            worker.postMessage('isready');
          } else if (line === 'readyok' && !ready) {
            ready = true;
            worker.postMessage('position fen ' + options.fen);
            worker.postMessage('go depth ' + clamp(Number(options.depth) || 14, 8, 20) + ' movetime 4000');
          } else if (/^info depth /.test(line)) {
            var d = line.match(/\bdepth (\d+)/), rank = line.match(/\bmultipv (\d+)/), score = line.match(/\bscore (cp|mate) (-?\d+)/), pv = line.match(/\bpv ([a-h][1-8][a-h][1-8][qrbn]?)/);
            if (d && score && pv && !/\b(?:lowerbound|upperbound)\b/.test(line)) {
              var n = Number(score[2]);
              var depthNumber = Number(d[1]), rankNumber = rank ? Number(rank[1]) : 1;
              if (!depths[depthNumber]) depths[depthNumber] = {};
              depths[depthNumber][rankNumber] = {depth:depthNumber, rank:rankNumber, score:score[1] === 'cp' ? n : (n >= 0 ? 100000 - n : -100000 - n), uci:pv[1]};
            }
          } else if (line.indexOf('bestmove ') === 0) {
            try {
              var expected = Math.min(5, C.legalMoves(C.parseFEN(options.fen)).length);
              var ordered = Object.keys(depths).map(Number).sort(function(a,b){ return b-a; });
              var complete = ordered.find(function(d){ return Object.keys(depths[d]).length >= expected && depths[d][1]; });
              var selected = depths[complete || ordered[0]] || {};
              finish(null, buildResult(options.fen, selected, line.split(/\s+/)[1], options, Date.now()-start));
            }
            catch (e) { finish(e); }
          }
        });
      };
      worker.postMessage('uci');
    });
  }
  global.StockfishSearch = {analyze: analyze, buildResult: buildResult};
})(typeof window !== 'undefined' ? window : globalThis);
