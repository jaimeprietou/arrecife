/* Arrecife — motor de reglas (compartido por la página y el Web Worker de la IA).
 * Coordenadas axiales (q, r) codificadas como un entero: (q+128)*256 + (r+128).
 */
(function (root) {
  'use strict';

  // Vecinos en orden circular: (1,0) (1,-1) (0,-1) (-1,0) (-1,1) (0,1)
  const OFF = [256, 255, -1, -256, -255, 1];
  const ORIGIN = 128 * 256 + 128;
  const TYPES = ['perla', 'pulpo', 'cangrejo', 'calamar', 'pez', 'caracola'];
  const START_HAND = { perla: 1, pulpo: 2, cangrejo: 3, calamar: 2, pez: 2, caracola: 1 };
  const PERLA_DEADLINE = 3; // la Perla debe estar colocada a más tardar en tu 4.º turno (índice 3)

  const kq = k => (k >> 8) - 128;
  const kr = k => (k & 255) - 128;
  const mk = (q, r) => (q + 128) * 256 + (r + 128);

  function newGame() {
    return {
      board: new Map(),             // clave -> { p: 0|1, t: tipo }
      hand: [Object.assign({}, START_HAND), Object.assign({}, START_HAND)],
      perla: [null, null],          // posición de cada Perla
      ply: 0,
      result: null                  // null | { winner: 0|1|-1, reason }
    };
  }

  function serialize(s) {
    return {
      board: Array.from(s.board, ([k, v]) => [k, v.p, v.t]),
      hand: [Object.assign({}, s.hand[0]), Object.assign({}, s.hand[1])],
      perla: s.perla.slice(),
      ply: s.ply,
      result: s.result
    };
  }

  function deserialize(o) {
    const s = newGame();
    for (const [k, p, t] of o.board) s.board.set(k, { p, t });
    s.hand = [Object.assign({}, o.hand[0]), Object.assign({}, o.hand[1])];
    s.perla = o.perla.slice();
    s.ply = o.ply;
    s.result = o.result;
    return s;
  }

  const current = s => s.ply % 2;

  function hasNeighbor(board, k) {
    for (let i = 0; i < 6; i++) if (board.has(k + OFF[i])) return true;
    return false;
  }

  function occupiedAround(board, k) {
    let n = 0;
    for (let i = 0; i < 6; i++) if (board.has(k + OFF[i])) n++;
    return n;
  }

  // Deslizar de a en dirección i: destino vacío y exactamente uno de los dos
  // vecinos comunes ocupado (no cabe por huecos estrechos y no pierde contacto).
  function canSlide(board, a, i) {
    if (board.has(a + OFF[i])) return false;
    const o1 = board.has(a + OFF[(i + 5) % 6]);
    const o2 = board.has(a + OFF[(i + 1) % 6]);
    return o1 !== o2;
  }

  // Piezas que no pueden salir sin partir el arrecife (puntos de articulación).
  function pinnedSet(board) {
    const pinned = new Set();
    if (board.size < 3) return pinned;
    const disc = new Map(), low = new Map();
    let t = 0;
    const rootK = board.keys().next().value;
    disc.set(rootK, t); low.set(rootK, t); t++;
    let rootChildren = 0;
    const stack = [[rootK, -1, 0]];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const u = top[0], parent = top[1];
      if (top[2] < 6) {
        const v = u + OFF[top[2]++];
        if (!board.has(v) || v === parent) continue;
        if (disc.has(v)) {
          if (disc.get(v) < low.get(u)) low.set(u, disc.get(v));
        } else {
          disc.set(v, t); low.set(v, t); t++;
          if (u === rootK) rootChildren++;
          stack.push([v, u, 0]);
        }
      } else {
        stack.pop();
        if (parent !== -1) {
          if (low.get(u) < low.get(parent)) low.set(parent, low.get(u));
          if (parent !== rootK && low.get(u) >= disc.get(parent)) pinned.add(parent);
        }
      }
    }
    if (rootChildren > 1) pinned.add(rootK);
    return pinned;
  }

  // Destinos deslizando entre 1 y maxSteps pasos sin repetir casillas.
  function slideDests(board, from, maxSteps) {
    const res = new Set();
    const visited = new Set([from]);
    (function dfs(cur, depth) {
      if (depth > 0) res.add(cur);
      if (depth === maxSteps) return;
      for (let i = 0; i < 6; i++) {
        const nx = cur + OFF[i];
        if (visited.has(nx) || !canSlide(board, cur, i)) continue;
        visited.add(nx);
        dfs(nx, depth + 1);
        visited.delete(nx);
      }
    })(from, 0);
    res.delete(from);
    return res;
  }

  // Calamar: línea recta, tantas casillas como quiera, deslizando en cada paso.
  function lineDests(board, from) {
    const res = new Set();
    for (let i = 0; i < 6; i++) {
      let cur = from;
      while (canSlide(board, cur, i)) { cur += OFF[i]; res.add(cur); }
    }
    return res;
  }

  // Pez: salto "en diagonal" a distancia 2 (fuera de las líneas rectas).
  function jumpDests(board, from) {
    const res = new Set();
    for (let i = 0; i < 6; i++) {
      const t = from + OFF[i] + OFF[(i + 1) % 6];
      if (!board.has(t) && hasNeighbor(board, t)) res.add(t);
    }
    return res;
  }

  function placementCells(s, p, type) {
    const board = s.board;
    if (board.size === 0) return [ORIGIN];
    if (board.size === 1) {
      const only = board.keys().next().value;
      return OFF.map(o => only + o);
    }
    const res = [];
    const seen = new Set();
    for (const [k, pc] of board) {
      if (type !== 'caracola' && pc.p !== p) continue;
      for (let i = 0; i < 6; i++) {
        const c = k + OFF[i];
        if (seen.has(c) || board.has(c)) continue;
        seen.add(c);
        if (type !== 'caracola') {
          let touchesEnemy = false;
          for (let j = 0; j < 6; j++) {
            const n = board.get(c + OFF[j]);
            if (n && n.p !== p) { touchesEnemy = true; break; }
          }
          if (touchesEnemy) continue;
        }
        res.push(c);
      }
    }
    return res;
  }

  function mustPlacePerla(s, p) {
    return s.perla[p] === null && (s.ply >> 1) >= PERLA_DEADLINE;
  }

  // Movimientos de una pieza concreta (sin contar colocaciones).
  function pieceMoves(s, k, pinned) {
    const pc = s.board.get(k);
    const out = [];
    if (!pc || s.perla[pc.p] === null || pc.t === 'caracola') return out;
    const board = s.board;
    if (pc.t === 'pulpo') {
      for (let i = 0; i < 6; i++) {
        const n = k + OFF[i];
        const o = board.get(n);
        if (!o || o.t === 'perla' || o.t === 'caracola') continue;
        if (o.t === 'pulpo') continue; // no intercambia con otros pulpos
        out.push({ k: 'swap', from: k, to: n });
      }
    }
    if (pinned.has(k)) return out;
    board.delete(k);
    let dests;
    switch (pc.t) {
      case 'perla': dests = slideDests(board, k, 2); break;
      case 'pulpo': dests = slideDests(board, k, 1); break;
      case 'cangrejo': dests = slideDests(board, k, 3); break;
      case 'calamar': dests = lineDests(board, k); break;
      case 'pez': dests = jumpDests(board, k); break;
      default: dests = new Set();
    }
    board.set(k, pc);
    for (const d of dests) out.push({ k: 'move', from: k, to: d });
    return out;
  }

  function legalMoves(s) {
    if (s.result) return [];
    const p = current(s);
    const moves = [];
    const hand = s.hand[p];
    const forced = mustPlacePerla(s, p);
    const cache = {};
    for (const t of TYPES) {
      if (!hand[t] || (forced && t !== 'perla')) continue;
      const key = t === 'caracola' ? 'any' : 'own';
      if (!cache[key]) cache[key] = placementCells(s, p, t);
      for (const c of cache[key]) moves.push({ k: 'place', t, to: c });
    }
    if (!forced && s.perla[p] !== null) {
      const pinned = pinnedSet(s.board);
      // Copia: pieceMoves saca y vuelve a meter la pieza, lo que alteraría el orden del Map.
      for (const [k, pc] of Array.from(s.board)) {
        if (pc.p !== p) continue;
        const pm = pieceMoves(s, k, pinned);
        for (const m of pm) moves.push(m);
      }
    }
    if (moves.length === 0) moves.push({ k: 'pass' });
    return moves;
  }

  function surrounded(s, p) {
    const k = s.perla[p];
    return k !== null && occupiedAround(s.board, k) === 6;
  }

  function checkResult(s) {
    const a = surrounded(s, 0), b = surrounded(s, 1);
    if (a && b) return { winner: -1, reason: 'Las dos Perlas quedaron rodeadas' };
    if (a) return { winner: 1, reason: 'La Perla de Coral quedó rodeada' };
    if (b) return { winner: 0, reason: 'La Perla de Abismo quedó rodeada' };
    return null;
  }

  function apply(s, m) {
    const p = current(s);
    if (m.k === 'place') {
      s.board.set(m.to, { p, t: m.t });
      s.hand[p][m.t]--;
      if (m.t === 'perla') s.perla[p] = m.to;
    } else if (m.k === 'move') {
      const pc = s.board.get(m.from);
      s.board.delete(m.from);
      s.board.set(m.to, pc);
      if (pc.t === 'perla') s.perla[pc.p] = m.to;
    } else if (m.k === 'swap') {
      const a = s.board.get(m.from), b = s.board.get(m.to);
      s.board.set(m.from, b);
      s.board.set(m.to, a);
    }
    s.ply++;
    s.result = checkResult(s);
  }

  function undo(s, m, prevResult) {
    s.ply--;
    const p = current(s);
    s.result = prevResult || null;
    if (m.k === 'place') {
      s.board.delete(m.to);
      s.hand[p][m.t]++;
      if (m.t === 'perla') s.perla[p] = null;
    } else if (m.k === 'move') {
      const pc = s.board.get(m.to);
      s.board.delete(m.to);
      s.board.set(m.from, pc);
      if (pc.t === 'perla') s.perla[pc.p] = m.from;
    } else if (m.k === 'swap') {
      const a = s.board.get(m.from), b = s.board.get(m.to);
      s.board.set(m.from, b);
      s.board.set(m.to, a);
    }
  }

  function positionKey(s) {
    const parts = [];
    for (const [k, v] of s.board) parts.push(k * 16 + TYPES.indexOf(v.t) * 2 + v.p);
    parts.sort((a, b) => a - b);
    return parts.join('.') + '/' + current(s);
  }

  function sameMove(a, b) {
    return a.k === b.k && a.to === b.to && a.from === b.from && a.t === b.t;
  }

  // Explica por qué una pieza propia no se puede mover (para la interfaz).
  function whyStuck(s, k) {
    const pc = s.board.get(k);
    if (!pc) return '';
    if (pc.t === 'caracola') return 'La Caracola nunca se mueve.';
    if (s.perla[pc.p] === null) return 'Primero tienes que colocar tu Perla.';
    if (mustPlacePerla(s, pc.p)) return 'Este turno tienes que colocar tu Perla.';
    if (pinnedSet(s.board).has(k)) return 'Si la mueves se parte el arrecife.';
    return 'No tiene movimientos posibles ahora.';
  }

  const api = {
    OFF, ORIGIN, TYPES, START_HAND, PERLA_DEADLINE,
    kq, kr, mk, newGame, serialize, deserialize, current,
    hasNeighbor, occupiedAround, pinnedSet, legalMoves, pieceMoves,
    placementCells, mustPlacePerla, apply, undo, checkResult,
    positionKey, sameMove, whyStuck
  };
  root.Reef = api;
})(typeof self !== 'undefined' ? self : this);
