/* Backup matchmaking for the two-player games.
   The games find each other through the free PeerJS server. That server is sometimes down, slow, or
   refuses a network for a while (HTTP 429). So every page also joins two free public MQTT brokers
   (EMQX and HiveMQ, over secure WebSockets), and uses them as a second way to find the friend:
   the two browsers swap their WebRTC offer, answer and ICE candidates through MQTT, then talk
   directly. If they still cannot reach each other, the game messages go through the broker.
   DualPeer looks like a PeerJS Peer, and its connections look like PeerJS DataConnections, so the
   games use it in place of Peer. A connection uses whichever route opens first. */
(function () {
  const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const TOPIC = 'nguyendo-play/v1/';
  const rnd = n => { let s = ''; const a = 'abcdefghijkmnopqrstuvwxyz23456789'; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
  class Em {
    constructor() { this._h = {}; }
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return this; }
    off(ev, fn) { if (this._h[ev]) this._h[ev] = this._h[ev].filter(f => f !== fn); return this; }
    emit(ev, a) { for (const f of (this._h[ev] || []).slice()) { try { f(a); } catch (e) { console.error(e); } } }
  }

  /* ---------------------------------------------------------------- a tiny MQTT 3.1.1 client (QoS 0) */
  const te = new TextEncoder(), td = new TextDecoder();
  function mstr(s) { const b = te.encode(s); return [b.length >> 8, b.length & 255, ...b]; }
  function pkt(type, body) {
    const len = []; let n = body.length;
    do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; len.push(d); } while (n > 0);
    const out = new Uint8Array(1 + len.length + body.length); out[0] = type; out.set(len, 1); out.set(body, 1 + len.length); return out;
  }
  class Mq extends Em {
    constructor(url, topic) { super(); this.url = url; this.topic = topic; this.ok = false; this.dead = false; this.n = 0; this.fails = 0; this._go(); }
    _go() {
      if (this.dead) return;
      let ws; try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch (e) { return this._retry(); }
      ws.binaryType = 'arraybuffer'; this.buf = new Uint8Array(0);
      ws.onopen = () => this.ws === ws && ws.send(pkt(0x10, [...mstr('MQTT'), 4, 2, 0, 40, ...mstr('nd' + rnd(14))]));
      ws.onmessage = ev => { if (this.ws !== ws) return; this.rx = Date.now(); const d = new Uint8Array(ev.data), b = new Uint8Array(this.buf.length + d.length); b.set(this.buf); b.set(d, this.buf.length); this.buf = b; this._parse(); };
      ws.onclose = ws.onerror = () => { if (this.ws !== ws) return; this.ws = null; clearInterval(this.ping); const was = this.ok; this.ok = false; if (was) this.emit('down'); this._retry(); };
    }
    _retry() { if (this.dead || this._rt) return; this.fails++; this.emit('fail'); this._rt = setTimeout(() => { this._rt = null; this._go(); }, Math.min(30000, 1000 * 2 ** Math.min(this.fails, 5))); }
    // drop the socket and open a new one now: after a phone sleeps, the old one may look open and be dead
    fresh() {
      if (this.dead) return; clearTimeout(this._rt); this._rt = null; clearInterval(this.ping); const ws = this.ws, was = this.ok; this.ws = null; this.ok = false; this.fails = 0;
      if (ws) { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch (e) {} }
      if (was) this.emit('down'); this._go();
    }
    kick() { if (this._rt && !this.ok) { clearTimeout(this._rt); this._rt = null; this._go(); } }
    _parse() {
      for (;;) {
        const b = this.buf; if (b.length < 2) return;
        let mul = 1, len = 0, i = 1, d;
        do { if (i >= b.length) return; d = b[i++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
        if (b.length < i + len) return;
        const type = b[0] >> 4, body = b.subarray(i, i + len); this.buf = b.slice(i + len);
        if (type === 2) {                       // CONNACK
          if (body[1] !== 0) { try { this.ws.close(); } catch (e) {} return; }
          this.ws.send(pkt(0x82, [0, 1, ...mstr(this.topic), 0]));
        } else if (type === 9) {                // SUBACK
          this.ok = true; this.fails = 0; clearInterval(this.ping);
          this.ping = setInterval(() => { if (Date.now() - this.rx > 70000) return this.fresh(); try { this.ws && this.ws.send(new Uint8Array([0xC0, 0])); } catch (e) {} }, 25000);
          this.emit('up');
        } else if (type === 3) {                // PUBLISH (QoS 0)
          const tl = (body[0] << 8) | body[1], qos = (b[0] >> 1) & 3, off = 2 + tl + (qos ? 2 : 0);
          try { this.emit('msg', JSON.parse(td.decode(body.subarray(off)))); } catch (e) {}
        }
      }
    }
    pub(topic, obj) { if (!this.ok || !this.ws) return false; try { this.ws.send(pkt(0x30, [...mstr(topic), ...te.encode(JSON.stringify(obj))])); return true; } catch (e) { return false; } }
    stop() { this.dead = true; clearTimeout(this._rt); clearInterval(this.ping); this.ok = false; const ws = this.ws; this.ws = null; if (ws) { try { ws.send(new Uint8Array([0xE0, 0])); ws.close(); } catch (e) {} } }
  }

  /* ---------------------------------------------------------------- a peer reachable through the brokers */
  class MqttPeer extends Em {
    constructor(id, opts) {
      super(); this.id = id; this.opts = opts || {}; this.inst = rnd(10); this.open = false; this.destroyed = false; this.claimed = false; this.conns = new Map(); this.seen = new Set(); this.seenQ = []; this.mn = 0;
      this.cl = BROKERS.map(u => new Mq(u, TOPIC + id));
      this.cl.forEach((c, bi) => {
        c.on('up', () => this._up());
        c.on('down', () => this._down());
        c.on('fail', () => { if (!this.open && this.cl.every(x => !x.ok && x.fails > 0)) this.emit('unreachable'); });
        c.on('msg', m => this._msg(m, bi));
      });
    }
    get disconnected() { return !this.open && !this.destroyed; }
    _up() {
      if (this.destroyed || this.open) return;
      // back after a break: if somebody else took this id meanwhile, they answer and the owner of this peer is told
      if (this.claimed || !this.opts.claim) { if (this.opts.claim) { this._re = Date.now(); this.send(this.id, { k: 'who', re: 1 }); } this.claimed = true; this.open = true; return this.emit('open', this.id); }
      if (this._claiming) return;
      // make sure nobody else is using this id (a room code someone is already hosting)
      this._claiming = true; this._taken = false; this.send(this.id, { k: 'who' });
      setTimeout(() => { this._claiming = false; if (this.destroyed) return; if (this._taken) return this.emit('error', { type: 'unavailable-id', live: true, message: 'ID "' + this.id + '" is taken' }); this.claimed = true; if (this.cl.some(c => c.ok)) { this.open = true; this.emit('open', this.id); } }, 1300);
    }
    _down() { if (this.open && !this.cl.some(c => c.ok)) { this.open = false; this.emit('disconnected'); } }
    send(dst, m, via) {
      m.s = this.id; m.x = this.inst; m.i = this.inst + (this.mn++);
      if (via != null && this.cl[via].pub(TOPIC + dst, m)) return;
      for (const c of this.cl) c.pub(TOPIC + dst, m);
    }
    _msg(m, bi) {
      if (!m || !m.k || m.x === this.inst || this.destroyed) return;
      if (this.seen.has(m.i)) return; this.seen.add(m.i); this.seenQ.push(m.i); if (this.seenQ.length > 600) this.seen.delete(this.seenQ.shift());
      if (m.k === 'who') {    // two that ask at the same moment: the higher number keeps the id
        const asking = this._claiming || m.re && Date.now() - (this._re || 0) < 4000;
        if (m.s === this.id && (asking ? this.inst > m.x : this.claimed)) this.send(this.id, { k: 'here' }); return;
      }
      if (m.k === 'here') { if (this._claiming) this._taken = true; else if (this.claimed && Date.now() - (this._re || 0) < 4000) { this._re = 0; this.emit('error', { type: 'unavailable-id', live: true, message: 'ID "' + this.id + '" was taken' }); } return; }
      const key = m.s + '|' + m.c; let c = this.conns.get(key);
      if (m.k === 'hi') {
        if (!this.open) return;
        if (!c) { c = new MqttConn(this, m.s, m.c, false); this.conns.set(key, c); c.via = bi; this.emit('connection', c); }
        this.send(m.s, { k: 'ok', c: m.c }, bi);
        return;
      }
      if (c) c._msg(m, bi);
    }
    connect(dst) { const c = new MqttConn(this, dst, rnd(8), true); this.conns.set(dst + '|' + c.cid, c); c._hi(); return c; }
    reconnect() { for (const c of this.cl) c.kick(); }
    destroy() { if (this.destroyed) return; this.destroyed = true; this.open = false; for (const c of this.conns.values()) c.close(); this.conns.clear(); for (const c of this.cl) c.stop(); this.emit('close'); }
  }

  class MqttConn extends Em {
    constructor(mp, dst, cid, caller) { super(); this.mp = mp; this.peer = dst; this.cid = cid; this.caller = caller; this.open = false; this.relay = false; this.via = null; this.iceQ = []; this.last = Date.now(); this.dc = null; this.pc = null; }
    _send(m) { m.c = this.cid; this.mp.send(this.peer, m, this.via); }
    _hi() {
      this._send({ k: 'hi' }); let n = 0;
      this._hiT = setInterval(() => { if (this.pc || this._closed) return clearInterval(this._hiT); if (++n === 3) { this.unavail = true; this.emit('unavailable'); this.mp.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer ' + this.peer }); if (this._closed) return; } if (n > 40) return clearInterval(this._hiT); this._send({ k: 'hi' }); }, 1500);
    }
    _pc() {
      const pc = this.pc = new RTCPeerConnection((this.mp.opts && this.mp.opts.config) || {});
      pc.onicecandidate = e => { if (e.candidate) this._send({ k: 'ice', d: e.candidate.toJSON() }); };
      pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed' && !this._closed) this._toRelay(); };
      return pc;
    }
    _dc(dc) {
      this.dc = dc;
      dc.onopen = () => { if (this._closed) return; this.relay = false; this._open(); };
      dc.onmessage = e => { this.last = Date.now(); let d; try { d = JSON.parse(e.data); } catch (x) { return; } this.emit('data', d); };
      dc.onclose = () => { if (this.dc === dc && !this.relay) this._end(false); };
    }
    async _msg(m, bi) {
      this.last = Date.now(); if (this._closed) return;
      if (this.via == null) this.via = bi;
      try {
        if (m.k === 'ok' && this.caller && !this.pc) {
          clearInterval(this._hiT); const pc = this._pc(); this._dc(pc.createDataChannel('d', { ordered: true }));
          await pc.setLocalDescription(await pc.createOffer()); this._send({ k: 'sdp', d: pc.localDescription.toJSON ? pc.localDescription.toJSON() : { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
          this._rlT = setTimeout(() => { if (!this.open && !this._closed) this._toRelay(); }, this.mp.opts.relayMs || 6000);    // the direct line still takes over if it opens later
        } else if (m.k === 'sdp') {
          if (m.d.type === 'offer') {
            if (this.pc) return; const pc = this._pc(); pc.ondatachannel = e => this._dc(e.channel);
            await pc.setRemoteDescription(m.d); await this._flush();
            await pc.setLocalDescription(await pc.createAnswer()); this._send({ k: 'sdp', d: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
          } else if (this.pc && !this.pc.remoteDescription) { await this.pc.setRemoteDescription(m.d); await this._flush(); }
        } else if (m.k === 'ice') {
          if (this.pc && this.pc.remoteDescription) await this.pc.addIceCandidate(m.d); else this.iceQ.push(m.d);
        } else if (m.k === 'rly') { this._toRelay(true); }
        else if (m.k === 'd') { if (!this.open) this._toRelay(true); this.emit('data', m.d); }
        else if (m.k === 'bye') this._end(false);
      } catch (e) { console.warn('mqnet', e); }
    }
    async _flush() { const q = this.iceQ; this.iceQ = []; for (const c of q) { try { await this.pc.addIceCandidate(c); } catch (e) {} } }
    // the two browsers cannot reach each other: send the game messages through the broker
    _toRelay(told) {
      if (this._closed || (this.open && !this.relay)) return;
      if (!told) this._send({ k: 'rly' });
      this.relay = true; this._open();
    }
    _open() {
      if (this.open) return; this.open = true; clearTimeout(this._rlT); this.last = Date.now();
      this._iv = setInterval(() => { if (!this.relay) return; if (Date.now() - this.last > 20000) this._end(true); else this._send({ k: 'p' }); }, 5000);
      this.emit('open');
    }
    send(d) {
      if (!this.open) return;
      if (!this.relay && this.dc && this.dc.readyState === 'open') { this.dc.send(JSON.stringify(d)); return; }
      this._send({ k: 'd', d });
    }
    _end(tell) {
      if (this._closed) return; this._closed = true; const was = this.open; this.open = false;
      clearInterval(this._iv); clearInterval(this._hiT); clearTimeout(this._rlT);
      if (tell) this._send({ k: 'bye' });
      try { this.dc && this.dc.close(); } catch (e) {} try { this.pc && this.pc.close(); } catch (e) {}
      this.mp.conns.delete(this.peer + '|' + this.cid);
      if (was || !this.caller) this.emit('close'); else this.emit('dead');
    }
    close() { this._end(true); }
  }

  /* ---------------------------------------------------------------- one connection over whichever route opens first */
  class DualConn extends Em {
    constructor(dp, dst, opts) {
      super(); this.dp = dp; this.peer = dst; this.open = false; this.cur = null; this.routes = []; this.peerConnection = undefined;
      const add = (r, kind) => {
        r._kind = kind; r._bad = false; this.routes.push(r);
        r.on('open', () => {
          if (this._closed) { try { r.close(); } catch (e) {} return; }
          if (this.cur) { if (r !== this.cur) try { r.close(); } catch (e) {} return; }
          this.cur = r; this.open = true; for (const o of this.routes) if (o !== r) try { o.close(); } catch (e) {}
          this.emit('open');
        });
        r.on('data', d => { if (r === this.cur) this.emit('data', d); });
        r.on('close', () => { if (r === this.cur) this._end(); else this._bad(r); });
        r.on('dead', () => this._bad(r));
        r.on('unavailable', () => this._bad(r, true));
        r.on('error', () => {});
      };
      if (dp.pj && dp.pj.open && !dp.pj.destroyed) { try { add(dp.pj.connect(dst, opts), 'pj'); } catch (e) {} }
      if (dp.mq && dp.mq.open) add(dp.mq.connect(dst), 'mq');
      dp._dc.add(this);
      if (!this.routes.length) setTimeout(() => this._allBad(true), 0);
    }
    get relay() { return !!(this.cur && this.cur.relay); }
    _bad(r, unavail) { if (r._bad) return; r._bad = true; r._un = !!unavail; if (!this.cur && this.routes.every(x => x._bad)) this._allBad(this.routes.every(x => x._un)); }
    _pjUnavailable() { const r = this.routes.find(x => x._kind === 'pj'); if (r) this._bad(r, true); }
    _allBad(unavail) { if (this._closed || this.cur) return; if (unavail) this.dp.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer ' + this.peer }); this._end(); }
    send(d) { if (this.cur && this.open) this.cur.send(d); }
    _end() { if (this._closed) return; this._closed = true; const was = this.open; this.open = false; this.dp._dc.delete(this); for (const r of this.routes) if (r !== this.cur) try { r.close(); } catch (e) {} this.emit('close'); }
    close() { const c = this.cur; this._end(); if (c) try { c.close(); } catch (e) {} }
  }

  /* ---------------------------------------------------------------- the PeerJS peer and the MQTT peer as one */
  class DualPeer extends Em {
    constructor(a, b) {
      super();
      const hasId = typeof a === 'string'; this.wantId = hasId ? a : null; this.opts = (hasId ? b : a) || {};
      this.id = this.wantId || 'g-' + rnd(12); this.destroyed = false; this._open = false; this._dc = new Set(); this._sockL = []; this.pjN = 0;
      const self = this;
      this.socket = { on(ev, fn) { self._sockL.push([ev, fn]); if (self.pj && self.pj.socket) self.pj.socket.on(ev, fn); return this; }, send(m) { if (self.pj && self.pj.socket && !self.pj.destroyed) self.pj.socket.send(m); } };
      this.mq = new MqttPeer(this.id, { config: this.opts.config, claim: hasId, relayMs: this.opts.relayMs });
      this.mq.on('open', () => this._check());
      this.mq.on('disconnected', () => this._check());
      this.mq.on('connection', c => this.emit('connection', c));
      this.mq.on('error', e => { if (e.type === 'unavailable-id') { this._mqTaken = true; this.emit('error', e); } else if (e.type !== 'peer-unavailable') this.emit('error', e); });
      this.mq.on('unreachable', () => { if (this._pjTaken && !this._open) this.emit('error', { type: 'unavailable-id' }); });
      this._newPj();
    }
    get _lostMessages() { return this.pj && this.pj._lostMessages; }
    get open() { return this._open; }
    get disconnected() { return !this._open && !this.destroyed; }
    _newPj() {
      if (this.destroyed || typeof Peer !== 'function') return;
      let pj; try { pj = this.wantId ? new Peer(this.wantId, this.opts) : new Peer(this.opts); } catch (e) { return; }
      this.pj = pj; this._pjTaken = false;
      for (const [ev, fn] of this._sockL) try { pj.socket.on(ev, fn); } catch (e) {}
      pj.on('open', id => { if (pj !== this.pj) return; this.pjN = 0; if (!this.wantId && !this._open) this.pjId = id; this._check(); });
      pj.on('connection', c => { if (pj === this.pj) this.emit('connection', c); });
      pj.on('disconnected', () => { if (pj !== this.pj || this.destroyed) return; this._check(); this._pjLater(() => { if (!pj.destroyed && pj.disconnected) try { pj.reconnect(); } catch (e) {} }); });
      pj.on('error', e => {
        if (pj !== this.pj || this.destroyed) return;
        if (e.type === 'peer-unavailable') { const m = String(e.message || ''); for (const c of this._dc) if (m.indexOf(c.peer) >= 0) c._pjUnavailable(); return; }
        if (e.type === 'unavailable-id') {
          // the PeerJS server still holds our room for an old connection; MQTT can carry the room meanwhile
          this._pjTaken = true; this._pjLater(() => this._newPj(), 6000); this.emit('pj-taken'); if (this.destroyed) return;
          if (!this.mq.open && this.mq.cl.every(c => !c.ok && c.fails > 0)) this.emit('error', e);
          return;
        }
        this._check();
        if (pj.destroyed) this._pjLater(() => this._newPj());
        if (!this._open && ['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type)) { if (this.mq.cl.every(c => !c.ok && c.fails > 0)) this.emit('error', e); return; }
        if (!['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type)) this.emit('error', e);
      });
    }
    _pjLater(fn, ms) { if (this._pjT) return; this._pjT = setTimeout(() => { this._pjT = null; if (!this.destroyed) fn(); }, ms || Math.min(30000, 1500 * 2 ** this.pjN++)); }
    _check() {
      if (this.destroyed) return;
      const pjOk = !!(this.pj && this.pj.open && !this.pj.disconnected), mqOk = this.mq.open, any = pjOk || mqOk;
      if (any && !this._open) {
        // give the other route a moment, so the first connection can try both
        if (this._wait) { if (pjOk && mqOk) { clearTimeout(this._wait); this._wait = null; this._go(); } return; }
        if (pjOk && mqOk) return this._go();
        this._wait = setTimeout(() => { this._wait = null; this._go(); }, 1500);
      } else if (!any && this._open) { this._open = false; this.emit('disconnected'); }
    }
    _go() { if (this.destroyed || this._open) return; if (!(this.pj && this.pj.open) && !this.mq.open) return; this._open = true; this.emit('open', this.id); }
    connect(dst, opts) { return new DualConn(this, dst, opts); }
    reconnect() { if (this.destroyed) return; this.mq.reconnect(); const pj = this.pj; if (pj && !pj.destroyed && pj.disconnected && !this._pjT) try { pj.reconnect(); } catch (e) {} }
    // the page was asleep: open every line afresh (links that are already open stay)
    wake() {
      if (this.destroyed) return; for (const c of this.mq.cl) c.fresh();
      const pj = this.pj, stop = () => { clearTimeout(this._pjT); this._pjT = null; }; if (!pj) return; this.pjN = 0;
      if (pj.destroyed) { stop(); this._newPj(); return; }
      try { if (!pj.disconnected) pj.disconnect(); stop(); pj.reconnect(); } catch (e) {}
    }
    destroy() { if (this.destroyed) return; this.destroyed = true; this._open = false; clearTimeout(this._pjT); clearTimeout(this._wait); for (const c of [...this._dc]) c.close(); try { this.pj && this.pj.destroy(); } catch (e) {} this.mq.destroy(); this.emit('close'); }
  }
  window.DualPeer = DualPeer;
  window.MqttPeer = MqttPeer;
})();
