/* Arrecife — IA (Web Worker). Negamax con poda alfa-beta y profundización iterativa. */
importScripts('game.js');
const R = self.Reef;

const WIN = 100000;
const PRESS = [0, 3, 8, 18, 40, 90, 0];
const LEVELS = {
  facil: { maxDepth: 1, time: 300, noise: 9 },
  normal: { maxDepth: 3, time: 1000, noise: 3 },
  dificil: { maxDepth: 5, time: 2500, noise: 0 }
};

let deadline = 0;
const TIMEOUT = {};

function pressure(s, p, pinned) {
  const k = s.perla[p];
  if (k === null) return 0;
  let n = 0, enemy = 0, stuck = 0;
  for (let i = 0; i < 6; i++) {
    const pc = s.board.get(k + R.OFF[i]);
    if (!pc) continue;
    n++;
    if (pc.p !== p) enemy++;
    if (pinned.has(k + R.OFF[i]) || pc.t === 'caracola') stuck++;
  }
  return PRESS[n] + enemy * 4 + stuck * 3;
}

function evaluate(s) {
  const me = R.current(s), op = 1 - me;
  const pinned = R.pinnedSet(s.board);
  let score = pressure(s, op, pinned) - pressure(s, me, pinned);
  // Movilidad aproximada: piezas libres de cada bando.
  for (const [k, pc] of s.board) {
    if (pc.t === 'caracola') continue;
    const free = !pinned.has(k) ? 2 : (pc.t === 'pulpo' ? 1 : 0);
    score += pc.p === me ? free : -free;
  }
  // Perla de la propia mano sin colocar: un pequeño castigo.
  if (s.perla[me] === null) score -= 4;
  if (s.perla[op] === null) score += 4;
  return score;
}

function nearPerla(s, k, p) {
  const pk = s.perla[p];
  if (pk === null) return false;
  for (let i = 0; i < 6; i++) if (pk + R.OFF[i] === k) return true;
  return false;
}

function orderMoves(s, moves, first) {
  const me = R.current(s), op = 1 - me;
  const scored = moves.map(m => {
    let h = 0;
    if (m.k !== 'pass') {
      if (nearPerla(s, m.to, op)) h += 10;
      if (m.from !== undefined && nearPerla(s, m.from, op)) h -= 6;
      if (m.from !== undefined && nearPerla(s, m.from, me)) h += 4;
      if (nearPerla(s, m.to, me)) h -= 3;
      if (m.k === 'swap') h += 1;
      if (m.k === 'place' && m.t === 'perla') h += 2;
    }
    if (first && R.sameMove(m, first)) h += 1000;
    return [h, m];
  });
  scored.sort((a, b) => b[0] - a[0]);
  return scored.map(x => x[1]);
}

function terminalScore(s, depthFromRoot) {
  if (s.result.winner === -1) return 0;
  return s.result.winner === R.current(s) ? WIN - depthFromRoot : -(WIN - depthFromRoot);
}

function negamax(s, depth, alpha, beta, ply) {
  if (s.result) return terminalScore(s, ply);
  if (depth === 0) return evaluate(s);
  if (Date.now() > deadline) throw TIMEOUT;
  const moves = orderMoves(s, R.legalMoves(s));
  let best = -Infinity;
  for (const m of moves) {
    const prev = s.result;
    R.apply(s, m);
    const v = -negamax(s, depth - 1, -beta, -alpha, ply + 1);
    R.undo(s, m, prev);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

function search(s, levelName) {
  const L = LEVELS[levelName] || LEVELS.normal;
  const start = Date.now();
  deadline = start + L.time;
  let moves = R.legalMoves(s);
  if (moves.length === 1) return moves[0];

  // Victoria inmediata: siempre se aprovecha.
  for (const m of moves) {
    const prev = s.result;
    R.apply(s, m);
    const win = s.result && s.result.winner === 1 - R.current(s);
    R.undo(s, m, prev);
    if (win) return m;
  }

  let bestMove = moves[0];
  let scores = null;
  for (let depth = 1; depth <= L.maxDepth; depth++) {
    try {
      const ordered = orderMoves(s, moves, bestMove);
      const results = [];
      let alpha = -Infinity;
      for (const m of ordered) {
        const prev = s.result;
        R.apply(s, m);
        // En el nivel con ruido se busca sin poda en la raíz para comparar jugadas.
        const v = -negamax(s, depth - 1, -Infinity, L.noise ? Infinity : -alpha, 1);
        R.undo(s, m, prev);
        results.push([v, m]);
        if (v > alpha) alpha = v;
      }
      results.sort((a, b) => b[0] - a[0]);
      scores = results;
      bestMove = results[0][1];
      moves = results.map(x => x[1]);
      if (Math.abs(results[0][0]) > WIN / 2) break;
    } catch (e) {
      if (e !== TIMEOUT) throw e;
      break;
    }
  }

  if (L.noise && scores) {
    const top = scores[0][0];
    const pool = scores.filter(x => x[0] >= top - L.noise && x[0] > -WIN / 2);
    if (pool.length) return pool[Math.floor(Math.random() * pool.length)][1];
  }
  return bestMove;
}

self.onmessage = e => {
  const { id, state, level } = e.data;
  const s = R.deserialize(state);
  const move = search(s, level);
  self.postMessage({ id, move });
};
