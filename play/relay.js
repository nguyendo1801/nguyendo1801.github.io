/* There used to be a relay here: when two phones could not connect directly, the game messages went through the
   PeerJS signalling server. That server does not allow it any more: it hangs up (code 1008) on a page that
   sends them, and a page that kept trying lost its line every 2.5 seconds and never found its friend at all.
   So nothing is sent now. The games still call relayHub; the connection it gives simply never opens.
   The way round for two phones that cannot connect directly is the MQTT route in mqnet.js. */
window.relayHub = function () {
  return { dial(dst) { return { peer: dst, open: false, relay: true, on() { return this; }, send() {}, close() { this._closed = true; } }; } };
};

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
