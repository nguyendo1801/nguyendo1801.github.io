/* Relay fallback for the two-player games.
   Some networks (symmetric NAT, strict Wi-Fi) never let two browsers connect directly, and a TURN relay
   needs an account. Both players already talk to the PeerJS signalling server over port 443, so when the
   direct link fails we pass the game messages through that server instead. The server forwards
   CANDIDATE messages to the other peer, but drops the connection of anyone who sends one that does not
   look like an ICE candidate, so ours keep that shape and carry the game data in extra fields.
   A relay connection looks like a PeerJS DataConnection: .open, .peer, .send(), .close(), .on(). */
(function () {
  class RelayConn {
    constructor(peer, dst, tag) { this._p = peer; this.peer = dst; this._tag = tag; this.open = false; this.relay = true; this._h = {}; this._last = Date.now(); }
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); if (ev === 'open' && this.open) fn(); return this; }
    _emit(ev, a) { for (const f of this._h[ev] || []) { try { f(a); } catch (e) { console.error(e); } } }
    _raw(k, d) { const s = this._p.socket; if (s && !this._p.destroyed) try { s.send({ type: 'CANDIDATE', dst: this.peer, payload: { connectionId: 'rl_' + this._tag, type: 'data', candidate: { candidate: '', sdpMid: '0', sdpMLineIndex: 0 }, rl: this._tag, k, d } }); } catch (e) {} }
    send(d) { if (this.open) this._raw('d', d); }
    _start() {
      if (this.open || this._closed) return; this.open = true; this._last = Date.now(); clearInterval(this._hi);
      this._iv = setInterval(() => { if (Date.now() - this._last > 20000) this._end(true); else this._raw('p'); }, 4000);
      this._emit('open');
    }
    _end(tell) { if (this._closed) return; this._closed = true; this.open = false; clearInterval(this._iv); clearInterval(this._hi); if (tell) this._raw('bye'); this._emit('close'); }
    close() { this._end(true); }
  }
  // Listen on a peer. onIncoming(conn) is called when someone dials this peer (host side).
  window.relayHub = function (peer, tag, onIncoming) {
    const conns = new Map();
    peer.socket.on('message', m => {
      if (!m || m.type !== 'CANDIDATE' || !m.payload || m.payload.rl !== tag) return;
      if (peer._lostMessages) peer._lostMessages.delete('rl_' + tag);    // PeerJS keeps unknown messages; ours are not for it
      const src = m.src, p = m.payload; let c = conns.get(src);
      if (p.k === 'hi') {
        if (!onIncoming) return;
        if (c && !c._closed) { c._last = Date.now(); c._raw('ok'); return; }
        c = new RelayConn(peer, src, tag); conns.set(src, c); c._raw('ok'); c._start(); onIncoming(c); return;
      }
      if (!c) return; c._last = Date.now();
      if (p.k === 'ok') c._start();
      else if (p.k === 'd') { if (c.open) c._emit('data', p.d); }
      else if (p.k === 'bye') { conns.delete(src); c._end(false); }
    });
    return {
      dial(dst) {
        const c = new RelayConn(peer, dst, tag); conns.set(dst, c);
        c._raw('hi'); c._hi = setInterval(() => { if (c.open || c._closed) clearInterval(c._hi); else c._raw('hi'); }, 2500);
        return c;
      },
    };
  };
})();

// Reconnect to the signalling server after a drop, waiting longer each time (1.5 s, 3 s, 6 s … 30 s).
// Reconnecting at once in a loop floods the server, and it then refuses every connection from that
// network for a while (HTTP 429), which also blocks the friend on the same Wi-Fi.
window.calmReconnect = function (me) {
  let n = 0;
  me.on('open', () => { n = 0; });
  me.on('disconnected', () => {
    if (me._rcT || me.destroyed) return;
    me._rcT = setTimeout(() => { me._rcT = null; try { if (!me.destroyed && me.disconnected) me.reconnect(); } catch (e) {} }, Math.min(30000, 1500 * 2 ** n++));
  });
};
window.netWait = n => Math.min(30000, 2000 * 2 ** n);
