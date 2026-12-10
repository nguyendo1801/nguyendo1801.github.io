/* Meow Mines: a two-player card game played peer to peer (PeerJS / WebRTC).
   The player who creates the room ("host") runs the game; the other player sends actions and receives their own view. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const PREFIX = 'meowmines-v1-';
const NGUYEN = PREFIX + 'nguyendo1801';          // fixed id used by "Play with me"
const WIN = 3000;                                 // ms the other player has to Hiss a card

const CARDS = {
  mine:    { e: '💣', n: 'Meow Mine',   d: 'Draw it without a Yarn Ball and you lose.' },
  defuse:  { e: '🧶', n: 'Yarn Ball',   d: 'Used automatically when you draw the Meow Mine. Then you hide the mine back in the deck.' },
  nap:     { e: '💤', n: 'Cat Nap',     d: 'End your turn without drawing.' },
  pounce:  { e: '🐾', n: 'Pounce',      d: 'End your turn without drawing. Your opponent must take 2 turns.' },
  shuffle: { e: '🌀', n: 'Zoomies',     d: 'Shuffle the deck.' },
  peek:    { e: '👀', n: 'Peek',        d: 'Look at the top 3 cards of the deck.' },
  beg:     { e: '🥺', n: 'Beg',         d: 'Take a random card from your opponent.' },
  hiss:    { e: '🙅', n: 'Hiss',        d: 'Cancel the card your opponent just played (you have 3 seconds). It can be hissed back.' },
  c1: { e: '🐱', n: 'Tabby',          cat: 1 },
  c2: { e: '😼', n: 'Smug Cat',       cat: 1 },
  c3: { e: '🙀', n: 'Scaredy Cat',    cat: 1 },
  c4: { e: '😹', n: 'Giggle Cat',     cat: 1 },
  c5: { e: '😻', n: 'Lovestruck Cat', cat: 1 },
};
for (const k in CARDS) if (CARDS[k].cat) CARDS[k].d = 'Cat card. Play two of the same cat to take a random card from your opponent.';
const label = k => `${CARDS[k].e} ${CARDS[k].n}`;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clean = s => String(s || '').replace(/[<>&"]/g, '').trim().slice(0, 16) || 'Player';

/* ------------------------------------------------------------------ game engine (host only) */
let S = null, timer = null;

function newGame(names, first) {
  let id = 0; const mk = k => ({ id: id++, k }); const pool = [];
  const add = (k, n) => { for (let i = 0; i < n; i++) pool.push(mk(k)); };
  add('nap', 4); add('pounce', 3); add('shuffle', 3); add('peek', 4); add('beg', 3); add('hiss', 4);
  ['c1', 'c2', 'c3', 'c4', 'c5'].forEach(k => add(k, 3));
  shuffle(pool);
  const hands = [[mk('defuse')], [mk('defuse')]];
  for (let i = 0; i < 6; i++) { hands[0].push(pool.pop()); hands[1].push(pool.pop()); }
  pool.push(mk('defuse'), mk('mine')); shuffle(pool);
  clearTimeout(timer);
  S = { deck: pool, discard: [], hands, turn: first, turns: 1, pending: null, phase: 'play', winner: null, log: [], peek: null, held: null, names };
  log(`New game. ${names[first]} goes first.`);
}
function log(t, priv) { S.log.push({ t, p: priv || null }); if (S.log.length > 40) S.log.shift(); }
function endTurn() { S.turns--; if (S.turns <= 0) { S.turn = 1 - S.turn; S.turns = 1; } }
function arm() { clearTimeout(timer); timer = setTimeout(resolve, Math.max(0, S.pending.deadline - Date.now())); }
function steal(pid) {
  const o = S.hands[1 - pid];
  if (!o.length) { log(`${S.names[1 - pid]} had no cards to take.`); return; }
  const c = o.splice(Math.floor(Math.random() * o.length), 1)[0]; S.hands[pid].push(c);
  log(`${S.names[pid]} took a card from ${S.names[1 - pid]}.`, { [pid]: `You took ${label(c.k)} from ${S.names[1 - pid]}.`, [1 - pid]: `${S.names[pid]} took your ${label(c.k)}.` });
}

function act(pid, a) {
  if (!S || !a) return;
  if (a.t === 'again') { if (S.phase === 'over') { newGame(S.names, 1 - S.winner); sync(); } return; }
  if (S.phase === 'over') return;
  const me = S.hands[pid], opp = 1 - pid;

  if (a.t === 'hiss') {
    const P = S.pending; if (!P || P.responder !== pid) return;
    const i = me.findIndex(c => c.k === 'hiss'); if (i < 0) return;
    S.discard.push(me.splice(i, 1)[0]); P.hiss++; P.responder = opp; P.deadline = Date.now() + WIN;
    log(`🙅 ${S.names[pid]} hissed${P.hiss > 1 ? ' back' : ''}!`); arm(); sync(); return;
  }
  if (pid !== S.turn) return;

  if (a.t === 'hide') {
    if (S.phase !== 'hide') return;
    const n = S.deck.length;
    const at = a.pos === 'bottom' ? 0 : a.pos === 'random' ? Math.floor(Math.random() * (n + 1)) : Math.max(0, n - Math.min(2, Math.max(0, a.pos | 0)));
    S.deck.splice(at, 0, S.held); S.held = null; S.phase = 'play';
    const where = a.pos === 'bottom' ? 'at the bottom' : a.pos === 'random' ? 'at random' : ['on top', 'second from the top', 'third from the top'][Math.min(2, a.pos | 0)];
    log(`${S.names[pid]} hid the Meow Mine back in the deck.`, { [pid]: `You hid the Meow Mine ${where}.` });
    endTurn(); sync(); return;
  }
  if (S.phase !== 'play' || S.pending) return;

  if (a.t === 'draw') {
    if (S.peek && S.peek.pid === pid) S.peek = null;
    const c = S.deck.pop();
    if (c.k === 'mine') {
      const d = me.findIndex(x => x.k === 'defuse');
      if (d < 0) { S.discard.push(c); S.phase = 'over'; S.winner = opp; log(`💥 ${S.names[pid]} drew the Meow Mine. ${S.names[opp]} wins!`); sync(); return; }
      S.discard.push(me.splice(d, 1)[0]); S.held = c; S.phase = 'hide';
      log(`💣 ${S.names[pid]} drew the Meow Mine and saved it with a Yarn Ball!`); sync(); return;
    }
    me.push(c); log(`${S.names[pid]} drew a card.`, { [pid]: `You drew ${label(c.k)}.` });
    endTurn(); sync(); return;
  }

  if (a.t === 'play') {
    const ids = Array.isArray(a.ids) ? a.ids : []; const cs = ids.map(id => me.find(c => c.id === id));
    if (!cs.length || cs.some(c => !c) || new Set(ids).size !== ids.length) return;
    let kind;
    if (cs.length === 1) { kind = cs[0].k; if (['mine', 'defuse', 'hiss'].includes(kind) || CARDS[kind].cat) return; }
    else if (cs.length === 2 && CARDS[cs[0].k].cat && cs[0].k === cs[1].k) kind = 'pair';
    else return;
    if ((kind === 'pair' || kind === 'beg') && !S.hands[opp].length) return;
    cs.forEach(c => { me.splice(me.indexOf(c), 1); S.discard.push(c); });
    if (S.peek && S.peek.pid === pid) S.peek = null;
    S.pending = { by: pid, kind, cards: cs.map(c => c.k), hiss: 0, responder: opp, deadline: Date.now() + WIN };
    log(`${S.names[pid]} played ${kind === 'pair' ? 'a pair of ' + label(cs[0].k) : label(kind)}.`);
    arm(); sync();
  }
}

function resolve() {
  const P = S && S.pending; if (!P) return;
  S.pending = null; const pid = P.by, opp = 1 - pid;
  const what = P.kind === 'pair' ? 'The cat pair' : CARDS[P.kind].n;
  if (P.hiss % 2) { log(`${what} was cancelled.`); sync(); return; }
  switch (P.kind) {
    case 'nap': log(`${S.names[pid]} took a nap and skipped drawing.`); endTurn(); break;
    case 'pounce': { const left = S.turns > 1 ? S.turns - 1 : 0; S.turn = opp; S.turns = left + 2; log(`${S.names[opp]} must take ${S.turns} turns.`); break; }
    case 'shuffle': shuffle(S.deck); S.peek = null; log('The deck was shuffled.'); break;
    case 'peek': S.peek = { pid, cards: S.deck.slice(-3).reverse().map(c => c.k) }; log(`${S.names[pid]} peeked at the top 3 cards.`); break;
    case 'beg': case 'pair': steal(pid); break;
  }
  sync();
}

function view(pid) {
  const P = S.pending;
  return {
    you: pid, names: S.names, hand: S.hands[pid], opp: S.hands[1 - pid].length, deck: S.deck.length,
    top: S.discard.length ? S.discard[S.discard.length - 1].k : null, turn: S.turn, turns: S.turns, phase: S.phase, winner: S.winner,
    pending: P && { by: P.by, kind: P.kind, cards: P.cards, hiss: P.hiss, responder: P.responder, ms: P.deadline - Date.now() },
    peek: S.peek && S.peek.pid === pid ? S.peek.cards : null,
    log: S.log.slice(-14).map(l => (l.p && l.p[pid] != null) ? l.p[pid] : l.t),
  };
}
function sync() {
  render(view(0));
  if (conn && conn.open) conn.send({ t: 'state', v: view(1) });
}

/* ------------------------------------------------------------------ networking */
let peer = null, conn = null, role = null, myName = 'Player';
const send = a => { if (role === 'host') act(0, a); else if (conn && conn.open) conn.send({ t: 'act', a }); };

function show(id) { ['sLobby', 'sWait', 'sGame'].forEach(s => { $('#' + s).hidden = s !== id; }); }
function lobbyMsg(t, err) { const m = $('#lobbyMsg'); m.textContent = t; m.classList.toggle('err', !!err); }
function reset() { try { conn && conn.close(); peer && peer.destroy(); } catch (e) {} peer = conn = null; S = null; clearTimeout(timer); }

function host(id, asNguyen) {
  reset(); role = 'host';
  lobbyMsg('Connecting…');
  peer = new Peer(id, { debug: 1 });
  peer.on('open', pid => {
    const url = location.origin + '/play/?room=' + encodeURIComponent(pid.slice(PREFIX.length));
    $('#invite').value = asNguyen ? location.origin + '/play/?with=nguyen' : url;
    $('#waitTitle').textContent = asNguyen ? 'You are online' : 'Room ready';
    $('#waitSub').textContent = asNguyen ? 'Visitors who press "Play with me" on your homepage will join this game. Keep this tab open.' : 'Send this link to a friend. The game starts as soon as they open it.';
    $('#shareBtn').hidden = !navigator.share;
    waitMsg(asNguyen ? 'Waiting for a visitor' : 'Waiting for your friend');
    show('sWait');
  });
  peer.on('connection', c => {
    if (conn && conn.open) { c.on('open', () => { c.send({ t: 'busy' }); setTimeout(() => c.close(), 400); }); return; }
    conn = c;
    c.on('data', d => {
      if (!d || c !== conn) return;
      if (d.t === 'join') { newGame([myName, clean(d.name)], Math.random() < .5 ? 0 : 1); show('sGame'); sync(); }
      else if (d.t === 'act') act(1, d.a);
    });
    c.on('close', () => { if (c !== conn) return; conn = null; S = null; clearTimeout(timer); waitMsg('Your opponent left. Waiting for someone new'); show('sWait'); });
  });
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
  peer.on('error', e => {
    if (e.type === 'unavailable-id') { show('sLobby'); lobbyMsg(asNguyen ? 'Another tab is already online as Nguyen.' : 'That room code is taken. Try again.', true); reset(); }
    else if (e.type !== 'peer-unavailable') { lobbyMsg('Connection problem: ' + e.type + '. Try again.', true); }
  });
}
function waitMsg(t) { $('#waitMsg').innerHTML = `<span class="dots">${t}</span>`; }

function join(id, failText) {
  reset(); role = 'guest';
  lobbyMsg('Connecting…');
  peer = new Peer({ debug: 1 });
  const fail = t => { reset(); show('sLobby'); lobbyMsg(t || failText, true); buildLobby(); };
  let to = setTimeout(() => fail(), 15000);
  peer.on('open', () => {
    conn = peer.connect(id, { reliable: true });
    conn.on('open', () => { conn.send({ t: 'join', name: myName }); });
    conn.on('data', d => {
      if (!d) return;
      if (d.t === 'busy') { clearTimeout(to); fail('That game is full right now. Try again later or create your own room.'); }
      else if (d.t === 'state') { clearTimeout(to); show('sGame'); render(d.v); }
    });
    conn.on('close', () => { if (role !== 'guest') return; reset(); show('sLobby'); lobbyMsg('The game ended because the other player left.', true); buildLobby(); });
  });
  peer.on('error', e => { clearTimeout(to); fail(e.type === 'peer-unavailable' ? failText : 'Connection problem: ' + e.type + '. Try again.'); });
}

/* ------------------------------------------------------------------ rendering */
let V = null, sel = [], pendUntil = 0;
const cardEl = (k, cls = '') => { const d = document.createElement('div'); d.className = `card k-${k} ${cls}`; d.innerHTML = `<span class="e" aria-hidden="true">${CARDS[k].e}</span><span class="n">${CARDS[k].n}</span>`; d.title = CARDS[k].d; return d; };

function render(v, fresh = true) {
  V = v; const me = v.you, opp = 1 - me, mine = v.turn === me;
  if (fresh) pendUntil = v.pending ? Date.now() + v.pending.ms : 0;
  $('#meName').textContent = v.names[me] + ' (you)'; $('#oppName').textContent = v.names[opp];
  const live = v.phase !== 'over';
  $('#meTurn').hidden = !(live && mine); $('#oppTurn').hidden = !(live && !mine);
  $('#meTurn').textContent = v.turns > 1 && mine ? `your turn ×${v.turns}` : 'your turn';
  $('#oppTurn').textContent = v.turns > 1 && !mine ? `their turn ×${v.turns}` : 'their turn';
  $('#oppHand').innerHTML = '<div class="back">🐾</div>'.repeat(v.opp);
  $('#deckN').textContent = v.deck;
  const canAct = live && mine && v.phase === 'play' && !v.pending;
  $('#deck').disabled = !canAct; $('#deck').classList.toggle('go', canAct);
  $('#discard').innerHTML = ''; if (v.top) $('#discard').appendChild(cardEl(v.top));

  let st = '';
  if (v.phase === 'over') st = '';
  else if (v.pending) st = '';
  else if (v.phase === 'hide') st = mine ? '' : `${v.names[opp]} is hiding the Meow Mine…`;
  else st = mine ? 'Play cards, then draw one to end your turn.' : `${v.names[opp]} is playing…`;
  $('#status').textContent = st;

  $('#hide').hidden = !(v.phase === 'hide' && mine);
  $('#over').hidden = v.phase !== 'over';
  if (v.phase === 'over') $('#overTitle').textContent = v.winner === me ? '🎉 You win!' : `💥 Boom. ${v.names[opp]} wins.`;

  const pk = $('#peek'); pk.hidden = !v.peek;
  if (v.peek) { pk.innerHTML = '<b>Top of the deck</b> (first card drawn on the left)<div class="row"></div>'; v.peek.forEach(k => pk.querySelector('.row').appendChild(cardEl(k, 'sm'))); }

  const ids = new Set(v.hand.map(c => c.id)); sel = sel.filter(id => ids.has(id));
  const h = $('#hand'); h.innerHTML = '';
  v.hand.slice().sort((a, b) => order(a.k) - order(b.k)).forEach(c => {
    const el = cardEl(c.k, sel.includes(c.id) ? 'sel' : ''); el.tabIndex = 0; el.setAttribute('role', 'button');
    el.onclick = () => pick(c); el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(c); } };
    h.appendChild(el);
  });
  updatePlay();
  drawPending();
  const lg = $('#log'); lg.innerHTML = v.log.map(t => `<li>${t.replace(/</g, '&lt;')}</li>`).join(''); lg.scrollTop = lg.scrollHeight;
}
const ORD = ['defuse', 'hiss', 'nap', 'pounce', 'peek', 'shuffle', 'beg', 'c1', 'c2', 'c3', 'c4', 'c5', 'mine'];
const order = k => ORD.indexOf(k);

function pick(c) {
  if (sel.includes(c.id)) sel = sel.filter(x => x !== c.id);
  else if (CARDS[c.k].cat && sel.length === 1 && V.hand.find(x => x.id === sel[0])?.k === c.k) sel.push(c.id);
  else sel = [c.id];
  $('#desc').innerHTML = `<b>${label(c.k)}</b>: ${CARDS[c.k].d}`;
  render(V, false);
}
function playable() {
  if (!V || V.phase !== 'play' || V.pending || V.turn !== V.you || !sel.length) return false;
  const cs = sel.map(id => V.hand.find(c => c.id === id));
  if (cs.length === 1) { const k = cs[0].k; if (['mine', 'defuse', 'hiss'].includes(k) || CARDS[k].cat) return false; return k !== 'beg' || V.opp > 0; }
  return cs.length === 2 && cs[0].k === cs[1].k && CARDS[cs[0].k].cat && V.opp > 0;
}
function updatePlay() {
  const b = $('#playBtn'); b.disabled = !playable();
  const cs = sel.map(id => V.hand.find(c => c.id === id));
  b.textContent = cs.length === 2 ? 'Play pair' : cs.length === 1 && CARDS[cs[0].k].cat ? 'Pick a matching cat' : 'Play';
}
function drawPending() {
  const box = $('#pending'), v = V;
  if (!v || !v.pending) { box.hidden = true; return; }
  const P = v.pending, me = v.you, left = Math.max(0, pendUntil - Date.now());
  const who = P.by === me ? 'You' : v.names[P.by];
  const what = P.kind === 'pair' ? 'a cat pair' : label(P.kind);
  const hissNote = P.hiss ? ` · hissed ${P.hiss}×` : '';
  const canHiss = P.responder === me && v.hand.some(c => c.k === 'hiss');
  box.hidden = false;
  box.innerHTML = `<span>${who} played ${what}${hissNote}</span><span class="t">${(left / 1000).toFixed(1)}s</span>` +
    (P.responder === me ? (canHiss ? '<button class="btn" id="hissBtn">🙅 Hiss!</button>' : '<span class="badge">no Hiss card</span>') : `<span class="badge">waiting for ${v.names[P.responder]}</span>`);
  const hb = $('#hissBtn'); if (hb) hb.onclick = () => { hb.disabled = true; send({ t: 'hiss' }); };
}
setInterval(() => { if (V && V.pending) { const t = $('#pending .t'); if (t) t.textContent = (Math.max(0, pendUntil - Date.now()) / 1000).toFixed(1) + 's'; } }, 100);

$('#playBtn').onclick = () => { if (!playable()) return; send({ t: 'play', ids: sel.slice() }); sel = []; $('#desc').textContent = 'Tap a card to see what it does.'; };
$('#deck').onclick = () => send({ t: 'draw' });
document.querySelectorAll('#hide [data-pos]').forEach(b => b.onclick = () => { const p = b.dataset.pos; send({ t: 'hide', pos: /^\d$/.test(p) ? +p : p }); });
$('#againBtn').onclick = () => send({ t: 'again' });
$('#copyBtn').onclick = async () => { const i = $('#invite'); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } $('#copyBtn').textContent = 'Copied!'; setTimeout(() => $('#copyBtn').textContent = 'Copy link', 1500); };
$('#shareBtn').onclick = () => navigator.share({ title: 'Meow Mines', text: `${myName} invites you to a game of Meow Mines`, url: $('#invite').value }).catch(() => {});

/* rules dialog */
$('#ruleList').innerHTML = ['mine', 'defuse', 'nap', 'pounce', 'shuffle', 'peek', 'beg', 'hiss', 'c1'].map(k => `<li><b>${label(k)}</b>${k === 'c1' ? ' (and the other cats)' : ''}: ${CARDS[k].d}</li>`).join('');
$('#rulesBtn').onclick = () => $('#rules').showModal();

/* ------------------------------------------------------------------ lobby */
const q = new URLSearchParams(location.search);
try { $('#name').value = localStorage.getItem('mm-name') || ''; } catch (e) {}
function readName() { myName = clean($('#name').value); try { localStorage.setItem('mm-name', myName); } catch (e) {} }
function buildLobby() {
  const b = $('#lobbyBtns'); b.innerHTML = '';
  const add = (t, cls, fn) => { const x = document.createElement('button'); x.className = 'btn ' + cls; x.type = 'button'; x.textContent = t; x.onclick = () => { readName(); fn(); }; b.appendChild(x); };
  const room = (q.get('room') || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
  if (room) add('Join the game', 'big', () => join(PREFIX + room, 'That room is closed. Ask your friend for a new link, or create your own room.'));
  if (q.get('with') === 'nguyen') add('Play with Nguyen', 'big', () => join(NGUYEN, "Nguyen isn't online right now. Create a room and send the link to a friend instead."));
  if (q.get('host') === 'nguyen') add('Go online as Nguyen', 'big', () => host(NGUYEN, true));
  add('Create a room', room || q.get('with') ? 'ghost' : 'big', () => host(PREFIX + Math.random().toString(36).slice(2, 10), false));
}
buildLobby();
if (typeof Peer === 'undefined') lobbyMsg('Could not load the connection library. Check your internet and reload.', true);
})();
