/* Arrecife — juego online entre dos teléfonos con WebRTC (PeerJS).
 * PeerJS usa su servidor público solo para que los dos teléfonos se encuentren;
 * las jugadas van directamente de un teléfono al otro.
 */
(function () {
  'use strict';
  const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
  const PREFIX = 'arrecife-v1-';
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let libPromise = null;

  function loadLib() {
    if (window.Peer) return Promise.resolve();
    if (!libPromise) {
      libPromise = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = PEERJS_URL;
        sc.onload = () => resolve();
        sc.onerror = () => { libPromise = null; reject(new Error('No se pudo cargar PeerJS (¿sin conexión?)')); };
        document.head.appendChild(sc);
      });
    }
    return libPromise;
  }

  function randomCode() {
    let c = '';
    for (let i = 0; i < 5; i++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return c;
  }

  const Net = {
    peer: null,
    conn: null,
    isHost: false,
    onMessage: () => {},
    onStatus: () => {},

    async host(onCode) {
      this.close();
      await loadLib();
      this.isHost = true;
      const tryOpen = () => {
        const code = randomCode();
        const peer = new window.Peer(PREFIX + code);
        this.peer = peer;
        peer.on('open', () => onCode(code));
        peer.on('connection', c => {
          if (this.conn && this.conn.open) { c.on('open', () => c.close()); return; }
          this.setup(c);
        });
        peer.on('error', e => {
          if (e.type === 'unavailable-id') { peer.destroy(); tryOpen(); return; }
          this.onStatus('error', e);
        });
      };
      tryOpen();
    },

    async join(code) {
      this.close();
      await loadLib();
      this.isHost = false;
      const peer = new window.Peer();
      this.peer = peer;
      peer.on('open', () => {
        this.setup(peer.connect(PREFIX + code.toUpperCase(), { reliable: true }));
      });
      peer.on('error', e => this.onStatus('error', e));
    },

    setup(c) {
      this.conn = c;
      c.on('open', () => this.onStatus('connected'));
      c.on('data', d => this.onMessage(d));
      c.on('close', () => { if (this.conn === c) this.onStatus('closed'); });
      c.on('error', e => this.onStatus('error', e));
    },

    connected() { return !!(this.conn && this.conn.open); },

    send(d) { if (this.connected()) this.conn.send(d); },

    close() {
      const c = this.conn, p = this.peer;
      this.conn = null; this.peer = null;
      try { if (c) c.close(); } catch (e) { /* ya cerrada */ }
      try { if (p) p.destroy(); } catch (e) { /* ya destruido */ }
    }
  };

  window.Net = Net;
})();
