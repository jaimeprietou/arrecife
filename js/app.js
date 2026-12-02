/* Arrecife — interfaz, modos de juego y control táctil. */
(() => {
  'use strict';
  const R = window.Reef;
  const Net = window.Net;
  const $ = id => document.getElementById(id);

  const S = 40;
  const SQ3 = Math.sqrt(3);
  const NAMES = ['Coral', 'Abismo'];
  const INFO = {
    perla: { name: 'Perla', emoji: null, text: 'Tu pieza más valiosa. Se desliza 1 o 2 casillas. Si queda rodeada por los 6 lados, pierdes.' },
    pulpo: { name: 'Pulpo', emoji: '🐙', text: 'Se desliza 1 casilla, o intercambia su sitio con una ficha vecina de cualquier color (menos Perla, Caracola u otro Pulpo). Puede intercambiar aunque no pueda salir del arrecife.' },
    cangrejo: { name: 'Cangrejo', emoji: '🦀', text: 'Se desliza de 1 a 3 casillas por el borde del arrecife.' },
    calamar: { name: 'Calamar', emoji: '🦑', text: 'Se impulsa en línea recta tantas casillas como quiera, deslizándose pegado al arrecife.' },
    pez: { name: 'Pez volador', emoji: '🐟', text: 'Salta a una de las 6 casillas en diagonal, a dos pasos y fuera de las líneas rectas, aunque haya fichas en medio.' },
    caracola: { name: 'Caracola', emoji: '🐚', text: 'Nunca se mueve, pero puedes colocarla tocando fichas del rival.' }
  };

  // ---------- Geometría ----------
  function hexPts(r) {
    const a = [];
    for (let i = 0; i < 6; i++) {
      const ang = Math.PI / 180 * (60 * i - 30);
      a.push((r * Math.cos(ang)).toFixed(1) + ',' + (r * Math.sin(ang)).toFixed(1));
    }
    return a.join(' ');
  }
  const HEX = hexPts(S - 2);
  const HEX_IN = hexPts(S - 6);
  function toXY(k) {
    const q = R.kq(k), r = R.kr(k);
    return [S * SQ3 * (q + r / 2), S * 1.5 * r];
  }
  function fromXY(x, y) {
    const q = (SQ3 / 3 * x - y / 3) / S, r = (2 / 3 * y) / S, s = -q - r;
    let rq = Math.round(q), rr = Math.round(r);
    const rs = Math.round(s);
    const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
    if (dq > dr && dq > ds) rq = -rr - rs;
    else if (dr > ds) rr = -rq - rs;
    return R.mk(rq, rr);
  }
  function pieceInner(t, p) {
    let g = `<polygon class="tile" points="${HEX}"/>`;
    if (t === 'perla') {
      g += `<circle r="${S * 0.5}" fill="url(#pearl)" stroke="${p ? '#49c6e5' : '#d07a3c'}" stroke-width="2"/>` +
           `<circle cx="-7" cy="-8" r="5" fill="#fff" opacity=".85"/>`;
    } else {
      g += `<text class="emo" y="2" font-size="${Math.round(S * 0.95)}">${INFO[t].emoji}</text>`;
    }
    return g;
  }
  function pieceSVG(t, p) {
    return `<svg viewBox="-42 -42 84 84"><g class="p${p}">${pieceInner(t, p)}</g></svg>`;
  }

  // ---------- Estado ----------
  let game = null;
  const view = { x: 0, y: 0, s: 1 };
  let worker = null;
  let lastOpts = null;
  let onlineRound = 0;

  const svg = $('board');
  const world = $('world');

  function legal() {
    if (!game.legal) game.legal = R.legalMoves(game.s);
    return game.legal;
  }

  function isMyTurn() {
    if (!game || game.s.result) return false;
    const cur = R.current(game.s);
    if (game.mode === 'local') return true;
    if (game.mode === 'online') return cur === game.me && Net.connected();
    return cur === game.me && !game.aiBusy;
  }

  function trayOwner() {
    return game.mode === 'local' ? R.current(game.s) : game.me;
  }

  function targets() {
    if (!game || !game.sel) return [];
    const sel = game.sel;
    if (sel.kind === 'hand') return legal().filter(m => m.k === 'place' && m.t === sel.t);
    return legal().filter(m => m.from === sel.k);
  }

  // ---------- Inicio de partidas ----------
  function startGame(opts) {
    lastOpts = opts;
    const s = R.newGame();
    game = {
      s, mode: opts.mode, me: opts.me ?? 0, level: opts.level || 'normal',
      history: [], keys: [R.positionKey(s)], sel: null, legal: null,
      token: 0, aiBusy: false, over: false
    };
    showScreen('game');
    closeDialog();
    if (history.state === null || !history.state.inGame) history.pushState({ inGame: true }, '');
    requestAnimationFrame(() => { fit(); render(); maybeAI(); });
  }

  function showScreen(name) {
    $('menu').classList.toggle('hidden', name !== 'menu');
    $('game').classList.toggle('hidden', name !== 'game');
  }

  function goMenu() {
    if (game) game.token++;
    if (game && game.mode === 'online') { Net.send({ type: 'bye' }); Net.close(); }
    game = null;
    closeDialog();
    showScreen('menu');
    showPanel('panel-main');
  }

  // ---------- Jugadas ----------
  function commit(m, fromNet) {
    const g = game, s = g.s;
    const lm = legal().find(x => R.sameMove(x, m));
    if (!lm) {
      if (fromNet) toast('El rival envió una jugada no válida.');
      return false;
    }
    const prev = s.result;
    R.apply(s, lm);
    g.history.push({ m: lm, prev });
    const key = R.positionKey(s);
    g.keys.push(key);
    if (!s.result) {
      const reps = g.keys.filter(x => x === key).length;
      if (reps >= 3) s.result = { winner: -1, reason: 'La misma posición se repitió 3 veces.' };
      else if (s.ply >= 300) s.result = { winner: -1, reason: 'Se llegó al límite de 300 turnos.' };
    }
    g.sel = null;
    g.legal = null;
    if (g.mode === 'online' && !fromNet) Net.send({ type: 'move', ply: s.ply - 1, m: lm });
    if (lm.k === 'pass') toast(`${NAMES[1 - R.current(s)]} pasa el turno.`);
    ensureVisible();
    render();
    if (s.result) setTimeout(() => { if (game === g) showResult(); }, 700);
    else maybeAI();
    return true;
  }

  function canUndo() {
    if (!game || game.mode === 'online' || !game.history.length) return false;
    if (game.mode === 'ai') return game.history.some((h, i) => i % 2 === game.me);
    return true;
  }

  function undoMove() {
    if (!canUndo()) return;
    const g = game;
    g.token++;
    g.aiBusy = false;
    const step = () => {
      const h = g.history.pop();
      R.undo(g.s, h.m, h.prev);
      g.keys.pop();
    };
    step();
    if (g.mode === 'ai') while (g.history.length && R.current(g.s) !== g.me) step();
    g.sel = null;
    g.legal = null;
    render();
    maybeAI();
  }

  function maybeAI() {
    const g = game;
    if (!g || g.mode !== 'ai' || g.s.result || R.current(g.s) === g.me) return;
    if (!worker) worker = new Worker('js/ai.js');
    const token = ++g.token;
    g.aiBusy = true;
    render();
    const t0 = Date.now();
    worker.onmessage = e => {
      if (e.data.id !== token || game !== g) return;
      const wait = Math.max(0, 500 - (Date.now() - t0));
      setTimeout(() => {
        if (game !== g || g.token !== token) return;
        g.aiBusy = false;
        commit(e.data.move);
      }, wait);
    };
    worker.postMessage({ id: token, state: R.serialize(g.s), level: g.level });
  }

  // ---------- Toques ----------
  function tapCell(k) {
    if (!game) return;
    if (game.s.result) return;
    const s = game.s;
    const pc = s.board.get(k);
    if (!isMyTurn()) {
      if (pc) toast(`${INFO[pc.t].name} de ${NAMES[pc.p]}`);
      else if (game.mode !== 'local') toast(game.mode === 'ai' ? 'La IA está pensando…' : 'Espera el turno del rival.');
      return;
    }
    const m = targets().find(x => x.to === k);
    if (m) { commit(m); return; }
    if (pc && pc.p === R.current(s)) {
      if (game.sel && game.sel.kind === 'board' && game.sel.k === k) game.sel = null;
      else {
        game.sel = { kind: 'board', k };
        if (!targets().length) toast(R.whyStuck(s, k));
        else ensureVisible();
      }
      render();
      return;
    }
    if (pc) toast(`${INFO[pc.t].name} de ${NAMES[pc.p]}`);
    game.sel = null;
    render();
  }

  function tapHand(t) {
    if (!game || !isMyTurn()) return;
    const s = game.s, p = R.current(s);
    if (trayOwner() !== p || !s.hand[p][t]) return;
    if (R.mustPlacePerla(s, p) && t !== 'perla') { toast('Este turno tienes que colocar tu Perla.'); return; }
    if (game.sel && game.sel.kind === 'hand' && game.sel.t === t) game.sel = null;
    else {
      game.sel = { kind: 'hand', t };
      if (!targets().length) toast('No hay sitio donde colocarla.');
      else { toast(`${INFO[t].name}: ${INFO[t].text}`, 3500); ensureVisible(); }
    }
    render();
  }

  // ---------- Dibujo ----------
  function render() {
    if (!game) return;
    renderStatus();
    renderTrays();
    renderBoard();
    $('btn-undo').disabled = !canUndo();
    $('btn-undo').classList.toggle('hidden', game.mode === 'online');
    const lm = legal();
    $('pass-bar').classList.toggle('hidden', !(isMyTurn() && lm.length === 1 && lm[0].k === 'pass'));
  }

  function renderStatus() {
    const s = game.s, cur = R.current(s);
    let main;
    if (s.result) {
      main = s.result.winner === -1 ? 'Empate' : `<span class="dot p${s.result.winner}"></span>Gana ${NAMES[s.result.winner]}`;
    } else if (game.mode === 'local') {
      main = `<span class="dot p${cur}"></span>Turno de ${NAMES[cur]}`;
    } else if (game.mode === 'ai') {
      main = cur === game.me ? `<span class="dot p${cur}"></span>Tu turno` : `<span class="dot p${cur}"></span>La IA está pensando…`;
    } else {
      main = !Net.connected() ? 'Rival desconectado'
        : cur === game.me ? `<span class="dot p${cur}"></span>Tu turno` : `<span class="dot p${cur}"></span>Turno del rival`;
    }
    const perlaInfo = p => s.perla[p] === null ? '—' : `${R.occupiedAround(s.board, s.perla[p])}/6`;
    let sub = `Perla Coral ${perlaInfo(0)} · Perla Abismo ${perlaInfo(1)}`;
    if (!s.result && isMyTurn() && R.mustPlacePerla(s, cur)) sub = '¡Este turno tienes que colocar tu Perla!';
    else if (!s.result && isMyTurn() && s.perla[cur] === null && (s.ply >> 1) === R.PERLA_DEADLINE - 1) sub = 'Recuerda: la Perla debe entrar a más tardar el próximo turno.';
    $('status-main').innerHTML = main;
    $('status-sub').textContent = sub;
  }

  function renderTrays() {
    const s = game.s;
    const owner = trayOwner();
    const active = isMyTurn() && owner === R.current(s);
    const forced = R.mustPlacePerla(s, owner);
    let h = '';
    for (const t of R.TYPES) {
      const n = s.hand[owner][t];
      const cls = ['slot'];
      if (!n) cls.push('empty');
      if (game.sel && game.sel.kind === 'hand' && game.sel.t === t) cls.push('sel');
      if (active && forced && t !== 'perla') cls.push('locked');
      h += `<button class="${cls.join(' ')}" data-t="${t}" aria-label="${INFO[t].name}, quedan ${n}">${pieceSVG(t, owner)}<span class="count">${n}</span></button>`;
    }
    $('tray-bottom').innerHTML = h;
    const opp = 1 - owner;
    let h2 = `<span class="label">${game.mode === 'local' ? NAMES[opp] : 'Rival'}</span>`;
    for (const t of R.TYPES) {
      const n = s.hand[opp][t];
      h2 += `<div class="slot${n ? '' : ' empty'}">${pieceSVG(t, opp)}<span class="count">${n}</span></div>`;
    }
    $('tray-top').innerHTML = h2;
  }

  function renderBoard() {
    const s = game.s;
    const last = game.history.length ? game.history[game.history.length - 1].m : null;
    let h = '';
    if (last && last.k === 'move') {
      const [x, y] = toXY(last.from);
      h += `<polygon class="from-cell" points="${HEX}" transform="translate(${x},${y})"/>`;
    }
    for (const [k, pc] of s.board) {
      const [x, y] = toXY(k);
      const cls = ['pc', 'p' + pc.p];
      if (game.sel && game.sel.kind === 'board' && game.sel.k === k) cls.push('sel');
      if (last && (last.to === k || (last.k === 'swap' && last.from === k))) cls.push('last');
      h += `<g class="${cls.join(' ')}" transform="translate(${x},${y})">${pieceInner(pc.t, pc.p)}</g>`;
    }
    for (let p = 0; p < 2; p++) {
      const k = s.perla[p];
      if (k === null) continue;
      const n = R.occupiedAround(s.board, k);
      if (!n) continue;
      const [x, y] = toXY(k);
      const col = n >= 5 ? '#ff3b3b' : n >= 4 ? '#ff8a3b' : '#5a6f80';
      h += `<g transform="translate(${x + S * 0.55},${y - S * 0.6})"><circle r="11" fill="${col}" stroke="#fff" stroke-width="2"/><text class="danger-text">${n}</text></g>`;
    }
    for (const m of targets()) {
      const [x, y] = toXY(m.to);
      if (m.k === 'swap') h += `<polygon class="target-swap" points="${HEX_IN}" transform="translate(${x},${y})"/>`;
      else h += `<polygon class="target-cell" points="${HEX_IN}" transform="translate(${x},${y})"/>`;
    }
    world.innerHTML = h;
    applyView();
  }

  function applyView() {
    world.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.s})`);
  }

  function boundsKeys() {
    const keys = [...game.s.board.keys(), ...targets().map(m => m.to)];
    if (!keys.length) keys.push(R.ORIGIN);
    return keys;
  }

  function fit() {
    if (!game) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const k of boundsKeys()) {
      const [x, y] = toXY(k);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const w = maxX - minX + S * 3, h = maxY - minY + S * 3;
    view.s = Math.max(0.3, Math.min(1.4, rect.width / w, rect.height / h));
    view.x = rect.width / 2 - (minX + maxX) / 2 * view.s;
    view.y = rect.height / 2 - (minY + maxY) / 2 * view.s;
    applyView();
  }

  function ensureVisible() {
    const rect = svg.getBoundingClientRect();
    const m = S * view.s;
    for (const k of boundsKeys()) {
      const [x, y] = toXY(k);
      const sx = x * view.s + view.x, sy = y * view.s + view.y;
      if (sx < m || sy < m || sx > rect.width - m || sy > rect.height - m) { fit(); return; }
    }
  }

  // ---------- Gestos: arrastrar, pellizcar, tocar ----------
  const pointers = new Map();
  let drag = null, pinch = null;

  svg.addEventListener('pointerdown', e => {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      drag = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const rect = svg.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
      pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y), s0: view.s, wx: (mx - view.x) / view.s, wy: (my - view.y) / view.s };
      if (drag) drag.moved = true;
    }
  });

  svg.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const rect = svg.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - rect.left, my = (a.y + b.y) / 2 - rect.top;
      view.s = Math.max(0.25, Math.min(3, pinch.s0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0));
      view.x = mx - pinch.wx * view.s;
      view.y = my - pinch.wy * view.s;
      applyView();
    } else if (pointers.size === 1 && drag) {
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > 10) drag.moved = true;
      if (drag.moved) { view.x = drag.vx + dx; view.y = drag.vy + dy; applyView(); }
    }
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    const wasSingleTap = pointers.size === 1 && drag && !drag.moved && e.type === 'pointerup';
    pointers.delete(e.pointerId);
    if (wasSingleTap) {
      const rect = svg.getBoundingClientRect();
      const wx = (e.clientX - rect.left - view.x) / view.s;
      const wy = (e.clientY - rect.top - view.y) / view.s;
      tapCell(fromXY(wx, wy));
    }
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 1) {
      const [p] = [...pointers.values()];
      drag = { sx: p.x, sy: p.y, vx: view.x, vy: view.y, moved: true };
    } else if (pointers.size === 0) drag = null;
  }
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);

  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const rect = svg.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const wx = (mx - view.x) / view.s, wy = (my - view.y) / view.s;
    view.s = Math.max(0.25, Math.min(3, view.s * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    view.x = mx - wx * view.s;
    view.y = my - wy * view.s;
    applyView();
  }, { passive: false });

  window.addEventListener('resize', () => { if (game) fit(); });

  $('tray-bottom').addEventListener('click', e => {
    const b = e.target.closest('.slot');
    if (b && b.dataset.t) tapHand(b.dataset.t);
  });

  // ---------- Diálogos y avisos ----------
  let toastTimer = null;
  function toast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function dialog(title, text, buttons) {
    $('dlg-title').textContent = title;
    $('dlg-text').textContent = text;
    const box = $('dlg-buttons');
    box.innerHTML = '';
    for (const b of buttons) {
      const el = document.createElement('button');
      el.className = 'big' + (b.primary ? ' primary' : '');
      el.textContent = b.label;
      el.onclick = () => { closeDialog(); b.fn && b.fn(); };
      box.appendChild(el);
    }
    $('dialog').classList.remove('hidden');
  }
  function closeDialog() { $('dialog').classList.add('hidden'); }

  function showResult() {
    const r = game.s.result;
    let title;
    if (r.winner === -1) title = 'Empate';
    else if (game.mode === 'local') title = `¡Gana ${NAMES[r.winner]}!`;
    else title = r.winner === game.me ? '¡Has ganado!' : 'Has perdido';
    dialog(title, r.reason, [
      { label: 'Revancha', primary: true, fn: rematch },
      { label: 'Ver el arrecife', fn: () => {} },
      { label: 'Menú principal', fn: goMenu }
    ]);
  }

  function rematch() {
    if (!game) return;
    if (game.mode === 'online') {
      if (!Net.connected()) { toast('El rival ya no está conectado.'); return; }
      if (Net.isHost) hostStartOnline();
      else { Net.send({ type: 'rematch' }); toast('Revancha pedida. Esperando al rival…'); }
      return;
    }
    const o = Object.assign({}, lastOpts);
    if (o.mode === 'ai') o.me = 1 - game.me; // en la revancha se cambian los colores
    startGame(o);
  }

  function confirmExit() {
    dialog('¿Salir de la partida?', game && game.mode === 'online' ? 'Se cortará la conexión con tu rival.' : 'La partida actual se perderá.', [
      { label: 'Seguir jugando', primary: true, fn: () => {} },
      { label: 'Salir al menú', fn: goMenu }
    ]);
  }

  $('btn-menu').onclick = confirmExit;
  $('btn-undo').onclick = undoMove;
  $('btn-fit').onclick = fit;
  $('btn-pass').onclick = () => commit({ k: 'pass' });

  // Botón "atrás" de Android.
  window.addEventListener('popstate', () => {
    if (game) {
      history.pushState({ inGame: true }, '');
      if ($('dialog').classList.contains('hidden')) confirmExit();
      else closeDialog();
    } else if (!$('panel-main').classList.contains('hidden')) {
      // en el menú principal se deja salir
    } else {
      showPanel('panel-main');
    }
  });

  // ---------- Menú ----------
  function showPanel(id) {
    for (const p of document.querySelectorAll('.panel')) p.classList.toggle('hidden', p.id !== id);
    $('menu').scrollTop = 0;
  }

  document.querySelectorAll('[data-go]').forEach(b => {
    b.addEventListener('click', () => {
      const go = b.dataset.go;
      if (go === 'local') startGame({ mode: 'local' });
      else showPanel(go);
    });
  });

  document.querySelectorAll('.seg').forEach(seg => {
    seg.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    });
  });
  const segValue = id => $(id).querySelector('.on').dataset.v;

  $('btn-start-ai').onclick = () => {
    const c = segValue('seg-color');
    const me = c === 'r' ? (Math.random() < 0.5 ? 0 : 1) : +c;
    startGame({ mode: 'ai', me, level: segValue('seg-level') });
  };

  $('creature-list').innerHTML = R.TYPES.map(t =>
    `<div class="creature">${pieceSVG(t, 0)}<div><b>${INFO[t].name} ×${R.START_HAND[t]}</b><span>${INFO[t].text}</span></div></div>`
  ).join('');

  // ---------- Online ----------
  function hostStartOnline() {
    const myColor = onlineRound % 2 === 0 ? 0 : 1; // se alternan los colores en cada revancha
    onlineRound++;
    Net.send({ type: 'start', color: 1 - myColor });
    startGame({ mode: 'online', me: myColor });
    toast(myColor === 0 ? 'Juegas con Coral y empiezas tú.' : 'Juegas con Abismo. Empieza tu rival.');
  }

  Net.onMessage = d => {
    if (!d || typeof d !== 'object') return;
    if (d.type === 'start' && !Net.isHost) {
      startGame({ mode: 'online', me: d.color === 1 ? 1 : 0 });
      toast(d.color === 0 ? 'Juegas con Coral y empiezas tú.' : 'Juegas con Abismo. Empieza tu rival.');
    } else if (d.type === 'move') {
      if (!game || game.mode !== 'online') return;
      if (d.ply !== game.s.ply || R.current(game.s) === game.me) { toast('La partida se ha desincronizado.'); return; }
      commit(d.m, true);
    } else if (d.type === 'rematch' && Net.isHost) {
      hostStartOnline();
    } else if (d.type === 'bye') {
      toast('Tu rival ha salido de la partida.', 3500);
    }
  };

  Net.onStatus = (st, err) => {
    if (st === 'connected') {
      $('host-status').textContent = '¡Rival conectado!';
      $('join-status').textContent = '¡Conectado! Esperando a que empiece la partida…';
      if (Net.isHost) { onlineRound = 0; hostStartOnline(); }
    } else if (st === 'closed') {
      if (game && game.mode === 'online') { toast('Se ha perdido la conexión con el rival.', 4000); render(); }
    } else if (st === 'error') {
      let msg = 'Error de conexión.';
      if (err && err.type === 'peer-unavailable') msg = 'No hay ninguna partida con ese código.';
      else if (err && (err.type === 'network' || err.type === 'server-error')) msg = 'No se pudo contactar con el servidor. Revisa la conexión a internet.';
      else if (err && err.message) msg = err.message;
      if (game && game.mode === 'online') toast(msg, 4000);
      else { $('join-status').textContent = msg; $('host-status').textContent = msg; }
    }
  };

  $('btn-host').onclick = async () => {
    $('host-box').classList.remove('hidden');
    $('host-code').textContent = '·····';
    $('host-status').textContent = 'Creando partida…';
    $('join-status').textContent = '';
    try {
      await Net.host(code => {
        $('host-code').textContent = code;
        $('host-status').textContent = 'Esperando rival…';
      });
    } catch (e) {
      $('host-status').textContent = e.message;
    }
  };

  $('btn-join').onclick = async () => {
    const code = $('join-code').value.trim().toUpperCase();
    if (code.length !== 5) { $('join-status').textContent = 'El código tiene 5 caracteres.'; return; }
    $('host-box').classList.add('hidden');
    $('join-status').textContent = 'Conectando…';
    try { await Net.join(code); } catch (e) { $('join-status').textContent = e.message; }
  };
  $('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('btn-join').click(); });

  $('btn-online-back').onclick = () => {
    Net.close();
    $('host-box').classList.add('hidden');
    $('join-status').textContent = '';
    showPanel('panel-main');
  };

  // ---------- PWA ----------
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // Para pruebas desde la consola.
  window.__arrecife = { get game() { return game; }, startGame, commit };
})();
