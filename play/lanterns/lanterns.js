/* Lantern Lanes: a real-time lane card battle for one or two players in co-op against the computer.
   Peer to peer (PeerJS / WebRTC, with the MQTT and relay fallbacks of /play/mqnet.js and /play/relay.js).
   The host runs the whole battle and sends snapshots about 15 times a second. The guest sends its card plays
   and shows each one at once (a see-through critter where it will land, the energy spent, the next card in
   its hand), then draws everything else from the snapshots. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const PREFIX = 'lanternlanes-v1-', CODE_AB = 'abcdefghjkmnpqrstuvwxyz23456789';
const PEER_OPTS = { debug: 0, relayMs: 3000, config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] } };
const BUILD = 69;
const TAU = Math.PI * 2, SEND_MS = 66;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const r2 = v => Math.round(v * 100) / 100;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';
const backlog = c => { try { const x = c && (c.cur || c), dc = x && (x.dc || x.dataChannel); return (dc && dc.bufferedAmount || 0) + (x && x.bufferSize ? x.bufferSize * 4000 : 0); } catch (e) { return 0; } };
const sendMs = () => conn && conn.relay ? 120 : SEND_MS;

/* ------------------------------------------------------------------ the field (in tiles) */
const FW = 18, FH = 30, RIVER0 = 14, RIVER1 = 16, BRW = 1.15;
// most fields have two bridges; some stages have a third one in the middle, only one, four, a frozen stream or a dry bed
const BOARDS = { '': [3.5, 14.5], mid: [3.5, 9, 14.5], lone: [9], icy: [3.5, 14.5], dry: [3.5, 14.5], four: [2.3, 6.9, 11.1, 15.7] }, boardOf = ru => ['mid', 'lone', 'icy', 'dry', 'four'].find(k => ru.includes(k)) || '';
let board = '', BR = BOARDS[''], bare = '';    // bare: a field without small lanterns, 'dash' (a run for the line) or 'vault' (one treasure chest a side)
const bareOf = ru => ru.includes('dash') ? 'dash' : ru.includes('vault') ? 'vault' : '', setBoard = ru => { board = boardOf(ru); BR = BOARDS[board]; bare = bareOf(ru); }, brAt = x => BR.reduce((a, b) => Math.abs(x - b) < Math.abs(x - a) ? b : a);
const MATCH = 180, DOUBLE_AT = 60, TRIPLE_AT = -120, OT = 60, EMAX = 10, EREGEN = 2.4;    // seconds per point of energy, for both sides: quicker since decks hold ten cards
// the bottom half belongs to the players (team 0, owners 0 and 1), the top half to the computer (team 1, owner 2)
const TWD = { side: { hp: 2400, dmg: 72, hit: .8, rng: 7.5, r: 1.4 }, main: { hp: 4000, dmg: 95, hit: 1, rng: 7.2, r: 1.85 } };

/* ------------------------------------------------------------------ cards */
// c cost · n how many · hp · dmg per hit · hit seconds between hits · rng reach (tiles, edge to edge) · spd tiles/s · r body radius
// air flies · hitsAir can hit flyers · bt only goes for lanterns and buildings · splash radius · proj what it throws
const CARDS = {
  guard: { c: 3, kind: 'unit', n: 1, hp: 1150, dmg: 105, hit: 1.2, rng: .5, spd: 1, r: .5 },
  sling:  { c: 3, kind: 'unit', n: 2, hp: 270, dmg: 70, hit: 1.1, rng: 5, spd: 1, r: .38, hitsAir: true, proj: 'stone', pv: 9 },
  raptors:   { c: 2, kind: 'unit', n: 5, hp: 80, dmg: 48, hit: 1, rng: .35, spd: 1.55, r: .27 },
  drakes:  { c: 3, kind: 'unit', n: 4, hp: 105, dmg: 52, hit: 1, rng: .45, spd: 1.6, r: .3, air: true, hitsAir: true },
  trike:  { c: 5, kind: 'unit', n: 1, hp: 3200, dmg: 190, hit: 1.5, rng: .5, spd: .62, r: .72, bt: true },
  potter:   { c: 4, kind: 'unit', n: 1, hp: 620, dmg: 115, hit: 1.6, rng: 5.2, spd: .9, r: .5, splash: 1.3, proj: 'mortar', pv: 6 },
  dragon:    { c: 4, kind: 'unit', n: 1, hp: 540, dmg: 95, hit: 1.3, rng: 4, spd: 1.15, r: .5, air: true, hitsAir: true, proj: 'flame', pv: 10, splash: 1.1 },
  blade: { c: 4, kind: 'unit', n: 1, hp: 980, dmg: 270, hit: 1.6, rng: .7, spd: 1.2, r: .5 },
  hut:   { c: 4, kind: 'bld', n: 1, hp: 1100, dmg: 72, hit: .9, rng: 6, r: .9, life: 35, hitsAir: true, proj: 'arrow', pv: 11 },
  fire:  { c: 4, kind: 'spell', rad: 2.8, dmg: 330, delay: .9, kb: 1.1 },
  cracker:    { c: 2, kind: 'spell', rad: 2.2, dmg: 170, stun: .7, delay: .15 },
  giant:  { c: 6, kind: 'unit', n: 1, hp: 3600, dmg: 210, hit: 1.8, rng: .6, spd: .6, r: .85, splash: 1.4 },
  rider:  { c: 4, kind: 'unit', n: 1, hp: 1100, dmg: 210, hit: 1.5, rng: .5, spd: 2, r: .55, bt: true },
  ptero:  { c: 5, kind: 'unit', n: 1, hp: 1300, dmg: 320, hit: 2.2, rng: .2, spd: 1.1, r: .55, air: true, bt: true, splash: 1.1 },
  nest:   { c: 4, kind: 'bld', n: 1, hp: 1000, r: .9, life: 40, spawn: 'raptors', every: 4, burst: 2 },
  mage:   { c: 3, kind: 'unit', n: 1, hp: 520, dmg: 85, hit: 1.7, rng: 5, spd: 1, r: .45, hitsAir: true, proj: 'ice', pv: 9, slow: 2, splash: 1.2, chill: 2.2 },
  hunter: { c: 4, kind: 'unit', n: 1, hp: 420, dmg: 125, hit: 1.5, rng: 7, spd: 1, r: .42, hitsAir: true, proj: 'dart', pv: 14 },
  healer: { c: 4, kind: 'unit', n: 1, hp: 900, dmg: 0, hit: 1, rng: 5.5, spd: 1.25, r: .45, heal: 55, healP: .02, healT: .5, hr: 5.5, trail: 2.8, bsh: 250, bshP: .2, bshT: 6, bshE: 10 },
  assassin: { c: 3, kind: 'unit', n: 1, hp: 750, dmg: 210, hit: .9, rng: .4, spd: 2.2, r: .4 },
  trex:   { c: 7, kind: 'unit', n: 1, hp: 4200, dmg: 340, hit: 1.7, rng: .7, spd: .9, r: .95 },
  elder:  { c: 7, kind: 'unit', n: 1, hp: 2600, dmg: 170, hit: 1.8, rng: 3, spd: .8, r: .9, air: true, hitsAir: true, splash: 1.2, proj: 'flame', pv: 8, wind: .7 },
  catapult: { c: 4, kind: 'bld', n: 1, hp: 1300, dmg: 170, hit: 3.2, rng: 10.5, r: .95, life: 30, splash: 1.3, proj: 'boulder', pv: 7, wind: .8, minR: 2.5 },
  freeze: { c: 4, kind: 'spell', rad: 2.5, dmg: 90, stun: 3, delay: .2 },
  meteor: { c: 4, kind: 'spell', rad: 2, dmg: 620, delay: 1.3 },
  lancer: { c: 5, kind: 'unit', n: 1, hp: 1250, dmg: 240, hit: 1.4, rng: .6, spd: 1.15, r: .6, charge: 2.5 },
  ankylo: { c: 5, kind: 'unit', n: 1, hp: 2300, dmg: 150, hit: 1.5, rng: .6, spd: .75, r: .8, armor: .3, splash: 1.2 },
  sapper: { c: 2, kind: 'unit', n: 2, hp: 230, dmg: 280, hit: .5, rng: .3, spd: 1.8, r: .33, bt: true, boom: true, splash: 1.3 },
  drummer: { c: 3, kind: 'unit', n: 1, hp: 650, dmg: 60, hit: 1, rng: .5, spd: 1, r: .45, aura: 3.5 },
  paladin: { c: 4, kind: 'unit', n: 1, hp: 1350, dmg: 150, hit: 1.2, rng: .5, spd: 1, r: .5, armor: .3 },
  firebirds: { c: 4, kind: 'unit', n: 3, hp: 190, dmg: 56, hit: 1, rng: 2.6, spd: 1.5, r: .32, air: true, hitsAir: true, proj: 'spark', pv: 10, splash: .7 },
  mother: { c: 6, kind: 'unit', n: 1, hp: 2600, dmg: 190, hit: 1.4, rng: .6, spd: .85, r: .85, onDeath: 'raptors', burst: 3 },
  spears: { c: 3, kind: 'unit', n: 3, hp: 330, dmg: 85, hit: 1.2, rng: 1.2, spd: 1.05, r: .36 },
  wall: { c: 2, kind: 'bld', n: 1, hp: 1500, r: .85, life: 25 },
  cannon: { c: 3, kind: 'bld', n: 1, hp: 800, dmg: 130, hit: 1, rng: 5.5, r: .8, life: 30, proj: 'ball', pv: 12 },
  thunder: { c: 6, kind: 'spell', rad: 3.2, dmg: 560, bolts: 3, stun: .5, delay: .5 },
  spring: { c: 3, kind: 'spell', rad: 3, heal: 450, delay: .3 },
  pouncer: { c: 3, kind: 'unit', n: 1, hp: 720, dmg: 150, hit: 1, rng: .45, spd: 1.5, r: .45, leap: 3.5, lm: 2, dodge: true },
  bats: { c: 2, kind: 'unit', n: 4, hp: 78, dmg: 45, hit: .9, rng: .35, spd: 1.9, r: .26, air: true, hitsAir: true, drain: .6 },
  shaman: { c: 5, kind: 'unit', n: 1, hp: 660, dmg: 150, hit: 1.8, rng: 5, spd: 1, r: .45, hitsAir: true, proj: 'zap', pv: 18, chain: 3, wind: .6, zap: .4 },
  forge: { c: 5, kind: 'bld', n: 1, hp: 1300, dmg: 40, hit: .4, rng: 6, r: .9, life: 32, hitsAir: true, ramp: 1 },
  turtle: { c: 4, kind: 'unit', n: 1, hp: 1550, dmg: 95, hit: 1.4, rng: .5, spd: .7, r: .65, deathBoom: 380, dbR: 2 },
  balloon: { c: 5, kind: 'unit', n: 1, hp: 1100, dmg: 520, hit: 2.6, rng: .1, spd: 1, r: .6, air: true, bt: true, splash: 1, deathBoom: 220, dbR: 1.6 },
  golem: { c: 8, kind: 'unit', n: 1, hp: 4600, dmg: 260, hit: 2, rng: .6, spd: .55, r: 1, bt: true, onDeath: 'pebble', burst: 2, deathBoom: 200, dbR: 2 },
  pebble: { c: 2, kind: 'unit', n: 1, hp: 900, dmg: 90, hit: 1.6, rng: .5, spd: .7, r: .55, bt: true, hide: true },
  mole: { c: 3, kind: 'unit', n: 1, hp: 1000, dmg: 160, hit: 1.2, rng: .5, spd: 1.1, r: .5, any: true, twMul: .35 },
  geckos: { c: 1, kind: 'unit', n: 3, hp: 70, dmg: 60, hit: 1, rng: .3, spd: 1.6, r: .24 },
  arrows: { c: 3, kind: 'spell', rad: 3.8, dmg: 210, delay: .8 },
  mud: { c: 2, kind: 'spell', rad: 3, dmg: 40, slowT: 5, delay: .2 },
  rage: { c: 2, kind: 'spell', rad: 3.5, hasteT: 6, dur: 6, delay: .35, steady: 1 },
  crypt: { c: 3, kind: 'bld', n: 1, hp: 750, r: .85, life: 40, spawn: 'skel', every: 3, sn: 1, burst: 4 },
  lair: { c: 5, kind: 'bld', n: 1, hp: 1100, r: .95, life: 45, spawn: 'drakes', every: 6, sn: 2, burst: 2 },
  slingtower: { c: 4, kind: 'bld', n: 1, hp: 1000, r: .85, life: 45, spawn: 'sling', every: 6, sn: 1, burst: 1 },
  caller: { c: 6, kind: 'unit', n: 1, hp: 1000, dmg: 110, hit: 1.4, rng: 4.5, spd: .9, r: .5, hitsAir: true, proj: 'flame', pv: 10, splash: 1, summon: 'drakes', sEvery: 7, sN: 2 },
  boneking: { c: 7, kind: 'unit', n: 1, hp: 2800, dmg: 200, hit: 1.5, rng: .6, spd: .8, r: .75, splash: 1.1, summon: 'skel', sEvery: 5, sN: 4, onDeath: 'skel', burst: 6 },
  reinforce: { c: 4, kind: 'spell', rad: 1.2, delay: .9, drop: 'recruit', dn: 4 },
  batcave: { c: 3, kind: 'bld', n: 1, hp: 700, r: .85, life: 36, spawn: 'bats', every: 5, sn: 2, burst: 3 },
  tigerden: { c: 5, kind: 'bld', n: 1, hp: 1100, r: .95, life: 42, spawn: 'pouncer', every: 9, sn: 1, burst: 1 },
  knighthall: { c: 6, kind: 'bld', n: 1, hp: 1500, r: 1, life: 46, spawn: 'guard', every: 9, sn: 1, burst: 1 },
  general: { c: 6, kind: 'unit', n: 1, hp: 1500, dmg: 150, hit: 1.2, rng: .6, spd: 1, r: .55, aura: 3.5, summon: 'recruit', sEvery: 7, sN: 2 },
  brachio: { c: 6, kind: 'unit', n: 1, hp: 3000, dmg: 140, hit: 1.6, rng: .7, spd: .65, r: 1, bt: true, onDeath: 'sling', burst: 2 },
  impstorm: { c: 4, kind: 'spell', rad: 2.6, delay: .6, dur: 6, zone: 'imp', zEvery: .7 },
  workshop: { c: 6, kind: 'bld', n: 1, hp: 1250, r: .95, life: 42, spawn: 'stoneguard', every: 10, sn: 1, burst: 1 },
  barracks: { c: 5, kind: 'bld', n: 1, hp: 1450, r: .95, life: 60, spawn: 'recruit', every: 6, sn: 2, burst: 2 },
  portal: { c: 4, kind: 'bld', n: 1, hp: 1000, r: .85, life: 52, spawn: 'imp', every: 3.5, sn: 1, burst: 2 },
  hive: { c: 4, kind: 'bld', n: 1, hp: 800, r: .7, life: 38, spawn: 'wasp', every: 4.5, sn: 2 },
  witch: { c: 5, kind: 'unit', n: 1, hp: 840, dmg: 90, hit: 1.2, rng: 5, spd: 1, r: .45, hitsAir: true, proj: 'hex', pv: 10, splash: 1.6, summon: 'skel', sEvery: 6, sN: 3 },
  herder: { c: 4, kind: 'unit', n: 1, hp: 900, dmg: 80, hit: 1.2, rng: .5, spd: 1, r: .45, summon: 'raptors', sEvery: 6, sN: 2, onDeath: 'raptors', burst: 2 },
  pump: { c: 6, kind: 'bld', n: 1, hp: 1100, r: .8, life: 100, pump: 7.5 },
  graves: { c: 5, kind: 'spell', rad: 2.8, delay: .8, dur: 10, zone: 'skel', zEvery: .5 },
  poison: { c: 4, kind: 'spell', rad: 3, delay: .5, dur: 8, dps: 70, zslow: true },
  tornado: { c: 3, kind: 'spell', rad: 3, delay: .3, dur: 2.2, dps: 45, pull: 3 },
  barrel: { c: 3, kind: 'spell', rad: .9, delay: 1.1, drop: 'raider', dn: 3 },
  warlord: { c: 7, kind: 'unit', n: 1, hp: 3300, dmg: 230, hit: 1.6, rng: .6, spd: 1, r: .75, splash: 1.3, leap: 4.5, land: 320, kb: 1 },
  ghost: { c: 3, kind: 'unit', n: 1, hp: 900, dmg: 210, hit: 1.8, rng: .5, spd: 1.3, r: .45, ghost: true, splash: 1 },
  magma: { c: 7, kind: 'unit', n: 1, hp: 3200, dmg: 45, hit: 1.3, rng: 1.5, spd: .9, r: .9, air: true, bt: true, onDeath: 'ember', burst: 6 },
  cart: { c: 6, kind: 'unit', n: 1, hp: 1700, dmg: 1200, hit: 3.5, rng: 6, spd: 1, r: .7, splash: 2.3, proj: 'shell', pv: 13, wind: 1.4, kb: 1.2 },
  maiden: { c: 3, kind: 'unit', n: 1, hp: 270, dmg: 150, hit: 3, rng: 9, spd: 1, r: .42, hitsAir: true, proj: 'farrow', pv: 10, splash: 1.8 },
  twin: { c: 3, kind: 'spell', rad: 3, delay: .35, twin: true },
  roll: { c: 2, kind: 'spell', rad: 1.7, dmg: 280, delay: .3, dur: 2, roll: 5.2, own: true, kb: .9 },
  sundrake: { c: 4, kind: 'unit', n: 1, hp: 1250, dmg: 22, hit: .4, rng: 3.5, spd: 1, r: .6, air: true, hitsAir: true, ramp: 1 },
  countess: { c: 4, kind: 'unit', n: 1, hp: 900, dmg: 280, hit: 1.4, rng: .9, spd: 1, r: .5, summon: 'bats', sEvery: 5.5, sN: 2, onDeath: 'bats', burst: 1 },
  piercer: { c: 4, kind: 'unit', n: 1, hp: 560, dmg: 115, hit: 1.1, rng: 6.5, spd: 1, r: .42, hitsAir: true, pierce: 10, haze: 1, drain: .3 },
  angler: { c: 3, kind: 'unit', n: 1, hp: 1100, dmg: 190, hit: 1.3, rng: .7, spd: 1, r: .48, hook: 6.5, hkS: 1.3 },
  toadmum: { c: 4, kind: 'unit', n: 1, hp: 600, dmg: 105, hit: 1.2, rng: 5, spd: 1, r: .46, hitsAir: true, proj: 'curse', pv: 11, splash: 1.2, curse: 5 },
  everbird: { c: 4, kind: 'unit', n: 1, hp: 1100, dmg: 185, hit: 1, rng: 1.3, spd: 1.5, r: .55, air: true, hitsAir: true, deathBoom: 170, dbR: 1.8, onDeath: 'egg', burst: 1 },
  logger: { c: 4, kind: 'unit', n: 1, hp: 1300, dmg: 200, hit: .8, rng: .5, spd: 1.8, r: .48, deathCast: 'rage' },
  ironhorse: { c: 6, kind: 'unit', n: 1, hp: 3000, dmg: 290, hit: 1.1, rng: 1, spd: 1.4, r: .75, splash: 1.5, grow: 1, haze: 1 },
  drumgiant: { c: 7, kind: 'unit', n: 1, hp: 3500, dmg: 180, hit: 2, rng: .6, spd: .6, r: .95, bt: true, shock: 115, shR: 3, shS: .5 },
  hydra: { c: 6, kind: 'unit', n: 1, hp: 2300, dmg: 105, hit: 1.4, rng: 4, spd: .8, r: .85, hitsAir: true, proj: 'flame', pv: 10, multi: 3 },
  elephant: { c: 7, kind: 'unit', n: 1, hp: 3300, dmg: 230, hit: 1.6, rng: .7, spd: .75, r: .95, splash: 1.3, onDeath: 'warlady', burst: 1 },
  foxlady: { c: 5, kind: 'unit', n: 1, hp: 640, dmg: 125, hit: 1.4, rng: 5, spd: 1, r: .45, hitsAir: true, proj: 'orb', pv: 11, charm: .3 },
  puppeteer: { c: 5, kind: 'unit', n: 1, hp: 850, dmg: 80, hit: 1.3, rng: 4, spd: .9, r: .48, hitsAir: true, proj: 'ice', pv: 10, splash: .9, summon: 'puppet', sEvery: 5.6, sN: 2, onDeath: 'puppet', burst: 3 },
  boxer: { c: 4, kind: 'unit', n: 1, hp: 1250, dmg: 95, hit: .75, rng: .5, spd: 1.2, r: .46, combo: 3, cbM: 3 },
  serpent: { c: 4, kind: 'unit', n: 1, hp: 1400, dmg: 175, hit: 1.2, rng: .6, spd: 1.45, r: .55, swim: true },
  stego: { c: 5, kind: 'unit', n: 1, hp: 1900, dmg: 115, hit: 1.4, rng: .6, spd: .9, r: .75, splash: 2, around: true },
  ramhead: { c: 4, kind: 'unit', n: 1, hp: 1350, dmg: 150, hit: 1.3, rng: .5, spd: 1.15, r: .55, charge: 2.2, chStun: 1 },
  rattan: { c: 3, kind: 'unit', n: 3, hp: 170, dmg: 90, hit: 1.1, rng: .5, spd: 1.1, r: .36, sh: 230 },
  kiteboy: { c: 3, kind: 'unit', n: 1, hp: 430, dmg: 85, hit: 1.6, rng: 4, spd: 1.2, r: .42, air: true, hitsAir: true, proj: 'zap', pv: 16, multi: 2, zap: .4 },
  snowman: { c: 2, kind: 'unit', n: 1, hp: 820, dmg: 60, hit: 1.8, rng: .5, spd: 1, r: .48, bt: true, frost: 2.3 },
  kiln: { c: 5, kind: 'bld', n: 1, hp: 1250, r: .95, life: 48, spawn: 'clay', every: 6.5, sn: 1, burst: 2 },
  bigbow: { c: 3, kind: 'bld', n: 1, hp: 1500, dmg: 27, hit: .3, rng: 11, r: .95, life: 32, hitsAir: true, proj: 'tarrow', pv: 16, two: 2, hop: 5, hopR: 3.5, hopM: .8, nth: 3, nthP: .04, nthR: 1.2 },
  quake: { c: 3, kind: 'spell', rad: 3.2, delay: .4, dur: 3, dps: 85, zslow: true, gnd: true, bldM: 3.5 },
  ward: { c: 3, kind: 'spell', rad: 3.2, delay: .25, ward: 600, wardP: .25, steady: 1 },
  smoke: { c: 2, kind: 'spell', rad: 3, delay: .2, dur: 4, veil: 4, veilM: 2, blind: 4 },
  fanboy: { c: 3, kind: 'unit', n: 1, hp: 640, dmg: 85, hit: 1.6, rng: 4.2, spd: 1.1, r: .42, hitsAir: true, proj: 'gust', pv: 10, splash: 1.2, wind0: 1.8, wpush: .8, clear: 6 },
  // sprites, folk heroes and a few tricks
  icespirit: { c: 1, kind: 'unit', n: 1, hp: 210, dmg: 90, hit: .5, rng: .4, spd: 1.8, r: .3, hitsAir: true, boom: true, splash: 1.5, boomStun: 1.2, leap: 2.5, lm: 1 },
  firespirit: { c: 1, kind: 'unit', n: 1, hp: 210, dmg: 180, hit: .5, rng: .4, spd: 1.8, r: .3, hitsAir: true, boom: true, splash: 1.8, leap: 2.5, lm: 1 },
  cannoneer: { c: 6, kind: 'unit', n: 1, hp: 2800, dmg: 250, hit: 1.8, rng: 5.5, spd: .65, r: .85, bt: true, proj: 'ball', pv: 12 },
  axeman: { c: 5, kind: 'unit', n: 1, hp: 1250, dmg: 150, hit: 2.3, rng: 4, spd: 1, r: .5, hitsAir: true, axe: 5.5, pv: 8.5 },
  monk: { c: 5, kind: 'unit', n: 1, hp: 1900, dmg: 130, hit: .9, rng: .6, spd: 1.05, r: .5, combo: 3, cbM: 2, palm: 3.5, palmE: 9, palmC: .35 },
  dasher: { c: 4, kind: 'unit', n: 1, hp: 1350, dmg: 165, hit: 1, rng: .5, spd: 1.15, r: .46, dash: 4.5, dashM: 1.4, dashE: 8 },
  archqueen: { c: 5, kind: 'unit', n: 1, hp: 1050, dmg: 190, hit: 1.2, rng: 5, spd: 1, r: .45, hitsAir: true, proj: 'dart', pv: 15, cloak: .65, ckT: 3.5, ckE: 13, ckM: 2.4 },
  spitter: { c: 4, kind: 'unit', n: 1, hp: 720, dmg: 75, hit: 1.9, rng: 5, spd: 1, r: .52, hitsAir: true, proj: 'acid', pv: 9, splash: 1.2, pool: 'acid' },
  darkrider: { c: 4, kind: 'unit', n: 1, hp: 1050, dmg: 145, hit: 1.3, rng: .7, spd: 1.1, r: .58, sh: 260, charge: 2.5, splash: 1.1 },
  zaptower: { c: 4, kind: 'bld', n: 1, hp: 950, dmg: 110, hit: 1.1, rng: 5.5, r: .7, life: 32, hitsAir: true, proj: 'zap', pv: 18, hole: true },
  cage: { c: 4, kind: 'bld', n: 1, hp: 900, r: .85, life: 18, onDeath: 'wrestler', burst: 1 },
  tunnel: { c: 4, kind: 'bld', n: 1, hp: 1050, r: .75, life: 13, any: true, spawn: 'digger', every: 3, sn: 1, burst: 2 },
  judge: { c: 3, kind: 'spell', rad: 2.5, delay: .35, dur: 3, judge: [340, 170, 75] },
  flyby: { c: 5, kind: 'spell', rad: 1.8, dmg: 420, delay: .8, dur: 2.6, roll: 6.5, own: true, kb: 0, rollAir: true },
  mountaingod: { c: 7, kind: 'unit', n: 1, hp: 3500, dmg: 210, hit: 1.7, rng: .7, spd: .7, r: .9, splash: 1.4, rise: 7, riseD: 170, riseS: .9 },
  seagod: { c: 5, kind: 'unit', n: 1, hp: 1100, dmg: 110, hit: 1.5, rng: 5, spd: .95, r: .48, hitsAir: true, proj: 'water', pv: 10, splash: 1.1, wave: 4, swim: true },
  wrestler: { c: 4, kind: 'unit', n: 1, hp: 1250, dmg: 290, hit: 1.1, rng: .5, spd: 1.35, r: .55, hide: true },
  digger: { c: 1, kind: 'unit', n: 1, hp: 210, dmg: 80, hit: 1.1, rng: .45, spd: 1.4, r: .32, hide: true },
  rock: { c: 1, kind: 'bld', n: 1, hp: 550, r: .55, life: 6, hide: true },
  acid: { c: 1, kind: 'spell', rad: 1.5, delay: 0, dur: 3, dps: 22, zslow: true, quiet: true, hide: true },
  surge: { c: 1, kind: 'spell', rad: 2, dmg: 140, delay: .05, dur: 1.3, roll: 6, kb: 1.6, surge: 1.5, hide: true },
  // against smoke: light that nobody can hide from (lit, bright, paint: a marked fighter cannot be hidden), eyes that see through it (keen), and wind, fire and rain that get rid of it
  lampgirl: { c: 3, kind: 'unit', n: 1, hp: 500, dmg: 105, hit: 1.1, rng: 5, spd: 1.05, r: .4, hitsAir: true, proj: 'spark', pv: 11, lit: 5.5 },
  owleye: { c: 4, kind: 'unit', n: 1, hp: 520, dmg: 155, hit: 1.4, rng: 6.5, spd: 1, r: .42, hitsAir: true, proj: 'dart', pv: 16, keen: 1.6, paint: 4 },
  sniffer: { c: 4, kind: 'unit', n: 1, hp: 1300, dmg: 175, hit: 1.1, rng: .6, spd: 1.35, r: .5, charge: 2.5, keen: 1.5, nab: .8, paint: 3 },
  windlord: { c: 6, kind: 'unit', n: 1, hp: 3500, dmg: 250, hit: 1.6, rng: .8, spd: .85, r: .85, splash: 1.6, swallow: 6.5, swP: .2 },
  firejug: { c: 4, kind: 'unit', n: 1, hp: 1000, dmg: 125, hit: .9, rng: 3.5, spd: 1.05, r: .46, hitsAir: true, proj: 'flame', pv: 10, splash: 1.2, ignite: 6, igD: 300 },
  dawndrake: { c: 5, kind: 'unit', n: 1, hp: 1080, dmg: 165, hit: 1.6, rng: 3.8, spd: 1, r: .58, air: true, hitsAir: true, proj: 'orb', pv: 11, splash: 1.3, dawn: 5 },
  beacon: { c: 3, kind: 'bld', n: 1, hp: 900, dmg: 110, hit: 1.1, rng: 5.5, r: .7, life: 30, hitsAir: true, proj: 'flame', pv: 11, lit: 6.5 },
  windmill: { c: 4, kind: 'bld', n: 1, hp: 1050, r: .85, life: 30, clear: 7, blow: 4, blowR: 5, blowD: 70 },
  flare: { c: 1, kind: 'spell', rad: 3.5, dmg: 80, delay: .4, bright: 8 },
  bigwind: { c: 2, kind: 'spell', rad: 2.6, dmg: 100, delay: .2, dur: 1.2, roll: 8, own: true, kb: 1.5, rollAir: true, sweep: true },
  shower: { c: 3, kind: 'spell', rad: 3.5, delay: .3, dur: 5, dps: 42, zslow: true, dry: true },
  sunray: { c: 4, kind: 'spell', rad: 2.3, dmg: 340, delay: .7, bright: 6, glare: 1.6 },
  turnwind: { c: 2, kind: 'spell', rad: 3.5, delay: .3, steal: true, swift: 4 },
  // tricks from the card table: blows thrown back (refl, rfl), face-down traps (trap), a fallen fighter called back (recall), minds taken (mind), fighters fused into one (fuse), seals that open with every card (seals)
  mirrorknight: { c: 4, kind: 'unit', n: 1, hp: 1380, dmg: 165, hit: 1.2, rng: 1, spd: 1, r: .5, refl: .5 },
  holyguard: { c: 3, kind: 'unit', n: 1, hp: 780, dmg: 165, hit: 1.1, rng: 1, spd: 1.1, r: .44, bar: 3 },
  moonblade: { c: 4, kind: 'unit', n: 1, hp: 980, dmg: 200, hit: 1, rng: 1.1, spd: 1.35, r: .44, drain: .5, lampD: .3 },
  reaper: { c: 5, kind: 'unit', n: 1, hp: 1250, dmg: 230, hit: 1.5, rng: 1.3, spd: 1, r: .52, slay: 3 },
  spellsage: { c: 4, kind: 'unit', n: 1, hp: 720, dmg: 145, hit: 1.4, rng: 5, spd: 1, r: .42, hitsAir: true, proj: 'orb', pv: 11, splash: 1.1, prow: .2, prowN: 6 },
  trapper: { c: 4, kind: 'unit', n: 1, hp: 640, dmg: 115, hit: 1.1, rng: 5, spd: 1.05, r: .42, hitsAir: true, proj: 'dart', pv: 14, lays: 6 },
  sealstone: { c: 5, kind: 'bld', n: 1, hp: 1500, r: .85, life: 50, seals: 4, sealed: 'sealgod' },
  sealgod: { c: 8, kind: 'unit', n: 1, hp: 3900, dmg: 380, hit: 1.6, rng: 1.3, spd: .85, r: .95, splash: 1.6, hide: true },
  mirrorcoat: { c: 3, kind: 'spell', rad: 3, delay: .3, rfl: .6, rflT: 6 },
  mirrortrap: { c: 3, kind: 'spell', rad: 2.8, dmg: 460, delay: .3, dur: 25, quiet: true, trap: 'mirror' },
  pitfall: { c: 2, kind: 'spell', rad: 1.3, dmg: 750, delay: .3, dur: 30, quiet: true, trap: 'pit', big: 600, hold: 1.5 },
  snare: { c: 1, kind: 'spell', rad: 1, dmg: 280, delay: .3, dur: 22, quiet: true, trap: 'pit', hold: .8, hide: true },
  nullify: { c: 2, kind: 'spell', rad: 4.5, delay: .2, dur: 20, quiet: true, trap: 'null', back: 3 },
  recall: { c: 4, kind: 'spell', rad: 1.2, delay: .6, own: true, recall: .6 },
  mindtake: { c: 4, kind: 'spell', rad: 2, delay: .5, mind: 8 },
  fusion: { c: 3, kind: 'spell', rad: 3, delay: .4, fuse: .15 },
  blackhole: { c: 5, kind: 'spell', rad: 3.2, dmg: 420, delay: .4, dur: 1.8, voidP: .3 },
  // the village rises: spirits, brothers, gunners and riders
  sparkspirit: { c: 1, kind: 'unit', n: 1, hp: 210, dmg: 105, hit: .5, rng: .4, spd: 1.8, r: .3, hitsAir: true, leap: 2.5, lm: 1, arcs: 6, zap: .5 },
  healspirit: { c: 1, kind: 'unit', n: 1, hp: 210, dmg: 100, hit: .5, rng: .4, spd: 1.8, r: .3, hitsAir: true, leap: 2.5, lm: 1, splash: 1.6, mend: 320, mendR: 3 },
  potboy: { c: 2, kind: 'unit', n: 1, hp: 330, dmg: 205, hit: 1.8, rng: 4.5, spd: 1.05, r: .38, proj: 'mortar', pv: 8, splash: 1.5 },
  axegirl: { c: 2, kind: 'unit', n: 1, hp: 880, dmg: 98, hit: .6, rng: .5, spd: 1.2, r: .42 },
  snowball: { c: 2, kind: 'spell', rad: 2.5, dmg: 185, slowT: 2.5, kb: 1.5, delay: .55 },
  rollbarrel: { c: 2, kind: 'spell', rad: 1.3, dmg: 235, delay: .3, dur: 1, roll: 5, own: true, kb: .7, tail: 'recruit', tailN: 1 },
  bonearmy: { c: 3, kind: 'unit', n: 12, hp: 100, dmg: 60, hit: 1, rng: .35, spd: 1.3, r: .3, mix: [['skel', 4, 0, -.7], ['skel', 4, -.95, .45], ['skel', 4, .95, .45]] },
  darter: { c: 3, kind: 'unit', n: 1, hp: 270, dmg: 112, hit: .8, rng: 6.5, spd: 1.4, r: .38, hitsAir: true, proj: 'dart', pv: 15 },
  irondrake: { c: 3, kind: 'unit', n: 1, hp: 720, dmg: 270, hit: 1.5, rng: 1.5, spd: 1.05, r: .5, air: true, hitsAir: true, armor: .2 },
  vines: { c: 3, kind: 'spell', rad: 2.8, dmg: 260, vines: 3, bind: 2.5, delay: .35 },
  prince: { c: 3, kind: 'unit', n: 1, hp: 600, dmg: 88, hit: 1.2, rng: 5.5, spd: .95, r: .4, hitsAir: true, proj: 'arrow', pv: 15, rev: .25, revN: 3, guard: 'bodyguard', guardAt: .55 },
  ram: { c: 4, kind: 'unit', n: 1, hp: 700, dmg: 190, hit: 1, rng: .5, spd: 1.1, r: .7, bt: true, charge: 2.2, once: true, onDeath: 'rebels', burst: 2 },
  shotgun: { c: 4, kind: 'unit', n: 1, hp: 860, dmg: 80, hit: 2.1, rng: 4, spd: 1, r: .46, hitsAir: true, pel: 8, pelR: 5.5 },
  driller: { c: 4, kind: 'unit', n: 1, hp: 1750, dmg: 36, hit: .4, rng: .6, spd: 1, r: .52, ramp: 1, dig: .4 },
  runegiant: { c: 4, kind: 'unit', n: 1, hp: 2600, dmg: 120, hit: 1.5, rng: .6, spd: .95, r: .8, bt: true, rune: 2, runeB: 1, runeR: 5, runeD: 130 },
  bombtower: { c: 4, kind: 'bld', n: 1, hp: 1300, dmg: 215, hit: 1.8, rng: 6, r: .85, life: 30, proj: 'mortar', pv: 8, splash: 1.5, deathBoom: 215, dbR: 2.2 },
  buffalo: { c: 5, kind: 'unit', n: 4, hp: 640, dmg: 62, hit: 1.2, rng: .5, spd: 1.7, r: .42, bt: true, swim: true },
  brothers: { c: 5, kind: 'unit', n: 1, hp: 1900, dmg: 150, hit: 1.4, rng: .6, spd: .95, r: .66, splash: 1, mix: [['bigbro', 1, 0, -.7], ['sling', 2, 0, .8]] },
  bowler: { c: 5, kind: 'unit', n: 1, hp: 1800, dmg: 220, hit: 2.4, rng: 4, spd: .8, r: .72, bowl: 7, pv: 6, kb: 1 },
  stormdrake: { c: 5, kind: 'unit', n: 1, hp: 950, dmg: 185, hit: 2.1, rng: 3.5, spd: 1, r: .58, air: true, hitsAir: true, proj: 'zap', pv: 18, chain: 3, zap: .5 },
  rebels: { c: 5, kind: 'unit', n: 5, hp: 640, dmg: 185, hit: 1.3, rng: .6, spd: 1.05, r: .4 },
  lassogirl: { c: 5, kind: 'unit', n: 1, hp: 1350, dmg: 170, hit: 1.8, rng: .5, spd: 1.25, r: .62, bt: true, charge: 2, lasso: 5.5, lasD: 70, lasS: 2, lasE: 1.1 },
  cannoncart: { c: 5, kind: 'unit', n: 1, hp: 880, dmg: 185, hit: 1.1, rng: 5.3, spd: 1.1, r: .66, proj: 'ball', pv: 14, onDeath: 'cartgun', burst: 1 },
  shieldline: { c: 7, kind: 'unit', n: 6, hp: 500, dmg: 130, hit: 1.3, rng: 1, spd: 1, r: .42, sh: 240, line: true },
  // the village behind the hero on the iron horse
  ricepot: { c: 3, kind: 'bld', n: 1, hp: 850, r: .8, life: 32, feed: 6, feedH: 170 },
  smith: { c: 3, kind: 'unit', n: 1, hp: 700, hit: 1, rng: 0, spd: 1.35, r: .42, trail: 1.1, smith: 280, smithP: .1, smithE: 7 },
  herald: { c: 2, kind: 'unit', n: 1, hp: 620, dmg: 85, hit: 1.2, rng: 1.2, spd: 1.35, r: .4, banner: 6 },
  bodyguard: { c: 3, kind: 'unit', n: 1, hp: 900, dmg: 130, hit: 1.2, rng: .6, spd: 1.2, r: .52, hide: true },
  bigbro: { c: 4, kind: 'unit', n: 1, hp: 1900, dmg: 150, hit: 1.4, rng: .6, spd: .95, r: .66, splash: 1, hide: true },
  cartgun: { c: 2, kind: 'bld', n: 1, hp: 700, dmg: 185, hit: 1.1, rng: 5.5, r: .66, life: 14, proj: 'ball', pv: 14, hide: true },
  digbomb: { c: 1, kind: 'spell', rad: 2, dmg: 260, delay: .9, kb: 1.2, gnd: true, hide: true },
  // the Toad Enchantress and her family: they do nothing to the enemy by themselves, they make her curse worth more
  toadboy: { c: 3, kind: 'unit', n: 1, hp: 480, dmg: 90, hit: 1.2, rng: 5, spd: 1, r: .4, hitsAir: true, proj: 'stone', pv: 11, spread: 2, spreadT: 3, theal: 60, thealR: 6 },
  toadking: { c: 6, kind: 'unit', n: 1, hp: 2900, dmg: 190, hit: 1.6, rng: .6, spd: .75, r: .85, splash: 1.2, king: 4.5, kingH: .06, onDeath: 'toad', burst: 3 },
  tadjar: { c: 3, kind: 'bld', n: 1, hp: 800, r: .75, life: 32, jar: [2, 4] },
  toadgirl: { c: 3, kind: 'unit', n: 1, hp: 500, dmg: 75, hit: 1.2, rng: 4.5, spd: 1, r: .4, hitsAir: true, proj: 'spark', pv: 10, flute: 5, fluteSh: 160, fluteM: 1.5 },
  ptoad: { c: 1, kind: 'unit', n: 1, hp: 460, dmg: 100, hit: 1.2, rng: .3, spd: 1.5, r: .42, bt: true, hide: true },
  rocket: { c: 6, kind: 'spell', rad: 2, dmg: 1250, delay: 1.6, kb: 1 },
  copycat: { c: 1, kind: 'spell', rad: .8, echo: true },
  // the computer's hunters, from stage 130 on: one eats toads, one sweeps crowds away, one guards the lanterns against sneak attacks
  gulper: { c: 5, kind: 'unit', n: 1, hp: 1650, dmg: 180, hit: 1.3, rng: .6, spd: 1.1, r: .75, gulp: 5, gulpT: .6, hide: true },
  sweeper: { c: 5, kind: 'unit', n: 1, hp: 1650, dmg: 170, hit: 1, rng: .6, spd: 1.15, r: .5, hitsAir: true, splash: 2.7, around: true, small: 3, kb: 1.3, hide: true },
  warden: { c: 5, kind: 'unit', n: 1, hp: 1950, dmg: 220, hit: 1.3, rng: .7, spd: 1.6, r: .78, hitsAir: true, splash: 1.3, leap: 5, lm: 1.6, hstun: .9, kb: 1, post: 7, hide: true },
  geyser: { c: 1, kind: 'spell', rad: 1.9, dmg: 240, delay: 1.5, kb: 1.6, all: true, hide: true },
  puppet: { c: 1, kind: 'unit', n: 1, hp: 330, dmg: 65, hit: 1.1, rng: .4, spd: 1.2, r: .34, hide: true },
  clay: { c: 2, kind: 'unit', n: 1, hp: 330, dmg: 95, hit: 1.2, rng: 1, spd: 1, r: .42, sh: 260, hide: true },
  warlady: { c: 4, kind: 'unit', n: 1, hp: 1150, dmg: 190, hit: .9, rng: .6, spd: 1.4, r: .46, hide: true },
  toad: { c: 1, kind: 'unit', n: 1, hp: 210, dmg: 50, hit: 1.2, rng: .3, spd: 1.6, r: .34, bt: true, hide: true },
  egg: { c: 1, kind: 'bld', n: 1, hp: 260, r: .42, hatch: 4.3, into: 'everbird', hide: true },
  stoneguard: { c: 3, kind: 'unit', n: 1, hp: 1500, dmg: 110, hit: 1.5, rng: .5, spd: .7, r: .6, bt: true, hide: true },
  skel: { c: 1, kind: 'unit', n: 1, hp: 100, dmg: 60, hit: 1, rng: .35, spd: 1.3, r: .3, hide: true },
  imp: { c: 1, kind: 'unit', n: 1, hp: 120, dmg: 55, hit: 1, rng: .4, spd: 1.6, r: .3, air: true, hitsAir: true, hide: true },
  recruit: { c: 2, kind: 'unit', n: 1, hp: 420, dmg: 80, hit: 1.2, rng: .5, spd: 1.1, r: .42, hide: true },
  wasp: { c: 1, kind: 'unit', n: 1, hp: 60, dmg: 34, hit: .8, rng: .3, spd: 2, r: .22, air: true, hitsAir: true, hide: true },
  lampcart: { c: 5, kind: 'unit', n: 1, hp: 2600, dmg: 0, hit: 1, rng: .5, spd: 1.05, r: .62, cart: true, hide: true },
  raider: { c: 1, kind: 'unit', n: 1, hp: 170, dmg: 95, hit: 1.1, rng: .4, spd: 1.8, r: .32, hide: true },
  ember: { c: 1, kind: 'unit', n: 1, hp: 180, dmg: 45, hit: 1.3, rng: 1.6, spd: 1.4, r: .3, air: true, hitsAir: true, proj: 'spark', pv: 10, hide: true },
};
// how rare a card is: 1 common, 2 rare, 3 epic, 4 legendary. Rarity is for looks, every card levels up the same way
const RARE = { 2: 'trike potter blade fire rider nest hunter assassin snowman ramhead kiteboy quake meteor rocket spring crypt slingtower batcave knighthall barracks portal pump hive forge tadjar toadgirl smoke fanboy zaptower cage darter irondrake ram bombtower buffalo brothers ricepot herald lampgirl sniffer beacon bigwind holyguard trapper pitfall nullify', 3: 'dragon giant ptero trex elder freeze lancer ankylo sapper drummer paladin mother spears thunder shaman turtle balloon golem rage lair caller tigerden general brachio impstorm workshop witch poison tornado barrel twin rollbarrel bonearmy vines owleye firejug dawndrake windmill sunray turnwind shotgun runegiant bowler stormdrake cannoncart smith cannoneer spitter darkrider tunnel judge flyby drumgiant stego rattan kiln bigbow ward copycat toadboy mirrorknight moonblade spellsage mirrorcoat mirrortrap fusion blackhole', 4: 'healer cart mage mole ghost magma warlord graves herder pouncer boneking maiden roll sundrake countess piercer angler toadmum everbird logger ironhorse hydra elephant foxlady puppeteer boxer serpent toadking axeman monk dasher archqueen mountaingod seagod prince driller lassogirl windlord reaper sealstone recall mindtake' };
for (const r in RARE) for (const k of RARE[r].split(' ')) CARDS[k].rar = +r;
const rarOf = k => CARDS[k].rar || 1;
// the Copycat has one shape per card: '~guard' is the Guard played once more for 1 energy extra. A hand holds the shape, everything on the field is the real card
for (const k of Object.keys(CARDS)) if (!CARDS[k].hide && !CARDS[k].echo) CARDS['~' + k] = Object.assign({}, CARDS[k], { c: Math.min(10, CARDS[k].c + 1), of: k, hide: true });
const baseOf = k => CARDS[k] && CARDS[k].of || k, isCat = k => !!k && !!CARDS[k] && !!(CARDS[k].echo || CARDS[k].of), costL = k => CARDS[k].echo ? '+1' : CARDS[k].c, catTo = (a, k) => { for (let i = 0; i < a.length; i++) if (isCat(a[i])) a[i] = '~' + k; };
const avgC = d => { const L = d.filter(k => !CARDS[k].echo), a = L.length ? L.reduce((n, k) => n + CARDS[k].c, 0) / L.length : 0; return d.length ? (a * d.length + d.length - L.length) / d.length : 0; };
const CK = Object.keys(CARDS), PJK = ['stone', 'mortar', 'flame', 'arrow', 'bolt', 'ice', 'boulder', 'dart', 'ball', 'spark', 'zap', 'hex', 'shell', 'farrow', 'curse', 'orb', 'gust', 'axe', 'acid', 'water', 'rollrock', 'tarrow'];
const DEF_DECK = ['guard', 'sling', 'raptors', 'drakes', 'trike', 'potter', 'hut', 'fire', 'axegirl', 'arrows'];
const DIFF = {
  easy:      { mul: .72, think: 1.5, push: 9.6, err: .3 },
  normal:    { mul: 1, think: .85, push: 8.6, err: .06 },
  hard:      { mul: 1.22, think: .5, push: 7.6, err: 0 },
  nightmare: { mul: 1.5, think: .32, push: 7, err: 0 },
};
const DKEYS = Object.keys(DIFF);

/* ------------------------------------------------------------------ campaign, endless defence, and what you keep between matches
   Card levels, your role and the upgrades picked during a defence only count in the campaign and the defence: a quick match stays even. */
const GROW = { camp: 1, waves: 1 }, MODES = ['quick', 'camp', 'waves'];
const REGIONS = [
  { id: 'woods', boss: 'trex', st: ['beatdown', 'rush', 'swarm'] },
  { id: 'marsh', boss: 'mother', st: ['swarm', 'summon', 'control'] },
  { id: 'peaks', boss: 'dragon', st: ['air', 'siege', 'chip'] },
  { id: 'frost', boss: 'golem', st: ['control', 'beatdown', 'siege'] },
  { id: 'citadel', boss: 'boneking', st: ['summon', 'air', 'rush'] },
  // beyond the citadel: every stage has its own rules, and each region's boss opens higher card levels
  { id: 'sands', boss: 'warlord', st: ['beatdown', 'rush', 'siege'], ru: [['meteor'], ['fort'], ['rich', 'meteor'], ['thief'], ['fast', 'horde'], ['meteor']] },
  { id: 'jungle', boss: 'toadmum', st: ['swarm', 'control', 'summon'], ru: [['undead'], ['mend'], ['mirror'], ['undead', 'fast'], ['mend', 'fort'], ['undead']] },
  { id: 'glacier', boss: 'elder', st: ['control', 'air', 'beatdown'], ru: [['snow'], ['snow', 'tough'], ['duel'], ['snow', 'horde'], ['mend', 'thief'], ['snow']] },
  { id: 'graves', boss: 'countess', st: ['summon', 'chip', 'swarm'], ru: [['dark'], ['dark', 'undead'], ['dark', 'horde'], ['mirror', 'undead'], ['duel', 'dark'], ['dark', 'undead']] },
  { id: 'sky', boss: 'everbird', st: ['air', 'rush', 'control'], ru: [['wrath'], ['rich', 'duel'], ['fast', 'wrath'], ['shield', 'meteor'], ['esc'], ['wrath', 'fast']] },
  { id: 'hellforge', boss: 'cart', st: ['siege', 'beatdown', 'chip'], ru: [['fort', 'esc'], ['shield', 'tough'], ['rich', 'meteor', 'horde'], ['mirror', 'wrath'], ['duel', 'fort'], ['fort', 'shield']] },
  { id: 'void', boss: 'magma', boss2: 'boneking', st: ['summon', 'beatdown', 'air'], ru: [['dark', 'snow', 'undead'], ['duel', 'mend'], ['mirror', 'esc'], ['shield', 'meteor', 'thief'], ['duel', 'wrath', 'horde'], ['esc', 'shield']] },
  { id: 'storm', boss: 'drumgiant', st: ['control', 'beatdown', 'rush'], ru: [['storm'], ['storm', 'tough'], ['rich', 'storm'], ['duel', 'storm'], ['storm', 'fort'], ['storm']] },
  { id: 'delta', boss: 'hydra', st: ['swarm', 'rush', 'summon'], ru: [['ambush'], ['ambush', 'mend'], ['fast', 'ambush'], ['mirror', 'ambush'], ['duel', 'ambush'], ['ambush', 'mend']] },
  { id: 'tombs', boss: 'elephant', st: ['beatdown', 'siege', 'summon'], ru: [['armor'], ['armor', 'undead'], ['dark', 'armor'], ['armor', 'fort'], ['duel', 'armor'], ['armor', 'tough']] },
  { id: 'foxwood', boss: 'foxlady', st: ['control', 'chip', 'swarm'], ru: [['decay'], ['dark', 'thief'], ['mirror', 'decay'], ['dark', 'ambush', 'decay'], ['duel', 'thief'], ['decay', 'dark']] },
  { id: 'dragons', boss: 'elder', boss2: 'hydra', st: ['air', 'beatdown', 'control'], ru: [['rise'], ['rise', 'meteor'], ['rich', 'rise', 'horde'], ['shield', 'rise'], ['duel', 'wrath', 'rise'], ['rise', 'meteor']] },
  { id: 'heaven', boss: 'drumgiant', boss2: 'elephant', st: ['beatdown', 'air', 'summon'], ru: [['storm', 'armor'], ['rise', 'decay', 'snow'], ['mirror', 'armor', 'esc'], ['duel', 'storm', 'ambush'], ['shield', 'rise', 'armor'], ['storm', 'armor', 'esc']] },
  { id: 'coral', boss: 'serpent', st: ['rush', 'swarm', 'control'], ru: [['tide'], ['tide', 'thief'], ['rich', 'tide'], ['tide', 'mirror'], ['duel', 'tide'], ['tide', 'mend']] },
  { id: 'bamboo', boss: 'boxer', st: ['rush', 'control', 'beatdown'], ru: [['champ'], ['champ', 'tough'], ['fast', 'champ'], ['champ', 'ambush'], ['duel', 'champ'], ['champ', 'mirror']] },
  { id: 'volcano', boss: 'magma', st: ['siege', 'beatdown', 'air'], ru: [['geyser'], ['geyser', 'fort'], ['rich', 'geyser'], ['geyser', 'meteor'], ['duel', 'geyser'], ['geyser', 'esc']] },
  { id: 'icefall', boss: 'snowman', st: ['beatdown', 'swarm', 'chip'], ru: [['icy'], ['icy', 'snow'], ['icy', 'horde'], ['icy', 'fast'], ['duel', 'icy'], ['icy', 'snow', 'tough']] },
  { id: 'market', boss: 'puppeteer', st: ['summon', 'rush', 'swarm'], ru: [['mid'], ['mid', 'thief'], ['rich', 'mid'], ['mid', 'ambush'], ['duel', 'mid'], ['mid', 'mirror', 'decay']] },
  { id: 'pass', boss: 'ironhorse', st: ['beatdown', 'control', 'siege'], ru: [['lone'], ['lone', 'armor'], ['rich', 'lone', 'horde'], ['lone', 'fort'], ['duel', 'lone'], ['lone', 'tough', 'champ']] },
  { id: 'bog', boss: 'toadmum', st: ['control', 'swarm', 'summon'], ru: [['miasma'], ['miasma', 'undead'], ['miasma', 'dark'], ['miasma', 'mend'], ['duel', 'miasma'], ['miasma', 'tide']] },
  { id: 'bloodcave', boss: 'countess', st: ['air', 'summon', 'rush'], ru: [['vamp'], ['vamp', 'dark'], ['fast', 'vamp'], ['vamp', 'undead'], ['duel', 'vamp'], ['vamp', 'dark', 'thief']] },
  { id: 'clockwork', boss: 'cart', st: ['siege', 'chip', 'beatdown'], ru: [['burst'], ['burst', 'fort'], ['rich', 'burst'], ['burst', 'armor'], ['duel', 'burst'], ['burst', 'fort', 'shield']] },
  { id: 'savanna', boss: 'stego', boss2: 'trex', st: ['beatdown', 'rush', 'swarm'], ru: [['fury'], ['fury', 'horde'], ['fast', 'fury'], ['fury', 'tough'], ['duel', 'fury'], ['fury', 'horde', 'champ']] },
  { id: 'bronze', boss: 'drumgiant', st: ['control', 'siege', 'beatdown'], ru: [['hush'], ['hush', 'storm'], ['hush', 'decay'], ['hush', 'meteor'], ['duel', 'hush'], ['hush', 'storm', 'armor']] },
  { id: 'rift', boss: 'boneking', st: ['summon', 'air', 'chip'], ru: [['gate'], ['gate', 'dark'], ['rich', 'gate'], ['gate', 'undead'], ['duel', 'gate'], ['gate', 'wrath', 'esc']] },
  { id: 'aurora', boss: 'elder', st: ['air', 'control', 'beatdown'], ru: [['icy', 'storm'], ['icy', 'champ'], ['icy', 'gate', 'snow'], ['icy', 'vamp'], ['duel', 'icy', 'burst'], ['icy', 'snow', 'fury']] },
  { id: 'sunken', boss: 'serpent', boss2: 'hydra', st: ['rush', 'control', 'swarm'], ru: [['tide', 'champ'], ['tide', 'vamp'], ['rich', 'mid', 'tide'], ['tide', 'miasma'], ['duel', 'tide', 'hush'], ['tide', 'mid', 'rise']] },
  { id: 'inferno', boss: 'magma', boss2: 'ironhorse', st: ['beatdown', 'siege', 'summon'], ru: [['lone', 'geyser'], ['geyser', 'burst'], ['lone', 'fury', 'undead'], ['geyser', 'champ', 'dark'], ['duel', 'lone', 'wrath'], ['geyser', 'burst', 'armor']] },
  { id: 'starsea', boss: 'everbird', boss2: 'foxlady', st: ['air', 'swarm', 'control'], ru: [['mid', 'gate'], ['mirror', 'champ', 'fast'], ['mid', 'hush', 'esc'], ['gate', 'vamp', 'storm'], ['duel', 'mid', 'fury'], ['gate', 'hush', 'decay']] },
  { id: 'throne', boss: 'warlord', boss2: 'elder', st: ['beatdown', 'summon', 'air'], ru: [['champ', 'geyser', 'thief'], ['mid', 'burst', 'vamp'], ['lone', 'gate', 'shield'], ['icy', 'fury', 'hush', 'dark'], ['duel', 'champ', 'armor', 'miasma'], ['gate', 'champ', 'shield', 'esc']] },
  { id: 'lotus', boss: 'seagod', st: ['control', 'swarm', 'air'], ru: [['sprite'], ['sprite', 'mend'], ['sprite', 'fast'], ['sprite', 'tide'], ['duel', 'sprite'], ['sprite', 'mend', 'tough']] },
  { id: 'warcamp', boss: 'cannoneer', st: ['siege', 'beatdown', 'rush'], ru: [['titan'], ['titan', 'fort'], ['rich', 'titan'], ['titan', 'armor'], ['duel', 'titan'], ['titan', 'fort']] },
  { id: 'fogvale', boss: 'dasher', st: ['rush', 'chip', 'control'], ru: [['fog'], ['fog', 'thief'], ['fog', 'dark'], ['fog', 'ambush'], ['duel', 'fog'], ['fog', 'champ']] },
  { id: 'quarry', boss: 'mountaingod', st: ['beatdown', 'siege', 'summon'], ru: [['tremor'], ['tremor', 'tough'], ['rich', 'tremor'], ['tremor', 'titan'], ['duel', 'tremor'], ['tremor', 'armor', 'titan']] },
  { id: 'temple', boss: 'monk', st: ['control', 'beatdown', 'swarm'], ru: [['champ', 'sprite'], ['hush', 'sprite'], ['champ', 'mend'], ['hush', 'titan'], ['duel', 'champ'], ['champ', 'hush', 'shield']] },
  { id: 'palms', boss: 'wrestler', st: ['swarm', 'rush', 'summon'], ru: [['ambush', 'tremor'], ['ambush', 'fog'], ['fast', 'ambush'], ['ambush', 'undead'], ['duel', 'ambush'], ['ambush', 'gate', 'horde']] },
  { id: 'plum', boss: 'archqueen', st: ['air', 'chip', 'control'], ru: [['icy', 'sprite'], ['icy', 'fog'], ['icy', 'snow', 'sprite'], ['icy', 'thief'], ['duel', 'icy'], ['icy', 'sprite', 'armor']] },
  { id: 'saltflat', boss: 'darkrider', st: ['rush', 'beatdown', 'siege'], ru: [['mid', 'fury'], ['mid', 'tremor'], ['rich', 'mid', 'horde'], ['mid', 'titan'], ['duel', 'mid'], ['mid', 'fury', 'fast']] },
  { id: 'jade', boss: 'golem', boss2: 'monk', st: ['beatdown', 'control', 'summon'], ru: [['lone', 'sprite'], ['lone', 'tremor'], ['lone', 'shield'], ['lone', 'titan'], ['duel', 'lone'], ['lone', 'titan', 'mend']] },
  { id: 'cinder', boss: 'axeman', boss2: 'magma', st: ['siege', 'swarm', 'beatdown'], ru: [['burst', 'fog'], ['burst', 'titan'], ['geyser', 'burst'], ['burst', 'wrath'], ['duel', 'burst'], ['burst', 'geyser', 'fury']] },
  { id: 'cloudbridge', boss: 'everbird', boss2: 'archqueen', st: ['air', 'rush', 'chip'], ru: [['storm', 'lone'], ['storm', 'sprite'], ['rich', 'storm', 'fog'], ['storm', 'champ'], ['duel', 'storm'], ['storm', 'lone', 'champ']] },
  { id: 'roost', boss: 'elder', boss2: 'dragon', st: ['air', 'beatdown', 'swarm'], ru: [['geyser', 'wrath'], ['geyser', 'titan'], ['rise', 'geyser'], ['vamp', 'sprite'], ['duel', 'geyser'], ['geyser', 'rise', 'vamp']] },
  { id: 'necropolis', boss: 'boneking', boss2: 'countess', st: ['summon', 'swarm', 'chip'], ru: [['undead', 'fog', 'dark'], ['undead', 'vamp'], ['gate', 'fog'], ['undead', 'titan'], ['duel', 'undead', 'miasma'], ['undead', 'gate', 'fog']] },
  { id: 'deluge', boss: 'seagod', boss2: 'serpent', st: ['control', 'rush', 'summon'], ru: [['tide', 'sprite', 'fog'], ['tide', 'titan'], ['rich', 'tide', 'mid'], ['tide', 'tremor', 'champ'], ['duel', 'tide', 'storm'], ['tide', 'fog', 'armor']] },
  { id: 'summit', boss: 'mountaingod', boss2: 'elder', st: ['beatdown', 'air', 'summon'], ru: [['titan', 'storm', 'champ'], ['fog', 'gate', 'esc'], ['tremor', 'shield', 'sprite'], ['titan', 'vamp', 'dark'], ['duel', 'fog', 'titan', 'champ'], ['titan', 'champ', 'shield', 'esc']] },
  { id: 'cactus', boss: 'ironhorse', st: ['beatdown', 'rush', 'siege'], ru: [['thorn'], ['thorn', 'meteor'], ['rich', 'thorn'], ['thorn', 'fast'], ['duel', 'thorn'], ['thorn', 'tough']] },
  { id: 'orchard', boss: 'healer', st: ['swarm', 'control', 'chip'], ru: [['orb'], ['orb', 'sprite'], ['orb', 'fast'], ['orb', 'mend'], ['duel', 'orb'], ['orb', 'champ']] },
  { id: 'oldwood', boss: 'brachio', st: ['beatdown', 'summon', 'swarm'], ru: [['aged'], ['aged', 'mend'], ['aged', 'dark'], ['aged', 'thief'], ['duel', 'aged'], ['aged', 'undead']] },
  { id: 'looking', boss: 'maiden', st: ['control', 'air', 'rush'], ru: [['twins'], ['twins', 'icy'], ['rich', 'twins'], ['twins', 'fog'], ['duel', 'twins'], ['twins', 'shield']] },
  { id: 'drill', boss: 'warlord', st: ['rush', 'beatdown', 'siege'], ru: [['muster'], ['muster', 'armor'], ['muster', 'rich'], ['muster', 'fort'], ['duel', 'muster'], ['muster', 'champ']] },
  { id: 'terraces', boss: 'elephant', st: ['summon', 'beatdown', 'control'], ru: [['orb', 'tide'], ['orb', 'aged'], ['orb', 'horde'], ['orb', 'tremor'], ['duel', 'orb'], ['orb', 'tide', 'aged']] },
  { id: 'lanternst', boss: 'foxlady', st: ['chip', 'swarm', 'rush'], ru: [['mid', 'muster'], ['mid', 'twins'], ['rich', 'mid', 'orb'], ['mid', 'decay'], ['duel', 'mid'], ['mid', 'muster', 'dark']] },
  { id: 'pearl', boss: 'serpent', st: ['control', 'rush', 'swarm'], ru: [['tide', 'orb'], ['tide', 'twins'], ['tide', 'thorn'], ['tide', 'champ'], ['duel', 'tide'], ['tide', 'orb', 'miasma']] },
  { id: 'thunder', boss: 'drumgiant', st: ['air', 'control', 'beatdown'], ru: [['storm', 'aged'], ['storm', 'thorn'], ['storm', 'muster'], ['storm', 'gate'], ['duel', 'storm'], ['storm', 'aged', 'armor']] },
  { id: 'vineruin', boss: 'golem', st: ['siege', 'beatdown', 'summon'], ru: [['thorn', 'fort'], ['thorn', 'miasma'], ['thorn', 'undead'], ['thorn', 'titan'], ['duel', 'thorn'], ['thorn', 'fort', 'mend']] },
  { id: 'theatre', boss: 'puppeteer', boss2: 'foxlady', st: ['summon', 'chip', 'swarm'], ru: [['twins', 'champ'], ['twins', 'hush'], ['rich', 'twins', 'sprite'], ['twins', 'burst'], ['duel', 'twins'], ['twins', 'champ', 'dark']] },
  { id: 'dinovale', boss: 'trex', boss2: 'stego', st: ['beatdown', 'rush', 'swarm'], ru: [['aged', 'horde'], ['aged', 'fury'], ['aged', 'fast'], ['aged', 'vamp'], ['duel', 'aged'], ['aged', 'horde', 'fury']] },
  { id: 'icehall', boss: 'elder', boss2: 'maiden', st: ['control', 'air', 'beatdown'], ru: [['icy', 'twins'], ['icy', 'orb', 'snow'], ['icy', 'aged'], ['icy', 'thorn'], ['duel', 'icy', 'twins'], ['icy', 'twins', 'snow']] },
  { id: 'sungate', boss: 'sundrake', boss2: 'drumgiant', st: ['air', 'siege', 'beatdown'], ru: [['lone', 'muster'], ['lone', 'thorn'], ['rich', 'lone', 'aged'], ['lone', 'geyser'], ['duel', 'lone'], ['lone', 'thorn', 'muster']] },
  { id: 'moonhall', boss: 'everbird', boss2: 'mountaingod', st: ['beatdown', 'air', 'summon'], ru: [['twins', 'aged', 'gate'], ['muster', 'thorn', 'champ'], ['orb', 'titan', 'vamp'], ['aged', 'thorn', 'storm', 'dark'], ['duel', 'twins', 'champ', 'muster'], ['aged', 'twins', 'shield', 'esc']] },
  { id: 'cardarena', boss: 'spellsage', st: ['control', 'beatdown', 'chip'], ru: [['pits'], ['pits', 'armor'], ['rich', 'pits'], ['pits', 'fort'], ['duel', 'pits'], ['pits', 'champ']] },
  { id: 'glassworks', boss: 'mirrorknight', st: ['beatdown', 'control', 'siege'], ru: [['refl'], ['refl', 'tough'], ['refl', 'rich'], ['refl', 'armor'], ['duel', 'refl'], ['refl', 'twins']] },
  { id: 'runefield', boss: 'archqueen', st: ['chip', 'air', 'control'], ru: [['arcane'], ['arcane', 'sprite'], ['arcane', 'fast'], ['arcane', 'mend'], ['duel', 'arcane'], ['arcane', 'storm']] },
  { id: 'soulcrypt', boss: 'reaper', st: ['summon', 'beatdown', 'swarm'], ru: [['soul'], ['soul', 'dark'], ['soul', 'horde'], ['soul', 'undead'], ['duel', 'soul'], ['soul', 'mend']] },
  { id: 'library', boss: 'foxlady', st: ['control', 'chip', 'summon'], ru: [['veto'], ['veto', 'hush'], ['veto', 'thief'], ['veto', 'dark'], ['duel', 'veto'], ['veto', 'arcane']] },
  { id: 'bloodmoon', boss: 'moonblade', st: ['rush', 'air', 'swarm'], ru: [['leech'], ['leech', 'vamp'], ['leech', 'fast'], ['leech', 'dark'], ['duel', 'leech'], ['leech', 'fury']] },
  { id: 'sunflower', boss: 'stego', st: ['beatdown', 'swarm', 'rush'], ru: [['arcane', 'orb'], ['arcane', 'aged'], ['rich', 'arcane'], ['arcane', 'horde'], ['duel', 'arcane', 'orb'], ['arcane', 'aged', 'champ']] },
  { id: 'crystalmine', boss: 'golem', st: ['siege', 'summon', 'beatdown'], ru: [['refl', 'tremor'], ['refl', 'fort'], ['refl', 'titan'], ['refl', 'thorn'], ['duel', 'refl'], ['refl', 'tremor', 'champ']] },
  { id: 'ghostship', boss: 'serpent', st: ['rush', 'swarm', 'control'], ru: [['soul', 'tide'], ['soul', 'fog'], ['soul', 'ambush'], ['soul', 'miasma'], ['duel', 'soul', 'tide'], ['soul', 'tide', 'decay']] },
  { id: 'chessland', boss: 'warlord', st: ['beatdown', 'control', 'siege'], ru: [['pits', 'muster'], ['pits', 'armor'], ['pits', 'titan'], ['pits', 'lone'], ['duel', 'pits', 'muster'], ['pits', 'muster', 'champ']] },
  { id: 'candytown', boss: 'puppeteer', st: ['swarm', 'summon', 'chip'], ru: [['twins', 'arcane'], ['twins', 'pits'], ['rich', 'twins', 'orb'], ['arcane', 'horde'], ['duel', 'twins', 'arcane'], ['twins', 'arcane', 'champ']] },
  { id: 'floatisle', boss: 'everbird', st: ['air', 'rush', 'control'], ru: [['veto', 'storm'], ['veto', 'sprite'], ['veto', 'mid'], ['veto', 'wrath'], ['duel', 'veto', 'storm'], ['veto', 'storm', 'fury']] },
  { id: 'goldcity', boss: 'elephant', boss2: 'drumgiant', st: ['beatdown', 'siege', 'summon'], ru: [['rich', 'leech'], ['leech', 'armor'], ['rich', 'leech', 'muster'], ['leech', 'fort'], ['duel', 'leech'], ['rich', 'leech', 'champ']] },
  { id: 'mushglow', boss: 'toadking', st: ['swarm', 'control', 'summon'], ru: [['pits', 'miasma'], ['pits', 'sprite'], ['pits', 'aged'], ['pits', 'fog'], ['duel', 'pits', 'miasma'], ['pits', 'miasma', 'soul']] },
  { id: 'dragonbone', boss: 'elder', boss2: 'hydra', st: ['air', 'beatdown', 'swarm'], ru: [['soul', 'geyser'], ['soul', 'wrath'], ['soul', 'rise'], ['soul', 'titan'], ['duel', 'soul', 'geyser'], ['soul', 'geyser', 'burst']] },
  { id: 'clocktower', boss: 'cannoneer', boss2: 'cart', st: ['siege', 'chip', 'beatdown'], ru: [['refl', 'burst'], ['refl', 'gate'], ['rich', 'refl', 'esc'], ['refl', 'fort'], ['duel', 'refl', 'burst'], ['refl', 'gate', 'twins']] },
  { id: 'shadowfort', boss: 'reaper', boss2: 'moonblade', st: ['rush', 'summon', 'control'], ru: [['dark', 'soul'], ['dark', 'leech'], ['dark', 'pits'], ['soul', 'leech'], ['duel', 'dark', 'soul'], ['dark', 'soul', 'leech']] },
  { id: 'sealshrine', boss: 'sealgod', boss2: 'spellsage', st: ['beatdown', 'control', 'air'], ru: [['arcane', 'veto'], ['arcane', 'titan'], ['veto', 'champ'], ['arcane', 'refl'], ['duel', 'arcane', 'veto'], ['arcane', 'veto', 'shield']] },
  { id: 'cardking', boss: 'sealgod', boss2: 'reaper', st: ['control', 'beatdown', 'summon'], ru: [['refl', 'pits', 'arcane'], ['soul', 'leech', 'champ'], ['veto', 'twins', 'titan'], ['refl', 'soul', 'storm', 'dark'], ['duel', 'arcane', 'pits', 'muster'], ['refl', 'soul', 'leech', 'shield', 'esc']] },
  // the trials: open from the start, as strong as the furthest stage you have opened, and most of them are won in another way
  { id: 'flagfield', boss: 'ironhorse', st: ['rush', 'beatdown', 'swarm'], ru: [['flag'], ['flag', 'rich'], ['flag', 'four'], ['flag', 'thorn'], ['duel', 'flag'], ['flag', 'champ']] },
  { id: 'borderfort', boss: 'warlord', st: ['beatdown', 'siege', 'swarm'], ru: [['hold'], ['hold', 'horde'], ['hold', 'dark'], ['hold', 'fort'], ['duel', 'hold'], ['hold', 'titan']] },
  { id: 'starhill', boss: 'everbird', st: ['air', 'rush', 'control'], ru: [['star'], ['star', 'fast'], ['star', 'dry'], ['star', 'fog'], ['duel', 'star'], ['star', 'four']] },
  { id: 'lampway', boss: 'elephant', st: ['beatdown', 'control', 'chip'], ru: [['cart'], ['cart', 'ambush'], ['cart', 'four'], ['cart', 'storm'], ['duel', 'cart'], ['cart', 'pits']] },
  { id: 'trophywood', boss: 'boneking', boss2: 'stego', st: ['summon', 'beatdown', 'rush'], ru: [['hunt'], ['hunt', 'fast'], ['hunt', 'dark'], ['hunt', 'orb'], ['duel', 'hunt'], ['hunt']], hb: ['trex', 'hydra', 'golem', 'elder', 'mother'] },
  { id: 'hourglass', boss: 'magma', st: ['siege', 'swarm', 'beatdown'], ru: [['rush'], ['rush', 'rich'], ['rush', 'glass'], ['rush', 'fast'], ['duel', 'rush'], ['rush', 'burst']] },
  { id: 'bloodring', boss: 'boxer', st: ['rush', 'control', 'beatdown'], ru: [['kill'], ['kill', 'giga'], ['kill', 'lone'], ['kill', 'leech'], ['duel', 'kill'], ['kill', 'dbl']] },
  { id: 'luckyfair', boss: 'puppeteer', st: ['swarm', 'control', 'rush'], ru: [['lucky'], ['lucky', 'rich'], ['lucky', 'star'], ['lucky', 'kill'], ['duel', 'lucky'], ['lucky', 'dbl']] },
  { id: 'titanland', boss: 'mountaingod', st: ['beatdown', 'siege', 'control'], ru: [['giga'], ['giga', 'flag'], ['giga', 'dry'], ['giga', 'rise'], ['duel', 'giga'], ['giga', 'titan']] },
  { id: 'twintown', boss: 'foxlady', st: ['swarm', 'summon', 'chip'], ru: [['dbl'], ['dbl', 'star'], ['dbl', 'hold'], ['dbl', 'four'], ['duel', 'dbl'], ['dbl', 'twins']] },
  { id: 'nomagic', boss: 'golem', st: ['beatdown', 'rush', 'summon'], ru: [['nospell'], ['nospell', 'flag'], ['nospell', 'armor'], ['nospell', 'cart'], ['duel', 'nospell'], ['nospell', 'champ']] },
  { id: 'lampglass', boss: 'maiden', st: ['chip', 'air', 'control'], ru: [['glass'], ['glass', 'orb'], ['glass', 'ambush'], ['glass', 'swap'], ['duel', 'glass'], ['glass', 'meteor']] },
  { id: 'drybed', boss: 'trex', st: ['rush', 'swarm', 'beatdown'], ru: [['dry'], ['dry', 'kill'], ['dry', 'fury'], ['dry', 'star'], ['duel', 'dry'], ['dry', 'tremor']] },
  { id: 'fourbridge', boss: 'serpent', st: ['rush', 'summon', 'swarm'], ru: [['four'], ['four', 'flag'], ['four', 'rich'], ['four', 'hold'], ['duel', 'four'], ['four', 'gate']] },
  { id: 'turnvale', boss: 'windlord', st: ['air', 'beatdown', 'control'], ru: [['swap'], ['swap', 'star'], ['swap', 'cart'], ['swap', 'rich'], ['duel', 'swap'], ['swap', 'storm']] },
  { id: 'grandfair', boss: 'sealgod', boss2: 'drumgiant', st: ['control', 'beatdown', 'summon'], ru: [['flag', 'giga', 'rich'], ['star', 'lucky', 'four'], ['hold', 'dbl', 'glass'], ['cart', 'nospell', 'swap'], ['duel', 'kill', 'dry'], ['hunt', 'four', 'lucky']] },
  // the party: ten more ways to play, made with two players in mind
  { id: 'goalrun', boss: 'trex', st: ['rush', 'swarm', 'beatdown'], ru: [['dash'], ['dash', 'fast'], ['dash', 'four'], ['dash', 'dry'], ['duel', 'dash'], ['dash', 'ramp']] },
  { id: 'goldvault', boss: 'golem', st: ['siege', 'rush', 'chip'], ru: [['vault'], ['vault', 'rich'], ['vault', 'four'], ['vault', 'swap'], ['duel', 'vault'], ['vault', 'giga']] },
  { id: 'suddenkeep', boss: 'boxer', st: ['control', 'rush', 'beatdown'], ru: [['sudd'], ['sudd', 'fast'], ['sudd', 'glass'], ['sudd', 'dark'], ['duel', 'sudd'], ['sudd', 'dbl']] },
  { id: 'dragonnest', boss: 'elder', st: ['air', 'beatdown', 'rush'], ru: [['egg'], ['egg', 'rich'], ['egg', 'four'], ['egg', 'mid'], ['duel', 'egg'], ['egg', 'flag']] },
  { id: 'stampede', boss: 'elephant', st: ['swarm', 'siege', 'rush'], ru: [['herd'], ['herd', 'fast'], ['herd', 'dry'], ['herd', 'four'], ['duel', 'herd'], ['herd', 'hold']] },
  { id: 'risingsun', boss: 'magma', st: ['control', 'beatdown', 'swarm'], ru: [['ramp'], ['ramp', 'lucky'], ['ramp', 'dbl'], ['ramp', 'star'], ['duel', 'ramp'], ['ramp', 'rush']] },
  { id: 'magicmarket', boss: 'puppeteer', st: ['summon', 'control', 'beatdown'], ru: [['boon'], ['boon', 'four'], ['boon', 'kill'], ['boon', 'giga'], ['duel', 'boon'], ['boon', 'rich']] },
  { id: 'herohall', boss: 'ironhorse', st: ['beatdown', 'rush', 'siege'], ru: [['super'], ['super', 'fast'], ['super', 'flag'], ['super', 'nospell'], ['duel', 'super'], ['super', 'hunt']] },
  { id: 'drafttable', boss: 'foxlady', st: ['rush', 'control', 'beatdown'], ru: [['draft'], ['draft', 'rich'], ['draft', 'dry'], ['draft', 'star'], ['duel', 'draft'], ['draft', 'boon']] },
  { id: 'geniepeak', boss: 'sealgod', st: ['control', 'summon', 'swarm'], ru: [['genie'], ['genie', 'rich'], ['genie', 'four'], ['genie', 'cart'], ['duel', 'genie'], ['genie', 'flag', 'dbl']] },
];
const RICO = { dash: '🏁', vault: '💰', sudd: '💥', egg: '🐣', herd: '🐃', ramp: '🌅', boon: '✨', super: '🦸', draft: '🃏', genie: '🧞', hold: '🏯', rush: '⏳', hunt: '🐲', flag: '🚩', kill: '🥊', cart: '🏮', star: '⭐', lucky: '🎲', nospell: '🙅', dbl: '✌️', glass: '🥚', giga: '🐘', swap: '🔀', dry: '🏜️', four: '4️⃣', tough: '🛡️', rich: '⚡', horde: '🦖', fast: '💨', boss: '👑', twin: '👑', duel: '⚔️', fort: '🏰', meteor: '☄️', snow: '❄️', undead: '💀', thief: '🌫️', mend: '💚', wrath: '🔥', mirror: '🎭', esc: '📈', shield: '🔮', dark: '🌙', storm: '⛈️', ambush: '🌀', armor: '🔰', decay: '🕯️', rise: '♻️', tide: '🌊', champ: '🏅', geyser: '🌋', icy: '🧊', mid: '🌉', lone: '🚪', miasma: '☠️', vamp: '🩸', burst: '💣', fury: '😡', hush: '🔕', gate: '🕳️', fog: '🌁', titan: '🗿', sprite: '✨', tremor: '⛰️', refl: '🪞', veto: '🚫', soul: '👻', pits: '🃏', arcane: '🔯', leech: '🧛', thorn: '🌵', orb: '🔆', aged: '🌳', twins: '👯', muster: '🎺' };
const MODS = ['none', 'tough', 'rich', 'horde', 'fast', 'boss'], NSTAGE = REGIONS.length * 6, NM = 84, NC = NM * 6, NP = 100;    // the campaign is the first NM regions, the trials come after stage NC, the party from region NP on
const SECS = [[0, NM], [NM, NP], [NP, REGIONS.length]], secOf = r => r >= NP ? 2 : r >= NM ? 1 : 0, lastSt = i => SECS.some(q => i + 1 === q[1] * 6);
const stNo = i => i < NC ? i + 1 : i < NP * 6 ? 'T' + (i - NC + 1) : 'P' + (i - NP * 6 + 1), refAt = () => { let i = 0; while (i < NC - 1 && (PROG.stars[i] | 0) > 0) i++; return i; };    // the furthest stage that is open: trials are as hard as that one
// one stage in five is a mirror: the computer brings between 5 and 10 out of every 10 cards in your own deck. One in every region, two in every fifth, the numbers 5 to 10 equally often
const MIR = (() => {
  const M = {}, L = [], ok = (R, j) => !(R.ru && (R.ru[j].includes('duel') || R.ru[j].includes('lucky') || R.ru[j].includes('draft')));
  REGIONS.forEach((R, r) => { let a = R.ru ? R.ru.findIndex(q => q.includes('mirror')) : -1; if (a < 0) a = [3, 1, 2, 0][r % 4]; if (!ok(R, a)) a = [0, 2, 3, 1].find(j => ok(R, j)); if (a == null) return; L.push(r * 6 + a); if (r % 5 === 4) L.push(r * 6 + [0, 3, 1, 2].find(j => Math.abs(j - a) > 1 && ok(R, j))); });
  L.sort((a, b) => a - b).forEach((i, n) => { M[i] = [5, 8, 10, 6, 9, 7][n % 6]; }); return M;
})();
const mirN = (m, len) => m ? Math.max(Math.ceil(len / 2), Math.round(m / 10 * len)) : 0;    // a shorter deck of yours is mirrored by the same share
function stageOf(i, at) { const r = Math.floor(i / 6), j = i % 6, R = REGIONS[r], sp = r >= NM, p = sp ? Math.max(0, Math.min(NC - 1, at == null ? refAt() : at | 0)) : i, q = Math.floor(p / 6); const ru = (R.ru ? R.ru[j] : j && j < 5 ? [MODS[j]] : []).filter(k => k !== 'mirror').concat(MIR[i] ? 'mirror' : []).concat(j < 5 ? [] : R.boss2 ? 'twin' : 'boss').filter(k => !(R.hb || R.ru && (R.ru[j].includes('hunt') || R.ru[j].includes('dash'))) || k !== 'boss' && k !== 'twin'), lv = 1 + Math.floor(p / 3), n = p - 29, cas = n > 0 ? capOf(q - 4) : 0, tr = sp ? (TRIAL[i - NC] || 1) * (n > 0 ? 1 : TRIALE) : 1;
  return { i, r, j, at: p, sp, mir: MIR[i] || 0, st: R.st[j % 3], ru, boss: j === 5 ? R.boss : null, boss2: j === 5 && R.boss2 || null, hb: ru.includes('hunt') ? j === 5 ? [R.boss, R.boss2].filter(Boolean) : [R.hb[j]] : null, lv, df: p < 4 ? 'easy' : p < 12 ? 'normal' : p < 22 ? 'hard' : 'nightmare', pow: (n > 0 ? (1.54 + POWA + POWB * n) * (sp ? tuneAt(n - 1) : TUNE[n - 1]) : lvMul(lv)) * tr,
    cas, em: cas ? (1 + BASE.core * cas) * (1 + .032 * Math.min(6, q - 5)) : 1 }; }    // cas: how far the computer has built its own castle, always as high as yours can be in that region
const tuneAt = n => { let t = 0, c = 0; for (let k = Math.max(0, n - 6); k <= Math.min(TUNE.length - 1, n + 6); k++) { t += TUNE[k]; c++; } return t / c; };
// what each trial's own rules and goal are worth, on top of the strength of the stage it follows
const TRIAL = [1.17, 1.04, 1.23, 1.08, 1.02, 0.72, 1.04, 0.96, 1.35, 0.91, 0.97, 0.99, 1.33, 1.37, 1.03, 1.13, 1.01, 1.02, 1.17, 1.12, 1.54, 1.15, 0.96, 1.02, 1.29, 0.99, 1.16, 1.09, 1.07, 1.03, 0.92, 1.25, 1.05, 1.15, 0.98, 0.84, 1.63, 0.96, 1.36, 1.49, 1.12, 1.21, 1.05, 1.08, 1.13, 1.25, 0.75, 0.77, 1, 1.14, 1.04, 1.12, 0.87, 0.85, 1.11, 1, 0.97, 1.4, 0.73, 0.99, 1.28, 1.62, 1.1, 1.23, 1.15, 1.23, 1.28, 1.21, 1.1, 1.23, 0.97, 0.93, 1.33, 1.68, 0.93, 1.24, 0.93, 0.93, 1.28, 1.3, 1.31, 1.31, 1.19, 1.23, 1.27, 1.15, 1.16, 1.24, 0.86, 0.86, 1.06, 1.04, 1.02, 1.26, 1.14, 0.67,
  1.4, 1.37, 1.24, 1.18, 0.93, 1.08, 1.05, 1.21, 1.41, 1.19, 1.07, 1.34, 1.21, 1.21, 1.22, 1.26, 0.98, 0.97, 1.21, 1.16, 1.42, 1.39, 0.94, 1.08, 1.44, 1.2, 1.33, 1.39, 0.93, 1.31, 1.08, 1.09, 1.03, 1.26, 0.79, 1.27, 1.28, 0.93, 1.36, 1.42, 0.75, 1.08, 1.12, 1.32, 1.15, 1.14, 0.92, 0.51, 0.9, 0.92, 0.94, 1.16, 0.69, 0.66, 1.07, 1.08, 1.51, 1.27, 1.13, 0.98];
const TRIALE = .86;    // before stage 31 the campaign is gentle, and so are the trials
const POWA = .2, POWB = .03, AIHUNT = .03, TUNE = [0.744, 0.891, 0.709, 0.741, 0.971, 0.654, 1.029, 0.751, 0.777, 1.098, 0.739, 0.815, 0.739, 0.845, 0.68, 0.736, 0.817, 0.66, 1.022, 0.811, 1.034, 0.696, 0.793, 0.926, 0.701, 0.649, 0.589, 0.79, 0.834, 0.514, 0.481, 0.744, 0.793, 0.555, 0.569, 0.634, 1.111, 0.618, 0.641, 0.819, 0.511, 0.671, 0.683, 0.634, 0.823, 0.549, 0.631, 0.611, 0.939, 0.761, 1.017, 0.658, 0.722, 0.788, 0.584, 0.566, 0.919, 0.562, 0.637, 0.679, 0.781, 0.675, 0.698, 0.671, 0.685, 0.794, 0.853, 0.694, 0.702, 0.846, 0.439, 0.519, 0.617, 0.84, 0.529, 0.628, 0.729, 0.58, 0.785, 0.803, 0.623, 0.611, 0.569, 0.627, 0.642, 0.529, 0.617, 0.692, 0.457, 0.55, 0.562, 0.574, 0.706, 0.579, 0.528, 0.657, 0.635, 0.782, 0.682, 0.649, 0.685, 0.691, 0.845, 0.642, 1.019, 0.873, 0.711, 0.56, 0.563, 0.495, 0.513, 0.56, 0.448, 0.329, 0.589, 0.769, 0.844, 0.584, 0.642, 0.646, 0.696, 0.793, 0.701, 0.735, 0.66, 0.558, 0.584, 0.599, 0.599, 0.484, 0.541, 0.525, 0.63, 0.692, 0.899, 0.601, 0.646, 0.665, 0.652, 0.59, 0.654, 0.586, 0.528, 0.462, 0.824, 0.722, 0.692, 0.77, 0.583, 0.497, 0.725, 0.58, 0.62, 0.797, 0.509, 0.503, 0.655, 0.667, 0.994, 0.708, 0.617, 0.719, 0.569, 0.564, 0.877, 0.601, 0.463, 0.396, 0.706, 0.547, 0.61, 0.646, 0.615, 0.531, 0.516, 0.763, 0.722, 0.604, 0.47, 0.455, 0.598, 0.823, 0.729, 0.6, 0.589, 0.518, 0.818, 0.633, 0.888, 0.589, 0.534, 0.661, 0.732, 0.555, 0.681, 0.779, 0.555, 0.522, 0.618, 0.616, 0.707, 0.667, 0.611, 0.565, 0.594, 0.593, 0.849, 0.643, 0.54, 0.672, 0.888, 0.745, 0.834, 0.688, 0.641, 0.649, 0.691, 0.603, 0.596, 0.674, 0.584, 0.53, 0.758, 0.629, 0.693, 0.812, 0.528, 0.613, 0.61, 0.674, 0.912, 0.717, 0.603, 0.669, 0.529, 0.792, 0.597, 0.479, 0.543, 0.509, 0.673, 0.608, 0.749, 0.681, 0.693, 0.567, 0.475, 0.59, 0.736, 0.611, 0.601, 0.576, 0.574, 0.874, 0.689, 0.818, 0.715, 0.565, 0.589, 0.741, 0.966, 0.518, 0.619, 0.518, 0.514, 0.564, 0.706, 0.584, 0.557, 0.56, 0.585, 0.723, 0.619, 0.753, 0.503, 0.455, 0.718, 0.656, 0.786, 0.836, 0.6, 0.571, 0.605, 0.781, 0.793, 0.488, 0.612, 0.886, 0.565, 0.675, 0.718, 0.548, 0.493, 0.522, 0.76, 0.512, 0.686, 0.749, 0.483, 0.541, 0.711, 0.509, 0.768, 0.651, 0.498, 0.691, 0.851, 0.723, 0.905, 0.745, 0.658, 0.724, 0.568, 0.59, 0.9, 0.77, 0.669, 0.844, 0.596, 0.609, 0.757, 0.644, 0.497, 0.558, 0.692, 0.589, 0.812, 0.701, 0.598, 0.841, 0.814, 0.762, 0.794, 0.619, 0.584, 0.742, 0.609, 0.628, 0.799, 0.535, 0.582, 0.714, 0.597, 0.749, 0.562, 0.693, 0.493, 0.498, 0.851, 0.536, 0.586, 0.836, 0.518, 0.671, 0.549, 0.714, 0.804, 0.592, 0.535, 0.561, 0.662, 0.616, 0.707, 0.673, 0.393, 0.603, 0.588, 0.641, 0.611, 0.479, 0.465, 0.596, 0.705, 0.717, 0.59, 0.822, 0.539, 0.529, 0.66, 0.549, 0.742, 0.605, 0.411, 0.728, 0.732, 0.79, 0.768, 0.696, 0.507, 0.851, 0.685, 0.597, 0.775, 0.794, 0.551, 0.736, 0.67, 0.712, 0.732, 0.684, 0.633, 0.692, 0.565, 0.686, 0.615, 0.656, 0.45, 0.595, 0.71, 0.591, 0.571, 0.612, 0.56, 0.623, 0.654, 0.638, 0.644, 0.731, 0.471, 0.619, 0.609, 0.714, 0.752, 0.912, 0.463, 0.691, 0.654, 0.735, 0.693, 0.566, 0.57, 0.518, 0.616, 0.576, 0.711, 0.569, 0.502, 0.696, 0.798, 0.703, 0.661, 0.934, 0.522, 0.731, 0.599, 0.453, 0.866, 0.585, 0.464, 0.596, 0.68, 0.653, 0.493, 0.676, 0.454, 0.495, 0.754, 0.734, 0.745, 0.584, 0.591, 0.535, 0.724, 0.681, 0.605, 0.578, 0.529, 0.576, 0.662, 0.54, 0.664, 0.494, 0.555, 0.458];    // TUNE: one factor per stage, found by letting a plain bot play each stage until it won as often as planned; past the citadel the computer grows along with the levels its bosses unlock
// the castle level that n beaten region bosses allow: one more for each, and from the 14th on one more for every second
function capOf(n) { return 10 + Math.min(13, n) + Math.floor(Math.max(0, n - 13) / 2); }
const ROLES = ['summoner', 'warlord', 'mage', 'quarter', 'medic', 'shadow', 'beast', 'keeper', 'horde', 'necro', 'archer', 'guard', 'vanguard', 'thief', 'titan'];
const ROICO = { summoner: '🌀', warlord: '⚔️', mage: '🔮', quarter: '🎒', medic: '🌿', shadow: '🌙', beast: '🦖', keeper: '🏮', horde: '🚩', necro: '💀', archer: '🏹', guard: '🛡️', vanguard: '💨', thief: '🔥', titan: '👑' };
const RO = { medT: 3, medH: .05, shT: 4, shM: 1.5, beH: 1.25, beD: 1.2, kp: 1.4, kpD: 1.8, arR: 1.3, guS: .2, vaT: 6, thP: .12, tiC: 5, tiH: 1.1 };    // the numbers behind the roles
const BEAST = new Set('raptors drakes trike dragon rider ptero trex elder ankylo firebirds mother pouncer bats turtle mole geckos brachio sundrake everbird hydra elephant serpent stego ramhead spitter irondrake dawndrake sniffer gulper toad ptoad toadking buffalo stormdrake magma wasp'.split(' '));    // dinosaurs, dragons and other animals
const roleOf = o => o !== 2 && S && GROW[S.mode] && S.pl[o] ? S.pl[o].role : '';
const few = d => (d.n || 1) < 3, far = d => d.kind === 'unit' && d.dmg > 0 && d.rng >= 2.5, mob = n => n >= 3 ? n + Math.floor(n / 3) : n;
// does role r do anything for card k? null: the role does not depend on the cards
function roleFits(r, k) {
  const d = CARDS[k], u = d.kind === 'unit'; if (r === 'quarter' || r === 'keeper' || r === 'thief') return null;
  if (r === 'summoner') return d.kind === 'bld'; if (r === 'mage') return d.kind === 'spell'; if (r === 'titan') return d.c >= RO.tiC;
  if (r === 'beast') return u && BEAST.has(k) || [d.spawn, d.summon, d.onDeath, d.drop, d.zone, d.into, d.tail].some(x => BEAST.has(x)); if (r === 'horde') return u && !few(d) || (d.dn || 0) >= 3;
  if (r === 'archer') return far(d); if (r === 'guard' || r === 'necro') return u && few(d); return u;
}
const UPS = ['hp', 'dmg', 'rate', 'regen', 'bld', 'spell', 'repair', 'tower'];
const BOSSES = ['trex', 'mother', 'dragon', 'golem', 'boneking'];
const lvMul = lv => 1 + .06 * ((lv || 1) - 1);
const upCost = lv => 30 * lv + 10 * lv * lv;
// you grow faster than the computer does: that is what keeps the late stages fair
const LVMAX = 173, LVUP = .1, plMul = lv => 1 + LVUP * ((lv || 1) - 1);
// effects that are no health or damage (how long, how fast) grow with the level too, quickly at first and to half as much again at level 105: ugf turns the level's multiplier into 0..1
const ugf = f => Math.max(0, Math.min(1, (f - 1) / (LVUP * 104))) ** .6, up5 = (n, g) => n * (1 + .5 * (g || 0)), HZ = .5, HS = .35, faster = (n, g) => n * (1 + (g || 0));
const durUp = (d, g) => d.dur && (d.hasteT || d.veil || d.pull || d.trap === 'null') ? up5(d.dur, g) : d.dur, pumpT = (d, g) => d.pump / (1 + .5 * (g || 0));
// a copy has the level of the better of the two cards, and the Copycat's own level makes it stronger still
const copyM = f => 1 + .5 * ugf(f), copyF = (a, cat) => plMul(Math.max(a | 0, cat | 0)) * copyM(plMul(cat | 0));
// a push of speed: the stronger one counts while both last
function spur(e, t, n) { e.hsn = e.hs > 0 ? Math.max(e.hsn || HS, n) : n; e.hs = Math.max(e.hs || 0, t); }
// and the castle itself can be built up: tougher lanterns that hit harder, and a spring that refills energy faster
const BASE = { lamp: .1, core: .04, hunt: .15 }, BMAX = 56, baseCost = lv => 300 * (lv + 1);
// cards go up to level 15 and the castle to 10; the boss of the Shadow Citadel and of each region after it opens two card levels and one castle level more
const deeds = () => { let n = 0; for (let r = 4; r < NM - 1; r++) if ((PROG.stars[r * 6 + 5] | 0) > 0) n++; return n; }, lvCap = () => 15 + 2 * deeds(), bCap = () => capOf(deeds());
const recLv = i => i >= 30 ? 15 + 2 * (Math.floor(i / 6) - 4) : Math.min(15, Math.round(1 + i * .47) + (i % 6 === 5 ? 2 : 0));    // the deck level a stage is made for; its gold is enough to get there
const cleanBase = o => { const r = {}; for (const k in BASE) r[k] = Math.max(0, Math.min(BMAX, (o && o[k]) | 0)); return r; };
let PROG = { gold: 0, base: {}, lv: {}, stars: {}, best: 0, role: 'summoner', mode: 'quick', stage: 0 };
try { const p = JSON.parse(localStorage.getItem('ll-prog') || 'null'); if (p && typeof p === 'object') Object.assign(PROG, p); } catch (e) {}
if (!MODES.includes(PROG.mode)) PROG.mode = 'quick'; if (!ROLES.includes(PROG.role)) PROG.role = 'summoner';
PROG.gold = Math.max(0, +PROG.gold || 0); PROG.base = cleanBase(PROG.base); PROG.stage = Math.max(0, Math.min(NSTAGE - 1, PROG.stage | 0)); if (!PROG.lv || typeof PROG.lv !== 'object') PROG.lv = {}; if (!PROG.stars || typeof PROG.stars !== 'object') PROG.stars = {};
if (PROG.stage === 29 && PROG.stars[29] && !PROG.stars[30]) PROG.stage = 30;    // the citadel used to be the end
if (PROG.stage === 71 && PROG.stars[71] && !PROG.stars[72]) PROG.stage = 72;    // and then the void
if (PROG.stage === 107 && PROG.stars[107] && !PROG.stars[108]) PROG.stage = 108;    // and then the gate of heaven
if (PROG.stage === 209 && PROG.stars[209] && !PROG.stars[210]) PROG.stage = 210;    // and then the hall of the eternal lantern
if (PROG.stage === 299 && PROG.stars[299] && !PROG.stars[300]) PROG.stage = 300;    // and then the sacred summit
if (PROG.stage === 389 && PROG.stars[389] && !PROG.stars[390]) PROG.stage = 390;    // and then the moon palace
const saveProg = () => { try { localStorage.setItem('ll-prog', JSON.stringify(PROG)); } catch (e) {} };
const fmtG = n => Math.floor(n).toLocaleString(LANG === 'vi' ? 'vi-VN' : 'en-US');
const cardLv = k => Math.max(1, Math.min(LVMAX, (PROG.lv[k] | 0) || 1));
const cleanLv = o => { const r = {}; if (o && typeof o === 'object') for (const k in o) if (CARDS[k] && !CARDS[k].hide) r[k] = Math.max(1, Math.min(LVMAX, o[k] | 0)); return r; };
const stageOpen = i => i === 0 || i >= NC && i % 6 === 0 || (PROG.stars[i - 1] | 0) > 0;    // every trial region is open from its first stage on
const regenOf = p => !GROW[S && S.mode] ? 1 : (p.role === 'quarter' ? 1.2 : 1) * (1 + BASE.core * ((p.base && p.base.core) || 0)) * (1 + .12 * ((p.up && p.up.regen) || 0)) * (S.R.thief ? .8 : 1);
// what levels, roles and upgrades do to a card that owner o plays (k is the card that was played, also for what it summons)
function mulFor(o, k) {
  const m = { hp: 1, dmg: 1, rate: 1, life: 1, every: 1, ug: 0 };
  if (!S || !GROW[S.mode]) return m;
  if (o === 2) { m.hp = m.dmg = S.aiPow || 1; return m; }
  const P = S.pl[o], d = CARDS[k]; if (!P || !d) return m;
  const up = P.up || {}, f = !P.lv ? 1 : d.of ? copyF(P.lv[d.of], P.lv.copycat) : plMul(Math.max(P.lv[k] | 0, S.R.lucky || S.R.draft || S.R.nospell || !P.deck.includes(k) ? P.lk || 0 : 0));    // a card that is not from your own deck comes at the level of your deck
  m.hp = m.dmg = f; m.ug = ugf(f);
  if (d.kind === 'spell') { m.dmg *= (P.role === 'mage' ? 1.3 : 1) * (1 + .2 * (up.spell || 0)); return m; }
  m.hp *= 1 + .12 * (up.hp || 0); m.dmg *= 1 + .12 * (up.dmg || 0); m.rate = 1 / (1 + .1 * (up.rate || 0));
  if (P.role === 'warlord' && d.kind === 'unit') { m.hp *= 1.15; m.dmg *= 1.1; }
  if (d.kind === 'bld') { const b = 1 + .2 * (up.bld || 0), sm = P.role === 'summoner'; m.life = b * (sm ? 1.3 : 1); m.every = 1 / (b * (sm ? 1.25 : 1)); }
  return m;
}
// and what a role does to one kind of fighter, wherever it comes from
function roleMul(ro, k, m) {
  if (ro === 'beast' && BEAST.has(k)) { m.hp *= RO.beH; m.dmg *= RO.beD; }
  if (ro === 'archer' && far(CARDS[k])) m.rate /= RO.arR; return m;
}
function mkPl(p) { const pl = mkHand(validDeck(p.deck) ? p.deck : DEF_DECK, { name: p.n, g: p.g, lv: cleanLv(p.lv), role: ROLES.includes(p.role) ? p.role : 'summoner', base: cleanBase(p.base), up: {} }); pl.rg = regenOf(pl); return pl; }
// the team's lanterns follow whoever built them up the most
const lampF = () => (S.R.glass ? .5 : 1) * (S.R.vault ? 2.2 : S.R.sudd ? 1.6 : 1);
function tuneLamps() {
  if (!GROW[S.mode]) return; S.hunt = Math.max(0, ...S.pl.map(p => p.base.hunt | 0)); const lv = Math.max(0, ...S.pl.map(p => p.base.lamp | 0)), add = BASE.lamp * (lv - (S.lamp || 0)), kp = S.pl.some(p => p.role === 'keeper') ? RO.kp : 1; if (add <= 0 && kp === (S.kp || 1)) return; S.kp = kp; if (add > 0) { S.lamp = lv; S.twM[0] += add; }
  for (const t of S.towers) if (t.team === 0) { const mh = Math.round(side(t).hp * (1 + BASE.lamp * (S.lamp || 0)) * kp * lampF()); if (!t.dead) t.hp = Math.round(t.hp * mh / t.mh); t.mh = mh; }
}
function bossSpawn(k, hpM, pwM) {
  const lane = (S.bn = (S.bn || 0) + 1) % 2;
  spawn(2, k, lane ? 12.5 : 5.5, 7, 1.2, 1, null, S.ais.length > 1 ? lane : 0); const u = S.units[S.units.length - 1];
  u.boss = 1; u.hp = u.mh = Math.round(u.mh * hpM); u.pw = (u.pw || 1) * pwM; u.r = CARDS[k].r * 1.35;
  fx({ k: 'boss', x: r2(u.x), y: r2(u.y) }); fx({ k: 'ban', b: 'bossB' }); aiFeel([29, 30, 'proud'], .8, 1.6);
}
function bossCall(L, m = 1, pm = 1) { const r = Math.floor(S.at / 6), q = Math.max(0, r - 4), two = L.length > 1; for (const k of L) bossSpawn(k, (q ? (7 + q * .5) * Math.max(1, 2400 / CARDS[k].hp) * (two ? .7 : 1) : 3 + r) * m, q ? (1.9 + q * .05) * (k === 'cart' ? .35 : 1) : (1.3 + .15 * r) * pm); }
const WPOOL = () => CK.filter(k => CARDS[k].kind === 'unit' && !CARDS[k].hide);
function wavesTick(dt) {
  S.wt -= dt; if (S.wt > 0) return;
  if (S.wave > 0 && S.wave % 3 === 0 && S.pk !== S.wave) { S.pk = S.wave; openPick(); return; }
  S.wave++; S.wt = 22; if (S.wave > 1) { const w = S.wave - 1; S.gold += 15 + 5 * w + (w % 5 ? 0 : 20 * w); }    // the wave just held, with a bonus after each boss wave
  S.aiPow = 1 + .045 * (S.wave - 1);
  const pool = WPOOL(), both = S.wave % 4 === 0, lane = Math.random() < .5 ? 0 : 1; let bud = 2 + S.wave * 2.3 + S.wave * S.wave * .04, n = 0;
  while (bud >= 1 && n < 14) {
    const opts = pool.filter(k => CARDS[k].c <= bud); if (!opts.length) break;
    const k = opts[Math.floor(Math.random() * opts.length)], l = both ? n % 2 : lane; bud -= CARDS[k].c;
    spawn(2, k, (l ? 13 : 5) + (Math.random() - .5) * 2, 7.5 + (Math.random() - .5) * 1.5, .8 + n * .25, null, null, S.ais.length > 1 ? l : 0); n++;
  }
  if (S.wave % 5 === 0) bossSpawn(BOSSES[(S.wave / 5 - 1) % BOSSES.length], 3 + S.wave * .25, 1.3 + S.wave * .03);
  fx({ k: 'ban', b: 'waveB', s: S.wave });
}
/* ------------------------------------------------------------------ the party
   dash: carry a fighter over the far line. vault: one chest a side. sudd: the first lantern to fall decides. egg: an egg on a bridge hatches a dragon for whoever cracks it.
   herd: buffaloes charge for both sides, more every time. ramp: energy keeps speeding up. boon: a gift for one of your cards now and then. super: your dearest fighter is a champion.
   draft: the deck is chosen card by card, what you leave goes to the computer. genie: the energy both of you spend wakes the lantern spirit. */
const PARTY = ['dash', 'vault', 'sudd', 'egg', 'herd', 'ramp', 'boon', 'super', 'draft', 'genie'], EGGS = ['dragon', 'dawndrake', 'irondrake', 'stormdrake', 'sundrake', 'everbird'], EGGN = 26;
const superOf = P => P.deck.filter(k => CARDS[k].kind === 'unit').sort((a, b) => CARDS[b].c - CARDS[a].c || (CARDS[b].hp * (CARDS[b].n || 1)) - (CARDS[a].hp * (CARDS[a].n || 1)))[0];
const partner = q => S.pl[1] && !S.pl[1].off ? (S[q] = 1 - (S[q] || 0)) : 0;    // help that belongs to both players goes to each in turn
function boonOpts(P) {
  const L = shuffle(P.deck.filter(k => !CARDS[k].echo)), T = { unit: ['pow', 'twin', 'boom', 'ward', 'pals'], bld: ['pow', 'ward', 'pals'], spell: ['again'] }, o = [];
  for (const k of L.concat(L)) { if (o.length > 2) break; const m = P.mods && P.mods[k] || {}, q = shuffle(T[CARDS[k].kind] || []).find(t => (t === 'pow' || !m[t]) && !o.includes(t + ':' + k)); if (q) o.push(q + ':' + k); }
  while (o.length < 3) o.push(['hp', 'dmg', 'rate'][o.length]); return o;
}
function boonOn(m, L, o, team, x, y, k) {
  if (m.pow) for (const u of L) { const q = 1 + .4 * m.pow; u.hp = u.mh = Math.round(u.mh * q); u.pw = (u.pw || 1) * q; }
  if (m.ward) for (const u of L) giveShield(u, u.mh * .4);
  if (m.boom) { splashAt(team, x, y, 2.4, 190 * mulFor(o, k).dmg, true, .5, .6); fx({ k: 'blast', x: r2(x), y: r2(y) }); fx({ k: 'slam', x: r2(x), y: r2(y), r: 2.4 }); }
  if (m.pals) spawn(o, 'geckos', x, clamp(y + (team ? 1 : -1), 1, FH - 1), .8, 3);
}
// a draft: six rounds of one card out of three
const DRAFTN = 6, DRAFTR = [d => d.kind === 'unit' && d.c <= 3, d => d.kind === 'unit' && (d.rng || 0) >= 2.5, d => d.kind === 'unit' && d.c >= 5, d => d.kind === 'spell', d => d.kind === 'unit' && d.dmg, d => d.kind === 'bld' || d.kind === 'unit' && d.c === 4];
function draftOn() { S.dr = { n: 0, left: [], got: S.pl.map(() => []) }; for (const P of S.pl) { P.deck0 = P.deck; P.hand = [null, null, null, null]; P.q = [null]; } draftRound(); }
function draftRound() {
  const D = S.dr; if (D.n >= DRAFTN) return draftEnd(); const used = new Set(D.left.concat(...D.got)), f = DRAFTR[D.n++];
  S.pick = { kd: 'draft', n: D.n, t: 14, d: S.pl.map(() => false), o: S.pl.map(() => { const L = shuffle(CK.filter(k => !CARDS[k].hide && !CARDS[k].echo && !CARDS[k].of && !used.has(k) && f(CARDS[k]))).slice(0, 3); L.forEach(k => used.add(k)); return L; }) };
}
function draftEnd() {
  const D = S.dr; S.pl.forEach((P, o) => { if (!D.got[o] || D.got[o].length < 5) return; P.deck = D.got[o]; const q = shuffle(P.deck); P.hand = q.slice(0, 4); P.q = q.slice(4); });
  const L = shuffle(D.left), per = Math.min(8, Math.floor(L.length / S.ais.length)); S.ais.forEach((A, i) => { const q = L.slice(i * per, i * per + per); A.deck = q; const h = shuffle(q); A.hand = h.slice(0, 4); A.q = h.slice(4); }); S.dr = null;
}
// the lantern spirit: energy fills it, then it sends guards over every bridge and shields the whole team
const genieN = () => Math.round(24 * S.em * (S.pl.length > 1 ? 1.7 : 1));
function genieAdd(team, c) {
  if ((S.gn[team] += c) < genieN()) return; S.gn[team] = 0; const M = S.towers[team ? 5 : 2], p = [];
  BR.forEach((x, l) => { spawn(team ? 2 : partner('gp'), 'guard', x, team ? 11.4 : 18.6, .7, 1, null, team && S.ais.length > 1 ? l % 2 : 0); fx({ k: 'gate', x, y: team ? 11.4 : 18.6 }); });
  for (const u of S.units) if (u.team === team && u.hp > 0 && !u.cl) { giveShield(u, u.mh * .3); p.push(r2(u.x), r2(u.y)); }
  fx({ k: 'aegis', x: M.x, y: M.y, r: 4, p: p.slice(0, 24) }); fx({ k: 'ban', b: team ? 'genX' : 'genB' });
}
function partyTick(dt) {
  const Q = S.R;
  if (Q.ramp) { const e = Math.min(4, 1 + Math.floor(S.t / 45)); if (e > S.eb) { S.eb = e; fx({ k: 'ban', b: 'rampB', s: e }); } }
  if (Q.boon && (S.bo = (S.bo == null ? 14 : S.bo) - dt) <= 0 && (S.bon || 0) < 6) { S.bo = 38; S.bon = (S.bon || 0) + 1; S.aiPow *= 1.06; S.pick = { kd: 'boon', t: 14, o: S.pl.map(boonOpts), d: S.pl.map(() => false) }; }
  if (Q.herd && (S.hd = (S.hd == null ? 8 : S.hd) - dt) <= 0) {
    S.hd = 16; const n = Math.min(BR.length > 2 ? 2 : 4, 1 + Math.floor((S.hn = (S.hn || 0) + 1) / 2)), o = partner('hp');
    BR.forEach((x, l) => { spawn(0, 'buffalo', x, 28.6, .8, n); S.units.slice(-n).forEach(u => { u.o = o; }); spawn(2, 'buffalo', x, 1.4, .8, n, null, S.ais.length > 1 ? l % 2 : 0); fx({ k: 'gate', x, y: 28.6 }); fx({ k: 'gate', x, y: 1.4 }); }); fx({ k: 'ban', b: 'herdB', s: n * BR.length });
  }
  if (Q.egg) {
    const E = S.eg || (S.eg = { w: 8, i: -1 });
    if (E.i < 0) { if ((E.w -= dt) <= 0) { E.i = Math.floor(Math.random() * BR.length); E.n = EGGN * (S.pl.length > 1 ? 1.5 : 1); E.h = [E.n, E.n]; fx({ k: 'orbnew', x: BR[E.i], y: 15 }); fx({ k: 'ban', b: 'eggB' }); } }
    else {
      for (const u of S.units) if (!u.bldg && u.dep <= 0 && u.hp > 0 && !CARDS[u.k].cart && Math.hypot(u.x - BR[E.i], u.y - 15) <= 2.5 + u.r) E.h[u.team] -= dt * Math.max(1, CARDS[u.k].c / (CARDS[u.k].n || 1));
      const w = E.h[0] <= 0 ? 0 : E.h[1] <= 0 ? 1 : -1;
      if (w >= 0) { const x = BR[E.i], k = EGGS[Math.floor(Math.random() * EGGS.length)]; spawn(w ? 2 : partner('ep'), k, x, w ? 13 : 17, .8, 1, null, w && S.ais.length > 1 && x > 9 ? 1 : 0); fx({ k: 'hatch', x, y: 15 }); fx({ k: 'gate', x, y: w ? 13 : 17 }); fx({ k: 'ban', b: w ? 'eggX' : 'eggW' }); E.i = -1; E.w = 18; }
    }
  }
}
// a run is scored: the field is swept clean and the big lantern of the other side goes one step lower. The third run puts it out
function scoreRun(u) {
  const G = S.gl, w = u.team, M = S.towers[w ? 2 : 5], p = []; if (w) G.b++; else G.a++; fx({ k: 'cartin', x: r2(u.x), y: r2(u.y), x1: r2(u.x), y1: w ? 27 : 3 });
  for (const e of S.units.slice(0, 40)) p.push(r2(e.x), r2(e.y)); fx({ k: 'swap', p }); S.units = []; S.casts = []; S.pj = [];
  if ((w ? G.b : G.a) >= G.n) return; S.cr[w]++; M.hp = Math.round(M.mh * (1 - (w ? G.b : G.a) / G.n)); for (const P of S.pl) P.e = Math.max(P.e, 6); for (const A of S.ais) A.e = Math.max(A.e, 6); fx({ k: 'ban', b: w ? 'dashX' : 'dashB', s: (w ? G.b : G.a) + '/' + G.n });
}
// a full bar of flags: a volley of fireworks takes a good bite out of the big lantern, but never the last of it
function volley(win) {
  const t = S.towers[win ? 5 : 2]; if (t.dead) return; const low = t.mh * .1; if (t.hp > low) t.hp = Math.round(Math.max(low, t.hp - t.mh * .3)); t.fl = .4;
  fx({ k: 'cartin', x: t.x, y: 15, x1: t.x, y1: t.y }); fx({ k: 'ban', b: win ? 'volB' : 'volX' });
}
function openPick() { S.pick = { t: 25, o: S.pl.map(() => shuffle(UPS).slice(0, 3)), d: S.pl.map(() => false) }; fx({ k: 'ban', b: 'pickB' }); }
function doPick(o, i) {
  const P = S.pick; if (!P || P.d[o] !== false || !P.o[o]) return;
  const u = P.o[o][clamp(i | 0, 0, 2)], pl = S.pl[o]; P.d[o] = true;
  if (P.kd === 'draft') { (S.dr.got[o] = S.dr.got[o] || []).push(u); S.dr.left.push(...P.o[o].filter(k => k !== u)); if (P.d.every(Boolean)) { S.pick = null; draftRound(); } return; }
  if (u.includes(':')) { const [q, k] = u.split(':'), M = pl.mods || (pl.mods = {}), m = M[k] || (M[k] = {}); m[q] = (m[q] || 0) + 1; }
  else if (u === 'repair') { for (const t of S.towers) if (t.team === 0 && !t.dead) t.hp = Math.min(t.mh, t.hp + t.mh * .4); }
  else if (u === 'tower') S.twM[0] += .25;
  else pl.up[u] = (pl.up[u] || 0) + 1;
  pl.rg = regenOf(pl);
  fx({ k: 'up', n: pl.name, u });
  if (P.d.every(Boolean)) S.pick = null;
}
// in the defence the computer's castle comes back tougher when you knock it down
function razeEnemy() {
  S.raze++; if (S.rz !== S.wave) { S.rz = S.wave; S.gold += 40 + 5 * S.wave; }    // paid once per wave
  for (const o of S.towers) if (o.team === 1) { o.dead = false; o.mh = Math.round(side(o).hp * (1 + .3 * S.raze)); o.hp = o.mh; }
  fx({ k: 'ban', b: 'razeB' });
}
const DMAX = 10, DMIN = 8;    // a deck holds ten cards; one with eight or nine may still play, so decks from before keep working
const validDeck = d => Array.isArray(d) && d.length >= DMIN && d.length <= DMAX && new Set(d).size === d.length && d.every(k => CARDS[k] && !CARDS[k].hide);

/* ------------------------------------------------------------------ text */
const TX = {
  en: {
    tagline: 'A real-time card battle: two friends guard the lanterns together against the computer.',
    yourName: 'Your name', diffL: 'Computer strength', d_easy: 'Easy', d_normal: 'Normal', d_hard: 'Hard', d_nightmare: 'Nightmare',
    deckH: 'Battle deck', deckSlot: 'Deck {n}', slotE: 'Empty', swapT: 'Tap the card that {n} replaces', swapNo: 'Cancel', swapIn: 'Swap into deck', collH: 'Card collection', collN: '{n} cards', findL: 'Find a card by name', findX: 'Clear search', findN: '{n} found', find0: 'No card with that name.', inDeck: 'in your deck', fAll: 'All', sCost: 'By energy', sRar: 'By rarity', sLv: 'By level', deckUsed: 'Switched to “{n}”.', deckNeed: 'Your deck needs 8 to 10 cards (you have {n}).', deckFull: 'You already have 10: take one out first.',
    solo: 'Play solo', create: 'Make a co-op room', join: 'Join the room', joinCode: 'Join', codeIn: 'Room code', rejoinRoom: 'Back to room {c}', invited: 'You are invited to room {c}.',
    copy: 'Copy link', copied: 'Copied!', share: 'Share…', soloInstead: 'Start alone, they can jump in',
    connecting: 'Connecting…', netRetry: 'The network dropped, trying again…', netErr: 'Network error ({e}). Try again.', holdRoom: 'Getting room {c} back…', waitHost: 'Looking for the room… The host must have the page open. Check the code too.', natErr: 'The two phones cannot reach each other yet, trying another way…', roomClosed: 'No room with that code. Check it and try again.', joinedWait: 'You are in!', rejoining: 'Reconnecting…', full: 'That room already has two players.', libErr: 'The connection library did not load: only solo works now.',
    next: 'Next', no_energy: 'Not enough energy.', no_zone: 'Drop units on your own half (dark areas are closed).', no_gone: 'That card is no longer in your hand.', no_over: 'The battle is over.', no_echo: 'Play another card first, then the Copycat can copy it.', echoT: 'Copy!', no_paused: 'The game is paused.', no_wait: 'Wait for the next card.',
    dbl: 'Double energy!', go: 'Fight!', aiStyle: 'The computer plays: {s}', st_beatdown: 'Heavy push', st_siege: 'Siege', st_air: 'Air raid', st_rush: 'Rush', st_swarm: 'Swarm', st_control: 'Defend and counter', st_chip: 'Spell chip', aiTag: 'Computer · {d}', usTag: 'You', usTag2: 'Your team', timeL: 'Time', tri: 'Triple energy!', otL: 'Overtime', ot: 'Overtime: next lantern wins!', win: 'Victory!', lose: 'Defeat', draw: 'Draw', endSub: 'Lanterns out: {a} for you, {b} for the computer · {d} · {s}', again: 'Play again', menu: 'Back to menu',
    paused: 'Paused', pausedBy: '{p} paused the game', resume: 'Resume', quit: 'Quit', mateOff: 'offline', mateLeft: '{p} lost the connection: their cards wait until they come back.', mateIn: '{p} joined the battle!',
    slowNet: 'Slow connection: sending your card…', jsErr: 'Error (send a screenshot to Nguyen): {e}', newVer: 'New version: tap', pingT: 'Round trip to your partner', lkLan: 'same Wi-Fi', lkP2p: 'direct', lkSrv: 'relay',
    how: ['Tap a card, then tap your half of the field to drop it (or drag the card onto the field). Spells go anywhere.', 'Energy ⚡ refills by itself: twice as fast after 2 minutes, three times as fast after 5.', 'Fighters walk their lane, cross a bridge and fight the nearest enemy. Put out the big lantern to win at once.', 'When the computer\'s big lantern suddenly loses a lot of health it closes a shield for a few seconds, throws your fighters back and calls guards. It can do this only twice in a battle.', 'No time limit: the match goes on until one side\'s big lantern is put out.', 'Co-op: each of you has your own hand and energy, and your fighters have your own colour (amber and mint). The computer gets more energy to make up for it.', 'Every match the computer picks a new way to play and a new deck: rush, siege, air raid, swarm, heavy push… The start of the match tells you which.'],
  },
  vi: {
    tagline: 'Đấu thẻ bài thời gian thực: hai người cùng giữ đèn lồng, đánh với máy.',
    yourName: 'Tên của bạn', diffL: 'Độ khó của máy', d_easy: 'Dễ', d_normal: 'Vừa', d_hard: 'Khó', d_nightmare: 'Ác mộng',
    deckH: 'Bộ bài chiến đấu', deckSlot: 'Bộ bài {n}', slotE: 'Trống', swapT: 'Chạm lá muốn bỏ ra để thay bằng {n}', swapNo: 'Thôi', swapIn: 'Đổi vào bộ bài', collH: 'Bộ sưu tập', collN: '{n} lá', findL: 'Tìm lá bài theo tên', findX: 'Xóa ô tìm', findN: 'tìm thấy {n} lá', find0: 'Không có lá nào tên như vậy.', inDeck: 'đang trong bộ bài', fAll: 'Tất cả', sCost: 'Theo năng lượng', sRar: 'Theo độ hiếm', sLv: 'Theo cấp', deckUsed: 'Đã đổi sang bộ “{n}”.', deckNeed: 'Bộ bài cần từ 8 đến 10 lá (đang có {n}).', deckFull: 'Đã đủ 10 lá: bỏ bớt một lá trước.',
    solo: 'Chơi một mình', create: 'Tạo phòng chơi đôi', join: 'Vào phòng', joinCode: 'Vào', codeIn: 'Mã phòng', rejoinRoom: 'Vào lại phòng {c}', invited: 'Bạn được mời vào phòng {c}.',
    copy: 'Chép link', copied: 'Đã chép!', share: 'Chia sẻ…', soloInstead: 'Đánh trước, bạn vào sau cũng được',
    connecting: 'Đang kết nối…', netRetry: 'Mạng chập chờn, đang thử lại…', netErr: 'Lỗi mạng ({e}). Thử lại nhé.', holdRoom: 'Đang lấy lại phòng {c}…', waitHost: 'Đang tìm phòng… Chủ phòng phải đang mở trang. Xem lại mã có đúng không.', natErr: 'Hai máy chưa nối được với nhau, đang thử đường khác…', roomClosed: 'Không thấy phòng có mã này. Kiểm tra lại nhé.', joinedWait: 'Vào rồi!', rejoining: 'Đang nối lại…', full: 'Phòng này đã đủ hai người.', libErr: 'Không tải được thư viện kết nối: giờ chỉ chơi một mình được.',
    next: 'Tiếp', no_energy: 'Chưa đủ năng lượng.', no_zone: 'Chỉ thả quân ở nửa sân của mình (vùng tối là không được).', no_gone: 'Lá này không còn trong tay.', no_over: 'Trận đã xong.', no_echo: 'Đánh một lá khác trước, rồi Mèo Nhại mới có gì để chép.', echoT: 'Nhại lại!', no_paused: 'Đang tạm dừng.', no_wait: 'Chờ lá bài tiếp theo.',
    dbl: 'Năng lượng ×2!', go: 'Bắt đầu!', aiStyle: 'Máy chọn lối đánh: {s}', st_beatdown: 'Đẩy quân trâu', st_siege: 'Công thành', st_air: 'Không quân', st_rush: 'Đánh nhanh', st_swarm: 'Bầy đàn', st_control: 'Thủ rồi phản công', st_chip: 'Phép rỉa máu', aiTag: 'Máy · {d}', usTag: 'Bạn', usTag2: 'Đội mình', timeL: 'Thời gian', tri: 'Năng lượng ×3!', otL: 'Hiệp phụ', ot: 'Hiệp phụ: hạ đèn trước là thắng!', win: 'Chiến thắng!', lose: 'Thua rồi', draw: 'Hòa', endSub: 'Đèn bị hạ: máy mất {a}, mình mất {b} · {d} · {s}', again: 'Đấu lại', menu: 'Về sảnh',
    paused: 'Tạm dừng', pausedBy: '{p} đã tạm dừng', resume: 'Chơi tiếp', quit: 'Thoát', mateOff: 'mất mạng', mateLeft: '{p} mất kết nối: bài của họ chờ tới khi họ vào lại.', mateIn: '{p} đã vào trận!',
    slowNet: 'Mạng chậm: đang gửi lá bài…', jsErr: 'Lỗi (chụp màn hình gửi Nguyên): {e}', newVer: 'Có bản mới: chạm', pingT: 'Thời gian đi và về tới đồng đội', lkLan: 'cùng Wi-Fi', lkP2p: 'trực tiếp', lkSrv: 'qua máy chủ',
    how: ['Chạm một lá bài rồi chạm vào nửa sân dưới để thả quân (hoặc kéo lá bài ra sân). Phép thả ở đâu cũng được.', 'Năng lượng ⚡ tự hồi: sau 2 phút hồi gấp đôi, sau 5 phút gấp ba.', 'Quân tự đi theo làn, qua cầu và đánh kẻ địch gần nhất. Hạ đèn lớn của máy là thắng ngay.', 'Đèn lớn của máy đột ngột tụt máu nhanh thì bật khiên vài giây, hất văng quân đứng gần và gọi lính gác. Mỗi trận chỉ được 2 lần, sau đó hết khiên.', 'Không giới hạn thời gian: đánh tới khi một bên bị hạ đèn lớn thì thôi.', 'Chơi đôi: mỗi người có tay bài và năng lượng riêng, quân mỗi người một màu (cam và xanh ngọc). Máy được thêm năng lượng để bù lại.', 'Mỗi trận máy chọn một lối đánh và một bộ bài mới: đánh nhanh, công thành, không quân, bầy đàn, đẩy quân trâu… Xem nó chọn gì ở đầu trận.'],
  },
};
const CN = {
  en: { guard: ['Shield Guard', 'Melee and very tough: holds the line for the fighters behind.'], sling: ['Slingers', 'Two slingers who hit from range, flyers too.'], raptors: ['Raptor Pack', 'Five quick, cheap baby dinos. Weak to splash.'], drakes: ['Dragonlings', 'Four little flying dragons that bite anything. Ground melee cannot reach them.'], trike: ['Triceratops', 'Huge and slow, it charges only lanterns and buildings.'], potter: ['Oil Pot Thrower', 'Lobs burning pots that splash whole groups on the ground.'], dragon: ['Fire Dragon', 'Flies and breathes fireballs that burst over a group, ground or air.'], blade: ['Twin Blade', 'Huge, slow double slashes. Cuts down tough fighters.'], hut: ['Watch Hut', 'A crossbow hut that shoots for 35 s. Pulls the Triceratops off course.'], fire: ['Firework Rain', 'Spell: fireworks rain on an area for heavy damage and throw light fighters back.'], cracker: ['Firecracker', 'Cheap spell: a little damage and a short stun.'], giant: ['Mountain Giant', 'Enormous and slow: each stomp hits everything around his target.'], rider: ['Raptor Rider', 'A knight on a raptor: very fast, rides straight for lanterns and buildings.'], ptero: ['Rock Pterosaur', 'Flies over everything to drop boulders on lanterns and buildings.'], nest: ['Raptor Nest', 'A nest that hatches a baby raptor every few seconds, two more when it breaks.'], mage: ['Frost Mage', 'Chills everyone around on arrival; ice bolts burst and slow the whole group.'], hunter: ['Dragon Hunter', 'A heavy crossbow with the longest reach of any fighter.'], healer: ['Herbal Healer', 'A support hero: she never fights, she walks behind your fighters and heals them, the lanterns and buildings from afar, more with every level. Lanterns and buildings under threat get a shield for a while.'], assassin: ['Shadow Striker', 'Very fast, cuts hard, but cannot take many hits.'], trex: ['Tyrant Rex', 'The biggest dinosaur: huge bites, very tough.'], elder: ['Ancient Dragon', 'A huge flying dragon whose fire splashes groups.'], catapult: ['Catapult', 'A building that hurls boulders across the stream for 30 s. Cannot hit what stands right next to it.'], freeze: ['Frost Seal', 'Spell: freezes everything in the area, longer with every level.'], meteor: ['Meteor', 'Spell: a slow falling rock that crushes a small area.'], lancer: ['Lance Knight', 'After a long enough run he charges: twice as fast, and the first strike hits twice as hard.'], ankylo: ['Armored Ankylo', 'Thick armour takes 30% off every hit; its tail club hits whole groups.'], sapper: ['Sappers', 'Two sappers run for lanterns and buildings, then blow up.'], drummer: ['War Drummer', 'The drum makes nearby friends fight and move faster, more with every level.'], paladin: ['Silver Paladin', 'Heavy armour takes 30% off every hit; a steady sword.'], firebirds: ['Firebirds', 'Three flying birds that spit sparks at short range.'], mother: ['Raptor Mother', 'Tough and bites hard; when she falls, three baby raptors come out.'], spears: ['Spear Squad', 'Three spearmen whose long spears reach further than swords.'], wall: ['Stake Wall', 'A cheap building that does not fight: it blocks and pulls enemies for 25 s.'], cannon: ['Cannon Post', 'A building that fires round shot at ground fighters for 30 s.'], thunder: ['Thunderstrike', 'Spell: three bolts hit the three toughest targets in the area.'], spring: ['Healing Spring', 'Spell: heals every friend in the area, more with every level.'] },
  vi: { guard: ['Khiên Binh', 'Cận chiến, rất trâu: đứng chắn cho quân phía sau.'], sling: ['Ná Thủ', 'Hai người bắn ná từ xa, bắn được cả quân bay.'], raptors: ['Bầy Khủng Long Con', 'Năm con khủng long nhỏ, nhanh và rẻ. Sợ đòn lan.'], drakes: ['Rồng Nhí', 'Bốn chú rồng nhỏ biết bay, cắn mọi thứ. Quân đất cận chiến không với tới.'], trike: ['Khủng Long Ba Sừng', 'Cực trâu và chậm, chỉ húc đèn và công trình.'], potter: ['Thợ Ném Hũ Dầu', 'Ném hũ dầu cháy, lan trúng cả đám quân đất.'], dragon: ['Rồng Lửa', 'Bay, phun cầu lửa nổ lan vào cả quân đất lẫn quân bay.'], blade: ['Kiếm Khách Song Đao', 'Chém hai đao cực đau nhưng chậm tay. Khắc quân trâu.'], hut: ['Chòi Gác', 'Chòi có nỏ, bắn trong 35 giây. Kéo Khủng Long Ba Sừng đi lệch.'], fire: ['Mưa Pháo Hoa', 'Phép: pháo hoa trút xuống một vùng, sát thương lớn và hất văng quân nhỏ.'], cracker: ['Pháo Tép', 'Phép rẻ: sát thương nhỏ và làm choáng một chút.'], giant: ['Khổng Lồ Núi', 'To lớn và chậm: mỗi cú dậm đất trúng mọi thứ quanh mục tiêu.'], rider: ['Kỵ Sĩ Khủng Long', 'Hiệp sĩ cưỡi khủng long: chạy rất nhanh, lao thẳng vào đèn và công trình.'], ptero: ['Thằn Lằn Bay Thả Đá', 'Bay qua mọi thứ, thả đá tảng lên đèn và công trình.'], nest: ['Ổ Trứng Khủng Long', 'Cứ vài giây nở ra một con khủng long con, vỡ ổ thì nở thêm hai.'], mage: ['Pháp Sư Băng', 'Vừa ra sân đã làm lạnh xung quanh; băng nổ lan và làm chậm cả đám.'], hunter: ['Thợ Săn Rồng', 'Nỏ lớn, bắn xa nhất trong các quân.'], healer: ['Thầy Thuốc', 'Tướng hỗ trợ: không đánh nhau, chỉ đi sau quân mình, hồi máu cho quân, đèn và công trình từ xa, cấp càng cao hồi càng nhiều. Đèn và công trình bị đe dọa thì được che khiên một lúc.'], assassin: ['Sát Thủ Bóng Đêm', 'Cực nhanh, chém đau nhưng ít máu.'], trex: ['Khủng Long Bạo Chúa', 'Khủng long to nhất: cắn cực đau, cực trâu.'], elder: ['Rồng Cổ Đại', 'Rồng bay khổng lồ, lửa lan trúng cả đám.'], catapult: ['Máy Bắn Đá', 'Công trình ném đá tảng qua suối trong 30 giây. Không bắn được quân đứng sát bên.'], freeze: ['Băng Phong', 'Phép: đóng băng mọi thứ trong vùng, cấp càng cao càng lâu.'], meteor: ['Thiên Thạch', 'Phép: đá rơi chậm, nghiền nát một vùng nhỏ.'], lancer: ['Kỵ Sĩ Cầm Thương', 'Chạy đủ xa thì xung phong: nhanh gấp đôi, cú đâm đầu đau gấp đôi.'], ankylo: ['Khủng Long Giáp', 'Giáp dày đỡ bớt 30% sát thương, quật đuôi trúng cả đám.'], sapper: ['Lính Đặt Mìn', 'Hai lính lao thẳng tới đèn hoặc công trình rồi nổ tung.'], drummer: ['Tay Trống Trận', 'Tiếng trống giúp quân mình quanh đó đánh và chạy nhanh hơn, cấp càng cao càng nhanh.'], paladin: ['Hiệp Sĩ Giáp Bạc', 'Giáp nặng đỡ bớt 30% sát thương, chém chắc tay.'], firebirds: ['Chim Lửa', 'Ba con chim lửa biết bay, phun tia lửa ở tầm gần.'], mother: ['Khủng Long Mẹ', 'Trâu và cắn đau; khi ngã xuống thả ra ba con khủng long con.'], spears: ['Đội Giáo', 'Ba người cầm giáo dài, đâm được xa hơn kiếm.'], wall: ['Tường Cọc Gỗ', 'Công trình rẻ, không đánh, chỉ chắn và kéo quân địch trong 25 giây.'], cannon: ['Ụ Đại Bác', 'Công trình bắn đạn tròn vào quân đất trong 30 giây.'], thunder: ['Sấm Sét', 'Phép: ba tia sét đánh ba mục tiêu nhiều máu nhất trong vùng.'], spring: ['Suối Hồi Sinh', 'Phép: hồi máu cho mọi quân mình trong vùng, cấp càng cao hồi càng nhiều.'] },
};
Object.assign(CN.en, { pouncer: ['Sabertooth', 'Pounces on each new target from range: nothing can hurt it in the air and that first hit is doubled.'], bats: ['Vampire Bats', 'Four fast flying bats; every bite heals the bat.'], shaman: ['Storm Shaman', 'His lightning jumps through three targets, flyers too, and stuns them for a moment.'], forge: ['Fire Forge', 'A building whose flame burns hotter the longer it holds one target. Melts big fighters.'], turtle: ['Powder Turtle', 'Tough and slow; when it falls, the keg on its back blows up everything near.'], balloon: ['Bomb Balloon', 'Floats straight to lanterns and buildings and drops heavy bombs. Explodes when shot down.'], golem: ['Stone Golem', 'Huge; only hits lanterns and buildings. When it breaks it blasts and splits into two Pebble Golems.'], pebble: ['Pebble Golem', 'A small golem left when a Stone Golem breaks.'], mole: ['Tunnel Mole', 'Can be played anywhere on the field, even behind enemy lanterns. Hits lanterns more softly.'], geckos: ['Tiny Geckos', 'Three geckos for 1 energy: lure enemies or swarm a shooter.'], arrows: ['Arrow Rain', 'Covers a wide area and wipes out swarms, flyers too.'], mud: ['Mud Pit', 'Slows every enemy in the area, longer with every level.'], twin: ['Twin Potion', 'Copies every fighter and building of your team in the area. A copy is just as strong but falls to the third hit, whatever its size.'], rage: ['War Horn', 'Leaves a pink zone: your fighters inside run and hit much faster and can\'t be stunned or thrown back, and your buildings spawn faster. Every level makes it stronger and longer.'] });
Object.assign(CN.vi, { pouncer: ['Hổ Răng Kiếm', 'Vồ từ xa vào mỗi mục tiêu mới: lúc đang vồ không ai đánh trúng, cú vồ đầu đau gấp đôi.'], bats: ['Bầy Dơi Hút Máu', 'Bốn con dơi bay nhanh, mỗi cú cắn hút máu hồi cho chính nó.'], shaman: ['Pháp Sư Sấm', 'Tia sét nảy qua ba mục tiêu, trúng cả quân bay và làm khựng lại.'], forge: ['Lò Lửa Thần', 'Công trình phun lửa, đốt một mục tiêu càng lâu càng nóng. Khắc quân trâu.'], turtle: ['Rùa Thùng Thuốc Nổ', 'Trâu và chậm; khi chết, thùng thuốc trên lưng nổ tung cả đám xung quanh.'], balloon: ['Khinh Khí Cầu', 'Bay thẳng tới đèn và công trình, thả bom rất đau. Bị bắn rơi cũng nổ.'], golem: ['Người Đá Khổng Lồ', 'Siêu trâu, chỉ đánh đèn và công trình. Khi vỡ thì nổ và tách thành hai Người Đá Con.'], pebble: ['Người Đá Con', 'Người đá nhỏ còn lại khi Người Đá Khổng Lồ vỡ.'], mole: ['Chuột Chũi Đào Hầm', 'Thả được ở bất cứ đâu trên sân, kể cả sau đèn địch. Đánh đèn yếu hơn.'], geckos: ['Thằn Lằn Tí Hon', 'Ba con thằn lằn chỉ 1 năng lượng: dụ địch hoặc vây quân bắn xa.'], arrows: ['Mưa Tên', 'Phủ vùng rất rộng, quét sạch bầy quân nhỏ, cả quân bay.'], mud: ['Hố Bùn', 'Làm chậm mọi quân địch trong vùng, cấp càng cao càng lâu.'], twin: ['Thuốc Nhân Bản', 'Nhân đôi mọi quân và nhà của mình trong vùng. Bản sao mạnh y như thật nhưng trúng đủ 3 đòn là tan, dù to hay nhỏ.'], rage: ['Tù Và Xung Trận', 'Tạo vùng hồng: quân mình đứng trong đó chạy và đánh nhanh hơn hẳn, không bị choáng hay hất văng, nhà đẻ quái cũng nhanh hơn. Cấp càng cao càng nhanh và càng lâu.'] });
Object.assign(CN.en, { crypt: ['Bone Crypt', 'Raises a Skeleton Soldier every 3 seconds, and four more when it falls.'], batcave: ['Bat Cave', 'Two Vampire Bats fly out every 5 seconds; three more when the cave falls.'], tigerden: ['Sabertooth Den', 'A Sabertooth prowls out every 9 seconds.'], knighthall: ['Knight Hall', 'Sends out a Shield Guard every 9 seconds: a wall of tanks for your horde.'], general: ['War General', 'Leads from the front: nearby friends are faster, and he calls two Recruits every 7 seconds.'], brachio: ['Longneck Carrier', 'A huge longneck that walks only at lanterns and buildings. When it falls, its two Slingers jump off and keep fighting.'], impstorm: ['Imp Storm', 'Spell: for 6 seconds, Imps keep flying out of a rift in the area.'], lair: ['Dragon Lair', 'Two Dragonlings fly out every 6 seconds; two more when the lair falls.'], slingtower: ['Slinger Tower', 'A watchtower that sends out a Slinger every 6 seconds.'], caller: ['Dragon Caller', 'Throws fireballs that splash, and calls two Dragonlings to his side every 7 seconds.'], boneking: ['Bone King', 'A huge skeleton king: tough, hits a crowd, raises four Skeleton Soldiers every 5 seconds and six more when he falls.'], reinforce: ['Reinforcements', 'Spell: four Recruits land anywhere on the field.'], workshop: ['Golem Workshop', 'Every 10 seconds it shapes a Stone Guardian, a tough golem that walks straight at lanterns and soaks hits for your horde. One more comes out when it falls.'], stoneguard: ['Stone Guardian', ''], barracks: ['Barracks', 'Sends out two club-wielding Recruits every 6 seconds.'], portal: ['Imp Portal', 'Lets out a flying Imp every 3.5 seconds; imps hit flyers too.'], hive: ['Wasp Hive', 'Two wasps buzz out every 4.5 seconds and sting flyers too.'], witch: ['Summoning Witch', 'Her hex splashes the whole group around its target, and every 6 seconds she raises three Skeleton Soldiers around her.'], herder: ['Dino Herder', 'Whistles up two baby raptors every 6 seconds, and two more when the herder falls.'], pump: ['Energy Well', 'Keeps giving you extra energy, faster with every level. Keep it at the back.'], graves: ['Raise the Dead', 'For 10 seconds Skeleton Soldiers keep climbing out of the ground in the area. Drop it on a lantern.'], poison: ['Poison Bog', 'An 8-second bog that keeps draining and slowing enemies, lanterns too.'], tornado: ['Whirlwind', 'Pulls every enemy in the area toward its centre. Bunch them up for splash.'], barrel: ['Raider Barrel', 'Throw a barrel anywhere on the field; three Raiders jump out.'], warlord: ['Hammer Warlord', 'Lands with a crushing slam, leaps at targets, and every swing hits a crowd.'], ghost: ['Phantom Blade', 'Invisible while not attacking: lanterns and enemies cannot aim at it.'], magma: ['Magma Beast', 'A very tough flyer that only hits lanterns and buildings. When it dies it bursts into six Embers.'], cart: ['Siege Cart', 'Gathers power, then fires one huge splash shot that tears through a whole group and throws the survivors back. 3.5 seconds between shots; a stun breaks the charge.'],
  skel: ['Skeleton Soldier', ''], imp: ['Imp', ''], recruit: ['Recruit', ''], wasp: ['Wasp', ''], raider: ['Raider', ''], ember: ['Ember', ''], lampcart: ['Lantern Cart', ''] });
Object.assign(CN.vi, { crypt: ['Hầm Mộ Xương', 'Cứ 3 giây gọi một Lính Xương lên. Sập thì thả ra thêm bốn con.'], batcave: ['Hang Dơi', 'Cứ 5 giây bay ra hai Bầy Dơi Hút Máu; hang sập thì ra thêm ba con.'], tigerden: ['Hang Hổ Răng Kiếm', 'Cứ 9 giây một con Hổ Răng Kiếm lao ra.'], knighthall: ['Sảnh Hiệp Sĩ', 'Cứ 9 giây cho ra một Khiên Binh: một hàng tank đi đầu cho cả bầy.'], general: ['Đại Tướng', 'Đi đầu dẫn quân: quân quanh mình nhanh hơn, cứ 7 giây gọi hai Lính Mới.'], brachio: ['Khủng Long Cổ Dài Chở Quân', 'Khủng long cổ dài khổng lồ, chỉ đi đánh đèn và công trình. Ngã xuống thì hai Ná Thủ trên lưng nhảy xuống đánh tiếp.'], impstorm: ['Bão Tiểu Quỷ', 'Phép: trong 6 giây, Tiểu Quỷ liên tục bay ra từ khe nứt trong vùng.'], lair: ['Hang Rồng', 'Cứ 6 giây bay ra hai Rồng Nhí; hang sập thì ra thêm hai con.'], slingtower: ['Tháp Ná Thủ', 'Tháp canh cứ 6 giây cho ra một Ná Thủ.'], caller: ['Pháp Sư Gọi Rồng', 'Ném cầu lửa nổ lan, cứ 7 giây gọi hai Rồng Nhí bay quanh mình.'], boneking: ['Vua Xương', 'Vua xương khổng lồ: trâu, chém trúng cả đám, cứ 5 giây gọi bốn Lính Xương, chết thì ra thêm sáu con.'], reinforce: ['Quân Tiếp Viện', 'Phép: bốn Lính Mới rơi xuống bất cứ đâu trên sân.'], workshop: ['Xưởng Người Đá', 'Cứ 10 giây nặn ra một Hộ Vệ Đá trâu bò, đi thẳng tới đèn và hứng đòn cho cả bầy quái. Sập thì ra thêm một con.'], stoneguard: ['Hộ Vệ Đá', ''], barracks: ['Doanh Trại', 'Cứ 6 giây cho ra hai Lính Mới cầm chùy.'], portal: ['Cổng Quỷ', 'Cứ 3,5 giây thả ra một Tiểu Quỷ biết bay, đánh được cả quân bay.'], hive: ['Tổ Ong Bắp Cày', 'Cứ 4,5 giây bay ra hai con ong, đốt cả quân bay.'], witch: ['Phù Thủy Triệu Hồi', 'Bắn phép từ xa, nổ lan trúng cả đám quanh mục tiêu. Cứ 6 giây gọi ba Lính Xương quanh mình.'], herder: ['Người Chăn Khủng Long', 'Cứ 6 giây huýt sáo gọi thêm hai khủng long con, ngã xuống thì ra thêm hai con nữa.'], pump: ['Giếng Năng Lượng', 'Cứ một lúc lại cho thêm 1 năng lượng, cấp càng cao càng nhanh. Đặt ở phía sau cho khó bị phá.'], graves: ['Gọi Hồn', 'Trong 10 giây, Lính Xương liên tục chui lên trong vùng. Thả lên đèn địch.'], poison: ['Đầm Độc', 'Vùng độc 8 giây: liên tục rút máu và làm chậm quân địch, cả đèn.'], tornado: ['Lốc Xoáy', 'Hút mọi quân địch trong vùng về giữa. Gom chúng lại cho đòn lan.'], barrel: ['Thùng Cướp Rừng', 'Ném thùng tới bất cứ đâu trên sân; ba tên Cướp Rừng nhảy ra.'], warlord: ['Chiến Tướng Búa Tạ', 'Rơi xuống đập lan cả vùng, nhảy bổ vào mục tiêu, mỗi búa trúng cả đám.'], ghost: ['Bóng Ma Kiếm Sĩ', 'Tàng hình khi không đánh: đèn và quân địch không nhắm được.'], magma: ['Hỏa Thú Bay', 'Quái bay siêu trâu, chỉ đánh đèn và công trình. Chết thì vỡ ra sáu Đốm Lửa.'], cart: ['Xe Đại Pháo', 'Tụ lực rồi bắn một phát cực đau, nổ lan cả đám, hất văng quân còn sống. Cứ 3,5 giây một phát; bị choáng thì phải tụ lại.'],
  skel: ['Lính Xương', ''], imp: ['Tiểu Quỷ', ''], recruit: ['Lính Mới', ''], wasp: ['Ong Bắp Cày', ''], raider: ['Cướp Rừng', ''], ember: ['Đốm Lửa', ''], lampcart: ['Xe Đèn', ''] });
Object.assign(CN.en, {
  maiden: ['Fire-Arrow Maiden', 'Shoots burning arrows from 9 tiles away, further than a lantern can reach. Each one hits a whole group, but she falls to almost anything that gets close.'],
  roll: ['Rolling Bronze Drum', 'Placed on your own side, it rolls straight ahead over everything on the ground, hurting it and knocking light fighters back.'],
  sundrake: ['Sunbeam Drake', 'A flyer with a sunbeam that keeps getting hotter on the same target. It melts giants; swarms distract it.'],
  countess: ['Bat Countess', 'Cuts hard with her scythe up close and keeps calling Vampire Bats. One more flies out when she falls.'],
  piercer: ['Cloud Piercer', 'His arrow of light goes through everyone in a 10-tile line, even a lantern behind the fighters, and gives him health back. Smoke does not stop him.'],
  angler: ['River Angler', 'Casts a hook up to 6.5 tiles away and drags a ground enemy to him, stunned. Against a lantern or a building he pulls himself there.'],
  toadmum: ['Toad Enchantress', 'Curses what she hits. A cursed enemy that dies within 5 seconds comes back as a toad fighting for you.'],
  everbird: ['Everflame Bird', 'Bursts into flames when it dies and leaves an egg. If nobody breaks the egg in time, the bird is born again.'],
  logger: ['Berserk Woodcutter', 'Two axes and very fast feet. When he falls he drops a War Horn: your fighters inside run and hit faster.'],
  ironhorse: ['Iron Horse Hero', 'A village boy on a fire-breathing iron horse. Every enemy he defeats makes him bigger, tougher and stronger, with no limit.'],
  toad: ['Toad', ''], egg: ['Fire Egg', ''] });
Object.assign(CN.vi, {
  maiden: ['Nàng Tiễn Lửa', 'Bắn tên lửa từ xa 9 ô, xa hơn cả tầm của đèn. Mỗi mũi tên trúng cả đám, nhưng máu rất mỏng, bị áp sát là chết.'],
  roll: ['Trống Đồng Lăn', 'Đặt bên sân nhà, trống lăn thẳng về phía trước, cán mọi thứ dưới đất và đẩy lùi quân nhỏ.'],
  sundrake: ['Rồng Tia Nắng', 'Bay và chiếu một tia nắng, chiếu càng lâu vào một mục tiêu càng nóng. Khắc tinh của khổng lồ, nhưng sợ bầy đông.'],
  countess: ['Nữ Bá Tước Dơi', 'Chém lưỡi hái rất đau ở cận chiến và liên tục gọi Dơi Hút Máu. Khi chết bay ra thêm một con.'],
  piercer: ['Cung Thủ Xuyên Mây', 'Mũi tên ánh sáng xuyên qua mọi quân địch trên một đường dài 10 ô, trúng cả đèn phía sau, và hút máu về cho mình. Khói cũng không cản được.'],
  angler: ['Ông Lão Thả Câu', 'Quăng lưỡi câu xa 6,5 ô kéo một quân địch dưới đất về sát mình và làm nó choáng. Gặp đèn hay công trình thì tự kéo mình tới đó.'],
  toadmum: ['Bà Đồng Cóc', 'Yểm bùa quân địch trúng đòn. Con nào chết trong 5 giây sau đó sẽ biến thành cóc đánh cho phe mình.'],
  everbird: ['Phượng Hoàng Lửa', 'Khi chết thì bùng nổ và để lại quả trứng. Nếu không ai đập vỡ trứng kịp, nó sống lại.'],
  logger: ['Tiều Phu Nổi Loạn', 'Hai tay hai rìu, chạy rất nhanh. Khi chết để lại vùng hồng: quân mình đứng trong đó chạy nhanh, đánh nhanh hơn.'],
  ironhorse: ['Dũng Sĩ Ngựa Sắt', 'Cậu bé làng cưỡi ngựa sắt phun lửa, tay cầm tre. Mỗi lần hạ một quân địch lại lớn thêm, trâu hơn và mạnh hơn, không giới hạn.'],
  toad: ['Cóc', ''], egg: ['Trứng Lửa', ''] });
Object.assign(CN.en, {
  drumgiant: ['Thunderdrum Giant', 'A stone giant with a bronze drum. Hit him up close and lightning strikes back.'],
  hydra: ['Three-Headed Dragon', 'Each head spits fire at its own target, on the ground or in the air: up to three enemies at once.'],
  elephant: ['Elephant Lady', 'A war elephant that tramples groups. When it falls, its rider jumps down and fights on with two swords.'],
  foxlady: ['Nine-Tailed Fox', 'Her orb charms: an enemy fighter left with less than 30% health changes sides and fights for you. Bosses and copies are immune.'],
  puppeteer: ['Water Puppeteer', 'Keeps sending wooden puppets out to fight for him.'],
  boxer: ['Bamboo Boxer', 'Very fast fists. Every third punch does triple damage and throws light fighters back.'],
  serpent: ['River Serpent', 'Swims straight across the stream: it never needs a bridge, so it shows up where nobody waits.'],
  stego: ['Spiketail Dino', 'Sweeps its spiked tail all the way round and hits everything on the ground near it.'],
  ramhead: ['Ram-Head Dino', 'Charges head first: the first hit doubles, stuns for 1 second and shoves light fighters away.'],
  rattan: ['Rattan Shields', 'Three soldiers behind woven shields. A shield takes one whole blow however big, so big hits are wasted on them.'],
  kiteboy: ['Kite Boy', 'Rides a kite and throws lightning at two targets at once, stunning each for a moment.'],
  snowman: ['Snowman', 'Cheap and tough, walks straight to lanterns. When it breaks, everyone around is slowed.'],
  kiln: ['Clay Soldier Kiln', 'Fires a Clay Soldier with a shield every 6.5 seconds; two more when it falls.'],
  bigbow: ['Turtle-Claw Crossbow', 'Shoots two bolts at once, 11 tiles far: it reaches a lantern from your own side. They jump through groups, and every third shot bursts: the bigger they are the more it hurts.'],
  quake: ['Earthquake', 'Shakes the ground for 3 seconds: slows walkers and does 3.5× damage to buildings. Flyers do not feel it.'],
  ward: ['Guardian Charm', 'Gives your fighters, buildings and lanterns in the area a thick shield that soaks up damage first. The more health, the thicker the shield. While it holds, fighters can\'t be stunned or thrown back.'],
  fanboy: ['Palm-Fan Boy', 'One wave of his fan clears smoke and shows who hides in it. The gust hits a whole group and pushes it back.'],
  smoke: ['Smoke Bomb', 'A cloud of smoke: nobody can aim at your fighters inside, even while they strike. A lantern inside the smoke can\'t shoot.'],
  toadboy: ['Toad Apprentice', 'While he lives: he heals your toads, friends who fall become toads too, and the curse jumps from a dead enemy to those close by.'],
  toadking: ['Purple Toad King', 'A giant toad that walks in front. Cursed enemies that die near him heal him and come back as Purple Toads, twice as strong.'],
  tadjar: ['Tadpole Jar', 'While it stands, every cursed enemy that dies leaves more toads: 2 from a small one, 4 from a big one.'],
  toadgirl: ['Toad Flute Girl', 'Plays for the toads: each toad that comes near her gets a shield and hits lanterns harder for good.'],
  gulper: ['Toad Gulper', ''], sweeper: ['Broom Monk', ''], warden: ['Lantern Warden', ''], ptoad: ['Purple Toad', ''], puppet: ['Puppet', ''], clay: ['Clay Soldier', ''], warlady: ['Sword Lady', ''] });
Object.assign(CN.vi, {
  drumgiant: ['Khổng Lồ Trống Sấm', 'Người đá khổng lồ đeo trống đồng. Ai lại gần đánh nó đều bị sét giật ngược, kể cả đèn.'],
  hydra: ['Rồng Ba Đầu', 'Mỗi cái đầu phun lửa vào một mục tiêu riêng, dưới đất hay trên trời: một lúc đánh được ba quân địch.'],
  elephant: ['Nữ Tướng Cưỡi Voi', 'Voi chiến giẫm cả đám. Khi voi ngã, nữ tướng nhảy xuống cầm song kiếm đánh tiếp.'],
  foxlady: ['Hồ Ly Chín Đuôi', 'Ngọc mê hoặc: quân địch còn dưới 30% máu mà trúng đòn sẽ đổi phe, đánh cho mình. Trùm và bản sao không bị.'],
  puppeteer: ['Nghệ Nhân Rối Nước', 'Đứng sau thả rối gỗ ra đánh liên tục.'],
  boxer: ['Võ Sư Tay Tre', 'Đấm rất nhanh. Cứ cú thứ ba lại đau gấp ba và hất văng quân nhỏ.'],
  serpent: ['Thuồng Luồng', 'Bơi thẳng qua sông, không cần đi cầu, nên hay xuất hiện ở chỗ không ai canh.'],
  stego: ['Khủng Long Quét Đuôi', 'Quật cái đuôi gai một vòng, trúng mọi quân dưới đất đứng gần nó.'],
  ramhead: ['Khủng Long Húc Đầu', 'Lấy đà húc: cú đầu đau gấp đôi, làm choáng 1 giây và đẩy văng quân nhỏ.'],
  rattan: ['Đội Khiên Mây', 'Ba lính cầm khiên mây. Khiên đỡ trọn cú đánh làm nó vỡ, dù to cỡ nào, nên đòn nặng đánh vào rất phí.'],
  kiteboy: ['Cậu Bé Thả Diều', 'Cưỡi diều, ném sét từ trên trời xuống.'],
  snowman: ['Người Tuyết', 'Rẻ mà trâu, đi thẳng tới đèn. Khi vỡ ra làm chậm mọi quân địch xung quanh.'],
  kiln: ['Lò Gốm Binh', 'Cứ 6,5 giây nung xong một Lính Đất Nung có khiên. Sập thì ra thêm hai người.'],
  bigbow: ['Nỏ Thần Móng Rùa', 'Bắn liên tục 2 tên một lúc, xa tới 11 ô: đặt bên sân nhà vẫn tới đèn. Tên nảy qua cả đám, cứ phát thứ ba thì nổ, địch càng trâu càng đau.'],
  quake: ['Động Đất', 'Rung đất 3 giây: làm chậm quân đi bộ, đánh công trình đau gấp 3,5 lần. Quân bay không sao.'],
  ward: ['Bùa Hộ Thân', 'Cho quân, công trình và đèn của mình trong vùng một lớp khiên dày, đòn đánh trừ vào khiên trước. Càng nhiều máu khiên càng dày. Còn khiên thì quân không bị choáng hay hất văng.'],
  fanboy: ['Thằng Bờm Quạt Mo', 'Phẩy quạt mo là tan khói, quân đang nấp lộ ra. Gió quạt trúng cả đám và thổi lùi địch.'],
  smoke: ['Bom Khói', 'Thả một đám khói: không ai nhắm được quân mình ở trong, kể cả lúc đang đánh. Đèn nằm trong khói thì không bắn được.'],
  toadboy: ['Đệ Tử Đồng Cóc', 'Khi cậu còn sống: hồi máu cho cóc, quân mình ngã xuống cũng hóa thành cóc, và bùa lây từ con địch vừa chết sang đám đứng gần.'],
  toadking: ['Cóc Tía Kiện Trời', 'Con cóc khổng lồ đi trước đỡ đòn. Quân dính bùa chết gần nó thì nó hồi máu, và chúng hóa thành Cóc Tía Con mạnh gấp đôi.'],
  tadjar: ['Chum Nòng Nọc', 'Khi chum còn đứng, quân dính bùa chết ra nhiều cóc hơn: con nhỏ ra 2, con to ra 4.'],
  toadgirl: ['Cô Bé Chăn Cóc', 'Thổi sáo cho cóc nghe: con cóc nào tới gần cô sẽ có khiên và đánh đèn đau hơn tới hết đời.'],
  gulper: ['Khủng Long Nuốt Cóc', ''], sweeper: ['Sư Quét Chùa', ''], warden: ['Hộ Pháp Giữ Đèn', ''], ptoad: ['Cóc Tía Con', ''], puppet: ['Con Rối', ''], clay: ['Lính Đất Nung', ''], warlady: ['Nữ Kiếm', ''] });
Object.assign(TX.en, { reg_storm: 'Thunder Highlands', reg_delta: 'Lantern Delta', reg_tombs: 'Terracotta Tombs', reg_foxwood: 'Fox Spirit Wood', reg_dragons: 'Dragon Isles', reg_heaven: 'Gate of Heaven',
  mod_storm: 'Lightning strikes your toughest fighter every 11 s and stuns it.', mod_ambush: 'Three raiders jump out on your side every 27 s.', mod_armor: 'Every fighter of the computer starts with a shield worth 30% of its health.', mod_decay: 'Your lanterns slowly burn down, to 35% at the lowest.', mod_rise: 'Each small lantern you put out is lit again once, 40 s later, with half its health.', ambB: 'Ambush on your side!', riseB: 'An enemy lantern is lit again!' });
Object.assign(TX.vi, { reg_storm: 'Cao Nguyên Sấm', reg_delta: 'Đồng Bằng Hoa Đăng', reg_tombs: 'Lăng Mộ Đất Nung', reg_foxwood: 'Rừng Hồ Ly', reg_dragons: 'Quần Đảo Rồng', reg_heaven: 'Cổng Trời',
  mod_storm: 'Cứ 11 giây sét đánh vào quân trâu nhất của bạn và làm nó choáng.', mod_ambush: 'Cứ 27 giây ba Cướp Rừng nhảy ra ngay bên sân của bạn.', mod_armor: 'Mọi quân của máy ra trận có sẵn khiên bằng 30% máu.', mod_decay: 'Đèn của bạn cháy mòn dần, thấp nhất còn 35%.', mod_rise: 'Mỗi đèn nhỏ của máy bị hạ sẽ sáng lại một lần sau 40 giây, với nửa máu.', ambB: 'Có phục kích bên sân bạn!', riseB: 'Đèn của máy sáng lại!' });
Object.assign(TX.en, { reg_coral: 'Coral Bay', reg_bamboo: 'Swordsman Bamboo Wood', reg_volcano: 'Volcano Island', reg_icefall: 'Frozen River', reg_market: 'Three-Bridge Market', reg_pass: 'The Single Bridge', reg_bog: 'Poison Fen', reg_bloodcave: 'Blood Bat Cave', reg_clockwork: 'Powder Works', reg_savanna: 'Raging Savanna', reg_bronze: 'Bronze Bell City', reg_rift: 'The Rift', reg_aurora: 'Aurora Land', reg_sunken: 'Sunken Palace', reg_inferno: 'Lava Abyss', reg_starsea: 'Sea of Stars', reg_throne: 'Hall of the Eternal Lantern',
  mod_tide: 'Every 24 s a flood sweeps ground fighters near the stream back, on both sides, and slows them. Giants and swimmers stand firm.', mod_champ: 'Every 4th time the computer drops fighters they are Champions: almost twice the health and 35% more damage.', mod_geyser: 'Every 9 s three pillars of fire burst out, burning and throwing ground fighters of both sides. Watch the circles.', mod_icy: 'The stream is frozen: everyone walks straight across, no bridge needed.', mod_mid: 'A third bridge in the middle leads straight to the big lantern. The computer uses it too.', mod_lone: 'There is only one bridge, in the middle, and all ground fighters must take it.', mod_miasma: 'Poison air: your fighters lose 1.3% of their health every second, down to 20%.', mod_vamp: 'The computer\'s fighters drink blood: each hit heals them for 35% of its damage.', mod_burst: 'The computer\'s fighters explode when they die and burn everyone close by.', mod_fury: 'Below half health, the computer\'s fighters go wild: they hit and run 50% faster.', mod_hush: 'Every 26 s one of your lanterns falls asleep for 8 s and cannot shoot.', mod_gate: 'Every 30 s a rift opens and a strong fighter of the computer steps out in front of a bridge, for free.',
  tideB: 'The flood is coming!', hushB: 'One of your lanterns fell asleep!', gateB: 'A rift opens!', mainB: 'The big lantern strikes back!', chap: 'Chapter {n}: stages {a} to {b}' });
Object.assign(TX.vi, { reg_coral: 'Vịnh San Hô', reg_bamboo: 'Rừng Trúc Kiếm Khách', reg_volcano: 'Đảo Núi Lửa', reg_icefall: 'Sông Băng', reg_market: 'Chợ Nổi Ba Cầu', reg_pass: 'Cầu Độc Đạo', reg_bog: 'Đầm Khí Độc', reg_bloodcave: 'Hang Dơi Máu', reg_clockwork: 'Xưởng Thuốc Nổ', reg_savanna: 'Thảo Nguyên Cuồng Nộ', reg_bronze: 'Thành Chuông Đồng', reg_rift: 'Khe Nứt Không Gian', reg_aurora: 'Miền Cực Quang', reg_sunken: 'Thủy Cung', reg_inferno: 'Vực Dung Nham', reg_starsea: 'Biển Sao', reg_throne: 'Điện Đèn Vĩnh Hằng',
  mod_tide: 'Cứ 24 giây nước lũ dâng: quân dưới đất ở gần sông của cả hai bên bị cuốn lùi và bị chậm. Khổng lồ và quân biết bơi đứng vững.', mod_champ: 'Cứ 4 lần thả quân, máy có một lần ra Quán Quân: máu gần gấp đôi, đánh đau hơn 35%.', mod_geyser: 'Cứ 9 giây có 3 cột lửa phun lên, đốt và hất văng quân dưới đất của cả hai bên. Thấy vòng tròn thì tránh.', mod_icy: 'Sông đóng băng: quân đi thẳng qua sông ở mọi chỗ, không cần cầu.', mod_mid: 'Có cây cầu thứ ba ở giữa, dẫn thẳng tới đèn lớn. Máy cũng dùng cầu này.', mod_lone: 'Chỉ có một cây cầu ở giữa, mọi quân dưới đất phải đi qua đó.', mod_miasma: 'Khí độc: quân của bạn mất dần 1,3% máu mỗi giây, thấp nhất còn 20%.', mod_vamp: 'Quân của máy hút máu: hồi 35% sát thương mỗi đòn đánh.', mod_burst: 'Quân của máy chết là nổ, đốt mọi quân đứng gần.', mod_fury: 'Quân của máy còn dưới nửa máu thì nổi điên: đánh và chạy nhanh hơn 50%.', mod_hush: 'Cứ 26 giây một đèn của bạn ngủ quên 8 giây, không bắn được.', mod_gate: 'Cứ 30 giây một cổng không gian mở ra, thả miễn phí một quân mạnh của máy ngay trước cầu.',
  tideB: 'Nước lũ sắp tới!', hushB: 'Một đèn của bạn ngủ quên!', gateB: 'Cổng không gian mở ra!', mainB: 'Đèn lớn nổi giận!', chap: 'Chương {n}: ải {a} đến {b}' });
Object.assign(TX.en, { roomT: 'Room', leaveRm: 'Leave room', rmInv: 'Send this link or code to your partner. The same link keeps working, and once you are both in, you stay in the room after every battle.', rmYou: '{p} (you)', rmWait: 'Waiting for your partner', rmOk: 'in the room', rmEd: 'building a deck', rmOff: 'lost the connection, waiting for them', rmGo: '⚔️ Start, both of you go in', rmPick: 'Next battle: {s}', rmGw: 'When the host starts, you go straight into the battle.', rmPlay: 'A battle is on', rmIn: 'Go into the battle', rmEnd: 'looking at the result', mateRm: '{p} is in the room!', hostLob: '{p} went back to the lobby.', roomShut: 'The host closed the room.', mateBye: '{p} left the room.', mateAway: 'in the lobby' });
Object.assign(TX.vi, { roomT: 'Phòng', leaveRm: 'Rời phòng', rmInv: 'Gửi link hoặc mã này cho đồng đội. Link dùng lại được nhiều ngày, và khi đã vào thì cả hai ở luôn trong phòng, hết trận không phải nhập lại mã.', rmYou: '{p} (bạn)', rmWait: 'Đang chờ đồng đội vào', rmOk: 'đã vào phòng', rmEd: 'đang xếp bộ bài', rmOff: 'mất kết nối, đang chờ vào lại', rmGo: '⚔️ Bắt đầu, cả hai cùng vào', rmPick: 'Trận tới: {s}', rmGw: 'Chủ phòng bấm bắt đầu là bạn vào trận luôn.', rmPlay: 'Trận đang diễn ra', rmIn: 'Vào trận', rmEnd: 'đang xem kết quả', mateRm: '{p} đã vào phòng!', hostLob: '{p} đã về sảnh.', roomShut: 'Chủ phòng đã đóng phòng.', mateBye: '{p} đã rời phòng.', mateAway: 'đang ở sảnh' });
Object.assign(TX.en, { bigB: 'Giants are coming!', hunt_gulper: 'Toad Gulper is hungry!', hunt_sweeper: 'Broom Monk clears the way!', hunt_warden: 'Lantern Warden wakes up!',
  duoInfo: 'With two players the computer gets {n} free giant(s) every {t} s.', huntInfo: 'The computer calls hunters: the Toad Gulper swallows toads whole, the Broom Monk sweeps crowds away, the Lantern Warden stuns whoever sneaks up on a lantern.' });
Object.assign(TX.vi, { bigB: 'Quân khủng kéo tới!', hunt_gulper: 'Khủng Long Nuốt Cóc!', hunt_sweeper: 'Sư Quét Chùa ra tay!', hunt_warden: 'Hộ Pháp Giữ Đèn!',
  duoInfo: 'Chơi 2 người: cứ {t} giây máy có thêm {n} quân khủng.', huntInfo: 'Máy biết gọi thợ săn: Khủng Long Nuốt Cóc nuốt chửng cóc, Sư Quét Chùa quét sạch quân đông, Hộ Pháp Giữ Đèn đánh choáng ai cắn trộm đèn.' });
Object.assign(TX.en, { st_summon: 'Summoners', aiTag2: '2 computers · {d}', aiStyleB: 'Second computer: {s}', wakeInfo: 'The computer\'s lanterns have the same health as yours. If the big one loses {p}% of its health within {t} s it closes a shield and throws your fighters back, {n} times at most. Steady damage does not wake it.' }); Object.assign(TX.vi, { st_summon: 'Triệu hồi quái', aiTag2: '2 máy · {d}', aiStyleB: 'Máy thứ hai: {s}', wakeInfo: 'Đèn của máy có lượng máu bằng đèn của bạn. Đèn lớn mất {p}% máu trong {t} giây thì bật khiên và hất quân bạn ra, tối đa {n} lần. Đánh từ từ thì khiên không bật.' });
Object.assign(TX.en, {
  modeL: 'Mode', m_quick: 'Quick', m_camp: 'Campaign', m_waves: 'Defence', goldL: '🪙 {g} gold', roleL: 'Your role',
  r_summoner: 'Summoner', r_warlord: 'Warlord', r_mage: 'Mage', r_quarter: 'Quartermaster', r_medic: 'Medic', r_shadow: 'Shadow', r_beast: 'Beast Tamer', r_keeper: 'Lamp Keeper', r_horde: 'Horde Chief', r_necro: 'Necromancer', r_archer: 'Marksman', r_guard: 'Ironclad', r_vanguard: 'Vanguard', r_thief: 'Fire Thief', r_titan: 'Overlord',
  rd_summoner: 'Buildings last 30% longer and spawn 25% faster.', rd_warlord: 'Troops get 15% more health and hit 10% harder.', rd_mage: 'Spells hit 30% harder.', rd_quarter: 'Energy refills 20% faster; a 2⚡ gift to your partner arrives as 3⚡.', rd_medic: 'Every 3 s your wounded troops get 5% of their health back.', rd_shadow: 'Troops you play stay unseen for 4 s; a first blow struck from hiding hits 1.5× as hard.', rd_beast: 'Dinosaurs, dragons and animals get 25% more health and hit 20% harder.', rd_keeper: 'Your side\'s lanterns get 40% more health and shoot 80% harder.', rd_horde: 'Cards that bring 3 or more troops bring extra ones: 3 become 4, 6 become 8.', rd_necro: 'Troops from cards of 1 or 2 rise again as 1 to 3 skeletons; the dearer the card, the more.', rd_archer: 'Ranged troops shoot 30% faster.', rd_guard: 'Troops from cards of 1 or 2 start with a shield worth 20% of their health.', rd_vanguard: 'Troops land twice as fast, then run and hit 35% faster for 6 s.', rd_thief: 'Every enemy troop that falls pays you 12% of its cost in energy.', rd_titan: 'Cards that cost 5 or more give 1⚡ back; their troops get 10% more health.', roleCh: 'Change', roleOk: 'Done', roleFit: 'Helps {n} of the {m} cards in your deck', roleAny: 'Works with any deck',
  reg_woods: 'Lantern Woods', reg_marsh: 'Misty Marsh', reg_peaks: 'Fire Peaks', reg_frost: 'Frost Plains', reg_citadel: 'Shadow Citadel', reg_sands: 'Ancient Sands', reg_jungle: 'Toad Jungle', reg_glacier: 'Endless Glacier', reg_graves: 'Midnight Graves', reg_sky: 'City in the Clouds', reg_hellforge: 'Hellforge', reg_void: 'The Void',
  mod_duel: 'Two computers with two decks fight you at once.', mod_fort: 'The computer builds free cannons and forges in front of its lanterns.', mod_meteor: 'A meteor falls on your side every 13 s. Watch the circle and spread out.', mod_snow: 'A blizzard every 22 s slows all your fighters for 4.5 s.', mod_undead: 'The computer\'s fallen fighters rise as skeletons.', mod_thief: 'A fog drains you: your energy refills 20% slower.', mod_mend: 'The computer\'s lanterns heal when left alone for 3 s.', mod_wrath: 'Each lantern you put out makes the computer 25% stronger.', mod_mirror: 'The computer brings {n} of the cards in your own deck.', mod_esc: 'The computer gets 5% stronger every 30 s. Be quick.', mod_shield: 'Its big lantern cannot be hurt until both small ones are out.', mod_dark: 'Night: you only see enemies near your fighters and lanterns.', mod_twin: 'Two bosses at once: {b} and {b2}, every 90 s.',
  mateHand: 'Cards of {p}: {c}', emoBtn: 'Send an emote or a line', emoOff: 'Mute the computer', emoOn: 'Unmute the computer', emoFc: 'Faces', emoTxt: 'Chat', waitE: 'It drops by itself once you have the energy. Tap the card to take it back.', e_haha: 'Haha', e_tease: 'Nyah nyah', e_cool: 'Cool', e_gg: 'Clap', e_love: 'Love it', e_proud: 'Champion', e_angry: 'Angry', e_cry: 'Crying', e_wow: 'Wow', e_scared: 'Scared', e_sleep: 'Sleepy', e_help: 'Help!', ko1: 'Nice!', ko2: 'Amazing!', ko3: 'Unstoppable!', ko4: 'GODLIKE!', lampDown: 'LANTERN DOWN!', lampLost: 'Lantern lost!', bossDown: 'BOSS DEFEATED!', aiCas: 'The computer has a full level {n} castle too: full energy at the start and ×{e} energy all match, lanterns +{l}% damage, and +{h}% damage to your legendaries and cards of 5⚡ or more.', recC: 'Build all three parts of your Castle to about level {n} first.', snowB: 'Blizzard!', wrathB: 'The computer is furious: +25%', escB: 'The computer grows stronger', capLv: 'Beat the next region boss to go higher', capUp: 'Region boss down! Cards can now reach level {n}', regPrev: 'Previous region', regNext: 'Next region', regN: 'Region {a}/{b}',
  mod_none: 'A plain battle.', mod_tough: 'The computer\'s lanterns hit 30% harder.', mod_rich: 'Double energy from the start, and everyone starts full.', mod_horde: 'Every 20 s the computer sends free raptors over both bridges.', mod_fast: 'Everyone moves 30% faster.', mod_boss: 'Boss: {b} comes every 75 s.',
  stageInfo: 'Stage {n} · {r} · computer level {l} · plays {s}', stageB: 'Stage {s}', wavesB: 'Hold the castle!',
  wavesInfo: 'The computer sends waves, each stronger than the last. Every 3 waves each player picks an upgrade; every 5th wave brings a boss. Knock down its castle for a big bonus — it comes back tougher. Best: wave {b}.',
  progHint: 'Card levels, roles and upgrades count only in Campaign and Defence. Win gold and tap a card to level it up. Play alone or make a room to play with a friend.',
  stageN: 'Stage {n}', waveN: 'Wave {n} · {t}s', waveB: 'Wave {s}!', bossB: 'A boss is coming!', hordeB: 'Raptors over the bridges!', razeB: 'Castle down! Bonus gold — it rebuilds tougher', pickB: 'Pick an upgrade!',
  pickH: 'Pick an upgrade', pickWait: 'Waiting for your partner to pick…', pickT: 'Picked for you in {t}s',
  up_hp: 'Troop health +12%', up_dmg: 'Troop damage +12%', up_rate: 'Troops hit 10% faster', up_regen: 'Energy refills 12% faster', up_bld: 'Buildings last and spawn 20% better', up_spell: 'Spells 20% stronger', up_repair: 'Repair: every lantern gets 40% back', up_tower: 'Lanterns shoot 25% harder',
  upT: '{p} picked: {u}', giftT: '{p} sent 2⚡ to their partner', giftHint: 'Tap to give 2⚡',
  campLose: 'Stage {n} not cleared yet. Level up your cards or try another role.', wavesEnd: 'Held until wave {w}', newRec: 'New record!', nextOpen: 'The next stage is open.', wavesOver: 'The castle fell',
  baseH: 'Your castle', b_lamp: 'Lanterns', bd_lamp: '+{p}% lantern health and damage', b_core: 'Energy spring', bd_core: 'Energy refills {p}% faster', b_hunt: 'Boss hunters', bd_hunt: '+{p}% damage to bosses, from everything you have', baseUp: 'Build · {c}', recL: 'Made for deck level {n} · yours is {m}', recB: 'build Boss hunters too',
  earnH: 'How to earn gold', giftH: 'Gift code', codeHint: 'Type or paste the code here. Use it as many times as you like.', giftMore: 'Get {g} more', giftUse: 'Tap a card below to level it up, or build up your castle in Campaign and Defence.', giftIn: 'Gift code', giftBtn: 'Redeem', giftOk: 'You got {g} gold!', giftBad: 'That gift code is not right.', upMax: 'To level {n} · {c}', goldTot: 'You now have {g}',
  g_waves: 'Held to wave {w}', g_stars: 'New stars {s}', g_again: 'Stage replay', g_boss: 'First win over the region boss', g_lose: 'For the fight', g_quick: 'Quick match win', g_duo: 'Playing together +25%', g_day: 'First win today · day {n} in a row',
  earn: ['Campaign: each new star pays, more on later stages (500 to 2,040,000 for three stars). Replays pay 40%. The first win over a region boss adds 500 to 42,000.', 'Cards go up to level 15. Beating the Shadow Citadel boss and each region boss after it opens 2 more card levels and 1 more castle level (from region 19 on, 1 castle level for every two bosses).', 'Defence: every wave held pays more than the last, with a bonus every 5 waves and for knocking down the castle. Leaving halfway keeps the gold.', 'Quick: 60 / 120 / 220 / 350 for a win, by difficulty.', 'A loss still pays a little if you fought for at least a minute, more for each lantern you took.', 'Playing together: +25%. First win of the day (or wave 5 in Defence): 300, growing to 900 after 7 days in a row.', 'Gold and levels stay on this phone, in this browser.'],
  nextSt: 'Next stage', lvL: 'Level {n}', upBtn: '+1 level · {c}', maxLv: 'Top level', noGold: 'Not enough gold yet.', lvNow: 'Green: at level {n}, in Campaign and Defence', lvHint: 'Levels count in Campaign and Defence only', lvNext: 'Level {n}: {x}', locked: 'Win the stage before to open this one.',
});
Object.assign(TX.vi, {
  modeL: 'Chế độ', m_quick: 'Đấu nhanh', m_camp: 'Chiến dịch', m_waves: 'Thủ thành', goldL: '🪙 {g} vàng', roleL: 'Vai trò của bạn',
  r_summoner: 'Triệu hồi sư', r_warlord: 'Chiến tướng', r_mage: 'Pháp sư', r_quarter: 'Hậu cần', r_medic: 'Thần y', r_shadow: 'Thích khách', r_beast: 'Thuần thú sư', r_keeper: 'Thủ đăng', r_horde: 'Chúa bầy', r_necro: 'Thầy gọi hồn', r_archer: 'Thần xạ', r_guard: 'Thiết giáp', r_vanguard: 'Tiên phong', r_thief: 'Đoạt lửa', r_titan: 'Bá vương',
  rd_summoner: 'Công trình sống lâu hơn 30% và đẻ quái nhanh hơn 25%.', rd_warlord: 'Quân lính thêm 15% máu và đánh mạnh hơn 10%.', rd_mage: 'Phép mạnh hơn 30%.', rd_quarter: 'Hồi năng lượng nhanh hơn 20%; chuyền 2⚡ cho đồng đội thành 3⚡.', rd_medic: 'Cứ 3 giây, quân bị thương của bạn hồi 5% máu.', rd_shadow: 'Quân vừa ra sân ẩn mình 4 giây; đòn đầu đánh từ chỗ ẩn đau gấp 1,5.', rd_beast: 'Khủng long, rồng và muông thú thêm 25% máu, đánh mạnh hơn 20%.', rd_keeper: 'Đèn phe bạn thêm 40% máu và bắn mạnh hơn 80%.', rd_horde: 'Lá ra từ 3 quân trở lên được thêm quân: 3 thành 4, 6 thành 8.', rd_necro: 'Lá ra 1–2 quân: quân ngã xuống hóa thành 1–3 lính xương, lá càng đắt càng nhiều.', rd_archer: 'Quân bắn xa bắn nhanh hơn 30%.', rd_guard: 'Lá ra 1–2 quân có sẵn lớp khiên bằng 20% máu.', rd_vanguard: 'Quân đáp xuống nhanh gấp đôi, rồi chạy và đánh nhanh hơn 35% trong 6 giây.', rd_thief: 'Mỗi quân địch ngã xuống trả bạn 12% giá của nó thành năng lượng.', rd_titan: 'Lá giá 5 trở lên hoàn lại 1⚡, quân của lá đó thêm 10% máu.', roleCh: 'Đổi', roleOk: 'Xong', roleFit: 'Có lợi cho {n}/{m} lá trong bộ của bạn', roleAny: 'Hợp với mọi bộ bài',
  reg_woods: 'Rừng Đèn', reg_marsh: 'Đầm Sương', reg_peaks: 'Núi Lửa', reg_frost: 'Băng Nguyên', reg_citadel: 'Thành Bóng Tối', reg_sands: 'Sa Mạc Cổ', reg_jungle: 'Rừng Cóc Thần', reg_glacier: 'Sông Băng Vĩnh Cửu', reg_graves: 'Nghĩa Địa Nửa Đêm', reg_sky: 'Thành Trên Mây', reg_hellforge: 'Lò Rèn Quỷ', reg_void: 'Vực Hư Không',
  mod_duel: 'Hai máy với hai bộ bài cùng đánh bạn.', mod_fort: 'Máy được xây miễn phí đại bác và lò lửa trước đèn.', mod_meteor: 'Cứ 13 giây một thiên thạch rơi xuống phe mình. Thấy vòng tròn thì tản quân ra.', mod_snow: 'Cứ 22 giây có bão tuyết, mọi quân mình bị chậm 4,5 giây.', mod_undead: 'Quân của máy chết sẽ đứng dậy thành Lính Xương.', mod_thief: 'Sương hút năng lượng: năng lượng mình hồi chậm hơn 20%.', mod_mend: 'Đèn của máy tự hồi máu nếu 3 giây không bị đánh.', mod_wrath: 'Mỗi đèn bạn phá làm máy mạnh thêm 25%.', mod_mirror: 'Bài của máy giống {n} lá của bạn.', mod_esc: 'Cứ 30 giây máy mạnh thêm 5%. Đánh nhanh lên.', mod_shield: 'Đèn lớn của máy có khiên, phải phá cả hai đèn nhỏ mới đánh được.', mod_dark: 'Ban đêm: chỉ thấy quân địch ở gần quân và đèn của mình.', mod_twin: 'Hai trùm cùng lúc: {b} và {b2}, cứ 90 giây một lần.',
  mateHand: 'Bài của {p}: {c}', emoBtn: 'Gửi biểu cảm hoặc chat', emoOff: 'Không cho máy khiêu khích', emoOn: 'Cho máy khiêu khích lại', emoFc: 'Biểu cảm', emoTxt: 'Chat', waitE: 'Đủ năng lượng sẽ tự thả. Bấm lại lá bài để lấy lại.', e_haha: 'Cười haha', e_tease: 'Lêu lêu', e_cool: 'Ngầu', e_gg: 'Vỗ tay', e_love: 'Thích quá', e_proud: 'Vô địch', e_angry: 'Tức giận', e_cry: 'Khóc', e_wow: 'Ngạc nhiên', e_scared: 'Sợ quá', e_sleep: 'Buồn ngủ', e_help: 'Cứu với!', ko1: 'Đẹp!', ko2: 'Quá đỉnh!', ko3: 'Bá đạo!', ko4: 'THẦN THÁNH!', lampDown: 'HẠ ĐÈN!', lampLost: 'Mất đèn!', bossDown: 'HẠ TRÙM!', aiCas: 'Máy cũng có Căn cứ cấp {n} (tối đa): vào trận đầy năng lượng và hồi ×{e} suốt trận, đèn +{l}% sát thương, đánh quân huyền thoại và quân từ 5⚡ của bạn đau thêm {h}%.', recC: 'Nên xây cả ba mục Căn cứ lên khoảng cấp {n} trước.', snowB: 'Bão tuyết!', wrathB: 'Máy nổi giận: mạnh thêm 25%', escB: 'Máy đang mạnh lên', capLv: 'Hạ trùm vùng kế để lên cao hơn', capUp: 'Hạ trùm vùng! Lá bài giờ lên được cấp {n}', regPrev: 'Vùng trước', regNext: 'Vùng sau', regN: 'Vùng {a}/{b}',
  mod_none: 'Trận thường.', mod_tough: 'Đèn của máy bắn đau thêm 30%.', mod_rich: 'Năng lượng ×2 ngay từ đầu, ai cũng bắt đầu đầy năng lượng.', mod_horde: 'Cứ 20 giây máy được thả miễn phí bầy khủng long nhỏ qua hai cầu.', mod_fast: 'Mọi quân chạy nhanh hơn 30%.', mod_boss: 'Trùm: {b}, cứ 75 giây xuất hiện một lần.',
  stageInfo: 'Ải {n} · {r} · máy cấp {l} · lối đánh {s}', stageB: 'Ải {s}', wavesB: 'Giữ thành!',
  wavesInfo: 'Máy thả quân theo từng đợt, đợt sau mạnh hơn đợt trước. Cứ 3 đợt mỗi người chọn một nâng cấp; cứ 5 đợt có trùm. Phá được nhà chính của máy thì được thưởng lớn, rồi thành máy dựng lại trâu hơn. Kỷ lục: đợt {b}.',
  progHint: 'Cấp lá bài, vai trò và nâng cấp chỉ có tác dụng trong Chiến dịch và Thủ thành. Thắng để nhận vàng, chạm vào lá bài để nâng cấp. Chơi một mình hoặc tạo phòng để đánh cùng bạn.',
  stageN: 'Ải {n}', waveN: 'Đợt {n} · {t}s', waveB: 'Đợt {s}!', bossB: 'Trùm xuất hiện!', hordeB: 'Bầy khủng long tràn qua cầu!', razeB: 'Phá thành! Thưởng vàng, thành máy dựng lại trâu hơn', pickB: 'Chọn nâng cấp!',
  pickH: 'Chọn một nâng cấp', pickWait: 'Đợi đồng đội chọn…', pickT: 'Tự chọn sau {t}s',
  up_hp: 'Máu quân +12%', up_dmg: 'Sát thương quân +12%', up_rate: 'Quân đánh nhanh hơn 10%', up_regen: 'Hồi năng lượng nhanh hơn 12%', up_bld: 'Công trình sống lâu và đẻ nhanh hơn 20%', up_spell: 'Phép mạnh hơn 20%', up_repair: 'Sửa đèn: mọi đèn hồi 40% máu', up_tower: 'Đèn bắn mạnh hơn 25%',
  upT: '{p} chọn: {u}', giftT: '{p} chuyền 2⚡ cho đồng đội', giftHint: 'Chạm để cho 2⚡',
  campLose: 'Chưa qua được ải {n}. Nâng cấp lá bài hoặc đổi vai trò rồi thử lại.', wavesEnd: 'Giữ được tới đợt {w}', newRec: 'Kỷ lục mới!', nextOpen: 'Ải tiếp theo đã mở.', wavesOver: 'Thành đã vỡ',
  baseH: 'Căn cứ', b_lamp: 'Đèn lồng', bd_lamp: 'Đèn thêm {p}% máu và sát thương', b_core: 'Suối năng lượng', bd_core: 'Hồi năng lượng nhanh hơn {p}%', b_hunt: 'Thợ săn trùm', bd_hunt: 'Mọi quân và đèn đánh trùm đau thêm {p}%', baseUp: 'Xây · {c}', recL: 'Nên có bộ bài cấp {n} · của bạn: {m}', recB: 'nhớ xây Thợ săn trùm',
  earnH: 'Cách kiếm vàng', giftH: 'Nhập mã quà', codeHint: 'Gõ hoặc dán mã vào đây. Dùng bao nhiêu lần cũng được.', giftMore: 'Nhận thêm {g}', giftUse: 'Chạm vào lá bài bên dưới để nâng cấp, hoặc xây Căn cứ trong Chiến dịch và Thủ thành.', giftIn: 'Mã quà', giftBtn: 'Nhận', giftOk: 'Bạn nhận được {g} vàng!', giftBad: 'Mã quà không đúng.', upMax: 'Lên cấp {n} · {c}', goldTot: 'Giờ có {g}',
  g_waves: 'Giữ tới đợt {w}', g_stars: 'Sao mới {s}', g_again: 'Đánh lại ải', g_boss: 'Lần đầu hạ trùm vùng', g_lose: 'Công chiến đấu', g_quick: 'Thắng Đấu nhanh', g_duo: 'Chơi đôi +25%', g_day: 'Trận thắng đầu ngày · {n} ngày liền',
  earn: ['Chiến dịch: mỗi sao mới đều có vàng, ải càng sau càng nhiều (3 sao được 500 đến 2.040.000). Đánh lại được 40%. Lần đầu hạ trùm vùng thưởng thêm 500 đến 42.000.', 'Lá bài lên tới cấp 15. Hạ trùm Thành Bóng Tối và mỗi trùm vùng sau đó mở thêm 2 cấp lá bài và 1 cấp Căn cứ (từ vùng 19 thì hai trùm mới mở 1 cấp Căn cứ).', 'Thủ thành: đợt sau nhiều vàng hơn đợt trước, cứ 5 đợt thưởng thêm, phá thành máy cũng có thưởng. Thoát giữa chừng vẫn giữ vàng.', 'Đấu nhanh: thắng được 60 / 120 / 220 / 350 tùy độ khó.', 'Thua vẫn có chút vàng nếu đánh ít nhất 1 phút, hạ được đèn nào thì thêm.', 'Chơi đôi: +25%. Trận thắng đầu ngày (hoặc tới đợt 5 Thủ thành): 300, chơi đủ 7 ngày liền lên 900.', 'Vàng và cấp lá bài lưu trên máy này, trong trình duyệt này.'],
  nextSt: 'Ải tiếp', lvL: 'Cấp {n}', upBtn: '+1 cấp · {c}', maxLv: 'Cấp tối đa', noGold: 'Chưa đủ vàng.', lvNow: 'Số xanh là ở cấp {n}, cho Chiến dịch và Thủ thành', lvHint: 'Cấp chỉ tính ở Chiến dịch và Thủ thành', lvNext: 'Lên cấp {n}: {x}', locked: 'Thắng ải trước để mở ải này.',
});

let LANG = 'vi';
try { LANG = localStorage.getItem('ll-lang') || 'vi'; } catch (e) {}
const fmt = (s, a = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => a[k] != null ? a[k] : '');
const U = (k, a) => fmt(TX[LANG][k] != null ? TX[LANG][k] : TX.en[k], a);
Object.assign(TX.en, { reg_lotus: 'Lotus Lake', reg_warcamp: 'Cannon Camp', reg_fogvale: 'Smoke Valley', reg_quarry: 'Shaking Quarry', reg_temple: 'Thousand-Step Temple', reg_palms: 'Palm Grove Tunnels', reg_plum: 'Snowy Plum Garden', reg_saltflat: 'White Salt Flats', reg_jade: 'Jade Grotto', reg_cinder: 'Fort of Cinders', reg_cloudbridge: 'Cloud Bridge', reg_roost: 'Fire Dragon Roost', reg_necropolis: 'City of Bones', reg_deluge: 'The Great Flood', reg_summit: 'Sacred Summit',
  mod_fog: 'Every 20 s smoke hides the computer\'s front fighters and blinds a lantern caught in it. Wind, light and rain get rid of it: see the deck \"Clear Skies\".', mod_titan: 'Every 44 s the computer gets a free giant.', mod_sprite: 'Every 15 s a Frost Sprite and a Fire Sprite hop over the bridge.', mod_tremor: 'Every 21 s the ground shakes under one of your buildings, or your fighters if you have none.',
  fogB: 'Smoke rolls in!', titanB: 'A giant arrives!', tremB: 'The ground shakes!', mirB: 'The computer has {s} of your cards!' });
Object.assign(TX.vi, { reg_lotus: 'Hồ Sen Tiên', reg_warcamp: 'Trại Thần Công', reg_fogvale: 'Thung Lũng Khói', reg_quarry: 'Mỏ Đá Rung', reg_temple: 'Chùa Nghìn Bậc', reg_palms: 'Địa Đạo Rừng Dừa', reg_plum: 'Vườn Mai Tuyết', reg_saltflat: 'Đồng Muối Trắng', reg_jade: 'Động Ngọc Bích', reg_cinder: 'Thành Tro Tàn', reg_cloudbridge: 'Cầu Mây', reg_roost: 'Tổ Rồng Lửa', reg_necropolis: 'Thành Xương Trắng', reg_deluge: 'Biển Nước Dâng', reg_summit: 'Đỉnh Núi Thiêng',
  mod_fog: 'Cứ 20 giây khói che đám quân đi đầu của máy, đèn nào dính khói thì ngừng bắn. Gió, ánh sáng và mưa đều khắc được, xem bộ Quang mây tan khói.', mod_titan: 'Cứ 44 giây máy được thêm một con khổng lồ miễn phí.', mod_sprite: 'Cứ 15 giây một Tinh Linh Băng và một Tinh Linh Lửa nhảy qua cầu.', mod_tremor: 'Cứ 21 giây động đất dưới một công trình của bạn; không có công trình thì rung dưới chân quân.',
  fogB: 'Khói tràn tới!', titanB: 'Khổng lồ tới!', tremB: 'Đất rung chuyển!', mirB: 'Máy có {s} lá giống bài bạn!' });
Object.assign(TX.en, {
  mod_refl: 'Every 13 s the computer\'s side turns to glass for 4 s and throws back half of every blow. Hold your fire then.', mod_veto: 'Every 4th spell you cast is called off. The count shows where you cast.', mod_soul: 'The computer\'s big fighters (4 energy or more) come back once with 40% health.', mod_pits: 'Face-down snares keep appearing on your side of the lanes.', mod_arcane: 'Every spell makes the fighters of whoever cast it 8% stronger and heals them a little, up to 8 times. Both sides.', mod_leech: 'When the computer strikes your lantern, its own weakest lantern heals.',
  reflB: 'Glass skin! Hold your fire' });
Object.assign(TX.vi, {
  mod_refl: 'Cứ 13 giây bên máy hóa gương trong 4 giây, dội lại một nửa mỗi đòn. Lúc đó hãy ngừng đánh.', mod_veto: 'Cứ 4 phép bạn đánh thì phép thứ 4 bị hủy. Số đếm hiện ở chỗ bạn đánh phép.', mod_soul: 'Quân to của máy (từ 4 năng lượng) ngã xuống sẽ sống lại một lần với 40% máu.', mod_pits: 'Bẫy úp liên tục xuất hiện trên đường bên sân bạn.', mod_arcane: 'Bên nào đánh phép thì quân bên đó mạnh thêm 8% và hồi chút máu, tối đa 8 lần. Cả hai bên đều được.', mod_leech: 'Máy đánh vào đèn của bạn thì đèn yếu nhất của máy được hồi máu.',
  reflB: 'Máy hóa gương! Khoan đánh' });
Object.assign(TX.en, { reg_cactus: 'Cactus Canyon', reg_orchard: 'Peach Orchard', reg_oldwood: 'Ancient Wood', reg_looking: 'Mirror Lake', reg_drill: 'Drill Ground', reg_terraces: 'Rice Terraces', reg_lanternst: 'Lantern Street', reg_pearl: 'Pearl Island', reg_thunder: 'Thunder Peak', reg_vineruin: 'Vine Ruins', reg_theatre: 'Puppet Theatre', reg_dinovale: 'Dinosaur Valley', reg_icehall: 'Ice Palace', reg_sungate: 'Sun Gate', reg_moonhall: 'Moon Palace', reg_cardarena: 'Card Arena', reg_glassworks: 'Glassworks', reg_runefield: 'Rune Stones', reg_soulcrypt: 'Soul Crypt', reg_library: 'Forbidden Library', reg_bloodmoon: 'Blood Moon Hill', reg_sunflower: 'Sunflower Field', reg_crystalmine: 'Crystal Mine', reg_ghostship: 'Ghost Ship Harbour', reg_chessland: 'Giant Chessboard', reg_candytown: 'Candy Town', reg_floatisle: 'Floating Isles', reg_goldcity: 'City of Gold', reg_mushglow: 'Glowing Mushrooms', reg_dragonbone: 'Dragon Boneyard', reg_clocktower: 'Clock Tower', reg_shadowfort: 'Shadow Fortress', reg_sealshrine: 'Sealed Sanctuary', reg_cardking: 'Throne of the Card King',
  mod_thorn: 'The computer\'s fighters have spiky skin: whoever hits them up close takes 20% of the blow. Shooters are safe.', mod_orb: 'A drop of light appears over a bridge now and then. The first side to touch it gets 3 energy.', mod_aged: 'Every 3 s the computer\'s fighters alive on the field gain 5% health and damage, up to 8 times. Do not let them linger.', mod_twins: 'Every 3rd time the computer drops fighters, copies come along. A copy falls to three blows.', mod_muster: 'Every 36 s both sides get the same strong fighter, equally strong, in the same lane.',
  orbB: 'A drop of light!', mustB: 'Help for both sides!' });
Object.assign(TX.vi, { reg_cactus: 'Hẻm Núi Xương Rồng', reg_orchard: 'Vườn Đào Tiên', reg_oldwood: 'Rừng Cổ Thụ', reg_looking: 'Hồ Gương', reg_drill: 'Thao Trường', reg_terraces: 'Ruộng Bậc Thang', reg_lanternst: 'Phố Đèn Lồng', reg_pearl: 'Đảo Ngọc Trai', reg_thunder: 'Đỉnh Sấm Sét', reg_vineruin: 'Phế Tích Dây Leo', reg_theatre: 'Nhà Hát Múa Rối', reg_dinovale: 'Thung Lũng Khủng Long', reg_icehall: 'Cung Điện Băng', reg_sungate: 'Cổng Mặt Trời', reg_moonhall: 'Cung Trăng', reg_cardarena: 'Đấu Trường Bài', reg_glassworks: 'Xưởng Thủy Tinh', reg_runefield: 'Đồng Đá Thần', reg_soulcrypt: 'Hầm Mộ Linh Hồn', reg_library: 'Thư Viện Cấm', reg_bloodmoon: 'Đồi Trăng Máu', reg_sunflower: 'Đồng Hướng Dương', reg_crystalmine: 'Mỏ Pha Lê', reg_ghostship: 'Bến Tàu Ma', reg_chessland: 'Bàn Cờ Khổng Lồ', reg_candytown: 'Thành Kẹo Ngọt', reg_floatisle: 'Đảo Bay', reg_goldcity: 'Thành Phố Vàng', reg_mushglow: 'Rừng Nấm Phát Sáng', reg_dragonbone: 'Nghĩa Địa Rồng', reg_clocktower: 'Tháp Đồng Hồ', reg_shadowfort: 'Thành Bóng Tối', reg_sealshrine: 'Thánh Địa Phong Ấn', reg_cardking: 'Ngai Vàng Bài Vương',
  mod_thorn: 'Quân máy mọc gai: ai đánh gần thì bị dội lại 20% sát thương. Quân bắn xa không sao.', mod_orb: 'Thỉnh thoảng một giọt sáng hiện trên cầu. Bên nào chạm trước được 3 năng lượng.', mod_aged: 'Cứ 3 giây quân máy còn sống trên sân thêm 5% máu và sát thương, tối đa 8 lần. Đừng để chúng sống lâu.', mod_twins: 'Cứ 3 lần thả quân, máy có một lần kèm theo bản sao. Bản sao chịu 3 đòn là tan.', mod_muster: 'Cứ 36 giây hai bên cùng được một quân mạnh giống hệt nhau, ở cùng một đường.',
  orbB: 'Giọt sáng kìa!', mustB: 'Viện binh hai bên!' });
Object.assign(TX.en, { reg_flagfield: 'Field of Flags', reg_borderfort: 'Border Fort', reg_starhill: 'Falling Star Hill', reg_lampway: 'Lantern Parade', reg_trophywood: 'Boss Hunters\' Wood', reg_hourglass: 'Hourglass Desert', reg_bloodring: 'Ring of Champions', reg_luckyfair: 'Lucky Fair', reg_titanland: 'Land of Giants', reg_twintown: 'Twin Town', reg_nomagic: 'City without Magic', reg_lampglass: 'Glass Lantern Village', reg_drybed: 'Dry Riverbed', reg_fourbridge: 'Four Bridges', reg_turnvale: 'Turnaround Vale', reg_grandfair: 'Grand Lantern Festival',
  tabCamp: 'Campaign', tabTrial: 'Trials', newT: 'NEW', trialInfo: 'Stages here are as strong as the furthest campaign stage you have opened (now {n}), and pay the same gold.',
  mod_flag: 'Every bridge has a flag. Stand there without enemies to take it. Each flag you hold gives 1 point a second. A full bar fires a volley that takes 30% off the enemy\'s big lantern, then starts over. To win you still have to put that lantern out.', mod_hold: 'GOAL: hold out for 2:30 and you win. The computer gets 20% more energy.', mod_star: 'GOAL: stars fall from the sky. Touch one to pick it up (+1 energy). The first side with 12 stars wins.', mod_cart: 'GOAL: bring 3 lantern carts to the enemy lanterns. A cart rolls when your fighters walk beside it and crawls when it is alone.', mod_hunt: 'GOAL: bring down {q} to win. The big enemy lantern is sealed until then.', mod_rush: 'GOAL: win before 2:30 runs out. Each small lantern you put out adds 45 seconds.', mod_kill: 'GOAL: beat enemy fighters. Each gives points equal to its cost, a boss 10. The first side with {k} points wins.',
  mod_lucky: 'After your first four cards everything you draw is random, from all cards, at the level of your deck. The computer too.', mod_giga: 'Giants on both sides: +60% health, +30% damage, but slower.', mod_dbl: 'Every fighter card brings a copy along, on both sides. A copy falls to three blows.', mod_nospell: 'No spells for anybody. Your spells stay at home, so your fighters come round sooner.', mod_glass: 'All lanterns on both sides have half their health.', mod_dry: 'The stream has dried up: everybody walks straight across, no bridge needed.', mod_four: 'Four bridges over the stream.', mod_swap: 'Every 26 s everybody on the field changes lanes, on both sides.',
  goalB_flag: 'Hold the flags to shell the big lantern!', goalB_hold: 'Hold out for {s} seconds!', goalB_star: 'Pick up {s} stars first!', goalB_cart: 'Bring {s} carts to the enemy!', goalB_hunt: 'Bring down the boss to win!', goalB_rush: '{s} seconds to win!', goalB_kill: 'First to {s} points!', gl_hold: 'Hold out', gl_rush: 'Time left', gl_hunt: 'Boss', gl_cart: 'Carts', moreT: '+{s} seconds!', lastT: '20 seconds left!', cartB: 'A lantern cart sets off!', cartX: 'The cart is lost!', swapB: 'Lanes are about to swap!' });
Object.assign(TX.vi, { reg_flagfield: 'Bãi Lau Cắm Cờ', reg_borderfort: 'Ải Trấn Biên', reg_starhill: 'Đồi Sao Rơi', reg_lampway: 'Đường Rước Đèn', reg_trophywood: 'Rừng Săn Trùm', reg_hourglass: 'Sa Mạc Đồng Hồ Cát', reg_bloodring: 'Võ Đài Tử Chiến', reg_luckyfair: 'Hội Chợ May Rủi', reg_titanland: 'Xứ Khổng Lồ', reg_twintown: 'Phố Song Sinh', reg_nomagic: 'Thành Cấm Phép', reg_lampglass: 'Làng Đèn Thủy Tinh', reg_drybed: 'Lòng Sông Cạn', reg_fourbridge: 'Tứ Kiều Trấn', reg_turnvale: 'Thung Lũng Đảo Chiều', reg_grandfair: 'Đại Hội Đèn Lồng',
  tabCamp: 'Chiến dịch', tabTrial: 'Thử thách', newT: 'MỚI', trialInfo: 'Ải khu này mạnh ngang ải xa nhất bạn đã mở trong chiến dịch (đang là ải {n}) và cho vàng như ải đó.',
  mod_flag: 'Mỗi cầu có một lá cờ. Đứng ở đó mà không có địch thì chiếm được. Mỗi cờ đang giữ cho 1 điểm mỗi giây. Đầy thanh thì pháo bắn mất 30% máu nhà chính của địch rồi đếm lại từ đầu. Muốn thắng vẫn phải tự tay phá nhà chính.', mod_hold: 'MỤC TIÊU: trụ được 2 phút 30 giây là thắng. Máy hồi năng lượng nhanh hơn 20%.', mod_star: 'MỤC TIÊU: sao rơi từ trên trời xuống, quân chạm vào là nhặt được (+1 năng lượng). Bên nào đủ 12 sao trước thì thắng.', mod_cart: 'MỤC TIÊU: đưa 3 xe đèn tới đèn địch. Có quân mình đi cạnh thì xe chạy nhanh, đi một mình thì bò chậm.', mod_hunt: 'MỤC TIÊU: hạ {q} là thắng. Nhà chính của máy bị phong ấn, không đánh được.', mod_rush: 'MỤC TIÊU: phải thắng trước khi hết 2 phút 30 giây. Phá mỗi đèn nhỏ được thêm 45 giây.', mod_kill: 'MỤC TIÊU: hạ quân địch, mỗi quân cho điểm bằng giá của nó, trùm cho 10. Bên nào đủ {k} điểm trước thì thắng.',
  mod_lucky: 'Sau 4 lá đầu, lá nào rút lên cũng là ngẫu nhiên trong tất cả lá bài, cấp bằng cấp bộ bài của bạn. Máy cũng vậy.', mod_giga: 'Quân hai bên đều to xác: thêm 60% máu, 30% sát thương, nhưng đi chậm hơn.', mod_dbl: 'Lá quân nào thả ra cũng kèm một bản sao, cả hai bên. Bản sao chịu 3 đòn là tan.', mod_nospell: 'Không ai được dùng phép. Lá phép của bạn ở nhà, nên quân quay vòng nhanh hơn.', mod_glass: 'Mọi đèn của hai bên chỉ còn nửa máu.', mod_dry: 'Sông cạn khô: quân đi thẳng qua ở mọi chỗ, không cần cầu.', mod_four: 'Có bốn cây cầu qua sông.', mod_swap: 'Cứ 26 giây mọi quân trên sân, cả hai bên, đổi sang đường bên kia.',
  goalB_flag: 'Giữ cờ để bắn phá nhà chính!', goalB_hold: 'Trụ vững {s} giây!', goalB_star: 'Nhặt đủ {s} sao trước!', goalB_cart: 'Đưa {s} xe đèn tới nhà địch!', goalB_hunt: 'Hạ trùm là thắng!', goalB_rush: 'Có {s} giây để thắng!', goalB_kill: 'Đủ {s} điểm trước là thắng!', gl_hold: 'Trụ vững', gl_rush: 'Còn lại', gl_hunt: 'Máu trùm', gl_cart: 'Xe đèn', moreT: 'Thêm {s} giây!', lastT: 'Còn 20 giây!', cartB: 'Xe đèn lên đường!', cartX: 'Mất xe đèn rồi!', swapB: 'Sắp đổi đường!' });
Object.assign(TX.en, { tabParty: 'Party', reg_goalrun: 'Run for the Line', reg_goldvault: 'Treasure Vault', reg_suddenkeep: 'Sudden End', reg_dragonnest: 'Dragon Egg', reg_stampede: 'Stampede', reg_risingsun: 'Rising Energy', reg_magicmarket: 'Gift Rush', reg_herohall: 'Champions', reg_drafttable: 'Card Draft', reg_geniepeak: 'Lantern Spirit',
  mod_dash: 'GOAL: no small lanterns. Bring a fighter over the line in front of the enemy\'s big lantern to score; the field is then swept clean. The third run puts the lantern out. Only fighters that came from your own half count.', mod_vault: 'No small lanterns, and nothing shoots: each side only has a treasure chest. Break the enemy\'s chest first.', mod_sudd: 'The first lantern to fall, big or small, ends the battle.', mod_egg: 'A dragon egg appears on a bridge. Fighters standing next to it crack it; the side that cracks it first gets the dragon.', mod_herd: 'Every 16 s buffaloes charge from behind both big lanterns, more each time.', mod_ramp: 'Energy keeps speeding up: ×2 after 45 s, ×3 after 90 s, ×4 after 135 s.', mod_boon: 'Up to 6 times the battle stops and each player picks one gift for a card in the own deck. The computer gets 6% stronger each time.', mod_super: 'The dearest fighter in every deck is a champion: twice the health, 50% more damage. Yours: {c}.', mod_draft: 'You do not bring a deck: pick 1 card out of 3, six times, all at the level of your deck. What you leave goes to the computer.', mod_genie: 'All energy your team spends fills the spirit\'s bar. When it is full, a guard goes to every bridge and your whole team gets a shield. The computer has a spirit too.',
  goalB_dash: 'Carry {s} runs over the line!', party_vault: 'Break the chest!', party_sudd: 'The first lantern decides!', party_egg: 'Crack the dragon egg!', party_herd: 'The buffaloes are coming!', party_ramp: 'Energy keeps rising!', party_boon: 'Gifts for your cards!', party_super: 'Your champion is ready!', party_draft: 'Your new deck is ready!', party_genie: 'Wake the lantern spirit!',
  rampB: 'Energy ×{s}!', herdB: '{s} buffaloes charge!', eggB: 'A dragon egg!', eggW: 'The dragon is yours!', eggX: 'The enemy got the dragon!', dashB: 'Run scored! {s}', dashX: 'They scored! {s}', volB: 'Volley at their lantern!', volX: 'Volley at your lantern!', genB: 'Your spirit wakes!', genX: 'Their spirit wakes!',
  boonH: 'Pick a gift', draftH: 'Card {n} of {m}', draftT: 'The two you leave go to the computer.', bo_pow: '{c}: +40% health and damage', bo_twin: '{c}: brings a copy along', bo_boom: '{c}: lands with a blast', bo_ward: '{c}: arrives with a shield', bo_pals: '{c}: brings 3 geckos', bo_again: '{c}: strikes twice' });
Object.assign(TX.vi, { tabParty: 'Đại tiệc', reg_goalrun: 'Chạy Về Đích', reg_goldvault: 'Kho Báu', reg_suddenkeep: 'Đột Tử', reg_dragonnest: 'Trứng Rồng', reg_stampede: 'Đàn Trâu Tràn', reg_risingsun: 'Năng Lượng Dâng', reg_magicmarket: 'Mưa Quà', reg_herohall: 'Dũng Tướng', reg_drafttable: 'Bốc Bài', reg_geniepeak: 'Thần Đèn',
  mod_dash: 'MỤC TIÊU: không có đèn nhỏ. Đưa một quân qua vạch trước nhà chính địch là ghi một điểm, rồi sân được dọn sạch. Điểm thứ ba làm nhà chính sập. Chỉ tính quân đi từ nửa sân nhà.', mod_vault: 'Không có đèn nhỏ, không ai bắn: mỗi bên chỉ có một rương báu. Phá rương của địch trước là thắng.', mod_sudd: 'Đèn nào sập trước, dù lớn hay nhỏ, là hết trận luôn.', mod_egg: 'Trứng rồng hiện trên cầu. Quân đứng cạnh thì đập dần vỏ trứng, bên nào đập vỡ trước thì được con rồng.', mod_herd: 'Cứ 16 giây một đàn trâu lao ra từ sau nhà chính của cả hai bên, càng về sau càng đông.', mod_ramp: 'Năng lượng hồi càng lúc càng nhanh: ×2 sau 45 giây, ×3 sau 90 giây, ×4 sau 135 giây.', mod_boon: 'Tối đa 6 lần, trận dừng lại để mỗi người chọn một món quà cho một lá trong bài của mình. Mỗi lần như vậy máy mạnh thêm 6%.', mod_super: 'Quân đắt nhất trong mỗi bộ bài thành dũng tướng: máu gấp đôi, thêm 50% sát thương. Của bạn: {c}.', mod_draft: 'Không mang bài theo: chọn 1 trong 3 lá, sáu lượt, cấp bằng cấp bộ bài của bạn. Lá bạn bỏ lại thì máy lấy.', mod_genie: 'Năng lượng cả đội tiêu sẽ nạp cho Thần Đèn. Đầy thanh thì mỗi cầu có một lính gác và cả đội được khiên. Máy cũng có Thần Đèn.',
  goalB_dash: 'Đưa quân qua vạch {s} lần!', party_vault: 'Phá rương báu!', party_sudd: 'Đèn nào sập trước là xong!', party_egg: 'Đập trứng rồng!', party_herd: 'Đàn trâu sắp tới!', party_ramp: 'Năng lượng đang dâng!', party_boon: 'Quà cho lá bài!', party_super: 'Dũng tướng sẵn sàng!', party_draft: 'Bộ bài mới đã xong!', party_genie: 'Đánh thức Thần Đèn!',
  rampB: 'Năng lượng ×{s}!', herdB: '{s} con trâu lao tới!', eggB: 'Trứng rồng kìa!', eggW: 'Rồng về phe mình!', eggX: 'Địch lấy mất rồng!', dashB: 'Ghi điểm! {s}', dashX: 'Địch ghi điểm! {s}', volB: 'Pháo nã nhà chính địch!', volX: 'Nhà chính mình trúng pháo!', genB: 'Thần Đèn thức giấc!', genX: 'Thần Đèn địch thức giấc!',
  boonH: 'Chọn một món quà', draftH: 'Lá {n}/{m}', draftT: 'Hai lá bỏ lại thì máy lấy.', bo_pow: '{c}: +40% máu và sát thương', bo_twin: '{c}: kèm một bản sao', bo_boom: '{c}: nổ khi đáp xuống', bo_ward: '{c}: ra sân có sẵn khiên', bo_pals: '{c}: dẫn theo 3 tắc kè', bo_again: '{c}: đánh hai lần' });
CN.en.rocket = ['Dragon Rocket', 'Flies out of your big lantern: a small blast with the hardest hit of all spells. It takes a while to land.'];
CN.vi.rocket = ['Hỏa Tiễn Rồng', 'Bay ra từ nhà chính của bạn: vùng nổ nhỏ nhưng đau nhất trong các phép. Bay hơi lâu mới tới.'];
Object.assign(CN.en, {
  icespirit: ['Frost Sprite', 'A tiny ice sprite that hops into a group and freezes everyone for 1.2 seconds.'], firespirit: ['Fire Sprite', 'A tiny fire sprite that hops into a group and bursts into flames. Clears small swarms for 1 energy.'],
  cannoneer: ['Cannon Giant', 'A giant with a cannon on his shoulder. He ignores fighters and shells lanterns from far away.'], axeman: ['Axe Woodsman', 'Throws his magic axe: it cuts everybody on the way out, and once more on the way back.'],
  monk: ['Mirror Monk', 'When attacked he opens his palms for 3.5 seconds: he takes far less damage and shots fly back to whoever fired them.'], dasher: ['White Swordsman', 'Dashes through a whole group, one cut each. Nothing can hit him during the dash.'],
  archqueen: ['Shadow Archer', 'When she is hurt she vanishes for 3.5 seconds and shoots more than twice as fast.'], spitter: ['Venom Dino', 'Spits venom at groups on the ground and in the air. A puddle stays behind, burning and slowing.'],
  darkrider: ['Mace Rider', 'A shield, a horse and a spiked mace: charges in and hits the whole group at once.'], zaptower: ['Buried Lightning Tower', 'Sleeps under the ground where only spells that stay can find it, and comes up to zap whoever comes near.'],
  cage: ['Wrestler Cage', 'Pulls enemies towards it. When the cage breaks, an angry wrestler jumps out.'], tunnel: ['Secret Tunnel', 'Dig it anywhere, even behind enemy lanterns: soldiers keep climbing out.'],
  judge: ['Judging Bolts', 'Lightning strikes the spot 3 times. The fewer enemies stand there, the harder each one is hit.'], flyby: ['Dragon Flight', 'A dragon flies low over the lane and burns everything below it, flyers too.'],
  mountaingod: ['Lord of the Mountain', 'Pulls peaks out of the ground every 7 seconds: they stun enemies and leave a rock that blocks the way.'], seagod: ['Lord of the Sea', 'Hurls water at groups. Every 4th throw is a great wave that sweeps enemies back.'],
  wrestler: ['Wrestler', ''], digger: ['Tunnel Soldier', ''], rock: ['Rock', ''], acid: ['Venom', ''], surge: ['Wave', ''] });
Object.assign(CN.vi, {
  icespirit: ['Tinh Linh Băng', 'Cục băng tí hon nhảy vào giữa đám đông, đóng băng cả bọn 1,2 giây.'], firespirit: ['Tinh Linh Lửa', 'Đốm lửa tí hon nhảy vào giữa đám đông rồi nổ bùng. Chỉ 1 năng lượng mà dọn được bầy nhỏ.'],
  cannoneer: ['Khổng Lồ Thần Công', 'Người khổng lồ vác thần công trên vai. Mặc kệ quân địch, đứng từ xa nã thẳng vào đèn.'], axeman: ['Thạch Sanh', 'Ném cây rìu thần: rìu chém mọi quân trên đường bay ra, rồi chém thêm lần nữa lúc bay về.'],
  monk: ['Thiền Sư Phản Chưởng', 'Bị đánh thì mở chưởng 3,5 giây: gần như không đau, đạn bắn vào bật ngược về kẻ bắn.'], dasher: ['Kiếm Khách Áo Trắng', 'Lướt xuyên qua cả đám, mỗi đứa một nhát. Đang lướt thì không ai đánh trúng.'],
  archqueen: ['Nữ Xạ Thủ Bóng Đêm', 'Bị thương là biến mất 3,5 giây và bắn nhanh hơn gấp đôi.'], spitter: ['Khủng Long Phun Độc', 'Phun nọc vào cả đám dưới đất lẫn trên không. Vũng độc để lại vừa ăn máu vừa làm chậm.'],
  darkrider: ['Kỵ Sĩ Chùy Gai', 'Có khiên, có ngựa, có chùy gai: phi vào và quật cả đám một lúc.'], zaptower: ['Tháp Sét Ẩn', 'Nằm dưới đất thì không ai đánh được. Quân địch tới gần là trồi lên giật sét.'],
  cage: ['Cũi Đô Vật', 'Hút quân địch lại gần. Cũi vỡ thì một đô vật đang cáu nhảy ra.'], tunnel: ['Cửa Địa Đạo', 'Đào ở đâu cũng được, kể cả sau lưng đèn địch: lính liên tục chui lên.'],
  judge: ['Sét Phán Xử', 'Sét đánh 3 lần vào một chỗ. Càng ít quân đứng đó thì mỗi đứa càng đau.'], flyby: ['Rồng Lửa Bay Qua', 'Rồng bay sát mặt đất, đốt cháy mọi thứ bên dưới, trúng cả quân bay.'],
  mountaingod: ['Sơn Tinh', 'Cứ 7 giây dựng núi lên từ mặt đất: quân địch bị choáng, và một tảng đá ở lại chặn đường.'], seagod: ['Thủy Tinh', 'Ném nước vào cả đám. Cứ phát thứ 4 là một con sóng lớn cuốn quân địch lùi lại.'],
  wrestler: ['Đô Vật', ''], digger: ['Lính Địa Đạo', ''], rock: ['Tảng Đá', ''], acid: ['Vũng Độc', ''], surge: ['Sóng', ''] });
Object.assign(CN.en, {
  sparkspirit: ['Spark Sprite', 'Hops at the enemy and bursts into lightning that jumps through up to 6 of them and stuns each for a moment.'], healspirit: ['Mending Sprite', 'Hops into the fight and bursts into warm light: friends around it get their health back.'],
  potboy: ['Clay-Pot Boy', 'A village boy who throws clay pots full of powder. Cheap, and clears swarms on the ground.'], axegirl: ['Twin-Axe Girl', 'Two axes and no patience: she strikes faster than anybody else at this price.'],
  snowball: ['Snowball', 'A giant snowball: hurts, throws light fighters back and slows everybody it hits.'], rollbarrel: ['Rolling Barrel', 'Rolls straight ahead over ground fighters. At the end it breaks open and a soldier jumps out.'],
  bonearmy: ['Bone Army', 'Twelve skeletons at once. They swallow a lone giant; anything that hits groups blows them away.'], darter: ['Blowpipe Hunter', 'Runs fast, shoots fast and from far away. One good hit knocks her out.'],
  irondrake: ['Ironclad Drake', 'A single flyer in iron armour that bites hard.'], vines: ['Binding Vines', 'Vines hold the 3 strongest enemies and squeeze them. Flyers are dragged to the ground, where everybody can hit them.'],
  prince: ['Young Prince', 'The longer he stands and shoots, the faster he gets. When he is hurt he calls his bodyguard.'], ram: ['Siege Log', 'Two villagers charge a building with a log. It breaks on the first hit, and they jump down to fight on.'],
  shotgun: ['Blunderbuss Hunter', 'Eight pellets in a fan. From close by all eight hit the same enemy.'], driller: ['Drill Miner', 'His drill bites harder every moment. Nearly beaten, he leaves a bomb and tunnels to the other lane.'],
  runegiant: ['Rune Giant', 'Walks at buildings and writes runes on 2 friends and a shooting building: every third blow of theirs hits much harder.'], bombtower: ['Bomb Tower', 'Throws bombs at groups on the ground, and blows up when it falls.'],
  buffalo: ['Young Buffaloes', 'Four young buffaloes swim the stream and run straight at buildings.'], brothers: ['Three Brothers', 'The big brother walks in front, his two younger brothers shoot slings behind him.'],
  bowler: ['Boulder Giant', 'Rolls a boulder that goes through the whole line on the ground and pushes everybody back.'], stormdrake: ['Storm Drake', 'Breathes lightning that jumps to 3 enemies and stuns them.'],
  rebels: ['Village Rebels', 'Five strong villagers with long knives. Hard to beat without something that hits groups.'], lassogirl: ['Lasso Rider', 'Charges at buildings while her rope keeps slowing whoever comes near her.'],
  cannoncart: ['Armoured Cannon', 'A cannon on wheels. When the cart breaks, the cannon stays and keeps shooting for 14 seconds.'], shieldline: ['Shield Line', 'Six soldiers with shields and spears, spread over the whole width of the field.'],
  ricepot: ['Village Rice Pot', 'The whole village cooks: every 6 seconds a bowl of rice flies to the Iron Horse Hero and he grows. Without him it mends the friend who is hurt most.'], smith: ['Village Smith', 'Walks behind a fighter, the Iron Horse Hero first of all, and hammers iron armour onto him.'],
  herald: ['Banner Herald', 'With his flag near the Iron Horse Hero, every enemy that falls around them counts for the Hero.'], bodyguard: ['Bodyguard', ''], bigbro: ['Big Brother', ''], cartgun: ['Broken-down Cannon', ''], digbomb: ['Drill Bomb', ''] });
Object.assign(CN.vi, {
  sparkspirit: ['Tinh Linh Sét', 'Nhảy vào địch rồi nổ thành tia sét, giật lan qua tối đa 6 đứa, đứa nào cũng khựng lại.'], healspirit: ['Tinh Linh Hồi Máu', 'Nhảy vào giữa trận rồi vỡ thành ánh sáng ấm: quân mình ở quanh được hồi máu.'],
  potboy: ['Cậu Bé Pháo Đất', 'Cậu bé làng ném pháo đất. Rẻ, dọn bầy đông dưới đất rất tốt.'], axegirl: ['Nữ Chiến Binh Song Rìu', 'Hai rìu chém liên hồi, nhanh nhất trong tầm giá.'],
  snowball: ['Quả Cầu Tuyết', 'Quả cầu tuyết khổng lồ: gây sát thương, đẩy lùi quân nhỏ và làm chậm cả đám.'], rollbarrel: ['Thùng Lăn', 'Lăn thẳng qua quân dưới đất. Tới cuối đường thùng vỡ, một chú lính nhảy ra đánh tiếp.'],
  bonearmy: ['Đội Quân Xương', 'Mười hai Lính Xương ra cùng lúc. Vây chết con to đi một mình, nhưng sợ đòn đánh lan.'], darter: ['Thợ Săn Ống Xì Đồng', 'Chạy nhanh, bắn nhanh, bắn xa. Nhưng máu mỏng, trúng một đòn mạnh là gục.'],
  irondrake: ['Rồng Giáp Sắt', 'Một con rồng bay mặc giáp sắt, cắn rất đau.'], vines: ['Dây Leo Trói', 'Dây leo trói chặt 3 quân địch trâu nhất và siết máu. Quân bay bị kéo xuống đất, ai cũng đánh được.'],
  prince: ['Thái Tử Nhỏ', 'Đứng bắn càng lâu thì bắn càng nhanh. Bị thương thì gọi Vệ Sĩ ra che.'], ram: ['Khúc Gỗ Công Thành', 'Hai anh lực điền vác gỗ húc thẳng vào nhà địch. Gỗ gãy thì hai anh nhảy xuống đánh tiếp.'],
  shotgun: ['Thợ Săn Súng Hoa Cải', 'Một phát ra 8 viên tỏa hình quạt. Đứng sát thì ăn trọn cả 8 viên.'], driller: ['Thợ Mỏ Khoan', 'Khoan càng lâu càng đau. Sắp hỏng thì để lại quả bom rồi chui sang làn bên kia.'],
  runegiant: ['Khổng Lồ Phù Phép', 'Đi phá nhà địch và vẽ bùa cho 2 quân mình và 1 công trình biết bắn: cứ đòn thứ ba của chúng là đau hơn hẳn.'], bombtower: ['Tháp Ném Bom', 'Ném bom vào cả đám dưới đất, lúc sập còn nổ thêm phát nữa.'],
  buffalo: ['Đàn Nghé', 'Bốn chú nghé bơi qua sông và húc thẳng vào nhà địch.'], brothers: ['Ba Anh Em', 'Anh Cả to khỏe đi trước đỡ đòn, hai em cầm ná bắn phía sau.'],
  bowler: ['Khổng Lồ Đá Lăn', 'Lăn tảng đá xuyên qua cả hàng quân dưới đất và đẩy lùi tất cả.'], stormdrake: ['Rồng Sấm', 'Phun tia sét giật lan 3 quân địch, trúng là khựng.'],
  rebels: ['Nghĩa Quân Áo Vải', 'Năm nông dân cầm mã tấu, vừa trâu vừa đau. Không có đánh lan thì rất khó đỡ.'], lassogirl: ['Nữ Kỵ Sĩ Thòng Lọng', 'Phi thẳng vào nhà địch, tay quăng thòng lọng làm chậm đứa nào lại gần.'],
  cannoncart: ['Xe Pháo Bọc Thép', 'Khẩu pháo chạy bằng bánh xe. Xe hỏng thì pháo nằm lại bắn tiếp 14 giây.'], shieldline: ['Hàng Quân Khiên', 'Sáu lính cầm khiên và giáo, dàn hàng ngang khắp cả sân.'],
  ricepot: ['Nồi Cơm Làng Gióng', 'Cả làng góp gạo: cứ 6 giây một bát cơm bay tới Dũng Sĩ Ngựa Sắt, ăn xong lại lớn thêm. Không có Dũng Sĩ thì hồi máu cho quân yếu nhất.'], smith: ['Thợ Rèn Làng Gióng', 'Đi sau quân mình, ưu tiên Dũng Sĩ Ngựa Sắt, và rèn áo giáp sắt cho nó.'],
  herald: ['Sứ Giả Cờ Lệnh', 'Cầm cờ đứng gần Dũng Sĩ Ngựa Sắt thì mọi quân địch gục quanh đó đều tính cho Dũng Sĩ.'], bodyguard: ['Vệ Sĩ', ''], bigbro: ['Anh Cả', ''], cartgun: ['Khẩu Pháo Nằm Lại', ''], digbomb: ['Bom Mỏ', ''] });
Object.assign(CN.en, {
  lampgirl: ['Lantern Girl', 'She carries a star lantern. Nobody near her can hide, not even inside smoke.'], owleye: ['Owl-Eye Archer', 'Sees straight through smoke and shoots from far away. Whoever she hits stays lit up, so the whole team can aim at them.'],
  sniffer: ['Tracker Dinosaur', 'Smells hidden enemies, charges into the smoke and pins the first one down.'], windlord: ['Smoke-Eater Giant', 'Breathes in every enemy smoke cloud, grows stronger from it, then blows it over the nearest enemy lantern.'],
  firejug: ['Fire Breather', 'Breathes fire at groups. When he meets smoke he sets it alight and it blows up on everybody hiding inside.'], dawndrake: ['Dawn Dragon', 'Spits balls of sunlight. Everybody caught in the light stays lit up for a while.'],
  beacon: ['Beacon Tower', 'A watch fire that shoots flames. Around it nobody can hide, and your lanterns cannot be blinded.'], windmill: ['Windmill', 'Blows smoke away, and every 4 seconds a gust throws back whoever comes close.'],
  flare: ['Signal Flare', 'Cheap and quick: clears the smoke and lights up everybody under it.'], bigwind: ['Great Gust', 'A wall of wind rushes ahead, sweeps up all the smoke and throws enemies back, flyers too.'],
  shower: ['Cloudburst', 'Rain for 5 seconds. No smoke can hang in it, and enemies get slow and hurt.'], sunray: ['Sun Mirror', 'A blinding beam. It clears smoke and burns those who were hiding much harder.'],
  turnwind: ['Turning Wind', 'Turns enemy smoke against them: now it hides your fighters and blinds their lantern. It also blows enemies back and speeds up your own.'] });
Object.assign(CN.vi, {
  lampgirl: ['Cô Gái Rước Đèn', 'Cầm đèn ông sao đi rước. Đứng gần cô thì không đứa nào nấp được, kể cả trong khói.'], owleye: ['Xạ Thủ Mắt Cú', 'Nhìn xuyên khói, bắn từ rất xa. Ai trúng tên thì bị soi sáng, cả đội cùng nhắm được.'],
  sniffer: ['Khủng Long Đánh Hơi', 'Ngửi ra quân đang nấp, lao thẳng vào khói và đè chặt đứa đầu tiên.'], windlord: ['Khổng Lồ Nuốt Khói', 'Hít sạch khói của địch để mạnh thêm, rồi phun trả vào đèn địch gần nhất.'],
  firejug: ['Nghệ Nhân Phun Lửa', 'Phun lửa vào cả đám. Gặp khói thì châm cho nổ tung, đứa nào nấp trong đó dính hết.'], dawndrake: ['Rồng Bình Minh', 'Phun quả cầu nắng. Ai dính nắng thì bị soi sáng một lúc.'],
  beacon: ['Đài Lửa Canh', 'Đài lửa vừa bắn vừa soi. Quanh đài không ai nấp được, đèn của bạn cũng không bị khói che.'], windmill: ['Cối Xay Gió', 'Thổi tan khói, cứ 4 giây lại nổi một cơn gió hất văng quân địch ở gần.'],
  flare: ['Pháo Sáng', 'Rẻ và nhanh: tan khói ngay, quân địch bên dưới bị soi sáng.'], bigwind: ['Luồng Gió Lớn', 'Bức tường gió lao thẳng lên, cuốn sạch khói và hất lùi quân địch, cả quân bay.'],
  shower: ['Mưa Rào', 'Mưa 5 giây. Trong mưa không khói nào tụ được, quân địch vừa chậm vừa mất máu.'], sunray: ['Gương Mặt Trời', 'Chiếu một luồng nắng gắt: tan khói, đứa nào đang nấp thì cháy đau hơn hẳn.'],
  turnwind: ['Đổi Chiều Gió', 'Biến khói của địch thành khói của bạn: che quân bạn, bịt mắt đèn địch. Ngoài ra còn thổi lùi địch và giúp quân bạn chạy nhanh.'] });
Object.assign(CN.en, {
  mirrorknight: ['Mirror Knight', 'His shield is a mirror: half of every blow goes straight back to whoever struck him.'], holyguard: ['Holy Guard', 'The first 3 blows do nothing to her at all.'], moonblade: ['Blood Moon Blade', 'Every cut heals her, and heals your weakest lantern too.'],
  reaper: ['Shadow Reaper', 'His third blow kills any fighter outright, giants too.'], spellsage: ['Card Sage', 'Every spell anybody casts makes him stronger, even the enemy\'s.'], trapper: ['Trap Girl', 'Lays a face-down snare ahead of her every few seconds.'],
  sealstone: ['Sealed Colossus', 'Every card you play breaks one seal. Break all four and the Colossus wakes.'], sealgod: ['Colossus', 'The giant that slept under four seals.'],
  mirrorcoat: ['Mirror Coat', 'For a while your side throws blows back at whoever strikes.'], mirrortrap: ['Mirror Trap', 'Lies face down. As soon as an enemy strikes near it, everybody there is hit hard.'], pitfall: ['Pitfall', 'Lies face down. The first big enemy that steps on it falls in.'], snare: ['Snare', 'A small pit under a card.'],
  nullify: ['Counterspell', 'Lies face down and calls off the next enemy spell that lands near it.'], recall: ['Call of the Fallen', 'Brings your best fighter who fell in the last 30 seconds back to life.'], mindtake: ['Mind Strings', 'The strongest enemy fighter there fights for you for a while.'],
  fusion: ['Fusion', 'Melts your fighters there into one and your buildings into one, copies too, with the strength of all.'], blackhole: ['Black Hole', 'Drags in both sides, then crushes everybody.'] });
Object.assign(CN.vi, {
  mirrorknight: ['Hiệp Sĩ Gương', 'Khiên của anh là tấm gương: một nửa mỗi đòn dội thẳng lại kẻ đánh.'], holyguard: ['Hộ Vệ Thánh', 'Ba đòn đầu tiên đánh vào cô hoàn toàn vô hại.'], moonblade: ['Nữ Kiếm Trăng Máu', 'Mỗi nhát chém hồi máu cho cô và cho cả đèn yếu nhất của bạn.'],
  reaper: ['Thần Bóng Đêm', 'Nhát thứ ba hạ gục luôn mọi quân, kể cả khổng lồ.'], spellsage: ['Đạo Sĩ Bài Phép', 'Hễ có ai đánh phép là ông mạnh thêm, kể cả phép của địch.'], trapper: ['Cô Gái Gài Bẫy', 'Cứ vài giây lại úp một lá bẫy phía trước mặt.'],
  sealstone: ['Khổng Lồ Phong Ấn', 'Mỗi lá bạn đánh ra gỡ một lá bùa. Gỡ đủ bốn lá thì Khổng Lồ thức dậy.'], sealgod: ['Khổng Lồ Thức Tỉnh', 'Người khổng lồ ngủ dưới bốn lá bùa.'],
  mirrorcoat: ['Áo Gương', 'Trong một lúc, bên bạn dội đòn lại bất cứ ai đánh vào.'], mirrortrap: ['Bẫy Gương', 'Nằm úp trên sân. Địch vừa ra đòn gần đó là cả đám dính đòn nặng.'], pitfall: ['Hố Tử Thần', 'Nằm úp trên sân. Quân to đầu tiên giẫm lên là rơi xuống hố.'], snare: ['Hố Nhỏ', 'Một cái hố nhỏ dưới lá bài úp.'],
  nullify: ['Hóa Giải Phép', 'Nằm úp trên sân và hủy phép kế tiếp của địch rơi gần đó.'], recall: ['Gọi Hồn Chiến Binh', 'Gọi quân mạnh nhất của bạn vừa ngã xuống trong 30 giây qua sống lại.'], mindtake: ['Dây Rối Tâm Trí', 'Quân mạnh nhất của địch ở đó đánh cho bạn một lúc.'],
  fusion: ['Hợp Thể', 'Quân của bạn ở đó nhập thành một, công trình cũng nhập thành một, mạnh bằng tất cả cộng lại.'], blackhole: ['Hố Đen', 'Hút cả hai bên vào rồi nghiền nát tất cả.'] });
CN.en.copycat = ['Copycat', 'Plays the card you just played once more, for 1 energy extra.'];
CN.vi.copycat = ['Mèo Nhại', 'Đánh lại đúng lá bạn vừa đánh, giá cao hơn 1 năng lượng.'];
const CNm = k => (CN[LANG][baseOf(k)] || CN.en[baseOf(k)])[0];

/* ------------------------------------------------------------------ the battle (host and solo only) */
let S = null, byId = new Map();
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function mkHand(deck, extra) { const d = shuffle(deck); return Object.assign({ deck: deck.slice(), hand: d.slice(0, 4), q: d.slice(4), e: 5 }, extra); }
// the hand under the rules of a stage: no spells at all, or a stream of random cards after the first four
function ruleHand(P, ai) {
  if (!['nospell', 'lucky', 'egg', 'herd', 'boon', 'draft', 'genie'].some(k => S.R[k])) return; P.lk = P.deck.reduce((n, k) => n + ((P.lv && P.lv[k]) | 0 || 1), 0) / P.deck.length;
  if (S.R.nospell) { const d = P.deck.filter(k => CARDS[k].kind !== 'spell'); for (const k of ['guard', 'sling', 'spears', 'giant', 'drakes', 'mage']) if (d.length < 6 && !d.includes(k)) d.push(k); const q = shuffle(d); P.hand = q.slice(0, 4); P.q = q.slice(4); if (ai) P.deck = d; }
  if (S.R.lucky) P.q = [luckyCard(P)];
}
function luckyCard(P) { const L = CK.filter(k => !CARDS[k].hide && !CARDS[k].echo && !P.hand.includes(k) && !P.q.includes(k) && (!S.R.nospell || CARDS[k].kind !== 'spell')); return L[Math.floor(Math.random() * L.length)]; }
function mkTowers() {
  const T = []; let id = 1;
  for (const team of [0, 1]) for (const k of ['L', 'R', 'M']) {
    const d = k === 'M' ? TWD.main : TWD.side, y0 = k === 'M' ? 27.4 : 24.3;
    T.push({ id: id++, tower: true, team, k, x: k === 'L' ? 3.5 : k === 'R' ? 14.5 : 9, y: team === 0 ? y0 : FH - y0, hp: d.hp, mh: d.hp, r: d.r, cd: 0, tgt: 0, dead: false, fl: 0 });
  }
  return T;
}
// outside the defence each of the computer's lanterns has exactly the health of the players' lantern of the same kind
function evenLamps() { if (S.mode !== 'waves') for (const b of S.towers) if (b.team === 1) { const mh = Math.round(S.towers.find(t => t.team === 0 && t.k === b.k).mh / (S.kp || 1)); if (b.mh !== mh) { if (!b.dead) b.hp = Math.max(1, Math.round(b.hp * mh / b.mh)); b.mh = mh; } } }    // the lamp keeper's extra health is yours alone
// one computer for one player; when a second player sits down, a second computer with its own deck, style and lane joins the other side
function aiTune() {
  const D = DIFF[S.df] || DIFF.normal, duo = S.pl.length > 1;
  if ((duo || S.R.duel) && S.ais.length < 2) {
    const st = S.mode === 'camp' ? stageOf(S.stage, S.at) : null, a = newAI(st ? REGIONS[st.r].st[(st.j + 1) % 3] : null);
    if (a.st === S.ais[0].st) { const o = SKEYS.filter(k => k !== a.st); a.st = o[Math.floor(Math.random() * o.length)]; Object.assign(a, mkHand(aiDeck(a.st), {})); }
    if (S.mode !== 'waves') Object.assign(a, mkHand(shareDeck(a.st, S.mir && S.pl[1] ? [S.pl[1].deck] : S.pl.map(p => p.deck), S.pl[1] ? S.mir : 0), {}));
    ruleHand(a, 1); a.lane = 1 - S.ais[0].lane; a.k2 = 1; if (S.mode === 'waves') a.e = 0; S.ais.push(a);
    fx({ k: 'ban', b: 'aiStyleB', s: a.st, dl: S.t > 1 ? 0 : 3.4 });
  }
  for (const A of S.ais) { A.mul = S.mode === 'waves' ? 0 : D.mul * S.em * (duo ? (S.R.duel ? 1.05 : .9) + (S.mode === 'camp' && S.at < HUNT_AT ? DUO.mul : 0) : S.R.duel ? .62 : 1) * (S.R.hold ? 1.2 : 1); A.max = EMAX; }
  S.ai = S.ais[0]; evenLamps();    // also when the second player walks in halfway
}
function newGame(players, df, cfg) {
  cfg = cfg || {}; const mode = GROW[cfg.m] ? cfg.m : 'quick', stg = mode === 'camp' ? stageOf(clamp(cfg.st | 0, 0, NSTAGE - 1), cfg.at) : null;
  if (stg) df = stg.df;
  S = { t: 0, left: MATCH, ot: false, dbl: false, ph: 'play', paused: null, res: null, df: DIFF[df] ? df : 'normal', cr: [0, 0], towers: mkTowers(), units: [], pj: [], casts: [], fxOut: [], nid: 100, pid: 0,
    mode, stage: stg ? stg.i : 0, at: stg ? stg.at : 0, gl: null, cfg: { m: mode, st: stg ? stg.i : 0 }, mid: Math.random().toString(36).slice(2, 9), R: Object.fromEntries((stg ? stg.ru : []).map(k => [k, 1])), em: stg ? stg.em : 1, cas: stg ? stg.cas : 0, mt: 12, sn: 18, ft: 0, es: 30, wave: 0, wt: 8, gold: 0, raze: 0, eb: 1, spM: 1, aiPow: 1, twM: [1, 1], pick: null, ht: null, bt: null, bk: null,
    pl: [], ais: [newAI(stg && stg.st)] };
  S.ai = S.ais[0]; setBoard(stg ? stg.ru : []);
  for (const t of S.towers) { t.hp = t.mh = t.mh * lampF(); if (bare && t.k !== 'M') { t.dead = true; t.hp = 0; } }
  S.pl = players.map(mkPl); for (const p of S.pl) ruleHand(p); tuneLamps(); if (mode !== 'waves') { S.mir = stg ? stg.mir : Math.random() < SHARE ? 5 + Math.floor(Math.random() * 6) : 0; Object.assign(S.ai, mkHand(shareDeck(S.ai.st, S.pl.map(p => p.deck), S.mir), {})); }
  ruleHand(S.ai, 1); fxAll = []; parts = []; ground = []; pops = []; emos = []; party = null; gloom = 0; punch = 0; flashA = 0; uMem = new Map(); pMem = new Map(); kicks = new Map(); banners = []; sel = -1; pend = []; aiTune();
  if (stg) {
    S.aiPow = stg.pow; if (stg.cas) { S.twM[1] = 1 + BASE.lamp * stg.cas; for (const A of S.ais) A.e = EMAX; } if (S.R.tough) S.twM[1] *= 1.3;
    if (S.R.rich) { S.eb = 2; for (const p of S.pl) p.e = EMAX; for (const A of S.ais) A.e = 8; }
    if (S.R.fast) S.spM = 1.3; if (S.R.giga) S.spM = .84;
    if (S.R.horde) S.ht = 15;
    if (stg.boss && !S.R.hunt && !S.R.dash) { S.bt = 25; S.bk = stg.boss; S.bk2 = stg.boss2; }
    goalStart(stg); if (S.R.genie) S.gn = [0, 0]; if (S.R.draft) draftOn(); fx({ k: 'ban', b: 'stageB', s: stNo(stg.i) }); const pm = PARTY.find(k => S.R[k] && k !== 'dash'); if (S.gl) fx({ k: 'ban', b: 'goalB_' + S.gl.k, s: S.gl.n, dl: 1.7 }); else if (pm) fx({ k: 'ban', b: 'party_' + pm, dl: 1.7 }); else fx({ k: 'ban', b: 'aiStyle', s: S.ai.st, dl: 1.7 }); if (S.mir) fx({ k: 'ban', b: 'mirB', s: mirN(S.mir, S.pl[0].deck.length) + '/' + S.pl[0].deck.length, dl: S.ais.length > 1 ? 5.1 : 3.4 });
  } else if (mode === 'waves') { for (const A of S.ais) A.e = 0; fx({ k: 'ban', b: 'wavesB' }); }
  else { fx({ k: 'ban', b: 'go' }); fx({ k: 'ban', b: 'aiStyle', s: S.ai.st, dl: 1.7 }); if (S.mir) fx({ k: 'ban', b: 'mirB', s: mirN(S.mir, S.pl[0].deck.length) + '/' + S.pl[0].deck.length, dl: S.ais.length > 1 ? 5.1 : 3.4 }); }
}
const side = t => t.k === 'M' ? TWD.main : TWD.side;
function canPlace(towers, team, k, x, y) {
  const d = CARDS[k]; if (!d) return false;
  if (d.kind === 'spell' && !d.own) return x >= 0 && x <= FW && y >= 0 && y <= FH;
  if (x < .4 || x > FW - .4 || y < .4 || y > FH - .4) return false;
  if (y > RIVER0 - .3 && y < RIVER1 + .3) return false;
  if (d.any) { for (const t of towers) if (!t.dead && Math.hypot(t.x - x, t.y - y) < t.r + (d.kind === 'bld' ? d.r : .5)) return false; return true; }
  const left = x < 9;
  if (team === 0) { const open = !bare && towers[3 + (left ? 0 : 1)].dead; if (y < (open ? 9.5 : RIVER1 + .5)) return false; }
  else { const open = !bare && towers[left ? 0 : 1].dead; if (y > (open ? 20.5 : RIVER0 - .5)) return false; }
  if (d.kind === 'bld') for (const t of towers) if (!t.dead && Math.hypot(t.x - x, t.y - y) < t.r + d.r) return false;
  return true;
}
// room for a copied building right beside the real one
function freeSpot(u) {
  for (const m of [2.4, 2, 3, 3.8]) for (const a of [0, 4, 2, 6, 1, 3, 5, 7]) { const x = u.x + Math.cos(a * TAU / 8) * u.r * m, y = u.y + Math.sin(a * TAU / 8) * u.r * m; if (canPlace(S.towers, u.team, u.k, x, y) && !S.units.some(e => e.bldg && e !== u && e.hp > 0 && Math.hypot(e.x - x, e.y - y) < e.r + u.r - .05)) return { x, y }; }
  return null;
}
// the closest spot to (x, y) where your team may really put card k
function nearOk(towers, k, x, y) {
  x = Math.max(0, Math.min(FW, x)); y = Math.max(0, Math.min(FH, y)); if (canPlace(towers, 0, k, x, y)) return { x, y };
  let b = null, bd = 1e9; const put = (X, Y) => { const q = (X - x) ** 2 + (Y - y) ** 2; if (q < bd && canPlace(towers, 0, k, X, Y)) { bd = q; b = { x: X, y: Y }; } };
  for (let Y = .42; Y < FH - .4; Y += .5) { put(x, Y); for (let X = .42; X < FW - .4; X += .5) put(X, Y); }
  if (b) { const c = b; for (let i = -6; i <= 6; i++) { put(x, c.y + i * .1); for (let j = -6; j <= 6; j++) put(c.x + j * .1, c.y + i * .1); } }
  return b;
}
// owner o plays the card in hand slot s at (x, y). Returns why not, or null.
function playCard(o, s, k, x, y, dep) {
  if (S.ph !== 'play') return 'over'; if (S.paused) return 'paused';
  const P = o === 2 ? S.ai : S.pl[o]; if (!P || !CARDS[k]) return 'gone';
  let i = P.hand[s] === k ? s : P.hand.indexOf(k); if (i < 0) return 'gone';
  const d = CARDS[k], team = o === 2 ? 1 : 0, src = k; if (d.echo) return 'echo';
  if (P.e < d.c) return 'energy';
  if (!canPlace(S.towers, team, k, x, y)) return 'zone';
  P.e -= d.c; const ro = roleOf(o), mo = P.mods && P.mods[src], sup = S.R.super && d.kind === 'unit' && src === superOf(P); if (S.gn) genieAdd(team, d.c); if (ro === 'titan' && d.c >= RO.tiC) { P.e += 1; fx({ k: 'rl', i: 14, o, n: 1, p: [r2(x), r2(y)] }); } P.hand[i] = P.q.shift(); P.q.push(S.R.lucky ? luckyCard(P) : k); k = baseOf(k); catTo(P.hand, k); catTo(P.q, k); aiSaw(o, k, x);
  breakSeals(o, o === 2 && S.ai.k2 ? 1 : 0);
  if (src !== k) fx({ k: 'echo', x: r2(x), y: r2(y), o });
  if (d.kind === 'spell') { const m = mulFor(o, src); S.casts.push({ id: ++S.pid, k, x, y, team, o, t: d.delay, src, pw: m.dmg, ug: m.ug, du: durUp(d, m.ug), a2: o === 2 && S.ai.k2 ? 1 : 0 }); fx({ k: 'cast', c: k, x: r2(x), y: r2(y), o });
    if (S.R.veto && team === 0) { S.vn = (S.vn | 0) + 1; if (S.vn % 4 === 0) S.casts[S.casts.length - 1].vt = 1; else fx({ k: 'vcount', x: r2(x), y: r2(y), n: S.vn % 4 }); }
    if (mo && mo.again) { const c = S.casts[S.casts.length - 1]; S.casts.push(Object.assign({}, c, { id: ++S.pid, t: c.t + 1.1 })); }
    spellCast(team, x, y); return null; }
  const n0 = S.units.length; S.mob = ro === 'horde'; spawn(o, k, x, y, ((dep == null ? 1 : dep) + (d.any ? .8 : 0)) * (ro === 'vanguard' && d.kind === 'unit' ? .5 : 1), null, src); S.mob = false;
  if (ro && d.kind === 'unit') roleOn(ro, S.units.slice(n0), CARDS[k]);
  if (S.R.champ && o === 2 && d.kind === 'unit' && (P.chn = (P.chn || 0) + 1) % 4 === 0) for (const u of S.units.slice(n0)) { u.el = 1; u.hp = u.mh = Math.round(u.mh * 1.9); u.pw = (u.pw || 1) * 1.35; }
  if (sup) for (const u of S.units.slice(n0)) { u.el = 1; u.hp = u.mh = Math.round(u.mh * 2); u.pw = (u.pw || 1) * 1.5; }
  if (mo) boonOn(mo, S.units.slice(n0), o, team, x, y, src);
  if ((S.R.dbl || mo && mo.twin) && d.kind === 'unit') { S.mkCl = 1; const n1 = S.units.length, X = clamp(x + (x < 9 ? 1.1 : -1.1), .5, FW - .5); spawn(o, k, X, clamp(y + (team ? -.6 : .6), 1, FH - 1), dep == null ? 1 : dep, null, src); S.mkCl = 0; for (const u of S.units.slice(n1)) fx({ k: 'twin', x: r2(u.x), y: r2(u.y) }); }
  if (S.R.twins && o === 2 && d.kind === 'unit' && (P.twn = (P.twn || 0) + 1) % 3 === 0) { S.mkCl = 1; const n1 = S.units.length, X = clamp(x + (x < 9 ? 1.1 : -1.1), .5, FW - .5); spawn(o, k, X, Math.max(1, y - .6), dep == null ? 1 : dep, null, src); S.mkCl = 0; for (const u of S.units.slice(n1)) fx({ k: 'twin', x: r2(u.x), y: r2(u.y) }); }
  fx({ k: 'dep', x: r2(x), y: r2(y), o, c: k });
  return null;
}
// what a role gives the fighters that just came out of the hand
function roleOn(ro, L, d) {
  let on = ro === 'horde' && !few(d) || ro === 'beast' && L.some(u => BEAST.has(u.k)) || ro === 'archer' && far(d);
  for (const u of L) {
    if (ro === 'shadow') { u.vz = u.dep + RO.shT; u.zs = 0; u.am = 0; u.fb = 1; on = true; }
    else if (ro === 'guard' && few(d)) { u.sh = u.sm = Math.round((u.sh || 0) + u.mh * RO.guS); on = true; }
    else if (ro === 'titan' && d.c >= RO.tiC) u.hp = u.mh = Math.round(u.mh * RO.tiH);
    else if (ro === 'vanguard') { u.hs = RO.vaT; on = true; }
  }
  if (on && L.length) fx({ k: 'rl', i: ROLES.indexOf(ro), o: L[0].o, p: L.slice(0, 6).flatMap(u => [r2(u.x), r2(u.y)]) });
}
// roles that work all the time: the medic mends, the thief lives off fallen enemies, the necromancer raises his own dead
function rolesTick(dt) {
  if (!GROW[S.mode]) return;
  S.pl.forEach((P, o) => {
    if (P.role === 'medic' && (P.rt = (P.rt == null ? RO.medT : P.rt) - dt) <= 0) { P.rt = RO.medT; const p = []; for (const u of S.units) if (u.o === o && !u.bldg && !u.cl && u.dep <= 0 && u.hp > 0 && u.hp < u.mh) { u.hp = Math.min(u.mh, u.hp + u.mh * RO.medH); p.push(r2(u.x), r2(u.y)); } if (p.length) fx({ k: 'rl', i: 4, o, p: p.slice(0, 24) }); }
  });
}
function rolesDead(u, d) {
  if (u.cl || u.bldg || !GROW[S.mode]) return;
  if (u.team === 1) S.pl.forEach((P, o) => { if (P.role !== 'thief') return; const n = d.hide ? .04 : RO.thP * d.c / (d.n || 1); P.e = Math.min(EMAX, P.e + n); if ((P.loot = (P.loot || 0) + n) >= 1) { P.loot -= 1; fx({ k: 'rl', i: 13, o, n: 1, p: [r2(u.x), r2(u.y)] }); } });
  else if (roleOf(u.o) === 'necro' && !d.hide && few(d) && !(d.onDeath === 'egg' && !u.rb)) { spawn(u.o, 'skel', u.x, u.y, .3, d.c >= 5 ? 3 : d.c >= 3 ? 2 : 1, u.src); fx({ k: 'rl', i: 9, o: u.o, p: [r2(u.x), r2(u.y)] }); }
}
const big1 = (d, m) => { if (S.R.giga && d.kind === 'unit' && !d.hide) { m.hp *= 1.6; m.dmg *= 1.3; } return m; };    // the land of giants
function spawn(o, k, x, y, dep, cnt, src, a2) {
  if (a2 == null) a2 = o === 2 && S.ai && S.ai.k2 ? 1 : 0;
  if (CARDS[k].mix && !cnt) { for (const [q, c, ox, oy] of CARDS[k].mix) spawn(o, q, x + ox, y + oy * (o === 2 ? -1 : 1), dep, c, src || k, a2); return; }    // a card that brings several kinds of fighters
  const d = CARDS[k], team = o === 2 ? 1 : 0, n = S.mob ? mob(cnt || d.n || 1) : cnt || d.n || 1, ro = roleOf(o), m = big1(d, roleMul(ro, k, mulFor(o, src || k))), hp = S.mkCl ? COPYHP : Math.round(d.hp * m.hp);
  const offs = d.line && !cnt ? Array.from({ length: n }, (_, i) => [1.5 + i * (FW - 3) / (n - 1) - x, 0]) : n === 1 ? [[0, 0]] : n === 2 ? [[-.45, 0], [.45, 0]] : n === 4 ? [[-.42, -.42], [.42, -.42], [-.42, .42], [.42, .42]] : Array.from({ length: n }, (_, i) => [Math.cos(i / n * TAU) * .6, Math.sin(i / n * TAU) * .6]);
  for (const [ox, oy] of offs) S.units.push({ id: S.nid++, k, o, team, x: clamp(x + ox, .3, FW - .3), y: clamp(y + oy, .3, FH - .3), hp, mh: hp, a2: o === 2 ? a2 : 0, pw: m.dmg, rm: m.rate, lm: m.life, em: m.every, ug: m.ug, src: src || k, r: d.r, air: !!d.air, bldg: d.kind === 'bld', cd: 0, tgt: 0, rt: 0, dep, dep0: dep, sp: (d.every || 0) * m.every || (d.pump ? pumpT(d, m.ug) : 0) || (d.summon ? 2 : 0), stun: 0, a: 0, fl: 0, ang: team === 0 ? -Math.PI / 2 : Math.PI / 2, inR: false, cl: S.mkCl ? 1 : 0, om: S.mkCl ? Math.round(d.hp * m.hp) : 0, br: S.mkCl ? 0 : d.bar || 0, sh: S.mkCl ? 0 : Math.round((d.sh || 0) * m.hp + (S.R.armor && o === 2 && d.kind === 'unit' && !d.hide ? hp * .3 : 0)) });
  for (const u of S.units) if (u.sm == null) u.sm = u.sh || 0;    // how thick the shield was when new
}
// a phantom can't be aimed at until it strikes
const hidden = e => !e.tower && !(e.mk > 0) && (e.vz > 0 || !!(CARDS[e.k].ghost || CARDS[e.k].hole) && !(e.iv > 0));
const unseen = (e, d) => hidden(e) && !d.keen && !(d.haze && (e.iv > 0 || !CARDS[e.k].ghost && !CARDS[e.k].hole));    // can a fighter with card d not aim at e? keen eyes see everybody, haze only looks through smoke
// inside the pink of a War Horn, or behind the shield of a Guardian Charm, nobody is stunned or thrown about
const steady = e => e.hr > 0 || (e.wd && e.sh > 0);
// a third bridge in the middle leads straight to the big lantern
const midway = u => S.R.mid && Math.abs(u.x - 9) < 2.4;
function laneTower(u) { const b = u.team === 0 ? 3 : 0; if (midway(u)) return S.towers[b + 2]; const s = S.towers[b + (u.x < 9 ? 0 : 1)]; return s.dead ? S.towers[b + 2] : s; }
function findTarget(u) {
  const d = CARDS[u.k], sight = u.bldg ? d.rng + u.r : Math.max(d.post || 5.5, d.rng + 1.5);
  let best = null, bd = Infinity;
  const look = e => { if (d.post && Math.hypot(e.x - u.px, e.y - u.py) > d.post + e.r) return; const dd = Math.hypot(e.x - u.x, e.y - u.y) - e.r - u.r; if (d.minR && dd < d.minR) return; const dq = d.keen && hidden(e) ? dd - 3 : dd; if (dd <= sight && dq < bd) { bd = dq; best = e; } };
  const mw = !u.bldg && midway(u); for (const t of S.towers) if (t.team !== u.team && !t.dead && !(mw && t.k !== 'M')) look(t);
  for (const e of S.units) {
    if (e.team === u.team || e.dep > 0 || e.hp <= 0) continue;
    if (d.bt && (!e.bldg || CARDS[e.k].hatch)) continue;
    if (unseen(e, d)) continue;
    if (e.air && !d.hitsAir) continue;
    look(e);
  }
  if (!best && !u.bldg && !d.post) best = laneTower(u);
  return best;
}
// one wave of the palm fan and the enemy's smoke is gone: whoever hid in it, or walks unseen, can be aimed at again, their sneak blow is lost, and a blinded lantern sees
function clearAir(u, d) {
  const L = clearAt(u.team, u.x, u.y, d.clear); if (L.length) u.a = .22;
  for (const c of L) { const r = CARDS[c.k].rad; windPush(u.team, u.x, u.y, c.x, c.y, r, 1); fx({ k: 'gust', x: r2(u.x), y: r2(u.y), x1: r2(c.x), y1: r2(c.y), r }); }
}
// takes every enemy smoke cloud within r away and hands them back; whoever is left standing there is seen, for mk more seconds even in new smoke
function clearAt(team, x, y, r, mk) {
  const inR = (e, q) => Math.hypot(e.x - x, e.y - y) <= r + q, L = [];
  for (const c of S.casts) if (c.on && !c.done && c.team !== team && CARDS[c.k].veil && inR(c, CARDS[c.k].rad)) { c.done = true; L.push(c); for (const e of S.units) if (e.team !== team && e.am === c.id) unveil(e); }
  if (L.length) S.casts = S.casts.filter(c => !c.done);
  for (const e of S.units) if (e.team !== team && e.hp > 0 && inR(e, e.r)) { unveil(e); if (mk) e.mk = Math.max(e.mk || 0, mk); }
  wakeLamps(team, x, y, r); return L;
}
function unveil(e) { const h = hidden(e); if (e.am || e.vz > 0) { e.vz = 0; e.zs = 0; e.am = 0; } if (CARDS[e.k].ghost || CARDS[e.k].hole) e.iv = Math.max(e.iv || 0, .4); if (h) fx({ k: 'bare', x: r2(e.x), y: r2(e.y), r: e.r }); }
function wakeLamps(team, x, y, r) { for (const t of S.towers) if (t.team === team && !t.dead && t.bl > S.t && Math.hypot(t.x - x, t.y - y) <= r + t.r) { t.bl = 0; t.cd = Math.min(t.cd, .3); } }
function paint(e, n) { if (e.tower) return; const m = e.mk > 0; unveil(e); e.mk = Math.max(e.mk || 0, n); if (!m) fx({ k: 'spot', x: r2(e.x), y: r2(e.y), r: e.r }); }
// a lamp: the smoke stays, but nobody in its light is hidden by it, and no lantern of ours in its light is blinded
function litStep(u, d) { for (const e of S.units) if (e.team !== u.team && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= d.lit + e.r) { unveil(e); e.mk = Math.max(e.mk || 0, .35); } wakeLamps(u.team, u.x, u.y, d.lit); }
// the giant breathes the smoke in: it makes him stronger, and he blows it over the nearest enemy lantern
function swallowUp(u, d) {
  const L = clearAt(u.team, u.x, u.y, d.swallow); if (!L.length) return; u.sw = (u.sw || 0) + L.length; u.pw = (u.pw || 1) * (1 + d.swP * L.length); if (!u.cl) u.hp = Math.min(u.mh, u.hp + u.mh * d.swP * L.length); u.a = .22;
  let t = null, bd = 1e9; for (const e of S.towers) if (e.team !== u.team && !e.dead) { const q = Math.hypot(e.x - u.x, e.y - u.y); if (q < bd) { bd = q; t = e; } }
  if (t) S.casts.push({ id: ++S.pid, k: 'smoke', x: t.x, y: t.y, team: u.team, o: u.o, t: .8, src: u.src, pw: u.pw, a2: u.a2 });
  fx({ k: 'swallow', x: r2(u.x), y: r2(u.y), p: L.flatMap(c => [r2(c.x), r2(c.y)]), x1: t ? r2(t.x) : 0, y1: t ? r2(t.y) : 0, n: u.sw });
}
// one breath of fire and the smoke itself burns, with everybody in it
function igniteUp(u, d) { for (const c of clearAt(u.team, u.x, u.y, d.ignite)) { const r = CARDS[c.k].rad; splashAt(u.team, c.x, c.y, r, d.igD * (u.pw || 1), true, .5); u.a = .22; u.ang = Math.atan2(c.y - u.y, c.x - u.x); fx({ k: 'ignite', x: r2(u.x), y: r2(u.y), x1: r2(c.x), y1: r2(c.y), r }); } }
function millStep(u, d, dt) {
  if ((u.wt = (u.wt || 0) - dt) <= 0) { u.wt = .15; clearAir(u, d); }
  u.bw = (u.bw == null ? 1.2 : u.bw) - dt; if (u.bw > 0) return; if (!S.units.some(e => e.team !== u.team && !e.bldg && e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= d.blowR + e.r)) { u.bw = .2; return; }
  u.bw = d.blow; u.a = .22; splashAt(u.team, u.x, u.y, d.blowR, d.blowD * (u.pw || 1), true, .35); windPush(u.team, u.x, u.y, u.x, u.y, d.blowR, 1.3); fx({ k: 'gale', x: r2(u.x), y: r2(u.y), r: d.blowR });
}
// the wind turns: enemy smoke now hides us and blinds them, their fighters are blown back, ours walk with the wind behind them
function turnUp(c, d) {
  for (const q of clearAt(c.team, c.x, c.y, d.rad, 2)) S.casts.push({ id: ++S.pid, k: 'smoke', x: q.x, y: q.y, team: c.team, o: c.o, t: .05, src: c.src, pw: c.pw, ug: c.ug, du: durUp(CARDS.smoke, c.ug), a2: c.a2 });
  windPush(c.team, c.x, c.y + (c.team ? -5 : 5), c.x, c.y, d.rad, 1.6); for (const e of S.units) if (e.team === c.team && !e.bldg && e.hp > 0 && Math.hypot(e.x - c.x, e.y - c.y) <= d.rad + e.r) spur(e, up5(d.swift, c.ug), faster(HS, c.ug));
}
// the healer picks somebody to walk behind: a big fighter close by if there is one, else a building; alone she tends a hurt lantern or waits on her own side
function trailStep(u, d, s, dt) {
  const back = u.team === 0 ? 1 : -1, val = e => (e.bldg ? -20 : Math.min(8, CARDS[e.k].hp * .002) + (e.cl ? -3 : 0) + (CARDS[u.k].smith && CARDS[e.k].grow ? 15 : 0)) - Math.hypot(e.x - u.x, e.y - u.y) * .45, ok = e => e && e !== u && e.team === u.team && e.hp > 0 && e.dep <= 0 && !CARDS[e.k].trail && !CARDS[e.k].hatch;
  let L = u.ld ? byId.get(u.ld) : null; if (!ok(L)) L = null; u.rt -= dt;
  if (!L || u.rt <= 0) { u.rt = 1; let b = L, bv = L ? val(L) + 1.5 : -1e9; for (const e of S.units) if (ok(e)) { const v = val(e); if (v > bv) { bv = v; b = e; } } L = b; u.ld = L ? L.id : 0; }
  if (!L && d.healT) L = S.towers.filter(t => t.team === u.team && !t.dead && t.hp < t.mh).sort((a, b) => a.hp / a.mh - b.hp / b.mh)[0] || null;    // nobody left to follow: she tends the lantern that is hurt most
  let x = u.x, y = u.team === 0 ? Math.max(u.y, 19) : Math.min(u.y, 11);
  if (L) { x = L.x; y = L.y + back * (d.trail + L.r); if (y > RIVER0 - .5 && y < RIVER1 + .5) y = back > 0 ? RIVER1 + .5 : RIVER0 - .5; y = clamp(y, .8, FH - .8); }
  if (Math.hypot(x - u.x, y - u.y) > (u.mv ? .15 : .7)) { u.mv = 1; moveUnit(u, x, y, s); } else { u.mv = 0; if (L) u.ang = Math.atan2(L.y - u.y, L.x - u.x); }
}
// ground critters cross the stream only on a bridge
function waypoint(u, tx, ty) {
  const inRiver = u.y > RIVER0 - .2 && u.y < RIVER1 + .2, uS = u.y >= 15, tS = ty >= 15;
  if (S.R.icy || S.R.dry || (!inRiver && uS === tS)) return [tx, ty];
  if (inRiver && Math.abs(ty - u.y) < 1.4 && Math.abs(tx - u.x) < 2.2) return [tx, ty];
  const bx = brAt(u.x), down = ty > u.y;
  const entry = down ? RIVER0 - .5 : RIVER1 + .5, exit = down ? RIVER1 + .7 : RIVER0 - .7;
  if (inRiver) return [bx + clamp(u.x - bx, -.6, .6), exit];
  if (Math.abs(u.x - bx) > .7) return [bx, entry];
  return [bx + clamp(u.x - bx, -.6, .6), exit];
}
function moveUnit(u, tx, ty, s) {
  let gx = tx, gy = ty;
  if (!u.air && !CARDS[u.k].swim) [gx, gy] = waypoint(u, tx, ty);
  const dx = gx - u.x, dy = gy - u.y, m = Math.hypot(dx, dy); if (m < 1e-4) return;
  const k = Math.min(s, m) / m; u.x += dx * k; u.y += dy * k; u.ang = Math.atan2(dy, dx);
}
// the computer's hunters are trained against your biggest cards: legendaries and anything that costs 5 or more
const bigOne = k => !CARDS[k].hide && (CARDS[k].c >= 5 || CARDS[k].rar === 4);
// the magic shield over the computer's big lantern holds while either small one still burns
// the computer's big lantern can't be burnt down in one rush: when it loses WAKE.p of its health within WAKE.t seconds it shuts itself in, throws everybody back and calls guards. That happens WAKE.n times a battle, then never again; steady damage does not wake it
const WAKE = { p: .2, t: 3, n: 2 }, GATE_T = [3, 4.5];
function sudden(t, n) {    // how much of blow n still gets through before the shield closes, or -1 when nothing happens
  if (t.k !== 'M' || !t.tower || t.team !== 1 || S.mode === 'waves' || S.R.vault || (t.wk || 0) >= WAKE.n) return -1;
  const q = Math.floor(S.t * 5), L = t.bw = (t.bw || []).filter(b => q - b[0] < WAKE.t * 5), sum = L.reduce((a, b) => a + b[1], 0), top = t.mh * WAKE.p;
  if (sum + n >= top) { t.bw = []; return Math.max(0, top - sum); }
  if (L.length && L[L.length - 1][0] === q) L[L.length - 1][1] += n; else L.push([q, n]); return -1;
}
function mainWakes(t) {
  const duo = S.pl.length > 1, T = GATE_T[duo ? 1 : 0]; t.inv = T; t.wk = (t.wk || 0) + 1;
  for (const e of S.units) {
    if (e.team === t.team || e.hp <= 0 || e.dep > 0 || e.bldg) continue; const dx = e.x - t.x, dy = e.y - t.y, m = Math.hypot(dx, dy); if (m > 5.2 + e.r) continue;
    const big = e.r >= .8, q = m < .05 ? [0, 1] : [dx / m, dy / m], far = big ? 1.2 : 3.4; e.x = clamp(e.x + q[0] * far, .5, FW - .5); e.y = clamp(e.y + q[1] * far, .5, 12.6); e.run = 0; e.jp = 0; e.lp = 0; e.inR = false; e.tgt = 0; e.rt = 0; stunUnit(e, big ? .6 : 1.1);
  }
  const G = t.wk > 1 ? ['warlady', 'guard', 'warlady'] : ['guard', 'blade', 'guard'];
  G.slice(0, duo ? 3 : 1).forEach((k, i) => spawn(2, k, 9 + [-1.9, 1.9, 0][i], t.y + 2.6, .7));
  for (const A of S.ais) { A.e = Math.min(A.max || EMAX, A.e + (duo ? 3 : 1)); A.th = Math.min(A.th, .3); }
  fx({ k: 'wake', x: t.x, y: t.y, l: T }); fx({ k: 'ban', b: 'mainB' });
}
const shielded = T => !T[3].dead || !T[4].dead;
// a copy counts blows, not damage: it falls to the third one, however hard they are. Fire, poison and quakes (dot = how long this tick lasts) land one blow a second
const COPYHP = 3;
function damage(t, n, dot) {
  if (t.dead || t.hp <= 0) return; if (!t.tower) { if (t.dsh > 0 || CARDS[t.k].hole && hidden(t)) return; if (t.pm > 0) n *= CARDS[t.k].palmC; }    // in the middle of a dash or down in its hole nothing hits it
  if (t.id === S.towers[5].id && (shielded(S.towers) && S.R.shield || S.gl && S.gl.k === 'hunt') || t.tower && bare === 'dash') return; if (t.inv > 0) return; if (t.jp > 0 && CARDS[t.k].dodge) return; if (!t.tower && CARDS[t.k].armor) n *= 1 - CARDS[t.k].armor; if (S.cas && !t.tower && t.team === 0 && bigOne(t.k)) n *= 1 + AIHUNT * S.cas; if (t.boss && S.hunt) n *= 1 + BASE.hunt * S.hunt; t.fl = .1;
  if (t.br > 0 && !dot) { t.br--; fx({ k: 'block', x: r2(t.x), y: r2(t.y), n: t.br }); return; }    // a holy guard shrugs off the first blows completely
  if (t.sh > 0) { t.sh -= n; if (t.sh <= 0) { t.sh = 0; if (t.wd) { t.wd = 0; t.hr = Math.max(t.hr || 0, .1); } fx({ k: 'shbrk', x: r2(t.x), y: r2(t.y), r: t.r }); } return; }    // a shield takes the whole blow that breaks it
  if (t.cl) { if (dot) { t.cz = (t.cz || 0) + dot; if (t.cz < 1) return; t.cz -= 1; } t.ck = (t.ck || 0) + 1; t.hp = COPYHP - t.ck; return; }
  const cut = sudden(t, n); if (cut >= 0 && t.hp > cut) { t.hp = Math.max(1, Math.round(t.hp - cut)); mainWakes(t); return; }
  t.hp -= n;
  if (t.tower && t.hp <= 0) towerDown(t);
}
// a stun also breaks a heavy shot that was being charged
function stunUnit(e, t) { if (steady(e)) return; const w = CARDS[e.k].wind || 0; e.stun = Math.max(e.stun, t); e.cd = Math.max(e.cd, .3, w > 1 ? w : 0); }
function shieldAge(e, dt) { if (e.shT > 0 && (e.shT -= dt) <= 0) { e.shT = 0; if (e.sh > 0) { e.sh = 0; fx({ k: 'shoff', x: r2(e.x), y: r2(e.y), r: e.r }); } } }
// a shield with a time on it (dur) never takes the place of a lasting one, and a lasting one always replaces it
// ---- tricks from the card table
const reflOf = t => Math.max(t.tower ? 0 : CARDS[t.k].refl || 0, t.rfx > S.t ? t.rfp : 0);
// part of a blow goes back to whoever struck it
function riposte(t, u, dm) {
  const r = reflOf(t); if (!r || u.dead || u.hp <= 0 || t.hp <= 0) return; damage(u, dm * r * (u.tower ? .5 : 1));
  if (!(S.t - (t.rfl || -9) < .25)) { t.rfl = S.t; fx({ k: 'refl', x: r2(t.x), y: r2(t.y), x1: r2(u.x), y1: r2(u.y) }); }
}
function giveE(o, a2, n) { const P = o === 2 ? S.ais[a2 | 0] || S.ais[0] : S.pl[o]; if (P) P.e = Math.min(o === 2 ? P.max || EMAX : EMAX, P.e + n); }
function healLamp(tm, n, x, y) {    // life taken from the enemy flows into the weakest lantern
  const t = S.towers.filter(q => q.team === tm && !q.dead && q.hp < q.mh).sort((a, b) => a.hp / a.mh - b.hp / b.mh)[0]; if (!t) return; t.hp = Math.min(t.mh, t.hp + n);
  if (!(S.t - (t.lh || -9) < .3)) { t.lh = S.t; fx({ k: 'leech', x: r2(x), y: r2(y), x1: t.x, y1: t.y }); }
}
function giveBack(u) { u.mcT = 0; u.team = u.mcM; u.o = u.mcO; u.a2 = u.mcA; Object.assign(u, { tgt: 0, rt: 0, inR: false, run: 0 }); fx({ k: 'charm', x: r2(u.x), y: r2(u.y), m: 1 }); }
// a spell is called off by a seal of the other side in reach (or by the rule of the stage), and the seal hands back energy
function nulled(c) {
  const d = CARDS[c.k]; if (d.trap || d.hide || !d.c) return false;
  const q = S.casts.find(q => q.on && !q.done && q.team !== c.team && CARDS[q.k].trap === 'null' && Math.hypot(q.x - c.x, q.y - c.y) <= CARDS[q.k].rad + .4); if (!q && !c.vt) return false;
  if (q) { q.done = true; giveE(q.o, q.a2, Math.min(CARDS[q.k].back, d.c)); }
  fx({ k: 'nulled', x: r2(c.x), y: r2(c.y), x1: r2(q ? q.x : c.x), y1: r2(q ? q.y : c.y), m: c.team }); return true;
}
// a face-down card waits for its moment: somebody strikes near it, or steps on it
function trapStep(c, d) {
  if (c.done || d.trap === 'null') return; const near = e => Math.hypot(e.x - c.x, e.y - c.y) <= d.rad + e.r * .5, L = S.units.filter(e => e.team !== c.team && e.dep <= 0 && e.hp > 0 && near(e));
  if (d.trap === 'mirror') {
    if (!L.some(e => !e.bldg && e.a > 0)) return; c.done = true; const p = []; for (const e of L) { p.push(r2(e.x), r2(e.y)); damage(e, d.dmg * (c.pw || 1)); } fx({ k: 'trapgo', c: c.k, x: r2(c.x), y: r2(c.y), r: d.rad, p: p.slice(0, 24) }); return;
  }
  const e = L.filter(e => !e.air && !e.bldg && CARDS[e.k].hp >= (d.big || 0)).sort((a, b) => b.hp - a.hp)[0]; if (!e) return; c.done = true;
  damage(e, d.dmg * (c.pw || 1)); if (!e.boss && e.hp > 0) { stunUnit(e, d.hold); e.x += (c.x - e.x) * .6; e.y += (c.y - e.y) * .6; } fx({ k: 'trapgo', c: c.k, x: r2(c.x), y: r2(c.y), r: d.rad });
}
// both sides are dragged into the dark, then it closes
function voidStep(c, d, dt) {
  const on = e => e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - c.x, e.y - c.y) <= d.rad + e.r * .5;
  for (const e of S.units) if (!e.bldg && !e.boss && on(e)) { const dx = c.x - e.x, dy = c.y - e.y, m = Math.hypot(dx, dy); if (m > .2) { const k = Math.min(m, (e.r >= .8 ? 1.4 : 3) * dt) / m; e.x += dx * k; e.y += dy * k; e.run = 0; } }
  if (c.bl || c.t > -(d.dur - .15)) return; c.bl = 1; for (const e of S.units) if (on(e)) { e.sh = 0; damage(e, d.dmg * (c.pw || 1) + (e.boss || e.cl ? 0 : e.mh * d.voidP)); }
  for (const t of S.towers) if (t.team !== c.team && !t.dead && Math.hypot(t.x - c.x, t.y - c.y) <= d.rad + t.r) damage(t, d.dmg * (c.pw || 1) * .35); fx({ k: 'voidend', x: r2(c.x), y: r2(c.y), r: d.rad });
}
const gravesOf = tm => (S.gv || []).filter(q => q.team === tm && S.t - q.t < 30).sort((a, b) => b.c - a.c || b.hp - a.hp);
// spells that change who is on the field; true when c was one of them
// one takes everybody else's strength; a copy brings the full health of the one it was made from. Among buildings one that shoots comes first, then one that works
const worksB = d => !!(d.spawn || d.pump || d.feed || d.blow), WORKMAX = 5, PUMPMAX = 3;
function fuseAll(L, b) {
  const full = e => e.cl ? e.om || e.mh : e.mh, left = e => e.cl ? Math.min(full(e), (e.oh || full(e)) + (e.ag || 0)) * e.hp / COPYHP : Math.min(e.mh, e.hp + (e.ag || 0)), rank = e => { const q = CARDS[e.k]; return !e.bldg || q.dmg ? 0 : worksB(q) ? 1 : 2; };
  const dps = e => { const q = CARDS[e.k]; return q.dmg ? q.dmg / q.hit * (q.pel || 1) * (q.two || 1) * (e.pw || 1) : 0; }, stay = e => e.lf || CARDS[e.k].life * (e.lm || 1);
  L.sort((a, b) => rank(a) - rank(b) || full(b) - full(a) || (a.cl | 0) - (b.cl | 0)); const u = L[0], d = CARDS[u.k], p = [], T = u.bldg ? Math.max(...L.map(stay)) : 0; let hp = 0, mh = 0, ds = 0, sh = 0, br = 0, wk = 0, bn = 0, nm = 0, sq = 0; const own = full(u), dep = Math.min(...L.map(e => e.dep)), fs = Math.max(...L.map(e => e.fs || 0));
  for (const e of L) { const q = CARDS[e.k]; hp += left(e); mh += full(e); ds += dps(e); sh += e.sh || 0; br += e.br || 0; if (worksB(q)) wk += e.wk || 1; if (e.k === u.k) bn += e.bn || 1; if (q.nth) nm += e.nm || 1; if (q.summon) sq += e.sq || 1; if (e !== u) { p.push(r2(e.x), r2(e.y)); byId.delete(e.id); } }
  if (d.dmg) u.pw = (u.pw || 1) * ds / dps(u) * b; else if (worksB(d)) u.wk = Math.min(d.pump ? PUMPMAX : WORKMAX, wk * b);    // a hut with the hands of three sends three times as many
  if (d.nth) u.nm = Math.min(PUMPMAX, nm * b);    // the burst by percent of health adds up too, to three times at most
  u.bn = Math.min(WORKMAX, bn); if (d.summon) u.sq = Math.min(WORKMAX, sq); u.dep = Math.max(0, dep); if (fs && TOADS[u.k]) u.fs = fs; u.fm = (u.fm || 1) * mh * b / own; u.fv = clamp(1.22 * Math.cbrt(u.fm / 2.3), 1.22, 2.4);    // the more went in, the bigger it stands
  if (u.bldg) { if (d.seals) u.gr = Math.max(...L.map(e => e.k === u.k ? e.gr | 0 : 0)); }    // what comes out at the end comes once for each of them
  u.mh = Math.round(mh * b); u.hp = Math.min(u.mh, Math.round(hp * b)); u.fz = 1; u.cl = u.ck = u.cz = u.om = u.oh = 0; u.lt = null; u.br = br; if (T) { u.lf = T; u.ag = 0; u.lm = T * u.mh / (d.life * u.hp); }    // a building starts its time over, and the health that time had worn away comes back; blows it took stay
  if (sh > 0) { u.sh = u.sm = Math.round(sh); u.shT = L.some(e => e.sh > 0 && !e.shT) ? 0 : Math.max(...L.map(e => e.shT || 0)); }
  if (u.pw0) { u.pw0 = u.pw / (1 + .11 * u.gr); u.mh0 = u.mh / (1 + .08 * u.gr); }    // a hero who grows keeps growing from his new size
  S.units = S.units.filter(e => e === u || !L.includes(e)); fx({ k: 'fused', x: r2(u.x), y: r2(u.y), p: p.slice(0, 30) });
}
function trickLand(c, d, near) {
  const land = () => fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }), fizz = () => { giveE(c.o, c.a2, d.c); fx({ k: 'fizz', x: r2(c.x), y: r2(c.y) }); }, mine = e => e.team === c.team && e.dep <= 0 && e.hp > 0 && near(e);
  if (d.trap) { const L = S.casts.filter(q => q !== c && q.on && !q.done && q.team === c.team && q.k === c.k), mx = d.hide ? 5 : 3; if (L.length >= mx) L[0].done = true; fx({ k: 'settrap', x: r2(c.x), y: r2(c.y), m: c.team }); return true; }
  if (d.rfl) { const T = up5(d.rflT, c.ug); for (const e of S.units) if (mine(e)) { e.rfx = S.t + T; e.rfp = d.rfl; } for (const t of S.towers) if (t.team === c.team && !t.dead && near(t)) { t.rfx = S.t + T; t.rfp = d.rfl; } land(); return true; }
  if (d.recall) {
    const q = gravesOf(c.team)[0]; if (!q) { fizz(); return true; } S.gv.splice(S.gv.indexOf(q), 1); const n = S.units.length; spawn(c.o, q.k, c.x, c.y, .6, 1, q.src, c.a2);
    for (const u of S.units.slice(n)) { u.hp = Math.round(u.mh * Math.min(.9, up5(d.recall, c.ug))); u.rz = 1; if (CARDS[u.k].onDeath === 'egg') u.rb = 1; } land(); return true;
  }
  if (d.mind) {
    const e = S.units.filter(e => e.team !== c.team && e.dep <= 0 && e.hp > 0 && !e.bldg && !e.boss && !e.cl && !(e.mcT > 0) && near(e)).sort((a, b) => b.mh - a.mh)[0]; if (!e) { fizz(); return true; }
    Object.assign(e, { mcT: up5(d.mind, c.ug), mcM: e.team, mcO: e.o, mcA: e.a2 || 0, team: c.team, o: c.o, a2: c.a2 || 0, tgt: 0, rt: 0, inR: false, run: 0, lp: 0, jp: 0, stun: .3 }); fx({ k: 'mind', x: r2(e.x), y: r2(e.y), x1: r2(c.x), y1: r2(c.y) }); land(); return true;
  }
  if (d.fuse) {    // fighters melt into the strongest fighter, buildings into the strongest building, so an army never swallows the huts behind it
    const b = 1 + up5(d.fuse, c.ug), A = S.units.filter(e => e.team === c.team && e.hp > 0 && near(e) && !e.boss && !(e.mcT > 0)), G = [A.filter(e => !e.bldg && CARDS[e.k].dmg), A.filter(e => e.bldg && !CARDS[e.k].hatch)].filter(L => L.length > 1);
    if (!G.length) { fizz(); return true; } for (const L of G) fuseAll(L, b); land(); return true;
  }
  return false;
}
// every spell anybody casts feeds the sages, and in a stage with that rule the whole side
function spellCast(tm, x, y) {
  for (const u of S.units) { const d = CARDS[u.k]; if (d.prow && u.dep <= 0 && u.hp > 0 && (u.gr | 0) < d.prowN) { const g = u.gr | 0; u.gr = g + 1; u.pw = (u.pw || 1) * (1 + d.prow * (g + 1)) / (1 + d.prow * g); if (!u.cl) u.hp = Math.min(u.mh, u.hp + u.mh * .15); fx({ k: 'prow', x: r2(u.x), y: r2(u.y), n: u.gr }); } }
  if (S.R.arcane) for (const u of S.units) if (u.team === tm && !u.bldg && !u.cl && u.dep <= 0 && u.hp > 0 && (u.ak | 0) < 8) { u.ak = (u.ak | 0) + 1; u.pw = (u.pw || 1) * 1.08; u.hp = Math.min(u.mh, u.hp + u.mh * .1); fx({ k: 'prow', x: r2(u.x), y: r2(u.y), n: 1 }); }
}
function breakSeals(o, a2) {
  for (const q of S.units.slice()) { const d = CARDS[q.k]; if (!d.seals || q.o !== o || (o === 2 && (q.a2 | 0) !== a2) || q.dep > 0 || q.hp <= 0) continue; q.gr = (q.gr | 0) + 1; fx({ k: 'seal', x: r2(q.x), y: r2(q.y), n: q.gr });
    if (q.gr >= d.seals) { S.mkCl = q.cl; spawn(q.o, d.sealed, q.x, q.y, .7, q.bn || 1, q.src, q.a2); S.mkCl = 0; q.hp = 0; q.sprung = 1; fx({ k: 'sealgod', x: r2(q.x), y: r2(q.y) }); } }
}
function fallen(u, d) {    // who fell can be called back for 30 s
  if (u.cl || u.bldg || u.boss || d.hide || u.rz) return; const c = d.c / (d.n || 1);
  if (S.R.soul && u.team === 1 && c >= 4 && d.onDeath !== 'egg') { const n = S.units.length; spawn(2, u.k, u.x, u.y, 1.3, 1, null, u.a2); for (const b of S.units.slice(n)) { b.rz = 1; b.hp = Math.round(b.mh * .4); } fx({ k: 'mind', x: r2(u.x), y: r2(u.y), x1: r2(u.x), y1: r2(u.y) }); return; }
  S.gv = (S.gv || []).filter(q => S.t - q.t < 30).slice(-40); S.gv.push({ k: u.k, team: u.team, t: S.t, src: u.src, c, hp: u.mh });
}
function giveShield(e, n, dur) { n = Math.round(n); if (e.sh > 0 && (dur ? !e.shT || n <= e.sh && e.shT > dur : !e.shT && n <= e.sh)) return; e.sh = e.sm = n; e.shT = dur || 0; fx({ k: 'shon', x: r2(e.x), y: r2(e.y), r: e.r, n: !e.tower && CARDS[e.k].hide ? 0 : n }); }
// ---- the toad curse: who carries it further, and what crawls out of the dead
const TOADS = { toad: 1, ptoad: 1 }, TOADKIN = { toad: 1, ptoad: 1, toadking: 1 }, TOADMAX = 20, toadRoom = tm => TOADMAX - S.units.filter(e => e.team === tm && e.hp > 0 && TOADS[e.k]).length, ally = (tm, f) => S.units.filter(e => e.team === tm && e.hp > 0 && e.dep <= 0 && CARDS[e.k][f]);
function curseSpread() {    // everyone who dies cursed passes it on, also to those who fall in the same blow
  const q = S.units.filter(u => u.hp <= 0 && u.cu > 0); if (!q.length) return; const on = [0, 1].map(tm => ally(tm, 'spread')[0]);
  for (let i = 0; i < q.length; i++) {
    const u = q[i], b = on[u.cuo === 2 ? 1 : 0]; if (!b) continue; const d = CARDS[b.k], p = [];
    for (const e of S.units) if (e.team === u.team && e !== u && !e.bldg && !CARDS[e.k].gulp && e.dep <= 0 && !(e.cu > 0) && Math.hypot(e.x - u.x, e.y - u.y) <= d.spread + e.r) { e.cu = d.spreadT; e.cuo = u.cuo; e.cua = u.cua; p.push(r2(e.x), r2(e.y)); if (e.hp <= 0) q.push(e); }
    if (p.length) fx({ k: 'curse', x: r2(u.x), y: r2(u.y), p });
  }
}
function toadBorn(u) {
  const tm = u.cuo === 2 ? 1 : 0, d = CARDS[u.k], jar = ally(tm, 'jar')[0], K = ally(tm, 'king').find(e => Math.hypot(e.x - u.x, e.y - u.y) <= CARDS[e.k].king + u.r);
  if (K) K.hp = Math.min(K.mh, K.hp + K.mh * CARDS[K.k].kingH);
  let n = jar && !u.boss ? CARDS[jar.k].jar[!d.hide && d.c >= 5 && (d.n || 1) < 3 ? 1 : 0] : 1; n = Math.min(n, toadRoom(tm)); if (n <= 0) return;
  spawn(u.cuo, K ? 'ptoad' : 'toad', u.x, u.y, .3, n, 'toadmum', u.cua); fx({ k: 'toad', x: r2(u.x), y: r2(u.y), p: K ? 1 : 0 });
}
// while an apprentice lives, a friend who falls gets up again as a toad; toads, copies, buildings and a bird that leaves its egg do not
function friendToad(u) {
  if (u.bldg || u.cl || TOADKIN[u.k] || CARDS[u.k].onDeath === 'egg') return; const b = ally(u.team, 'theal')[0]; if (!b || toadRoom(u.team) <= 0) return;
  spawn(b.o, 'toad', u.x, u.y, .3, 1, 'toadboy', b.a2); fx({ k: 'toad', x: r2(u.x), y: r2(u.y) });
}
// a blast throws light fighters back; giants and buildings stand firm
function knock(team, x, y, rad, kb) {
  for (const e of S.units) { if (e.team === team || e.bldg || e.boss || e.dep > 0 || e.hp <= 0 || e.r >= .8 || steady(e)) continue; const dx = e.x - x, dy = e.y - y, m = Math.hypot(dx, dy); if (m > rad + e.r) continue; const nx = m < .05 ? 0 : dx / m, ny = m < .05 ? (e.team ? -1 : 1) : dy / m; e.x += nx * kb; e.y += ny * kb; e.run = 0; e.inR = false; }
}
// wind pushes everybody straight away from the fan, flyers too; giants give way less, bosses and buildings not at all
function windPush(team, ox, oy, x, y, rad, kb) {
  for (const e of S.units) {
    if (e.team === team || e.bldg || e.boss || e.dep > 0 || e.hp <= 0 || steady(e) || Math.hypot(e.x - x, e.y - y) > rad + e.r) continue;
    const dx = e.x - ox, dy = e.y - oy, m = Math.hypot(dx, dy), q = kb * (e.r >= .8 ? .45 : 1); e.x = clamp(e.x + (m < .05 ? 0 : dx / m) * q, .3, FW - .3); e.y = clamp(e.y + (m < .05 ? (team ? 1 : -1) : dy / m) * q, .3, FH - .3); e.run = 0; e.inR = false; e.jp = 0; e.hk = 0;
  }
}
function splashAt(team, x, y, rad, dmg, air, twMul, stun) {
  for (const e of S.units) if (e.team !== team && e.dep <= 0 && (air || !e.air) && Math.hypot(e.x - x, e.y - y) <= rad + e.r) { damage(e, dmg); if (stun) stunUnit(e, stun); }
  for (const t of S.towers) if (t.team !== team && !t.dead && Math.hypot(t.x - x, t.y - y) <= rad + t.r) damage(t, dmg * twMul);
}
// the angler's line: 0.8 s to cast, then a fighter is dragged to him, or he drags himself to a lantern or a building
function hookStep(u, t, d, dist, dt) {
  if (u.hcd > 0 || dist < 1.4 || dist > d.hook || t.boss) { u.hk = 0; return false; }
  u.hk = (u.hk || 0) + dt; u.ang = Math.atan2(t.y - u.y, t.x - u.x); u.cg = Math.min(1, u.hk / .8); if (u.hk < .8) return true;
  u.hk = 0; u.hcd = 3.2; u.cg = 0; u.a = .22; const m = Math.hypot(t.x - u.x, t.y - u.y), nx = (t.x - u.x) / m, ny = (t.y - u.y) / m, gap = u.r + t.r + .25;
  fx({ k: 'hook', x: r2(u.x), y: r2(u.y), x1: r2(t.x), y1: r2(t.y) });
  if (t.tower || t.bldg) u.pu = { x: t.x - nx * gap, y: t.y - ny * gap, t: 1.2 };
  else { t.pu = { x: u.x + nx * gap, y: u.y + ny * gap, t: 1.2 }; t.slow = Math.max(t.slow || 0, 2); stunUnit(t, d.hkS); t.inR = false; t.run = 0; t.jp = 0; }
  return true;
}
// every enemy that just fell around him makes the hero bigger, with no limit: each one adds the same share of what he started with
function growUp(u, d) {
  for (const e of S.units) {
    if (e.team === u.team || e.hp > 0 || e.kd) continue; e.kd = 1; growOne(u);
  }
}
function growOne(u) {
  if (!u.gr) { u.gr = 0; u.pw0 = u.pw || 1; u.mh0 = u.mh; }
  u.gr++; u.pw = u.pw0 * (1 + .11 * u.gr); if (!u.cl) { u.mh = Math.round(u.mh0 * (1 + .08 * u.gr)); u.hp = Math.min(u.mh, u.hp + u.mh0 * .08 + u.mh * (u.gr <= 6 ? .09 : .03)); }
  fx({ k: 'grow', x: r2(u.x), y: r2(u.y), n: u.gr });
}
// the pot of the whole village: a bowl of rice flies to the hero wherever he is and he grows; with no hero it mends the friend who is hurt most
function feedOne(u, d) {
  const L = S.units.filter(e => e.team === u.team && !e.bldg && !e.cl && e.dep <= 0 && e.hp > 0), H = L.filter(e => CARDS[e.k].grow).sort((a, b) => (a.gr || 0) - (b.gr || 0))[0], e = H || L.filter(e => e.hp < e.mh * .95).sort((a, b) => a.hp / a.mh - b.hp / b.mh)[0]; if (!e) return false;
  if (H) growOne(H); e.hp = Math.min(e.mh, e.hp + d.feedH * (u.pw || 1)); fx({ k: 'feed', x: r2(u.x), y: r2(u.y), x1: r2(e.x), y1: r2(e.y) }); return true;
}
// a herald near the hero: whoever of the enemy falls around the two of them counts as beaten by him
function bannerKills() {
  for (const e of S.units) { if (e.hp > 0 || e.kd) continue; const H = S.units.find(h => h.team !== e.team && h.hp > 0 && h.dep <= 0 && CARDS[h.k].grow && Math.hypot(h.x - e.x, h.y - e.y) <= CARDS.herald.banner && S.units.some(b => b.team === h.team && b.hp > 0 && b.dep <= 0 && CARDS[b.k].banner && Math.hypot(b.x - h.x, b.y - h.y) <= CARDS.herald.banner)); if (H) { e.kd = 1; growOne(H); } }
}
// lightning from the drum strikes back at whoever hits the giant from close by
function shockBack(g, u) {
  const d = CARDS[g.k]; if (g.dep > 0 || u.dead || u.hp <= 0 || Math.hypot(g.x - u.x, g.y - u.y) - g.r - u.r > d.shR) return;
  damage(u, d.shock * (g.pw || 1) * (u.tower ? .35 : 1)); if (!u.tower) stunUnit(u, d.shS); fx({ k: 'shock', x: r2(g.x), y: r2(g.y), x1: r2(u.x), y1: r2(u.y - (u.air ? .5 : u.tower ? 1 : .2)) });
}
// an enemy that is nearly beaten falls for the fox and changes sides
function charmHit(p, t) {
  if (t.tower || t.bldg || t.boss || t.cl || t.hp <= 0 || t.team === p.team || t.hp > t.mh * p.cm) return;
  Object.assign(t, { team: p.team, o: p.o, a2: p.a2 || 0, hp: Math.max(t.hp, Math.round(t.mh * .5)), tgt: 0, rt: 0, inR: false, run: 0, lp: 0, jp: 0, cu: 0, sh: 0, vz: 0, hr: 0, wd: 0, pu: null, stun: .5 }); fx({ k: 'charm', x: r2(t.x), y: r2(t.y) });
}
// a thrown axe flies out, turns and comes back to the hand, and hits everybody on both ways
function axeStep(p, dt) {
  const s = p.v * dt, b = byId.get(p.by); if (b && b.hp > 0) { p.hx = b.x; p.hy = b.y; }
  if (p.bm === 3) { p.x += p.ca * s; p.y += p.sa * s; p.go -= s; if (p.go <= 0 || p.x < 0 || p.x > FW || p.y < 0 || p.y > FH) p.done = true; }
  else if (p.bm === 1) { p.x += p.ca * s; p.y += p.sa * s; p.go -= s; if (p.go <= 0) { p.bm = 2; p.hit = {}; } }
  else { const dx = p.hx - p.x, dy = p.hy - p.y, m = Math.hypot(dx, dy); if (m < s + .3) { p.done = true; return; } p.x += dx / m * s; p.y += dy / m * s; }
  for (const L of [S.units, S.towers]) for (const e of L) { if (e.team === p.team || e.dead || e.dep > 0 || e.hp <= 0 || p.hit[e.id] || p.bm === 3 && e.air || Math.hypot(e.x - p.x, e.y - p.y) > .7 + e.r) continue; p.hit[e.id] = 1; damage(e, p.dmg * (e.tower ? .6 : 1)); if (p.bm === 3 && !e.tower && !e.bldg && !e.boss && e.r < .8 && !steady(e)) { e.x += p.ca * p.kb; e.y += p.sa * p.kb; e.run = 0; e.inR = false; } fx({ k: 'chop', x: r2(e.x), y: r2(e.y), a: r2(p.bm === 1 ? Math.atan2(p.sa, p.ca) : Math.atan2(p.hy - p.y, p.hx - p.x)) }); }
}
// open palms send a shot back to whoever fired it
function bounce(p, t) {
  const b = byId.get(p.by); if (!b || b.dead || b.hp <= 0) return false;
  Object.assign(p, { team: t.team, o: t.o, a2: t.a2, tg: b.id, tx: b.x, ty: b.y, rf: 1, by: 0, hop: 0, air: true, v: p.v * 1.3, cm: 0, cu: 0, wp: 0, pl: 0, dmg: p.dmg * (b.tower ? .6 : 1) }); fx({ k: 'parry', x: r2(t.x), y: r2(t.y), a: r2(Math.atan2(b.y - t.y, b.x - t.x)) }); return true;
}
// the white swordsman runs through a whole group, one cut each, and nothing can hit him on the way
function dashNext(u, d) {
  let b = null, bd = d.dash; for (const e of S.units) { if (e.team === u.team || e.air || e.dep > 0 || e.hp <= 0 || hidden(e) || u.dl.includes(e.id)) continue; const q = Math.hypot(e.x - u.x, e.y - u.y) - e.r - u.r; if (q < bd) { bd = q; b = e; } } return b;
}
function dashStep(u, d, dt) {
  let t = byId.get(u.dt); if (t && (t.hp <= 0 || t.team === u.team)) t = null; u.dsh -= dt;
  if (t) {
    const dx = t.x - u.x, dy = t.y - u.y, m = Math.hypot(dx, dy), g = t.r + u.r + .1, q = 17 * dt; u.ang = Math.atan2(dy, dx);
    if (m - g > q && u.dsh > 0) { u.x += dx / m * q; u.y += dy / m * q; return; }
    if (m > g) { u.x += dx / m * (m - g); u.y += dy / m * (m - g); } u.dl.push(t.id); u.a = .22; damage(t, d.dmg * d.dashM * (u.pw || 1)); fx({ k: 'cut', x: r2(t.x), y: r2(t.y), a: r2(u.ang), n: u.dl.length });
  }
  const n = u.dl.length < 10 ? dashNext(u, d) : null; if (n) { u.dt = n.id; u.dsh = .7; } else { u.dsh = 0; u.dc = d.dashE; u.tgt = 0; u.rt = 0; u.inR = false; }
}
// the lord of the mountain pulls peaks out of the ground: they stun whoever stands there, and one stays as a wall
function peakUp(u, d) {
  let t = null, bd = 6.5; for (const L of [S.units, S.towers]) for (const e of L) { if (e.team === u.team || e.dead || e.air || e.dep > 0 || e.hp <= 0 || !e.tower && hidden(e)) continue; const q = Math.hypot(e.x - u.x, e.y - u.y) - e.r - u.r - (e.tower ? 0 : 2); if (q < bd) { bd = q; t = e; } }
  if (!t) return false; const a = Math.atan2(t.y - u.y, t.x - u.x), x = u.x + Math.cos(a) * (u.r + .9), y = u.y + Math.sin(a) * (u.r + .9);
  u.a = .22; splashAt(u.team, t.x, t.y, 1.9, d.riseD * (u.pw || 1), false, .5, d.riseS); fx({ k: 'peak', x: r2(t.x), y: r2(t.y), r: 1.9 });
  if ((y < RIVER0 - .3 || y > RIVER1 + .3) && x > .6 && x < FW - .6 && !S.towers.some(e => !e.dead && Math.hypot(e.x - x, e.y - y) < e.r + .5)) spawn(u.o, 'rock', x, y, .25, 1, u.src, u.a2);
  return true;
}
// a blunderbuss: every pellet stops at the first enemy in its way, so up close all of them hit the same one
function pellets(u, t, d, dm) {
  const a0 = Math.atan2(t.y - u.y, t.x - u.x), E = S.units.filter(e => e.team !== u.team && e.dep <= 0 && e.hp > 0 && !hidden(e)).concat(S.towers.filter(e => e.team !== u.team && !e.dead)), p = [], got = new Map();
  for (let i = 0; i < d.pel; i++) {
    const a = a0 + (i - (d.pel - 1) / 2) * .085, c = Math.cos(a), s = Math.sin(a); let b = null, bd = d.pelR;
    for (const e of E) { const dx = e.x - u.x, dy = e.y - u.y, q = dx * c + dy * s - e.r; if (q > -e.r && q < bd && Math.abs(dy * c - dx * s) <= e.r + .08) { bd = q; b = e; } }
    if (b) got.set(b, (got.get(b) || 0) + 1); p.push(r2(u.x + c * Math.max(.4, bd)), r2(u.y + s * Math.max(.4, bd)));
  }
  for (const [e, n] of got) damage(e, dm * n); fx({ k: 'pellets', x: r2(u.x), y: r2(u.y), a: r2(a0), p });
}
// the rope flies out to the nearest fighter around her, even while she charges at a building
function lassoStep(u, d, dt) {
  u.ls = (u.ls == null ? .6 : u.ls) - dt; if (u.ls > 0) return;
  let t = null, bd = d.lasso; for (const e of S.units) { if (e.team === u.team || e.bldg || e.dep > 0 || e.hp <= 0 || hidden(e)) continue; const q = Math.hypot(e.x - u.x, e.y - u.y) - e.r - u.r + (e.slow > .6 ? 2 : 0); if (q < bd) { bd = q; t = e; } }
  if (!t) { u.ls = .2; return; } u.ls = d.lasE; if (CARDS[t.k].shock) shockBack(t, u);
  damage(t, d.lasD * (u.pw || 1)); if (!steady(t)) { t.slow = Math.max(t.slow || 0, d.lasS); t.run = 0; t.jp = 0; } fx({ k: 'lasso', x: r2(u.x), y: r2(u.y), x1: r2(t.x), y1: r2(t.y) });
}
// the rune giant writes his sign on the two nearest friends and on a building that shoots: their every third blow is a heavy one. The building keeps it after he has walked on, for as long as he lives
function runeStep(u, d, dt) {
  u.rt2 = (u.rt2 || 0) - dt; if (u.rt2 > 0) return; u.rt2 = .4;
  const q = e => Math.hypot(e.x - u.x, e.y - u.y), A = S.units.filter(e => e.team === u.team && e !== u && e.dep <= 0 && e.hp > 0 && CARDS[e.k].dmg && !CARDS[e.k].rune && !(e.en > 0 && e.eb !== u.id) && (q(e) <= d.runeR + e.r || e.bldg && e.en > 0)).sort((a, b) => (b.en > 0) - (a.en > 0) || q(a) - q(b)), L = A.filter(e => !e.bldg).slice(0, d.rune).concat(A.filter(e => e.bldg).slice(0, d.runeB));
  for (const e of L) { if (!(e.en > 0)) fx({ k: 'runeon', x: r2(e.x), y: r2(e.y) }); e.en = .9; e.eb = u.id; e.ed = d.runeD * (u.pw || 1); }
}
// when the drill is nearly broken he leaves a bomb and tunnels over to the other lane
function digAway(u, d) {
  u.dg = 1; S.casts.push({ id: ++S.pid, k: 'digbomb', x: u.x, y: u.y, team: u.team, o: u.o, t: CARDS.digbomb.delay, src: u.src, pw: u.pw || 1, a2: u.a2 }); fx({ k: 'dig', x: r2(u.x), y: r2(u.y), x1: r2(FW - u.x) });
  u.x = FW - u.x; u.dep = u.dep0 = .9; u.tgt = 0; u.rt = 0; u.inR = false; u.rp = 0; u.rtg = 0; u.stun = 0; u.slow = 0; u.cu = 0;
}
// vines hold the strongest enemies, and drag flyers down where everybody can reach them
function vinesUp(c, d) {
  const near = e => Math.hypot(e.x - c.x, e.y - c.y) <= d.rad + e.r, L = S.units.filter(e => e.team !== c.team && e.dep <= 0 && e.hp > 0 && near(e)).sort((a, b) => b.hp - a.hp).concat(S.towers.filter(e => e.team !== c.team && !e.dead && near(e))).slice(0, d.vines), p = [];
  for (const e of L) { p.push(r2(e.x), r2(e.y)); if (e.tower) { damage(e, d.dmg * (c.pw || 1) * .35); continue; } const B = up5(d.bind, c.ug); e.vd = d.dmg * (c.pw || 1) / B; e.vn = B; if (!steady(e)) { stunUnit(e, B); e.air = false; e.run = 0; e.jp = 0; e.dsh = 0; } }
  fx({ k: 'vines', x: r2(c.x), y: r2(c.y), r: d.rad, p });
}
function attack(u, t, d) {
  u.a = .22; if (d.ghost || d.hole) u.iv = 1.6;
  let dm = d.dmg * (u.pw || 1); if (S.R.vamp && u.team === 1 && !u.bldg && u.hp < u.mh) { u.hp = Math.min(u.mh, u.hp + dm * .35); if (S.t - (u.vt || 0) > .5) { u.vt = S.t; fx({ k: 'vamp', x: r2(u.x), y: r2(u.y), x1: r2(t.x), y1: r2(t.y) }); } }
  if (S.R.thorn && u.team === 0 && t.team === 1 && !t.tower && !u.bldg && !d.proj && d.rng < 2) { damage(u, dm * .2); if (S.t - (u.tt || 0) > .4) { u.tt = S.t; fx({ k: 'thorn', x: r2(u.x), y: r2(u.y) }); } }    // spiky skin: whoever hits it up close is hurt too
  if (u.team !== t.team) riposte(t, u, dm * (d.pel || 1));
  if (d.lampD) healLamp(u.team, dm * d.lampD, t.x, t.y); if (S.R.leech && u.team === 1 && t.tower) healLamp(1, dm * .5, t.x, t.y);
  if (d.slay && (u.rv = (u.rv | 0) + 1) >= d.slay) { u.rv = 0; fx({ k: 'slay', x: r2(t.x), y: r2(t.y) }); if (t.tower || t.bldg || t.boss) dm *= 3; else if (!(t.br > 0 || t.dsh > 0)) { t.sh = 0; t.hp = 0; return; } }    // the third blow of the scythe
  if (u.fb) { if (u.vz > 0) { dm *= RO.shM; fx({ k: 'sneak', x: r2(t.x), y: r2(t.y) }); } u.fb = 0; }    // a shadow's first blow
  if (u.vz > 0) { if (!(u.zs > S.t)) u.vz = 0; if (u.am && u.am !== u.amd && !d.proj && !d.bt) { u.amd = u.am; dm *= CARDS.smoke.veilM; fx({ k: 'sneak', x: r2(t.x), y: r2(t.y) }); } }    // out of the smoke: the first blow is the hard one
  if (d.keen && !t.tower && hidden(t)) { dm *= d.keen; if (d.nab) stunUnit(t, d.nab); } if (d.paint) paint(t, d.paint);
  if (!t.tower && CARDS[t.k].shock) shockBack(t, u);
  if (d.charge) { if (u.run >= d.charge) { dm *= 2; fx({ k: 'boom', x: r2(t.x), y: r2(t.y) }); if (d.chStun && !t.tower) { stunUnit(t, d.chStun); if (!t.bldg && !t.boss && t.r < .8) { t.x += Math.cos(u.ang); t.y += Math.sin(u.ang); t.inR = false; } } } u.run = 0; }
  if (d.combo && (u.cb = (u.cb || 0) + 1) >= d.combo) { u.cb = 0; dm *= d.cbM; knock(u.team, t.x, t.y, .3, 1.4); fx({ k: 'fist', x: r2(t.x), y: r2(t.y) }); }
  if (d.small) {    // the broom: everybody small is swept off their feet, in the air too
    for (const e of S.units) if (e.team !== u.team && e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= d.splash + e.r) damage(e, dm * (CARDS[e.k].hp <= 450 && !e.fz ? d.small : 1));
    for (const e of S.towers) if (e.team !== u.team && !e.dead && Math.hypot(e.x - u.x, e.y - u.y) <= d.splash + e.r) damage(e, dm);
    knock(u.team, u.x, u.y, d.splash, d.kb); fx({ k: 'spin', x: r2(u.x), y: r2(u.y), r: d.splash }); return;
  }
  if (d.around) { splashAt(u.team, u.x, u.y, d.splash, dm, false, 1); fx({ k: 'spin', x: r2(u.x), y: r2(u.y), r: d.splash }); return; }    // the tail sweeps all the way round
  let ru = 0; if (u.en > 0 && (u.ec = (u.ec || 0) + 1) >= 3) { u.ec = 0; if (u.bldg) ru = u.ed / (d.two || 1); else dm += u.ed / (d.pel || 1); fx({ k: 'runehit', x: r2(t.x), y: r2(t.y) }); }
  if (d.leap && u.lp === 1) { u.lp = 2; dm *= d.lm || 1.5; fx({ k: 'boom', x: r2(t.x), y: r2(t.y) }); }
  if (d.ramp) { if (u.rtg === t.id) u.rp = Math.min(10, (u.rp || 0) + 1); else { u.rtg = t.id; u.rp = 0; } dm *= 1 + u.rp * .5; fx(d.dig ? { k: 'drill', x: r2(t.x - Math.cos(u.ang) * t.r * .7), y: r2(t.y - Math.sin(u.ang) * t.r * .7), w: u.rp } : { k: 'beam', x: r2(u.x), y: r2(u.y - .45), x1: r2(t.x), y1: r2(t.y - (t.air ? .5 : .1)), w: u.rp }); }
  if (d.gulp && TOADKIN[t.k]) dm *= 2; if (t.tower && d.twMul) dm *= d.twMul; if (t.tower && u.fs) dm *= u.fs; dm += ru;    // a building's rune is added last, so the forge's growing flame does not multiply it
  if (d.boomStun) { splashAt(u.team, t.x, t.y, d.splash, dm, true, 1, d.boomStun); if (t.tower) t.cd = Math.max(t.cd, d.boomStun); fx({ k: 'chillpop', x: r2(t.x), y: r2(t.y), r: d.splash, l: d.boomStun }); u.hp = 0; return; }
  if (d.boom) { splashAt(u.team, t.x, t.y, d.splash, dm, !!d.hitsAir, 1); fx({ k: 'blast', x: r2(t.x), y: r2(t.y) }); u.hp = 0; return; }
  if (d.arcs) { damage(t, dm); if (t.tower) t.cd = Math.max(t.cd, d.zap); else stunUnit(t, d.zap); fx({ k: 'zap', x: r2(t.x), y: r2(t.y) }); chainHit({ ch: d.arcs, team: u.team, dmg: dm / .7, st: d.zap }, t); u.hp = 0; return; }
  if (d.mend) {    // it bursts into warm light: friends around heal, enemies are scorched a little
    splashAt(u.team, t.x, t.y, d.splash, dm, true, 1); const p = []; for (const e of S.units) if (e.team === u.team && e !== u && !e.bldg && !e.cl && e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - t.x, e.y - t.y) <= d.mendR + e.r) { const h = Math.min(e.mh - e.hp, d.mend * (u.pw || 1)); if (h > 0) { e.hp += h; p.push(r2(e.x), r2(e.y), Math.round(h)); } }
    fx({ k: 'mend', x: r2(t.x), y: r2(t.y), r: d.mendR, p: p.slice(0, 36) }); u.hp = 0; return;
  }
  if (d.pel) return pellets(u, t, d, dm);
  if (d.bowl) { const a = Math.atan2(t.y - u.y, t.x - u.x); S.pj.push({ id: ++S.pid, k: 'rollrock', x: u.x, y: u.y, bm: 3, by: u.id, ca: Math.cos(a), sa: Math.sin(a), go: d.bowl, hit: {}, kb: d.kb, v: d.pv, dmg: dm, team: u.team, tg: 0, o: u.o }); return; }
  if (d.axe) { const a = Math.atan2(t.y - u.y, t.x - u.x); S.pj.push({ id: ++S.pid, k: 'axe', x: u.x, y: u.y, bm: 1, by: u.id, ca: Math.cos(a), sa: Math.sin(a), hx: u.x, hy: u.y, go: d.axe, hit: {}, v: d.pv, dmg: dm, team: u.team, tg: 0, o: u.o }); return; }
  if (d.wave && (t.y - u.y) * (u.team ? 1 : -1) > -.5 && (u.wv = (u.wv || 0) + 1) >= d.wave) { u.wv = 0; S.casts.push({ id: ++S.pid, k: 'surge', x: (u.x + t.x) / 2, y: u.y, team: u.team, o: u.o, t: .05, src: u.src, pw: u.pw || 1, a2: u.a2 }); }
  if (d.pierce) {    // an arrow of light goes through everyone in a line
    const a = Math.atan2(t.y - u.y, t.x - u.x), c = Math.cos(a), s = Math.sin(a), on = e => { const dx = e.x - u.x, dy = e.y - u.y, q = dx * c + dy * s; return e === t || (q > 0 && q <= d.pierce && Math.abs(dy * c - dx * s) <= .35 + e.r); };
    let got = 0, nf0 = 0; const bite = (e, n) => { const h = Math.min(n, Math.max(e.hp, e.sh || 0)); damage(e, n); if (!d.drain) return; got += h * d.drain; if (nf0++ < 4 && u.hp < u.mh) fx({ k: 'leech', x: r2(e.x), y: r2(e.y), x1: r2(u.x), y1: r2(u.y + .4), u: 1 }); };    // he drinks from everyone the arrow went through
    for (const e of S.units) if (e.team !== u.team && e.dep <= 0 && e.hp > 0 && on(e)) bite(e, dm);
    for (const e of S.towers) if (e.team !== u.team && !e.dead && on(e)) bite(e, e === t ? dm : dm * .5);
    if (got) u.hp = Math.min(u.mh, u.hp + got);
    fx({ k: 'lance', x: r2(u.x + c * .5), y: r2(u.y - .3 + s * .5), x1: r2(u.x + c * d.pierce), y1: r2(u.y - .3 + s * d.pierce) }); return;
  }
  if (KICK[u.k]) fx({ k: 'shot', i: u.id, c: u.k, x: r2(u.x), y: r2(u.y), a: r2(Math.atan2(t.y - u.y, t.x - u.x)) });
  const TG = [t], many = d.multi || d.two; if (many) {    // the other heads look for somebody else
    const q = e => Math.hypot(e.x - u.x, e.y - u.y) - e.r - u.r; TG.push(...S.units.filter(e => e !== t && e.team !== u.team && e.dep <= 0 && e.hp > 0 && !hidden(e) && (d.hitsAir || !e.air) && q(e) <= d.rng + .3).concat(S.towers.filter(e => e !== t && e.team !== u.team && !e.dead && q(e) <= d.rng + .3)).sort((a, b) => q(a) - q(b)).slice(0, many - 1)); while (d.two && TG.length < d.two) TG.push(t);    // two bolts at once: at two enemies, or both at the only one
  }
  const nb = d.nth && (u.nc = (u.nc || 0) + 1) >= d.nth ? (u.nc = 0, up5(d.nthP, u.ug) * (u.nm || 1)) : 0;    // every third arrow bursts
  const sd = d.two ? [-Math.sin(u.ang) * .3, Math.cos(u.ang) * .3] : [0, 0];
  if (d.proj) TG.forEach((t, i) => S.pj.push({ id: ++S.pid, k: d.proj, nb: i ? 0 : nb, nr: d.nthR || 0, hop: d.hop || 0, hpR: d.hopR || 0, hpM: d.hopM || 1, hit: d.hop ? {} : 0, x: u.x + sd[0] * (i ? 1 : -1), y: u.y - (u.air ? .4 : 0) + sd[1] * (i ? 1 : -1), cm: d.charm || 0, tg: t.id, tx: t.x, ty: t.y, v: d.pv, dmg: dm, sp: d.splash || 0, team: u.team, air: !!d.hitsAir, sl: d.slow || 0, ch: d.chain || 0, st: d.zap || 0, kb: d.kb || 0, wp: d.wpush || 0, mk: d.dawn || 0, ox: u.x, oy: u.y, by: u.id, pl: d.pool || 0, pw: u.pw || 1, cu: d.curse || 0, o: u.o, a2: u.a2 }));
  else if (d.splash) { splashAt(u.team, t.x, t.y, d.splash, dm, !!d.hstun, 1, d.hstun); if (d.hstun) knock(u.team, t.x, t.y, d.splash, d.kb); fx({ k: 'slam', x: r2(t.x), y: r2(t.y), r: d.splash }); }    // a stomp or a dropped rock hits everything near the target
  else { damage(t, dm); if (d.drain) u.hp = Math.min(u.mh, u.hp + dm * d.drain); if (d.once) { fx({ k: 'blast', x: r2(t.x), y: r2(t.y) }); u.hp = 0; } }    // the log breaks on the first gate it hits
  if (d.grow) { fx({ k: 'breath', x: r2(u.x), y: r2(u.y), x1: r2(t.x), y1: r2(t.y), n: u.gr || 0 }); growUp(u, d); }
}
// the crossbow's bolt jumps from the one it hit to the nearest enemy it has not hit yet, a little weaker each time. A lantern takes half and stops it
function hopOn(p) {
  if (p.fx == null) { p.fx = p.tx; p.fy = p.ty; } p.hit[p.tg] = 1; let b = null, bd = p.hpR, X = p.tx, Y = p.ty; const seek = e => { if (e.team === p.team || e.dead || e.dep > 0 || e.hp <= 0 || p.hit[e.id]) return; const q = Math.hypot(e.x - X, e.y - Y) - e.r; if (q < bd) { bd = q; b = e; } }, all = () => { for (const e of S.units) if (!hidden(e)) seek(e); };
  all(); if (!b) { X = p.fx; Y = p.fy; all(); X = p.tx; Y = p.ty; }    // nobody left on this side: back to those around the first one
  if (!b) S.towers.forEach(seek); if (!b) return;
  fx({ k: 'hop', x: r2(p.tx), y: r2(p.ty) }); p.done = false; p.hop = b.tower ? 0 : p.hop - 1; p.dmg *= p.hpM * (b.tower ? .5 : 1); p.nb = 0; p.x = p.tx; p.y = p.ty; p.tg = b.id; p.tx = b.x; p.ty = b.y;
}
// the crossbow's third arrow bursts and takes a share of everybody's full health: the bigger they are, the more it hurts. Lanterns and bosses lose a quarter of that
function clawBurst(p) {
  for (const e of S.units) if (e.team !== p.team && !e.cl && e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - p.tx, e.y - p.ty) <= p.nr + e.r) damage(e, e.mh * p.nb * (e.boss ? .25 : 1));
  for (const t of S.towers) if (t.team !== p.team && !t.dead && Math.hypot(t.x - p.tx, t.y - p.ty) <= p.nr + t.r) damage(t, t.mh * p.nb * .25);
  fx({ k: 'claw', x: r2(p.tx), y: r2(p.ty), r: p.nr });
}
// lightning that jumps on from the first target to the nearest others
function chainHit(p, t) {
  const hit = new Set([t.id]), pts = [r2(t.x), r2(t.y)]; let cur = t;
  for (let i = 1; i < p.ch; i++) {
    let best = null, bd = 2.8;
    for (const e of S.units) { if (e.team === p.team || e.dep > 0 || e.hp <= 0 || hit.has(e.id)) continue; const dd = Math.hypot(e.x - cur.x, e.y - cur.y); if (dd < bd) { bd = dd; best = e; } }
    if (!best) break; hit.add(best.id); damage(best, p.dmg * .7); if (p.st) stunUnit(best, p.st); pts.push(r2(best.x), r2(best.y)); cur = best;
  }
  if (pts.length > 2) fx({ k: 'chain', p: pts });
}
function towerDown(t) {
  t.dead = true; t.hp = 0; S.cr[1 - t.team]++;
  fx({ k: 'tw', x: t.x, y: t.y, team: t.team, m: t.k === 'M' ? 1 : 0 });
  if (t.k !== 'M') aiFeel(t.team === 0 ? [...CQ(12, 15), 'haha', 'tease', 'proud'] : [...CQ(16, 19), 'angry', 'cry', 'wow'], .9, .7);
  if (S.gl && S.gl.k === 'rush' && t.team === 1 && t.k !== 'M') { S.gl.a += GOAL.more; fx({ k: 'ban', b: 'moreT', s: GOAL.more }); }
  if (S.R.rise && t.team === 1 && t.k !== 'M' && !t.ris) t.ris = 40;    // it will be lit again, once
  if (S.R.wrath && t.team === 1 && t.k !== 'M') { S.aiPow *= 1.25; for (const A of S.ais) A.mul *= 1.12; fx({ k: 'ban', b: 'wrathB' }); }
  if (t.k === 'M' && t.team === 1 && S.mode === 'waves') { razeEnemy(); return; }
  if (t.k === 'M') { for (const o of S.towers) if (o.team === t.team && !o.dead) { o.dead = true; o.hp = 0; S.cr[1 - t.team]++; } endMatch(t.team === 1 ? 'win' : 'lose'); }
  else if (S.R.sudd) goalEnd(t.team === 1);
}
function endMatch(res) { if (S.ph === 'over') return; S.ph = 'over'; S.res = res; fx({ k: 'end', r: res }); aiFeel(res === 'win' ? [38, 39, 'cry', 'gg'] : [40, 41, 'haha', 'proud']); }
function stepUnit(u, dt) {
  shieldAge(u, dt);
  if (u.fl > 0) u.fl -= dt; if (u.a > 0) u.a -= dt;
  const d = CARDS[u.k];
  if (u.iv > 0) u.iv -= dt; if (u.hz > 0) u.hz -= dt; if (u.hr > 0) u.hr -= dt; if (u.vz > 0) u.vz -= dt; if (u.mk > 0) u.mk -= dt; if (u.cu > 0) u.cu -= dt; if (u.hcd > 0) u.hcd -= dt; if (u.pm > 0) u.pm -= dt; u.cg = 0;
  if (u.dep > 0) { u.dep -= dt; if (u.dep <= 0 && d.wind0) { windPush(u.team, u.x, u.y, u.x, u.y, 3.5, d.wind0); u.a = .22; fx({ k: 'gale', x: r2(u.x), y: r2(u.y), r: 3.5 }); } if (u.dep <= 0 && d.land) { splashAt(u.team, u.x, u.y, 2, d.land * (u.pw || 1), false, .35, .5); if (d.kb) knock(u.team, u.x, u.y, 2, d.kb); fx({ k: 'blast', x: r2(u.x), y: r2(u.y) }); }
    if (u.dep <= 0 && d.chill) { splashAt(u.team, u.x, u.y, d.chill, 60 * (u.pw || 1), true, 0); for (const e of S.units) if (e.team !== u.team && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= d.chill + e.r) e.slow = Math.max(e.slow || 0, 2); fx({ k: 'boom', x: r2(u.x), y: r2(u.y), p: 'ice', r: d.chill }); } return; }
  if (u.en > 0) u.en -= dt; if (u.mcT > 0 && (u.mcT -= dt) <= 0) giveBack(u);
  if (d.lays && (u.ly = (u.ly == null ? 1.2 : u.ly) - dt) <= 0) { u.ly = d.lays; const y = clamp(u.y + (u.team ? 1.3 : -1.3), .8, FH - .8); if (y < RIVER0 - .2 || y > RIVER1 + .2) S.casts.push({ id: ++S.pid, k: 'snare', x: r2(u.x), y: r2(y), team: u.team, o: u.o, t: .3, src: u.src, pw: u.pw || 1, a2: u.a2 }); }
  if (d.lit && (u.wt = (u.wt || 0) - dt) <= 0) { u.wt = .15; litStep(u, d); }
  if (u.vn > 0) { u.vn -= dt; damage(u, u.vd * dt, dt); if (u.vn <= 0) { u.vn = 0; u.air = !!d.air; } if (u.hp <= 0) return; }
  if (d.dig && !u.dg && u.hp > 0 && u.hp < u.mh * d.dig && !u.cl) { digAway(u, d); return; }
  if (d.guard && !u.gd && u.hp > 0 && u.hp < u.mh * d.guardAt) { u.gd = 1; S.mkCl = u.cl; spawn(u.o, d.guard, u.x, u.y + (u.team ? .9 : -.9), .35, 1, u.src, u.a2); S.mkCl = 0; knock(u.team, u.x, u.y, 2.4, 1.6); fx({ k: 'royal', x: r2(u.x), y: r2(u.y), r: 2.4 }); }
  if (d.hatch) {    // the firebird comes back out of its egg, once
    u.ht = (u.ht == null ? d.hatch : u.ht) - dt; if (u.ht > 0) return;
    spawn(u.o, d.into, u.x, u.y, .3, 1, u.src, u.a2); const b = S.units[S.units.length - 1]; b.rb = 1; b.hp = Math.round(b.mh * .8); u.hp = 0; fx({ k: 'hatch', x: r2(u.x), y: r2(u.y) }); return;
  }
  if (u.cl) u.hp = Math.min(u.hp, COPYHP - (u.ck || 0));    // no healing for a copy
  if (u.bldg && u.cl) { u.lt = (u.lt == null ? d.life * (u.lm || 1) : u.lt) - dt; if (u.lt <= 0) u.hp = 0; }
  else if (u.bldg) { const w = u.mh / (d.life * (u.lm || 1)) * dt; u.hp -= w; u.ag = (u.ag || 0) + w; }    // ag: health worn away by time alone
  if (u.pu) {    // being dragged along a fishing line
    const dx = u.pu.x - u.x, dy = u.pu.y - u.y, m = Math.hypot(dx, dy), q = 15 * dt; u.pu.t -= dt; u.run = 0;
    if (m <= q || u.pu.t <= 0) { if (m <= q) { u.x = u.pu.x; u.y = u.pu.y; } u.pu = null; } else { u.x += dx / m * q; u.y += dy / m * q; } return;
  }
  if (u.stun > 0) { u.stun -= dt; u.run = 0; return; }
  if (d.cart) { cartStep(u, d, dt); return; }
  if (u.wk > 1) dt *= u.wk;    // fused workers
  if (d.pump) { u.sp -= dt; if (u.sp <= 0) { u.sp = pumpT(d, u.ug); const P = u.o === 2 ? S.ais[u.a2 ? 1 : 0] || S.ai : S.pl[u.o]; if (P) P.e = Math.min(u.o === 2 ? P.max : EMAX, P.e + 1); fx({ k: 'pump', x: r2(u.x), y: r2(u.y), o: u.o }); } return; }
  if (d.blow) { millStep(u, d, dt); return; }
  if (d.feed) { u.fd = (u.fd == null ? 2 : u.fd) - dt; if (u.fd <= 0) u.fd = feedOne(u, d) ? d.feed : .4; return; }
  if (!d.dmg && !d.spawn && !d.trail) return;    // a wall only stands there
  if (d.spawn) { u.sp -= dt * (u.hz > 0 ? 1 + (u.hzn || HZ) : 1); if (u.sp <= 0) { u.sp = d.every * (u.em || 1); const sy = u.y + (u.team === 0 ? -1.1 : 1.1); spawn(u.o, d.spawn, u.x, sy, .3, d.sn || 1, u.src, u.a2); fx({ k: 'sum', x: r2(u.x), y: r2(sy) }); } return; }
  if (d.summon) { u.sp -= dt; if (u.sp <= 0) { u.sp = d.sEvery; spawn(u.o, d.summon, u.x, u.y, .3, d.sN * (u.sq || 1), u.src, u.a2); fx({ k: 'sum', x: r2(u.x), y: r2(u.y) }); } }
  const sl = (u.slow > 0 ? .55 : 1) * (u.hz > 0 ? 1 + (u.hzn || HZ) : u.hs > 0 ? 1 + (u.hsn || HS) : 1); if (u.slow > 0) u.slow -= dt; if (u.hs > 0) u.hs -= dt;
  if (d.palm) { if (u.pc > 0) u.pc -= dt; if (u.pm > 0) return; if (!(u.pc > 0) && (u.fl > 0 || S.pj.some(p => p.team !== u.team && p.tg === u.id && Math.hypot(p.x - u.x, p.y - u.y) < 4))) { u.pm = d.palm; u.pc = d.palm + d.palmE; u.run = 0; fx({ k: 'palm', x: r2(u.x), y: r2(u.y), l: d.palm }); return; } }
  if (d.dash) { if (u.dc > 0) u.dc -= dt; if (u.dsh > 0) { dashStep(u, d, dt); return; } if (!(u.dc > 0)) { u.dl = []; const n = dashNext(u, d); if (n) { u.dt = n.id; u.dsh = .7; return; } } }
  if (d.cloak) { if (u.kc > 0) u.kc -= dt; if (u.qk > 0) u.qk -= dt; if (!(u.kc > 0) && u.fl > 0 && u.hp < u.mh * d.cloak) { u.vz = u.qk = d.ckT; u.zs = S.t + d.ckT; u.am = 0; u.kc = d.ckE; fx({ k: 'cloak', x: r2(u.x), y: r2(u.y) }); } }
  if (d.rise && (u.rc = (u.rc == null ? 1.5 : u.rc) - dt * sl) <= 0) u.rc = peakUp(u, d) ? d.rise : .3;
  if (d.aura) { u.au = (u.au || 0) - dt; if (u.au <= 0) { u.au = .5; for (const e of S.units) if (e.team === u.team && !e.bldg && Math.hypot(e.x - u.x, e.y - u.y) <= d.aura) spur(e, .7, faster(HS, u.ug)); } }
  if (d.theal) {
    u.ht = (u.ht || 0) - dt; if (u.ht <= 0) { u.ht = 1; const p = []; for (const e of S.units) if (e.team === u.team && TOADKIN[e.k] && e.dep <= 0 && e.hp > 0 && e.hp < e.mh && Math.hypot(e.x - u.x, e.y - u.y) <= d.thealR + e.r) { e.hp = Math.min(e.mh, e.hp + d.theal * (u.pw || 1)); p.push(r2(e.x), r2(e.y)); } if (p.length) fx({ k: 'theal', x: r2(u.x), y: r2(u.y), p }); }
  }
  if (d.flute) { u.ft = (u.ft || 0) - dt; if (u.ft <= 0) { u.ft = .3; for (const e of S.units) if (e.team === u.team && TOADS[e.k] && !e.fs && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= d.flute) { e.fs = d.fluteM; giveShield(e, d.fluteSh * (u.pw || 1)); fx({ k: 'note', x: r2(e.x), y: r2(e.y) }); } } }
  if (d.heal) {
    u.ht = (u.ht || 0) - dt; if (u.ht <= 0) { u.ht = 1; const p = []; for (const e of S.units) if (e.team === u.team && (!e.bldg || d.healT) && !e.cl && e.dep <= 0 && e.hp > 0 && e.hp < e.mh && Math.hypot(e.x - u.x, e.y - u.y) <= d.hr + e.r) { const h = (d.heal * (u.pw || 1) + d.healP * e.mh) * (e.bldg ? d.healT : 1); e.hp = Math.min(e.mh, e.hp + h); if (e.ag) e.ag = Math.max(0, e.ag - h); p.push(r2(e.x), r2(e.y), Math.round(h)); }
      if (d.healT) for (const t of S.towers) if (t.team === u.team && !t.dead && t.hp < t.mh && Math.hypot(t.x - u.x, t.y - u.y) <= d.hr + t.r) { const h = Math.round((d.heal * (u.pw || 1) + d.healP * t.mh) * d.healT); t.hp = Math.min(t.mh, t.hp + h); p.unshift(r2(t.x), r2(t.y), h); }    // a standing lantern too, at half the pace, like the buildings above
      if (p.length) { u.a = .22; fx({ k: 'mend', x: r2(u.x), y: r2(u.y), r: d.hr, p: p.slice(0, 36) }); } }
    if (u.bt > 0) u.bt -= dt;
    else {    // buildings and lanterns with an enemy near get a shield for a while
      const B = S.units.filter(e => e.team === u.team && e.bldg && !e.cl && !(e.sh > 0) && e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= d.hr + e.r).concat(S.towers.filter(e => e.team === u.team && !e.dead && !(e.sh > 0) && Math.hypot(e.x - u.x, e.y - u.y) <= d.hr + e.r)); u.bt = .3;
      if (B.some(e => e.fl > 0 || S.units.some(q => q.team !== u.team && q.hp > 0 && q.dep <= 0 && Math.hypot(q.x - e.x, q.y - e.y) <= 6.5))) { u.bt = d.bshE; u.a = .22; const p = []; for (const e of B) { giveShield(e, d.bsh * (u.pw || 1) + d.bshP * e.mh, d.bshT); p.push(r2(e.x), r2(e.y)); } fx({ k: 'aegis', x: r2(u.x), y: r2(u.y), r: d.hr, p: p.slice(0, 24) }); }
    }
  }
  if (d.smith) {    // he hammers iron onto the one he walks behind; whoever wears it is not stunned or thrown about
    u.sm2 = (u.sm2 == null ? 1 : u.sm2) - dt; const L = u.ld ? byId.get(u.ld) : null;
    if (u.sm2 <= 0 && L && L.hp > 0 && !L.cl && !(L.sh > 0) && Math.hypot(L.x - u.x, L.y - u.y) <= d.trail + L.r + 1.5) { u.sm2 = d.smithE; u.a = .22; giveShield(L, (d.smith * (u.pw || 1) + d.smithP * L.mh) * (CARDS[L.k].grow ? 1.6 : 1)); L.wd = 1; fx({ k: 'forge', x: r2(L.x), y: r2(L.y) }); }
  }
  if (d.trail) { trailStep(u, d, d.spd * dt * sl * (S.spM || 1), dt); return; }
  if ((d.clear || d.swallow || d.ignite) && (u.wt = (u.wt || 0) - dt) <= 0) { u.wt = .15; if (d.clear) clearAir(u, d); else if (d.swallow) swallowUp(u, d); else igniteUp(u, d); }
  if (d.gulp) {    // the tongue shoots out: a toad is gone in one gulp, whatever its level, and it feeds him
    u.gt = (u.gt || 0) - dt * sl; if (u.gt <= 0) {
      let b = null, bd = d.gulp; for (const e of S.units) if (e.team !== u.team && TOADS[e.k] && !e.fz && e.dep <= 0 && e.hp > 0) { const q = Math.hypot(e.x - u.x, e.y - u.y) - e.r; if (q < bd) { bd = q; b = e; } }
      if (b) { u.gt = d.gulpT; u.a = .22; b.hp = 0; b.sh = 0; b.cu = 0; u.hp = Math.min(u.mh, u.hp + u.mh * .04); fx({ k: 'gulp', x: r2(u.x), y: r2(u.y), x1: r2(b.x), y1: r2(b.y) }); }
    }
  }
  if (d.rune) runeStep(u, d, dt); if (d.lasso) lassoStep(u, d, dt * sl);
  if (d.post && u.px == null) { u.px = u.x; u.py = u.y; }
  u.cd -= dt * sl * (u.qk > 0 ? d.ckM : 1); u.rt -= dt;
  let t = u.tgt ? byId.get(u.tgt) : null; if (t && d.post && Math.hypot(t.x - u.px, t.y - u.py) > d.post + 1) t = null;
  if (t && (t.hp <= 0 || t.dead || t.team === u.team || unseen(t, d))) t = null;
  if (!t || (u.rt <= 0 && !u.inR)) { const n = findTarget(u); if (n !== t) { u.inR = false; u.lp = 0; } t = n; u.tgt = t ? t.id : 0; u.rt = .35; }
  if (!t) { if (d.post && Math.hypot(u.px - u.x, u.py - u.y) > .3) moveUnit(u, u.px, u.py, d.spd * .7 * dt * sl); return; }
  if (bare === 'dash' && t.tower && !u.bldg) { u.inR = false; moveUnit(u, u.x, u.team ? FH - 1 : 1, d.spd * dt * sl * (S.spM || 1)); return; }    // nothing to hit here: straight on for the line
  const dist = Math.hypot(t.x - u.x, t.y - u.y) - t.r - u.r;
  if (d.minR && dist < d.minR) { u.tgt = 0; u.rt = 0; return; }    // too close to aim at
  if (dist <= d.rng + (u.inR ? .3 : 0)) {
    if (!u.inR) { u.inR = true; u.cd = Math.max(u.cd, d.wind > 1 ? d.wind : .35); } u.jp = 0;
    u.ang = Math.atan2(t.y - u.y, t.x - u.x);
    if (u.cd <= 0) { u.cd = d.hit * (u.rm || 1) * (d.rev ? 1 - d.rev * (u.rv || 0) : 1); if (d.rev) u.rv = Math.min(d.revN, (u.rv || 0) + 1); attack(u, t, d); }
    if (d.wind && u.cd < d.wind) u.cg = 1 - u.cd / d.wind;
  } else { u.inR = false; if (d.rev) u.rv = 0; if (d.hook && hookStep(u, t, d, dist, dt * sl)) return; if (!u.bldg) { let ch = d.charge && u.run >= d.charge ? 1.9 : 1; if (d.charge) u.run = (u.run || 0) + d.spd * dt * sl; if (d.leap && !u.lp && dist <= d.leap) { u.lp = 1; u.jp = .5; } if (u.jp > 0) { u.jp -= dt; ch = 4.5; } moveUnit(u, t.x, t.y, d.spd * dt * sl * ch * (S.spM || 1)); } }
}
// spells that stay a while: the dead rise, a bog poisons, a whirlwind pulls
function zoneTick(c, d, dt) {
  if (d.trap) return trapStep(c, d); if (d.voidP) return voidStep(c, d, dt);
  const near = e => Math.hypot(e.x - c.x, e.y - c.y) <= d.rad + e.r * .5;
  if (d.roll) {    // the drum rolls straight ahead over everything on the ground, hitting each once
    if (d.sweep) clearAt(c.team, c.x, c.y, d.rad, 2);
    const dir = c.team ? 1 : -1, hit = c.hit || (c.hit = {}), on = e => !hit[e.id] && Math.abs(e.x - c.x) <= d.rad + e.r * .5 && Math.abs(e.y - c.y) <= .5 + e.r; c.y += dir * d.roll * dt;
    for (const e of S.units) if (e.team !== c.team && (d.rollAir || !e.air) && e.dep <= 0 && e.hp > 0 && on(e)) { hit[e.id] = 1; if (d.surge) { e.slow = Math.max(e.slow || 0, d.surge); if (e.r >= .8 && !e.bldg && !e.boss) e.y += dir * .6; } damage(e, d.dmg * (c.pw || 1)); fx({ k: 'boom', x: r2(e.x), y: r2(e.y) }); if (!e.bldg && !e.boss && e.r < .8) { e.y += dir * d.kb; e.run = 0; e.inR = false; } }
    for (const t of S.towers) if (t.team !== c.team && !t.dead && on(t)) { hit[t.id] = 1; damage(t, d.dmg * (c.pw || 1) * .35); fx({ k: 'boom', x: r2(t.x), y: r2(c.y) }); }
    return;
  }
  if (d.judge) {    // three bolts, one a second: the fewer stand there, the harder each one is hit
    c.jt = (c.jt || 0) - dt; if (c.jt > 0 || c.jn >= 3) return; c.jt = 1; c.jn = (c.jn || 0) + 1;
    const L = S.units.filter(e => e.team !== c.team && e.dep <= 0 && e.hp > 0 && near(e)), T = S.towers.filter(e => e.team !== c.team && !e.dead && Math.hypot(e.x - c.x, e.y - c.y) <= d.rad + e.r), n = L.length + T.length, q = d.judge[n <= 1 ? 0 : n <= 4 ? 1 : 2] * (c.pw || 1);
    for (const e of L) damage(e, q); for (const e of T) damage(e, q * .12); fx({ k: 'judge', x: r2(c.x), y: r2(c.y), r: d.rad, n: n <= 1 ? 0 : n <= 4 ? 1 : 2, p: L.concat(T).slice(0, 8).flatMap(e => [r2(e.x), r2(e.y)]) }); return;
  }
  if (d.zone) { c.zt = (c.zt || 0) - dt; if (c.zt <= 0) { c.zt = d.zEvery; for (let i = 0; i < 6; i++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * d.rad, x = c.x + Math.cos(a) * r, y = c.y + Math.sin(a) * r; if ((y > RIVER0 - .4 && y < RIVER1 + .4) || x < .4 || x > FW - .4 || y < .4 || y > FH - .4) continue; spawn(c.o, d.zone, x, y, .35, 1, c.src || c.k, c.a2); fx({ k: 'sum', x: r2(x), y: r2(y) }); break; } } }
  if (d.dps) {
    for (const e of S.units) if (e.team !== c.team && e.dep <= 0 && e.hp > 0 && !(d.gnd && e.air) && near(e)) { damage(e, d.dps * (c.pw || 1) * dt * (e.bldg && d.bldM || 1), dt); if (d.zslow) e.slow = Math.max(e.slow || 0, .25); }
    for (const t of S.towers) if (t.team !== c.team && !t.dead && Math.hypot(t.x - c.x, t.y - c.y) <= d.rad + t.r) damage(t, d.dps * (c.pw || 1) * dt * .35);
  }
  if (d.hasteT) for (const e of S.units) if (e.team === c.team && e.hp > 0 && near(e)) { e.hzn = e.hz > 0 ? Math.max(e.hzn || HZ, faster(HZ, c.ug)) : faster(HZ, c.ug); e.hz = e.hr = .5; }    // only while they stand in the pink
  if (d.dry) clearAt(c.team, c.x, c.y, d.rad, .35);    // no smoke lasts in the rain
  if (d.veil && !c.done) for (const e of S.units) if (e.team === c.team && !e.bldg && e.hp > 0 && !(e.mk > 0) && near(e)) { e.vz = up5(d.veil, c.ug); e.zs = S.t + .1; e.am = c.id; }    // hidden as long as the smoke hangs, even while striking, and for a while after walking out
  if (d.pull) for (const e of S.units) if (e.team !== c.team && !e.bldg && e.dep <= 0 && e.hp > 0 && near(e)) { const dx = c.x - e.x, dy = c.y - e.y, m = Math.hypot(dx, dy); if (m > .2) { const k = Math.min(m, up5(d.pull, c.ug) * dt) / m; e.x += dx * k; e.y += dy * k; } }
}
function castLand(c) {
  const d = CARDS[c.k], near = e => Math.hypot(e.x - c.x, e.y - c.y) <= d.rad + e.r;
  if (trickLand(c, d, near)) return;
  if (d.steal) { turnUp(c, d); fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }); return; }
  if (d.bright) { const L = d.glare ? S.units.filter(e => e.team !== c.team && e.dep <= 0 && e.hp > 0 && near(e) && hidden(e)) : []; clearAt(c.team, c.x, c.y, d.rad, up5(d.bright, c.ug)); for (const e of L) damage(e, d.dmg * (d.glare - 1) * (c.pw || 1)); }
  if (d.all) { for (const q of [0, 1]) { splashAt(q, c.x, c.y, d.rad, d.dmg * (c.pw || 1), false, .35); knock(q, c.x, c.y, d.rad, d.kb); } fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }); return; }    // a geyser does not take sides
  if (d.veil) for (const t of S.towers) if (t.team !== c.team && !t.dead && Math.hypot(t.x - c.x, t.y - c.y) <= d.rad + t.r) { const B = up5(d.blind, c.ug); t.cd = Math.max(t.cd, B); t.bl = S.t + B; fx({ k: 'blind', x: t.x, y: t.y, l: r2(B) }); }    // a lantern in the smoke sees nothing
  if (d.dur) { if (!d.quiet) fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }); return; }
  if (d.twin) {    // a copy of every fighter and building: same strength, falls to three blows; a copy can't be copied again
    for (const u of S.units.slice()) if (u.team === c.team && !u.cl && !u.boss && !CARDS[u.k].cart && !(u.bldg && CARDS[u.k].hide) && u.hp > 0 && u.dep <= 0 && near(u) && S.units.length < 160) {
      const a = u.id * 2.4, q = u.bldg ? freeSpot(u) : { x: u.x + Math.cos(a) * (u.r + .25), y: u.y + Math.sin(a) * .3 }; if (!q) continue;
      const b = Object.assign({}, u, { id: S.nid++, hp: COPYHP, mh: COPYHP, cl: 1, sh: 0, om: u.mh, oh: u.hp, pw: (u.pw || 1) * (1 + ((c.pw || 1) - 1) * .2), pw0: u.pw0 && u.pw0 * (1 + ((c.pw || 1) - 1) * .2), x: clamp(q.x, .3, FW - .3), y: clamp(q.y, .3, FH - .3), stun: 0, slow: 0, cu: 0, tgt: 0 }); if (CARDS[u.k].onDeath === 'egg') b.rb = 1;
      if (u.bldg) b.lt = CARDS[u.k].life * (u.lm || 1) * u.hp / u.mh;    // it stands as long as the real one still would
      S.units.push(b); fx({ k: 'twin', x: r2(b.x), y: r2(b.y) });
    }
    fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }); return;
  }
  if (d.drop) { S.mob = roleOf(c.o) === 'horde'; spawn(c.o, d.drop, clamp(c.x, .5, FW - .5), clamp(c.y, .5, FH - .5), .15, d.dn, c.src || c.k, c.a2); S.mob = false; fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }); return; }
  if (d.vines) { vinesUp(c, d); fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }); return; }
  if (d.bolts) {    // the toughest targets in the area
    const tg = S.units.filter(e => e.team !== c.team && e.dep <= 0 && e.hp > 0 && near(e)).concat(S.towers.filter(t => t.team !== c.team && !t.dead && near(t)));
    tg.sort((a, b) => b.hp - a.hp);
    for (const e of tg.slice(0, d.bolts)) { damage(e, (e.tower ? d.dmg * .35 : d.dmg) * (c.pw || 1)); if (!e.tower) stunUnit(e, up5(d.stun, c.ug)); fx({ k: 'zap', x: r2(e.x), y: r2(e.y) }); }
  } else if (d.ward) { for (const e of S.units) if (e.team === c.team && !e.cl && e.hp > 0 && near(e)) { giveShield(e, d.ward * (c.pw || 1) + d.wardP * e.mh); e.wd = 1; } for (const t of S.towers) if (t.team === c.team && !t.dead && near(t)) giveShield(t, d.ward * (c.pw || 1) + d.wardP * t.mh); }    // fighters, buildings and lanterns
  else if (d.heal) { for (const e of S.units) if (e.team === c.team && !e.bldg && e.hp > 0 && near(e)) e.hp = Math.min(e.mh, e.hp + d.heal * (c.pw || 1)); }
  else { splashAt(c.team, c.x, c.y, d.rad, d.dmg * (c.pw || 1), !d.gnd, .35, d.stun ? up5(d.stun, c.ug) : 0); if (d.kb) knock(c.team, c.x, c.y, d.rad, d.kb); if (d.slowT) for (const e of S.units) if (e.team !== c.team && e.hp > 0 && near(e)) e.slow = Math.max(e.slow || 0, up5(d.slowT, c.ug)); }
  fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) });
}
// bodies push each other apart, and ground critters stay out of the water and the lanterns
function collide() {
  const L = S.units, n = L.length;
  for (let i = 0; i < n; i++) {
    const a = L[i]; if (a.dep > 0) continue;
    for (let j = i + 1; j < n; j++) {
      const b = L[j]; if (b.dep > 0 || a.air !== b.air || a.bldg || b.bldg) continue;
      const dx = b.x - a.x, dy = b.y - a.y, rr = (a.r + b.r) * (a.team === b.team ? .7 : 1); if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
      let m = Math.hypot(dx, dy); let ov = rr - m; if (ov <= 0) continue;
      if (a.team === b.team) ov *= .12;    // friends only spread out a little and never block each other
      let nx = dx, ny = dy; if (m < 1e-4) { nx = (a.id & 1) ? 1 : -1; ny = 0; m = 1; }
      const ma = a.r * a.r, mb = b.r * b.r, ka = mb / (ma + mb), kb = ma / (ma + mb);
      a.x -= nx / m * ov * ka; a.y -= ny / m * ov * ka; b.x += nx / m * ov * kb; b.y += ny / m * ov * kb;
    }
  }
  for (const u of L) {
    if (u.bldg) continue;
    u.x = clamp(u.x, .3, FW - .3); u.y = clamp(u.y, .3, FH - .3);
    if (u.air) continue;
    for (const t of S.towers) {
      if (t.dead) continue; const dx = u.x - t.x, dy = u.y - t.y, rr = t.r + u.r * .8, m = Math.hypot(dx, dy);
      if (m < rr) {
        const nx = m < 1e-3 ? ((u.id & 1) ? 1 : -1) : dx / m, ny = m < 1e-3 ? 0 : dy / m; u.x = t.x + nx * rr; u.y = t.y + ny * rr;
        // slide around the lantern instead of standing still against it
        const g = u.tgt && u.tgt !== t.id ? byId.get(u.tgt) : null;
        if (g) { let tx = -ny, ty = nx; if (tx * (g.x - u.x) + ty * (g.y - u.y) < 0) { tx = -tx; ty = -ty; } u.x += tx * .06; u.y += ty * .06; }
      }
    }
    if (u.y > RIVER0 && u.y < RIVER1 && !u.pu && !CARDS[u.k].swim && !S.R.icy && !S.R.dry) {
      const bx = brAt(u.x);
      if (Math.abs(u.x - bx) > BRW - .1) { if (Math.abs(u.x - bx) < BRW + .5) u.x = bx + Math.sign(u.x - bx) * (BRW - .1); else u.y = u.y - RIVER0 < RIVER1 - u.y ? RIVER0 : RIVER1; }
    }
  }
}
// two players meet a tougher computer: its lanterns take more, and giants keep coming on top of what it plays
const HUNT_AT = 129, BIGS = [['giant', 'trike', 'mother'], ['trex', 'golem', 'warlord', 'boneking'], ['ironhorse', 'elephant', 'drumgiant', 'hydra', 'elder', 'toadking']];
// up to stage 129 one giant at a time with extra strength; from 130 on two at once, a little plainer, because the hunters join in
const DUO = { t: 32, t2: 45, n: 2, hp: 1.5, hp2: 1.1, pw: 1.2, pw2: 1, cd: 32, max: 1, mul: .1 };
const duoOf = i => ({ t: i < 12 ? 50 : i < 60 ? 40 : i < HUNT_AT ? DUO.t : DUO.t2, n: i >= HUNT_AT ? DUO.n : 1, el: i >= 30 });
function bigTick(dt) {
  if (S.pl.length < 2 || (S.bg = (S.bg == null ? 22 : S.bg) - dt) > 0) return;
  const i = S.at, D = duoOf(i), L = i < 12 ? BIGS[0] : i < 30 ? BIGS[0].concat(BIGS[1]) : BIGS[1].concat(BIGS[2]); S.bg = D.t; if (S.units.filter(u => u.gz && u.hp > 0).length >= 2 * D.n + 1) return;
  for (let j = 0; j < D.n; j++) {
    const l = (S.bl = (S.bl || 0) + 1) % 2, k = L[Math.floor(Math.random() * L.length)], x = l ? 12.6 : 5.4; spawn(2, k, x, 7, 1.2, 1, null, l); const u = S.units[S.units.length - 1]; u.gz = 1;
    if (D.el) { u.el = 1; u.hp = u.mh = Math.round(u.mh * (D.n > 1 ? DUO.hp2 : DUO.hp)); u.pw = (u.pw || 1) * (D.n > 1 ? DUO.pw2 : DUO.pw); } fx({ k: 'gate', x, y: 7 });
  }
  fx({ k: 'ban', b: 'bigB' });
}
// from stage 130 the computer watches what you do and calls the right hunter; against one player it has to pay for him
function huntTick(dt) {
  if (S.at < HUNT_AT || (S.hq = (S.hq == null ? 10 : S.hq) - dt) > 0) return; S.hq = .5;
  const duo = S.pl.length > 1, cd = S.hcd || (S.hcd = {}), F = foesOf(), small = u => !u.bldg && CARDS[u.k].hp <= 450 && !TOADS[u.k];
  const call = (k, x, y) => {
    if ((cd[k] || 0) > S.t || S.units.filter(u => u.k === k && u.team === 1 && u.hp > 0).length >= (duo ? DUO.max : 1)) return false; const l = x < 9 ? 0 : 1, A = S.ais[S.ais.length > 1 ? l : 0]; if (!duo) { if (A.e < CARDS[k].c) return false; A.e -= CARDS[k].c; }
    cd[k] = S.t + (duo ? DUO.cd : 28); S.hq = 2; spawn(2, k, x, y, .6, 1, null, S.ais.length > 1 ? l : 0); fx({ k: 'sum', x: r2(x), y: r2(y) }); fx({ k: 'ban', b: 'hunt_' + k }); return true;
  };
  const front = L => L.reduce((a, b) => b.y < a.y ? b : a), T = F.filter(u => TOADS[u.k]);
  if (T.length >= 3) { const e = front(T); if (call('gulper', clamp(e.x, 1, FW - 1), clamp(e.y - 3, 3, 12.6))) return; }
  for (const t of S.towers) if (t.team === 1 && !t.dead) {    // anybody quick, dug in or dropped right beside a lantern, and everybody beside the big one
    const L = F.filter(u => { const d = CARDS[u.k]; return !u.bldg && !TOADS[u.k] && Math.hypot(u.x - t.x, u.y - t.y) - t.r <= 5.5 && (t.k === 'M' || d.any || d.bt || d.spd >= 1.4); });
    if (L.reduce((n, u) => n + cval(u), 0) >= 2.4 && call('warden', t.x + (t.x < 9 ? 1.2 : t.x > 9 ? -1.2 : L[0].x < 9 ? -1.5 : 1.5), t.y + t.r + .8)) return;
  }
  for (const l of [0, 1]) { const L = F.filter(u => small(u) && (u.x < 9) === (l === 0) && u.y < 22); if (L.length >= 6) { const e = front(L); if (call('sweeper', clamp(e.x, 1, FW - 1), clamp(e.y - 2.5, 3, 12.6))) return; } }
}
// the rules of the far regions
function rulesTick(dt) {
  bigTick(dt); huntTick(dt);
  const Q = S.R, mine = () => S.units.filter(u => u.team === 0 && u.dep <= 0 && u.hp > 0);
  if (Q.meteor && (S.mt -= dt) <= 0) { S.mt = 13; const L = mine().concat(S.towers.filter(t => t.team === 0 && !t.dead && t.k !== 'M')), t = L[Math.floor(Math.random() * L.length)]; if (t) S.casts.push({ id: ++S.pid, k: 'meteor', x: t.x, y: t.y, team: 1, o: 2, t: CARDS.meteor.delay, pw: S.aiPow * .6, a2: 0 }); }
  if (Q.snow && (S.sn -= dt) <= 0) { S.sn = 22; for (const u of mine()) u.slow = Math.max(u.slow || 0, 4.5); fx({ k: 'snow' }); fx({ k: 'ban', b: 'snowB' }); }
  if (Q.fort && (S.ft -= dt) <= 0) { S.ft = 34; S.fn = (S.fn || 0) + 1; for (const l of [0, 1]) { const x = l ? 12.2 : 5.8; if (!S.towers[3 + l].dead) spawn(2, S.fn % 3 === 1 ? 'forge' : 'cannon', x, 11, .6, 1, null, S.ais.length > 1 ? l : 0); } }
  if (Q.storm && (S.sm = (S.sm == null ? 11 : S.sm) - dt) <= 0) { S.sm = 11; const t = mine().filter(u => !u.cl).sort((a, b) => b.hp - a.hp)[0]; if (t) { damage(t, 230 * S.aiPow); stunUnit(t, 1); fx({ k: 'zap', x: r2(t.x), y: r2(t.y) }); } }
  if (Q.ambush && (S.am = (S.am == null ? 20 : S.am) - dt) <= 0) { S.am = 27; const x = 3 + Math.random() * 12, y = 18.5 + Math.random() * 3; spawn(2, 'raider', x, y, 1.6, 3, null, S.ais.length > 1 ? (x < 9 ? 0 : 1) : 0); fx({ k: 'sum', x: r2(x), y: r2(y) }); fx({ k: 'ban', b: 'ambB' }); }
  if (Q.decay) for (const t of S.towers) if (t.team === 0 && !t.dead && t.hp > t.mh * .35) t.hp -= t.mh * .0012 * dt;
  if (Q.rise) for (const t of S.towers) if (t.dead && t.ris > 0 && (t.ris -= dt) <= 0) { t.ris = -1; t.dead = false; t.hp = Math.round(t.mh * .5); S.cr[0]--; fx({ k: 'hatch', x: t.x, y: t.y }); fx({ k: 'ban', b: 'riseB' }); }
  if (Q.tide) {    // the flood comes with a warning and sweeps both sides back to where they came from; giants stand firm
    const p = S.td == null ? 16 : S.td; S.td = p - dt; if (p > 2 && S.td <= 2) fx({ k: 'ban', b: 'tideB' });
    if (S.td <= 0) { S.td = 24; for (const u of S.units) { if (u.bldg || u.air || u.boss || u.dep > 0 || u.hp <= 0 || u.r >= .8 || CARDS[u.k].swim || Math.abs(u.y - 15) > 5) continue; u.pu = { x: u.x, y: u.team ? 9.4 : 20.6, t: .9 }; u.slow = Math.max(u.slow || 0, 2.5); u.inR = false; u.run = 0; } fx({ k: 'tide' }); }
  }
  if (Q.geyser && (S.gy = (S.gy == null ? 10 : S.gy) - dt) <= 0) { S.gy = 9; for (const q of [0, 0, 1]) { const L = S.units.filter(u => u.team === q && !u.air && u.dep <= 0 && u.hp > 0 && (q ? u.y > 7 && u.y < 21 : u.y > 9 && u.y < 21)), e = Math.random() < .6 && L.length ? L[Math.floor(Math.random() * L.length)] : { x: 1.5 + Math.random() * 15, y: q ? 7.5 + Math.random() * 5.5 : 17 + Math.random() * 4 }; S.casts.push({ id: ++S.pid, k: 'geyser', x: clamp(e.x + Math.random() - .5, 1, FW - 1), y: clamp(e.y + Math.random() - .5, 7.5, 21), team: 1, o: 2, t: CARDS.geyser.delay, pw: S.aiPow * .55, a2: 0 }); } }
  if (Q.miasma) for (const u of S.units) if (u.team === 0 && !u.bldg && u.dep <= 0 && u.hp > u.mh * .2) u.hp -= u.mh * .013 * dt;
  if (Q.fury) for (const u of S.units) if (u.team === 1 && !u.bldg && u.dep <= 0 && u.hp < u.mh * .5) u.hz = Math.max(u.hz || 0, .2);
  if (Q.hush && (S.hu = (S.hu == null ? 18 : S.hu) - dt) <= 0) { S.hu = 26; const L = S.towers.filter(t => t.team === 0 && !t.dead), t = L[Math.floor(Math.random() * L.length)]; if (t) { t.cd = 8; fx({ k: 'hush', x: t.x, y: t.y, m: t.k === 'M' ? 1 : 0 }); fx({ k: 'ban', b: 'hushB' }); } }
  if (Q.gate && (S.ga = (S.ga == null ? 18 : S.ga) - dt) <= 0) { S.ga = 30; const a = S.ais[Math.floor(Math.random() * S.ais.length)], L = a.deck.filter(k => CARDS[k].kind === 'unit' && CARDS[k].c >= 4), k = L.length ? L[Math.floor(Math.random() * L.length)] : 'blade', x = BR[Math.floor(Math.random() * BR.length)]; spawn(2, k, x, 12.4, 1.6, null, null, a.k2 ? 1 : 0); fx({ k: 'gate', x, y: 12.4 }); fx({ k: 'ban', b: 'gateB' }); }
  if (Q.fog && (S.fg = (S.fg == null ? 15 : S.fg) - dt) <= 0) {    // smoke rolls over whoever of the computer's is furthest ahead
    const L = S.units.filter(u => u.team === 1 && !u.bldg && u.dep <= 0 && u.hp > 0).sort((a, b) => b.y - a.y)[0]; S.fg = L ? 20 : 2;
    if (L) { S.casts.push({ id: ++S.pid, k: 'smoke', x: r2(L.x), y: r2(clamp(L.y + 1.4, 2, 23)), team: 1, o: 2, t: .6, pw: 1, a2: 0 }); fx({ k: 'ban', b: 'fogB' }); }
  }
  if (Q.titan && (S.ti = (S.ti == null ? 26 : S.ti) - dt) <= 0) { S.ti = 44; const L = ['giant', 'cannoneer', 'mountaingod', 'golem', 'brachio', 'stoneguard'], k = L[Math.floor(Math.random() * L.length)], l = Math.random() < .5 ? 0 : 1, x = l ? 13 : 5; if (S.units.filter(u => u.tn && u.hp > 0).length < 2) { spawn(2, k, x, 8, 1.6, 1, null, S.ais.length > 1 ? l : 0); S.units[S.units.length - 1].tn = 1; fx({ k: 'gate', x, y: 8 }); fx({ k: 'ban', b: 'titanB' }); } }
  if (Q.sprite && (S.sr = (S.sr == null ? 12 : S.sr) - dt) <= 0) { S.sr = 15; const x = BR[Math.floor(Math.random() * BR.length)]; ['icespirit', 'firespirit'].forEach((k, i) => spawn(2, k, x + i * .9 - .45, 12.6, .8 + i * .4, 1, null, S.ais.length > 1 ? (x < 9 ? 0 : 1) : 0)); fx({ k: 'sum', x, y: 12.6 }); }
  if (Q.tremor && (S.tm = (S.tm == null ? 16 : S.tm) - dt) <= 0) { S.tm = 21; const B = S.units.filter(u => u.team === 0 && u.bldg && u.hp > 0), L = B.length ? B : mine().filter(u => !u.air), t = L[Math.floor(Math.random() * L.length)]; if (t) { S.casts.push({ id: ++S.pid, k: 'quake', x: r2(t.x), y: r2(t.y), team: 1, o: 2, t: 1.4, pw: S.aiPow * .4, a2: 0 }); fx({ k: 'ban', b: 'tremB' }); } }
  if (Q.aged && (S.ag = (S.ag || 3) - dt) <= 0) { S.ag = 3; for (const u of S.units) if (u.team === 1 && !u.bldg && !u.cl && u.dep <= 0 && u.hp > 0 && (u.age | 0) < 8) { u.age = (u.age | 0) + 1; u.hp *= 1.05; u.mh *= 1.05; u.pw = (u.pw || 1) * 1.05; fx({ k: 'aged', x: r2(u.x), y: r2(u.y), n: u.age }); } }    // whoever is left alone grows
  if (Q.refl && (S.rq = (S.rq == null ? 9 : S.rq) - dt) <= 0) { S.rq = 13; for (const u of S.units) if (u.team === 1 && u.hp > 0) { u.rfx = S.t + 4; u.rfp = .5; } fx({ k: 'ban', b: 'reflB' }); }    // for a moment they throw every blow back
  if (Q.pits && (S.pt = (S.pt == null ? 5 : S.pt) - dt) <= 0) { S.pt = 11; S.casts.push({ id: ++S.pid, k: 'snare', x: r2(BR[Math.floor(Math.random() * BR.length)] + (Math.random() - .5) * 2.4), y: r2(17 + Math.random() * 4.5), team: 1, o: 2, t: .3, pw: S.aiPow, a2: 0 }); }
  if (Q.muster && (S.mu = (S.mu == null ? 14 : S.mu) - dt) <= 0) {    // the same fighter for both sides, equally strong, each on its own end of one lane
    S.mu = 36; const L = ['giant', 'ankylo', 'warlady', 'paladin', 'hydra', 'stego', 'bowler', 'boxer', 'brachio'].filter(k => CARDS[k]), k = L[Math.floor(Math.random() * L.length)], l = Math.random() < .5 ? 0 : 1, x = l ? 13 : 5, o = S.pl[1] ? (S.mus = 1 - (S.mus || 0)) : 0;
    for (const [w, y] of [[2, 8], [o, 22]]) { const n = S.units.length; spawn(w, k, x, y, 1.6, 1, null, S.ais.length > 1 ? l : 0); for (const u of S.units.slice(n)) { u.hp = u.mh = Math.round(CARDS[k].hp * S.aiPow); u.pw = S.aiPow; } fx({ k: 'gate', x, y }); } fx({ k: 'ban', b: 'mustB' });
  }
  if (Q.orb) {    // a drop of light over the stream: three energy for the side that reaches it first
    if (S.orb) { const O = S.orb, u = S.units.filter(e => !e.bldg && e.dep <= 0 && e.hp > 0).map(e => [Math.hypot(e.x - O.x, e.y - O.y) - e.r, e]).sort((a, b) => a[0] - b[0])[0]; O.t -= dt; if (u && u[0] < .8) { for (const P of u[1].team ? S.ais : S.pl) P.e = Math.min(u[1].team ? P.max : EMAX, P.e + 3); fx({ k: 'orbget', x: O.x, y: O.y, m: u[1].team }); S.orb = null; S.ob = 20; } else if (O.t <= 0) { S.orb = null; S.ob = 8; } }
    else if ((S.ob = (S.ob == null ? 10 : S.ob) - dt) <= 0) { S.orb = { x: BR[Math.floor(Math.random() * BR.length)], y: 15, t: 16 }; fx({ k: 'orbnew', x: S.orb.x, y: 15 }); fx({ k: 'ban', b: 'orbB' }); }
  }
  if (Q.swap) {    // everybody on the field changes lanes at once
    const p = S.sw == null ? 26 : S.sw; S.sw = p - dt; if (p > 3 && S.sw <= 3) fx({ k: 'ban', b: 'swapB' });
    if (S.sw <= 0) { S.sw = 26; const p2 = []; for (const u of S.units) if (!u.bldg && u.dep <= 0 && u.hp > 0 && u.pu == null) { u.x = FW - u.x; u.tgt = 0; u.inR = false; u.run = 0; u.ld = 0; if (u.px != null) u.px = FW - u.px; if (u.gx != null) u.gx = FW - u.gx; if (p2.length < 40) p2.push(r2(u.x), r2(u.y)); } fx({ k: 'swap', p: p2 }); }
  }
  if (Q.esc && (S.es -= dt) <= 0) { S.es = 30; if (S.t < 400) S.aiPow *= 1.05; fx({ k: 'ban', b: 'escB' }); }
  if (Q.mend) for (const t of S.towers) if (t.team === 1 && !t.dead) { t.qt = t.fl > 0 ? 0 : (t.qt || 0) + dt; if (t.qt > 3 && t.hp < t.mh) { t.hp = Math.min(t.mh, t.hp + t.mh * .01 * dt); t.ht = (t.ht || 0) - dt; if (t.ht <= 0) { t.ht = 2; fx({ k: 'heal', x: t.x, y: t.y }); } } }
}
/* ------------------------------------------------------------------ the goals of the trials
   Putting out the big lantern always wins (except in a hunt, where it is sealed); each goal is one more way to win, or to lose. Flags only fire at the big lantern. */
const GOALS = ['dash', 'hold', 'rush', 'hunt', 'flag', 'kill', 'cart', 'star'], GOAL = { hold: 150, rush: 150, more: 45, kill: 40, star: 12, cart: 3, flag: 40, dash: 3, hunt: 2, huntE: .4, huntP: .6 }, killN = em => Math.round(GOAL.kill * em / 5) * 5;    // later stages have more energy, so more has to fall
const DASHY = 5.4;    // how deep the end zone is
function goalStart(stg) {
  const k = GOALS.find(q => S.R[q]); S.gl = null; if (!k) return; const G = S.gl = { k, a: 0, b: 0, n: GOAL[k], w: 6 };
  if (k === 'hold' || k === 'rush') G.a = G.n; else if (k === 'hunt') { G.a = G.n = 100; G.w = 10; G.q = stg.hb; } else if (k === 'flag') { G.n *= BR.length; G.f = BR.map(() => [-1, 0]); } else if (k === 'star') G.s = []; else if (k === 'kill') G.n = killN(S.em);
}
// the goal is reached: the big lantern of the side that lost goes out
function goalEnd(win) { const t = S.towers[win ? 5 : 2]; if (S.ph === 'play' && !t.dead) towerDown(t); }
function goalDead(u, d) { const G = S.gl; if (G.k !== 'kill' || u.bldg || u.cl || d.hide && !u.boss || u.rz) return; const n = u.boss ? 10 : d.c / (d.n || 1); if (u.team) G.a += n; else G.b += n; }
function goalTick(dt) {
  const G = S.gl, here = u => !u.bldg && u.dep <= 0 && u.hp > 0;
  if (G.k === 'hold') { if ((G.a -= dt) <= 0) { G.a = 0; goalEnd(true); } return; }
  if (G.k === 'rush') { const p = G.a; G.a -= dt; if (p > 20 && G.a <= 20) fx({ k: 'ban', b: 'lastT' }); if (G.a <= 0) { G.a = 0; goalEnd(false); } return; }
  if (G.k === 'hunt') {
    if (G.q) { if ((G.w -= dt) <= 0) { const n = S.units.length; if (S.at < 30) bossCall(G.q, GOAL.huntE, GOAL.huntP); else bossCall(G.q, GOAL.hunt); for (const u of S.units.slice(n)) if (u.boss) u.gb = 1; G.q = null; G.h = S.units.reduce((h, u) => h + (u.gb ? u.mh : 0), 0); } return; }
    let h = 0; for (const u of S.units) if (u.gb && u.hp > 0) h += u.hp; G.a = h / G.h * 100; if (h <= 0) goalEnd(true); return;
  }
  if (G.k === 'dash') {    // only somebody who walked over from the own half may score
    for (const u of S.units) { if (!here(u)) continue; if (u.team ? u.y < 15 : u.y > 15) u.okz = 1; if (u.okz && (u.team ? u.y >= FH - DASHY : u.y <= DASHY)) { scoreRun(u); break; } }
  }
  if (G.k === 'flag') G.f.forEach((f, i) => {    // whoever stands at a bridge alone takes its flag, and keeps it after walking on
    const on = [0, 0]; for (const u of S.units) if (here(u) && !u.boss && Math.hypot(u.x - BR[i], u.y - 15) <= 2.2 + u.r * .5) on[u.team] = 1;
    const w = on[0] === on[1] ? -1 : on[0] ? 0 : 1; if (w >= 0 && w !== f[0]) { if ((f[1] += dt / 1.2) >= 1) { f[0] = w; f[1] = 0; fx({ k: 'flag', x: BR[i], y: 15, m: w }); } } else f[1] = Math.max(0, f[1] - dt);
    if (f[0] === 0) G.a += dt; else if (f[0] === 1) G.b += dt;
  });
  if (G.k === 'star') {    // stars fall on both halves and on the bridges; anybody on foot or wing picks them up
    if ((G.w -= dt) <= 0 && G.s.length < 4) { G.w = 4.5; const y = [12.2, 13, 15, 17, 17.8][Math.floor(Math.random() * 5)], x = y === 15 ? BR[Math.floor(Math.random() * BR.length)] : 2 + Math.random() * 14; if (!G.s.some(q => Math.hypot(q.x - x, q.y - y) < 2)) { G.s.push({ x: r2(x), y, d: 2.2, t: 18 }); if (S.R.dbl || S.pl.length > 1) G.w = 3.5; } else G.w = .5; }
    for (const q of G.s) { if (q.d > 0) { if ((q.d -= dt) <= 0) fx({ k: 'starland', x: q.x, y: q.y }); continue; } q.t -= dt; let b = null, bd = .75; for (const u of S.units) if (here(u) && !CARDS[u.k].cart) { const z = Math.hypot(u.x - q.x, u.y - q.y) - u.r; if (z < bd) { bd = z; b = u; } } if (b) { q.t = 0; if (b.team) G.b++; else G.a++; for (const P of b.team ? S.ais : S.pl) P.e = Math.min(b.team ? P.max : EMAX, P.e + 1); fx({ k: 'starget', x: q.x, y: q.y, m: b.team }); } }
    G.s = G.s.filter(q => q.t > 0);
  }
  if (G.k === 'cart') {
    const gone = S.units.find(u => u.gone); if (gone) { S.units = S.units.filter(u => u !== gone); G.a++; G.w = 7; G.on = 0; }
    else if (G.on && !S.units.some(u => u.id === G.on && u.hp > 0)) { G.on = 0; G.w = 13; fx({ k: 'ban', b: 'cartX' }); }
    else if (!G.on && G.a < G.n && (G.w -= dt) <= 0) { const l = G.ln == null ? Math.floor(Math.random() * BR.length) : (G.ln + 1) % BR.length; G.ln = l; spawn(0, 'lampcart', BR[l], 22, .6, 1); const u = S.units[S.units.length - 1]; u.hp = u.mh = Math.round(CARDS.lampcart.hp * S.aiPow * (S.pl.length > 1 ? 1.4 : 1)); u.gx = BR[l]; G.on = u.id; fx({ k: 'gate', x: BR[l], y: 22 }); fx({ k: 'ban', b: 'cartB' }); }
  }
  if (G.k === 'flag') { if (G.a >= G.n) { G.a = 0; volley(true); } if (G.b >= G.n) { G.b = 0; volley(false); } return; }    // the flags help, but the big lantern has to be put out by hand
  if (G.a >= G.n) goalEnd(true); else if (G.b >= G.n) goalEnd(false);
}
// the cart crawls by itself and rolls when one of your own walks beside it; at the computer's lanterns it bursts into fireworks
function cartStep(u, d, dt) {
  if (u.slow > 0) u.slow -= dt; if (u.hs > 0) u.hs -= dt; const by = S.units.some(e => e.team === u.team && !e.bldg && !CARDS[e.k].cart && e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= 3.4);
  moveUnit(u, u.gx == null ? brAt(u.x) : u.gx, 8.2, d.spd * dt * (by ? 1 : .4) * (u.slow > 0 ? .55 : 1) * (u.hs > 0 ? 1 + HS : 1)); if (u.y > 8.5 || u.gone) return;
  u.gone = 1; const s = S.towers[u.x < 9 ? 3 : 4], t = s.dead ? S.towers[5] : s; fx({ k: 'cartin', x: r2(u.x), y: r2(u.y), x1: t.x, y1: t.y }); damage(t, t.mh * .22);
}
function step(dt) {
  if (S.ph !== 'play' || S.paused) return;
  if (S.pick) { S.pick.t -= dt; if (S.pick.t <= 0) S.pick.o.forEach((x, o) => { if (S.pick && S.pick.d[o] === false) doPick(o, Math.floor(Math.random() * 3)); }); return; }
  S.t += dt; S.left -= dt;
  if (!S.dbl && S.left <= DOUBLE_AT) { S.dbl = true; fx({ k: 'ban', b: 'dbl' }); }
  if (!S.tri && S.left <= TRIPLE_AT) { S.tri = true; fx({ k: 'ban', b: 'tri' }); }
  const rate = dt / EREGEN * Math.max(S.eb || 1, S.tri ? 3 : S.dbl ? 2 : 1);
  for (const p of S.pl) p.e = Math.min(EMAX, p.e + rate * (p.rg || 1));
  if (S.mode === 'waves') wavesTick(dt); rolesTick(dt);
  if (S.ht != null) { S.ht -= dt; if (S.ht <= 0) { S.ht = 20; BR.forEach((x, l) => spawn(2, 'raptors', x, 9, .6, BR.length > 1 ? 3 : 5, null, S.ais.length > 1 ? l % 2 : 0)); fx({ k: 'ban', b: 'hordeB' }); } }
  if (S.bt != null) { S.bt -= dt; if (S.bt <= 0) { S.bt = S.bk2 ? 90 : 75; bossCall([S.bk, S.bk2].filter(Boolean)); } }
  if (S.mode === 'camp') { rulesTick(dt); partyTick(dt); if (S.pick) return; if (S.gl) { goalTick(dt); if (S.ph !== 'play') return; } }
  for (const A of S.ais) A.e = Math.min(A.max, A.e + rate * A.mul);
  byId.clear(); for (const t of S.towers) byId.set(t.id, t); for (const u of S.units) byId.set(u.id, u);
  for (const c of S.casts) { const d = CARDS[c.k]; if (c.done) continue; c.t -= dt; if (c.t <= 0 && !c.on) { if (nulled(c)) { c.done = true; continue; } castLand(c); c.on = 1; if (!d.dur) c.done = true; } if (c.on && d.dur) { zoneTick(c, d, dt); if (c.t <= -(c.du || d.dur)) { c.done = true; if (d.tail) { let y = clamp(c.y, .6, FH - .6); if (y > RIVER0 - .4 && y < RIVER1 + .4) y = c.team ? RIVER1 + .5 : RIVER0 - .5; spawn(c.o, d.tail, clamp(c.x, .6, FW - .6), y, .3, d.tailN, c.src || c.k, c.a2); fx({ k: 'tail', x: r2(c.x), y: r2(c.y) }); } } } }
  S.casts = S.casts.filter(c => !c.done);
  for (const u of S.units) { S.mkCl = u.cl; stepUnit(u, dt); } S.mkCl = 0;
  collide();
  for (const p of S.pj) {
    if (p.bm) { axeStep(p, dt); continue; }
    let t = byId.get(p.tg); if (t && t.team === p.team) t = null; if (t && !t.dead && t.hp > 0) { p.tx = t.x; p.ty = t.y; }
    const dx = p.tx - p.x, dy = p.ty - p.y, m = Math.hypot(dx, dy), s = p.v * dt;
    if (m <= s + .05 && t && t.pm > 0 && !p.rf && bounce(p, t)) continue;
    if (m <= s + .05) { p.done = true; if (p.pl) S.casts.push({ id: ++S.pid, k: p.pl, x: p.tx, y: p.ty, team: p.team, o: p.o, t: 0, pw: p.pw, a2: p.a2 }); if (p.sp) { splashAt(p.team, p.tx, p.ty, p.sp, p.dmg, !!p.air, 1); fx({ k: 'boom', x: r2(p.tx), y: r2(p.ty), p: p.k, r: p.sp }); if (p.kb) knock(p.team, p.tx, p.ty, p.sp, p.kb); if (p.wp) windPush(p.team, p.ox, p.oy, p.tx, p.ty, p.sp, p.wp); if (p.sl) for (const e of S.units) if (e.team !== p.team && e.hp > 0 && (p.air || !e.air) && Math.hypot(e.x - p.tx, e.y - p.ty) <= p.sp + e.r) e.slow = Math.max(e.slow || 0, p.sl); } else if (t) { damage(t, p.dmg); if (p.st && !t.tower) stunUnit(t, p.st); if (p.sl && !t.tower) t.slow = Math.max(t.slow || 0, p.sl); if (p.ch) chainHit(p, t); if (p.cm) charmHit(p, t); }
      if (p.nb) clawBurst(p);
      if (p.mk) for (const e of S.units) if (e.team !== p.team && e.dep <= 0 && e.hp > 0 && Math.hypot(e.x - p.tx, e.y - p.ty) <= p.sp + e.r) paint(e, p.mk);
      if (p.cu) for (const e of S.units) if (e.team !== p.team && !e.bldg && !CARDS[e.k].gulp && e.dep <= 0 && Math.hypot(e.x - p.tx, e.y - p.ty) <= p.sp + e.r) { e.cu = p.cu; e.cuo = p.o; e.cua = p.a2; }
      if (p.hop) hopOn(p); }
    else { p.x += dx / m * s; p.y += dy / m * s; }
  }
  S.pj = S.pj.filter(p => !p.done);
  for (const t of S.towers) shieldAge(t, dt);
  for (const t of S.towers) {
    if (t.dead || bare) continue; const d = side(t); t.cd -= dt * (t.wk ? S.pl.length > 1 ? 1.6 : 1.25 : 1); if (t.inv > 0) t.inv -= dt; if (t.fl > 0) t.fl -= dt;
    let e = t.tgt ? byId.get(t.tgt) : null;
    if (!e || e.hp <= 0 || e.team === t.team || hidden(e) || Math.hypot(e.x - t.x, e.y - t.y) - e.r > d.rng) {
      e = null; let bd = Infinity;
      for (const u of S.units) if (u.team !== t.team && u.dep <= 0 && u.hp > 0 && !hidden(u)) { const dd = Math.hypot(u.x - t.x, u.y - t.y) - u.r; if (dd <= d.rng && dd < bd) { bd = dd; e = u; } }
      t.tgt = e ? e.id : 0;
    }
    if (e && t.cd <= 0) { t.cd = d.hit; if (CARDS[e.k].shock) shockBack(e, t); S.pj.push({ id: ++S.pid, k: 'bolt', x: t.x, y: t.y - (t.k === 'M' ? 1.3 : 1), tg: e.id, tx: e.x, ty: e.y, v: 13, dmg: d.dmg * (S.twM ? S.twM[t.team] : 1) * (t.team === 0 && S.kp > 1 ? RO.kpD : 1), sp: 0, team: t.team, by: t.id }); riposte(e, t, d.dmg); }
  }
  curseSpread(); bannerKills();
  for (const u of S.units.slice()) { const dd = CARDS[u.k]; if (u.hp > 0) continue; S.mkCl = u.cl; if (dd.deathBoom) { splashAt(u.team, u.x, u.y, dd.dbR || 1.8, dd.deathBoom * (u.pw || 1), false, 1); fx({ k: 'blast', x: r2(u.x), y: r2(u.y) }); } if (dd.burst && !u.rb) spawn(u.o, dd.onDeath || dd.spawn, u.x, (dd.onDeath === 'egg' || dd.onDeath && CARDS[dd.onDeath].kind === 'bld') && u.y > RIVER0 - .4 && u.y < RIVER1 + .4 ? (u.y < 15 ? RIVER0 - .6 : RIVER1 + .6) : u.y, .3, dd.burst * (u.bn || 1), u.src, u.a2); S.mkCl = 0;
    if (S.R.undead && !u.cl && u.team === 1 && !u.bldg && !dd.hide) spawn(2, 'skel', u.x, u.y, .3, dd.c >= 4 && (dd.n || 1) < 3 ? 3 : 1, null, u.a2);
    if (S.R.burst && !u.cl && u.team === 1 && !u.bldg && !dd.hide) { splashAt(1, u.x, u.y, 1.7, 50 * dd.c / (dd.n || 1) * S.aiPow, false, .35); fx({ k: 'burst', x: r2(u.x), y: r2(u.y) }); }
    if (dd.frost) { splashAt(u.team, u.x, u.y, dd.frost, 80 * (u.pw || 1), true, .35); for (const e of S.units) if (e.team !== u.team && e.hp > 0 && Math.hypot(e.x - u.x, e.y - u.y) <= dd.frost + e.r) e.slow = Math.max(e.slow || 0, 2.5); fx({ k: 'boom', x: r2(u.x), y: r2(u.y), p: 'ice', r: dd.frost }); }
    if (dd.deathCast) S.casts.push({ id: ++S.pid, k: dd.deathCast, x: u.x, y: u.y, team: u.team, o: u.o, t: .05, pw: 1, a2: u.a2 });
    if (u.cu > 0) toadBorn(u); friendToad(u); rolesDead(u, dd); if (S.gl) goalDead(u, dd); fallen(u, dd); }
  for (const u of S.units) if (u.hp <= 0 && u.team === 0 && !u.cl && !u.bldg && CARDS[u.k].c >= 5 && !CARDS[u.k].hide && !(S.emq || []).length) aiFeel([31, 32, 33, 'haha'], .3, .5);
  for (const u of S.units) if (u.hp <= 0) fx({ k: 'die', x: r2(u.x), y: r2(u.y), o: u.o, a2: u.a2, b: u.mh >= 1000 ? 1 : 0, s: u.boss ? 1 : 0, c: baseOf(u.k) });
  S.units = S.units.filter(u => u.hp > 0);
  aiStep(dt);
}

/* ------------------------------------------------------------------ the computer
   Every match it picks a way to play (a style), builds a fresh deck for it, and then each few tenths of a second:
   finishes a lantern if a spell can, spends spells where they pay, defends with the card that fits the threat best,
   backs up its survivors, punishes the players when they are out of energy, and pushes the way its style likes. */
const ROLE = {
  guard: 'mini', sling: 'ranged cheap', raptors: 'swarm cheap', drakes: 'swarm air', trike: 'win tank', potter: 'splash ranged',
  dragon: 'air', blade: 'dps', hut: 'bld def', fire: 'spell big', cracker: 'spell small', giant: 'win tank',
  rider: 'win fast dps', ptero: 'win air', nest: 'bld spawner', mage: 'ranged', hunter: 'ranged dps', healer: 'support',
  assassin: 'dps fast cheap', trex: 'win tank dps', elder: 'win air', catapult: 'win bld siege', freeze: 'spell control', meteor: 'spell big', rocket: 'spell big siege',
  lancer: 'win fast dps', ankylo: 'tank', sapper: 'win fast cheap', drummer: 'support', paladin: 'mini', firebirds: 'swarm air',
  mother: 'win tank', spears: 'swarm', wall: 'bld def cheap', cannon: 'bld def cheap', thunder: 'spell big', spring: 'spell support',
  pouncer: 'dps fast cheap', bats: 'swarm air cheap', shaman: 'ranged splash', forge: 'bld def dps', turtle: 'tank', balloon: 'win air fast', golem: 'win tank',
  mole: 'win cheap', geckos: 'swarm cheap', arrows: 'spell small', mud: 'spell control', rage: 'spell support',
  crypt: 'bld spawner def cheap', workshop: 'win bld spawner tank', lair: 'bld spawner air', batcave: 'bld spawner air cheap', tigerden: 'bld spawner', knighthall: 'win bld spawner tank', general: 'win support', brachio: 'win tank', impstorm: 'spell siege', slingtower: 'bld spawner def', caller: 'win ranged support air', boneking: 'win tank', reinforce: 'spell siege', barracks: 'win bld spawner', portal: 'win bld spawner', hive: 'bld spawner', witch: 'win ranged support', herder: 'support', pump: 'bld pump',
  graves: 'spell siege', poison: 'spell control', tornado: 'spell control', barrel: 'spell siege cheap', warlord: 'win tank', ghost: 'dps', magma: 'win air tank', cart: 'ranged splash',
  maiden: 'win ranged splash', roll: 'spell small', copycat: 'spell', twin: 'spell support', sundrake: 'air dps', countess: 'win support dps', piercer: 'ranged splash', angler: 'mini dps', toadmum: 'ranged splash', everbird: 'win air dps', logger: 'win fast dps', ironhorse: 'win tank dps',
  drumgiant: 'win tank', hydra: 'win ranged splash', elephant: 'win tank', foxlady: 'ranged dps', puppeteer: 'win ranged support', boxer: 'mini dps', serpent: 'win fast dps', stego: 'splash tank', ramhead: 'mini', rattan: 'swarm', kiteboy: 'air ranged', snowman: 'tank cheap', kiln: 'win bld spawner', bigbow: 'win bld siege', quake: 'spell siege', ward: 'spell support', smoke: 'spell support', sparkspirit: 'cheap fast', healspirit: 'cheap fast support', potboy: 'ranged splash cheap', axegirl: 'mini dps', snowball: 'spell small', rollbarrel: 'spell small', bonearmy: 'swarm', darter: 'ranged dps fast', irondrake: 'air dps', vines: 'spell control', prince: 'ranged dps', ram: 'win fast', shotgun: 'ranged dps splash', driller: 'tank dps', runegiant: 'win tank support', bombtower: 'bld def', buffalo: 'win fast swarm', brothers: 'win tank', bowler: 'splash tank', stormdrake: 'air ranged splash', rebels: 'swarm dps', lassogirl: 'win fast dps', cannoncart: 'win ranged dps', shieldline: 'win swarm tank',
  ricepot: 'bld support', smith: 'support', herald: 'mini cheap fast',
  mirrorknight: 'tank mini', holyguard: 'mini cheap', moonblade: 'dps mini', reaper: 'win dps', spellsage: 'ranged splash', trapper: 'ranged', sealstone: 'win bld', mirrorcoat: 'spell support', mirrortrap: 'spell control', pitfall: 'spell small', nullify: 'spell control', recall: 'spell support', mindtake: 'spell control', fusion: 'spell support', blackhole: 'spell big',
  lampgirl: 'ranged support', owleye: 'ranged dps', sniffer: 'mini dps fast', windlord: 'win tank', firejug: 'splash ranged', dawndrake: 'air ranged splash', beacon: 'bld def', windmill: 'bld support', flare: 'spell small', bigwind: 'spell small', shower: 'spell control', sunray: 'spell big', turnwind: 'spell support',
  fanboy: 'ranged splash', icespirit: 'cheap fast', firespirit: 'cheap fast splash', cannoneer: 'win tank', axeman: 'ranged splash', monk: 'mini dps', dasher: 'dps fast', archqueen: 'ranged dps', spitter: 'ranged splash', darkrider: 'mini fast', zaptower: 'bld def', cage: 'bld def', tunnel: 'win bld spawner', judge: 'spell big', flyby: 'spell big siege', mountaingod: 'win tank', seagod: 'ranged splash',
  toadboy: 'ranged support', toadking: 'win tank', tadjar: 'bld cheap', toadgirl: 'ranged support',
};
const has = (k, r) => (' ' + (ROLE[baseOf(k)] || '') + ' ').includes(' ' + r + ' ');
const airOk = k => { const d = CARDS[k]; return !!(d.hitsAir || (d.kind === 'spell' && (d.dmg || d.judge) && (!d.roll || d.rollAir)) || (d.spawn && CARDS[d.spawn].hitsAir)); };
const STYLES = {
  beatdown: { win: ['reaper', 'windlord', 'giant', 'trex', 'mother', 'trike', 'golem', 'warlord', 'magma', 'workshop', 'ironhorse', 'drumgiant', 'elephant', 'hydra', 'toadking', 'cannoneer', 'mountaingod', 'runegiant', 'brothers'], extra: ['mirrorknight', 'holyguard', 'spellsage', 'firejug', 'dawndrake', 'owleye', 'healspirit', 'prince', 'shotgun', 'stormdrake', 'potboy', 'darter', 'driller', 'bowler', 'axeman', 'spitter', 'monk', 'seagod', 'archqueen', 'foxlady', 'snowman', 'sundrake', 'logger', 'toadmum', 'healer', 'drummer', 'potter', 'hunter', 'dragon', 'mage', 'blade', 'pump', 'cart'], push: 9.5, reserve: 2, bridge: 0, chip: .2 },
  siege:    { win: ['sealstone', 'catapult', 'bigbow', 'maiden', 'cannoneer', 'cannoncart'], extra: ['mirrorknight', 'trapper', 'trapper', 'beacon', 'windmill', 'owleye', 'bombtower', 'bombtower', 'sparkspirit', 'axegirl', 'darter', 'bowler', 'zaptower', 'cage', 'monk', 'icespirit', 'rattan', 'foxlady', 'piercer', 'angler', 'wall', 'cannon', 'guard', 'paladin', 'hunter', 'mage', 'spears', 'sling', 'forge', 'crypt', 'cart'], push: 6.5, reserve: 3, bridge: 0, chip: .5 },
  air:      { win: ['elder', 'ptero', 'dragon', 'balloon', 'magma', 'everbird'], extra: ['spellsage', 'holyguard', 'dawndrake', 'dawndrake', 'lampgirl', 'irondrake', 'irondrake', 'stormdrake', 'stormdrake', 'healspirit', 'prince', 'archqueen', 'firespirit', 'spitter', 'kiteboy', 'kiteboy', 'sundrake', 'firebirds', 'drakes', 'healer', 'mage', 'hunter', 'guard', 'bats', 'portal'], push: 8.5, reserve: 2, bridge: .3, chip: .2 },
  rush:     { win: ['reaper', 'rider', 'lancer', 'sapper', 'mole', 'logger', 'ironhorse', 'serpent', 'serpent', 'tunnel', 'ram', 'ram', 'lassogirl', 'buffalo'], extra: ['moonblade', 'moonblade', 'holyguard', 'sniffer', 'sniffer', 'axegirl', 'sparkspirit', 'darter', 'rebels', 'dasher', 'dasher', 'darkrider', 'darkrider', 'icespirit', 'firespirit', 'ramhead', 'boxer', 'kiteboy', 'snowman', 'angler', 'everbird', 'raptors', 'assassin', 'spears', 'drummer', 'firebirds', 'pouncer', 'geckos', 'sling', 'ghost'], push: 5.5, reserve: 1, bridge: .9, chip: .3 },
  swarm:    { win: ['nest', 'mother', 'barracks', 'countess', 'puppeteer', 'tunnel', 'shieldline', 'buffalo'], extra: ['trapper', 'moonblade', 'holyguard', 'firejug', 'lampgirl', 'bonearmy', 'bonearmy', 'rebels', 'rebels', 'sparkspirit', 'potboy', 'firespirit', 'icespirit', 'axeman', 'cage', 'rattan', 'rattan', 'toadmum', 'raptors', 'drakes', 'firebirds', 'spears', 'sling', 'drummer', 'bats', 'geckos', 'herder', 'hive'], push: 7.5, reserve: 2, bridge: .4, chip: .2 },
  control:  { win: ['sealstone', 'reaper', 'ankylo', 'paladin', 'trike', 'ironhorse', 'hydra', 'elephant', 'mountaingod', 'cannoncart', 'shieldline'], extra: ['mirrorknight', 'mirrorknight', 'trapper', 'spellsage', 'spellsage', 'windlord', 'beacon', 'windmill', 'firejug', 'sniffer', 'owleye', 'bowler', 'bowler', 'shotgun', 'driller', 'bombtower', 'stormdrake', 'prince', 'axegirl', 'monk', 'axeman', 'seagod', 'zaptower', 'cage', 'archqueen', 'dasher', 'stego', 'boxer', 'foxlady', 'ramhead', 'angler', 'piercer', 'sundrake', 'toadmum', 'hunter', 'mage', 'cannon', 'hut', 'blade', 'potter', 'spears', 'forge', 'shaman', 'turtle', 'crypt', 'ghost'], push: 10, reserve: 4, bridge: 0, chip: .4 },
  summon:   { win: ['sealstone', 'witch', 'barracks', 'portal', 'workshop', 'boneking', 'caller', 'knighthall', 'brachio', 'countess', 'puppeteer', 'kiln', 'tunnel'], extra: ['spellsage', 'trapper', 'mirrorknight', 'lampgirl', 'beacon', 'cage', 'spitter', 'axeman', 'kiln', 'puppeteer', 'toadmum', 'crypt', 'hive', 'herder', 'nest', 'witch', 'lair', 'slingtower', 'batcave', 'tigerden', 'general', 'sling', 'guard', 'pump'], push: 8, reserve: 2, bridge: .2, chip: .4 },
  chip:     { win: ['sapper', 'catapult', 'rider', 'mole', 'maiden', 'serpent', 'bigbow', 'tunnel', 'cannoneer', 'ram', 'lassogirl'], extra: ['trapper', 'moonblade', 'spellsage', 'axegirl', 'potboy', 'darter', 'bombtower', 'sparkspirit', 'icespirit', 'firespirit', 'dasher', 'zaptower', 'kiteboy', 'snowman', 'piercer', 'raptors', 'sling', 'wall', 'cannon', 'firebirds', 'assassin', 'geckos'], push: 6.5, reserve: 3, bridge: .6, chip: 1, spells: 3 },
};
const SKEYS = Object.keys(STYLES);
let lastStyle = '';
function aiDeck(st, size = S && S.pl && S.pl.length ? Math.max(...S.pl.map(p => p.deck.length)) : DMAX) {    // as many cards as the biggest deck on your side
  const P = STYLES[st], deck = [], add = k => { if (k && CARDS[k] && !deck.includes(k) && deck.length < size) deck.push(k); };
  const pick = (list, test = () => true) => shuffle(list).find(k => !deck.includes(k) && test(k));
  add(pick(P.win)); if (Math.random() < (size > 8 ? .8 : .45)) add(pick(P.win));
  add(pick(['cracker', 'cracker', 'freeze', 'spring', 'arrows', 'mud', 'rage', 'twin', 'tornado', 'barrel', 'roll', 'roll', 'quake', 'ward', 'snowball', 'snowball', 'rollbarrel', 'rollbarrel', 'bigwind', 'shower', 'flare', 'turnwind', 'pitfall', 'pitfall', 'nullify', 'mirrortrap', 'mirrortrap', 'mirrorcoat', 'fusion'], k => (k !== 'spring' && k !== 'rage' && k !== 'twin' && k !== 'ward') || st === 'summon' || st === 'beatdown' || st === 'swarm' || st === 'rush' || st === 'air'));
  add(pick(st === 'summon' ? ['graves', 'poison', 'fire', 'reinforce', 'impstorm'] : ['fire', 'meteor', 'thunder', 'arrows', 'poison', 'judge', 'flyby', 'vines', 'sunray', 'blackhole', 'mindtake', 'recall'].concat(st === 'siege' || st === 'control' || st === 'chip' ? ['rocket'] : [])));
  if (P.spells === 3) add(pick(['fire', 'meteor', 'thunder', 'cracker', 'arrows', 'mud', 'graves', 'barrel', 'poison']));
  const aaPool = P.extra.concat(['sling', 'hunter', 'mage', 'dragon', 'firebirds', 'hut']);
  while (deck.filter(k => CARDS[k].kind !== 'spell' && airOk(k)).length < (size > 8 ? 3 : 2) && deck.length < size) add(pick(aaPool, k => CARDS[k].kind !== 'spell' && airOk(k)));
  if (!deck.some(k => CARDS[k].splash || CARDS[k].rad >= 2.5)) add(pick(['potter', 'ankylo', 'elder', 'fire']));
  if (!deck.some(k => has(k, 'dps') || (CARDS[k].n || 1) >= 3)) add(pick(['blade', 'assassin', 'raptors', 'spears', 'hunter']));
  if (!deck.some(k => CARDS[k].c <= 2)) add(pick(['raptors', 'cracker', 'wall']));
  if (Math.random() < .22 && (st === 'summon' || st === 'swarm' || st === 'control')) { add('toadmum'); add('toadboy'); add(pick(['toadking', 'toadking', 'tadjar', 'toadgirl'])); }
  if (deck.includes('ironhorse') && Math.random() < .6) for (const k of shuffle(['ricepot', 'smith', 'herald']).slice(0, 2)) add(k);
  if (Math.random() < .2 && (st === 'summon' || st === 'swarm' || st === 'beatdown' || st === 'rush')) add('copycat');
  while (deck.length < size) add(pick(P.extra, k => CARDS[k].kind !== 'spell') || pick(CK, k => CARDS[k].kind === 'unit' && !CARDS[k].hide));
  return deck;
}
// a computer's deck of style st where m out of ten are cards of yours (m = 5 to 10), or, with n = 0, at most 3 from any player's deck
const SHARE = .2, swapIn = (st, deck, ban, spell) => { const ok = k => CARDS[k] && !CARDS[k].hide && !deck.includes(k) && !ban.includes(k), P = STYLES[st]; return shuffle(P.extra.concat(P.win)).find(k => ok(k) && (CARDS[k].kind === 'spell') === spell) || shuffle(CK).find(k => ok(k) && !CARDS[k].echo && (CARDS[k].kind === 'spell') === spell); };
function shareDeck(st, decks, m) {
  const size = Math.max(...decks.map(q => q.length)), n = mirN(m, size), base = aiDeck(st, size);
  if (n) { const my = decks[0].map(baseOf), D = shuffle(my).slice(0, n); for (const k of base) if (D.length < size && !my.includes(k)) D.push(k); while (D.length < size) D.push(swapIn(st, D, my, false)); return D; }
  for (const my of decks) for (let c = base.filter(k => my.includes(k)); c.length > 3; c = base.filter(k => my.includes(k))) { const k = c[Math.floor(Math.random() * c.length)]; base[base.indexOf(k)] = swapIn(st, base, decks.flat(), CARDS[k].kind === 'spell'); }
  return base;
}
function newAI(force) {
  let st = STYLES[force] ? force : null; if (!st) do st = SKEYS[Math.floor(Math.random() * SKEYS.length)]; while (st === lastStyle && SKEYS.length > 1);
  lastStyle = st;
  return mkHand(aiDeck(st), { th: 2.2, lane: Math.random() < .5 ? 0 : 1, pt: -99, st, seen: {}, last: null, defT: [-9, -9] });
}
// the computer remembers what the players have shown and where they last played
function aiSaw(o, k, x) { if (o === 2) return; for (const A of S.ais) { A.seen[k] = 1; A.last = { lane: x < 9 ? 0 : 1, t: S.t, c: CARDS[k].c, k }; } }

const cval = u => { const d = CARDS[u.k]; return (u.cl ? .45 : 1) * d.c / (d.n || 1) * (.4 + .6 * u.hp / u.mh); };
const foesOf = () => S.units.filter(u => u.team === 0 && u.dep <= 0 && u.hp > 0 && !(u.vz > 0));    // it can't see who is in the smoke
const mineOf = () => S.units.filter(u => u.team === 1 && u.hp > 0);
const laneX = l => l === 0 ? 3.5 : 14.5;
// where a walker will be after s seconds (spells take a while to land)
function ahead(u, s) { const d = CARDS[u.k]; if (u.bldg || u.inR || u.stun > 0) return [u.x, u.y]; const v = (d.spd || 0) * (u.slow > 0 ? .55 : 1) * s * .75; return [u.x + Math.cos(u.ang) * v, u.y + Math.sin(u.ang) * v]; }
function aiPlay(c, x, y) {
  const d = c.d;
  if (d.kind === 'spell') return !playCard(2, c.i, c.k, clamp(x, 0, FW), clamp(y, 0, FH), 1);
  const deep = d.any ? FH - .6 : S.towers[x < 9 ? 0 : 1].dead ? 20.3 : 13.4;
  for (const [dx, dy] of [[0, 0], [0, -.8], [.9, 0], [-.9, 0], [0, -1.6], [1.4, -.8], [-1.4, -.8], [0, .6], [0, -2.6]]) {
    const xx = clamp(x + dx, .6, FW - .6), yy = clamp(y + dy, .6, deep);
    if (canPlace(S.towers, 1, c.k, xx, yy)) return !playCard(2, c.i, c.k, xx, yy, 1);
  }
  return false;
}
// how well card c deals with the enemy group us (higher is better)
function fit(c, us) {
  const d = c.d, ud = d.spawn ? CARDS[d.spawn] : d;
  if (d.kind === 'spell' || d.bt) return -9;
  if (ud.trail) return -9;    // she stops nobody
  if (!ud.dmg) return us.some(u => !u.air) ? 1 + (us.some(u => CARDS[u.k].bt) ? 2 : 0) - d.c * .3 : -9;    // a wall
  let reach = 0, tot = 0, hp = 0, nHit = 0;
  for (const u of us) { const w = cval(u); tot += w; if (!u.air || ud.hitsAir) { reach += w; hp += u.hp; nHit++; } }
  if (!reach) return -9;
  const n = d.spawn ? 3 : (d.n || 1), dps = ud.dmg / ud.hit * n * (ud.pel ? ud.pel * .7 : 1) * (ud.multi ? Math.min(ud.multi, nHit) : ud.splash || ud.chain || ud.bowl ? Math.min(3, nHit) : 1) * (ud.combo ? 1.6 : 1) * (d.charge || d.leap ? 1.4 : 1) * (d.ramp && us.some(u => u.mh >= 1500) ? 3 : 1);
  let tdps = 0;
  for (const u of us) { const e = CARDS[u.k]; if (!e.dmg || (e.bt && d.kind !== 'bld') || (d.air && !e.hitsAir)) continue; tdps += e.dmg / e.hit * (e.n ? 1 : 1) * (e.splash && n >= 3 ? 2.5 : 1); }
  const life = (d.hp || 300) * n / (1 - (d.armor || 0)), surv = life / Math.max(40, tdps), killT = hp / Math.max(20, dps);
  let s = reach / tot * 3 * Math.min(1.6, surv / Math.max(.6, killT)) + Math.min(2, reach / Math.max(1, d.c) * .7) - d.c * .22;
  if (d.kind === 'bld' && us.some(u => CARDS[u.k].bt && !u.air)) s += 2.2;
  if (n >= 3 && !us.some(u => CARDS[u.k].splash) && us.some(u => u.mh >= 1500)) s += 1;
  if (d.bt) s -= 6;
  return s;
}
// where to put a defender against group th
function defendAt(c, th) {
  const d = c.d, L = th.lead, tw = S.towers[3 + th.l].dead ? S.towers[5] : S.towers[3 + th.l], side = L.x < tw.x ? -1 : 1;
  if (d.kind === 'bld') return [th.l === 0 ? 6.8 : 11.2, 8.6];    // between the lanes: walkers turn and walk past two lanterns
  if (d.air && !d.bt) return [L.x, L.y - 1.8];
  if ((d.rng || 0) >= 3) return L.y > 11 ? [tw.x + side * 1.2, tw.y - 1.8] : [L.x, clamp(L.y - d.rng - .2, 1.5, 12.6)];
  if ((d.n || 1) >= 3) return [L.x, L.y - .9];    // a swarm goes right on top
  return [L.x + (Math.random() - .5) * .6, L.y - 1.5];
}
// where the card-table tricks pay, and how much
function trickAim(d, F) {
  let best = null; const see = (v, x, y) => { if (!best || v > best.v) best = { v, x, y }; }, M = mineOf().filter(e => !e.bldg && !e.cl && e.dep <= 0), R = (a, x, y) => Math.hypot(a.x - x, a.y - y) <= d.rad + a.r;
  if (d.trap === 'null') { if (S.casts.some(q => q.team === 1 && q.on && CARDS[q.k].trap === 'null')) return null; for (const m of M) if (m.y > 8) see(M.filter(e => R(e, m.x, m.y)).reduce((s, e) => s + cval(e) * .4, 0), m.x, m.y); return best; }
  if (d.trap) { for (const u of F) { if (u.air && d.trap === 'pit' || u.bldg || d.big && CARDS[u.k].hp < d.big) continue; const [x, y] = ahead(u, 1.3); if (S.casts.some(q => q.team === 1 && CARDS[q.k].trap && Math.hypot(q.x - x, q.y - y) < 2)) continue; see(d.trap === 'pit' ? cval(u) * Math.min(1, d.dmg / u.hp) * 1.1 : F.filter(e => !e.bldg && R(e, x, y)).reduce((s, e) => s + cval(e) * Math.min(1, d.dmg / e.hp), 0) * .9, x, y); } return best; }
  if (d.rfl) { for (const m of M) if (F.some(e => Math.hypot(e.x - m.x, e.y - m.y) < 4)) see(M.filter(e => R(e, m.x, m.y) && !(e.rfx > S.t)).reduce((s, e) => s + cval(e) * .5, 0), m.x, m.y); return best; }
  if (d.recall) { const q = gravesOf(1)[0]; return q ? { v: q.c * .8, x: laneX(weakLane()), y: 12 } : null; }
  if (d.mind) { for (const u of F) if (!u.bldg && !u.cl && !(u.mcT > 0)) { const [x, y] = ahead(u, .5); see(cval(u) * 1.05, x, y); } return best; }
  if (d.fuse) { const A = mineOf().filter(e => !e.bldg && !e.boss && e.dep <= 0); for (const m of A) { const L = A.filter(e => R(e, m.x, m.y) && CARDS[e.k].dmg); if (L.length > 1 && m.y > 8) see(L.reduce((s, e) => s + cval(e), 0) * .38, m.x, m.y); } return best; }
  for (const u of F) { const [x, y] = ahead(u, .6), w = e => cval(e) * Math.min(1, (d.dmg + e.mh * d.voidP) / e.hp); see(F.filter(e => R(e, x, y)).reduce((s, e) => s + w(e), 0) - M.filter(e => R(e, x, y)).reduce((s, e) => s + w(e), 0), x, y); } return best;
}
// the best place for a spell, and what it is worth there (in energy)
function spellAim(c, F, chip) {
  const d = c.d; let best = null;
  if (d.bright || d.sweep || d.dry || d.steal) {    // the players' smoke is up: take it away while somebody hides in it
    for (const q of S.casts) if (q.on && q.team === 0 && CARDS[q.k].veil) { let v = 1.2; for (const e of S.units) if (e.team === 0 && e.hp > 0 && e.vz > 0 && Math.hypot(e.x - q.x, e.y - q.y) <= CARDS[q.k].rad + 1) v += cval(e) * .6; if (!best || v > best.v) best = { v, x: q.x, y: d.roll ? clamp(q.y - 4, 1, 13.3) : q.y }; }
    if (best) return best;
    if (d.steal) { for (const m of F) { if (m.bldg || m.y > 19) continue; let v = 0; for (const e of F) if (!e.bldg && Math.hypot(e.x - m.x, e.y - m.y) <= d.rad) v += cval(e) * .3; if (!best || v > best.v) best = { v, x: m.x, y: m.y }; } return best; }
  }
  if (d.trap || d.rfl || d.recall || d.mind || d.fuse || d.voidP) return trickAim(d, F);
  if (d.zone || d.drop) { const t = S.towers.filter(t => t.team === 0 && !t.dead).sort((a, b) => a.hp - b.hp)[0]; return t ? { v: (d.zone ? 3 : 2.2) + chip * 2.5, x: t.x, y: t.y - (d.drop ? 1.6 : 0) } : null; }
  const dd = d.judge ? d.judge[1] * 2.2 : d.dmg || (d.dps ? d.dps * d.dur * .55 : 0);
  if (d.hasteT || d.veil) {
    for (const m of mineOf()) { if (m.bldg || m.y < 11) continue; let v = 0; for (const e of mineOf()) if (!e.bldg && e.y > 11 && Math.hypot(e.x - m.x, e.y - m.y) <= d.rad) v += CARDS[e.k].c / (CARDS[e.k].n || 1) * .45; if (!best || v > best.v) best = { v, x: m.x, y: m.y }; }
    return best;
  }
  if (d.twin) {
    const can = e => !e.cl && !e.boss && e.dep <= 0 && (e.bldg ? !CARDS[e.k].hide && e.hp > e.mh * .5 : e.y > 9.5);
    for (const m of mineOf()) { if (!can(m)) continue; let v = 0; for (const e of mineOf()) if (can(e) && Math.hypot(e.x - m.x, e.y - m.y) <= d.rad) v += CARDS[e.k].hide ? .5 : CARDS[e.k].c / (CARDS[e.k].n || 1) * .6; if (!best || v > best.v) best = { v, x: m.x, y: m.y }; }
    return best;
  }
  if (d.ward) {    // a shield is worth most on fighters that are about to be hit
    for (const m of mineOf()) { if (m.bldg || m.cl || m.y < 10) continue; let v = 0; for (const e of mineOf()) if (!e.bldg && !e.cl && e.y > 9 && !(e.sh > 0) && Math.hypot(e.x - m.x, e.y - m.y) <= d.rad) v += Math.min(1.1, d.ward / 420 * (CARDS[e.k].hide ? .4 : .8)); if (!best || v > best.v) best = { v, x: m.x, y: m.y }; }
    return best;
  }
  if (d.heal) {
    for (const m of mineOf()) { if (m.bldg) continue; let v = 0; for (const e of mineOf()) if (!e.bldg && Math.hypot(e.x - m.x, e.y - m.y) <= d.rad) v += Math.min(d.heal, e.mh - e.hp) / e.mh * CARDS[e.k].c / (CARDS[e.k].n || 1); if (!best || v > best.v) best = { v, x: m.x, y: m.y }; }
    return best;
  }
  if (d.roll) {
    for (const u of F) {
      if (u.air && !d.rollAir) continue; const [ux, uy] = ahead(u, .7), y0 = clamp(uy - 1.6, 1, 13.3); let v = 0; if (uy - y0 > d.roll * d.dur - 1) continue;
      for (const e of F) if ((d.rollAir || !e.air) && Math.abs(e.x - ux) <= d.rad && e.y > y0 && e.y < y0 + d.roll * d.dur) v += cval(e) * Math.min(1, d.dmg / e.hp);
      if (!best || v > best.v) best = { v, x: ux, y: y0 };
    }
    return best;
  }
  const pts = F.map(u => ahead(u, d.delay)).concat(S.towers.filter(t => t.team === 0 && !t.dead).map(t => [t.x, t.y]));
  for (const [px, py] of pts) {
    let v = 0; const hit = [];
    for (const u of F) { const [ux, uy] = ahead(u, d.delay); if (Math.hypot(ux - px, uy - py) <= d.rad + u.r * .5) if (!(d.gnd && u.air)) hit.push(u); }
    if (d.bolts || d.vines) hit.sort((a, b) => b.hp - a.hp).splice(d.bolts || d.vines); if (d.bind) v += hit.reduce((s, u) => s + cval(u) * .4, 0);
    for (const u of hit) v += dd ? cval(u) * Math.min(1, dd * (1 - (CARDS[u.k].armor || 0)) / u.hp) : 0;
    if (d.pull) v += hit.reduce((s, u) => s + cval(u) * .3, 0);
    if (d.stun >= 2) v += hit.reduce((s, u) => s + cval(u) * .45, 0);
    if (d.slowT) v += hit.reduce((s, u) => s + cval(u) * .35, 0);
    let tw = 0; for (const t of S.towers) if (t.team === 0 && !t.dead && Math.hypot(t.x - px, t.y - py) <= d.rad + t.r) tw = Math.max(tw, dd ? dd * (d.judge ? .1 : .35) : 0);
    v += tw / 420 * (.6 + chip);
    if (!best || v > best.v) best = { v, x: px, y: py };
  }
  return best;
}
function aiStep(dt) { if (S.emq && S.emq.length && S.t >= S.emq[0].t) { const q = S.emq.shift(); aiSay(q.e, q.a); } if (S.ais.length && S.ph === 'play') aiTaunt(dt); for (const A of S.ais) { if (S.ph !== 'play') break; S.ai = A; aiTurn(dt); } S.ai = S.ais[0]; }    // nothing left to plan once a lantern fell for good
function aiTurn(dt) {
  const A = S.ai, D = DIFF[S.df] || DIFF.normal, St = STYLES[A.st] || STYLES.beatdown, smart = S.df === 'easy' ? 0 : S.df === 'normal' ? 1 : 2;
  A.th -= dt; if (A.th > 0) return;
  A.th = D.think * (.7 + Math.random() * .6);
  const can = A.hand.map((k, i) => ({ k, i, d: CARDS[k] })).filter(c => !c.d.echo && c.d.c <= A.e);
  if (!can.length) return;
  const F = foesOf(), noise = () => (Math.random() - .5) * (smart ? D.err * 4 : 2.5);
  const spells = can.filter(c => c.d.kind === 'spell'), units = can.filter(c => c.d.kind !== 'spell');
  const full = A.e >= A.max - .4, late = S.dbl || S.ot, ahead1 = S.cr[1] > S.cr[0], behind = S.cr[1] < S.cr[0];
  // a careless move now and then on the easy levels
  if (D.err && A.e > 6 && Math.random() < D.err * .4 && units.length) { const c = units[Math.floor(Math.random() * units.length)]; return aiPlay(c, 1 + Math.random() * 16, 2 + Math.random() * 10); }
  // 1. finish a lantern a spell can put out
  for (const c of spells) if (c.d.dmg && !c.d.roll) for (const t of S.towers) if (t.team === 0 && !t.dead && t.hp <= c.d.dmg * .35 * (c.d.bolts ? 1 : 1)) return aiPlay(c, t.x, t.y);
  // 2. spells where they pay for themselves
  for (const c of spells.slice().sort((a, b) => b.d.c - a.d.c)) {
    const b = spellAim(c, F, St.chip * (full ? 1.5 : 1));
    const need = c.d.c * (c.d.heal ? .8 : smart ? 1 : 1.25) * (full ? .8 : 1);
    if (b && b.v >= need + noise() * .3) return aiPlay(c, b.x, b.y);
  }
  // 3. defend the lane under the most pressure
  const lanes = [0, 1].map(l => {
    const us = F.filter(u => (u.x < 9) === (l === 0) && (u.y < 17.2 || (CARDS[u.k].rng >= 9 && u.y < 21)));
    const lead = us.slice().sort((a, b) => a.y - b.y)[0];
    const guard = mineOf().filter(m => !m.bldg ? (m.x < 9) === (l === 0) && m.y < 16 : (m.x < 9) === (l === 0) && CARDS[m.k].dmg);
    return { l, us, lead, v: us.reduce((s, u) => s + cval(u), 0), def: guard.reduce((s, m) => s + cval(m), 0) };
  }).sort((a, b) => b.v - b.def * .8 - (a.v - a.def * .8));
  const th = lanes[0];
  if (th.lead) {
    const tw = S.towers[3 + th.l].dead ? S.towers[5] : S.towers[3 + th.l], close = th.lead.y < 13.6 || th.v >= 5.5 || CARDS[th.lead.k].rng >= 9;
    const towerCan = smart >= 1 && th.v < 1.4 && !th.us.some(u => CARDS[u.k].bt || u.mh >= 1000) && tw.hp > tw.mh * .35;
    if (close && !towerCan && th.v > th.def * .9) {
      let best = null, bs = .4;
      for (const c of units) { const s = fit(c, th.us) + noise(); if (s > bs) { bs = s; best = c; } }
      if (best) { const [x, y] = defendAt(best, th); if (aiPlay(best, x, y)) { A.defT[th.l] = S.t; return; } }
      if (th.lead.y < 11 && th.v >= 2) return;    // keep the energy to defend
    }
    if (close && th.v > th.def + 2 && A.e < 4) return;
  }
  if ((S.gl || S.eg) && goalMove(A, units, smart)) return;
  // 4. back up our own survivors on their way across
  if (smart) {
    for (const l of [0, 1]) {
      const ours = mineOf().filter(m => !m.bldg && (m.x < 9) === (l === 0) && m.y > 6 && m.y < 22).sort((a, b) => b.y - a.y);
      const v = ours.reduce((s, m) => s + cval(m), 0), lead = ours[0];
      if (!lead || v < 2.6 || A.e < 4 + St.reserve * .5) continue;
      const tank = lead.mh >= 1500;
      let best = null, bs = .5;
      for (const c of units) {
        const d = c.d; if (d.kind === 'bld' && !d.dmg) continue;
        let s = (tank ? ((d.rng || 0) >= 3 || d.air || has(c.k, 'support') || d.splash ? 2.5 : (d.n || 1) >= 3 ? 1.2 : .4) : (d.hp >= 1200 ? 2.2 : d.air ? 1.2 : .6)) - d.c * .25 + noise();
        if (d.kind === 'bld') s -= 3;
        if (s > bs) { bs = s; best = c; }
      }
      if (best && best.d.c <= A.e - St.reserve * .5) { const y = tank ? Math.min(lead.y - 1.4, 13.2) : Math.min(lead.y + .6, 13.2); if (aiPlay(best, lead.x, y)) return; }
    }
  }
  // 5. the players just spent: hit the other lane fast
  const pe = S.pl.reduce((s, p) => s + p.e, 0) / S.pl.length;
  if (smart >= 1 && pe < 3.2 && A.e >= 5.5 && !ahead1 && Math.random() < .35 + St.bridge * .5) {
    const fast = units.filter(c => c.d.bt || has(c.k, 'fast') || (c.d.spd || 0) >= 1.5).sort((a, b) => b.d.c - a.d.c)[0];
    if (fast) { const l = A.last && S.t - A.last.t < 7 ? 1 - A.last.lane : weakLane(); if (aiPlay(fast, laneX(l), 12.8)) { A.lane = l; A.pt = S.t; return; } }
  }
  // 6. push the way the style likes
  const pushAt = St.push - (late ? 2 : 0) - (behind && S.left < 70 ? 1.5 : 0) + (ahead1 ? 1.5 : 0) + (S.pl.length > 1 ? -1 : 0);
  const pump = units.find(c => c.d.pump);
  if (pump && A.e >= 8.5 && !mineOf().some(m => CARDS[m.k].pump) && !(th.lead && th.v > 1.5) && aiPlay(pump, Math.random() < .5 ? 6.2 : 11.8, 1.4)) return;
  const pushing = S.t - A.pt < 6;
  if (!(A.e >= pushAt || full || pushing)) return;
  let lane = pushing ? A.lane : weakLane();
  const wins = units.filter(c => has(c.k, 'win'));
  let c = null, x = laneX(lane), y = 12.6;
  if (pushing) {
    const lead = mineOf().filter(m => !m.bldg && (m.x < 9) === (lane === 0)).sort((a, b) => b.y - a.y)[0];
    if (!lead) return;
    c = units.filter(u => u.d.kind !== 'bld' && !u.d.bt).sort((a, b) => supportV(b, lead) - supportV(a, lead))[0];
    if (!c || c.d.c > A.e - (full ? 0 : St.reserve * .4)) return;
    x = lead.x; y = Math.min(lead.y - 1.4, 13.2);
  } else if (wins.length) {
    c = wins.sort((a, b) => b.d.c - a.d.c)[0];
    const d = c.d;
    if (baseOf(c.k) === 'catapult' || baseOf(c.k) === 'bigbow') { x = laneX(lane) + (lane === 0 ? 1.6 : -1.6); y = 12.6; }
    else if (d.any) { const tw = S.towers[lane].dead ? S.towers[2] : S.towers[lane]; x = tw.x + (tw.x < 9 ? -.4 : tw.x > 9 ? .4 : 0); y = tw.y + 2.3; }
    else if (d.spawn && d.kind === 'bld') { x = laneX(lane) + (lane === 0 ? 2.2 : -2.2); y = 10.4; }
    else if (d.spd <= .9 || d.hp >= 2500) { x = lane === 0 ? 6.4 : 11.6; if (S.R.mid && Math.random() < .5) x = lane === 0 ? 5 : 13; y = 1.6; }    // a slow giant starts behind the big lantern so support can join
    else if (Math.random() < St.bridge || has(c.k, 'fast')) { y = 12.8; }
    else y = 9.5;
    if (S.R.mid && y > 9 && d.kind !== 'bld' && Math.random() < .4) x = 8.4 + Math.random() * 1.2;
    // flyers go where the players have shown least that hits the air
    if (d.air && Object.keys(A.seen).length >= 4) { const aa = Object.keys(A.seen).filter(airOk).length / Object.keys(A.seen).length; if (aa > .55 && !full) return; }
  } else if (full) {
    c = units.slice().sort((a, b) => a.d.c - b.d.c)[0] || spells[0];
    if (!c) return;
    if (c.d.kind === 'spell') { const t = S.towers.filter(t => t.team === 0 && !t.dead).sort((a, b) => a.hp - b.hp)[0]; return aiPlay(c, t.x, t.y); }
    x = c.d.kind === 'bld' ? (lane === 0 ? 6.8 : 11.2) : 9 + (Math.random() - .5) * 3; y = c.d.kind === 'bld' ? 8.6 : 3;
  } else return;
  if (aiPlay(c, x, y)) { A.lane = lane; if (!pushing) A.pt = S.t; }
}
// flags and stars: somebody cheap goes to take what lies open
function goalMove(A, units, smart) {
  const G = S.eg && S.eg.i >= 0 && Math.random() < .6 || !S.gl ? { k: 'egg' } : S.gl; if (G.k === 'egg' && !(S.eg && S.eg.i >= 0) || G.k !== 'flag' && G.k !== 'star' && G.k !== 'egg' || (A.gm || 0) > S.t || A.e < 3) return false;
  const M = mineOf().filter(m => !m.bldg), go = units.filter(c => c.d.kind === 'unit' && c.d.dmg && (G.k !== 'star' ? c.d.c <= 5 : !c.d.bt)).sort((a, b) => a.d.c - b.d.c)[0]; if (!go) return false;
  const spot = G.k === 'egg' ? [{ x: BR[S.eg.i], y: 15 }] : G.k === 'flag' ? G.f.map((f, i) => ({ x: BR[i], y: 15, o: f[0] })).filter(f => f.o !== 1) : G.s.filter(q => q.d < 1 && q.y <= 15), free = spot.filter(q => !M.some(m => Math.hypot(m.x - q.x, m.y - q.y) < (G.k === 'star' ? 2.2 : 3.6))).sort(() => Math.random() - .5)[0]; if (!free) return false;
  A.gm = S.t + (smart ? 3 : 7); return aiPlay(go, free.x, Math.min(free.y, 13));
}
// a card that helps a lead fighter: shooters and splash behind a tank, a tank in front of a shooter
function supportV(c, lead) { const d = c.d, tank = lead.mh >= 1500; return (tank ? ((d.rng || 0) >= 3 || d.air || d.splash || has(c.k, 'support') ? 3 : 1) : (d.hp >= 1200 ? 2.5 : 1)) - d.c * .2; }
// the players' lane with the weakest lantern (a fallen one leads straight to the big lantern)
function weakLane() {
  const L = S.towers[0], R = S.towers[1];
  if (L.dead !== R.dead) return L.dead ? 0 : 1;
  return L.hp + (Math.random() - .5) * 500 < R.hp ? 0 : 1;
}

/* ------------------------------------------------------------------ colours and drawing */
const PAL = [
  { a: '#ffb547', m: '#e07a26', b: '#a4521a', c: '#ffe2a8', glow: '255,190,90' },    // player 1: amber
  { a: '#3fe0b5', m: '#1fae86', b: '#106e5c', c: '#c0fff0', glow: '63,224,181' },    // player 2: mint
  { a: '#b56cff', m: '#8a44d8', b: '#552a92', c: '#e6ccff', glow: '190,120,255' },   // the computer: violet gloom
  { a: '#ff5d7e', m: '#d8345a', b: '#8a1f3a', c: '#ffd0dc', glow: '255,93,126' },     // the second computer (two players face two): crimson
];
const cv = $('#cv'), cx = cv.getContext('2d');
const VS = 1.4;    // critters are drawn a little bigger than their bodies, so they read on a phone
let W = 360, H = 780, DPR = 1, TS = 20, OX = 0, OY = 0, bgC = null;
function E(g, x, y, rx, ry, fill, stroke = true, rot = 0) { g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) g.stroke(); }
function ln(g, x0, y0, x1, y1) { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
// a fighter centred on (0, 0), one unit = one tile, seen from the front and facing the way it goes
/* ------------------------------------------------------------------ figures
   One unit is one tile. A figure faces right; the baking adds soft light from the top left, shade below and an outline. */
const SKIN = '#f3c9a0', STEEL = '#c3ccd9', STEEL2 = '#7f8a9e', WOOD = '#8a5a33', WOOD2 = '#5e3b20', GOLD = '#ffd25e', INK = '#120e18', CREAM = '#f4e2b8', ROCK = '#8d909b';
function poly(g, pts, fill, stroke = true) { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) g.stroke(); }
function box(g, x, y, w, h, r, fill, stroke = true) { rr(g, x, y, w, h, Math.min(r, w / 2, h / 2)); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) g.stroke(); }
// weapons start at a hand (x, y) and point along wa: 0 is straight up, positive leans forward
function sword(g, x, y, wa, len, col = STEEL) { g.save(); g.translate(x, y); g.rotate(wa); poly(g, [[-.04, -.05], [.04, -.05], [.03, -len + .05], [0, -len], [-.03, -len + .05]], col); box(g, -.1, -.08, .2, .05, .02, GOLD); box(g, -.025, -.04, .05, .1, .02, WOOD2); g.restore(); }
function stick(g, x, y, a, len, w, col) { g.save(); g.translate(x, y); g.rotate(a); box(g, -w / 2, -len, w, len, w / 2, col); g.restore(); }
function spear(g, x, y, wa, len, back = .14) { g.save(); g.translate(x, y); g.rotate(wa); box(g, -.025, -len + .08, .05, len + back - .08, .02, WOOD); poly(g, [[-.06, -len + .1], [.06, -len + .1], [0, -len - .1]], STEEL); g.restore(); }
function club(g, x, y, wa, len, w) { g.save(); g.translate(x, y); g.rotate(wa); poly(g, [[-w * .3, .06], [w * .3, .06], [w * .55, -len], [-w * .55, -len]], WOOD); for (const [a, b] of [[-.5, -.7], [.4, -.85], [-.2, -.95]]) E(g, a * w * .6, b * len, w * .12, w * .12, '#c9cdd6'); g.restore(); }

// a person: o picks clothes, hair, hats and what each hand holds
function hero(g, P, s, wig, o = {}) {
  const sw = wig * .045, coat = o.coat || P.a, coat2 = o.coat2 || P.m, skin = o.skin || SKIN, bk = o.bulk || 1, hair = o.hair || '#6b3e22';
  g.save(); g.scale(s, s); g.lineWidth = .05 / s;
  const aB = o.armB == null ? .3 : o.armB, aF = o.arm == null ? -.35 : o.arm;
  const bS = [-.17 * bk, -.1], fS = [.13 * bk, -.1], hB = [bS[0] - Math.sin(aB) * .24, bS[1] + Math.cos(aB) * .24], hF = [fS[0] - Math.sin(aF) * .24, fS[1] + Math.cos(aF) * .24];
  if (o.cape) poly(g, [[-.17 * bk, -.16], [.05, -.16], [.0, .3], [-.36 * bk, .34 + sw * .3]], o.cape);
  if (o.back) o.back(g);
  if (o.holdB) o.holdB(g, hB[0], hB[1]);
  g.save(); g.translate(bS[0], bS[1]); g.rotate(aB); box(g, -.05, -.03, .1, .25, .05, coat2); E(g, 0, .24, .055, .055, skin); g.restore();
  for (const [x, d] of [[-.12, sw], [.03, -sw]]) { box(g, x * bk + d, .14, .1, .2, .03, o.pants || '#3b3150'); box(g, x * bk + d - .01, .3, .15, .1, .04, o.boots || '#4a2e1c'); }
  if (o.robe) poly(g, [[-.19 * bk, -.15], [.19 * bk, -.15], [.27 * bk, .37], [-.27 * bk, .37]], coat);
  else box(g, -.2 * bk, -.16, .4 * bk, .34, .1, coat);
  if (o.chest) o.chest(g, bk);
  if (o.belt !== false) { g.fillStyle = o.belt || '#4a2e1c'; g.fillRect(-.2 * bk + .01, .08, .4 * bk - .02, .06); g.fillStyle = GOLD; g.fillRect(.03, .08, .06, .06); }
  // head
  const hx = .03, hy = -.37;
  if (o.hairStyle === 'long' || o.hairStyle === 'pony') { if (o.hairStyle === 'long') box(g, hx - .22, hy - .06, .22, .32, .08, hair); else poly(g, [[hx - .16, hy - .1], [hx - .34, hy + .02 + sw], [hx - .3, hy + .2 + sw], [hx - .14, hy + .04]], hair); }
  if (o.hood) E(g, hx - .03, hy + .01, .25, .25, o.hood);
  E(g, hx + (o.hood ? .04 : 0), hy, o.hood ? .17 : .2, o.hood ? .18 : .2, skin);
  if (!o.hood && o.hairStyle !== 'bald') { g.fillStyle = hair; g.beginPath(); g.arc(hx, hy - .01, .205, Math.PI * .92, Math.PI * 1.9); g.quadraticCurveTo(hx + .02, hy - .1, hx - .1, hy + .06); g.closePath(); g.fill(); g.stroke(); }
  if (o.beard) poly(g, [[hx - .02, hy + .08], [hx + .21, hy + .06], [hx + .17, hy + .2], [hx + .08, hy + .27], [hx, hy + .2]], o.beard);
  if (!o.noFace) { g.fillStyle = INK; g.fillRect(hx + .04, hy - .03, .045, .08); g.fillRect(hx + .13, hy - .03, .045, .08); g.fillStyle = '#ffffff'; g.fillRect(hx + .06, hy - .03, .025, .03); g.fillRect(hx + .15, hy - .03, .025, .03); if (!o.beard) { g.fillStyle = '#ef8f86'; g.fillRect(hx + .15, hy + .07, .05, .03); } }
  if (o.mask) { g.fillStyle = o.mask; g.fillRect(hx - .04, hy + .05, .26, .1); }
  if (o.head) o.head(g, hx, hy);
  // front arm
  g.save(); g.translate(fS[0], fS[1]); g.rotate(aF); box(g, -.05, -.03, .1, .25, .05, coat2); E(g, 0, .24, .055, .055, skin); g.restore();
  if (o.hold) o.hold(g, hF[0], hF[1]);
  if (o.front) o.front(g);
  g.restore();
}
const helmet = (col, plume) => (g, x, y) => { g.fillStyle = col; g.beginPath(); g.arc(x, y - .02, .215, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); box(g, x - .22, y - .04, .44, .06, .02, STEEL2); box(g, x + .07, y - .04, .05, .16, .02, col); if (plume) poly(g, [[x - .04, y - .2], [x + .06, y - .24], [x - .06, y - .44], [x - .2, y - .36]], plume); };

// a trap card standing in its frame
function trapCard(g, c, c2, pic) {
  g.save(); g.rotate(-.08); g.lineWidth = .05; box(g, -.45, -.62, .9, 1.24, .1, c); box(g, -.45, .3, .9, .32, .1, c2, false); g.lineWidth = .03; box(g, -.35, -.48, .7, .76, .05, '#fff8e4'); box(g, -.35, .36, .7, .16, .03, '#ffe9b0', false); g.fillStyle = c2; for (const x of [-.18, -.04, .1]) g.fillRect(x, .415, .1, .05);
  for (const [x, y] of [[-.39, -.55], [.39, -.55]]) E(g, x, y, .035, .035, '#ffffff', false); g.save(); g.lineWidth = .035; g.translate(0, -.1); g.scale(1.12, 1.12); pic(g); g.restore(); g.restore();
}
// a small two-legged dinosaur, side on, facing right
function raptor(g, P, s, wig, o = {}) {
  g.save(); g.scale(s, s); g.lineWidth = .05 / s;
  const a = wig * .05, body = o.body || P.a, dark = P.m;
  box(g, -.07 + a, .06, .07, .22, .03, dark); box(g, -.1 + a, .25, .14, .05, .02, dark);
  poly(g, [[-.12, -.07], [-.44, -.17 + wig * .02], [-.62, -.15 + wig * .03], [-.42, -.08], [-.12, .08]], body);
  E(g, 0, 0, .22, .14, body);
  E(g, .05, .05, .13, .07, CREAM, false);
  g.fillStyle = dark; for (const x of [-.14, -.04, .06]) poly(g, [[x, -.13], [x + .06, -.13], [x + .02, -.04]], dark, false);
  poly(g, [[.1, -.07], [.17, -.22], [.27, -.2], [.21, -.01]], body);
  if (o.crest) poly(g, [[.17, -.31], [.05, -.42], [.13, -.33], [.04, -.36], [.18, -.27]], o.crest);
  box(g, .14, -.33, .28, .13, .05, body);
  box(g, .2, -.23, .2, .06, .02, dark);
  g.fillStyle = '#fff'; g.fillRect(.27, -.22, .03, .03); g.fillRect(.34, -.22, .03, .03);
  g.fillStyle = '#fff'; g.fillRect(.22, -.3, .06, .05); g.fillStyle = INK; g.fillRect(.25, -.3, .03, .05);
  box(g, .14, -.02, .1, .05, .02, body);
  box(g, .04 - a, .06, .08, .22, .03, body); box(g, .02 - a, .25, .15, .05, .02, body);
  g.restore();
}
// a horse with a team cloth, for the lance knight
function horse(g, P, s, wig, H = '#8a5a3a', H2 = '#5e3b24', MANE = '#3a2416') {
  g.save(); g.scale(s, s); g.lineWidth = .05 / s;
  const a = wig * .05;
  for (const x of [-.28, .16]) box(g, x + a, .06, .08, .3, .03, H2);
  poly(g, [[-.34, -.1], [-.52, .05 + wig * .02], [-.46, .2], [-.36, .02]], MANE);
  E(g, 0, 0, .38, .18, H);
  for (const x of [-.2, .24]) { box(g, x - a, .06, .08, .3, .03, H); box(g, x - a - .01, .32, .1, .05, .02, '#2a1a10'); }
  poly(g, [[.22, -.06], [.32, -.34], [.44, -.3], [.36, .02]], H);
  box(g, .34, -.42, .24, .13, .05, H); g.fillStyle = INK; g.fillRect(.42, -.39, .03, .04);
  poly(g, [[.3, -.3], [.24, -.08], [.2, -.14], [.32, -.4]], MANE);
  // cloth over the back in the team colour, with a fringe
  poly(g, [[-.32, -.16], [.24, -.16], [.3, .12], [-.36, .12]], P.a);
  g.fillStyle = P.m; for (let x = -.34; x < .28; x += .08) g.fillRect(x, .1, .05, .06);
  g.fillStyle = GOLD; g.fillRect(-.06, -.08, .1, .1);
  g.restore();
}

// a dragon sitting up, side on: bat wings behind, a cream belly in bands, horns, an arrow-tipped tail
// the woodcutter's axe, handle along the y axis
function axeFig(g, s) {
  g.save(); g.scale(s, s); box(g, -.035, -.56, .07, .8, .02, WOOD); poly(g, [[.02, -.54], [.24, -.66], [.36, -.42], [.24, -.2], [.02, -.32]], '#d8e2f0'); poly(g, [[.24, -.66], [.36, -.42], [.24, -.2], [.28, -.42]], '#ffffff', false); poly(g, [[-.02, -.5], [-.2, -.58], [-.24, -.42], [-.2, -.28], [-.02, -.36]], GOLD); box(g, -.06, -.56, .12, .26, .03, '#c8382e'); g.restore();
}
// a dragon seen from above, flying to the right
// a barrel on its side, rolling: hoops and planks move with the turn
function rollBarrel(g, w, h, t) {
  box(g, -w, -h, w * 2, h * 2, h * .5, '#a8703e'); g.strokeStyle = '#7a4e2a'; g.lineWidth = .04; for (let i = 0; i < 6; i++) { const q = Math.cos(t + i * TAU / 6); if (Math.sin(t + i * TAU / 6) > 0) ln(g, -w + .04, q * h * .9, w - .04, q * h * .9); } g.strokeStyle = INK; g.lineWidth = .05; for (const x of [-.78, -.12, .56]) box(g, x * w, -h * 1.06, w * .2, h * 2.12, .04, '#5b6274'); g.fillStyle = 'rgba(255,240,200,.35)'; g.fillRect(-w * .9, -h * .72, w * 1.8, h * .22);
}
function drakeTop(g, T, C1, C2, C3) {
  const f = .82 + .18 * Math.sin(T * 9); g.lineWidth = .05; g.strokeStyle = INK;
  for (const sg of [-1, 1]) { g.beginPath(); g.moveTo(.16, sg * .06); g.quadraticCurveTo(.2, sg * .5 * f, -.06, sg * .82 * f); g.quadraticCurveTo(-.1, sg * .58 * f, -.26, sg * .66 * f); g.quadraticCurveTo(-.22, sg * .42 * f, -.4, sg * .4 * f); g.quadraticCurveTo(-.24, sg * .2, -.2, sg * .06); g.closePath(); g.fillStyle = C2; g.fill(); g.stroke(); g.strokeStyle = C3; g.lineWidth = .03; ln(g, .08, sg * .1, -.06, sg * .74 * f); ln(g, .04, sg * .1, -.26, sg * .58 * f); g.strokeStyle = INK; g.lineWidth = .05; }
  poly(g, [[-.2, -.09], [-.72, -.02], [-.86, -.1], [-.82, .02], [-.86, .12], [-.72, .05], [-.2, .09]], C1); E(g, -.02, 0, .3, .14, C1); for (let i = 0; i < 5; i++) poly(g, [[-.26 + i * .1, -.03], [-.32 + i * .1, 0], [-.26 + i * .1, .03]], C3, false);
  poly(g, [[.22, -.09], [.44, -.13], [.66, -.06], [.66, .06], [.44, .13], [.22, .09]], C1); for (const sg of [-1, 1]) { poly(g, [[.42, sg * .1], [.22, sg * .22], [.36, sg * .07]], CREAM); E(g, .5, sg * .07, .03, .025, '#ffe95a', false); }
}
function bigDragon(g, P, s, T, atk, hitK, elder) {
  const fl = .75 + .25 * Math.sin(T * 6), M = P.m, BAND = '#c79a5e', CLAW = '#e0e3ea';
  g.save(); g.scale(s, s); g.lineWidth = .05 / s; g.strokeStyle = INK;
  const wing = (ox, oy, sc, col, bone) => {
    const el = [ox - .04 * sc, oy - .5 * sc * fl], top = [ox - .22 * sc, oy - .98 * sc * fl], tips = [[ox - .5 * sc, oy - .86 * sc * fl], [ox - .7 * sc, oy - .58 * sc * fl], [ox - .64 * sc, oy - .24 * sc * fl]];
    g.fillStyle = col; g.beginPath(); g.moveTo(ox, oy); g.lineTo(...el); g.lineTo(...top);
    let prev = top; for (const q of tips) { g.quadraticCurveTo((prev[0] + q[0]) / 2 + .1 * sc, (prev[1] + q[1]) / 2 + .1 * sc, q[0], q[1]); prev = q; }
    g.quadraticCurveTo(ox - .3 * sc, oy - .06 * sc, ox, oy); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = bone; g.lineWidth = .06 / s; for (const q of tips) ln(g, el[0], el[1], q[0], q[1]); ln(g, ox, oy, el[0], el[1]); ln(g, el[0], el[1], top[0], top[1]); g.strokeStyle = INK; g.lineWidth = .05 / s;
    g.fillStyle = CLAW; g.fillRect(top[0] - .03, top[1] - .05, .06, .06);
  };
  wing(.1, -.12, .85, P.b, M);
  wing(-.02, -.14, 1, M, P.a);
  // tail curls forward along the ground to an arrow head
  g.fillStyle = M; g.beginPath(); g.moveTo(-.12, .18); g.bezierCurveTo(-.5, .44, -.68, .22, -.6, -.04); g.lineTo(-.52, -.04); g.bezierCurveTo(-.56, .16, -.42, .3, -.08, .06); g.closePath(); g.fill(); g.stroke();
  poly(g, [[-.56, -.02], [-.7, 0], [-.58, -.26], [-.44, -.04]], CLAW);
  E(g, -.02, .04, .25, .3, M);
  E(g, .07, .06, .13, .27, CREAM);
  g.strokeStyle = BAND; g.lineWidth = .045 / s; for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(-.04, .07 + i * .09); g.quadraticCurveTo(.07, .1 + i * .09, .19, .07 + i * .09); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .05 / s;
  for (const [x, y] of [[-.21, -.18], [-.26, -.04], [-.27, .1]]) poly(g, [[x, y - .06], [x - .1, y], [x, y + .06]], P.a);
  E(g, -.1, .24, .17, .13, M); E(g, -.02, .35, .16, .05, M);
  g.fillStyle = CLAW; for (const x of [.04, .1, .16]) poly(g, [[x, .33], [x + .045, .41], [x - .02, .41]], CLAW, false);
  poly(g, [[.14, -.04], [.28, .06], [.24, .12], [.1, .04]], M); g.fillStyle = CLAW; g.fillRect(.26, .1, .05, .04);
  g.fillStyle = M; g.beginPath(); g.moveTo(-.02, -.2); g.quadraticCurveTo(.02, -.4, .16, -.46); g.lineTo(.26, -.38); g.quadraticCurveTo(.14, -.3, .14, -.12); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = CREAM; g.beginPath(); g.moveTo(.1, -.14); g.quadraticCurveTo(.12, -.3, .22, -.38); g.lineTo(.25, -.36); g.quadraticCurveTo(.16, -.28, .15, -.12); g.closePath(); g.fill();
  // the head, a little big so it reads on a phone
  g.save(); g.translate(.2, -.44); g.scale(1.3, 1.3); g.translate(-.2, .44); g.lineWidth = .04 / s;
  const jaw = hitK * .07 + .03;
  poly(g, [[.1, -.5], [.2, -.6], [.36, -.58], [.5, -.52], [.5, -.45], [.24, -.42], [.12, -.4]], M);
  poly(g, [[.22, -.42], [.46, -.42 + jaw], [.44, -.36 + jaw], [.2, -.34]], P.b);
  poly(g, [[.24, -.42], [.48, -.45], [.46, -.42 + jaw]], '#5a1020', false);
  g.fillStyle = '#fff'; for (let i = 0; i < 3; i++) { const x = .3 + i * .055; poly(g, [[x, -.45], [x + .02, -.41], [x + .04, -.45]], '#fff', false); }
  g.fillStyle = '#fff'; g.fillRect(.26, -.55, .07, .05); g.fillStyle = INK; g.fillRect(.29, -.54, .035, .04); g.fillRect(.46, -.54, .025, .02);
  for (const [x, y, l] of [[.14, -.56, .2], [.2, -.6, .16]]) poly(g, [[x, y], [x - l, y - l * .6], [x + .05, y + .03]], CREAM);
  if (elder) { poly(g, [[.18, -.36], [.2, -.22], [.25, -.35]], CLAW, false); poly(g, [[.26, -.35], [.29, -.25], [.32, -.35]], CLAW, false); }
  g.restore();
  if (atk > 0) { E(g, .62, -.42, .16, .08, 'rgba(255,140,30,.95)', false); E(g, .58, -.42, .08, .045, '#fff3b0', false); }
  g.restore();
}

const TIA = ['#a64fd0', '#74309a', '#f3c6ff', '#ffe45a'];
// a round toad, side on
function toadFig(g, P, s, wig, col = ['#6fae3c', '#4c7f2a', CREAM, '#fff6b0']) {
  g.save(); g.scale(s, s); g.lineWidth = .05 / s; const [G, G2, BE, EY] = col, h = Math.max(0, wig) * .05;
  E(g, -.2, .14 - h * .4, .16, .12, G2); box(g, -.3, .22, .2, .06, .03, G2); box(g, .08, .16, .07, .13, .03, G2); box(g, .06, .25, .16, .05, .02, G2);
  E(g, 0, -h, .3, .22, G); E(g, .08, .07 - h, .18, .11, BE, false);
  for (const [x, y, r] of [[-.16, -.1, .045], [-.05, -.15, .035], [-.2, .02, .03]]) E(g, x, y - h, r, r, P.a, false);
  for (const x of [.06, .2]) { E(g, x, -.21 - h, .075, .075, G); E(g, x + .015, -.215 - h, .045, .05, EY, false); g.fillStyle = INK; g.fillRect(x + .01, -.235 - h, .025, .045); }
  g.beginPath(); g.moveTo(.06, -.02 - h); g.quadraticCurveTo(.2, .06 - h, .3, -.04 - h); g.stroke();
  g.restore();
}
// a bronze drum lying on its side; q turns it
function drumFig(g, w, r, q) {
  const gr = g.createLinearGradient(0, -r, 0, r); gr.addColorStop(0, '#f0c070'); gr.addColorStop(.35, '#b87a34'); gr.addColorStop(1, '#5c3716');
  box(g, -w, -r, w * 2, r * 2, r * .3, null, false); g.fillStyle = gr; g.fill(); g.stroke();
  g.save(); g.clip();
  for (let i = 0; i < 5; i++) { const p = ((i / 5 + q) % 1 + 1) % 1, y = -Math.cos(p * Math.PI) * r; g.globalAlpha *= 1; g.fillStyle = i % 2 ? '#7d4c1e' : '#ffdf9a'; g.beginPath(); g.rect(-w, y - .03, w * 2, .06 * Math.sin(p * Math.PI) + .015); g.fill(); for (let x = -w + .2 + (i % 2) * .16; x < w; x += .32) { g.fillStyle = '#6b3f18'; g.beginPath(); g.ellipse(x, y + .1 * Math.sin(p * Math.PI), .06, .07 * Math.sin(p * Math.PI) + .01, 0, 0, TAU); g.fill(); } }
  g.restore();
  for (const x of [-w, w]) { E(g, x, 0, r * .3, r * 1.12, '#d89a4a'); E(g, x, 0, r * .17, r * .72, '#ffdf9a', false); E(g, x, 0, r * .08, r * .3, '#8a5220', false); }
}
function drawCritter(g, k, o, T, atk, ang) {
  const P = PAL[o], f = Math.cos(ang) < -.15 ? -1 : 1, wig = Math.sin(T * 10), hitK = atk > 0 ? Math.sin(Math.min(1, atk / .22) * Math.PI) : 0;
  g.save();
  g.lineWidth = .05; g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = INK;
  if (CARDS[k].kind !== 'bld') g.scale(f, 1);
  switch (k) {
    /* ---------------- people */
    case 'guard': hero(g, P, 1.12, wig, { armB: 2.7 - hitK * 1.7, holdB: (g, x, y) => sword(g, x, y, Math.PI - (2.7 - hitK * 1.7) + .3, .46), head: helmet(STEEL, P.a), arm: -.2,
      front: g => { E(g, .2, .04, .2, .26, WOOD2); E(g, .2, .04, .15, .21, P.a, false); g.fillStyle = P.m; g.fillRect(.18, -.17, .05, .42); g.fillRect(.06, .02, .28, .05); E(g, .205, .045, .05, .05, STEEL); } }); break;
    case 'sling': hero(g, P, .92, wig, { arm: -2.7 + hitK * 1.4, hair: '#a0602e', hood: P.m, coat2: P.b,
      hold: (g, x, y) => { g.strokeStyle = '#3a2416'; g.lineWidth = .035; const a = T * 14 + (atk > 0 ? 0 : 1); ln(g, x, y, x + Math.cos(a) * .2, y - .1 + Math.sin(a) * .2); g.strokeStyle = INK; g.lineWidth = .05; E(g, x + Math.cos(a) * .2, y - .1 + Math.sin(a) * .2, .05, .05, ROCK); } }); break;
    case 'potter': hero(g, P, 1.05, wig, { arm: -2.8 + hitK * .8, chest: g => box(g, -.12, -.06, .24, .32, .05, CREAM), head: (g, x, y) => { poly(g, [[x - .22, y - .08], [x + .22, y - .1], [x + .18, y - .2], [x - .2, y - .2]], P.b); poly(g, [[x - .2, y - .12], [x - .36, y - .02], [x - .3, y + .04]], P.b); },
      hold: (g, x, y) => { E(g, x, y - .1, .12, .11, '#9a5b32'); box(g, x - .07, y - .23, .14, .05, .02, '#5a3218'); E(g, x, y - .32 - .02 * Math.sin(T * 20), .05, .08, '#ffb347', false); E(g, x, y - .3, .025, .04, '#fff3b0', false); } }); break;
    case 'blade': hero(g, P, 1.06, wig, { coat: P.b, coat2: P.m, hair: '#1f1626', hairStyle: 'pony', armB: 2.3 - hitK * 1.4, arm: -2.2 + hitK * 1.6, pants: '#2a2236',
      head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .12, .4, .06); poly(g, [[x - .19, y - .1], [x - .38, y - .0 + wig * .03], [x - .3, y - .08]], P.a, false); },
      holdB: (g, x, y) => sword(g, x, y, Math.PI - (2.3 - hitK * 1.4) + .5, .4), hold: (g, x, y) => sword(g, x, y, Math.PI - (-2.2 + hitK * 1.6) - Math.PI * 2 + .4, .44) }); break;
    case 'giant': hero(g, P, 1.72, wig * .6, { bulk: 1.3, skin: '#dca57a', coat: '#7b5a3c', coat2: '#dca57a', hairStyle: 'bald', beard: '#7a4a26', arm: -2.6 + hitK * 2.2, pants: '#4a3a2a',
      chest: (g, b) => { poly(g, [[-.22, -.15], [-.1, -.15], [.25, .06], [.25, .13], [.15, .13]], P.a); box(g, -.32, -.2, .16, .12, .05, P.a); },
      head: (g, x, y) => { E(g, x - .02, y - .17, .07, .05, '#7a4a26'); },
      hold: (g, x, y) => club(g, x, y, Math.PI - (-2.6 + hitK * 2.2) - Math.PI * 2 + .2, .42, .13) }); break;
    case 'rider': raptor(g, P, 1.35, wig, { crest: P.b }); g.save(); g.translate(-.02, -.3); hero(g, P, .68, 0, { coat2: P.b, head: helmet(P.a, P.b), arm: -1.7 + hitK * .5, hold: (g, x, y) => spear(g, x, y, 1.55 - hitK * .3, .55, .2) }); g.restore(); break;
    case 'mage': hero(g, P, 1.02, wig, { robe: true, coat: P.m, coat2: P.b, hair: '#e8e8f0', beard: '#e8e8f0', arm: -2.6 + hitK * .5, belt: GOLD,
      chest: g => { g.fillStyle = '#bff4ff'; g.fillRect(-.03, .18, .06, .06); g.fillRect(-.12, .26, .05, .05); g.fillRect(.08, .24, .05, .05); },
      head: (g, x, y) => { poly(g, [[x - .27, y - .08], [x + .27, y - .1], [x + .08, y - .18], [x - .16, y - .62], [x - .08, y - .18]], P.b); g.fillStyle = P.a; g.fillRect(x - .22, y - .14, .42, .05); },
      hold: (g, x, y) => { stick(g, x, y + .15, .1, .7, .05, WOOD); poly(g, [[x + .07, y - .58], [x + .14, y - .46], [x + .07, y - .34], [x, y - .46]], '#9ff0ff'); if (atk > 0) E(g, x + .07, y - .46, .17, .17, 'rgba(160,235,255,.55)', false); } }); break;
    case 'hunter': hero(g, P, 1, wig, { coat: '#3f6b3a', coat2: '#2e5230', hood: P.m, arm: -1.55, back: g => { box(g, -.3, -.2, .1, .34, .03, WOOD2); g.fillStyle = '#e8d8b0'; g.fillRect(-.29, -.28, .03, .1); g.fillRect(-.24, -.3, .03, .1); },
      chest: g => { poly(g, [[-.2, -.15], [.2, -.15], [.2, -.06], [-.2, -.02]], P.a); },
      hold: (g, x, y) => { box(g, x - .05, y - .05, .36, .08, .02, WOOD); g.strokeStyle = STEEL2; g.lineWidth = .05; g.beginPath(); g.moveTo(x + .26, y - .2); g.quadraticCurveTo(x + .38, y, x + .26, y + .18); g.stroke(); g.strokeStyle = '#ddd'; g.lineWidth = .025; ln(g, x + .26, y - .2, atk > 0 ? x + .26 : x + .04, y); ln(g, atk > 0 ? x + .26 : x + .04, y, x + .26, y + .18); g.strokeStyle = INK; g.lineWidth = .05; } }); break;
    case 'healer': hero(g, P, 1, wig, { robe: true, coat: '#f3ecdc', coat2: '#dcd2bc', hair: '#c0702e', hairStyle: 'long', arm: -2.4, belt: P.a,
      back: g => { for (const [k, q] of [[.86, '#dfe6f5'], [1, '#ffffff']]) { const f = wig * .05, o = k < 1 ? .1 : -.06; g.fillStyle = q; g.beginPath(); g.moveTo(o, -.06); g.quadraticCurveTo(o - .22 * k, -.5 * k - f, o - .56 * k, -.52 * k - f); for (const [x, y] of [[-.5, -.36], [-.58, -.3], [-.46, -.17], [-.5, -.08], [-.36, .02], [-.36, .1], [-.2, .12]]) g.lineTo(o + x * k, y * k - f * .6); g.closePath(); g.fill(); g.stroke(); } },
      chest: g => { g.fillStyle = P.a; g.fillRect(-.04, -.14, .08, .5); },
      head: (g, x, y) => { g.strokeStyle = INK; g.lineWidth = .11; g.beginPath(); g.ellipse(x - .02, y - .31, .17, .055, 0, 0, TAU); g.stroke(); g.strokeStyle = '#ffd84a'; g.lineWidth = .055; g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; g.fillStyle = '#6fd36a'; g.fillRect(x - .16, y - .2, .06, .06); g.fillRect(x - .08, y - .23, .06, .06); },
      hold: (g, x, y) => { stick(g, x, y + .2, -.05, .72, .05, WOOD); E(g, x - .03, y - .52, .1, .06, '#6fd36a'); E(g, x + .06, y - .48, .08, .05, '#9ff59a'); } }); break;
    case 'assassin': hero(g, P, .95, wig, { coat: '#2b2838', coat2: '#221f2c', pants: '#1c1a24', boots: '#14121a', hood: '#2b2838', mask: P.a, skin: '#d8b08c', armB: 1.9 - hitK * 1.2, arm: -1.9 + hitK * 1.2,
      chest: g => { poly(g, [[-.2, -.15], [.2, .12], [.2, .16], [-.2, -.1]], P.a, false); },
      holdB: (g, x, y) => sword(g, x, y, 1.4, .26), hold: (g, x, y) => sword(g, x, y, 1.9 - hitK, .28) }); break;
    case 'lancer': horse(g, P, 1.2, wig); g.save(); g.translate(-.04, -.38); hero(g, P, .78, 0, { coat: STEEL, coat2: STEEL2, cape: P.b, head: helmet(STEEL, P.a), chest: g => { g.fillStyle = P.a; g.fillRect(-.2, -.15, .4, .12); }, arm: -1.6,
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(1.62 - hitK * .1); poly(g, [[-.05, .2], [.05, .2], [.02, -1.0], [-.02, -1.0]], '#e8e2d4'); g.fillStyle = P.a; for (let i = 0; i < 4; i++) g.fillRect(-.04, -.1 - i * .22, .08, .1); poly(g, [[-.04, -.98], [.04, -.98], [0, -1.12]], STEEL); poly(g, [[-.09, .1], [.09, .1], [.06, .2], [-.06, .2]], STEEL); g.restore(); } }); g.restore(); break;
    case 'sapper': hero(g, P, .88, wig, { arm: -.6, head: (g, x, y) => { g.fillStyle = '#c99a2e'; g.beginPath(); g.arc(x, y - .02, .21, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); E(g, x + .18, y - .1, .05, .05, '#fff3a0'); },
      back: g => { E(g, -.24, -.06, .2, .2, '#2a2833'); E(g, -.3, -.12, .05, .05, '#5a5868', false); g.strokeStyle = '#c9a060'; g.lineWidth = .04; ln(g, -.16, -.22, -.08, -.36); g.strokeStyle = INK; E(g, -.08, -.38 - .02 * Math.sin(T * 30), .05, .05, Math.sin(T * 30) > 0 ? '#fff36b' : '#ff9a3a', false); } }); break;
    case 'drummer': hero(g, P, 1, wig, { arm: -1.2 - Math.abs(Math.sin(T * 8)) * .7, armB: .6 - Math.abs(Math.cos(T * 8)) * .7, hair: '#3a2a20', head: (g, x, y) => { g.fillStyle = P.b; g.beginPath(); g.arc(x, y - .03, .2, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); poly(g, [[x - .1, y - .2], [x - .28, y - .5], [x - .02, y - .24]], '#fff'); },
      front: g => { box(g, -.04, -.04, .32, .3, .05, P.b); g.fillStyle = '#f4ead0'; g.fillRect(-.04, -.04, .32, .05); g.fillRect(-.04, .21, .32, .05); g.strokeStyle = GOLD; g.lineWidth = .03; for (let i = 0; i < 3; i++) ln(g, .0 + i * .1, .02, .1 + i * .1, .2); g.strokeStyle = INK; } }); break;
    case 'paladin': hero(g, P, 1.12, wig, { coat: STEEL, coat2: STEEL2, pants: STEEL2, boots: '#5a6070', cape: P.b, noFace: true, armB: 2.8 - hitK * 1.8,
      chest: g => { box(g, -.12, -.12, .24, .32, .04, P.a); g.fillStyle = GOLD; g.fillRect(-.025, -.08, .05, .22); g.fillRect(-.08, -.02, .16, .05); },
      head: (g, x, y) => { box(g, x - .21, y - .22, .43, .4, .1, STEEL); g.fillStyle = INK; g.fillRect(x + .02, y - .04, .2, .04); g.fillStyle = STEEL2; g.fillRect(x + .1, y + .04, .03, .1); poly(g, [[x - .04, y - .2], [x + .1, y - .24], [x - .06, y - .46], [x - .22, y - .34]], P.a); },
      holdB: (g, x, y) => sword(g, x, y, Math.PI - (2.8 - hitK * 1.8) + .25, .6), front: g => { box(g, .1, -.14, .22, .34, .08, STEEL); E(g, .21, .03, .07, .07, P.a); } }); break;
    case 'spears': hero(g, P, .92, wig, { arm: -.9 + hitK * .5, head: (g, x, y) => { g.fillStyle = STEEL; g.beginPath(); g.ellipse(x, y - .06, .26, .14, 0, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); box(g, x - .1, y - .24, .2, .1, .04, STEEL); },
      hold: (g, x, y) => spear(g, x, y, .55 + hitK * .5, .75, .25) }); break;
    /* ---------------- dinosaurs */
    case 'raptors': raptor(g, P, 1, wig); break;
    case 'mother': raptor(g, P, 1.75, wig * .8, { crest: P.b, body: P.m }); break;
    case 'trike': {
      g.save(); g.scale(1.05, 1.05); g.lineWidth = .05;
      const a = wig * .04;
      for (const x of [-.36, .12]) box(g, x + a, .1, .13, .28, .05, P.b);
      poly(g, [[-.48, -.04], [-.8, .08], [-.48, .14]], P.a);
      E(g, -.08, 0, .5, .3, P.a); E(g, -.05, .12, .36, .14, CREAM, false);
      for (const [x, y] of [[-.34, -.18], [-.12, -.25], [.1, -.2], [-.24, -.02], [0, -.06]]) E(g, x, y, .07, .05, P.m, false);
      for (const x of [-.22, .28]) { box(g, x - a, .12, .14, .28, .05, P.a); g.fillStyle = CREAM; g.fillRect(x - a, .36, .14, .04); }
      E(g, .42, -.14, .22, .32, P.b); for (const [x, y] of [[.32, -.32], [.36, -.05], [.4, -.38]]) E(g, x, y, .04, .04, P.a, false);
      g.strokeStyle = GOLD; g.lineWidth = .04; g.beginPath(); g.ellipse(.42, -.14, .2, .3, 0, -1.4, 1.4); g.stroke(); g.strokeStyle = INK; g.lineWidth = .05;
      box(g, .44, -.12, .34, .2, .08, P.a);
      poly(g, [[.72, -.04], [.86, .02], [.72, .08]], '#5a5f6a');
      g.fillStyle = '#fff'; g.fillRect(.56, -.1, .06, .05); g.fillStyle = INK; g.fillRect(.59, -.1, .03, .05);
      for (const [x, y, l] of [[.52, -.14, .38], [.62, -.15, .3]]) poly(g, [[x, y], [x + l, y - .14], [x + .05, y + .05]], CREAM);
      poly(g, [[.74, -.08], [.86, -.18], [.78, -.02]], CREAM);
      g.restore(); break; }
    case 'trex': {
      g.save(); g.scale(1.5, 1.5); g.lineWidth = .05 / 1.5;
      const a = wig * .03, jaw = hitK * .08 + .02;
      box(g, -.18 + a, .1, .13, .3, .05, P.b); box(g, -.2 + a, .36, .18, .06, .02, P.b);
      poly(g, [[-.18, -.1], [-.5, -.06], [-.8, .08 + wig * .03], [-.5, .06], [-.18, .14]], P.a);
      E(g, 0, 0, .3, .21, P.a); E(g, .06, .07, .19, .11, CREAM, false);
      for (const x of [-.18, -.06, .06]) poly(g, [[x, -.2], [x + .07, -.2], [x + .02, -.08]], P.m, false);
      poly(g, [[.14, -.15], [.28, -.36], [.38, -.22], [.25, -.02]], P.a);
      box(g, .2, -.5, .44, .2, .07, P.a);
      box(g, .26, -.32 + jaw, .36, .09, .04, P.m);
      g.fillStyle = '#fff'; for (let i = 0; i < 5; i++) poly(g, [[.3 + i * .065, -.31], [.33 + i * .065, -.26], [.36 + i * .065, -.31]], '#fff', false);
      g.fillStyle = '#fff'; g.fillRect(.32, -.46, .07, .06); g.fillStyle = INK; g.fillRect(.35, -.46, .04, .06); g.fillRect(.58, -.46, .03, .03);
      poly(g, [[.28, -.5], [.34, -.56], [.42, -.5]], P.m);
      box(g, .2, -.02, .12, .05, .02, P.a); box(g, .3, -.02, .03, .07, .01, CREAM);
      box(g, .02 - a, .1, .15, .3, .05, P.a); box(g, .0 - a, .36, .2, .06, .02, P.a);
      g.restore(); break; }
    case 'ankylo': {
      g.save(); g.scale(1.25, 1.25); g.lineWidth = .05 / 1.25;
      const a = wig * .03, sw = Math.sin(T * 3) * .05 - hitK * .25;
      g.strokeStyle = P.m; g.lineWidth = .09; ln(g, -.4, .04, -.66, -.02 + sw); g.strokeStyle = INK; g.lineWidth = .04;
      E(g, -.7, -.03 + sw, .13, .1, CREAM); for (const d of [-1, 1]) poly(g, [[-.7, -.03 + sw + d * .08], [-.74, -.03 + sw + d * .18], [-.66, -.03 + sw + d * .08]], CREAM, false);
      for (const x of [-.3, .14]) box(g, x + a, .08, .13, .2, .04, P.b);
      E(g, -.06, 0, .46, .24, P.m);
      g.fillStyle = P.a; g.beginPath(); g.ellipse(-.06, -.02, .44, .22, 0, Math.PI, 0); g.fill(); g.stroke();
      for (let r = 0; r < 2; r++) for (let i = 0; i < 5; i++) { const x = -.38 + i * .16 + r * .08, y = -.14 + r * .1; E(g, x, y, .05, .04, CREAM, false); }
      for (const x of [-.4, -.16, .08, .3]) poly(g, [[x - .04, -.18], [x + .04, -.18], [x, -.3]], CREAM);
      for (const x of [-.2, .24]) box(g, x - a, .1, .14, .2, .04, P.a);
      box(g, .34, -.1, .26, .18, .07, P.a); g.fillStyle = INK; g.fillRect(.47, -.06, .03, .04); poly(g, [[.36, -.1], [.32, -.2], [.42, -.1]], CREAM);
      g.restore(); break; }
    case 'ptero': {
      const fl = .55 + .45 * Math.abs(Math.sin(T * 6));
      for (const [sg, col] of [[-1, P.b], [1, P.m]]) { poly(g, [[0, -.06], [sg * .3, -.26 * fl - .1], [sg * .66, -.2 * fl], [sg * .5, -.02], [sg * .3, .02]], col); g.strokeStyle = P.a; g.lineWidth = .04; ln(g, 0, -.06, sg * .3, -.26 * fl - .1); ln(g, sg * .3, -.26 * fl - .1, sg * .66, -.2 * fl); g.strokeStyle = INK; g.lineWidth = .05; }
      E(g, 0, 0, .18, .11, P.a); E(g, .02, .04, .12, .05, CREAM, false);
      box(g, .12, -.12, .16, .11, .05, P.a); poly(g, [[.24, -.1], [.56, -.06], [.24, -.02]], GOLD); poly(g, [[.14, -.1], [-.12, -.24], [.18, -.13]], P.b);
      g.fillStyle = INK; g.fillRect(.18, -.1, .03, .03);
      if (!(atk > 0)) { E(g, 0, .2, .13, .11, ROCK); E(g, -.03, .17, .04, .03, '#c4c8d0', false); }
      break; }
    /* ---------------- flyers */
    case 'drakes': bigDragon(g, P, .55, T, atk, hitK, false); break;
    case 'dragon': bigDragon(g, P, 1, T, atk, hitK, false); break;
    case 'elder': bigDragon(g, P, 1.55, T, atk, hitK, true); break;
    case 'firebirds': {
      const fl = Math.sin(T * 14); g.scale(1.5, 1.5); g.lineWidth = .04;
      poly(g, [[-.12, 0], [-.42, -.1 + fl * .05], [-.36, .02], [-.46, .08 + fl * .05], [-.12, .06]], '#ff8a2a');
      poly(g, [[-.3, -.04], [-.4, -.04], [-.34, .02]], '#ffe27a', false);
      poly(g, [[-.04, -.04], [-.16, -.3 * fl - .1], [.12, -.06]], '#ffb02e');
      E(g, 0, 0, .15, .1, P.a); E(g, .02, .04, .1, .05, CREAM, false);
      E(g, .14, -.08, .09, .08, P.a); poly(g, [[.2, -.1], [.3, -.06], [.2, -.04]], GOLD);
      poly(g, [[.1, -.14], [.06, -.24], [.14, -.15]], '#ff5a2a', false);
      g.fillStyle = INK; g.fillRect(.15, -.1, .03, .03);
      poly(g, [[-.02, 0], [-.08, .2 * fl + .1], [.12, .02]], '#ffd23f');
      break; }
    /* ---------------- buildings */
    case 'hut': {
      g.lineWidth = .06;
      for (const x of [-.55, .45]) box(g, x, -.15, .1, .82, .03, WOOD2);
      g.strokeStyle = WOOD2; g.lineWidth = .05; ln(g, -.5, .55, .5, .05); ln(g, .5, .55, -.5, .05); g.strokeStyle = INK; g.lineWidth = .06;
      box(g, -.64, -.22, 1.28, .2, .04, WOOD);
      box(g, -.52, -.66, 1.04, .46, .05, '#a77445'); g.fillStyle = '#8a5a33'; for (let x = -.5; x < .5; x += .2) g.fillRect(x, -.64, .03, .42);
      E(g, 0, -.47, .12, .12, SKIN); g.fillStyle = INK; g.fillRect(.03, -.5, .03, .05);
      g.fillStyle = P.m; g.beginPath(); g.arc(0, -.52, .13, Math.PI, 0); g.fill();
      box(g, -.06, -.36, .38, .06, .02, WOOD2);
      poly(g, [[-.82, -.56], [0, -1.08], [.82, -.56], [.6, -.6], [-.6, -.6]], P.b);
      g.fillStyle = P.a; for (let i = 0; i < 5; i++) g.fillRect(-.6 + i * .26, -.66, .14, .08);
      box(g, -.04, -1.2, .08, .16, .02, WOOD2); poly(g, [[.04, -1.2], [.3, -1.14], [.04, -1.08]], P.a);
      break; }
    case 'nest': {
      E(g, 0, .16, .88, .46, '#6b4a2b'); E(g, 0, .06, .7, .32, '#4a3220', false);
      g.strokeStyle = '#a07a4a'; g.lineWidth = .05; for (let i = 0; i < 9; i++) { const a = i * .7; ln(g, Math.cos(a) * .78, .16 + Math.sin(a) * .36, Math.cos(a + .6) * .5, .1 + Math.sin(a + .6) * .26); }
      g.strokeStyle = INK; g.lineWidth = .05;
      for (const [x, y] of [[-.3, -.04], [.04, -.12], [.32, -.02]]) { const h = .04 * Math.abs(Math.sin(T * 3 + x * 9)); E(g, x, y - h, .15, .2, CREAM); E(g, x - .05, y - .06 - h, .045, .05, P.a, false); E(g, x + .05, y + .05 - h, .035, .04, P.a, false); }
      break; }
    case 'catapult': {
      g.lineWidth = .06;
      box(g, -.75, .05, 1.5, .2, .04, WOOD);
      for (const x of [-.5, .5]) { E(g, x, .35, .2, .2, WOOD2); E(g, x, .35, .07, .07, '#2a1a10', false); }
      poly(g, [[-.35, .08], [0, -.45], [.35, .08]], '#6b4426');
      const a = atk > 0 ? -.2 : -1.0;
      g.save(); g.translate(0, -.4); g.rotate(a); box(g, -.05, -.9, .1, .95, .03, '#a77445'); E(g, 0, -.92, .17, .1, WOOD2); if (!(atk > 0)) E(g, 0, -1.0, .12, .12, ROCK); g.restore();
      g.fillStyle = P.a; g.fillRect(-.7, .02, .25, .08); g.fillRect(.45, .02, .25, .08);
      break; }
    case 'wall': {
      g.lineWidth = .06;
      for (let i = 0; i < 5; i++) { const x = -.68 + i * .34, h = .7 + (i % 2) * .14; poly(g, [[x - .14, .32], [x + .14, .32], [x + .14, .32 - h], [x, .18 - h], [x - .14, .32 - h]], i % 2 ? '#a77445' : '#8a5a33'); }
      box(g, -.84, -.02, 1.68, .08, .03, '#c9a060'); box(g, -.84, .16, 1.68, .08, .03, '#c9a060');
      box(g, .5, -.96, .05, .5, .02, WOOD2); poly(g, [[.55, -.96], [.86, -.88], [.55, -.8]], P.a);
      break; }
    case 'cannon': {
      g.lineWidth = .06;
      box(g, -.6, .02, 1.2, .26, .05, WOOD);
      for (const x of [-.36, .36]) { E(g, x, .3, .17, .17, WOOD2); E(g, x, .3, .06, .06, '#2a1a10', false); }
      g.save(); g.translate(-.05, -.1); g.rotate(-.35 + (atk > 0 ? .12 : 0)); box(g, -.24, -.17, .78, .32, .14, '#3a3c48'); box(g, .46, -.2, .1, .38, .04, '#2a2c36'); g.fillStyle = '#5c6070'; g.fillRect(-.16, -.15, .6, .06); g.restore();
      if (atk > 0) E(g, .62, -.32, .18, .14, 'rgba(255,230,160,.9)', false);
      box(g, -.62, -.42, .05, .46, .02, WOOD2); poly(g, [[-.57, -.42], [-.28, -.35], [-.57, -.27]], P.a);
      break; }
    /* ---------------- newer fighters */
    case 'pouncer': {    // a sabertooth cat, low and long
      g.save(); g.scale(1.1, 1.1); g.lineWidth = .05 / 1.1;
      const a = wig * .05, FUR = '#e3a24f', FUR2 = '#b9772f';
      for (const x of [-.32, .16]) box(g, x + a, .02, .1, .26, .04, FUR2);
      g.fillStyle = FUR; g.beginPath(); g.moveTo(-.4, -.06); g.quadraticCurveTo(-.68, -.18 + wig * .05, -.62, -.38); g.lineTo(-.55, -.37); g.quadraticCurveTo(-.58, -.18, -.38, .04); g.closePath(); g.fill(); g.stroke();
      E(g, -.08, 0, .4, .2, FUR); E(g, -.04, .08, .28, .1, CREAM, false);
      for (const x of [-.34, -.2, -.06, .08]) poly(g, [[x, -.19], [x + .06, -.19], [x + .02, -.05]], '#8a5220', false);
      for (const x of [-.22, .24]) { box(g, x - a, .04, .11, .26, .04, FUR); box(g, x - a - .01, .26, .14, .05, .02, '#f2e2c4'); }
      poly(g, [[.14, -.24], [.26, -.2], [.22, .0], [.1, -.04]], P.a);
      poly(g, [[.24, -.26], [.27, -.4], [.34, -.27]], FUR); poly(g, [[.38, -.28], [.44, -.4], [.47, -.25]], FUR);
      E(g, .37, -.13, .2, .17, FUR); E(g, .48, -.06, .12, .08, CREAM);
      poly(g, [[.43, 0], [.46, .2 + hitK * .05], [.49, 0]], '#fff'); poly(g, [[.51, -.01], [.54, .16 + hitK * .05], [.57, -.02]], '#fff');
      E(g, .59, -.1, .04, .03, INK, false);
      E(g, .43, -.17, .05, .05, '#fff', false); E(g, .445, -.17, .028, .034, INK, false);
      g.restore(); break; }
    case 'bats': {
      const fl = Math.sin(T * 16); g.scale(1.2, 1.2); g.lineWidth = .04;
      for (const sg of [-1, 1]) { const tip = -.18 - fl * .14; g.fillStyle = sg < 0 ? P.b : P.m; g.beginPath(); g.moveTo(0, -.04); g.lineTo(sg * .2, tip - .04); g.lineTo(sg * .44, tip + .04); g.quadraticCurveTo(sg * .36, .02, sg * .3, .07); g.quadraticCurveTo(sg * .22, -.01, sg * .15, .07); g.quadraticCurveTo(sg * .08, .0, 0, .06); g.closePath(); g.fill(); g.stroke(); }
      E(g, 0, .02, .13, .14, '#3a2c44');
      poly(g, [[-.09, -.06], [-.11, -.22], [-.02, -.1]], '#3a2c44'); poly(g, [[.09, -.06], [.11, -.22], [.02, -.1]], '#3a2c44');
      E(g, -.045, -.01, .035, .035, '#ff4a5a', false); E(g, .045, -.01, .035, .035, '#ff4a5a', false);
      poly(g, [[-.035, .07], [-.02, .13], [-.005, .07]], '#fff', false); poly(g, [[.005, .07], [.02, .13], [.035, .07]], '#fff', false);
      break; }
    case 'shaman': hero(g, P, 1.02, wig, { robe: true, coat: '#3a4f7a', coat2: '#2b3a5c', hair: '#2a1e18', hairStyle: 'long', skin: '#d9a77c', arm: -2.5 + hitK * .6, belt: P.a,
      chest: g => { poly(g, [[-.14, -.14], [0, .02], [.14, -.14]], P.a); for (const x of [-.1, 0, .1]) E(g, x, -.1 + Math.abs(x) * -.3, .03, .03, '#7fe0ff', false); },
      head: (g, x, y) => { for (let i = 0; i < 5; i++) { const a = -2.3 + i * .38; poly(g, [[x + Math.cos(a) * .16, y - .1 + Math.sin(a) * .1], [x + Math.cos(a) * .4, y - .08 + Math.sin(a) * .36], [x + Math.cos(a + .2) * .2, y - .1 + Math.sin(a + .2) * .12]], i % 2 ? P.a : '#f4f0e6'); } box(g, x - .21, y - .16, .42, .08, .03, P.b); },
      hold: (g, x, y) => { stick(g, x, y + .15, .08, .72, .05, WOOD2); E(g, x + .06, y - .5, .11, .11, '#9fe8ff'); g.strokeStyle = '#ffffff'; g.lineWidth = .03; ln(g, x + .02, y - .57, x + .09, y - .5); ln(g, x + .09, y - .5, x + .03, y - .45); g.strokeStyle = INK; g.lineWidth = .05; if (atk > 0) E(g, x + .06, y - .5, .22, .22, 'rgba(160,230,255,.5)', false); } }); break;
    case 'turtle': {
      g.save(); g.scale(1.1, 1.1); g.lineWidth = .05 / 1.1;
      const a = wig * .04, SK = '#8ccf6a', SK2 = '#5e9e48';
      for (const x of [-.4, .16]) box(g, x + a, .02, .15, .22, .06, SK2);
      poly(g, [[-.52, .0], [-.68, .08], [-.52, .12]], SK);
      g.fillStyle = '#7a5a34'; g.beginPath(); g.ellipse(-.08, .04, .56, .4, 0, Math.PI, 0); g.closePath(); g.fill(); g.stroke();
      for (const [x, y] of [[-.34, -.12], [-.08, -.2], [.18, -.12], [-.22, -.0], [.06, -.02]]) E(g, x, y, .1, .07, '#a07a48');
      box(g, -.64, -.02, 1.12, .1, .04, P.a);
      box(g, -.3, -.62, .44, .32, .09, '#a8703e'); g.fillStyle = '#4a3a2a'; g.fillRect(-.3, -.56, .44, .045); g.fillRect(-.3, -.4, .44, .045);
      g.strokeStyle = '#d0a868'; g.lineWidth = .035; ln(g, -.08, -.62, -.02, -.76); g.strokeStyle = INK; g.lineWidth = .05 / 1.1;
      E(g, -.01, -.79, .05, .05, Math.sin(T * 30) > 0 ? '#fff36b' : '#ff9a3a', false);
      for (const x of [-.24, .3]) box(g, x - a, .04, .16, .22, .06, SK);
      E(g, .58, -.06, .18, .15, SK); E(g, .63, -.11, .05, .05, '#fff', false); E(g, .645, -.11, .028, .034, INK, false);
      g.strokeStyle = SK2; g.lineWidth = .03; ln(g, .66, .0, .74, -.02); g.strokeStyle = INK;
      g.restore(); break; }
    case 'balloon': {
      const sw = Math.sin(T * 3) * .04; g.lineWidth = .05; g.save(); g.translate(sw, 0);
      g.strokeStyle = '#5e3b20'; g.lineWidth = .03; ln(g, -.22, -.24, -.16, .02); ln(g, .22, -.24, .16, .02); ln(g, 0, -.24, 0, .02); g.strokeStyle = INK; g.lineWidth = .05;
      g.fillStyle = P.a; g.beginPath(); g.moveTo(-.2, -.22); g.bezierCurveTo(-.8, -.52, -.68, -1.38, 0, -1.38); g.bezierCurveTo(.68, -1.38, .8, -.52, .2, -.22); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = P.m; g.beginPath(); g.moveTo(-.09, -.23); g.bezierCurveTo(-.36, -.52, -.3, -1.32, 0, -1.38); g.bezierCurveTo(.3, -1.32, .36, -.52, .09, -.23); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = P.c; g.beginPath(); g.moveTo(-.02, -.23); g.bezierCurveTo(-.08, -.6, -.06, -1.3, 0, -1.38); g.bezierCurveTo(.06, -1.3, .08, -.6, .02, -.23); g.closePath(); g.fill();
      box(g, -.22, -.3, .44, .1, .04, GOLD);
      box(g, -.21, .0, .42, .26, .06, WOOD); g.strokeStyle = WOOD2; g.lineWidth = .03; for (const x of [-.1, 0, .1]) ln(g, x, .03, x, .23); g.strokeStyle = INK; g.lineWidth = .05;
      if (!(atk > 0)) { E(g, 0, .44, .13, .13, '#2a2833'); E(g, -.04, .4, .04, .03, '#5a5868', false); E(g, .1, .32, .04, .04, Math.sin(T * 30) > 0 ? '#fff36b' : '#ff9a3a', false); }
      g.restore(); break; }
    case 'golem': case 'pebble': case 'stoneguard': {
      const sc = k === 'golem' ? 1.75 : k === 'stoneguard' ? 1.2 : .95, R = '#8d8a96', R2 = '#6a6774', R3 = '#aaa7b3'; g.save(); g.scale(sc, sc); g.lineWidth = .05 / sc;
      const a = wig * .04, armA = -hitK * 1.1;
      for (const x of [-.22, .04]) box(g, x + a, .08, .16, .28, .06, R2);
      g.save(); g.translate(-.27, -.16); g.rotate(.3); E(g, 0, .14, .1, .16, R2); E(g, 0, .33, .13, .1, R2); g.restore();
      E(g, -.02, -.06, .33, .3, R);
      g.strokeStyle = P.a; g.lineWidth = .035; ln(g, -.1, -.24, -.02, -.08); ln(g, -.02, -.08, -.08, .08); ln(g, -.02, -.08, .1, -.02); g.strokeStyle = INK; g.lineWidth = .05 / sc;
      E(g, -.17, -.26, .1, .05, '#6fae5a', false); E(g, .12, .12, .07, .04, '#6fae5a', false);
      E(g, .1, -.42, .17, .14, R3); E(g, .14, -.44, .04, .028, P.c, false); E(g, .22, -.44, .035, .028, P.c, false);
      for (const x of [-.14, .12]) box(g, x - a, .1, .17, .28, .06, R);
      g.save(); g.translate(.24, -.16); g.rotate(armA - .2); E(g, 0, .16, .11, .17, R); E(g, .02, .37, .15, .12, R3); g.restore();
      g.restore(); break; }
    case 'mole': {
      g.save(); g.scale(1.05, 1.05); g.lineWidth = .05 / 1.05;
      const a = wig * .04, F = '#7a5a4a';
      for (const x of [-.16, .06]) box(g, x + a, .18, .13, .1, .04, '#f0c8b0');
      E(g, 0, 0, .3, .28, F); E(g, .06, .07, .18, .17, '#a8806a', false);
      E(g, .29, -.02, .11, .075, F); E(g, .4, -.02, .055, .045, '#ff9ab0');
      E(g, .22, -.11, .028, .022, INK, false);
      g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(.06, -.2, .22, Math.PI * 1.02, -.06); g.closePath(); g.fill(); g.stroke();
      box(g, -.17, -.23, .5, .06, .03, '#e0b020'); box(g, -.06, -.36, .2, .05, .02, P.a); E(g, .27, -.31, .055, .055, '#fff7c0');
      g.save(); g.translate(.26, .1); g.rotate(.55 - hitK * 1.3); box(g, -.025, -.52, .05, .58, .02, WOOD); poly(g, [[-.24, -.46], [0, -.58], [.24, -.46], [0, -.52]], STEEL); g.restore();
      E(g, .24, .12, .08, .06, '#f0c8b0');
      g.restore(); break; }
    case 'geckos': {
      g.save(); g.scale(.95, .95); g.lineWidth = .045;
      const a = wig * .05, GK = '#7ee06a', GK2 = '#4fae4a';
      g.strokeStyle = GK2; g.lineWidth = .08; g.beginPath(); g.moveTo(-.12, .02); g.quadraticCurveTo(-.38, .1, -.34, -.1 + wig * .03); g.stroke(); g.strokeStyle = INK; g.lineWidth = .045;
      for (const [x, d] of [[-.08, 1], [.1, -1]]) { box(g, x + a * d, .02, .05, .13, .02, GK2); box(g, x - a * d - .02, -.12, .05, .1, .02, GK2); }
      E(g, 0, 0, .17, .09, GK); E(g, -.04, -.03, .03, .02, P.a, false); E(g, .06, -.04, .025, .02, P.a, false);
      E(g, .18, -.04, .09, .075, GK); E(g, .2, -.08, .045, .045, '#ffe27a'); E(g, .21, -.08, .02, .035, INK, false);
      g.restore(); break; }
    case 'forge': {
      g.lineWidth = .06; const hot = atk > 0 ? 1 : .6 + .2 * Math.sin(T * 8);
      E(g, -.05, -1.36 - .04 * Math.sin(T * 5), .15, .11, 'rgba(130,120,130,.55)', false); E(g, .03, -1.56 - .05 * Math.sin(T * 4), .11, .08, 'rgba(130,120,130,.35)', false);
      box(g, -.2, -1.12, .3, .58, .04, '#5d5560'); box(g, -.26, -1.18, .42, .12, .04, '#4a434e');
      g.fillStyle = '#7a6f78'; g.beginPath(); g.moveTo(-.74, .4); g.lineTo(-.62, -.4); g.quadraticCurveTo(0, -.84, .62, -.4); g.lineTo(.74, .4); g.closePath(); g.fill(); g.stroke();
      for (let r = 0; r < 3; r++) for (let i = 0; i < 4; i++) { const x = -.56 + i * .3 + (r & 1) * .14, y = -.3 + r * .24; if (Math.abs(x + .08) < .34 && y > -.1) continue; box(g, x, y, .24, .16, .05, r % 2 ? '#8c8290' : '#6d636f', false); }
      box(g, -.66, -.22, 1.32, .08, .03, P.a);
      g.fillStyle = `rgb(255,${Math.round(110 + 70 * hot)},40)`; g.beginPath(); g.moveTo(-.27, .4); g.lineTo(-.27, .02); g.arc(0, .02, .27, Math.PI, 0); g.lineTo(.27, .4); g.closePath(); g.fill(); g.stroke();
      E(g, 0, .2, .1 + .08 * hot, .08 + .08 * hot, '#fff3b0', false);
      box(g, -.86, .36, 1.72, .18, .06, '#4a434e');
      box(g, .52, -.98, .05, .52, .02, WOOD2); poly(g, [[.57, -.98], [.88, -.9], [.57, -.82]], P.a);
      break; }
    case 'arrows': { for (const [x, y] of [[-.28, -.05], [0, .08], [.28, -.12], [-.12, -.36], [.16, -.4]]) { g.save(); g.translate(x, y); g.rotate(.35); box(g, -.025, -.32, .05, .5, .02, WOOD); poly(g, [[-.08, .16], [.08, .16], [0, .32]], STEEL); poly(g, [[-.08, -.36], [0, -.26], [.08, -.36], [0, -.42]], '#f0e8d8'); g.restore(); } break; }
    case 'mud': { E(g, 0, .14, .58, .28, '#5a3c22'); E(g, -.04, .1, .48, .2, '#7a5532', false); for (const [x, y, r] of [[-.22, .06, .08], [.14, .16, .06], [.28, .02, .045]]) { E(g, x, y, r, r * .8, '#9a7044'); E(g, x - r * .3, y - r * .3, r * .3, r * .2, '#c8a070', false); } E(g, -.08, -.2, .11, .09, '#7a5532'); E(g, .1, -.36, .06, .05, '#7a5532'); break; }
    case 'rage': {
      g.save(); g.rotate(-.35); g.fillStyle = CREAM; g.beginPath(); g.moveTo(-.44, .04); g.quadraticCurveTo(-.1, .16, .28, -.1); g.lineTo(.36, .16); g.quadraticCurveTo(-.06, .3, -.46, .14); g.closePath(); g.fill(); g.stroke();
      for (const x of [-.24, .02]) poly(g, [[x, .06 + x * -.2], [x + .08, .04 + x * -.3], [x + .1, .24 + x * -.2], [x + .02, .24 + x * -.1]], P.a);
      E(g, .32, .03, .07, .14, '#c89a5a'); g.restore();
      g.strokeStyle = '#ff8a2a'; g.lineWidth = .07; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(.26, -.2, .2 + i * .14, -1.2, .1); g.stroke(); }
      break; }
    /* ---------------- summoners and what they call up */
    case 'witch': hero(g, P, 1.05, wig, { robe: true, coat: '#4a2d63', coat2: '#36204a', hair: '#7fd68a', hairStyle: 'long', skin: '#e6c6b0', arm: -2.4 + hitK * .7, belt: P.a,
      chest: g => { E(g, 0, -.04, .05, .05, P.a, false); poly(g, [[-.06, .2], [0, .32], [.06, .2]], '#9a6cd0', false); },
      head: (g, x, y) => { poly(g, [[x - .3, y - .08], [x + .3, y - .1], [x + .12, y - .2], [x - .14, y - .74], [x - .22, y - .52], [x - .1, y - .2]], '#2a1a3a'); box(g, x - .2, y - .2, .38, .07, .03, P.a); E(g, x - .01, y - .165, .03, .03, GOLD, false); },
      hold: (g, x, y) => { stick(g, x, y + .16, .12, .74, .05, '#3a2a20'); E(g, x + .08, y - .5, .1, .09, '#efeee6'); E(g, x + .05, y - .51, .022, .025, INK, false); E(g, x + .11, y - .51, .022, .025, INK, false); E(g, x + .08, y - .5, .2, .2, `rgba(${P.glow},${atk > 0 ? .55 : .25})`, false); } }); break;
    case 'herder': hero(g, P, 1.02, wig, { coat: '#5b8a3a', coat2: '#456c2c', hair: '#6b3e22', arm: -1.9 + hitK * .9, beard: '#6b3e22',
      chest: g => { poly(g, [[-.2, -.15], [.2, -.15], [.18, -.05], [-.18, -.05]], P.a); },
      head: (g, x, y) => { E(g, x, y - .12, .32, .07, '#e2c26a'); E(g, x, y - .17, .17, .11, '#e2c26a'); box(g, x - .17, y - .16, .34, .05, .02, P.a); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.2); box(g, -.025, -.62, .05, .8, .02, WOOD); g.strokeStyle = WOOD; g.lineWidth = .05; g.beginPath(); g.arc(.1, -.62, .1, Math.PI, Math.PI * 2.1); g.stroke(); g.strokeStyle = INK; g.restore(); } }); break;
    case 'skel': hero(g, P, .9, wig, { skin: '#efeee6', coat: '#d6d3c6', coat2: '#efeee6', pants: '#d6d3c6', boots: '#bcb8a8', hairStyle: 'bald', noFace: true, belt: P.a, arm: -2.2 + hitK * 1.6,
      chest: g => { g.strokeStyle = '#8f8a78'; g.lineWidth = .025; for (const y of [-.1, -.03, .04]) ln(g, -.12, y, .12, y); ln(g, 0, -.14, 0, .08); g.strokeStyle = INK; },
      head: (g, x, y) => { E(g, x + .07, y - .02, .055, .06, '#2a2230', false); E(g, x + .17, y - .02, .05, .06, '#2a2230', false); E(g, x + .08, y - .02, .02, .02, P.a, false); E(g, x + .18, y - .02, .02, .02, P.a, false); g.fillStyle = '#2a2230'; for (let i = 0; i < 3; i++) g.fillRect(x + .07 + i * .045, y + .09, .025, .05); },
      hold: (g, x, y) => sword(g, x, y, Math.PI - (-2.2 + hitK * 1.6) - Math.PI * 2 + .3, .36, '#b8bcc6') }); break;
    case 'recruit': hero(g, P, .98, wig, { coat: '#9a7048', coat2: '#7a5434', hair: '#3a2a20', arm: -2.5 + hitK * 2, chest: g => { poly(g, [[-.2, -.15], [-.06, -.15], [.2, .1], [.2, .16]], P.a, false); },
      head: (g, x, y) => { g.fillStyle = '#6b4426'; g.beginPath(); g.arc(x, y - .03, .21, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); box(g, x - .03, y - .07, .3, .05, .02, '#6b4426'); },
      hold: (g, x, y) => club(g, x, y, Math.PI - (-2.5 + hitK * 2) - Math.PI * 2 + .2, .38, .1) }); break;
    case 'imp': {
      const fl = Math.sin(T * 18); g.scale(1.25, 1.25); g.lineWidth = .04;
      for (const sg of [-1, 1]) poly(g, [[sg * .06, -.08], [sg * .3, -.24 - fl * .1], [sg * .34, -.04], [sg * .22, .0], [sg * .14, .04]], P.b);
      g.strokeStyle = '#a8282e'; g.lineWidth = .04; g.beginPath(); g.moveTo(-.06, .12); g.quadraticCurveTo(-.24, .24, -.2, .02); g.stroke(); g.strokeStyle = INK; poly(g, [[-.22, .0], [-.16, -.04], [-.18, .06]], '#a8282e', false);
      E(g, 0, .06, .12, .13, '#d8383e'); E(g, .02, -.1, .12, .1, '#e04a4e');
      poly(g, [[-.07, -.17], [-.11, -.3], [-.02, -.19]], '#f0e0c0'); poly(g, [[.08, -.18], [.13, -.3], [.12, -.16]], '#f0e0c0');
      E(g, .05, -.11, .03, .03, '#fff36b', false); E(g, .11, -.11, .025, .03, '#fff36b', false);
      box(g, -.1, .02, .2, .05, .02, P.a, false);
      break; }
    case 'wasp': {
      const fl = Math.sin(T * 30); g.scale(1.2, 1.2); g.lineWidth = .035;
      E(g, -.02, -.12 - fl * .03, .1, .06, 'rgba(220,240,255,.8)', true, -.4); E(g, .06, -.12 + fl * .03, .09, .05, 'rgba(220,240,255,.8)', true, .4);
      E(g, -.1, .02, .12, .08, '#ffd23f'); g.fillStyle = '#2a2230'; g.fillRect(-.14, -.05, .03, .14); g.fillRect(-.07, -.05, .03, .14);
      poly(g, [[-.22, .02], [-.3, .04], [-.22, .06]], '#2a2230', false);
      E(g, .06, 0, .07, .06, P.a); E(g, .14, -.02, .06, .055, '#2a2230'); E(g, .16, -.035, .02, .02, '#fff', false);
      break; }
    case 'batcave': case 'tigerden': {
      const tiger = k === 'tigerden', glow = .5 + .5 * Math.sin(T * 3 + (tiger ? 1 : 0)); g.lineWidth = .06;
      E(g, 0, .08, .86, .54, tiger ? '#7a6a52' : '#5e5b68'); E(g, -.12, -.14, .64, .46, tiger ? '#9a8a6a' : '#76737f'); E(g, .36, -.3, .28, .22, tiger ? '#8a7a5e' : '#6a6774');
      g.fillStyle = '#140c18'; g.beginPath(); g.ellipse(0, .2, .4, .32, 0, Math.PI, 0); g.lineTo(.4, .44); g.lineTo(-.4, .44); g.closePath(); g.fill(); g.stroke();
      if (tiger) {
        E(g, -.12, .14, .07, .05, `rgba(255,220,80,${.6 + glow * .4})`, false); E(g, .12, .14, .07, .05, `rgba(255,220,80,${.6 + glow * .4})`, false);
        box(g, -.34, -.66, .68, .3, .06, '#e08a2a'); g.fillStyle = '#2a1a10'; for (const x of [-.22, -.04, .14]) g.fillRect(x, -.64, .06, .26);
        for (const x of [-.24, .24]) poly(g, [[x - .06, .02], [x + .06, .02], [x, .16]], CREAM, false);
      } else {
        for (let i = 0; i < 3; i++) { const a = T * 2.4 + i * 2.1, x = Math.cos(a) * .5, y = -.56 + Math.sin(a * 1.4) * .14, f = Math.sin(T * 18 + i) * .06;
          poly(g, [[x, y], [x - .16, y - .06 - f], [x - .1, y + .04], [x, y + .02], [x + .1, y + .04], [x + .16, y - .06 - f]], '#3a2a4a'); E(g, x, y, .04, .04, '#3a2a4a', false); }
        E(g, -.1, .14, .05, .04, `rgba(255,80,120,${.5 + glow * .5})`, false); E(g, .1, .14, .05, .04, `rgba(255,80,120,${.5 + glow * .5})`, false);
      }
      box(g, -.92, .4, 1.84, .14, .05, '#4a4752');
      break; }
    case 'knighthall': {
      g.lineWidth = .06;
      box(g, -.84, -.4, 1.68, .82, .06, '#9a9caa'); g.fillStyle = '#86889a'; for (const [x, y] of [[-.76, -.3], [-.4, -.14], [.26, -.32], [.5, -.04], [-.7, .12], [.06, .16]]) g.fillRect(x, y, .22, .1);
      for (const x of [-.9, .62]) { box(g, x, -.86, .28, 1.28, .05, '#8a8c98'); for (let i = 0; i < 3; i++) g.fillRect(x + i * .1, -.96, .06, .1); poly(g, [[x - .02, -.86], [x + .14, -1.14], [x + .3, -.86]], P.b); }
      g.fillStyle = '#1a1420'; g.beginPath(); g.moveTo(-.26, .42); g.lineTo(-.26, .0); g.arc(0, 0, .26, Math.PI, 0); g.lineTo(.26, .42); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#6b4426'; for (const x of [-.2, -.08, .04, .16]) g.fillRect(x, -.02, .06, .44);
      poly(g, [[-.2, -.7], [.2, -.7], [.2, -.46], [0, -.3], [-.2, -.46]], P.a); g.strokeStyle = GOLD; g.lineWidth = .04; ln(g, 0, -.66, 0, -.38); ln(g, -.12, -.56, .12, -.56); g.strokeStyle = INK; g.lineWidth = .06;
      box(g, -1, .4, 2, .14, .05, '#6c6e7a');
      break; }
    case 'general': hero(g, P, 1.22, wig, { bulk: 1.12, coat: STEEL, coat2: STEEL2, pants: '#4a4e5e', boots: '#2e303a', cape: P.b, arm: -2.6 + hitK * 2, beard: '#7a5a3a',
      chest: g => { box(g, -.15, -.12, .3, .24, .06, '#9aa2b2'); E(g, 0, -.01, .06, .06, P.a); box(g, -.3, -.2, .16, .12, .05, GOLD); box(g, .14, -.2, .16, .12, .05, GOLD); },
      head: (g, x, y) => { g.fillStyle = STEEL; g.beginPath(); g.arc(x, y - .02, .22, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); box(g, x - .23, y - .05, .46, .06, .02, GOLD); poly(g, [[x - .04, y - .22], [x - .28, y - .5 + wig * .03], [x + .02, y - .34], [x + .14, y - .5], [x + .06, y - .22]], P.a); },
      hold: (g, x, y) => sword(g, x, y, Math.PI - (-2.6 + hitK * 2) - Math.PI * 2 + .3, .52, '#e0e6f0'),
      back: g => { box(g, -.36, -.9, .05, 1.1, .02, WOOD2); poly(g, [[-.31, -.88], [.02, -.8], [-.08, -.66], [.02, -.52], [-.31, -.56]], P.a); } }); break;
    case 'brachio': {
      g.save(); g.scale(1.15, 1.15); g.lineWidth = .05 / 1.15; const a = wig * .04, B1 = '#6fa86a', B2 = '#4f8a4c';
      for (const x of [-.42, .12]) box(g, x + a, .04, .14, .34, .06, B2);
      poly(g, [[-.5, -.1], [-.92, .02 + wig * .03], [-.5, .1]], B1);
      E(g, -.12, -.04, .52, .3, B1); E(g, -.08, .08, .36, .12, '#b8d8a0', false);
      g.strokeStyle = B1; g.lineWidth = .2; g.beginPath(); g.moveTo(.28, -.12); g.quadraticCurveTo(.5, -.5, .46, -.9); g.stroke(); g.strokeStyle = INK; g.lineWidth = .05 / 1.15;
      E(g, .54, -.96, .17, .1, B1); g.fillStyle = '#fff'; g.fillRect(.58, -1, .04, .04); g.fillStyle = INK; g.fillRect(.6, -.99, .02, .03);
      for (const x of [-.3, .22]) box(g, x - a, .06, .14, .34, .06, B1);
      box(g, -.4, -.36, .5, .14, .05, P.a); box(g, -.42, -.24, .54, .06, .02, GOLD);
      for (const x of [-.3, -.04]) { g.save(); g.translate(x, -.5); g.scale(.42, .42); hero(g, P, 1, 0, { arm: -2.5 + hitK * 1.2, hair: '#a0643a', head: helmet('#8a5a33', P.a) }); g.restore(); }
      g.restore(); break; }
    case 'impstorm': {
      for (let i = 0; i < 3; i++) { g.strokeStyle = [P.a, '#b56cff', '#ff6a6a'][i]; g.lineWidth = .08; g.beginPath(); for (let s2 = 0; s2 < 5.5; s2 += .25) { const r = .05 + s2 * .09, an = s2 * 1.4 + T * 4 + i * 2.1, x = Math.cos(an) * r, y = -.05 + Math.sin(an) * r * .8; s2 ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
      g.strokeStyle = INK; g.lineWidth = .05;
      for (const [x, y, s] of [[-.42, -.42, .7], [.44, -.3, .6], [0, .36, .75]]) { g.save(); g.translate(x, y); g.scale(s, s); E(g, 0, .04, .16, .17, '#d8383e'); E(g, .02, -.14, .14, .12, '#e04a4e'); poly(g, [[-.08, -.22], [-.13, -.36], [-.02, -.24]], '#f0e0c0'); poly(g, [[.09, -.23], [.15, -.36], [.14, -.21]], '#f0e0c0'); E(g, .06, -.15, .035, .035, '#fff36b', false); for (const sg of [-1, 1]) poly(g, [[sg * .1, -.06], [sg * .36, -.24], [sg * .3, .02]], '#a8282e'); g.restore(); }
      break; }
    case 'lair': {
      g.lineWidth = .06; const glow = .5 + .5 * Math.sin(T * 3);
      E(g, 0, .1, .9, .55, '#6a6774'); E(g, -.1, -.12, .7, .5, '#8d8a96'); E(g, .4, -.28, .32, .26, '#7c7986');
      for (const [x, y] of [[-.6, -.1], [.62, .1], [-.3, -.48], [.2, -.5]]) E(g, x, y, .1, .07, '#5e5b68', false);
      g.fillStyle = '#140c18'; g.beginPath(); g.ellipse(0, .2, .42, .34, 0, Math.PI, 0); g.lineTo(.42, .44); g.lineTo(-.42, .44); g.closePath(); g.fill(); g.stroke();
      E(g, -.13, .12, .07, .045, `rgba(255,${120 + glow * 80},40,${.6 + glow * .4})`, false); E(g, .13, .12, .07, .045, `rgba(255,${120 + glow * 80},40,${.6 + glow * .4})`, false);
      for (const x of [-.3, -.1, .1, .3]) poly(g, [[x - .05, -.12], [x + .05, -.12], [x, .0]], CREAM, false);
      poly(g, [[-.3, -.58], [-.2, -.86], [-.1, -.56]], P.a); poly(g, [[.14, -.6], [.26, -.9], [.34, -.56]], P.a);
      box(g, -.96, .42, 1.92, .14, .05, '#4a4752');
      break; }
    case 'slingtower': {
      g.lineWidth = .06;
      for (const x of [-.48, .4]) { g.save(); g.translate(x + .04, .4); g.rotate(x < 0 ? .12 : -.12); box(g, -.05, -1, .1, 1.04, .03, WOOD2); g.restore(); }
      g.strokeStyle = WOOD; g.lineWidth = .05; ln(g, -.44, .2, .4, -.3); ln(g, .4, .2, -.44, -.3); g.strokeStyle = INK; g.lineWidth = .06;
      box(g, -.66, -.72, 1.32, .3, .06, WOOD); g.fillStyle = '#6b4426'; for (let x = -.6; x < .62; x += .2) g.fillRect(x, -.7, .04, .26);
      poly(g, [[-.76, -.7], [0, -1.18], [.76, -.7]], P.b); box(g, -.06, -1.5, .06, .36, .02, WOOD2); poly(g, [[0, -1.5], [.32, -1.42], [0, -1.34]], P.a);
      g.save(); g.translate(-.2, -.86); g.scale(.5, .5); hero(g, P, 1, 0, { arm: -2.4 + hitK * 1.2, head: helmet(STEEL, P.a) }); g.restore();
      box(g, -.7, .38, 1.4, .12, .05, '#5e3b20');
      break; }
    case 'caller': hero(g, P, 1.08, wig, { robe: true, coat: '#a33a2e', coat2: '#7a2a22', hair: '#2a1e18', beard: '#2a1e18', arm: -2.5 + hitK * .7, belt: GOLD,
      chest: g => { E(g, 0, -.02, .07, .06, P.a, false); poly(g, [[-.08, .16], [0, .3], [.08, .16]], '#ffb040', false); },
      head: (g, x, y) => { g.fillStyle = '#7a2a22'; g.beginPath(); g.arc(x, y - .02, .23, Math.PI * 1.05, -.05); g.closePath(); g.fill(); g.stroke(); poly(g, [[x - .18, y - .14], [x - .3, y - .44], [x - .06, y - .2]], '#ffb040'); poly(g, [[x + .14, y - .16], [x + .26, y - .46], [x + .02, y - .2]], '#ffb040'); },
      hold: (g, x, y) => { stick(g, x, y + .16, .1, .78, .05, WOOD2); E(g, x + .08, y - .56, .11, .1, '#ff7a2a'); poly(g, [[x + .14, y - .6], [x + .3, y - .66], [x + .18, y - .52]], '#ff7a2a'); E(g, x + .1, y - .58, .025, .025, '#fff36b', false); if (atk > 0) E(g, x + .08, y - .56, .2, .2, 'rgba(255,150,60,.5)', false); } }); break;
    case 'boneking': hero(g, P, 1.45, wig * .6, { bulk: 1.25, skin: '#efeee6', coat: '#5a4a6a', coat2: '#433652', pants: '#d6d3c6', boots: '#bcb8a8', cape: P.b, hairStyle: 'bald', noFace: true, belt: GOLD, arm: -2.5 + hitK * 1.8,
      chest: g => { g.strokeStyle = '#c8c4b4'; g.lineWidth = .03; for (const y of [-.1, -.02, .06]) ln(g, -.13, y, .13, y); g.strokeStyle = INK; E(g, 0, -.16, .06, .05, P.a, false); },
      head: (g, x, y) => { E(g, x + .07, y - .02, .06, .065, '#2a2230', false); E(g, x + .18, y - .02, .055, .065, '#2a2230', false); E(g, x + .08, y - .02, .025, .025, P.c, false); E(g, x + .19, y - .02, .025, .025, P.c, false); g.fillStyle = '#2a2230'; for (let i = 0; i < 4; i++) g.fillRect(x + .04 + i * .045, y + .1, .025, .05);
        poly(g, [[x - .2, y - .14], [x - .2, y - .38], [x - .1, y - .26], [x, y - .42], [x + .1, y - .26], [x + .2, y - .38], [x + .2, y - .14]], GOLD); E(g, x, y - .2, .035, .035, P.a, false); },
      hold: (g, x, y) => sword(g, x, y, Math.PI - (-2.5 + hitK * 1.8) - Math.PI * 2 + .3, .62, '#c8ccd8') }); break;
    case 'reinforce': {
      box(g, -.04, -.62, .08, 1.1, .03, WOOD2);
      g.fillStyle = P.a; g.beginPath(); g.moveTo(.04, -.6); g.quadraticCurveTo(.4, -.68, .56, -.56); g.lineTo(.5, -.2); g.quadraticCurveTo(.34, -.3, .04, -.24); g.closePath(); g.fill(); g.stroke();
      E(g, .3, -.42, .07, .07, GOLD, false);
      for (const [x, s] of [[-.42, .55], [-.14, .6], [.22, .6], [.5, .55]]) { g.save(); g.translate(x, .26); g.scale(s, s); hero(g, P, 1, 0, { coat: '#9a7048', coat2: '#7a5434', arm: -2.4, head: helmet(STEEL, P.a) }); g.restore(); }
      break; }
    case 'workshop': {
      g.lineWidth = .06; const glow = .55 + .45 * Math.sin(T * 3);
      box(g, -.8, -.34, 1.6, .78, .08, '#8d8a96'); g.fillStyle = '#76737f'; for (const [x, y] of [[-.7, -.24], [-.3, -.08], [.2, -.26], [.48, .02], [-.56, .14], [.02, .18]]) g.fillRect(x, y, .2, .1);
      poly(g, [[-.94, -.3], [0, -.86], [.94, -.3]], '#5e5b68'); poly(g, [[-.5, -.42], [0, -.72], [.5, -.42]], P.b, false);
      box(g, .44, -1.02, .22, .5, .04, '#6a6774'); E(g, .55, -1.08, .14, .06, '#4a4752');
      for (let i = 0; i < 3; i++) { const q = (T * .6 + i / 3) % 1; E(g, .55 + Math.sin(q * 6 + i) * .08, -1.12 - q * .6, .07 + q * .08, .06 + q * .07, `rgba(200,200,210,${.6 * (1 - q)})`, false); }
      g.fillStyle = '#1a1420'; g.beginPath(); g.moveTo(-.28, .44); g.lineTo(-.28, .02); g.arc(0, .02, .28, Math.PI, 0); g.lineTo(.28, .44); g.closePath(); g.fill(); g.stroke();
      E(g, 0, .2, .17, .17, `rgba(255,150,60,${.35 + glow * .4})`, false); E(g, -.06, .14, .035, .03, P.c, false); E(g, .07, .14, .035, .03, P.c, false);
      box(g, -.74, .14, .3, .14, .04, '#4a4e5e'); box(g, -.66, .26, .14, .14, .03, '#3a3c48');
      E(g, 0, -.46, .09, .09, P.a);
      box(g, -.96, .4, 1.92, .14, .05, '#5e5b68');
      break; }
    case 'crypt': {
      g.lineWidth = .06; const glow = .5 + .5 * Math.sin(T * 4);
      for (const [x, s] of [[-.78, .8], [.74, .7]]) { box(g, x - .12 * s, .0, .24 * s, .36 * s, .1, '#8a8c98'); g.strokeStyle = '#5e606a'; g.lineWidth = .03; ln(g, x, .06, x, .2); ln(g, x - .06, .1, x + .06, .1); g.strokeStyle = INK; g.lineWidth = .06; }
      box(g, -.62, -.36, 1.24, .76, .05, '#9a9caa');
      for (const x of [-.56, .4]) box(g, x, -.32, .16, .7, .04, '#b6b8c4');
      poly(g, [[-.72, -.34], [0, -.86], [.72, -.34]], '#7c7e8c');
      E(g, 0, -.52, .1, .1, P.a);
      g.fillStyle = '#1a1420'; g.beginPath(); g.moveTo(-.24, .4); g.lineTo(-.24, -.04); g.arc(0, -.04, .24, Math.PI, 0); g.lineTo(.24, .4); g.closePath(); g.fill(); g.stroke();
      E(g, -.08, .06, .04, .03, `rgba(140,255,160,${glow})`, false); E(g, .08, .06, .04, .03, `rgba(140,255,160,${glow})`, false);
      box(g, -.8, .36, 1.6, .14, .05, '#6c6e7a');
      break; }
    case 'barracks': {
      g.lineWidth = .06;
      box(g, -.76, -.3, 1.52, .72, .05, '#a77445'); g.fillStyle = '#8a5a33'; for (let x = -.7; x < .7; x += .2) g.fillRect(x, -.26, .03, .64);
      poly(g, [[-.92, -.24], [0, -.9], [.92, -.24]], P.b); g.fillStyle = P.a; for (let i = 0; i < 6; i++) g.fillRect(-.74 + i * .26, -.3, .14, .08);
      box(g, -.2, .0, .4, .42, .12, WOOD2); E(g, .12, .22, .03, .03, GOLD, false);
      for (const sx of [-1, 1]) { g.save(); g.translate(sx * .5, .06); g.rotate(sx * .35); box(g, -.02, -.44, .04, .56, .02, WOOD); poly(g, [[-.06, -.42], [.06, -.42], [0, -.56]], STEEL); g.restore(); }
      box(g, .46, -1.14, .05, .5, .02, WOOD2); poly(g, [[.51, -1.14], [.82, -1.06], [.51, -.98]], P.a);
      box(g, -.86, .38, 1.72, .12, .05, '#5e3b20');
      break; }
    case 'portal': {
      g.lineWidth = .06;
      E(g, 0, -.2, .62, .74, '#6c6e7a'); E(g, 0, -.2, .48, .6, '#1a1024', false);
      for (let i = 0; i < 3; i++) { g.strokeStyle = [P.a, P.m, P.c][i]; g.lineWidth = .07; g.beginPath(); for (let a = 0; a < 5.5; a += .25) { const r = .05 + a * .075, ang = a * 1.4 + T * 4 + i * 2.1; const x = Math.cos(ang) * r * .82, y = -.2 + Math.sin(ang) * r; a ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
      g.strokeStyle = INK; g.lineWidth = .06;
      for (let i = 0; i < 7; i++) { const a = Math.PI * (1.05 + i * .15); box(g, Math.cos(a) * .6 - .09, -.2 + Math.sin(a) * .72 - .07, .18, .14, .04, i % 2 ? '#8a8c98' : '#9a9caa'); }
      box(g, -.74, .4, 1.48, .16, .06, '#5e606a');
      break; }
    case 'hive': {
      g.lineWidth = .06;
      box(g, -.06, -.9, .12, 1.3, .03, WOOD2); box(g, -.36, -.96, .72, .1, .03, WOOD);
      g.strokeStyle = '#3a2a1a'; g.lineWidth = .03; ln(g, 0, -.86, 0, -.66); g.strokeStyle = INK; g.lineWidth = .06;
      for (const [y, rx, c] of [[-.56, .2, '#d9a44a'], [-.42, .3, '#c99038'], [-.26, .36, '#d9a44a'], [-.1, .34, '#c99038'], [.04, .26, '#d9a44a']]) E(g, 0, y, rx, .11, c);
      E(g, .02, -.18, .09, .08, '#2a1a10');
      box(g, -.3, -.34, .6, .06, .03, P.a, false);
      for (let i = 0; i < 3; i++) { const a = T * 3 + i * 2.1; E(g, Math.cos(a) * .55, -.3 + Math.sin(a * 1.3) * .25, .05, .035, '#ffd23f'); }
      box(g, -.4, .38, .8, .1, .04, '#5e3b20');
      break; }
    case 'raider': hero(g, P, .82, wig, { coat: '#6b5a3a', coat2: '#54462c', hair: '#2a1e18', skin: '#d8a882', mask: P.a, arm: -1.9 + hitK * 1.3, armB: 1.6 - hitK,
      head: (g, x, y) => { poly(g, [[x - .2, y - .1], [x + .21, y - .12], [x + .16, y - .2], [x - .18, y - .2]], P.a); poly(g, [[x - .19, y - .12], [x - .36, y - .04 + wig * .03], [x - .3, y - .14]], P.a, false); },
      holdB: (g, x, y) => sword(g, x, y, 1.3, .24), hold: (g, x, y) => sword(g, x, y, 1.8 - hitK, .26) }); break;
    case 'ember': {
      const fl = Math.sin(T * 20) * .03; g.scale(1.1, 1.1); g.lineWidth = .035;
      g.fillStyle = '#ff7a2a'; g.beginPath(); g.moveTo(0, -.34 - fl); g.quadraticCurveTo(.22, -.08, .14, .1); g.quadraticCurveTo(0, .22, -.14, .1); g.quadraticCurveTo(-.22, -.08, 0, -.34 - fl); g.closePath(); g.fill(); g.stroke();
      E(g, 0, .02, .09, .1, '#ffd23f', false); E(g, 0, .05, .05, .06, '#fff6c0', false);
      E(g, -.04, -.02, .02, .03, INK, false); E(g, .04, -.02, .02, .03, INK, false);
      E(g, 0, .14, .05, .025, P.a, false);
      break; }
    case 'warlord': hero(g, P, 1.5, wig * .6, { bulk: 1.3, coat: STEEL, coat2: STEEL2, pants: '#4a4e5e', boots: '#2e303a', cape: P.b, noFace: true, arm: -2.7 + hitK * 2.3,
      chest: g => { box(g, -.16, -.12, .32, .26, .06, '#9aa2b2'); E(g, 0, -.01, .06, .06, P.a); box(g, -.32, -.2, .18, .13, .06, P.a); box(g, .14, -.2, .18, .13, .06, P.a); },
      head: (g, x, y) => { box(g, x - .21, y - .22, .43, .42, .11, '#8a92a4'); g.fillStyle = '#1a1420'; g.fillRect(x + .02, y - .05, .2, .05); E(g, x + .08, y - .025, .02, .015, '#ff5a3a', false); E(g, x + .17, y - .025, .02, .015, '#ff5a3a', false); for (const s of [-1, 1]) poly(g, [[x + s * .16, y - .14], [x + s * .38, y - .36], [x + s * .3, y - .1]], CREAM); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(Math.PI - (-2.7 + hitK * 2.3) - Math.PI * 2 + .2); box(g, -.03, -.62, .06, .7, .02, WOOD2); box(g, -.2, -.82, .4, .26, .05, '#5c6070'); box(g, -.2, -.74, .4, .06, .02, P.a); g.restore(); } }); break;
    case 'ghost': {
      g.save(); g.scale(1.05, 1.05); g.lineWidth = .045; const bob = Math.sin(T * 4) * .03, sw = Math.PI - (-2.2 + hitK * 1.8) - Math.PI * 2 + .3;
      g.fillStyle = '#cfe6ff'; g.beginPath(); g.moveTo(-.2, -.2 + bob); g.quadraticCurveTo(-.24, .2, -.3, .36); g.lineTo(-.18, .28); g.lineTo(-.08, .38); g.lineTo(.02, .28); g.lineTo(.12, .38); g.quadraticCurveTo(.2, .1, .2, -.2 + bob); g.closePath(); g.fill(); g.stroke();
      box(g, -.2, .0 + bob, .4, .06, .03, P.a, false);
      E(g, .02, -.36 + bob, .22, .22, '#a8c8f0'); E(g, .06, -.34 + bob, .15, .15, '#1a2440', false);
      E(g, .03, -.35 + bob, .03, .04, '#9ff0ff', false); E(g, .11, -.35 + bob, .03, .04, '#9ff0ff', false);
      g.save(); g.translate(.16, -.08 + bob); g.rotate(sw - Math.PI / 2); g.restore();
      sword(g, .18, -.06 + bob, sw, .5, '#d8f0ff');
      E(g, .18, -.06 + bob, .05, .05, '#cfe6ff');
      g.restore(); break; }
    case 'magma': {
      const fl = .7 + .3 * Math.sin(T * 5), R = '#4a3a3e', R2 = '#5e4a4c', LAVA = '#ff7a2a';
      g.save(); g.scale(1.6, 1.6); g.lineWidth = .05 / 1.6;
      for (const [sg, col] of [[-1, '#3a2c30'], [1, R2]]) poly(g, [[sg * .1, -.14], [sg * .42, -.36 * fl - .1], [sg * .56, -.12 * fl - .1], [sg * .4, -.04], [sg * .22, .02]], col);
      g.strokeStyle = R; g.lineWidth = .1; g.beginPath(); g.moveTo(-.2, .1); g.quadraticCurveTo(-.46, .2, -.5, -.02); g.stroke(); g.strokeStyle = INK; g.lineWidth = .05 / 1.6;
      E(g, 0, 0, .3, .24, R);
      g.strokeStyle = LAVA; g.lineWidth = .035; ln(g, -.18, -.1, -.04, .02); ln(g, -.04, .02, -.12, .14); ln(g, .04, -.14, .14, .04); ln(g, .14, .04, .08, .14); g.strokeStyle = INK; g.lineWidth = .05 / 1.6;
      E(g, .26, -.12, .17, .14, R2); E(g, .3, -.16, .035, .025, P.c, false); E(g, .38, -.16, .03, .025, P.c, false);
      poly(g, [[.16, -.22], [.12, -.36], [.24, -.25]], '#2a2024'); poly(g, [[.3, -.25], [.32, -.38], [.38, -.24]], '#2a2024');
      E(g, .36, -.04, .07, .03, LAVA, false);
      for (const x of [-.12, .1]) E(g, x, .26, .06, .05, `rgba(255,140,40,${fl})`, false);
      g.restore(); break; }
    case 'cart': {
      const GOLD = '#ffc845', STL = '#4b5470';
      g.save(); g.translate(-.56, -.3); g.scale(.5, .5); hero(g, P, 1, 0, { arm: -.8, head: helmet(GOLD, P.a) }); g.restore();
      g.lineWidth = .06; box(g, -.66, -.04, 1.24, .28, .07, P.a); box(g, -.66, .12, 1.24, .1, .04, GOLD);
      for (const x of [-.42, .36]) { E(g, x, .3, .25, .25, STL); E(g, x, .3, .17, .17, '#2b3147'); g.strokeStyle = GOLD; g.lineWidth = .05; for (const q of [0, 1.05, 2.1]) ln(g, x - Math.cos(q) * .17, .3 - Math.sin(q) * .17, x + Math.cos(q) * .17, .3 + Math.sin(q) * .17); g.strokeStyle = INK; g.lineWidth = .06; E(g, x, .3, .07, .07, GOLD); }
      g.save(); g.translate(-.02, -.22); g.rotate(-.22 + (atk > 0 ? .1 : 0)); box(g, -.42, -.25, 1, .5, .2, STL); box(g, -.36, -.17, .8, .1, .05, '#8391b5'); for (const x of [-.22, .08, .34]) box(g, x, -.27, .11, .54, .04, GOLD); box(g, .54, -.31, .2, .62, .08, GOLD); E(g, .73, 0, .08, .2, '#ff8a2a'); E(g, .74, 0, .04, .12, '#fff0b0', false); E(g, -.46, 0, .1, .1, GOLD); g.restore();
      if (atk > 0) E(g, .8, -.4, .22, .18, 'rgba(255,230,160,.9)', false);
      break; }
    /* ---------------- the second set of legends */
    case 'maiden': hero(g, P, .98, wig, { robe: true, coat: '#d23a50', coat2: '#a82a40', hair: '#2a1a22', hairStyle: 'long', arm: -1.55, belt: GOLD, cape: P.a,
      chest: g => { poly(g, [[-.17, -.15], [0, .06], [.17, -.15]], CREAM); poly(g, [[-.26, .3], [.26, .3], [.27, .37], [-.27, .37]], GOLD, false); },
      head: (g, x, y) => { for (const [a, h, c] of [[-.13, .14, '#ff9a2a'], [0, .22, '#ffd23f'], [.13, .14, '#ff9a2a']]) poly(g, [[x + a - .085, y - .17], [x + a + .085, y - .17], [x + a, y - .22 - h]], c, false); box(g, x - .2, y - .21, .4, .07, .03, GOLD); E(g, x + .06, y - .175, .035, .035, '#ff4a5a', false); },
      hold: (g, x, y) => { const s = atk > 0 ? .02 : -.2; g.strokeStyle = INK; g.lineWidth = .12; g.beginPath(); g.arc(x - .08, y, .36, -1.25, 1.25); g.stroke(); g.strokeStyle = '#c8823a'; g.lineWidth = .065; g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = .022; ln(g, x + .03, y - .34, x + s, y); ln(g, x + s, y, x + .03, y + .34); g.strokeStyle = INK; g.lineWidth = .05;
        if (!(atk > 0)) { box(g, x + s, y - .018, .6, .036, .01, WOOD2, false); E(g, x + .44, y, .13, .1, '#ff6a1a', false); E(g, x + .46, y - .03, .08, .08, '#ffb02e', false); E(g, x + .47, y, .04, .04, '#fff3b0', false); } } }); break;
    case 'piercer': hero(g, P, 1, wig, { coat: '#2d5f6e', coat2: '#1f4552', hood: P.m, cape: P.b, pants: '#26323e', arm: -1.55, belt: GOLD, back: g => { box(g, -.32, -.24, .12, .4, .04, '#244a58'); for (const x of [-.31, -.27, -.23]) { g.fillStyle = '#9ff0ff'; g.fillRect(x, -.36, .025, .13); } },
      chest: g => { poly(g, [[-.2, -.15], [.2, .1], [.2, .15], [-.2, -.09]], GOLD, false); E(g, .02, -.02, .045, .045, '#9ff0ff'); },
      hold: (g, x, y) => { const s = atk > 0 ? .02 : -.2; g.strokeStyle = INK; g.lineWidth = .13; g.beginPath(); g.moveTo(x - .02, y - .42); g.quadraticCurveTo(x + .4, y - .12, x + .2, y); g.quadraticCurveTo(x + .4, y + .12, x - .02, y + .42); g.stroke(); g.strokeStyle = '#eef6ff'; g.lineWidth = .07; g.stroke(); g.strokeStyle = '#8fe9ff'; g.lineWidth = .025; ln(g, x - .02, y - .4, x + s, y); ln(g, x + s, y, x - .02, y + .4); E(g, x - .02, y - .42, .04, .04, '#9ff0ff', false); E(g, x - .02, y + .42, .04, .04, '#9ff0ff', false); g.strokeStyle = INK; g.lineWidth = .05;
        E(g, x + .22, y, atk > 0 ? .3 : .14, atk > 0 ? .2 : .07, 'rgba(120,230,255,.6)', false); if (!(atk > 0)) { box(g, x + s, y - .02, .62, .04, .02, '#d8fbff', false); poly(g, [[x + .38, y - .08], [x + .58, y], [x + .38, y + .08]], '#d8fbff', false); } } }); break;
    case 'angler': hero(g, P, 1.05, wig, { coat: '#6a8f9c', coat2: '#4f707c', pants: '#8a6a44', boots: SKIN, hairStyle: 'bald', beard: '#f2f2ee', bulk: 1.08, arm: -2.1 + hitK * 1.1, belt: P.a,
      chest: g => { poly(g, [[-.2, -.15], [.2, -.15], [.02, .1], [-.02, .1]], '#e6d2a4', false); box(g, -.36, .02, .17, .2, .05, '#b98a4a'); ln(g, -.35, .09, -.2, .09); E(g, -.27, .0, .07, .04, '#9fd0e8'); },
      head: (g, x, y) => { poly(g, [[x - .38, y - .05], [x - .02, y - .42], [x + .36, y - .05], [x + .2, y - .01], [x - .22, y - .01]], '#ecd08a'); g.strokeStyle = '#b58f46'; g.lineWidth = .022; for (const q of [-.2, -.07, .07, .2]) ln(g, x - .02, y - .4, x + q * 1.3, y - .03); g.strokeStyle = INK; g.lineWidth = .05; poly(g, [[x - .06, y - .37], [x + .03, y - .37], [x + .12, y - .28], [x - .15, y - .28]], P.a, false); },
      hold: (g, x, y) => { const tx = x + .46, ty = y - .52 + hitK * .5; g.strokeStyle = INK; g.lineWidth = .1; g.beginPath(); g.moveTo(x - .12, y + .14); g.quadraticCurveTo(x + .2, y - .35, tx, ty); g.stroke(); g.strokeStyle = '#c99a4c'; g.lineWidth = .055; g.stroke(); g.strokeStyle = '#eef6ff'; g.lineWidth = .02; ln(g, tx, ty, tx + .05, ty + .42); g.strokeStyle = INK; g.lineWidth = .09; g.beginPath(); g.arc(tx + .01, ty + .48, .075, -.4, Math.PI * .95); g.stroke(); g.strokeStyle = '#e3ebf5'; g.lineWidth = .045; g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; E(g, x - .02, y - .02, .06, .06, STEEL2); } }); break;
    case 'toadmum': hero(g, P, 1.04, wig, { robe: true, coat: '#4f7a34', coat2: '#3b5d27', hair: '#b9b4c4', hairStyle: 'long', skin: '#d9c79a', arm: -2.3 + hitK * .8, belt: P.a,
      chest: g => { for (const x of [-.12, -.04, .04, .12]) E(g, x, -.1 + (.12 - Math.abs(x)) * .5, .035, .035, x < 0 ? '#ff7ad1' : '#ffd23f', false); poly(g, [[-.27, .37], [-.2, .24], [-.12, .37], [-.04, .24], [.04, .37], [.12, .24], [.2, .37], [.24, .28], [.27, .37]], P.m, false); },
      head: (g, x, y) => { box(g, x - .21, y - .18, .42, .08, .03, P.a); g.save(); g.translate(x - .01, y - .3); toadFig(g, P, .62, 0); g.restore(); },
      hold: (g, x, y) => { stick(g, x, y + .18, .1, .74, .055, '#5a3d24'); g.strokeStyle = INK; g.lineWidth = .1; g.beginPath(); g.arc(x + .08, y - .56, .1, .4, 5); g.stroke(); g.strokeStyle = '#7a5432'; g.lineWidth = .055; g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; E(g, x + .08, y - .56, atk > 0 ? .17 : .08, atk > 0 ? .17 : .08, '#a8ff5a', false); E(g, x + .08, y - .56, .22, .22, 'rgba(150,255,90,.3)', false); } }); break;
    case 'toad': toadFig(g, P, 1.05, wig); break;
    case 'ptoad': toadFig(g, P, 1.12, wig, TIA); poly(g, [[-.05, -.3], [-.07, -.44], [.03, -.36], [.13, -.47], [.2, -.36], [.32, -.42], [.28, -.28]], GOLD); break;
    case 'gulper': {    // a fat orange dinosaur with a frog's mouth: one toad leg still sticks out
      g.save(); g.scale(1.45, 1.45); g.lineWidth = .036; const C1 = '#f08a3c', C2 = '#c9602a', a = wig * .03, open = hitK * .16 + .03;
      poly(g, [[-.2, -.06], [-.5, .0], [-.78, .2 + wig * .03], [-.46, .2], [-.16, .2]], C1); box(g, -.2 + a, .16, .14, .24, .05, C2);
      for (const [x, y, h] of [[-.34, -.16, .16], [-.2, -.24, .22], [-.04, -.27, .22]]) poly(g, [[x - .08, y + .05], [x, y - h], [x + .09, y + .04]], P.a);
      E(g, -.04, .04, .36, .28, C1); E(g, .02, .13, .26, .18, CREAM, false); for (const [x, y] of [[-.24, -.06], [-.12, -.14], [-.3, .08]]) E(g, x, y, .045, .035, C2, false);
      poly(g, [[.14, -.44], [.4, -.5], [.68, -.4], [.72, -.26], [.2, -.2]], C1);
      g.fillStyle = '#7a1f3a'; g.beginPath(); g.moveTo(.2, -.24); g.lineTo(.7, -.28); g.lineTo(.64, -.18 + open); g.lineTo(.24, -.12 + open); g.closePath(); g.fill(); g.stroke();
      if (hitK > .1) { g.strokeStyle = INK; g.lineWidth = .11; ln(g, .5, -.2, .5 + hitK * .3, -.2); g.strokeStyle = '#ff7fae'; g.lineWidth = .07; ln(g, .5, -.2, .5 + hitK * .3, -.2); g.strokeStyle = INK; g.lineWidth = .036; }
      poly(g, [[.18, -.16 + open], [.68, -.2 + open], [.6, -.06 + open], [.36, .02 + open], [.18, -.0]], C1); poly(g, [[.26, -.08 + open], [.6, -.12 + open], [.5, -.03 + open], [.34, .0 + open]], CREAM, false);
      if (hitK <= .1) { g.strokeStyle = INK; g.lineWidth = .09; g.beginPath(); g.moveTo(.6, -.2); g.lineTo(.74, -.12); g.lineTo(.7, .02); g.stroke(); g.strokeStyle = '#7cc84a'; g.lineWidth = .05; g.stroke(); g.strokeStyle = INK; g.lineWidth = .036; }
      E(g, .3, -.47, .085, .085, C1); E(g, .32, -.48, .055, .055, '#fff', false); E(g, .34, -.48, .028, .036, INK, false); g.fillStyle = INK; g.fillRect(.6, -.4, .03, .025);
      box(g, .16, .04, .13, .05, .02, C1); box(g, .02 - a, .16, .16, .25, .05, C1); g.fillStyle = CREAM; g.fillRect(.03 - a, .37, .15, .04); g.restore(); break; }
    case 'sweeper': hero(g, P, 1.18, wig, { robe: true, coat: '#f2a233', coat2: '#d9822a', hairStyle: 'bald', boots: '#7a5a3a', belt: P.a, armB: -.9 - hitK * .8, arm: -1.2 - hitK * .9,
      chest: g => { poly(g, [[-.2, -.15], [.02, -.15], [.24, .3], [.06, .36]], '#b8432e', false); for (let i = 0; i < 7; i++) { const q = -.17 + i * .057; E(g, q, -.02 + Math.sin((i + .5) / 7 * Math.PI) * .11, .03, .03, '#6b3a1e', false); } },
      head: (g, x, y) => { g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(x - .1, y - .17, .1, .035); for (const q of [-.05, .02, .09]) E(g, x + q, y - .13, .014, .014, '#c9603a', false); g.strokeStyle = INK; g.lineWidth = .03; ln(g, x + .02, y - .08, x + .09, y - .055); ln(g, x + .2, y - .08, x + .13, y - .055); g.lineWidth = .05; },
      front: g => { g.save(); g.translate(.2, .02); g.rotate(.55 + Math.sin(T * 3) * .05 - hitK * 1.7); box(g, -.03, -.62, .06, 1, .02, WOOD); poly(g, [[-.07, .34], [.07, .34], [.24, .74], [.1, .7], [0, .77], [-.1, .7], [-.24, .74]], '#e8c66a'); g.strokeStyle = '#a8832e'; g.lineWidth = .025; for (const q of [-.1, 0, .1]) ln(g, q * .4, .42, q * 1.4, .68); g.strokeStyle = INK; g.lineWidth = .05; box(g, -.09, .32, .18, .07, .02, P.a); g.restore(); } }); break;
    case 'warden': hero(g, P, 1.72, wig, { bulk: 1.3, coat: '#c93a2e', coat2: '#a02a24', skin: '#e07a52', pants: '#3a5a9a', boots: '#e0a93a', hair: '#1d1520', beard: '#1d1520', cape: P.a, belt: P.m, armB: .7, arm: -2.3 + hitK * 1.9,
      back: g => { E(g, .03, -.4, .36, .36, 'rgba(255,205,80,.4)', false); g.strokeStyle = GOLD; g.lineWidth = .04; g.beginPath(); g.arc(.03, -.4, .35, 0, TAU); g.stroke(); g.strokeStyle = INK; g.lineWidth = .029; },
      chest: g => { poly(g, [[-.23, -.15], [.23, -.15], [.17, .06], [-.17, .06]], GOLD); E(g, 0, -.05, .075, .075, '#5fd0ff'); for (const x of [-.27, .23]) E(g, x, -.12, .1, .08, GOLD); },
      head: (g, x, y) => { poly(g, [[x - .23, y - .08], [x - .2, y - .24], [x - .06, y - .2], [x + .02, y - .38], [x + .1, y - .2], [x + .23, y - .24], [x + .22, y - .08]], GOLD); E(g, x + .02, y - .2, .04, .04, '#ff4a4a', false); g.strokeStyle = INK; g.lineWidth = .04; ln(g, x + .01, y - .08, x + .1, y - .04); ln(g, x + .22, y - .08, x + .14, y - .04); g.lineWidth = .029; },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.25 + hitK * 1.3); box(g, -.03, -.5, .06, .95, .02, '#8a2f24'); poly(g, [[0, -.86], [.1, -.62], [.05, -.48], [-.05, -.48], [-.1, -.62]], STEEL); poly(g, [[.04, -.54], [.24, -.66], [.22, -.42], [.04, -.46]], GOLD); g.restore(); } }); break;
    case 'toadking': {
      g.save(); g.translate(-.02, .02 - hitK * .16); const f = Math.sin(T * 3) * .05; g.lineWidth = .045;
      box(g, -.52, -.92, .05, .95, .02, WOOD2); poly(g, [[-.5, -.92], [-.06, -.84 + f], [-.2, -.7], [-.06, -.56 + f], [-.5, -.5]], P.a); poly(g, [[-.33, -.82], [-.42, -.68], [-.34, -.69], [-.39, -.58], [-.24, -.73], [-.32, -.73]], '#ffe45a', false);
      toadFig(g, P, 1.72, wig, TIA); g.lineWidth = .045;
      for (const [x, y, r] of [[-.36, -.22, .05], [-.2, -.33, .04], [-.42, .0, .04]]) E(g, x, y, r, r, '#ffb0ea', false);
      g.strokeStyle = INK; g.lineWidth = .13; g.beginPath(); g.moveTo(-.1, .3); g.quadraticCurveTo(.2, .42, .47, .1); g.stroke(); g.strokeStyle = P.a; g.lineWidth = .075; g.stroke(); g.strokeStyle = INK; g.lineWidth = .045; E(g, .24, .33, .1, .1, GOLD); g.fillStyle = '#8a5220'; g.fillRect(.2, .3, .08, .06);
      poly(g, [[.0, -.46], [-.06, -.74], [.1, -.6], [.22, -.84], [.34, -.6], [.5, -.72], [.45, -.44]], GOLD); E(g, .22, -.56, .05, .05, '#ff4a7a', false);
      if (atk > 0) { g.fillStyle = '#ff7fae'; g.beginPath(); g.ellipse(.62, .06, .24, .06, 0, 0, TAU); g.fill(); g.stroke(); } g.restore(); break; }
    case 'tadjar': {
      g.lineWidth = .06; E(g, 0, .42, .72, .12, 'rgba(60,130,60,.8)', false); for (const x of [-.7, .66]) { E(g, x, .36, .2, .09, '#5ca83c'); E(g, x + .05, .31, .06, .05, '#ff9be0', false); }
      g.fillStyle = '#9a5a34'; g.beginPath(); g.moveTo(-.3, -.5); g.bezierCurveTo(-.78, -.3, -.7, .3, -.34, .42); g.lineTo(.34, .42); g.bezierCurveTo(.7, .3, .78, -.3, .3, -.5); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = P.a; g.beginPath(); g.moveTo(-.585, -.13); g.quadraticCurveTo(0, .03, .585, -.13); g.lineTo(.6, .04); g.quadraticCurveTo(0, .2, -.6, .04); g.closePath(); g.fill(); g.stroke();
      g.save(); g.translate(0, .1); toadFig(g, P, .5, 0, ['#ffe891', '#d9a93a', '#fff6d8', '#fff']); g.restore(); g.lineWidth = .06;
      E(g, 0, -.52, .42, .16, '#6f3d20'); E(g, 0, -.52, .33, .11, '#5fd06a', false); E(g, -.05, -.54, .2, .05, '#a8f59a', false);
      for (let i = 0; i < 3; i++) { const a = T * 2.4 + i * 2.1, x = Math.cos(a) * .2, y = -.53 + Math.sin(a) * .06, hop = i === 0 ? Math.max(0, Math.sin(T * 3)) * .3 : 0; g.strokeStyle = '#1d3a22'; g.lineWidth = .045; ln(g, x, y - hop, x - Math.cos(a + 1.57) * .13, y - hop + .03 * Math.sin(T * 14 + i)); E(g, x, y - hop, .055, .045, '#1d3a22', false); } g.strokeStyle = INK; break; }
    /* ---------------- sprites, folk heroes and tricks */
    case 'icespirit': case 'firespirit': {
      const ice = k === 'icespirit', [C1, C2, C3] = ice ? ['#8fe4ff', '#4ab8f0', '#eafcff'] : ['#ff9a2e', '#f0521e', '#fff0a0'], b = Math.abs(Math.sin(T * 7)) * .05; g.save(); g.translate(0, -b); g.lineWidth = .05;
      E(g, 0, 0, .34, .34, ice ? 'rgba(150,230,255,.28)' : 'rgba(255,150,50,.28)', false);
      if (ice) for (const [a, l] of [[-2.35, .5], [-.8, .5], [-1.57, .68]]) { poly(g, [[Math.cos(a - .55) * .2, Math.sin(a - .55) * .2], [Math.cos(a - .2) * l * .75, Math.sin(a - .2) * l * .75], [Math.cos(a) * l, Math.sin(a) * l], [Math.cos(a + .2) * l * .75, Math.sin(a + .2) * l * .75], [Math.cos(a + .55) * .2, Math.sin(a + .55) * .2]], '#d2f6ff'); poly(g, [[Math.cos(a - .3) * .2, Math.sin(a - .3) * .2], [Math.cos(a) * l * .9, Math.sin(a) * l * .9], [Math.cos(a) * .2, Math.sin(a) * .2]], '#ffffff', false); }
      else { const f = Math.sin(T * 11) * .05; g.beginPath(); g.moveTo(-.26, .02); g.quadraticCurveTo(-.34, -.28, -.16 + f, -.44); g.quadraticCurveTo(-.12, -.3, -.02, -.34); g.quadraticCurveTo(-.02, -.5, .1 + f, -.62); g.quadraticCurveTo(.12, -.4, .2, -.32); g.quadraticCurveTo(.34, -.2, .26, .02); g.closePath(); g.fillStyle = C2; g.fill(); g.stroke(); }
      E(g, 0, .02, .27, .25, C1); E(g, .02, .08, .18, .15, C3, false); box(g, -.17, .2, .12, .13, .04, C2); box(g, .06, .2, .12, .13, .04, C2);
      box(g, -.25, .1, .5, .06, .03, P.a, false); g.fillStyle = INK; g.fillRect(.02, -.08, .055, .1); g.fillRect(.14, -.08, .055, .1); g.fillStyle = '#fff'; g.fillRect(.045, -.08, .025, .035); g.fillRect(.165, -.08, .025, .035); g.strokeStyle = INK; g.lineWidth = .03; g.beginPath(); g.arc(.11, .05, .05, .2, 2.9); g.stroke();
      g.restore(); break; }
    case 'cannoneer': hero(g, P, 1.62, wig * .6, { bulk: 1.3, skin: '#d99a6c', coat: '#4a5a86', coat2: '#d99a6c', hair: '#241a1a', hairStyle: 'pony', beard: '#241a1a', pants: '#3a2c3a', boots: '#2a1c18', belt: P.a, arm: -2.3 + hitK * .3, armB: -.5,
      chest: g => { poly(g, [[-.24, -.15], [-.1, -.15], [.26, .07], [.26, .14], [.14, .14]], P.a); },
      head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .13, .41, .07); poly(g, [[x - .18, y - .12], [x - .36, y - .02], [x - .3, y - .16]], P.a); },
      front: g => { g.save(); g.translate(.12 - hitK * .12, -.03); g.rotate(-.14 - hitK * .1); box(g, -.42, -.13, .86, .26, .1, '#3d4152'); g.fillStyle = '#6d7490'; g.fillRect(-.34, -.1, .66, .05); for (const x of [-.26, .02, .26]) box(g, x, -.15, .08, .3, .03, GOLD); box(g, .4, -.17, .13, .34, .05, GOLD); E(g, .54, 0, .05, .11, '#16121c'); g.strokeStyle = '#ffce5a'; g.lineWidth = .03; ln(g, -.4, -.12, -.48, -.22); g.strokeStyle = INK; g.restore(); if (atk > 0) { E(g, .72, -.12, .2, .15, 'rgba(255,170,60,.9)', false); E(g, .7, -.12, .1, .08, '#fff6c8', false); } } }); break;
    case 'axeman': hero(g, P, 1.14, wig, { bulk: 1.12, coat: SKIN, coat2: SKIN, pants: '#7a5230', boots: SKIN, hair: '#1f1716', hairStyle: 'pony', belt: P.a, arm: -2.7 + hitK * 2.3, armB: .4,
      chest: g => { g.strokeStyle = '#d2946e'; g.lineWidth = .025; ln(g, 0, -.1, 0, .06); ln(g, -.12, -.04, -.02, -.02); ln(g, .02, -.02, .12, -.04); g.strokeStyle = INK; g.lineWidth = .045; poly(g, [[-.23, -.15], [-.12, -.16], [.06, .1], [-.06, .1]], '#c7823c'); poly(g, [[-.21, .1], [.21, .1], [.15, .28], [.03, .2], [-.08, .3]], P.a); },
      head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .12, .41, .065); E(g, x - .04, y - .23, .08, .07, '#1f1716'); g.strokeStyle = INK; g.lineWidth = .035; ln(g, x + .03, y - .075, x + .09, y - .055); ln(g, x + .21, y - .075, x + .15, y - .055); g.lineWidth = .045; },
      hold: atk > 0 ? null : (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.35); axeFig(g, .92); g.restore(); } }); break;
    case 'monk': hero(g, P, 1.08, wig, { coat: '#ffb52e', coat2: SKIN, hairStyle: 'bald', pants: '#e8892a', boots: '#6a4a30', belt: P.a, arm: -1.5 - hitK * .3 + wig * .05, armB: -1.05 - hitK * .7,
      chest: g => { poly(g, [[-.2, -.15], [.0, -.15], [.22, .28], [.04, .34]], '#d4472e', false); for (let i = 0; i < 8; i++) { const q = -.17 + i * .05; E(g, q, -.03 + Math.sin((i + .5) / 8 * Math.PI) * .12, .032, .032, '#7a4420', false); } poly(g, [[-.2, .14], [.2, .14], [.25, .32], [-.25, .32]], '#ffb52e'); },
      head: (g, x, y) => { g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(x - .1, y - .17, .1, .035); for (const q of [-.03, .05, .13]) E(g, x + q, y - .13, .014, .014, '#c9603a', false); g.strokeStyle = '#f2f2f2'; g.lineWidth = .045; ln(g, x + .01, y - .07, x + .09, y - .07); ln(g, x + .13, y - .07, x + .2, y - .07); g.strokeStyle = INK; g.lineWidth = .046; poly(g, [[x + .02, y + .1], [x + .19, y + .1], [x + .13, y + .34]], '#f6f6f6'); },
      front: g => { if (atk > 0) { E(g, .42, -.12, .16, .16, 'rgba(255,225,120,.55)', false); E(g, .42, -.12, .08, .08, '#fffbe0', false); } } }); break;
    case 'dasher': hero(g, P, 1.06, wig, { robe: true, coat: '#f4f6fb', coat2: '#d8deec', hair: '#17141f', hairStyle: 'long', boots: '#4a4a5e', belt: P.a, cape: P.b, arm: -1.9 + hitK * 1.5, armB: .7,
      chest: g => { poly(g, [[-.1, -.15], [.1, -.15], [.02, .06]], P.a, false); g.strokeStyle = '#9fb2d8'; g.lineWidth = .025; ln(g, -.1, .16, -.16, .34); ln(g, .06, .16, .08, .34); g.strokeStyle = INK; g.lineWidth = .047; },
      head: (g, x, y) => { poly(g, [[x - .42, y - .08], [x + .02, y - .4], [x + .42, y - .08]], '#e8d9a8'); g.strokeStyle = '#b89c5a'; g.lineWidth = .022; for (const q of [-.16, 0, .16]) ln(g, x + .02, y - .37, x + q * 1.7, y - .1); g.strokeStyle = INK; g.lineWidth = .047; g.fillStyle = 'rgba(20,14,40,.3)'; g.fillRect(x - .16, y - .08, .35, .05); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(1.05 + hitK * .6); poly(g, [[-.055, -.06], [.055, -.06], [.075, -.7], [-.01, -.86], [-.055, -.66]], '#bfe6ff'); poly(g, [[-.02, -.08], [.03, -.08], [.04, -.68], [-.01, -.76]], '#ffffff', false); box(g, -.12, -.1, .24, .06, .02, GOLD); box(g, -.03, -.05, .06, .16, .02, P.a); g.restore(); } }); break;
    case 'archqueen': hero(g, P, 1.06, wig, { coat: '#6a3ad0', coat2: '#4d2a9e', pants: '#3a2470', boots: '#2a1a4a', hair: '#e8447a', hairStyle: 'long', cape: P.a, belt: GOLD, arm: -1.55, armB: -1.2 + hitK * .4,
      chest: g => { poly(g, [[-.17, -.15], [.17, -.15], [.1, .05], [-.1, .05]], GOLD); E(g, 0, -.06, .05, .05, '#5fe0ff', false); },
      head: (g, x, y) => { poly(g, [[x - .2, y - .1], [x - .2, y - .26], [x - .08, y - .19], [x + .02, y - .36], [x + .12, y - .19], [x + .22, y - .26], [x + .21, y - .1]], GOLD); E(g, x + .02, y - .19, .035, .035, '#5fe0ff', false); },
      front: g => { g.save(); g.translate(.36, -.12); g.lineWidth = .1; g.strokeStyle = INK; g.beginPath(); g.arc(-.16, 0, .42, -1.15, 1.15); g.stroke(); g.lineWidth = .055; g.strokeStyle = '#ffd25a'; g.stroke(); g.lineWidth = .02; g.strokeStyle = '#eaffff'; const p = atk > 0 ? 0 : -.16; ln(g, .01, -.38, p, 0); ln(g, p, 0, .01, .38); if (!(atk > 0)) { g.strokeStyle = '#8ff0ff'; g.lineWidth = .04; ln(g, -.16, 0, .36, 0); poly(g, [[.34, -.05], [.46, 0], [.34, .05]], '#eaffff', false); } g.strokeStyle = INK; g.restore(); } }); break;
    case 'spitter': {    // a frilled lizard: the frill opens when it spits
      g.save(); g.scale(1.3, 1.3); g.lineWidth = .04; const a = wig * .05, C1 = '#5fc04a', C2 = '#3a8a34', op = .16 + hitK * .16;
      box(g, -.1 + a, .06, .08, .24, .03, C2); box(g, -.12 + a, .26, .15, .05, .02, C2); poly(g, [[-.14, -.06], [-.46, -.14 + wig * .02], [-.68, -.04 + wig * .04], [-.44, -.04], [-.12, .1]], C1);
      E(g, -.02, 0, .24, .16, C1); E(g, .04, .06, .15, .08, '#f2f5b0', false); for (const x of [-.18, -.08, .02]) poly(g, [[x, -.14], [x + .05, -.23], [x + .09, -.12]], P.a); box(g, .02 - a, .08, .08, .23, .03, C1); box(g, .0 - a, .27, .16, .05, .02, C1);
      poly(g, [[.1, -.06], [.2, -.32], [.32, -.28], [.24, .02]], C1); g.beginPath(); for (let i = 0; i <= 8; i++) { const q = -2.7 + i * .52, r = (i % 2 ? 1 : .8) * (op + .14); i ? g.lineTo(.27 + Math.cos(q) * r, -.36 + Math.sin(q) * r) : g.moveTo(.27 + Math.cos(q) * r, -.36 + Math.sin(q) * r); } g.closePath(); g.fillStyle = '#ff6a3a'; g.fill(); g.stroke(); E(g, .27, -.36, op, op, '#ffd23f', false);
      box(g, .2, -.47, .3, .14, .06, C1); box(g, .24, -.35 + hitK * .05, .25, .06, .03, C2); E(g, .33, -.42, .04, .045, '#fff'); g.fillStyle = INK; g.fillRect(.335, -.435, .022, .04); if (atk > 0) { E(g, .6, -.36, .1, .07, '#b8ff4a', false); E(g, .7, -.33, .05, .05, '#e8ffb0', false); }
      g.restore(); break; }
    case 'darkrider': horse(g, P, 1.24, wig, '#3d3550', '#2a2438', '#7a4ad0'); g.save(); g.translate(-.04, -.38); hero(g, P, .8, 0, { coat: '#4a4266', coat2: '#352e4c', cape: P.a, noFace: true, arm: -2.4 + hitK * 2, armB: .1,
      chest: g => { g.fillStyle = P.a; g.fillRect(-.2, -.14, .4, .1); },
      head: (g, x, y) => { box(g, x - .2, y - .2, .42, .38, .1, '#4a4266'); g.fillStyle = '#ff5a4a'; g.fillRect(x + .02, y - .05, .17, .045); for (const sg of [-1, 1]) poly(g, [[x + sg * .1, y - .18], [x + sg * .3, y - .42], [x + sg * .2, y - .12]], '#e0dcea'); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.4 + hitK * .4); box(g, -.03, -.62, .06, .8, .02, WOOD2); E(g, 0, -.66, .15, .15, '#6a6484'); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; poly(g, [[Math.cos(a - .3) * .13, -.66 + Math.sin(a - .3) * .13], [Math.cos(a) * .25, -.66 + Math.sin(a) * .25], [Math.cos(a + .3) * .13, -.66 + Math.sin(a + .3) * .13]], STEEL); } g.restore(); } }); g.restore(); break;
    case 'zaptower': {
      g.lineWidth = .06; const b = .5 + .5 * Math.sin(T * 9), y0 = -.74 + Math.sin(T * 2) * .02; E(g, 0, .34, .6, .2, '#5a4a3c'); E(g, 0, .3, .5, .15, '#2a2028', false);
      box(g, -.24, -.5, .48, .84, .06, '#6b5a8a'); for (const y of [-.36, -.12, .12]) { box(g, -.33, y, .66, .11, .05, '#e09a3a'); g.fillStyle = '#ffd98a'; g.fillRect(-.27, y + .02, .36, .03); } box(g, -.28, -.56, .56, .1, .04, P.a);
      E(g, 0, y0, .36, .33, `rgba(120,215,255,${.25 + .2 * b})`, false); E(g, 0, y0, .23, .22, '#8fe6ff'); E(g, -.06, y0 - .07, .08, .06, '#ffffff', false); g.strokeStyle = '#eafcff'; g.lineWidth = .035; for (let i = 0; i < (atk > 0 ? 6 : 3); i++) { const a = T * 3 + i * 2.1, r = atk > 0 ? .5 : .36; g.beginPath(); g.moveTo(Math.cos(a) * .2, y0 + Math.sin(a) * .2); g.lineTo(Math.cos(a + .25) * r * .8, y0 + Math.sin(a + .25) * r * .8); g.lineTo(Math.cos(a) * r, y0 + Math.sin(a) * r); g.stroke(); } g.strokeStyle = INK; break; }
    case 'cage': {
      g.lineWidth = .06; const sh = Math.sin(T * 9) * .03; box(g, -.6, -.6, 1.2, .9, .04, '#ffd9a0'); box(g, -.66, .24, 1.32, .18, .05, WOOD); g.save(); g.translate(sh - .04, -.02); hero(g, P, 1.05, 0, { bulk: 1.3, skin: '#d48f62', coat: '#d48f62', coat2: '#d48f62', pants: '#c8342e', boots: '#fff', hair: '#1c1416', beard: '#1c1416', belt: GOLD, arm: -.5 + sh * 6, armB: .5 - sh * 6 }); g.restore(); g.lineWidth = .06;
      for (const x of [-.64, -.3, .22, .55]) box(g, x, -.6, .09, .9, .03, '#c08c46'); box(g, -.68, -.7, 1.36, .16, .06, WOOD); poly(g, [[-.5, -.7], [0, -.98], [.5, -.7]], P.a); E(g, .0, .32, .11, .1, GOLD); g.fillStyle = INK; g.fillRect(-.02, .29, .04, .07); break; }
    case 'wrestler': hero(g, P, 1.22, wig, { bulk: 1.3, skin: '#d48f62', coat: '#d48f62', coat2: '#d48f62', pants: '#c8342e', boots: '#fff', hair: '#1c1416', beard: '#1c1416', belt: GOLD, arm: -2 + hitK * 1.4, armB: -1 - hitK * 1.1,
      chest: g => { poly(g, [[-.25, .06], [.25, .06], [.22, .24], [0, .3], [-.22, .24]], P.a); g.strokeStyle = '#a86a44'; g.lineWidth = .03; ln(g, 0, -.1, 0, .04); g.strokeStyle = INK; g.lineWidth = .04; },
      head: (g, x, y) => { E(g, x - .03, y - .22, .07, .07, '#1c1416'); g.fillStyle = P.a; g.fillRect(x - .2, y - .13, .4, .05); } }); break;
    case 'tunnel': {
      g.lineWidth = .06; E(g, 0, .22, .8, .3, '#8a6238'); E(g, -.42, .12, .2, .13, '#a87a48', false); E(g, .4, .24, .18, .1, '#a87a48', false); E(g, 0, .16, .5, .2, '#1c120c'); g.strokeStyle = '#b98a4a'; g.lineWidth = .05; ln(g, -.12, .3, -.12, .02); ln(g, .12, .3, .12, .02); for (const y of [.08, .16, .24]) ln(g, -.12, y, .12, y); g.strokeStyle = INK; g.lineWidth = .06;
      g.save(); g.translate(.0, -.02 + Math.sin(T * 3) * .03); E(g, 0, -.02, .17, .17, SKIN); poly(g, [[-.3, -.08], [0, -.34], [.3, -.08]], '#d8c070'); g.fillStyle = INK; g.fillRect(.02, -.05, .035, .06); g.fillRect(.09, -.05, .035, .06); g.restore();
      g.save(); g.translate(-.52, .02); g.rotate(-.55); box(g, -.36, -.42, .66, .46, .06, '#6f9a3a'); for (const [x, y] of [[-.22, -.3], [.02, -.22], [-.1, -.1], [.16, -.34]]) poly(g, [[x, y + .05], [x + .05, y - .08], [x + .1, y + .05]], '#a4cf55', false); g.restore();
      box(g, .5, -.72, .05, .86, .02, WOOD2); poly(g, [[.55, -.72], [.9, -.62], [.55, -.5]], P.a); break; }
    case 'digger': hero(g, P, .84, wig, { coat: '#7d8a4a', coat2: '#5f6b34', pants: '#4a3f2a', boots: SKIN, belt: P.a, arm: -2.2 + hitK * 1.9,
      head: (g, x, y) => { poly(g, [[x - .36, y - .07], [x, y - .36], [x + .36, y - .07]], '#d8c070'); g.fillStyle = P.a; g.fillRect(x - .24, y - .13, .48, .045); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.3 + hitK * .5); box(g, -.025, -.5, .05, .66, .02, WOOD); poly(g, [[-.1, -.48], [.1, -.48], [.08, -.72], [0, -.8], [-.08, -.72]], STEEL); g.restore(); } }); break;
    case 'lampcart': {    // a festival cart: big wheels, a red roof and a great paper lantern
      const w = T * 4; g.lineWidth = .06; box(g, -.62, .02, 1.24, .22, .05, '#a8322a'); box(g, -.62, .02, 1.24, .07, .03, GOLD, false);
      for (const x of [-.38, .38]) { E(g, x, .28, .2, .2, WOOD2); E(g, x, .28, .13, .13, '#c98a4a'); g.lineWidth = .04; for (let i = 0; i < 3; i++) { const a = w + i * Math.PI / 3; ln(g, x - Math.cos(a) * .17, .28 - Math.sin(a) * .17, x + Math.cos(a) * .17, .28 + Math.sin(a) * .17); } g.lineWidth = .06; }
      for (const x of [-.46, .4]) box(g, x, -.6, .07, .64, .02, WOOD); poly(g, [[-.72, -.56], [-.42, -.86], [.42, -.86], [.72, -.56]], '#d8382e'); box(g, -.72, -.6, 1.44, .08, .03, GOLD); E(g, 0, -.9, .07, .07, GOLD);
      E(g, 0, -.25, .3, .27, '#ffb52e'); E(g, 0, -.25, .15, .27, '#ffe48a', false); g.lineWidth = .03; for (const q of [.12, .24]) { g.beginPath(); g.ellipse(0, -.25, q, .27, 0, 0, TAU); g.stroke(); } box(g, -.13, -.54, .26, .06, .02, WOOD2); box(g, -.13, -.02, .26, .06, .02, WOOD2);
      for (const x of [-.6, .6]) { ln(g, x, -.52, x, -.4); E(g, x, -.32, .075, .09, P.a); } break; }
    case 'rock': g.lineWidth = .06; poly(g, [[-.62, .34], [-.5, -.1], [-.34, -.34], [-.2, -.16], [-.02, -.78], [.16, -.3], [.32, -.46], [.52, -.02], [.64, .34]], '#8d8576'); poly(g, [[-.02, -.78], [.06, -.3], [-.04, .3], [-.2, -.16]], '#b5ac9a', false); poly(g, [[.32, -.46], [.36, -.1], [.26, .28], [.18, -.26]], '#aaa08e', false); E(g, -.42, .28, .16, .08, '#6fae4a', false); E(g, .38, .3, .2, .07, '#6fae4a', false); box(g, -.3, .12, .5, .05, .02, P.a, false); break;
    case 'mountaingod': hero(g, P, 1.78, wig * .5, { bulk: 1.34, skin: '#b88a5e', coat: '#7a8a52', coat2: '#8d8576', pants: '#5a4a34', boots: '#6a6256', hair: '#4a7a34', beard: '#4a7a34', belt: P.a, arm: -2.5 + hitK * 2.1, armB: .6,
      back: g => { for (const [x, h, w] of [[-.4, .5, .2], [.34, .44, .18], [-.12, .74, .26]]) { poly(g, [[x - w, .02], [x, -.12 - h], [x + w, .02]], '#8d8576'); poly(g, [[x - w * .42, -.12 - h * .58], [x, -.12 - h], [x + w * .42, -.12 - h * .58], [x + .02, -.12 - h * .46]], '#fbfdff', false); } },
      chest: g => { poly(g, [[-.26, -.15], [.26, -.15], [.18, .06], [-.18, .06]], '#a39a88'); E(g, 0, -.04, .075, .075, '#7dff8a'); for (const x of [-.27, .25]) { E(g, x, -.13, .13, .09, '#a39a88'); E(g, x - .02, -.18, .08, .035, '#6fae4a', false); } },
      head: (g, x, y) => { for (const [q, h] of [[-.14, .16], [.02, .28], [.17, .16]]) poly(g, [[x + q - .08, y - .13], [x + q, y - .13 - h], [x + q + .08, y - .13]], '#a39a88'); box(g, x - .22, y - .16, .45, .07, .02, GOLD); g.strokeStyle = INK; g.lineWidth = .035; ln(g, x + .02, y - .075, x + .1, y - .05); ln(g, x + .22, y - .075, x + .14, y - .05); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.3 + hitK * .4); box(g, -.035, -.52, .07, .8, .02, WOOD2); poly(g, [[-.2, -.44], [-.22, -.7], [-.06, -.82], [.14, -.8], [.23, -.62], [.18, -.42]], '#9a9080'); poly(g, [[-.12, -.68], [.0, -.76], [.08, -.62], [-.04, -.56]], '#c4bba8', false); g.restore(); } }); break;
    case 'seagod': hero(g, P, 1.12, wig, { robe: true, coat: '#1f8ad0', coat2: '#1568a8', hair: '#bff2ff', hairStyle: 'long', beard: '#bff2ff', skin: '#9fd8d8', belt: P.a, cape: '#0f4f8a', arm: -1.9 + hitK * .9, armB: -.5 - hitK * .5,
      back: g => { const f = Math.sin(T * 4) * .03; g.beginPath(); g.moveTo(-.34, .4); g.quadraticCurveTo(-.62, .05 + f, -.4, -.3); g.quadraticCurveTo(-.2, -.46 + f, -.12, -.24); g.quadraticCurveTo(-.3, -.26, -.3, .0); g.quadraticCurveTo(-.28, .3, .1, .4); g.closePath(); g.fillStyle = '#57c8f6'; g.fill(); g.stroke(); E(g, -.18, -.27 + f, .05, .04, '#fff', false); E(g, -.4, -.1, .035, .035, '#e6fbff', false); },
      chest: g => { for (const [x, y] of [[-.12, .18], [0, .22], [.12, .18], [-.06, .3], [.08, .31]]) { g.strokeStyle = '#8fe0ff'; g.lineWidth = .025; g.beginPath(); g.arc(x, y, .055, 0, Math.PI); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .045; E(g, 0, -.05, .06, .06, '#fff2c8'); },
      head: (g, x, y) => { for (const [q, h, w] of [[-.13, .2, .09], [.03, .32, .1], [.19, .2, .08]]) poly(g, [[x + q - w, y - .12], [x + q, y - .12 - h], [x + q + w, y - .12]], '#ff7f5e'); box(g, x - .21, y - .15, .44, .06, .02, GOLD); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.2 + hitK * .3); box(g, -.04, -.5, .08, .84, .02, '#ffd25a'); g.beginPath(); g.moveTo(-.25, -.86); g.lineTo(-.15, -.66); g.lineTo(-.07, -.62); g.lineTo(-.07, -.8); g.lineTo(0, -1); g.lineTo(.07, -.8); g.lineTo(.07, -.62); g.lineTo(.15, -.66); g.lineTo(.25, -.86); g.lineTo(.24, -.56); g.lineTo(.1, -.46); g.lineTo(-.1, -.46); g.lineTo(-.24, -.56); g.closePath(); g.fillStyle = '#ffe48a'; g.fill(); g.stroke(); g.restore(); if (atk > 0) E(g, x + .2, y - .6, .2, .2, 'rgba(120,220,255,.55)', false); } }); break;
    case 'judge': {
      E(g, 0, .34, .6, .16, 'rgba(255,240,140,.35)', false); for (const [x, y, r] of [[-.36, -.36, .22], [.34, -.38, .21], [0, -.46, .28], [-.16, -.28, .2], [.18, -.28, .2]]) E(g, x, y, r, r * .86, '#54588a'); E(g, 0, -.4, .4, .16, '#7a80b8', false);
      poly(g, [[-.02, -.26], [-.24, .1], [-.06, .1], [-.16, .44], [.2, .0], [.02, .0], [.14, -.26]], '#ffe95a'); poly(g, [[.02, -.2], [-.1, .06], [.0, .06], [-.04, .2], [.08, .03], [.0, .03], [.08, -.2]], '#fffdf0', false); for (const sg of [-1, 1]) poly(g, [[sg * .36, -.18], [sg * .28, .04], [sg * .36, .04], [sg * .3, .26], [sg * .48, -.02], [sg * .4, -.02], [sg * .46, -.18]], '#8fe0ff'); break; }
    case 'flyby': {
      g.save(); g.translate(-.02, -.12); g.rotate(-.12); g.scale(.86, .86); drakeTop(g, T, '#e8402a', '#b8241e', '#ffb03a'); g.restore(); for (const [x, y, r] of [[-.42, .4, .13], [-.16, .44, .17], [.14, .43, .19], [.42, .38, .15]]) { poly(g, [[x - r, y + .06], [x - r * .5, y - r * 1.5], [x, y - r * .5], [x + r * .4, y - r * 1.9], [x + r, y + .06]], '#ff7a1e'); poly(g, [[x - r * .5, y + .05], [x + r * .1, y - r], [x + r * .5, y + .05]], '#fff0a0', false); } break; }
    /* ---------------- the village rises */
    case 'sparkspirit': case 'healspirit': {
      const z = k === 'sparkspirit', [C1, C2, C3] = z ? ['#5fc8ff', '#2f7fe8', '#fff6a0'] : ['#ffd84a', '#f0a020', '#fffbe0'], b = Math.abs(Math.sin(T * 7)) * .05; g.save(); g.translate(0, -b); g.lineWidth = .05;
      E(g, 0, 0, .35, .35, z ? 'rgba(110,200,255,.3)' : 'rgba(255,225,110,.32)', false);
      if (z) { g.lineWidth = .045; for (const [x, y, r, q] of [[-.2, -.16, -.55, .8], [.2, -.16, .55, .8], [0, -.2, .04, 1.12]]) { g.save(); g.translate(x, y); g.rotate(r); g.scale(q, q); poly(g, [[-.13, .06], [-.09, -.2], [-.01, -.17], [.02, -.38], [.16, -.1], [.06, -.12], [.13, .06]], '#ffe23a'); g.restore(); } g.lineWidth = .05; }
      else { for (const sg of [-1, 1]) { g.beginPath(); g.moveTo(sg * .2, .02); g.quadraticCurveTo(sg * .58, -.32 + wig * .04, sg * .5, .06); g.quadraticCurveTo(sg * .38, .2, sg * .2, .12); g.closePath(); g.fillStyle = '#ffffff'; g.fill(); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .1; g.beginPath(); g.ellipse(0, -.38, .19, .065, 0, 0, TAU); g.stroke(); g.strokeStyle = '#fff3a0'; g.lineWidth = .055; g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; }
      E(g, 0, .02, .27, .25, C1); E(g, .02, .08, .18, .15, C3, false); box(g, -.17, .2, .12, .13, .04, C2); box(g, .06, .2, .12, .13, .04, C2); box(g, -.25, .1, .5, .06, .03, P.a, false);
      g.fillStyle = INK; g.fillRect(.02, -.08, .055, .1); g.fillRect(.14, -.08, .055, .1); g.fillStyle = '#fff'; g.fillRect(.045, -.08, .025, .035); g.fillRect(.165, -.08, .025, .035); g.strokeStyle = INK; g.lineWidth = .03; g.beginPath(); g.arc(.11, .05, .05, .2, 2.9); g.stroke(); if (!z) { box(g, -.05, .1, .05, .16, .015, '#ff5a6a', false); box(g, -.105, .155, .16, .05, .015, '#ff5a6a', false); }
      g.restore(); break; }
    case 'potboy': hero(g, P, .92, wig, { coat: '#e8d3a8', coat2: SKIN, pants: '#8a5a33', boots: SKIN, hair: '#2a1c18', belt: P.a, arm: -2.7 + hitK * 1.9, armB: .2,
      head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .14, .41, .07); E(g, x - .02, y - .23, .09, .07, '#2a1c18'); }, chest: g => { poly(g, [[-.2, -.12], [-.12, -.15], [.2, .06], [.2, .13]], '#7a5230', false); E(g, -.08, .02, .07, .07, '#a85a32'); },
      hold: atk > 0 ? null : (g, x, y) => { E(g, x, y - .12, .16, .15, '#b0623a'); box(g, x - .08, y - .3, .16, .07, .03, '#8a4626'); E(g, x - .05, y - .16, .04, .03, '#e8a070', false); g.strokeStyle = '#e8d8b0'; g.lineWidth = .035; ln(g, x, y - .3, x + .07, y - .42); g.strokeStyle = INK; E(g, x + .08, y - .44, .05, .05, Math.sin(T * 30) > 0 ? '#fff36b' : '#ff8a2a', false); } }); break;
    case 'axegirl': hero(g, P, 1, wig, { coat: '#b5432e', coat2: SKIN, pants: '#5a3a26', boots: '#d8c0a0', hair: '#e8862e', hairStyle: 'pony', cape: '#d8c6a6', belt: GOLD, arm: -2.4 + hitK * 2, armB: 2 - hitK * 1.6,
      head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .13, .41, .06); g.fillStyle = '#e04a3a'; g.fillRect(x + .02, y + .02, .16, .03); poly(g, [[x - .16, y - .12], [x - .26, y - .4], [x - .04, y - .16]], '#ffffff'); }, chest: g => { poly(g, [[-.2, -.15], [.02, -.15], [.2, .06], [.2, .13]], '#d8c6a6', false); },
      holdB: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(Math.PI - (2 - hitK * 1.6) + .5); axeFig(g, .55); g.restore(); }, hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(-.5 + hitK * 1.9); axeFig(g, .6); g.restore(); } }); break;
    case 'darter': hero(g, P, .96, wig, { coat: '#3f7a4a', coat2: SKIN, pants: '#8a6a3a', boots: SKIN, hair: '#1a1418', hairStyle: 'long', belt: P.a, arm: -1.75, armB: -1.4,
      head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .14, .41, .06); for (const [a, c] of [[-.5, '#ff6a3a'], [-.15, '#ffd23f'], [.2, '#4ac8ff']]) { g.save(); g.translate(x - .1, y - .14); g.rotate(a - .4); poly(g, [[-.045, 0], [-.055, -.24], [0, -.36], [.055, -.24], [.045, 0]], c); g.restore(); } g.fillStyle = '#e04a3a'; g.fillRect(x + .02, y + .02, .06, .025); },
      back: g => { box(g, -.32, -.2, .12, .34, .04, WOOD2); for (const x of [-.3, -.25]) { g.fillStyle = '#ff9a4a'; g.fillRect(x, -.28, .03, .1); } },
      front: g => { g.save(); g.translate(.15, -.31); g.rotate(.04 - hitK * .05); box(g, 0, -.035, .74, .07, .03, '#c9a24a'); for (const x of [.16, .36, .56]) box(g, x, -.045, .035, .09, .01, '#7a5a2a', false); g.restore(); if (atk > 0) E(g, .96, -.3, .07, .05, 'rgba(255,255,255,.8)', false); } }); break;
    case 'irondrake': bigDragon(g, P, .92, T, atk, hitK, false); g.save(); g.scale(.92, .92); g.lineWidth = .045; poly(g, [[-.02, -.1], [.2, -.12], [.22, .12], [.08, .24], [-.04, .12]], STEEL); g.fillStyle = '#fff'; g.fillRect(.02, -.07, .05, .14); E(g, .1, .04, .045, .045, P.a); poly(g, [[.06, -.52], [.2, -.66], [.36, -.54], [.38, -.42], [.08, -.4]], STEEL); poly(g, [[.14, -.6], [.02, -.82], [.24, -.66]], GOLD); g.fillStyle = INK; g.fillRect(.24, -.49, .1, .035); for (const [x, y] of [[-.14, -.02], [-.2, .12], [-.16, .24]]) E(g, x, y, .1, .075, STEEL2); g.restore(); break;
    case 'prince': hero(g, P, .94, wig, { coat: '#3a56c8', coat2: '#2a3f9a', pants: '#f4f0e4', boots: '#7a4a26', hair: '#f0c04a', cape: '#d8344a', belt: GOLD, arm: -1.55, armB: -1.35,
      chest: g => { poly(g, [[-.2, -.16], [.2, -.16], [.14, -.05], [-.14, -.05]], '#ffffff'); E(g, 0, -.08, .04, .04, '#ff4a5a', false); }, head: (g, x, y) => poly(g, [[x - .19, y - .11], [x - .22, y - .32], [x - .09, y - .21], [x + .02, y - .4], [x + .13, y - .21], [x + .25, y - .32], [x + .22, y - .11]], GOLD),
      front: g => { g.save(); g.translate(.24, -.12); box(g, -.18, -.04, .46, .09, .03, WOOD); g.lineWidth = .09; g.strokeStyle = INK; g.beginPath(); g.moveTo(.16, -.27); g.quadraticCurveTo(.34, 0, .16, .27); g.stroke(); g.strokeStyle = GOLD; g.lineWidth = .05; g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = .02; const p = atk > 0 ? .16 : -.06; ln(g, .16, -.27, p, 0); ln(g, p, 0, .16, .27); g.strokeStyle = INK; if (!(atk > 0)) poly(g, [[.3, -.05], [.44, 0], [.3, .05]], STEEL, false); g.restore(); } }); break;
    case 'bodyguard': hero(g, P, 1.18, wig, { bulk: 1.15, coat: STEEL, coat2: STEEL2, pants: '#2a3f9a', boots: '#4a5064', cape: '#d8344a', hair: '#8a4a26', hairStyle: 'long', belt: GOLD, arm: -.3 - hitK * 1.1, armB: .4,
      chest: g => { poly(g, [[-.12, -.14], [.12, -.14], [.08, .1], [-.08, .1]], '#3a56c8'); g.fillStyle = GOLD; g.fillRect(-.02, -.1, .04, .16); }, head: (g, x, y) => { g.fillStyle = GOLD; g.fillRect(x - .2, y - .14, .41, .06); },
      front: g => { g.save(); g.translate(.24 + hitK * .16, -.02); g.beginPath(); g.moveTo(-.18, -.32); g.lineTo(.2, -.32); g.lineTo(.2, .1); g.quadraticCurveTo(.16, .3, .01, .4); g.quadraticCurveTo(-.14, .3, -.18, .1); g.closePath(); g.fillStyle = '#3a56c8'; g.fill(); g.stroke(); g.strokeStyle = GOLD; g.lineWidth = .04; g.strokeRect(-.12, -.26, .26, .32); g.strokeStyle = INK; g.lineWidth = .04; poly(g, [[-.08, .02], [-.09, -.12], [-.03, -.05], [.01, -.18], [.05, -.05], [.11, -.12], [.1, .02]], GOLD, false); g.restore(); } }); break;
    case 'bonearmy': for (const [x, y, z] of [[-.34, -.18, .7], [.32, -.2, .7], [-.02, -.08, .8], [-.3, .22, .85], [.32, .22, .85]]) { g.save(); g.translate(x, y); g.scale(z, z); drawCritter(g, 'skel', o, T + x, atk, 0); g.restore(); } break;
    case 'ram': {
      const a = wig * .04; for (const [x, c] of [[-.42, P.b], [.02, P.b]]) { g.save(); g.translate(x, -.2); hero(g, P, .72, wig, { coat: '#8a5a3a', coat2: SKIN, pants: '#5a3a26', hair: '#c8902e', beard: '#c8902e', arm: -.2, belt: P.a, head: helmet(STEEL, c) }); g.restore(); }
      g.lineWidth = .055; g.save(); g.translate(hitK * .16, a * .4); box(g, -.76, -.08, 1.3, .32, .14, '#9a6436'); g.strokeStyle = '#6b4020'; g.lineWidth = .03; for (const y of [0, .1]) ln(g, -.66, y, .44, y + .01); g.strokeStyle = INK; g.lineWidth = .055; for (const x of [-.56, -.1, .28]) box(g, x, -.11, .1, .38, .03, P.a); E(g, -.76, .08, .08, .155, '#e2b878'); E(g, -.76, .08, .035, .08, '#b98a4a', false);
      box(g, .48, -.15, .24, .46, .1, STEEL); poly(g, [[.7, -.1], [.96, .08], [.7, .26]], STEEL2); for (const sg of [-1, 1]) { g.beginPath(); g.moveTo(.54, .08 + sg * .2); g.quadraticCurveTo(.5, .08 + sg * .46, .8, .08 + sg * .42); g.quadraticCurveTo(.62, .08 + sg * .36, .64, .08 + sg * .2); g.closePath(); g.fillStyle = CREAM; g.fill(); g.stroke(); } g.restore();
      for (const [x, c] of [[-.24, 0], [.22, 0]]) { g.save(); g.translate(x, .12); hero(g, P, .72, -wig, { coat: '#a86a42', coat2: SKIN, pants: '#5a3a26', hair: '#d8a03a', beard: '#d8a03a', arm: -1.9, armB: 1.9, belt: P.a, head: helmet(STEEL, P.a) }); g.restore(); } break; }
    case 'shotgun': hero(g, P, 1.04, wig, { bulk: 1.12, coat: '#8a4a2a', coat2: '#6e3a20', pants: '#3f4a5e', boots: '#2e2420', hair: '#7a4a2a', beard: '#7a4a2a', cape: P.b, belt: GOLD, arm: -1.45, armB: -1.25,
      head: (g, x, y) => { E(g, x, y - .12, .34, .08, '#5e3b20'); box(g, x - .19, y - .36, .38, .25, .08, '#7a4e2a'); g.fillStyle = P.a; g.fillRect(x - .19, y - .2, .38, .06); }, chest: g => { poly(g, [[-.22, -.12], [-.14, -.16], [.22, .06], [.22, .13]], '#4a2e1c', false); for (let i = 0; i < 4; i++) E(g, -.12 + i * .085, -.07 + i * .05, .025, .035, '#e0443a', false); },
      front: g => { g.save(); g.translate(.1 - hitK * .1, -.1); g.rotate(-.06 - hitK * .22); box(g, -.24, -.03, .26, .14, .05, WOOD2); box(g, 0, -.06, .5, .12, .04, '#5b6274'); poly(g, [[.46, -.07], [.76, -.18], [.76, .18], [.46, .07]], '#e0a83a'); E(g, .76, 0, .05, .17, '#2a2028'); g.restore(); if (atk > 0) { E(g, .92, -.16, .22, .2, 'rgba(255,170,60,.9)', false); E(g, .88, -.16, .11, .1, '#fff6c8', false); } } }); break;
    case 'driller': hero(g, P, 1.12, wig, { bulk: 1.22, coat: '#e0902e', coat2: '#c4762a', pants: '#4a5468', boots: '#2e2a34', hair: '#d8622a', beard: '#d8622a', belt: GOLD, arm: -1.5, armB: -1.1,
      back: g => { box(g, -.42, -.26, .2, .42, .05, STEEL2); E(g, -.36, -.32, .05, .05, '#ff5a3a'); for (const y of [-.16, -.02]) { g.fillStyle = P.a; g.fillRect(-.4, y, .16, .05); } }, head: (g, x, y) => { g.fillStyle = P.a; g.beginPath(); g.arc(x, y - .02, .23, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); box(g, x - .24, y - .06, .5, .06, .02, GOLD); E(g, x + .12, y - .15, .075, .075, '#fff9c0'); },
      front: g => { g.save(); g.translate(.2 + hitK * .08, -.06); box(g, -.12, -.15, .26, .3, .06, '#5b6274'); poly(g, [[.14, -.2], [.72, 0], [.14, .2]], STEEL); g.strokeStyle = '#5a6478'; g.lineWidth = .045; for (let i = 0; i < 4; i++) { const q = ((i / 4 + T * 1.6) % 1), x = .16 + q * .5, h = .2 * (1 - q); ln(g, x, -h, x + .07, h * .9); } g.strokeStyle = INK; box(g, .1, -.22, .08, .44, .03, GOLD); g.restore(); } }); break;
    case 'runegiant': hero(g, P, 1.68, wig * .6, { bulk: 1.3, skin: '#6a9ad8', coat: '#3a4a8a', coat2: '#6a9ad8', hairStyle: 'bald', beard: '#e8f0ff', pants: '#2c2f5c', boots: '#20244a', belt: GOLD, arm: -2.2 + hitK * 1.9,
      chest: g => { const q = .6 + .4 * Math.sin(T * 5); g.globalAlpha = q; g.strokeStyle = '#7fffe0'; g.lineWidth = .035; ln(g, 0, -.12, 0, .05); ln(g, 0, -.12, .08, -.05); ln(g, 0, -.03, .08, .03); ln(g, -.14, -.08, -.14, .04); ln(g, -.14, -.02, -.07, -.08); g.globalAlpha = 1; g.strokeStyle = INK; g.lineWidth = .03; poly(g, [[-.27, -.2], [-.12, -.2], [-.1, -.1], [-.28, -.08]], P.a); },
      head: (g, x, y) => { g.fillStyle = GOLD; g.fillRect(x - .2, y - .13, .41, .05); E(g, x + .03, y - .15, .05, .05, '#7fffe0'); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.5 + hitK * 1.3); box(g, -.03, -.5, .06, .66, .02, WOOD2); box(g, -.17, -.66, .34, .22, .05, '#8d93b8'); g.strokeStyle = '#7fffe0'; g.lineWidth = .03; ln(g, -.06, -.6, .06, -.5); ln(g, .06, -.6, -.06, -.5); g.strokeStyle = INK; g.restore(); } }); break;
    case 'bombtower': {
      g.lineWidth = .06; for (const x of [-.52, .38]) box(g, x, -.5, .14, 1.02, .04, WOOD2); g.strokeStyle = WOOD2; g.lineWidth = .07; ln(g, -.42, .46, .44, -.3); ln(g, .44, .46, -.42, -.3); g.strokeStyle = INK; g.lineWidth = .06; box(g, -.66, .4, 1.32, .16, .05, WOOD);
      g.save(); g.translate(0, -.72); hero(g, P, .72, 0, { coat: '#d8b888', coat2: SKIN, hair: '#2a1c18', arm: -2.7 + hitK * 2, head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .13, .41, .07); }, hold: atk > 0 ? null : (g, x, y) => { E(g, x, y - .14, .15, .15, '#2b2638'); E(g, x + .06, y - .32, .05, .05, Math.sin(T * 30) > 0 ? '#fff36b' : '#ff8a2a', false); } }); g.restore(); g.lineWidth = .06;
      box(g, -.68, -.56, 1.36, .32, .06, '#a77445'); for (const x of [-.5, -.17, .17, .5]) { g.strokeStyle = '#7a4e2a'; g.lineWidth = .035; ln(g, x, -.52, x, -.28); } g.strokeStyle = INK; g.lineWidth = .06; box(g, -.68, -.44, 1.36, .08, .03, P.a); for (const [x, y] of [[-.36, .28], [-.1, .32], [-.24, .1]]) { E(g, x, y, .13, .13, '#2b2638'); E(g, x - .04, y - .05, .035, .03, '#8a86a0', false); } break; }
    case 'buffalo': {    // a young water buffalo with a village flag
      g.save(); g.scale(1.02, 1.02); g.lineWidth = .048; const a = wig * .05, C1 = '#6a6478', C2 = '#4a455a';
      for (const x of [-.32, .12]) { box(g, x + a, .06, .1, .27, .03, C2); } g.strokeStyle = INK; g.lineWidth = .05; ln(g, -.42, -.1, -.54, .1 + wig * .03); g.lineWidth = .048; E(g, -.04, -.02, .42, .24, C1); E(g, .02, .1, .28, .1, '#8f889e', false); for (const x of [-.24, .2]) { box(g, x - a, .08, .11, .27, .03, C1); box(g, x - a, .29, .11, .06, .02, '#221c2a'); }
      poly(g, [[-.26, -.24], [.1, -.25], [.14, .02], [-.3, .02]], P.a); g.fillStyle = GOLD; g.fillRect(-.28, -.02, .41, .04); E(g, .4, -.12, .19, .17, C1); E(g, .52, -.03, .12, .1, '#a29bb0'); E(g, .57, -.04, .02, .025, INK, false); E(g, .49, -.02, .018, .022, INK, false); E(g, .43, -.17, .035, .045, '#fff', false); g.fillStyle = INK; g.fillRect(.435, -.19, .025, .05);
      for (const [w, c] of [[.17, INK], [.1, '#f6edd2']]) { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(.33, -.27); g.quadraticCurveTo(.12, -.34, .02, -.56); g.stroke(); g.beginPath(); g.moveTo(.46, -.28); g.quadraticCurveTo(.68, -.34, .7, -.58); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .045; E(g, .19, -.12, .1, .05, C2, true, .3); g.strokeStyle = '#d8344a'; g.lineWidth = .05; ln(g, .24, .06, .32, .1); g.strokeStyle = INK; E(g, .3, .14, .055, .06, GOLD); g.restore(); break; }
    case 'bigbro': hero(g, P, 1.5, wig * .7, { bulk: 1.32, coat: '#d8a24a', coat2: SKIN, pants: '#5a4632', boots: SKIN, hair: '#1f1716', beard: '#1f1716', belt: '#c8342e', arm: -2.4 + hitK * 2, armB: .5,
      chest: g => { poly(g, [[-.07, -.16], [.1, -.16], [.05, .08], [-.03, .08]], SKIN, false); poly(g, [[-.27, -.16], [-.1, -.17], [.22, .1], [.1, .1]], P.a, false); }, head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .14, .41, .07); poly(g, [[x - .18, y - .12], [x - .36, y - .2 + wig * .02], [x - .32, y - .04]], P.a); }, hold: (g, x, y) => club(g, x, y, .5 + hitK * 1.4, .56, .15) }); break;
    case 'brothers': g.save(); g.translate(0, -.1); g.scale(.92, .92); drawCritter(g, 'bigbro', o, T, atk, 0); g.restore(); for (const x of [-.52, .5]) { g.save(); g.translate(x, .3); g.scale(.88, .88); drawCritter(g, 'sling', o, T + x, 0, 0); g.restore(); } break;
    case 'bowler': hero(g, P, 1.6, wig * .6, { bulk: 1.34, skin: '#8a7ad8', coat: '#6a4a34', coat2: '#8a7ad8', hairStyle: 'bald', pants: '#4a3426', boots: '#8a7ad8', belt: P.a, arm: -2.3 + hitK * 2.1, armB: .5,
      chest: g => { poly(g, [[-.27, -.16], [-.12, -.17], [.2, .1], [.06, .1]], '#a87a4a', false); }, head: (g, x, y) => { for (const sg of [-1, 1]) E(g, x + sg * .2, y - .02, .06, .08, '#8a7ad8'); g.fillStyle = '#5a4aa0'; g.fillRect(x + .01, y - .09, .2, .035); poly(g, [[x + .05, y + .08], [x + .09, y - .01], [x + .13, y + .08]], '#fff', false); E(g, x - .02, y - .21, .06, .06, P.a); },
      hold: atk > 0 ? null : (g, x, y) => { E(g, x + .02, y - .2, .25, .24, '#8d8a96'); E(g, x - .05, y - .28, .1, .07, '#c4c8d0', false); g.strokeStyle = '#5e5a6a'; g.lineWidth = .025; ln(g, x + .04, y - .14, x + .16, y - .24); g.strokeStyle = INK; } }); break;
    case 'stormdrake': { const Q = Object.assign({}, P, { m: '#2f6fd8', b: '#1f3f9a' }); bigDragon(g, Q, 1.08, T, atk, hitK, false); g.strokeStyle = '#eaffff'; g.lineWidth = .04; for (let i = 0; i < 4; i++) { const a = T * 4 + i * 1.6, r = .34 + (i % 2) * .2; g.beginPath(); g.moveTo(Math.cos(a) * r, Math.sin(a) * r * .8 - .1); g.lineTo(Math.cos(a + .3) * (r + .1), Math.sin(a + .3) * (r + .1) * .8 - .1); g.lineTo(Math.cos(a + .5) * r, Math.sin(a + .5) * r * .8 - .1); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .05; for (const [x, y] of [[-.18, -.24], [-.28, -.08]]) poly(g, [[x, y], [x - .16, y - .1], [x - .08, y - .12], [x - .2, y - .26], [x + .02, y - .1], [x - .04, y - .08]], '#ffe23a'); break; }
    case 'rebels': hero(g, P, 1.02, wig, { bulk: 1.1, coat: '#7a4a2e', coat2: SKIN, pants: '#3f3226', boots: SKIN, hair: '#1f1716', beard: '#1f1716', belt: P.a, arm: -2.4 + hitK * 2,
      chest: g => { poly(g, [[-.07, -.16], [.09, -.16], [.04, .08], [-.02, .08]], SKIN, false); }, head: (g, x, y) => { g.fillStyle = '#c8342e'; g.fillRect(x - .2, y - .14, .41, .075); poly(g, [[x - .18, y - .12], [x - .36, y - .06 + wig * .03], [x - .3, y + .04]], '#c8342e'); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.3 + hitK * 1.2); box(g, -.03, -.12, .06, .26, .02, WOOD2); poly(g, [[-.04, -.12], [.05, -.12], [.13, -.5], [.02, -.62], [-.05, -.4]], STEEL); g.restore(); } }); break;
    case 'lassogirl': { horse(g, P, 1.26, wig, '#e8dcc8', '#c4b294', '#a8562e'); g.save(); g.translate(-.04, -.4); hero(g, P, .82, 0, { coat: '#c8483a', coat2: '#f4ead4', pants: '#4a5a8a', boots: '#5e3b20', hair: '#3a1f1a', hairStyle: 'long', belt: GOLD, arm: -2.8 + hitK * 1.4, armB: .1, chest: g => { poly(g, [[-.12, -.16], [.12, -.16], [0, .04]], P.a, false); }, head: (g, x, y) => { E(g, x, y - .13, .36, .08, '#a8743a'); box(g, x - .16, y - .34, .32, .22, .08, '#b9843f'); g.fillStyle = P.a; g.fillRect(x - .16, y - .19, .32, .05); } }); g.restore();
      const a = T * 9, x = .02, y = -.98; g.strokeStyle = INK; g.lineWidth = .09; g.beginPath(); g.ellipse(x + Math.cos(a) * .05, y, .36, .12, Math.sin(a) * .2, 0, TAU); g.stroke(); g.strokeStyle = '#e8c878'; g.lineWidth = .045; g.stroke(); ln(g, .08, -.7, x + Math.cos(a) * .3, y + Math.sin(a) * .1); g.strokeStyle = INK; break; }
    case 'cannoncart': case 'cartgun': {
      const mv = k === 'cannoncart', a = wig * .03; g.lineWidth = .06; if (mv) { poly(g, [[-.74, .16], [-.6, -.28], [.56, -.28], [.74, .16]], '#4b5470'); box(g, -.74, .08, 1.48, .12, .04, P.a); for (const x of [-.52, -.16, .2, .52]) E(g, x, -.12, .035, .035, GOLD, false); for (const x of [-.42, .42]) { E(g, x, .3 + a, .22, .22, WOOD2); E(g, x, .3 + a, .13, .13, '#a8703e'); g.strokeStyle = WOOD2; g.lineWidth = .04; for (const q of [0, 1.05, 2.1]) ln(g, x - Math.cos(q + T * 2) * .13, .3 + a - Math.sin(q + T * 2) * .13, x + Math.cos(q + T * 2) * .13, .3 + a + Math.sin(q + T * 2) * .13); g.strokeStyle = INK; g.lineWidth = .06; E(g, x, .3 + a, .045, .045, GOLD); } }
      else { E(g, 0, .34, .7, .18, '#6b5a48'); for (const [x, r] of [[-.5, .3], [.46, -.4]]) { g.save(); g.translate(x, .3); g.rotate(r); E(g, 0, 0, .2, .1, WOOD2); g.restore(); } box(g, -.5, .02, 1, .28, .06, WOOD); box(g, -.5, .1, 1, .08, .03, P.a); }
      g.save(); g.translate(-.04, -.32); g.rotate(-.14 + (atk > 0 ? .1 : 0)); box(g, -.4 - hitK * .1, -.2, .98, .4, .17, '#3a3f52'); box(g, -.32 - hitK * .1, -.14, .74, .08, .04, '#7782a2', false); for (const x of [-.2, .14]) box(g, x - hitK * .1, -.22, .1, .44, .04, GOLD); box(g, .48 - hitK * .1, -.25, .15, .5, .06, GOLD); E(g, .64 - hitK * .1, 0, .06, .15, '#14121a'); g.restore();
      if (atk > 0) { E(g, .84, -.44, .2, .17, 'rgba(255,190,90,.9)', false); E(g, .8, -.44, .1, .09, '#fff6c8', false); } break; }
    case 'shieldline': hero(g, P, 1, wig, { coat: '#c8342e', coat2: '#a02a28', pants: '#4a3a2e', hair: '#2a1c18', belt: GOLD, arm: -1.2 - hitK * .3, armB: .4,
      head: (g, x, y) => { poly(g, [[x - .32, y - .06], [x, y - .34], [x + .32, y - .06]], '#d8b45a'); E(g, x, y - .34, .05, .05, '#c8342e'); }, hold: (g, x, y) => spear(g, x, y, 1.1 + hitK * .4, .72, .2),
      front: g => { g.save(); g.translate(.17, .03); box(g, -.16, -.27, .34, .54, .08, '#a8703e'); g.strokeStyle = GOLD; g.lineWidth = .04; g.strokeRect(-.11, -.22, .24, .44); g.strokeStyle = INK; g.lineWidth = .05; E(g, .01, 0, .09, .09, P.a); E(g, .01, 0, .035, .035, GOLD, false); g.restore(); } }); break;
    case 'ricepot': {    // the village's great pot over a fire, rice heaped up
      g.lineWidth = .06; const f = Math.sin(T * 12) * .05; for (const [x, h, c] of [[-.3, .34, '#ff7a1e'], [.02, .46, '#ffb52e'], [.3, .36, '#ff7a1e']]) poly(g, [[x - .16, .5], [x - .06 + f, .5 - h * .7], [x, .5 - h * .5], [x + .06 - f, .5 - h], [x + .16, .5]], c, false); for (const x of [-.46, .3]) box(g, x, .4, .24, .14, .05, '#8d8a96'); g.save(); g.translate(0, .5); g.rotate(.1); box(g, -.42, -.04, .84, .09, .04, WOOD2); g.restore();
      g.beginPath(); g.moveTo(-.58, -.18); g.quadraticCurveTo(-.66, .34, 0, .36); g.quadraticCurveTo(.66, .34, .58, -.18); g.closePath(); g.fillStyle = '#4a4458'; g.fill(); g.stroke(); box(g, -.48, .02, .96, .08, .03, P.a); E(g, 0, -.2, .6, .16, '#6a6478'); E(g, 0, -.3, .48, .22, '#ffffff'); for (let i = 0; i < 9; i++) E(g, Math.cos(i * 2.4) * .3, -.3 + Math.sin(i * 2.4) * .12, .035, .022, '#e2dccb', false); g.save(); g.translate(.3, -.36); g.rotate(.6); box(g, -.03, -.56, .06, .6, .02, WOOD); g.restore(); g.globalAlpha = .55; for (let i = 0; i < 3; i++) { const q = (T * .7 + i / 3) % 1; g.globalAlpha = .5 * (1 - q); E(g, -.2 + i * .2 + Math.sin(T * 3 + i) * .05, -.5 - q * .5, .1 + q * .08, .08 + q * .06, '#ffffff', false); } g.globalAlpha = 1; break; }
    case 'smith': hero(g, P, 1.02, wig, { bulk: 1.2, skin: '#d99a6c', coat: '#6b4226', coat2: '#d99a6c', pants: '#3a3a4a', boots: '#2a1c18', hair: '#241a1a', beard: '#241a1a', belt: P.a, arm: -2.7 + hitK * 2.2, armB: -.6,
      chest: g => { poly(g, [[-.16, -.15], [.14, -.15], [.2, .28], [-.2, .28]], '#a86a3a'); g.fillStyle = GOLD; g.fillRect(-.04, -.08, .08, .05); }, head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .14, .41, .07); }, holdB: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(1.3); box(g, -.025, -.32, .05, .34, .02, '#5b6274'); box(g, -.08, -.52, .16, .22, .04, '#ff8a2a'); E(g, 0, -.41, .05, .07, '#fff0a0', false); g.restore(); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.2 + hitK * 1.3); box(g, -.03, -.36, .06, .48, .02, WOOD); box(g, -.18, -.54, .36, .2, .04, STEEL2); g.fillStyle = '#dfe6f0'; g.fillRect(-.15, -.52, .28, .04); g.restore(); }, front: g => { if (atk > 0) for (let i = 0; i < 5; i++) E(g, .34 + Math.cos(i * 1.3) * .16, .02 + Math.sin(i * 1.3) * .14, .03, .03, '#ffe06a', false); } }); break;
    case 'herald': hero(g, P, 1, wig, { coat: '#d8342e', coat2: '#a82824', pants: '#f0e2c0', boots: '#3a2a26', hair: '#1f1716', cape: GOLD, belt: GOLD, arm: -1.9 + hitK * .8, armB: .4,
      chest: g => { box(g, -.1, -.12, .2, .16, .03, GOLD); g.fillStyle = '#d8342e'; g.fillRect(-.05, -.08, .1, .08); }, head: (g, x, y) => { box(g, x - .16, y - .32, .34, .2, .06, '#1f1a2a'); for (const sg of [-1, 1]) box(g, x + .01 + sg * .27 - .11, y - .19, .22, .06, .03, '#1f1a2a'); E(g, x + .06, y - .2, .035, .035, GOLD, false); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.12 + hitK * .7); box(g, -.025, -.98, .05, 1.2, .02, WOOD); poly(g, [[-.05, -.96], [.05, -.96], [0, -1.12]], GOLD); const w = i => Math.sin(T * 6 - i * 1.4) * .035; g.beginPath(); g.moveTo(-.02, -.94); for (let i = 1; i <= 5; i++) g.lineTo(-i * .12, -.94 + w(i)); for (let i = 5; i >= 0; i--) g.lineTo(-i * .12 - .02, -.5 + w(i) + (i === 5 ? .06 : 0)); g.closePath(); g.fillStyle = P.a; g.fill(); g.stroke(); E(g, -.32, -.72 + w(2), .1, .1, GOLD); g.restore(); } }); break;
    /* their spells */
    case 'snowball': E(g, 0, 0, .52, .5, '#e8f7ff'); E(g, .1, .14, .36, .3, '#bfe2f8', false); E(g, -.16, -.18, .22, .17, '#ffffff', false); for (const [x, y, r] of [[-.5, .34, .13], [.46, .36, .15], [.52, -.26, .1], [-.5, -.32, .08]]) E(g, x, y, r, r, '#f4fbff'); g.strokeStyle = '#8fc8ec'; g.lineWidth = .04; for (let i = 0; i < 3; i++) { const a = i * Math.PI / 3 + .3; ln(g, Math.cos(a) * .22, Math.sin(a) * .22, -Math.cos(a) * .22, -Math.sin(a) * .22); } g.strokeStyle = INK; break;
    case 'rollbarrel': rollBarrel(g, .5, .32, .4); g.save(); g.translate(.06, -.42); hero(g, P, .62, 0, { coat: '#9a7048', coat2: '#7a5434', hair: '#3a2a20', arm: -2.4, head: helmet(STEEL, P.a) }); g.restore(); break;
    case 'vines': { E(g, 0, .3, .54, .18, '#5a4028'); for (const [x, h, sg] of [[-.34, .62, 1], [-.08, .92, -1], [.16, .84, 1], [.38, .56, -1]]) { for (const [w, c] of [[.17, INK], [.11, '#3f9a3a']]) { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, .32); g.bezierCurveTo(x + sg * .26, .32 - h * .4, x - sg * .26, .32 - h * .7, x + sg * .1, .32 - h); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .035; for (const q of [.35, .7]) poly(g, [[x + sg * .04, .32 - h * q], [x + sg * .24, .24 - h * q], [x + sg * .08, .42 - h * q]], '#8fe05a'); } for (const [x, y] of [[-.22, -.3], [.28, -.42]]) { for (let i = 0; i < 5; i++) E(g, x + Math.cos(i * 1.257) * .07, y + Math.sin(i * 1.257) * .07, .05, .05, '#ff7ab8', false); E(g, x, y, .035, .035, '#ffe95a', false); } break; }
    case 'digbomb': E(g, 0, .1, .4, .4, '#2b2638'); break;
    /* ---------------- against smoke: light, sharp eyes and wind */
    /* ---------------- tricks from the card table */
    case 'mirrorknight': hero(g, P, 1.3, wig, { bulk: 1.18, coat: '#dfe9f6', coat2: '#a9bcd6', pants: '#7f8fae', boots: '#4d5a78', cape: P.m, noFace: true, belt: P.a, armB: 2.7 - hitK * 1.8, arm: -.9,
      chest: g => { poly(g, [[-.16, -.13], [.16, -.13], [.12, .06], [0, .14], [-.12, .06]], P.a); poly(g, [[-.09, -.09], [.0, -.09], [-.05, .05]], '#ffffff', false); },
      head: (g, x, y) => { box(g, x - .21, y - .22, .43, .41, .12, '#dfe9f6'); box(g, x - .02, y - .06, .23, .08, .03, '#2f3f66'); E(g, x + .12, y - .02, .05, .025, '#8ff0ff', false); poly(g, [[x - .06, y - .2], [x + .02, y - .5], [x + .1, y - .2]], P.a); },
      holdB: (g, x, y) => sword(g, x, y, Math.PI - (2.7 - hitK * 1.8) + .25, .62),
      front: g => { g.save(); g.translate(.3, .04); E(g, 0, 0, .27, .37, GOLD); const q = g.createLinearGradient(-.2, -.3, .2, .3); q.addColorStop(0, '#ffffff'); q.addColorStop(.45, '#8fe0ff'); q.addColorStop(1, '#4a8ad8'); g.fillStyle = q; g.beginPath(); g.ellipse(0, 0, .19, .29, 0, 0, TAU); g.fill(); g.stroke(); const z = Math.sin(T * 1.6) * .1; poly(g, [[-.1, .06 + z], [.08, -.2 + z], [.12, -.14 + z], [-.06, .12 + z]], 'rgba(255,255,255,.9)', false); for (const a of [0, 1.57, 3.14, 4.71]) E(g, Math.cos(a) * .23, Math.sin(a) * .33, .035, .035, '#ff5a8a', false); g.restore(); } }); break;
    case 'holyguard': hero(g, P, 1.14, wig, { bulk: 1.05, coat: '#fffaf0', coat2: '#e8dcc0', pants: '#d8c49a', boots: '#b8862e', cape: P.a, hair: '#ffd86a', hairStyle: 'long', belt: GOLD, arm: -2.3 + hitK * 2, armB: .5,
      back: g => { g.save(); g.lineWidth = .1; g.strokeStyle = '#fff3a0'; g.beginPath(); g.arc(.02, -.4, .33, 0, TAU); g.stroke(); g.strokeStyle = GOLD; g.lineWidth = .045; g.stroke(); for (let i = 0; i < 8; i++) { const a = i * TAU / 8 + T * .4; ln(g, .02 + Math.cos(a) * .36, -.4 + Math.sin(a) * .36, .02 + Math.cos(a) * .46, -.4 + Math.sin(a) * .46); } g.restore(); g.strokeStyle = INK; },
      chest: g => { g.fillStyle = P.a; g.fillRect(-.03, -.13, .07, .22); g.fillRect(-.1, -.06, .21, .07); }, head: (g, x, y) => { box(g, x - .2, y - .16, .41, .07, .03, GOLD); E(g, x + .02, y - .13, .035, .035, '#ff5a6a', false); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.35 + hitK * 1.8); box(g, -.03, -.5, .06, .62, .02, WOOD); box(g, -.15, -.62, .3, .2, .05, '#fff0b8'); box(g, -.17, -.56, .34, .07, .02, GOLD); g.restore(); } }); break;
    case 'moonblade': hero(g, P, 1.1, wig, { coat: '#b81f3c', coat2: '#8a1230', pants: '#2a1430', boots: '#1a0c20', cape: '#4a0f2a', hair: '#1a1020', hairStyle: 'pony', skin: '#f8dccb', belt: P.a, arm: -2 + hitK * 2.4, armB: .7,
      back: g => { g.save(); g.translate(-.04, -.34); g.beginPath(); g.arc(0, 0, .42, .8, TAU - 1.1); g.quadraticCurveTo(-.12, -.02, .29, .3); g.closePath(); g.fillStyle = '#ff5a6e'; g.fill(); g.stroke(); g.restore(); },
      chest: g => { poly(g, [[-.17, -.15], [.02, .06], [.15, -.15]], '#fff0e8'); g.fillStyle = P.a; g.fillRect(-.19, .14, .38, .04); }, head: (g, x, y) => { g.fillStyle = '#ff3a55'; g.fillRect(x - .2, y - .12, .41, .055); g.fillRect(x + .06, y + .02, .035, .06); poly(g, [[x - .2, y - .12], [x - .4, y - .2 + wig * .04], [x - .34, y - .06]], '#ff3a55'); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.9 + hitK * 1.6); g.beginPath(); g.moveTo(-.04, .1); g.quadraticCurveTo(-.02, -.5, .34, -.74); g.quadraticCurveTo(.2, -.34, .06, .1); g.closePath(); g.fillStyle = '#ffe6ee'; g.fill(); g.stroke(); g.strokeStyle = '#ff2a4a'; g.lineWidth = .035; g.beginPath(); g.moveTo(.0, -.05); g.quadraticCurveTo(.04, -.42, .28, -.66); g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; box(g, -.1, .06, .2, .05, .02, GOLD); box(g, -.03, .1, .06, .15, .02, '#3a1020'); g.restore(); } }); break;
    case 'reaper': hero(g, P, 1.36, wig, { robe: true, coat: '#2b2342', coat2: '#3d3160', hood: '#2b2342', noFace: true, skin: '#e8e2f0', belt: P.a, arm: -1.9 + hitK * 2.1, armB: -.5 + hitK * .6,
      back: g => { for (let i = 0; i < 4; i++) { const x = -.24 + i * .15; poly(g, [[x, .3], [x + .07, .52 + Math.sin(T * 4 + i) * .06], [x + .14, .3]], '#2b2342'); } },
      chest: g => { g.strokeStyle = '#e8e2f0'; g.lineWidth = .035; for (const y of [-.06, .0]) { g.beginPath(); g.moveTo(-.09, y); g.lineTo(.09, y); g.stroke(); } ln(g, 0, -.1, 0, .05); g.strokeStyle = INK; },
      head: (g, x, y) => { E(g, x + .04, y + .01, .15, .165, '#f2ecf8'); box(g, x - .02, y + .1, .13, .08, .02, '#f2ecf8'); E(g, x - .005, y, .045, .055, INK, false); E(g, x + .105, y, .045, .055, INK, false); g.globalCompositeOperation = 'lighter'; for (const q of [-.005, .105]) glow(g, x + q, y, .09, '255,60,110', .9); g.globalCompositeOperation = 'source-over'; E(g, x - .003, y, .02, .022, '#ff9ac0', false); E(g, x + .107, y, .02, .022, '#ff9ac0', false); g.lineWidth = .022; for (const q of [0, .04, .08]) ln(g, x + q, y + .11, x + q, y + .16); g.lineWidth = .05; },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.5 + hitK * 1.3); box(g, -.03, -.72, .06, 1.1, .02, '#5a3f2e'); g.beginPath(); g.moveTo(-.06, -.7); g.quadraticCurveTo(.4, -.86, .66, -.4); g.quadraticCurveTo(.34, -.6, -.04, -.54); g.closePath(); g.fillStyle = '#d6dcf0'; g.fill(); g.stroke(); g.strokeStyle = P.a; g.lineWidth = .04; g.beginPath(); g.moveTo(.02, -.66); g.quadraticCurveTo(.36, -.76, .58, -.48); g.stroke(); g.strokeStyle = INK; g.restore(); } }); break;
    case 'spellsage': hero(g, P, 1.06, wig, { robe: true, coat: '#2f55c8', coat2: '#4a78ec', skin: SKIN, hair: '#f4f4ff', hairStyle: 'long', beard: '#f4f4ff', belt: P.a, arm: -1.7 - hitK * .5, armB: -1.1,
      chest: g => { poly(g, [[-.05, -.15], [.05, -.15], [.09, .37], [-.09, .37]], P.a, false); for (const [x, y] of [[-.15, .1], [.16, .2], [-.18, .28]]) { g.fillStyle = '#ffe95a'; g.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - 1.57, r = i % 2 ? .02 : .05; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.fill(); } },
      head: (g, x, y) => { poly(g, [[x - .27, y - .1], [x + .27, y - .1], [x + .1, y - .22], [x + .02, y - .56], [x - .16, y - .22]], '#2f55c8'); poly(g, [[x - .17, y - .2], [x + .11, y - .2], [x + .15, y - .13], [x - .2, y - .13]], P.a, false); E(g, x + .02, y - .56, .05, .05, '#ffe95a'); },
      holdB: (g, x, y) => { g.save(); g.translate(x + .02, y - .02); poly(g, [[-.2, -.12], [0, -.07], [.2, -.12], [.2, .1], [0, .15], [-.2, .1]], '#8a3a2a'); poly(g, [[-.17, -.12], [0, -.08], [0, .1], [-.17, .06]], '#fff6dc', false); poly(g, [[.17, -.12], [0, -.08], [0, .1], [.17, .06]], '#f0e2bc', false); g.restore(); },
      front: g => { const cs = ['#ff6fb0', '#ffe95a', '#7dffb0']; for (let i = 0; i < 3; i++) { const a = T * 1.8 + i * TAU / 3, x = .04 + Math.cos(a) * .52, y = -.22 + Math.sin(a) * .2; g.lineWidth = .035; box(g, x - .08, y - .115, .16, .23, .025, cs[i]); box(g, x - .045, y - .075, .09, .15, .015, '#ffffff', false); E(g, x, y, .025, .04, cs[i], false); } g.lineWidth = .05; } }); break;
    case 'trapper': hero(g, P, 1.02, wig, { coat: '#3f9a55', coat2: '#2f7a42', pants: '#6a4a2e', boots: '#3a2618', hair: '#e8742a', hairStyle: 'pony', belt: P.a, arm: -1.5, armB: .3,
      back: g => { box(g, -.42, -.2, .26, .34, .07, '#8a5a33'); for (const [x, c] of [[-.4, '#b56cff'], [-.31, '#ff6fb0']]) { g.save(); g.translate(x, -.26); g.rotate(-.2); box(g, -.02, -.1, .13, .19, .02, c); g.restore(); } },
      chest: g => { g.strokeStyle = '#6a4a2e'; g.lineWidth = .05; ln(g, -.17, -.13, .16, .06); g.strokeStyle = INK; }, head: (g, x, y) => { poly(g, [[x - .27, y - .08], [x + .3, y - .08], [x + .14, y - .17], [x + .06, y - .32], [x - .14, y - .3], [x - .18, y - .16]], '#2f7a42'); poly(g, [[x - .12, y - .24], [x - .34, y - .46], [x - .2, y - .18]], '#ff5a5a'); },
      hold: (g, x, y) => { g.save(); g.translate(x - hitK * .06, y); box(g, -.12, -.05, .44, .08, .02, WOOD); g.strokeStyle = INK; g.lineWidth = .09; g.beginPath(); g.moveTo(.2, -.2); g.quadraticCurveTo(.34, 0, .2, .18); g.stroke(); g.strokeStyle = P.a; g.lineWidth = .045; g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; g.restore(); },
      holdB: (g, x, y) => { g.save(); g.translate(x, y + .06); g.rotate(-.25 + wig * .06); box(g, -.09, -.12, .18, .25, .03, '#6a2fb0'); box(g, -.055, -.085, .11, .18, .02, '#b56cff', false); E(g, 0, 0, .03, .045, '#ffe95a', false); g.restore(); } }); break;
    case 'sealstone': {    // a stone giant asleep, wrapped in chains and paper seals
      g.lineWidth = .06; box(g, -.66, .32, 1.32, .24, .05, '#6f6a80'); box(g, -.54, .2, 1.08, .16, .04, '#8d889c');
      poly(g, [[-.46, .22], [-.5, -.24], [-.3, -.5], [.3, -.5], [.5, -.24], [.46, .22]], '#a29db2'); poly(g, [[-.46, .22], [-.5, -.24], [-.3, -.5], [-.16, -.5], [-.24, .22]], '#c2bdd0', false); box(g, -.24, -.86, .48, .42, .12, '#a29db2'); box(g, -.2, -.82, .14, .3, .06, '#c2bdd0', false);
      const q = .55 + .45 * Math.sin(T * 3); g.strokeStyle = INK; for (const x of [-.1, .1]) { g.globalCompositeOperation = 'lighter'; glow(g, x, -.64, .16, '255,120,40', q); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#ffb04a'; g.fillRect(x - .055, -.66, .11, .035); } ln(g, -.09, -.53, .09, -.53);
      box(g, -.44, -.08, .3, .24, .07, '#8d889c'); box(g, .14, -.08, .3, .24, .07, '#8d889c');
      for (const [a, b, c, e] of [[-.5, -.3, .48, .16], [.5, -.3, -.48, .16]]) { g.lineCap = 'round'; g.strokeStyle = INK; g.lineWidth = .13; ln(g, a, b, c, e); g.strokeStyle = GOLD; g.lineWidth = .075; g.setLineDash([.09, .07]); ln(g, a, b, c, e); g.setLineDash([]); } g.strokeStyle = INK; g.lineWidth = .04;
      E(g, 0, -.07, .15, .15, P.a); poly(g, [[0, -.17], [.07, -.03], [-.07, -.03]], '#ffffff', false);
      for (const [x, y, r] of [[-.36, -.36, -.2], [.36, -.36, .2], [-.3, .16, .1], [.3, .16, -.1]]) { g.save(); g.translate(x, y); g.rotate(r + Math.sin(T * 2 + x * 5) * .05); box(g, -.065, -.04, .13, .27, .01, '#fff2b0'); g.strokeStyle = '#d8302a'; g.lineWidth = .03; ln(g, -.02, .02, .03, .08); ln(g, .03, .08, -.03, .13); ln(g, -.03, .13, .02, .18); g.restore(); } break; }
    case 'sealgod': hero(g, P, 1.9, wig * .5, { bulk: 1.42, skin: '#c89a4a', coat: '#b8863a', coat2: '#e0b458', pants: '#3a2a6a', boots: '#e0b458', hairStyle: 'bald', noFace: true, belt: P.a, arm: -.7 - hitK * 1.7, armB: .7 - hitK * .6,
      back: g => { for (const a of [.0, 2.2]) { g.strokeStyle = INK; g.lineWidth = .08; g.beginPath(); g.arc(-.02, -.2, .56, a + T * .5, a + T * .5 + 1.9); g.stroke(); g.strokeStyle = GOLD; g.lineWidth = .045; g.stroke(); } g.strokeStyle = INK; g.lineWidth = .03; },
      chest: g => { poly(g, [[-.27, -.15], [.27, -.15], [.17, .05], [-.17, .05]], '#ffd86a'); E(g, 0, -.05, .085, .085, P.a); E(g, -.02, -.07, .03, .03, '#ffffff', false); },
      head: (g, x, y) => { for (const q of [-1, 1]) { poly(g, [[x + .02 + q * .16, y - .14], [x + .02 + q * .42, y - .3], [x + .02 + q * .36, y - .58], [x + .02 + q * .28, y - .36], [x + .02 + q * .12, y - .26]], '#f4ead0'); } box(g, x - .2, y - .22, .44, .42, .12, '#8a5a24'); box(g, x - .13, y - .16, .3, .32, .08, '#e8bc62'); E(g, x + .02, y - .24, .05, .06, '#ff4a5a'); g.fillStyle = '#5a3a14'; g.fillRect(x - .11, y - .08, .26, .11); for (const q of [-.045, .09]) E(g, x + q, y - .025, .045, .035, '#5ff4ff', false); g.fillStyle = INK; g.fillRect(x - .03, y + .08, .14, .025); },
      hold: (g, x, y) => { E(g, x, y, .13, .12, '#e0b458'); }, holdB: (g, x, y) => { E(g, x, y, .12, .11, '#e0b458'); } }); break;
    /* their spells: a framed picture each */
    case 'mirrorcoat': { for (let i = 0; i < 8; i++) { const a = i * TAU / 8 + .39; poly(g, [[Math.cos(a - .24) * .4, Math.sin(a - .24) * .4], [Math.cos(a) * .7, Math.sin(a) * .7], [Math.cos(a + .24) * .4, Math.sin(a + .24) * .4]], '#ffd83a'); } g.lineWidth = .055; g.beginPath(); g.moveTo(0, -.5); g.quadraticCurveTo(.22, -.36, .42, -.38); g.quadraticCurveTo(.46, .22, 0, .54); g.quadraticCurveTo(-.46, .22, -.42, -.38); g.quadraticCurveTo(-.22, -.36, 0, -.5); g.closePath(); const q = g.createLinearGradient(-.4, -.4, .4, .5); q.addColorStop(0, '#ffffff'); q.addColorStop(.5, '#7fdcff'); q.addColorStop(1, '#3a78d8'); g.fillStyle = q; g.fill(); g.stroke(); poly(g, [[-.26, .1], [.12, -.34], [.22, -.28], [-.18, .22]], 'rgba(255,255,255,.85)', false); g.lineCap = 'round'; for (const [w, c] of [[.15, INK], [.08, '#ff4a6a']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(.62, -.44); g.lineTo(.14, .06); g.lineTo(.6, .36); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .045; poly(g, [[.68, .44], [.42, .4], [.6, .2]], '#ff4a6a'); break; }
    case 'mirrortrap': trapCard(g, '#ff5a9a', '#b81f62', g => { for (let i = 0; i < 6; i++) { const a = i * TAU / 6 + .5; ln(g, 0, 0, Math.cos(a) * .3, Math.sin(a) * .3); } E(g, 0, 0, .21, .25, GOLD); E(g, 0, 0, .15, .19, '#a8ecff'); poly(g, [[-.07, .05], [.05, -.12], [.09, -.08], [-.03, .09]], '#ffffff', false); }); break;
    case 'pitfall': case 'snare': trapCard(g, '#c98a4a', '#7a4a22', g => { E(g, 0, .06, .28, .19, '#5a3820'); E(g, 0, .08, .21, .13, '#120a10'); for (const x of [-.12, 0, .12]) poly(g, [[x - .035, .16], [x, -.02], [x + .035, .16]], '#e8dcc8'); if (k === 'pitfall') { poly(g, [[-.07, -.3], [.07, -.3], [.07, -.18], [.14, -.18], [0, -.03], [-.14, -.18], [-.07, -.18]], '#ff5a3a'); } }); break;
    case 'nullify': trapCard(g, '#4ac0ff', '#1f5fb8', g => { const p = []; for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, r = i % 2 ? .12 : .24; p.push([Math.cos(a) * r, Math.sin(a) * r]); } poly(g, p, '#ffe95a'); for (const [w, c] of [[.15, INK], [.085, '#ff3a4a']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(0, 0, .26, 0, TAU); g.stroke(); ln(g, -.18, -.18, .18, .18); } g.strokeStyle = INK; }); break;
    case 'recall': { poly(g, [[-.5, .56], [-.42, .34], [.42, .34], [.5, .56]], '#5a4a78'); g.beginPath(); g.moveTo(-.32, .36); g.lineTo(-.32, -.12); g.quadraticCurveTo(-.32, -.36, 0, -.36); g.quadraticCurveTo(.32, -.36, .32, -.12); g.lineTo(.32, .36); g.closePath(); g.fillStyle = '#8a80aa'; g.fill(); g.stroke(); poly(g, [[.02, -.36], [-.06, -.1], [.05, .02], [-.05, .36], [.1, .36], [.13, .02], [.03, -.1], [.12, -.34]], '#b8ffdc'); g.lineWidth = .05; { const f = Math.sin(T * 9) * .03; poly(g, [[-.2, -.24], [-.25 + f, -.46], [-.12, -.42], [-.04 - f, -.74], [.08, -.5], [.17 + f, -.62], [.22, -.3], [.14, -.14], [-.12, -.14]], '#3fe6a0'); poly(g, [[-.1, -.2], [-.1 - f, -.36], [0, -.54], [.09 + f, -.36], [.1, -.2]], '#e6fff2', false); } g.strokeStyle = INK; g.lineWidth = .04; for (const [x, y] of [[-.46, -.1], [.48, .0]]) { const Y = y + Math.sin(T * 3 + x * 9) * .05; g.beginPath(); g.moveTo(x - .08, Y + .16); g.lineTo(x - .08, Y); g.arc(x, Y, .08, Math.PI, 0); g.lineTo(x + .08, Y + .16); g.lineTo(x, Y + .1); g.closePath(); g.fillStyle = '#d8fff0'; g.fill(); g.stroke(); } break; }
    case 'mindtake': { g.lineCap = 'round'; for (const sg of [-1, 1]) for (const [w, c] of [[.09, INK], [.045, '#ff9adf']]) { g.strokeStyle = c; g.lineWidth = w; for (const x of [.16, .36]) ln(g, sg * x, -.4, sg * x * .8, .3); } g.strokeStyle = INK; g.lineWidth = .055; box(g, -.5, -.56, 1, .13, .04, '#8a4ae0'); box(g, -.08, -.68, .16, .3, .04, '#b56cff'); g.beginPath(); g.moveTo(-.56, .1); g.quadraticCurveTo(0, -.42, .56, .1); g.quadraticCurveTo(0, .58, -.56, .1); g.closePath(); g.fillStyle = '#fff4ff'; g.fill(); g.stroke(); E(g, 0, .09, .24, .24, '#c04af0'); g.strokeStyle = '#ffd8ff'; g.lineWidth = .04; g.beginPath(); for (let i = 0; i < 40; i++) { const a = i * .36 + T * 2, r = i * .0056; g.lineTo(Math.cos(a) * r, .09 + Math.sin(a) * r); } g.stroke(); g.strokeStyle = INK; E(g, -.08, .0, .05, .05, '#ffffff', false); break; }
    case 'fusion': { g.lineCap = 'round'; for (const q of [0, Math.PI]) { g.save(); g.rotate(q + .4); for (const [w, c] of [[.27, INK], [.17, q ? '#4aa8ff' : '#ff7a2e']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(0, -.02, .4, -2.9, -.35); g.stroke(); } g.lineWidth = .05; g.strokeStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.arc(0, -.02, .43, -2.6, -1.2); g.stroke(); g.restore(); } g.strokeStyle = INK; g.lineWidth = .05; const p = []; for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8 - 1.57 + Math.sin(T) * .1, r = i % 2 ? .14 : i % 4 ? .24 : .36; p.push([Math.cos(a) * r, Math.sin(a) * r]); } poly(g, p, '#fff27a'); E(g, 0, 0, .11, .11, '#ffffff', false); break; }
    case 'blackhole': { E(g, 0, 0, .52, .5, '#3a1470'); g.save(); g.rotate(-.35); for (let i = 0; i < 3; i++) for (const [w, c] of [[.15, INK], [.09, ['#ff8a4a', '#ff5ac0', '#a86aff'][i]]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.ellipse(0, 0, .62 - i * .12, .34 - i * .05, 0, T * 1.5 + i * 2.1, T * 1.5 + i * 2.1 + 4.4); g.stroke(); } g.restore(); g.strokeStyle = '#ffd8ff'; g.lineWidth = .05; E(g, 0, 0, .23, .23, '#0a0414'); g.strokeStyle = INK; g.lineWidth = .035; for (const [x, y, a] of [[-.5, -.42, .5], [.5, .4, -.6], [.44, -.46, 1]]) { g.save(); g.translate(x, y); g.rotate(a + T); box(g, -.07, -.05, .14, .1, .02, '#c9c3d8'); g.restore(); } break; }
    case 'lampgirl': hero(g, P, .98, wig, { coat: '#ff7fae', coat2: '#ffb3cf', pants: '#ffffff', boots: '#d8486a', hair: '#1f1716', hairStyle: 'long', belt: P.a, arm: -2 + hitK * .7, armB: .4,
      chest: g => { poly(g, [[-.2, .1], [.2, .1], [.26, .34], [-.26, .34]], '#ff7fae'); g.fillStyle = P.a; g.fillRect(-.24, .28, .48, .05); E(g, .02, -.02, .05, .05, '#fff3a0', false); }, head: (g, x, y) => { E(g, x - .02, y - .16, .24, .07, '#d8344a'); E(g, x + .12, y - .17, .05, .05, '#ffe95a', false); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.35 + hitK * .5); box(g, -.025, -.52, .05, .66, .02, WOOD); g.rotate(-.35 - hitK * .5); const X = .22, Y = -.42 + Math.sin(T * 4) * .02; g.globalCompositeOperation = 'lighter'; const q = g.createRadialGradient(X, Y, .02, X, Y, .5); q.addColorStop(0, 'rgba(255,220,110,.75)'); q.addColorStop(1, 'rgba(255,190,60,0)'); g.fillStyle = q; g.fillRect(X - .5, Y - .5, 1, 1); g.globalCompositeOperation = 'source-over'; const p = []; for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, r = i % 2 ? .11 : .25; p.push([X + Math.cos(a) * r, Y + Math.sin(a) * r]); } poly(g, p, '#ff4a3a'); E(g, X, Y, .09, .09, '#fff6b0', false); g.strokeStyle = '#ffd23f'; g.lineWidth = .035; ln(g, X, Y + .2, X, Y + .36); g.strokeStyle = INK; g.restore(); } }); break;
    case 'owleye': hero(g, P, 1.02, wig, { coat: '#6a4a2e', coat2: '#8a6844', pants: '#3f3226', boots: '#2a1c18', cape: '#a8794a', belt: P.a, arm: -1.5, armB: -1.3,
      head: (g, x, y) => { E(g, x, y - .02, .26, .25, '#9a6f42'); poly(g, [[x - .24, y - .12], [x - .26, y - .38], [x - .06, y - .22]], '#7a5230'); poly(g, [[x + .24, y - .12], [x + .28, y - .38], [x + .08, y - .22]], '#7a5230'); for (const q of [-.08, .13]) { E(g, x + q, y - .03, .105, .105, '#fff3a0'); E(g, x + q + .02, y - .03, .05, .055, '#ff8a1e', false); E(g, x + q + .025, y - .03, .025, .035, INK, false); } poly(g, [[x + .0, y + .05], [x + .07, y + .05], [x + .035, y + .15]], '#ffb52e'); },
      chest: g => { for (const [x, y] of [[-.1, -.06], [.02, -.06], [-.04, .02], [.08, .02]]) { g.fillStyle = '#d8b888'; g.beginPath(); g.arc(x, y, .05, 0, Math.PI); g.fill(); } },
      front: g => { g.save(); g.translate(.18 - hitK * .08, -.1); box(g, -.16, -.04, .56, .09, .03, WOOD2); box(g, -.02, .04, .08, .13, .02, WOOD2); g.strokeStyle = INK; g.lineWidth = .1; g.beginPath(); g.moveTo(.3, -.28); g.quadraticCurveTo(.44, 0, .3, .28); g.stroke(); g.strokeStyle = P.a; g.lineWidth = .055; g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = .02; const p = atk > 0 ? .3 : .02; ln(g, .3, -.27, p, 0); ln(g, p, 0, .3, .27); g.strokeStyle = INK; if (!(atk > 0)) { poly(g, [[.4, -.05], [.56, 0], [.4, .05]], '#ffe95a', false); } g.restore(); } }); break;
    case 'sniffer': { raptor(g, { ...P, a: '#4fae7a', m: '#2f7a58' }, 1.5, wig, { body: '#4fae7a', crest: P.a }); g.lineWidth = .05; poly(g, [[.14, -.3], [.36, -.28], [.32, -.12], [.12, -.14]], P.a); poly(g, [[.16, -.18], [-.04, -.06 + wig * .02], [.12, -.08]], P.a); E(g, .66, -.36, .1, .085, '#ff7a8a'); E(g, .69, -.37, .025, .03, INK, false); E(g, .63, -.345, .02, .025, INK, false); g.lineCap = 'round'; for (let i = 0; i < 3; i++) { const q = (T * .9 + i / 3) % 1; g.globalAlpha = (1 - q) * .95; g.strokeStyle = '#fff3a0'; g.lineWidth = .045; g.beginPath(); g.arc(.68, -.36, .16 + q * .3, -.6, .6); g.stroke(); } g.globalAlpha = 1; g.strokeStyle = INK; break; }
    case 'windlord': hero(g, P, 1.74, wig * .5, { bulk: 1.36, skin: '#8fd0ea', coat: '#e8f4ff', coat2: '#8fd0ea', hairStyle: 'bald', pants: '#3f7ab0', boots: '#8fd0ea', belt: P.a, arm: -.9 - hitK * 1.3, armB: -.6 - hitK * 1.2,
      back: g => { E(g, -.34, -.1, .24, .28, '#d8c69a'); poly(g, [[-.42, -.34], [-.24, -.34], [-.3, -.46], [-.38, -.46]], '#b89a64'); g.fillStyle = P.a; g.fillRect(-.44, -.36, .22, .05); }, chest: g => { g.strokeStyle = '#7fc0e8'; g.lineWidth = .035; for (const y of [-.06, .04]) { g.beginPath(); g.arc(-.05, y, .06, 0, 4.4); g.stroke(); } g.strokeStyle = INK; },
      head: (g, x, y) => { for (const [a, b, r] of [[-.16, -.17, .1], [-.03, -.22, .12], [.12, -.18, .1]]) E(g, x + a, y + b, r, r * .85, '#ffffff'); for (const [a, b, r] of [[-.12, .17, .09], [.02, .22, .11], [.15, .16, .08]]) E(g, x + a, y + b, r, r * .9, '#ffffff'); E(g, x + .15, y + .07, .075, .07, '#b8e6f8', false); if (atk > 0) { E(g, x + .2, y + .07, .04, .05, INK, false); g.strokeStyle = '#ffffff'; g.lineWidth = .05; for (const q of [-.06, .05, .16]) ln(g, x + .3, y + q, x + .62, y + q * 1.8); g.strokeStyle = INK; } } }); break;
    case 'firejug': hero(g, P, 1.04, wig, { bulk: 1.16, coat: SKIN, coat2: SKIN, pants: '#c8342e', boots: '#2a1c18', hair: '#1f1716', hairStyle: 'pony', belt: GOLD, arm: -2.2 + hitK * .6, armB: .3,
      chest: g => { poly(g, [[-.2, -.15], [-.06, -.15], [.18, .12], [.06, .12]], P.a, false); g.strokeStyle = '#b8703a'; g.lineWidth = .025; ln(g, -.04, -.02, .1, -.02); g.strokeStyle = INK; }, head: (g, x, y) => { g.fillStyle = '#c8342e'; g.fillRect(x - .2, y - .14, .41, .07); if (atk > 0) { poly(g, [[x + .18, y + .03], [x + .5, y - .16], [x + .86, y - .1], [x + .7, y + .02], [x + .92, y + .12], [x + .5, y + .2]], '#ff6a1e'); poly(g, [[x + .2, y + .04], [x + .48, y - .06], [x + .68, y + .03], [x + .48, y + .12]], '#ffe95a', false); } },
      holdB: (g, x, y) => { E(g, x, y + .06, .13, .14, '#9a5b32'); box(g, x - .05, y - .13, .1, .09, .03, '#7a4426'); }, hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.3); box(g, -.03, -.26, .06, .36, .02, WOOD); box(g, -.06, -.34, .12, .1, .03, '#3a2a20'); const f = Math.sin(T * 14) * .03; poly(g, [[-.1, -.32], [-.12 + f, -.5], [-.03, -.46], [.02 - f, -.68], [.08, -.46], [.12, -.5], [.1, -.32]], '#ff7a1e'); E(g, 0, -.4, .045, .08, '#fff0a0', false); g.restore(); } }); break;
    case 'dawndrake': { g.save(); g.translate(-.02, -.16); g.lineWidth = .05; for (let i = 0; i < 10; i++) { const a = i * TAU / 10 + T * .4, r = i % 2 ? .86 : .98; poly(g, [[Math.cos(a - .22) * .62, Math.sin(a - .22) * .62], [Math.cos(a) * r, Math.sin(a) * r], [Math.cos(a + .22) * .62, Math.sin(a + .22) * .62]], i % 2 ? '#ffb52e' : '#ffd23f'); } E(g, 0, 0, .68, .68, '#fff0a0'); E(g, 0, 0, .54, .54, '#ffe070', false); g.restore(); bigDragon(g, { ...P, m: '#ff8f6a', b: '#e8607a' }, .98, T, atk, hitK, false); g.lineWidth = .045; E(g, .02, .02, .06, .06, P.a); poly(g, [[.2, -.62], [.26, -.8], [.32, -.64], [.44, -.74], [.4, -.56]], '#ffd23f'); break; }
    case 'beacon': {
      g.lineWidth = .06; poly(g, [[-.42, .52], [-.3, -.3], [.3, -.3], [.42, .52]], '#9a93a8'); g.strokeStyle = '#6f6880'; g.lineWidth = .035; for (const [x, y, w] of [[-.34, .3, .26], [.02, .3, .32], [-.3, .08, .34], [.1, .08, .22], [-.26, -.12, .2], [0, -.12, .24]]) g.strokeRect(x, y, w, .16); g.strokeStyle = INK; g.lineWidth = .06; box(g, -.12, .24, .24, .28, .1, '#3a2a30'); box(g, -.36, -.02, .72, .09, .03, P.a);
      box(g, -.46, -.42, .92, .16, .05, '#7a7390'); for (const x of [-.46, -.14, .18]) box(g, x, -.54, .2, .14, .03, '#9a93a8'); g.beginPath(); g.moveTo(-.34, -.66); g.quadraticCurveTo(0, -.36, .34, -.66); g.closePath(); g.fillStyle = '#4a4458'; g.fill(); g.stroke();
      const f = Math.sin(T * 11) * .05, h = atk > 0 ? 1.25 : 1; poly(g, [[-.32, -.66], [-.3 + f, -.66 - .34 * h], [-.16, -.66 - .22 * h], [-.04 - f, -.66 - .66 * h], [.1, -.66 - .26 * h], [.24 + f, -.66 - .46 * h], [.32, -.66]], '#ff6a1e'); poly(g, [[-.2, -.66], [-.14 - f, -.66 - .2 * h], [-.02 + f, -.66 - .42 * h], [.1, -.66 - .16 * h], [.2, -.66]], '#ffd84a', false); E(g, 0, -.72, .08, .07, '#fffbe0', false); break; }
    case 'windmill': {
      g.lineWidth = .06; poly(g, [[-.4, .54], [-.26, -.42], [.26, -.42], [.4, .54]], '#f2e6cc'); poly(g, [[-.4, .54], [-.37, .34], [.37, .34], [.4, .54]], '#b98a5a'); box(g, -.12, .16, .24, .38, .1, WOOD2); box(g, -.32, -.06, .64, .09, .03, P.a); E(g, 0, -.2, .08, .08, '#5fc0ea'); poly(g, [[-.36, -.4], [0, -.84], [.36, -.4]], '#c8483a'); poly(g, [[-.36, -.4], [0, -.84], [-.08, -.4]], '#e2604a', false);
      g.save(); g.translate(0, -.5); g.rotate(T * (atk > 0 ? 9 : 2.6)); for (let i = 0; i < 4; i++) { g.save(); g.rotate(i * Math.PI / 2); box(g, -.025, -.74, .05, .74, .02, WOOD2); g.lineWidth = .045; poly(g, [[.02, -.72], [.24, -.7], [.2, -.2], [.02, -.16]], i % 2 ? '#ffffff' : P.a); g.strokeStyle = 'rgba(60,40,50,.45)'; g.lineWidth = .025; for (const y of [-.58, -.44, -.3]) ln(g, .03, y, .21, y); g.strokeStyle = INK; g.restore(); } g.lineWidth = .05; E(g, 0, 0, .08, .08, GOLD); g.restore(); break; }
    /* their spells */
    case 'flare': { g.save(); g.lineCap = 'round'; for (const [w, c] of [[.26, INK], [.17, '#ff7a3a'], [.07, '#ffe95a']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(-.46, .52); g.quadraticCurveTo(-.2, .3, .02, -.02); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .055; const p = []; for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8 - Math.PI / 2, r = i % 2 ? .3 : i % 4 ? .46 : .58; p.push([.12 + Math.cos(a) * r, -.16 + Math.sin(a) * r]); } poly(g, p, '#ffe95a'); E(g, .12, -.16, .19, .19, '#ffffff', false); g.restore(); break; }
    case 'bigwind': g.lineCap = 'round'; for (const [y, l, r, d] of [[-.3, .3, .17, 1], [-.02, .46, .2, 1], [.3, .2, .14, 1]]) for (const [w, c] of [[.2, INK], [.11, '#e6fbff']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(-.56, y); g.lineTo(l - .16, y); g.arc(l - .16, y - r * d, r, Math.PI / 2, -Math.PI * .95, true); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .04; for (const [x, y, a] of [[-.36, .47, .4], [.44, .1, -.5]]) { g.save(); g.translate(x, y); g.rotate(a); E(g, 0, 0, .1, .05, '#7fd05a'); g.restore(); } break;
    case 'shower': g.lineCap = 'round'; for (let i = 0; i < 7; i++) { const x = -.4 + i * .14, y = .12 + (i * .37 % 1) * .24; for (const [w, c] of [[.12, INK], [.065, '#5fc8ff']]) { g.strokeStyle = c; g.lineWidth = w; ln(g, x, y, x - .07, y + .22); } } g.strokeStyle = INK; g.lineWidth = .06; for (const [x, y, r] of [[-.3, -.1, .22], [.32, -.1, .2], [0, -.26, .3]]) E(g, x, y, r, r * .85, '#8fa6c8'); box(g, -.44, -.14, .88, .2, .1, '#8fa6c8', false); for (const [x, y, r] of [[-.26, -.16, .13], [.02, -.34, .2]]) E(g, x, y, r, r * .7, '#d8e6f8', false); break;
    case 'sunray': { g.lineWidth = .05; for (let i = 0; i < 8; i++) { const a = i * TAU / 8, r = i % 2 ? .6 : .7; poly(g, [[Math.cos(a - .3) * .38, Math.sin(a - .3) * .38 - .04], [Math.cos(a) * r, Math.sin(a) * r - .04], [Math.cos(a + .3) * .38, Math.sin(a + .3) * .38 - .04]], i % 2 ? '#ff9a2e' : '#ffd23f'); } E(g, 0, -.04, .43, .43, '#c98a2e'); E(g, 0, -.04, .33, .33, '#fff3b0'); const p = []; for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, r = i % 2 ? .1 : .22; p.push([Math.cos(a) * r, Math.sin(a) * r - .04]); } g.lineWidth = .03; poly(g, p, '#ffc93a'); E(g, -.12, -.18, .08, .05, '#ffffff', false); for (let i = 0; i < 8; i++) { const a = i * TAU / 8; E(g, Math.cos(a) * .38, Math.sin(a) * .38 - .04, .025, .025, '#ffe9a0', false); } break; }
    case 'turnwind': { for (const [x, y, r, c] of [[-.12, .02, .17, '#a894d8'], [.13, .04, .16, '#a894d8'], [0, -.1, .2, '#cbbcf0']]) E(g, x, y, r, r * .9, c); g.lineCap = 'round'; for (const q of [0, Math.PI]) { g.save(); g.rotate(q); for (const [w, c] of [[.21, INK], [.12, q ? '#7fe0ff' : P.a]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(0, 0, .48, -2.7, -.55); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .05; g.translate(Math.cos(-.5) * .48, Math.sin(-.5) * .48); g.rotate(1.05); poly(g, [[-.04, -.2], [.24, 0], [-.04, .2]], q ? '#7fe0ff' : P.a); g.restore(); } break; }
    case 'fanboy': hero(g, P, .98, wig, { coat: '#e2483a', coat2: '#b9302a', pants: '#8a5a2e', boots: SKIN, hairStyle: 'bald', arm: -2.5 + hitK * 1.7, armB: .5, belt: P.a,
      chest: g => { poly(g, [[-.13, -.15], [.13, -.15], [0, -.01]], SKIN, false); poly(g, [[-.27, .37], [.27, .37], [.25, .29], [-.25, .29]], P.m, false); },
      head: (g, x, y) => { E(g, x - .01, y - .27, .1, .09, '#1d1614'); E(g, x - .2, y - .1, .055, .07, '#1d1614'); E(g, x + .18, y - .12, .05, .06, '#1d1614'); g.fillStyle = P.a; g.fillRect(x - .07, y - .22, .12, .04); E(g, x + .17, y + .06, .04, .03, '#ff8a6a', false); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.15 + hitK * 1.1 + Math.sin(T * 3) * .05); box(g, -.03, -.2, .06, .32, .02, '#7a4a22'); g.beginPath(); g.moveTo(-.05, -.14); g.quadraticCurveTo(-.34, -.3, -.27, -.68); g.quadraticCurveTo(-.2, -.9, .02, -.88); g.quadraticCurveTo(.28, -.86, .29, -.6); g.quadraticCurveTo(.3, -.28, .05, -.14); g.closePath(); g.fillStyle = '#e8bf74'; g.fill(); g.stroke(); g.strokeStyle = '#a8742f'; g.lineWidth = .025; for (const q of [-.17, -.06, .06, .17]) { g.beginPath(); g.moveTo(q * .2, -.18); g.quadraticCurveTo(q * 1.3, -.45, q, -.8); g.stroke(); } g.strokeStyle = P.a; g.lineWidth = .05; g.beginPath(); g.moveTo(-.1, -.2); g.quadraticCurveTo(0, -.26, .1, -.2); g.stroke(); g.restore(); g.strokeStyle = INK; g.lineWidth = .05; } }); break;
    case 'toadboy': hero(g, P, .94, wig, { coat: '#6fae3c', coat2: '#55902b', pants: '#4a3a28', boots: SKIN, hair: '#241a18', arm: -2.2 + hitK * 1.3, armB: .5, belt: P.a,
      chest: g => { poly(g, [[-.12, -.15], [.0, .02], [.12, -.15]], CREAM, false); E(g, 0, .0, .04, .04, '#ff7ad1', false); },
      head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .12, .4, .06); g.save(); g.translate(x - .02, y - .27); toadFig(g, P, .58, wig); g.restore(); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.12 + Math.sin(T * 5) * .08); box(g, -.09, -.38, .2, .36, .02, '#ffe27a'); g.strokeStyle = '#2f8a2a'; g.lineWidth = .035; g.beginPath(); g.moveTo(-.03, -.32); g.lineTo(.05, -.32); g.moveTo(.01, -.32); g.quadraticCurveTo(.08, -.22, -.0, -.17); g.quadraticCurveTo(-.05, -.12, .04, -.07); g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; g.restore(); E(g, x + .02, y - .2, .24, .24, 'rgba(150,255,90,.28)', false); } }); break;
    case 'toadgirl': hero(g, P, .96, wig, { robe: true, coat: '#f58ab4', coat2: '#e06a9a', hair: '#2a1c1c', hairStyle: 'pony', arm: -1.75, armB: -1.5, belt: P.a,
      chest: g => { poly(g, [[-.27, .37], [.27, .37], [.25, .28], [-.25, .28]], P.m, false); for (const [x, y] of [[-.12, .2], [.05, .24], [.14, .17]]) E(g, x, y, .025, .025, '#fff', false); },
      head: (g, x, y) => { poly(g, [[x - .36, y - .06], [x, y - .4], [x + .36, y - .06]], '#f0d68e'); g.strokeStyle = '#c19a4a'; g.lineWidth = .02; for (const q of [-.13, 0, .13]) ln(g, x, y - .37, x + q * 1.6, y - .08); g.strokeStyle = INK; g.lineWidth = .05; E(g, x + .2, y - .1, .05, .05, '#ff4a7a'); },
      front: g => { g.save(); g.translate(.16, -.27); g.rotate(1.2 + Math.sin(T * 6) * .05); box(g, -.03, -.06, .06, .5, .02, '#a8c84a'); g.fillStyle = '#4a5a1a'; for (let i = 0; i < 4; i++) g.fillRect(-.012, .1 + i * .08, .025, .03); g.restore(); g.save(); g.translate(-.34, .28); toadFig(g, P, .5, -wig); g.restore(); } }); break;
    case 'countess': hero(g, P, 1.08, wig, { robe: true, coat: '#3b1f4a', coat2: '#2a1536', hair: '#f0ecf6', hairStyle: 'long', skin: '#e9d9e6', arm: -2.2 + hitK * 1.9, belt: '#c22a4a',
      back: g => { const f = Math.sin(T * 5) * .04; for (const [sg, x] of [[-1, -.1], [1, .1]]) { poly(g, [[x, -.12], [x + sg * .3, -.5 - f], [x + sg * .62, -.34 - f], [x + sg * .5, -.2], [x + sg * .56, .0], [x + sg * .36, -.04], [x + sg * .3, .14], [x, .08]], P.m); g.strokeStyle = P.b; g.lineWidth = .035; ln(g, x, -.1, x + sg * .5, -.2); ln(g, x, -.06, x + sg * .34, .0); g.strokeStyle = INK; g.lineWidth = .05; } },
      chest: g => { poly(g, [[-.12, -.15], [0, .05], [.12, -.15]], '#c22a4a'); E(g, 0, -.07, .035, .04, GOLD, false); poly(g, [[-.27, .37], [.27, .37], [.24, .28], [-.24, .28]], '#c22a4a', false); },
      head: (g, x, y) => { poly(g, [[x - .24, y + .16], [x - .34, y - .12], [x - .14, y + .1]], '#c22a4a'); poly(g, [[x - .17, y - .16], [x - .2, y - .36], [x - .08, y - .24], [x, y - .4], [x + .08, y - .24], [x + .2, y - .36], [x + .17, y - .16]], GOLD); E(g, x, y - .22, .035, .035, '#ff3a5a', false); g.fillStyle = '#ff3a4a'; g.fillRect(x + .045, y - .0, .035, .035); g.fillRect(x + .135, y - .0, .035, .035); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.15 + hitK * .9); box(g, -.028, -.66, .056, .92, .02, '#5a3a52'); g.beginPath(); g.moveTo(-.04, -.62); g.quadraticCurveTo(.3, -.78, .52, -.42); g.quadraticCurveTo(.26, -.58, -.02, -.48); g.closePath(); g.fillStyle = '#d9e2f2'; g.fill(); g.stroke(); E(g, 0, -.56, .06, .06, '#c22a4a'); g.restore(); } }); break;
    case 'logger': hero(g, P, 1.08, wig, { coat: '#c23a30', coat2: '#a52e28', pants: '#39507e', boots: '#4a2e1c', hair: '#8a4218', beard: '#b35a20', bulk: 1.18, armB: 2.3 - hitK * 2.2, arm: -2.3 + hitK * 2.1, belt: P.a,
      chest: (g, bk) => { g.fillStyle = 'rgba(40,10,14,.55)'; for (const x of [-.15, -.02, .11]) g.fillRect(x, -.15, .04, .23); for (const y of [-.1, .0]) g.fillRect(-.22, y, .44, .035); for (const x of [-.13, .09]) box(g, x, -.15, .05, .24, .01, '#39507e'); },
      holdB: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(-.5 - hitK * 1.2); box(g, -.025, -.42, .05, .52, .02, WOOD); poly(g, [[.02, -.46], [-.2, -.5], [-.24, -.26], [.02, -.3]], STEEL); g.restore(); },
      head: (g, x, y) => { poly(g, [[x - .22, y - .08], [x + .2, y - .1], [x + .14, y - .27], [x - .12, y - .3], [x - .24, y - .2]], P.a); box(g, x - .23, y - .13, .46, .07, .03, P.b); g.fillStyle = INK; g.fillRect(x + .02, y - .07, .08, .025); g.fillRect(x + .12, y - .07, .08, .025); },
      hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.45 + hitK * 1.3); box(g, -.03, -.5, .06, .66, .02, WOOD); poly(g, [[-.02, -.56], [.24, -.62], [.3, -.28], [-.02, -.36]], STEEL); g.fillStyle = '#eef4ff'; g.fillRect(.23, -.58, .035, .27); g.restore(); },
      front: g => { box(g, -.2, .08, .11, .15, .03, '#ff4fb4'); box(g, -.18, .03, .07, .06, .02, '#f4e2b8'); E(g, -.145, .16, .03, .03, '#ffd0ee', false); } }); break;
    case 'ironhorse': {
      const IR = '#7c8aa2', IR2 = '#4d5a72'; horse(g, P, 1.3, wig, IR, IR2, '#ff7a1e');
      g.fillStyle = '#c9d6ea'; for (const [x, y] of [[.5, -.36], [.4, -.14], [.46, .02], [-.42, 0]]) E(g, x, y, .03, .03, '#c9d6ea', false);
      for (const [x, y, h] of [[.24, -.2, .2], [.3, -.34, .24], [.38, -.48, .26]]) poly(g, [[x - .09, y + .07], [x + .07, y - .03], [x - .16 + wig * .02, y - h]], '#ff7a1e', false);
      for (const [x, y, h] of [[.27, -.2, .11], [.33, -.34, .13], [.41, -.48, .14]]) poly(g, [[x - .06, y + .05], [x + .04, y - .02], [x - .1 + wig * .02, y - h]], '#ffd23f', false);
      poly(g, [[.44, -.56], [.74, -.54], [.78, -.42], [.72, -.36], [.48, -.38]], IR); poly(g, [[.5, -.56], [.7, -.55], [.62, -.46], [.5, -.47]], '#b9c8de', false); poly(g, [[.28, -.1], [.46, -.16], [.5, .1], [.34, .16]], '#9fb0c8');
      E(g, .57, -.49, .045, .035, '#ff5a1e', false); E(g, .58, -.49, .02, .02, '#fff0a0', false); for (let i = 0; i < 3; i++) { const q = (T * 1.6 + i / 3) % 1; E(g, .78 + q * .16, -.44 - q * .12, .05 * (1 - q) + .01, .05 * (1 - q) + .01, i % 2 ? '#ffb02e' : '#ff6a1a', false); }
      if (atk > 0) { E(g, 1.02, -.36, .3, .15, 'rgba(255,110,20,.9)', false); E(g, .96, -.36, .19, .08, '#ffd23f', false); E(g, .9, -.36, .1, .04, '#fffbe0', false); }
      g.save(); g.translate(-.06, -.42); hero(g, P, .84, 0, { coat: '#d8433a', coat2: '#b5342e', pants: '#3a4668', hair: '#1c1420', belt: GOLD, cape: P.m, arm: -2.2 + hitK * 1.7,
        chest: g => { poly(g, [[-.17, -.15], [.17, -.15], [.1, .06], [-.1, .06]], STEEL); E(g, 0, -.06, .05, .05, GOLD, false); },
        head: (g, x, y) => { E(g, x - .03, y - .25, .09, .09, '#1c1420'); box(g, x - .21, y - .17, .42, .06, .02, P.a); poly(g, [[x - .2, y - .16], [x - .38, y - .1], [x - .34, y - .02], [x - .2, y - .11]], P.a); },
        hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.35 + hitK * 1.2); box(g, -.075, -.95, .15, 1.1, .05, '#5cb03c'); for (let i = 0; i < 5; i++) { box(g, -.05, -.93 + i * .215, .1, .19, .03, i % 2 ? '#7ed356' : '#a0ea72', false); } for (const [a, b, r] of [[.06, -.6, .7], [-.06, -.5, -.8], [.04, -.84, .35]]) { g.save(); g.translate(a, b); g.rotate(r); E(g, 0, -.15, .07, .17, '#57b53c'); g.restore(); } g.restore(); } }); g.restore(); break; }
    case 'sundrake': {
      g.save(); g.translate(-.06, -.16); g.rotate(T * .5); for (let i = 0; i < 10; i++) { g.rotate(TAU / 10); poly(g, [[-.08, -.5], [.08, -.5], [0, i % 2 ? -.86 : -.72]], i % 2 ? '#ffd23f' : '#ff9a2a'); } g.restore(); E(g, -.06, -.16, .54, .54, '#ffe9a0'); E(g, -.06, -.16, .44, .44, '#ffb834', false);
      bigDragon(g, P, .98, T, 0, hitK, false); if (atk > 0) { E(g, .72, -.5, .22, .2, 'rgba(255,200,80,.75)', false); E(g, .72, -.5, .1, .1, '#fffbe6', false); }
      break; }
    case 'everbird': {
      const fl = Math.sin(T * 10 + 1.1), F1 = '#ff5a1f', F2 = '#ff9a2a', F3 = '#ffd84a'; g.save(); g.scale(1.25, 1.25); g.lineWidth = .04;
      for (const [a, l, c] of [[.5, .62, F1], [.16, .74, F2], [-.2, .6, F3]]) { const ex = -.14 - Math.cos(a) * l, ey = .08 + Math.sin(a) * l + fl * .03; g.fillStyle = c; g.beginPath(); g.moveTo(-.06, .02); g.quadraticCurveTo(-.3, ey * .4 - .08, ex, ey); g.quadraticCurveTo(-.24, ey * .6 + .12, -.04, .12); g.closePath(); g.fill(); g.stroke(); E(g, ex + .04, ey, .06, .05, P.a); E(g, ex + .04, ey, .025, .025, '#fff', false); }
      const wing = (ox, sc, c1, c2, c3) => { const up = -.5 * fl - .22; g.fillStyle = c1; g.beginPath(); g.moveTo(ox + .1, -.04); g.quadraticCurveTo(ox + .06, up * sc - .2, ox - .12, up * sc * 1.45 - .14); g.lineTo(ox - .2, up * sc * 1.05 - .02); g.lineTo(ox - .34, up * sc * 1.1); g.lineTo(ox - .32, up * sc * .7 + .02); g.lineTo(ox - .42, up * sc * .6 + .06); g.lineTo(ox - .12, .1); g.closePath(); g.fill(); g.stroke(); poly(g, [[ox + .06, -.03], [ox - .08, up * sc * .95 - .06], [ox - .2, up * sc * .6 + .02], [ox - .06, .05]], c2, false); poly(g, [[ox + .04, -.02], [ox - .04, up * sc * .5 - .02], [ox - .06, .04]], c3, false); };
      wing(.08, .82, '#c93a12', F1, F2);
      E(g, 0, .02, .23, .17, F1); E(g, .05, .07, .15, .1, F3, false);
      poly(g, [[.08, -.04], [.16, -.26], [.3, -.22], [.22, .06]], F1); E(g, .24, -.25, .12, .11, F1); poly(g, [[.1, -.08], [.26, -.13], [.25, -.06], [.12, .0]], P.a);
      for (const [a, c] of [[-.95, F3], [-1.35, F2], [-1.75, F1]]) poly(g, [[.17, -.31], [.18 + Math.cos(a - 1) * .24, -.3 + Math.sin(a) * .22], [.27, -.35]], c);
      poly(g, [[.34, -.3], [.47, -.23], [.33, -.18]], GOLD); g.fillStyle = '#fff'; g.fillRect(.245, -.3, .06, .05); g.fillStyle = INK; g.fillRect(.275, -.3, .03, .05);
      for (const x of [-.02, .08]) { g.strokeStyle = GOLD; g.lineWidth = .035; ln(g, x, .17, x - .03, .27); g.strokeStyle = INK; g.lineWidth = .04; }
      wing(-.02, 1, F1, F2, F3);
      g.restore(); break; }
    case 'egg': {
      const q = .5 + .5 * Math.sin(T * 10), rk = wig * .05; for (let i = 0; i < 7; i++) E(g, -.36 + i * .12, .3 + (i % 2) * .04, .12, .07, i % 2 ? '#4a4148' : '#655a60');
      for (const [x, h] of [[-.28, .3], [.3, .26], [-.12, .2], [.14, .22]]) poly(g, [[x - .07, .3], [x + .07, .3], [x + rk, .28 - h * (.7 + .3 * q)]], '#ff8a2a', false);
      g.save(); g.rotate(rk); E(g, 0, 0, .25, .32, '#ff7a2a'); E(g, -.05, -.07, .14, .18, '#ffb04a', false); g.strokeStyle = `rgba(255,250,200,${.5 + .5 * q})`; g.lineWidth = .04; ln(g, -.16, .02, -.04, -.06); ln(g, -.04, -.06, .04, .05); ln(g, .04, .05, .18, -.02); ln(g, .04, .05, .0, .2); g.strokeStyle = INK; g.lineWidth = .05; box(g, -.2, .12, .4, .06, .02, P.a); g.restore();
      break; }
    case 'roll': {    // seen from the side of its face, the sun star and rings in bronze
      for (const [x, y] of [[-.62, .36], [-.44, .44], [-.74, .24]]) E(g, x, y, .1, .07, '#d8c39a', false);
      g.save(); g.rotate(-.12); g.lineWidth = .06; const gr = g.createLinearGradient(0, -.45, 0, .45); gr.addColorStop(0, '#f2c274'); gr.addColorStop(.4, '#b97a35'); gr.addColorStop(1, '#5a3515');
      g.fillStyle = gr; g.beginPath(); g.moveTo(.2, -.44); g.lineTo(-.2, -.36); g.quadraticCurveTo(-.36, -.34, -.5, -.4); g.ellipse(-.5, 0, .14, .4, 0, -Math.PI / 2, Math.PI / 2, true); g.quadraticCurveTo(-.36, .34, -.2, .36); g.lineTo(.2, .44); g.closePath(); g.fill(); g.stroke();
      g.strokeStyle = '#7d4c1e'; g.lineWidth = .04; for (const x of [-.36, -.22, -.08]) { g.beginPath(); g.ellipse(x, 0, .12, .36, 0, -Math.PI / 2, Math.PI / 2, true); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .06;
      E(g, .22, 0, .3, .46, '#c98a3e'); E(g, .22, 0, .24, .375, '#ffdc94', false); E(g, .22, 0, .2, .31, '#b9792f', false); E(g, .22, 0, .165, .26, '#ffd27e', false);
      const pt = []; for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, q = i % 2 ? .38 : 1; pt.push([.22 + Math.cos(a) * .155 * q, Math.sin(a) * .245 * q]); } poly(g, pt, '#8a4f1a', false); E(g, .22, 0, .035, .05, '#fff1c4', false); g.restore();
      g.strokeStyle = '#fff0c4'; g.lineWidth = .05; for (const y of [-.34, -.1, .14]) ln(g, -.74, y, -.96, y + .05); g.strokeStyle = INK; break; }
    case 'pump': {
      g.lineWidth = .06; const bub = (T * 1.5) % 1;
      for (const x of [-.5, .42]) box(g, x, -.86, .08, .9, .03, WOOD2);
      poly(g, [[-.66, -.78], [0, -1.12], [.66, -.78], [.56, -.72], [-.56, -.72]], P.b);
      box(g, -.06, -.7, .12, .36, .03, '#5e606a'); E(g, 0, -.68, .08, .08, GOLD);
      E(g, 0, .18, .64, .3, '#7c7e8c'); E(g, 0, .06, .56, .24, '#8e909c'); E(g, 0, .04, .44, .17, '#ff6ad0');
      E(g, -.12, .02, .12, .05, '#ffc2f0', false);
      E(g, .12 - bub * .1, .02 - bub * .5, .06 * (1 - bub) + .02, .06 * (1 - bub) + .02, '#ffc2f0', false);
      for (let i = 0; i < 6; i++) { const a = Math.PI * (.12 + i * .15); box(g, Math.cos(a) * .58 - .08, .12 + Math.sin(a) * .2, .16, .12, .04, i % 2 ? '#9a9caa' : '#6c6e7a'); }
      break; }
    case 'graves': {
      E(g, 0, .3, .55, .16, '#3a2a4a', false); E(g, 0, .2, .5, .25, 'rgba(160,100,230,.35)', false);
      box(g, -.32, -.42, .38, .62, .16, '#8a8c98'); g.strokeStyle = '#5e606a'; g.lineWidth = .04; ln(g, -.13, -.32, -.13, -.1); ln(g, -.22, -.24, -.04, -.24); g.strokeStyle = INK; g.lineWidth = .05;
      for (const [x, a] of [[.22, -.3], [.36, .2]]) { g.save(); g.translate(x, .26); g.rotate(a); box(g, -.03, -.34, .06, .34, .02, '#efeee6'); for (let i = -1; i <= 1; i++) box(g, i * .05 - .018, -.44, .036, .12, .015, '#efeee6'); g.restore(); }
      break; }
    case 'poison': {
      E(g, 0, .18, .56, .26, '#2e5a2a'); E(g, 0, .14, .46, .19, '#6fd84a', false);
      for (const [x, y, r] of [[-.2, .08, .08], [.16, .16, .06], [.3, .04, .04]]) E(g, x, y, r, r, '#b6ff8a');
      E(g, 0, -.24, .2, .18, '#efeee6'); E(g, -.07, -.25, .05, .05, '#2e5a2a', false); E(g, .07, -.25, .05, .05, '#2e5a2a', false); box(g, -.08, -.12, .16, .08, .03, '#efeee6');
      break; }
    case 'tornado': {
      for (let i = 0; i < 5; i++) { const y = -.46 + i * .2, w = .5 - i * .08; E(g, Math.sin(i * 1.3) * .06, y, w, .08, i % 2 ? '#b8c8dc' : '#dce8f4'); }
      E(g, .06, .42, .08, .05, '#b8c8dc');
      g.strokeStyle = '#8a9ab0'; g.lineWidth = .04; for (const [x, y] of [[-.5, -.2], [.5, 0], [-.4, .2]]) { g.beginPath(); g.arc(x, y, .1, 0, 4); g.stroke(); }
      break; }
    case 'barrel': {
      g.save(); g.rotate(-.15);
      g.fillStyle = '#a8743a'; g.beginPath(); g.ellipse(0, 0, .34, .44, 0, 0, TAU); g.fill(); g.stroke();
      g.fillStyle = '#4a4e5e'; g.fillRect(-.33, -.26, .66, .06); g.fillRect(-.33, .2, .66, .06);
      g.strokeStyle = '#7a5228'; g.lineWidth = .03; for (const x of [-.18, 0, .18]) ln(g, x, -.4, x, .4); g.strokeStyle = INK; g.lineWidth = .05;
      E(g, 0, -.44, .26, .08, '#6b4426');
      g.restore();
      E(g, .02, -.56, .14, .13, '#d8a882'); box(g, -.12, -.6, .28, .06, .03, P.a); E(g, .06, -.56, .025, .03, INK, false);
      break; }
    /* ---------------- spells (only on cards) */
    case 'fire': {
      for (const [x, y, c] of [[-.25, -.25, '#ff7ad1'], [.25, -.1, '#ffd23f'], [0, .25, '#7ae0ff']]) { g.strokeStyle = c; g.lineWidth = .07; for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; ln(g, x + Math.cos(a) * .08, y + Math.sin(a) * .08, x + Math.cos(a) * .27, y + Math.sin(a) * .27); } E(g, x, y, .06, .06, '#fff', false); }
      break; }
    case 'cracker': {
      for (let i = 0; i < 3; i++) { g.save(); g.translate(-.2 + i * .2, .1 - i * .12); g.rotate(-.5); box(g, -.07, -.18, .14, .36, .04, '#e8343a'); g.fillStyle = '#ffd23f'; g.fillRect(-.07, -.04, .14, .06); g.restore(); }
      g.strokeStyle = '#ffd23f'; g.lineWidth = .04; ln(g, .2, -.24, .36, -.42); E(g, .38, -.45, .07, .07, '#fff36b', false);
      break; }
    /* ---------------- drum giant, puppets, serpents and the other folk-tale fighters */
    case 'drumgiant': {
      const Y = '#fff27a', zz = (x0, y0, x1, y1, q) => { g.beginPath(); g.moveTo(x0, y0); for (let i = 1; i < 5; i++) g.lineTo(x0 + (x1 - x0) * i / 5 + (i % 2 ? .06 : -.06) * q, y0 + (y1 - y0) * i / 5 + (i % 2 ? -.07 : .05)); g.lineTo(x1, y1); g.stroke(); };
      hero(g, P, 1.78, wig * .5, { bulk: 1.45, skin: '#5f86a8', coat: '#4c7192', coat2: '#5f86a8', pants: '#33415f', boots: '#263049', hairStyle: 'bald', noFace: true, belt: P.a, arm: -2.5 + hitK * 2.2, armB: .5,
        back: g => { for (const [x, y, r] of [[-.34, -.3, .11], [.3, -.3, .11]]) E(g, x, y, r, r * .85, '#dfe8f5'); },
        chest: g => { poly(g, [[-.29, -.16], [-.17, -.16], [.27, .1], [.27, .17]], P.m); E(g, .02, .02, .2, .19, '#8a5a22'); E(g, .02, .02, .165, .155, '#f0c060', false); g.strokeStyle = '#8a5a22'; g.lineWidth = .018; for (const r of [.125, .085]) { g.beginPath(); g.ellipse(.02, .02, r, r * .94, 0, 0, TAU); g.stroke(); } g.beginPath(); for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; g.moveTo(.02, .02); g.lineTo(.02 + Math.cos(a) * .075, .02 + Math.sin(a) * .07); } g.stroke(); g.strokeStyle = INK; g.lineWidth = .028; },
        head: (g, x, y) => { poly(g, [[x - .15, y - .1], [x - .34, y - .3], [x - .05, y - .19]], '#e8c878'); poly(g, [[x + .12, y - .12], [x + .32, y - .3], [x + .2, y - .05]], '#e8c878');
          for (const [a, b, r] of [[-.17, -.1, .1], [-.05, -.18, .13], [.1, -.16, .11], [-.21, .03, .08]]) E(g, x + a, y + b, r, r * .82, '#eef4fc'); for (const [a, b, r] of [[-.13, -.09, .08], [.03, -.12, .1]]) E(g, x + a, y + b, r, r * .7, '#cbd8ea', false);
          for (const q of [.05, .15]) { E(g, x + q, y + .01, .038, .032, Y, false); E(g, x + q + .008, y + .01, .016, .016, '#fff', false); } E(g, x + .1, y + .13, .14, .06, '#eef4fc'); },
        hold: (g, x, y) => { const a = -2.5 + hitK * 2.2; g.save(); g.translate(x, y); g.rotate(Math.PI - a - TAU + .25); box(g, -.03, -.4, .06, .46, .02, WOOD); box(g, -.1, -.56, .2, .2, .07, '#c23b3b'); g.fillStyle = GOLD; g.fillRect(-.1, -.48, .2, .04); g.restore(); } });
      g.strokeStyle = Y; g.lineWidth = .045; const q = Math.sin(T * 23) > 0 ? 1 : -1; zz(-.72, -.62, -.4, .5, q); zz(.62, -.5, .74, .45, -q); if (atk > 0) { zz(-.6, -.9, .7, -.95, q); E(g, .06, .03, .48, .44, 'rgba(255,242,122,.3)', false); } g.strokeStyle = INK; break; }
    case 'hydra': {
      const C1 = '#2f9d8f', C2 = '#1f6f70', sw = Math.sin(T * 5); g.save(); g.scale(1.3, 1.3); g.lineWidth = .04;
      g.fillStyle = C2; g.beginPath(); g.moveTo(-.3, .1); g.bezierCurveTo(-.7, .3, -.95, .1, -.98, -.2 + sw * .04); g.bezierCurveTo(-.8, .02, -.6, .02, -.3, -.12); g.closePath(); g.fill(); g.stroke();
      const neck = (x0, y0, cx1, cy1, x, y, c, eye) => {
        for (const [w, col] of [[.23, INK], [.16, c]]) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx1, cy1, x, y); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .04;
        g.save(); g.translate(x, y); poly(g, [[-.12, -.05], [-.28, -.2], [-.04, -.13]], CREAM); poly(g, [[-.13, -.1], [.06, -.15], [.3, -.06], [.31, .03], [-.05, .1], [-.14, .05]], c); poly(g, [[-.02, .09], [.28, .06 + hitK * .07], [.2, .12 + hitK * .09], [-.02, .14]], C2); E(g, .06, -.06, .045, .04, '#fff', false); g.fillStyle = eye; g.fillRect(.06, -.08, .035, .045); poly(g, [[.14, .035], [.17, .09], [.2, .035]], '#fff', false);
        if (atk > 0) { E(g, .4, .04, .13, .07, 'rgba(255,140,40,.95)', false); E(g, .37, .04, .07, .035, '#fff3b0', false); } g.restore(); };
      neck(.0, -.1, -.35, -.5, -.2 + sw * .03, -.74, '#4bb6a2', '#c22');
      for (const x of [-.26, .12]) box(g, x + wig * .02, .12, .15, .26, .05, C2);
      E(g, -.05, .02, .4, .25, C1); E(g, .04, .1, .26, .14, CREAM, false); for (const x of [-.32, -.16, 0]) poly(g, [[x - .06, -.19], [x + .02, -.36], [x + .08, -.2]], P.a);
      for (const x of [-.36, .22]) { box(g, x - wig * .02, .12, .16, .27, .05, C1); g.fillStyle = CREAM; g.fillRect(x - wig * .02 + .02, .34, .12, .04); }
      neck(.2, -.08, .1, -.5, .3, -.56 - sw * .03, C1, '#c22'); neck(.28, .02, .6, -.02, .6 + sw * .02, -.18, '#58c7a8', '#c22');
      box(g, .06, -.08, .16, .16, .05, P.a); g.restore(); break; }
    case 'elephant': {
      const G1 = '#8f96ab', G2 = '#666d84', G3 = '#aab1c4', a = wig * .035; g.save(); g.scale(1.38, 1.38); g.lineWidth = .04;
      for (const x of [-.4, .14]) { box(g, x + a, .1, .18, .4, .06, G2); }
      g.strokeStyle = INK; g.lineWidth = .04; ln(g, -.52, -.1, -.64, .12 + wig * .02); E(g, -.64, .15 + wig * .02, .035, .05, G2);
      E(g, -.1, -.06, .46, .34, G1);
      poly(g, [[-.42, -.32], [.2, -.32], [.26, .14], [-.46, .14]], P.a); g.fillStyle = GOLD; g.fillRect(-.44, .08, .69, .05); for (let x = -.42; x < .24; x += .11) E(g, x + .03, .17, .03, .04, GOLD, false); E(g, -.12, -.08, .09, .09, P.m); E(g, -.12, -.08, .045, .045, GOLD, false);
      for (const x of [-.32, .2]) { box(g, x - a, .1, .19, .41, .06, G1); g.fillStyle = CREAM; for (let i = 0; i < 3; i++) g.fillRect(x - a + .02 + i * .055, .45, .04, .04); }
      for (const [w, col] of [[.19, INK], [.125, G1]]) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(.56, -.12); g.bezierCurveTo(.76, .02, .66, .26, .72 + hitK * .16, .32 - hitK * .42); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .04;
      E(g, .44, -.22, .24, .23, G1); poly(g, [[.48, -.02], [.6, -.06], [.86, .02 - hitK * .1], [.92, -.08 - hitK * .1], [.82, .1 - hitK * .05]], '#fff8e0'); E(g, .3, -.18, .16, .22 + Math.abs(wig) * .015, G2); E(g, .31, -.17, .1, .15, '#c79aa4', false); E(g, .54, -.25, .035, .04, '#fff', false); g.fillStyle = INK; g.fillRect(.54, -.265, .03, .04); poly(g, [[.34, -.42], [.6, -.4], [.52, -.31], [.42, -.33]], P.m); E(g, .48, -.36, .03, .03, GOLD, false);
      g.save(); g.translate(-.14, -.5); hero(g, P, .74, 0, { coat: '#f3b52e', coat2: '#d8932a', hair: '#1d1520', hairStyle: 'long', pants: '#fff0d0', cape: P.b, belt: P.a, armB: 2.6 - hitK * 1.6, arm: -.9, head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .13, .4, .06); E(g, x + .02, y - .13, .045, .045, GOLD, false); }, holdB: (g, x, y) => sword(g, x, y, Math.PI - (2.6 - hitK * 1.6) + .3, .55) }); g.restore();
      g.restore(); break; }
    case 'warlady': hero(g, P, 1.1, wig, { coat: '#f3b52e', coat2: '#d8932a', hair: '#1d1520', hairStyle: 'long', pants: '#fff0d0', boots: '#7a3b22', cape: P.b, belt: P.a, armB: 2.5 - hitK * 1.7, arm: -2.1 + hitK * 1.5,
      chest: g => { poly(g, [[-.15, -.16], [.15, -.16], [.08, .05], [-.08, .05]], STEEL); E(g, 0, -.08, .045, .045, P.a, false); }, head: (g, x, y) => { g.fillStyle = P.a; g.fillRect(x - .2, y - .13, .4, .06); poly(g, [[x - .19, y - .11], [x - .4, y - .02 + wig * .03], [x - .3, y - .09]], P.a, false); E(g, x + .02, y - .1, .045, .045, GOLD, false); },
      holdB: (g, x, y) => sword(g, x, y, Math.PI - (2.5 - hitK * 1.7) + .35, .52), hold: (g, x, y) => sword(g, x, y, Math.PI - (-2.1 + hitK * 1.5) - TAU + .35, .52) }); break;
    case 'foxlady': hero(g, P, 1.02, wig, { robe: true, coat: '#fdf1f4', coat2: '#f5c4d4', hair: '#f4f0fa', hairStyle: 'long', arm: -1.9 + hitK * .5, armB: .6, belt: P.a,
      back: g => { for (let i = 0; i < 9; i++) { const a = -2.95 + i * .27 + Math.sin(T * 4 + i) * .035, l = .62 + .05 * Math.sin(i * 2); g.save(); g.translate(-.1, .16); g.rotate(a + Math.PI / 2); g.beginPath(); g.moveTo(-.03, 0); g.bezierCurveTo(-.15, -l * .4, -.13, -l * .85, 0, -l); g.bezierCurveTo(.13, -l * .85, .15, -l * .4, .03, 0); g.closePath(); g.fillStyle = i % 2 ? '#ffffff' : '#f7dfe8'; g.fill(); g.stroke(); poly(g, [[-.075, -l * .76], [0, -l * .68], [.075, -l * .76], [.04, -l * .93], [0, -l * .97], [-.04, -l * .93]], '#ff7fb0', false); g.restore(); } },
      chest: g => { poly(g, [[-.12, -.15], [.12, -.15], [.02, .04], [-.02, .04]], P.a, false); poly(g, [[-.27, .37], [.27, .37], [.25, .29], [-.25, .29]], P.m, false); },
      head: (g, x, y) => { for (const q of [-1, 1]) { poly(g, [[x + q * .05, y - .15], [x + q * .2, y - .37], [x + q * .21, y - .08]], '#f4f0fa'); poly(g, [[x + q * .1, y - .17], [x + q * .18, y - .3], [x + q * .18, y - .12]], '#ff9fc4', false); } g.fillStyle = '#ff5a8a'; g.fillRect(x + .09, y - .13, .03, .05); },
      hold: (g, x, y) => { E(g, x + .06, y - .1, .16 + hitK * .05, .16 + hitK * .05, 'rgba(255,110,190,.4)', false); E(g, x + .06, y - .1, .085, .085, '#ff9ad6'); E(g, x + .04, y - .125, .03, .03, '#fff', false); } }); break;
    case 'puppeteer': case 'puppet': {
      const doll = (g, sc) => hero(g, P, sc, wig, { coat: P.a, coat2: P.m, skin: '#e8b06a', pants: '#a83232', boots: '#5a2a1a', hair: '#1f1418', belt: GOLD, arm: -1.6 + hitK * 1.2, armB: 1.3 - wig * .3, head: (g, x, y) => { E(g, x - .1, y - .2, .075, .075, '#1f1418'); E(g, x + .1, y - .2, .075, .075, '#1f1418'); E(g, x + .02, y + .06, .035, .025, '#e0503a', false); E(g, x + .19, y + .05, .035, .025, '#e0503a', false); },
        chest: g => { g.strokeStyle = 'rgba(90,40,20,.7)'; g.lineWidth = .02; ln(g, -.12, -.12, -.14, .12); ln(g, .1, -.12, .12, .12); g.strokeStyle = INK; g.lineWidth = .05 / sc; } });
      if (k === 'puppet') { doll(g, .88); break; }
      hero(g, P, 1.08, wig, { robe: true, coat: '#2c4c86', coat2: '#213a68', hair: '#2a2230', beard: '#e9e6ea', belt: P.a, arm: -2 + hitK * .5, armB: .4,
        chest: g => { g.fillStyle = CREAM; g.fillRect(-.02, -.15, .04, .5); for (let i = 0; i < 4; i++) { g.strokeStyle = '#7fd6ff'; g.lineWidth = .028; g.beginPath(); g.arc(-.2 + i * .135, .36, .07, Math.PI, 0); g.stroke(); } g.strokeStyle = INK; },
        head: (g, x, y) => { box(g, x - .22, y - .2, .45, .13, .06, P.a); E(g, x, y - .2, .15, .06, P.m); },
        hold: (g, x, y) => { g.save(); g.translate(x, y); g.rotate(.85 - hitK * .3); box(g, -.025, -.62, .05, .8, .02, '#c9a24c'); g.restore(); g.save(); g.translate(x + .46, y - .34 + Math.sin(T * 7) * .03); g.rotate(Math.sin(T * 7) * .12); doll(g, .52); g.restore(); } }); break; }
    case 'boxer': hero(g, P, 1.1, wig, { coat: '#f6efe0', coat2: '#e4d8c0', pants: '#f6efe0', boots: SKIN, hair: '#241a22', belt: P.a, armB: 1.1, arm: -1.05 - hitK * .7,
      chest: g => { poly(g, [[-.13, -.16], [.15, -.16], [.03, .06]], SKIN, false); poly(g, [[-.05, .11], [-.13, .34 + wig * .02], [-.05, .34], [.0, .12]], P.a, false); },
      head: (g, x, y) => { E(g, x - .05, y - .25, .08, .08, '#241a22'); g.fillStyle = P.a; g.fillRect(x - .2, y - .13, .4, .055); poly(g, [[x - .19, y - .12], [x - .42, y - .04 + wig * .03], [x - .3, y - .08]], P.a, false); },
      holdB: (g, x, y) => E(g, x, y, .09, .085, '#c9803a'), hold: (g, x, y) => { if (hitK > .2) { E(g, x + .16, y, .22, .17, 'rgba(255,190,70,.55)', false); g.strokeStyle = '#ffe9a0'; g.lineWidth = .035; for (const q of [-.12, 0, .12]) ln(g, x - .34, y + q, x - .12, y + q); g.strokeStyle = INK; g.lineWidth = .05; } E(g, x + .02, y, .1, .095, '#e0954a'); g.fillStyle = CREAM; g.fillRect(x - .07, y - .08, .035, .16); } }); break;
    case 'serpent': {
      const C1 = '#2f7fb8', C2 = '#1f5684', C3 = '#bfe9f5', w = Math.sin(T * 6); g.save(); g.scale(1.22, 1.22); g.lineWidth = .042;
      poly(g, [[-.98, -.16 + w * .04], [-1.12, -.36 + w * .05], [-.82, -.22], [-.72, -.02], [-.86, .06]], P.a);
      for (const [x, y, r] of [[-.66, .06, .19], [-.28, .08, .24]]) { g.fillStyle = C1; g.beginPath(); g.ellipse(x, y + .1 + w * (x > -.4 ? .02 : -.02), r, r * 1.15, 0, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); poly(g, [[x - .1, y - .12], [x, y - .32], [x + .08, y - .11]], P.a); E(g, x, y + .02, r * .5, r * .4, C2, false); }
      for (const [W, col] of [[.36, INK], [.285, C1]]) { g.strokeStyle = col; g.lineWidth = W; g.beginPath(); g.moveTo(.06, .16); g.bezierCurveTo(.02, -.2, .3, -.16, .28, -.5); g.stroke(); } g.strokeStyle = C3; g.lineWidth = .09; g.beginPath(); g.moveTo(.16, .14); g.bezierCurveTo(.12, -.12, .38, -.14, .36, -.42); g.stroke(); g.strokeStyle = INK; g.lineWidth = .042;
      poly(g, [[.1, -.42], [-.08, -.62], [.0, -.34], [-.06, -.2], [.12, -.24]], P.a);
      g.save(); g.translate(.3, -.54); g.rotate(hitK * .3); poly(g, [[-.17, -.1], [.02, -.2], [.26, -.13], [.42, -.03], [.4, .05], [.05, .12], [-.16, .08]], C1); poly(g, [[.02, .11], [.36, .07 + hitK * .08], [.28, .15 + hitK * .1], [.04, .18]], C2); g.fillStyle = '#fff'; for (const x of [.16, .26]) poly(g, [[x, .06], [x + .025, .13], [x + .05, .055]], '#fff', false); E(g, .1, -.07, .055, .05, '#fff6b0', false); g.fillStyle = INK; g.fillRect(.1, -.1, .035, .06); g.strokeStyle = GOLD; g.lineWidth = .03; g.beginPath(); g.moveTo(.36, .02); g.quadraticCurveTo(.56, .06 + w * .04, .52, .22); g.stroke(); g.strokeStyle = INK; g.lineWidth = .042; poly(g, [[-.08, -.15], [-.3, -.3], [.04, -.2]], CREAM); g.restore();
      for (let i = 0; i < 6; i++) { E(g, -.82 + i * .22, .24 + (i % 2 ? w : -w) * .015, .13, .05, 'rgba(190,232,255,.9)', false); } g.restore(); break; }
    case 'stego': {
      const C1 = '#8aa84a', C2 = '#5f7a30', a = wig * .035, q = hitK * .35; g.save(); g.scale(1.3, 1.3); g.lineWidth = .042;
      for (const x of [-.34, .1]) box(g, x + a, .1, .15, .28, .05, C2);
      g.save(); g.translate(-.36, -.02); g.rotate(q); poly(g, [[.06, -.14], [-.3, -.12], [-.62, -.26], [-.34, .04], [.04, .14]], C1); for (const [x, y] of [[-.42, -.19], [-.56, -.25]]) { poly(g, [[x, y], [x - .1, y - .2], [x + .06, y - .04]], CREAM); poly(g, [[x - .02, y + .04], [x - .2, y + .12], [x + .04, y + .1]], CREAM); } g.restore();
      for (const [x, y, h] of [[-.4, -.18, .24], [-.22, -.28, .32], [.0, -.3, .33], [.2, -.2, .24]]) { poly(g, [[x - .1, y + .04], [x - .11, y - h * .55], [x, y - h], [x + .11, y - h * .55], [x + .1, y + .04]], P.a); poly(g, [[x - .04, y], [x, y - h * .7], [x + .04, y]], P.m, false); }
      E(g, -.08, -.02, .44, .28, C1); E(g, -.04, .1, .32, .13, CREAM, false); for (const [x, y] of [[-.3, -.08], [-.1, -.14], [.12, -.08], [-.2, .04]]) E(g, x, y, .05, .035, C2, false);
      for (const x of [-.24, .2]) { box(g, x - a, .12, .16, .27, .05, C1); g.fillStyle = CREAM; g.fillRect(x - a + .01, .34, .13, .04); }
      poly(g, [[.28, -.14], [.46, -.12], [.5, .06], [.3, .12]], C1); box(g, .42, -.14, .32, .2, .08, C1); box(g, .56, -.02, .19, .08, .03, C2); E(g, .55, -.07, .04, .036, '#fff', false); g.fillStyle = INK; g.fillRect(.55, -.085, .03, .036); g.fillRect(.7, -.08, .02, .02); g.restore(); break; }
    case 'ramhead': raptor(g, P, 1.5, wig * .8, { body: '#c98a4a' }); g.save(); g.scale(1.5, 1.5); g.lineWidth = .05 / 1.5; E(g, .27, -.36, .15, .11, '#f0e2c0'); for (const [x, y] of [[.14, -.33], [.17, -.25], [.4, -.36]]) poly(g, [[x - .035, y + .02], [x, y - .06], [x + .035, y + .02]], P.a); E(g, .23, -.4, .05, .025, '#fff', false); poly(g, [[-.16, -.14], [.1, -.15], [.12, .05], [-.18, .07]], P.a); g.fillStyle = GOLD; g.fillRect(-.17, .01, .28, .035); if (hitK > .3) { g.strokeStyle = '#ffe9a0'; g.lineWidth = .03; for (const r of [.19, .26]) { g.beginPath(); g.arc(.3, -.34, r, -1.1, .5); g.stroke(); } g.strokeStyle = INK; } g.restore(); break;
    case 'rattan': hero(g, P, .94, wig, { coat: '#b08a4a', coat2: '#8f6d38', pants: '#5a4630', boots: SKIN, armB: 2.4 - hitK * 1.3, belt: P.a, holdB: (g, x, y) => spear(g, x, y, Math.PI - (2.4 - hitK * 1.3) + .4, .55, .2),
      head: (g, x, y) => { poly(g, [[x - .33, y - .05], [x - .01, y - .36], [x + .32, y - .05]], '#ecd08a'); g.strokeStyle = '#b58f46'; g.lineWidth = .02; for (const q of [-.12, 0, .12]) ln(g, x - .01, y - .33, x + q * 1.6, y - .06); g.strokeStyle = INK; g.lineWidth = .05; },
      front: g => { E(g, .17, .06, .235, .28, '#c99a4c'); E(g, .17, .06, .19, .23, '#eccb84', false); g.strokeStyle = '#a5763a'; g.lineWidth = .022; for (const r of [.7, .45]) { g.beginPath(); g.ellipse(.17, .06, .235 * r, .28 * r, 0, 0, TAU); g.stroke(); } for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; ln(g, .17, .06, .17 + Math.cos(a) * .19, .06 + Math.sin(a) * .23); } g.strokeStyle = INK; g.lineWidth = .05; E(g, .17, .06, .075, .085, P.a); } }); break;
    case 'kiteboy': {
      const sw = Math.sin(T * 3) * .05; g.save(); g.translate(0, sw); g.lineWidth = .05; g.strokeStyle = '#7a5a34'; g.lineWidth = .03; ln(g, -.36, -.5, -.05, -.02); ln(g, .4, -.5, .07, -.02); g.strokeStyle = INK; g.lineWidth = .05;
      for (const [x, d] of [[-.6, 1], [.6, -1]]) { g.strokeStyle = P.m; g.lineWidth = .06; g.beginPath(); g.moveTo(x, -.6); g.quadraticCurveTo(x - .12 * d, -.36 + sw, x + .02, -.14 + Math.sin(T * 6 + d) * .05); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .05;
      g.fillStyle = P.a; g.beginPath(); g.moveTo(-.86, -.56); g.quadraticCurveTo(-.4, -1.22, 0, -1.12); g.quadraticCurveTo(.4, -1.22, .86, -.56); g.quadraticCurveTo(.4, -.72, 0, -.5); g.quadraticCurveTo(-.4, -.72, -.86, -.56); g.closePath(); g.fill(); g.stroke();
      poly(g, [[-.3, -.88], [0, -1.08], [.3, -.88], [0, -.58]], CREAM); E(g, 0, -.84, .12, .12, '#ffd23f'); poly(g, [[.02, -.94], [-.07, -.82], [0, -.82], [-.03, -.73], [.07, -.86], [0, -.86]], '#d8433a', false); g.strokeStyle = P.b; g.lineWidth = .03; ln(g, -.8, -.6, -.3, -.88); ln(g, .8, -.6, .3, -.88); g.strokeStyle = INK;
      g.save(); g.translate(0, .16); hero(g, P, .82, wig * .5, { arm: -2.75 + hitK * .8, armB: 2.75, coat: '#7a4a2a', coat2: SKIN, pants: '#7a4a2a', boots: SKIN, hair: '#1f1626', belt: P.a, head: (g, x, y) => { E(g, x - .03, y - .22, .06, .07, '#1f1626'); } }); g.restore(); g.restore(); break; }
    case 'snowman': {
      const a = wig * .03; g.save(); g.rotate(a); g.lineWidth = .05; g.strokeStyle = '#5e3b20'; g.lineWidth = .055; ln(g, -.24, -.08, -.52, -.24 + a); ln(g, -.44, -.2, -.5, -.36); const hy = -.24 + hitK * .3; ln(g, .24, -.08, .54, hy); ln(g, .46, hy * .8, .56, hy - .14); g.strokeStyle = INK; g.lineWidth = .05;
      E(g, 0, .24, .38, .3, '#e6f3fd'); E(g, 0, -.12, .28, .25, '#f4fbff'); for (const y of [-.14, -.02]) E(g, .06, y, .035, .035, INK, false); E(g, .02, -.46, .235, .22, '#fdffff');
      poly(g, [[-.2, -.32], [.24, -.32], [.26, -.22], [-.22, -.22]], P.a); poly(g, [[-.12, -.24], [-.24, .06], [-.1, .07], [-.02, -.23]], P.m);
      for (const x of [.02, .15]) { E(g, x, -.5, .03, .04, INK, false); } poly(g, [[.09, -.45], [.38, -.4], [.1, -.37]], '#ff9a3a'); poly(g, [[-.34, -.56], [.02, -.94], [.38, -.56]], '#ecd08a'); g.strokeStyle = '#b58f46'; g.lineWidth = .025; for (const q of [-.2, -.06, .1, .24]) ln(g, .02, -.9, q, -.58); g.strokeStyle = INK; g.restore(); break; }
    case 'clay': hero(g, P, 1, wig, { coat: '#b8683e', coat2: '#a05630', skin: '#cf8558', pants: '#8f4a2a', boots: '#6f3820', hair: '#8f4a2a', belt: P.a, arm: -.9 + hitK * .5, noFace: false,
      chest: g => { for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) box(g, -.16 + x * .11, -.13 + y * .075, .09, .06, .015, '#cf8558', false); },
      head: (g, x, y) => { g.fillStyle = '#a05630'; g.beginPath(); g.arc(x, y - .03, .215, Math.PI, 0); g.closePath(); g.fill(); g.stroke(); box(g, x - .06, y - .33, .12, .12, .04, '#8f4a2a'); g.fillStyle = P.a; g.fillRect(x - .21, y - .07, .42, .045); }, hold: (g, x, y) => spear(g, x, y, .5 + hitK * .6, .72, .28) }); break;
    case 'kiln': {
      g.lineWidth = .06; const hot = .65 + .2 * Math.sin(T * 8); for (let i = 0; i < 3; i++) E(g, .3 + i * .07, -1.04 - i * .17 - .03 * Math.sin(T * 4 + i), .13 - i * .02, .1 - i * .02, `rgba(150,138,140,${.6 - i * .15})`, false);
      box(g, .16, -.98, .26, .5, .05, '#8f4a2a'); box(g, .12, -1.02, .34, .1, .04, '#6f3820');
      g.fillStyle = '#c4713f'; g.beginPath(); g.moveTo(-.76, .42); g.bezierCurveTo(-.82, -.9, .82, -.9, .76, .42); g.closePath(); g.fill(); g.stroke();
      g.strokeStyle = '#9a5230'; g.lineWidth = .035; for (const [y, w] of [[-.3, .5], [-.08, .64], [.14, .7]]) { g.beginPath(); g.moveTo(-w, y); g.quadraticCurveTo(0, y - .1, w, y); g.stroke(); } for (const [x, y] of [[-.3, -.36], [.2, -.38], [-.5, -.14], [.48, -.14], [-.6, .08], [.58, .08]]) ln(g, x, y, x, y + .18); g.strokeStyle = INK; g.lineWidth = .06;
      g.fillStyle = '#5a2c1a'; g.beginPath(); g.moveTo(-.34, .42); g.lineTo(-.34, .06); g.arc(0, .06, .34, Math.PI, 0); g.lineTo(.34, .42); g.closePath(); g.fill(); g.stroke(); E(g, 0, .28, .26, .24 * hot + .06, '#ff7a1e', false); E(g, 0, .32, .16, .17 * hot, '#ffd23f', false); E(g, 0, .35, .08, .08, '#fff6c8', false);
      box(g, -.84, .38, 1.68, .16, .05, '#6f3820'); for (const [x, sc] of [[-.66, 1], [.68, .85]]) { E(g, x, .3, .15 * sc, .17 * sc, '#d98a58'); box(g, x - .08 * sc, .3 - .24 * sc, .16 * sc, .08, .03, '#a05630'); g.fillStyle = P.a; g.fillRect(x - .13 * sc, .27, .26 * sc, .05); }
      box(g, -.5, -1.0, .05, .5, .02, WOOD2); poly(g, [[-.45, -1], [-.14, -.91], [-.45, -.82]], P.a); break; }
    case 'bigbow': {
      g.lineWidth = .055; const pull = atk > 0 ? 0 : .16; poly(g, [[-.62, .52], [-.42, .12], [.42, .12], [.62, .52]], WOOD); box(g, -.72, .44, 1.44, .15, .05, WOOD2); for (const x of [-.46, .46]) E(g, x, .5, .13, .13, '#7a5332');
      E(g, 0, .1, .42, .26, '#5f8f4a'); g.strokeStyle = '#3f6a33'; g.lineWidth = .035; for (const x of [-.18, .18]) ln(g, x, -.12, x * 1.2, .33); ln(g, -.4, .08, .4, .08); g.strokeStyle = INK; g.lineWidth = .055;
      box(g, -.1, -.92, .2, 1.1, .05, '#a86a3a'); box(g, -.045, -.9, .09, 1, .02, '#6f4424', false);
      for (const [w, c] of [[.17, INK], [.1, P.a]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(-.86, -.3); g.quadraticCurveTo(-.55, -.84, 0, -.78); g.quadraticCurveTo(.55, -.84, .86, -.3); g.stroke(); } g.strokeStyle = '#fff6da'; g.lineWidth = .035; g.beginPath(); g.moveTo(-.86, -.3); g.lineTo(0, -.3 + pull); g.lineTo(.86, -.3); g.stroke(); g.strokeStyle = INK; g.lineWidth = .045; for (const x of [-.86, .86]) E(g, x, -.3, .07, .07, GOLD);
      for (const x of [-.13, 0, .13]) { box(g, x - .02, -.98 + pull, .04, .7, .015, WOOD); poly(g, [[x - .06, -.94 + pull], [x, -1.14 + pull], [x + .06, -.94 + pull]], STEEL); } poly(g, [[-.13, .02], [0, -.12], [.13, .02], [.09, .2], [-.09, .2]], GOLD); E(g, 0, .07, .045, .045, '#7fe0ff', false); break; }
    case 'quake': { E(g, 0, .16, .58, .3, '#7a5a3a'); E(g, 0, .1, .52, .24, '#b08a58', false); poly(g, [[-.5, .06], [-.2, .13], [-.1, .02], [.1, .16], [.24, .04], [.5, .12], [.22, .14], [.08, .26], [-.1, .12], [-.2, .22]], '#2a1a14', false); poly(g, [[-.06, .12], [.02, .3], [.1, .16]], '#2a1a14', false); for (const [x, y, r] of [[-.3, -.2, .15], [.08, -.36, .19], [.36, -.14, .12]]) { poly(g, [[x - r, y + r * .5], [x - r * .5, y - r], [x + r * .6, y - r * .8], [x + r, y + r * .3], [x + r * .2, y + r]], '#8d8a96'); poly(g, [[x - r * .4, y - r * .5], [x + r * .4, y - r * .5], [x, y + r * .1]], '#b4b2bf', false); } g.strokeStyle = '#ffd98a'; g.lineWidth = .05; for (const [x, y] of [[-.42, -.02], [.24, -.06], [-.08, -.1]]) ln(g, x, y, x, y - .12); break; }
    case 'smoke': {    // a round bomb with a lit fuse in a violet cloud
      for (const [x, y, r, c] of [[-.4, .2, .3, '#6a5a8c'], [.42, .18, .32, '#6a5a8c'], [-.3, -.22, .28, '#8a78b0'], [.34, -.24, .26, '#8a78b0'], [0, .38, .32, '#a897cc']]) E(g, x, y, r, r * .86, c); for (const [x, y, r] of [[-.42, .16, .2], [.42, .14, .2], [-.3, -.26, .18], [.34, -.27, .16]]) E(g, x, y, r, r * .8, 'rgba(215,200,245,.4)', false);
      E(g, 0, .04, .34, .34, '#2b2638'); E(g, -.11, -.08, .1, .08, 'rgba(255,255,255,.5)', false); box(g, -.1, -.37, .2, .12, .03, '#c9a24a'); g.strokeStyle = INK; g.lineWidth = .1; g.beginPath(); g.moveTo(0, -.37); g.quadraticCurveTo(.04, -.56, .2, -.55); g.stroke(); g.strokeStyle = '#e8d8b0'; g.lineWidth = .05; g.stroke(); g.strokeStyle = INK; g.lineWidth = .05;
      const q = .1 + Math.sin(T * 14) * .02; poly(g, Array.from({ length: 10 }, (_, i) => [.24 + Math.cos(i / 10 * TAU) * (i % 2 ? q * .5 : q * 1.5), -.56 + Math.sin(i / 10 * TAU) * (i % 2 ? q * .5 : q * 1.5)]), '#ffd23f'); poly(g, [[-.17, .02], [-.03, .07], [-.17, .12]], '#ff5a8a', false); poly(g, [[.17, .02], [.03, .07], [.17, .12]], '#ff5a8a', false); break; }
    case 'ward': { g.strokeStyle = '#7fd6ff'; g.lineWidth = .08; g.beginPath(); g.arc(0, 0, .55, 0, TAU); g.stroke(); g.strokeStyle = 'rgba(230,250,255,.9)'; g.lineWidth = .03; g.beginPath(); g.arc(0, 0, .55, 0, TAU); g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; g.save(); g.rotate(-.12); box(g, -.2, -.44, .4, .86, .04, '#ffd84f'); box(g, -.15, -.39, .3, .76, .02, '#ffe891', false); g.strokeStyle = '#d2322d'; g.lineWidth = .05; g.beginPath(); g.moveTo(-.09, -.3); g.lineTo(.09, -.3); g.moveTo(0, -.3); g.lineTo(0, -.12); g.moveTo(-.1, -.14); g.quadraticCurveTo(.16, -.06, -.02, .04); g.quadraticCurveTo(-.16, .12, .1, .2); g.moveTo(0, .2); g.lineTo(0, .3); g.stroke(); g.restore(); for (const [x, y] of [[-.42, -.3], [.44, -.2], [.36, .36]]) { g.fillStyle = '#fff'; g.fillRect(x - .02, y - .07, .04, .14); g.fillRect(x - .07, y - .02, .14, .04); } break; }
    case 'freeze': {
      g.strokeStyle = '#bff4ff'; g.lineWidth = .09;
      for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; ln(g, 0, 0, Math.cos(a) * .5, Math.sin(a) * .5); ln(g, Math.cos(a) * .3, Math.sin(a) * .3, Math.cos(a + .5) * .42, Math.sin(a + .5) * .42); }
      E(g, 0, 0, .13, .13, '#fff');
      break; }
    case 'rocket': {    // a red paper rocket with a golden dragon head, tail burning
      g.save(); g.rotate(.75);
      for (const [w, h, c] of [[.17, .5, '#ff5a1e'], [.11, .36, '#ffb02a'], [.055, .22, '#fff6c0']]) poly(g, [[-w, .42], [w, .42], [w * .55, .42 + h * .6], [0, .42 + h], [-w * .55, .42 + h * .6]], c, false);
      for (const q of [-1, 1]) poly(g, [[q * .16, .1], [q * .42, .44], [q * .36, .52], [q * .15, .4]], '#ffc93a');
      box(g, -.19, -.26, .38, .7, .08, '#e8322a'); box(g, -.12, -.22, .07, .6, .03, '#ff7a5a'); box(g, -.21, -.02, .42, .09, .03, '#ffd25e'); box(g, -.21, .3, .42, .1, .03, '#ffd25e'); E(g, 0, .18, .08, .08, '#ffe9a0');
      for (const q of [-1, 1]) { poly(g, [[q * .1, -.34], [q * .36, -.36], [q * .3, -.2], [q * .16, -.2]], '#2fb86a'); poly(g, [[q * .1, -.56], [q * .3, -.8], [q * .2, -.48]], '#fff3d0'); }
      poly(g, [[-.2, -.24], [-.23, -.5], [-.13, -.7], [0, -.86], [.13, -.7], [.23, -.5], [.2, -.24]], '#ffbf2e');
      for (const q of [-1, 1]) { E(g, q * .11, -.5, .07, .075, '#fff'); E(g, q * .1, -.52, .032, .042, '#1c1230', false); E(g, q * .05, -.73, .02, .025, '#7a3a08', false); }
      poly(g, [[-.13, -.36], [.13, -.36], [.08, -.27], [-.08, -.27]], '#8a1414'); for (const q of [-.08, 0, .08]) poly(g, [[q - .035, -.36], [q + .035, -.36], [q, -.3]], '#fff', false);
      g.restore(); break; }
    case 'meteor': {
      for (let i = 0; i < 4; i++) E(g, -.3 - i * .12, -.3 - i * .12, .2 - i * .04, .14 - i * .03, i % 2 ? '#ffd23f' : '#ff7a2a', false, .8);
      E(g, .05, .05, .32, .3, '#6b4a3a'); E(g, -.04, -.04, .1, .08, '#8a6a58', false); E(g, .14, .12, .07, .06, '#4a3024', false);
      break; }
    case 'thunder': {
      for (const [x, y, r] of [[-.22, -.22, .2], [.05, -.3, .24], [.3, -.2, .18], [.04, -.14, .26]]) E(g, x, y, r, r * .8, '#5a5f78');
      poly(g, [[.02, -.04], [.16, -.04], [.06, .14], [.18, .14], [-.08, .5], [0, .2], [-.12, .2]], '#fff36b');
      break; }
    case 'copycat': {    // a hand mirror with cat ears: half the face is real, half is its blue reflection
      g.save(); g.rotate(.1); box(g, -.09, .3, .18, .42, .08, '#b8741e'); box(g, -.05, .4, .1, .22, .04, '#ffd25e');
      for (const q of [-1, 1]) { poly(g, [[q * .1, -.38], [q * .4, -.72], [q * .47, -.2]], '#ffcf4a'); poly(g, [[q * .21, -.4], [q * .36, -.58], [q * .39, -.3]], q < 0 ? '#ff8fb8' : '#8fd8ff', false); }
      E(g, 0, -.06, .49, .46, '#ffcf4a'); E(g, 0, -.06, .39, .37, '#ff9a3c');
      g.save(); g.beginPath(); g.rect(0, -1, 1, 2); g.clip(); E(g, 0, -.06, .39, .37, '#3fc4ff'); g.restore();
      for (const q of [-1, 1]) { E(g, q * .16, -.12, .085, .105, '#fff'); E(g, q * .16, -.11, .035, .085, '#1c1230', false); E(g, q * .17 - .02, -.15, .02, .022, '#fff', false); g.strokeStyle = q < 0 ? '#7a2e08' : '#0a4a7a'; g.lineWidth = .03; ln(g, q * .2, .04, q * .36, .01); ln(g, q * .2, .09, q * .35, .11); }
      E(g, 0, .03, .045, .032, '#ff5a8a'); g.strokeStyle = '#3a1408'; g.lineWidth = .035; g.beginPath(); g.moveTo(-.12, .09); g.quadraticCurveTo(-.06, .17, 0, .08); g.quadraticCurveTo(.06, .17, .12, .09); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = .045; ln(g, .12, -.36, .28, -.24); ln(g, .24, -.36, .32, -.3);
      g.restore(); break; }
    case 'twin': {    // two bottles, one real and one blue shadow
      const flask = (x, y, a, b, cork) => { g.fillStyle = a; g.beginPath(); g.moveTo(x - .09, y - .4); g.lineTo(x - .09, y - .16); g.bezierCurveTo(x - .4, y - .02, x - .34, y + .38, x, y + .38); g.bezierCurveTo(x + .34, y + .38, x + .4, y - .02, x + .09, y - .16); g.lineTo(x + .09, y - .4); g.closePath(); g.fill(); g.stroke();
        g.fillStyle = b; g.beginPath(); g.moveTo(x - .25, y + .08); g.quadraticCurveTo(x - .12, y + .01, x, y + .08); g.quadraticCurveTo(x + .12, y + .15, x + .25, y + .08); g.bezierCurveTo(x + .25, y + .3, x + .12, y + .32, x, y + .32); g.bezierCurveTo(x - .12, y + .32, x - .25, y + .3, x - .25, y + .08); g.fill();
        box(g, x - .13, y - .48, .26, .1, .03, cork); E(g, x - .14, y - .0, .035, .07, 'rgba(255,255,255,.85)', false); E(g, x + .08, y + .2, .04, .04, 'rgba(255,255,255,.7)', false); E(g, x - .04, y + .25, .025, .025, 'rgba(255,255,255,.7)', false); };
      g.save(); g.globalAlpha *= .6; flask(.24, -.1, '#9fe8ff', '#38c8ff', '#7fd6ff'); g.restore();
      flask(-.14, .08, '#dff6ff', '#22b4ee', WOOD);
      break; }
    case 'spring': {
      E(g, 0, .28, .44, .16, '#6b4a2b'); E(g, 0, .25, .36, .11, '#5ab8f0');
      poly(g, [[0, -.5], [.22, -.14], [.18, .06], [0, .14], [-.18, .06], [-.22, -.14]], '#7fd6ff');
      E(g, -.07, -.1, .05, .08, '#e8fbff', false);
      g.fillStyle = '#8dff8a'; for (const [x, y] of [[.3, -.3], [-.32, -.2], [.36, .0]]) { g.fillRect(x - .02, y - .07, .04, .14); g.fillRect(x - .07, y - .02, .14, .04); }
      break; }
  }
  g.restore();
}

/* figures are drawn smooth, then baked once per animation frame with soft light, shade and a bold outline, and cached */
let PX = 40, UPX = 56;    // screen pixels a tile for the field and keeps (PX) and for fighters (UPX); set in resize()
const SPRX = { lancer: 1.4, ankylo: 1.3, mother: 1.45, wall: 1.05, cannon: .95, firebirds: .8, paladin: 1.05, spears: 1.1, giant: 1.85, trex: 1.75, elder: 1.75, dragon: 1.15, trike: 1.3, ptero: 1.1, hut: 1.3, catapult: 1.45, nest: 1.1, rider: 1.1, mage: 1.05,
  pouncer: 1.05, bats: .62, shaman: 1.1, forge: 1.6, turtle: 1.2, balloon: 1.45, golem: 2, pebble: 1.1, mole: 1, geckos: .62,
  crypt: 1.3, workshop: 1.45, batcave: 1.3, tigerden: 1.4, knighthall: 1.5, general: 1.3, brachio: 2.1, lair: 1.4, slingtower: 1.5, caller: 1.2, boneking: 1.75, stoneguard: 1.2, barracks: 1.4, portal: 1.25, hive: 1.15, witch: 1.2, herder: 1.15, skel: .85, imp: .7, recruit: .95, wasp: .55, raider: .8, ember: .55, lampcart: 1.35, warlord: 1.7, ghost: 1, magma: 1.75, cart: 1.25, pump: 1.25, maiden: 1.1, piercer: 1.1, angler: 1.2, toadmum: 1.2, toad: .6, countess: 1.2, logger: 1.15, ironhorse: 1.6, sundrake: 1.3, everbird: 1.45, egg: .6,
  drumgiant: 1.95, hydra: 1.6, elephant: 1.75, warlady: 1.2, foxlady: 1.2, puppeteer: 1.35, puppet: .85, boxer: 1.05, serpent: 1.45, stego: 1.55, ramhead: 1.15, rattan: 1, kiteboy: 1.35, snowman: 1.05, fanboy: 1.1, clay: 1.1, kiln: 1.55, bigbow: 1.25,
  toadboy: 1.1, toadking: 1.75, tadjar: 1.3, toadgirl: 1.12, ptoad: .82, gulper: 1.75, sweeper: 1.35, warden: 1.9,
  icespirit: .7, firespirit: .75, cannoneer: 1.75, axeman: 1.3, monk: 1.1, dasher: 1.25, archqueen: 1.15, spitter: 1.05, darkrider: 1.5, zaptower: 1.15, cage: 1.1, tunnel: 1, wrestler: 1.2, digger: 1, rock: .95, mountaingod: 2.05, seagod: 1.35,
  mirrorknight: 1.55, holyguard: 1.45, moonblade: 1.4, reaper: 1.6, spellsage: 1.5, trapper: 1.3, sealstone: 1.5, sealgod: 2.1,
  lampgirl: 1.35, owleye: 1.2, sniffer: 1.45, windlord: 1.95, firejug: 1.4, dawndrake: 1.3, beacon: 1.55, windmill: 1.6,
  sparkspirit: .75, healspirit: .8, potboy: 1, axegirl: 1.15, darter: 1.15, irondrake: 1.1, prince: 1.05, bodyguard: 1.3, bonearmy: 1.1, ram: 1.35, shotgun: 1.25, driller: 1.3, runegiant: 1.9, bombtower: 1.45, buffalo: .85, bigbro: 1.75, brothers: 1.75, bowler: 1.8, stormdrake: 1.3, rebels: 1.2, lassogirl: 1.6, cannoncart: 1.1, cartgun: 1.05, shieldline: 1.15, ricepot: 1.15, smith: 1.2, herald: 1.45 };
const SPR = new Map(), CTX2 = CanvasRenderingContext2D.prototype;
// little squares in the drawings come out as rounded pills, so nothing looks blocky
function softRect(x, y, w, h) { if (w < 0) { x += w; w = -w; } if (h < 0) { y += h; h = -h; } rr(this, x, y, w, h, Math.min(w * .45, h * .45, .09)); this.fill(); }
function bakeSprite(n, px, cx, cy, f, ow) {
  const B = bakeSprite, c = B.c || (B.c = document.createElement('canvas')), s = B.s || (B.s = document.createElement('canvas'));
  c.width = c.height = s.width = s.height = n;
  const g = c.getContext('2d'); g.fillRect = softRect;
  g.translate(cx, cy); g.scale(px, px); g.lineJoin = 'round'; g.lineCap = 'round'; f(g);
  // light from the top left, a violet shade below, laid only over the figure
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-atop';
  const lg = g.createLinearGradient(n * .32, n * .12, n * .62, n * .92);
  lg.addColorStop(0, 'rgba(255,246,220,.26)'); lg.addColorStop(.44, 'rgba(255,255,255,0)'); lg.addColorStop(.58, 'rgba(28,8,58,0)'); lg.addColorStop(1, 'rgba(28,8,58,.34)');
  g.fillStyle = lg; CTX2.fillRect.call(g, 0, 0, n, n); g.globalCompositeOperation = 'source-over';
  // the outline: the silhouette in dark ink, stamped all round behind the figure
  const sg = s.getContext('2d'); sg.drawImage(c, 0, 0); sg.globalCompositeOperation = 'source-in'; sg.fillStyle = '#160d22'; sg.fillRect(0, 0, n, n);
  const out = document.createElement('canvas'); out.width = out.height = n; const q = out.getContext('2d'), r = Math.max(1.2, ow * px);
  for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; q.drawImage(s, Math.cos(a) * r, Math.sin(a) * r); }
  q.drawImage(c, 0, 0);
  return out;
}
function sprite(k, o, fr, atk, px) {
  px = px || UPX; k = baseOf(k);
  const key = k + '|' + o + '|' + fr + '|' + atk + '|' + px; let sp = SPR.get(key); if (sp) return sp;
  const n = Math.ceil(((SPRX[k] || .95) * 2 + .16) * px) + 4;
  const c = bakeSprite(n, px, n / 2, n / 2, g => drawCritter(g, k, o, fr * Math.PI / 40, atk ? .11 : 0, 0), .055);
  sp = { c, n, px }; SPR.set(key, sp); return sp;
}
// for a fighter on the field: while a frame is not drawn yet, show the nearest one there is
function uSprite(k, o, fr, atk, px) {
  if (px) return sprite(k, o, fr, atk, px); const b = baseOf(k) + '|' + o + '|', e = '|' + UPX; let sp = SPR.get(b + fr + '|' + atk + e); if (sp) return sp;
  for (let q = 1; q < 16; q++) if (sp = SPR.get(b + ((fr + q) & 7) + '|' + (q < 8 ? atk : 1 - atk) + e)) return sp; return sprite(k, o, fr, atk);
}
function towerSprite(team, main, dead) {
  const key = 'tw' + team + main + dead + '|' + PX; let sp = SPR.get(key); if (sp) return sp;
  const n = Math.ceil(6.2 * PX) + 4, c = bakeSprite(n, PX, n / 2, n / 2 + .6 * PX, g => towerBody(g, team, main, dead), .05);
  sp = { c, n, px: PX }; SPR.set(key, sp); return sp;
}
// a sprite at (x, y) in tile units, facing f (1 right, -1 left)
function drawSprite(g, sp, x, y, f, scale, sx = 1, sy = 1) { const k = scale / sp.px; g.save(); g.translate(x, y + (1 - sy) * scale * .45); g.scale(f * k * sx, k * sy); g.drawImage(sp.c, -sp.n / 2, -sp.n / 2); g.restore(); }
// the same picture in plain blue, for copies
const GHO = new WeakMap();
function ghostOf(sp) { let o = GHO.get(sp); if (o) return o; const c = document.createElement('canvas'); c.width = sp.c.width; c.height = sp.c.height; const g = c.getContext('2d'); g.drawImage(sp.c, 0, 0); g.globalCompositeOperation = 'source-atop'; g.fillStyle = '#38c8ff'; g.globalAlpha = .85; g.fillRect(0, 0, c.width, c.height); o = { c, n: sp.n, px: sp.px }; GHO.set(sp, o); return o; }
// card pictures, made once per card and colour
const PORT = {};
function portrait(k, o) {
  const key = k + o, cat = k !== baseOf(k); if (PORT[key]) return PORT[key]; k = baseOf(k);
  // bake the figure big with a thinner outline, find where it really is, and fit all of it in the picture
  const W0 = 160, H0 = 176, px = 96, n = Math.ceil(((SPRX[k] || .95) * 2 + .2) * px) + 4;
  const sp = bakeSprite(n, px, n / 2, n / 2, g => drawCritter(g, k, o, 0, 0, 0), .035);
  const D = sp.getContext('2d').getImageData(0, 0, n, n).data; let x0 = n, y0 = n, x1 = 0, y1 = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (D[(y * n + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < x0) { x0 = y0 = 0; x1 = y1 = n - 1; }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, d = CARDS[k], P = PAL[o], sc = Math.min(W0 * .92 / bw, H0 * .86 / bh), dw = bw * sc, dh = bh * sc, dx = (W0 - dw) / 2, dy = (H0 - dh) / 2 + H0 * .02;
  const c = document.createElement('canvas'); c.width = W0; c.height = H0; const g = c.getContext('2d');
  const gl = g.createRadialGradient(W0 / 2, H0 * .5, 6, W0 / 2, H0 * .5, W0 * .55); gl.addColorStop(0, `rgba(${P.glow},.42)`); gl.addColorStop(.65, `rgba(${P.glow},.1)`); gl.addColorStop(1, `rgba(${P.glow},0)`);
  g.fillStyle = gl; g.fillRect(0, 0, W0, H0);
  if (d.kind !== 'spell' && !d.air) { g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(W0 / 2, dy + dh - 4, dw * .38, 7, 0, 0, TAU); g.fill(); }
  g.imageSmoothingQuality = 'high';
  if (cat) { const b = document.createElement('canvas'); b.width = W0; b.height = H0; const q = b.getContext('2d'); q.drawImage(sp, x0, y0, bw, bh, dx, dy, dw, dh); q.globalCompositeOperation = 'source-atop'; q.fillStyle = '#4fe0ff'; q.globalAlpha = .8; q.fillRect(0, 0, W0, H0); g.globalAlpha = .75; g.drawImage(b, -13, -5); g.drawImage(b, 13, -5); g.globalAlpha = 1; }
  g.drawImage(sp, x0, y0, bw, bh, dx, dy, dw, dh);
  if (cat) { const m = bakeSprite(150, 66, 75, 78, q => drawCritter(q, 'copycat', o, 0, 0, 0), .06); g.drawImage(m, W0 - 76, H0 - 80, 80, 80); }    // the cat signs its copies
  return (PORT[key] = c.toDataURL());
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
// the meadow, the stream and the bridges, painted once at the screen's resolution
const TINT = { goalrun: ['#3fb83a', .85, '#d8ff8a', .16], goldvault: ['#d8a020', .85, '#5a2a08', .2], suddenkeep: ['#b82848', .82, '#2a0818', .24], dragonnest: ['#e0622a', .84, '#4a1010', .24], stampede: ['#f0a81e', .86, '#4ac83a', .24], risingsun: ['#ff9a4a', .82, '#ffd0e0', .22], magicmarket: ['#9a4ae0', .84, '#ff9ae0', .2], herohall: ['#3a6ae0', .84, '#ffe08a', .16], drafttable: ['#1f9a6a', .86, '#0a3a28', .22], geniepeak: ['#2ab8d0', .84, '#5a3ad0', .22], flagfield: ['#c8d020', .8, '#ffe860', .16], borderfort: ['#8a9a5a', .7, '#3a3428', .24], starhill: ['#4a3ab8', .88, '#0e0c3c', .28], lampway: ['#c8482e', .8, '#5a1420', .22], trophywood: ['#2f7a3a', .85, '#0c2a18', .26], hourglass: ['#ffb030', .86, '#ffe49a', .24], bloodring: ['#b83a2a', .82, '#3a1010', .22], luckyfair: ['#e05ab0', .78, '#ffe0a0', .2], titanland: ['#7a8a4a', .8, '#c8b890', .2], twintown: ['#3aa8c8', .82, '#e0d0ff', .2], nomagic: ['#6a7488', .85, '#2a3040', .24], lampglass: ['#58d0b8', .82, '#f0fff8', .24], drybed: ['#d88a4a', .84, '#ffe0b0', .16], fourbridge: ['#4aa85a', .7, '#c8f0e0', .12], turnvale: ['#8a5ad8', .82, '#c0e8ff', .18], grandfair: ['#d83a5a', .8, '#ffc84a', .2], cardarena: ['#4a8a5a', .7, '#1a4a3a', .24], glassworks: ['#4ac0dc', .84, '#c8f0ff', .16], runefield: ['#3a9a6a', .84, '#2a4ac0', .2], soulcrypt: ['#1a7a68', .84, '#0a2a3a', .26], library: ['#b06020', .86, '#5a1a4a', .2], bloodmoon: ['#a01c34', .86, '#2a0a2a', .24], sunflower: ['#a8c82a', .72, '#ffe86a', .14], crystalmine: ['#7a3ac0', .86, '#2a1a7a', .24], ghostship: ['#1f7f94', .84, '#1a2a6a', .24], chessland: ['#4aa06a', .8, '#e8e0a8', .14], candytown: ['#ff7ac0', .85, '#ffd0ea', .22], floatisle: ['#3ac8a0', .82, '#c8f0ff', .16], goldcity: ['#e0b03a', .76, '#fff0a0', .2], mushglow: ['#14607e', .85, '#2a1a7a', .24], dragonbone: ['#d0702a', .84, '#6a1a1a', .24], clocktower: ['#c0963a', .84, '#3a4a9a', .22], shadowfort: ['#3c2490', .88, '#0a0830', .28], sealshrine: ['#d89a4a', .84, '#c83a4a', .14], cardking: ['#6a22c8', .9, '#ff4ab0', .16], cactus: ['#e0a040', .7, '#c8602a', .16], orchard: ['#8ad05a', .5, '#ffb0c8', .22], oldwood: ['#1f7a3a', .7, '#0a2a16', .3], looking: ['#8ad8e8', .62, '#e8f8ff', .24], drill: ['#d09a5a', .7, '#a8302a', .14], terraces: ['#b8d03a', .7, '#3a9a5a', .16], lanternst: ['#6a3a8a', .7, '#ff8a3a', .16], pearl: ['#ffd890', .86, '#ffe8b8', .3], thunder: ['#5a6a9a', .75, '#1a1e4a', .32], vineruin: ['#7a9a5a', .72, '#3a3a2a', .24], theatre: ['#c83a4a', .6, '#5a0e2a', .26], dinovale: ['#5fae2a', .7, '#d8782a', .16], icehall: ['#a8c8ff', .75, '#f4f8ff', .34], sungate: ['#ffc83a', .75, '#ff7a2a', .18], moonhall: ['#4a5ac8', .75, '#d8d0ff', .16], lotus: ['#3fbf9a', .55, '#ffb0d8', .14], warcamp: ['#b08a3a', .7, '#4a2a10', .2], fogvale: ['#7a7ab0', .65, '#c8c4e8', .26], quarry: ['#a89070', .8, '#5a4a38', .24], temple: ['#e8a83a', .6, '#ffdf8a', .14], palms: ['#8ac02a', .65, '#ffd86a', .12], plum: ['#f0a8c8', .6, '#f6f0ff', .26], saltflat: ['#e6e0d0', .75, '#bfe6ff', .22], jade: ['#1fae72', .75, '#06382a', .28], cinder: ['#6a5a5e', .8, '#2a1210', .36], cloudbridge: ['#8fc4ff', .7, '#ffffff', .22], roost: ['#d8582a', .75, '#3a0e06', .3], necropolis: ['#8a86a8', .75, '#1a1830', .4], deluge: ['#2a90c0', .75, '#062e52', .3], summit: ['#6ab04a', .55, '#ffe08a', .16],  coral: ['#2fc7c0', .55, '#ffb8a0', .14], bamboo: ['#4fae3a', .55, '#d8f08a', .12], volcano: ['#8a4a3a', .75, '#2a0c08', .34], icefall: ['#7fc4f0', .7, '#eaf6ff', .3], market: ['#9a3ad0', .62, '#ff7a3a', .13], pass: ['#e8803a', .72, '#ffb060', .16], bog: ['#7a8f2a', .65, '#22330c', .28], bloodcave: ['#a02a4a', .7, '#1c0410', .42], clockwork: ['#c8642a', .8, '#3a1a0c', .24], savanna: ['#ffae10', .85, '#ffc23a', .24], bronze: ['#2f9a7a', .6, '#0c3a34', .24], rift: ['#7a3ad0', .75, '#12042e', .4], aurora: ['#3a8ac8', .65, '#0a2a4a', .24], sunken: ['#1a78c8', .8, '#04204a', .28], inferno: ['#b0301a', .8, '#1c0404', .42], starsea: ['#3a4ad0', .8, '#080a30', .46], throne: ['#8a1f5a', .85, '#ffb020', .14], storm: ['#4a6ab8', .6, '#1a2448', .3], delta: ['#5ab87a', .4, '#2a6a5a', .16], tombs: ['#c87a4a', .55, '#5a2e1a', .24], foxwood: ['#e05a9a', .5, '#4a1440', .26], dragons: ['#12b8b0', .6, '#0e5a72', .14], heaven: ['#4f8cff', .62, '#ffd76a', .1], sands: ['#ffb45a', .55, '#f2c27a', .3], jungle: ['#2f8a3a', .5, '#103a20', .22], glacier: ['#9fd8ff', .6, '#eaf6ff', .42], graves: ['#5a4a9a', .6, '#1a1440', .26], sky: ['#ffc6ee', .5, '#cfe4ff', .34], hellforge: ['#ff5a32', .6, '#3a0e10', .36], void: ['#8a3cff', .7, '#1a0a3e', .3], marsh: ['#4fa58a', .35, '#24433c', .12], peaks: ['#ff8a4a', .4, '#4a2016', .14], frost: ['#a8e4ff', .45, '#e8f6ff', .22], citadel: ['#7a5ad0', .45, '#1c1440', .2] };
// streams that are not water: [edge, middle, glints]
const RIVC = { goalrun: ['#1a6ac8', '#4ab8ff', '#ffffff'], goldvault: ['#8a5a08', '#ffc83a', '#fff6c0'], suddenkeep: ['#4a0820', '#d82a5a', '#ffc0d0'], dragonnest: ['#7a1a08', '#ff6a1e', '#ffe08a'], stampede: ['#2a6a8a', '#5ac0d8', '#f0ffff'], risingsun: ['#c84a6a', '#ff9a8a', '#fff0c0'], magicmarket: ['#4a1aa8', '#b86aff', '#ffd0ff'], herohall: ['#1a2a8a', '#5a8aff', '#fff0a8'], drafttable: ['#0a4a5a', '#2ab0b8', '#d8fff4'], geniepeak: ['#2a2a9a', '#6ad8ff', '#f0e8ff'], flagfield: ['#2a6ab0', '#5ab0f0', '#fff6d0'], borderfort: ['#2a4a5a', '#5a8a98', '#e0f0f0'], starhill: ['#10104a', '#4a50d8', '#fff4b0'], lampway: ['#5a1a4a', '#c84a8a', '#ffe08a'], trophywood: ['#0c3a34', '#2a9a7a', '#d0ffe8'], hourglass: ['#2a7a9a', '#6ad0e0', '#ffffff'], bloodring: ['#4a0a10', '#b8242c', '#ffc8a0'], luckyfair: ['#6a2ac0', '#c86af8', '#fff0a8'], titanland: ['#2a5a7a', '#6aa8c8', '#ffffff'], twintown: ['#4a3ab0', '#8ab0ff', '#ffffff'], nomagic: ['#20283a', '#56688a', '#d8e4ff'], lampglass: ['#2a9aa8', '#a0f8f0', '#ffffff'], fourbridge: ['#1a6aa8', '#4ac0f0', '#e8fbff'], turnvale: ['#3a1a7a', '#7ad0f8', '#f0e0ff'], grandfair: ['#7a1a3a', '#ff8a3a', '#fff0a8'], cardarena: ['#1a3a8a', '#4a8af0', '#fff0c0'], glassworks: ['#3a8ab8', '#a8ecff', '#ffffff'], runefield: ['#1a2a7a', '#5a7af8', '#e0e8ff'], soulcrypt: ['#0a3a34', '#2ab890', '#d8fff0'], library: ['#3a1a5a', '#8a4ac8', '#ffe0a8'], bloodmoon: ['#4a0818', '#c82040', '#ffc0b8'], sunflower: ['#1a7ac0', '#5ac8f8', '#ffffc8'], crystalmine: ['#2a1a6a', '#8a5af0', '#f8d8ff'], ghostship: ['#0a2a4a', '#2a8a9a', '#c8fff0'], chessland: ['#2a4a6a', '#6aa0c8', '#ffffff'], candytown: ['#c83a8a', '#ff9ad0', '#ffffff'], floatisle: ['#4a90e0', '#b0e0ff', '#ffffff'], goldcity: ['#8a5a08', '#f0b83a', '#fffbd0'], mushglow: ['#0a3a5a', '#2ac8c8', '#e0ffff'], dragonbone: ['#6a1a08', '#f0602a', '#ffe8a0'], clocktower: ['#3a3a5a', '#8a90b8', '#ffe8b0'], shadowfort: ['#120a30', '#5a2ab0', '#e0b8ff'], sealshrine: ['#7a2a1a', '#e08a4a', '#fff0b8'], cardking: ['#4a0a6a', '#c84af0', '#fff0a8'], cactus: ['#8a6a3a', '#d8b070', '#fff0c8'], orchard: ['#2a8ab0', '#7ad8f0', '#ffe0ee'], oldwood: ['#0a4a3a', '#2a9a6a', '#c8ffd8'], looking: ['#5aa8d8', '#d0f0ff', '#ffffff'], drill: ['#1a4f9e', '#3a9cf0', '#dcf2ff'], terraces: ['#2a7a8a', '#7ad8c8', '#f0ffe0'], lanternst: ['#1a1450', '#5a3ab0', '#ffc88a'], pearl: ['#0a9ab0', '#5af0e0', '#ffffff'], thunder: ['#14205a', '#3a5ad0', '#fff8a0'], vineruin: ['#2a4a1a', '#6a9a3a', '#e0ffb0'], theatre: ['#5a0a20', '#c02a48', '#ffd890'], dinovale: ['#1a6a8a', '#3ac0c8', '#e8ffd0'], icehall: ['#6a90e0', '#c8dcff', '#ffffff'], sungate: ['#b05a08', '#ffb02a', '#fff4b0'], moonhall: ['#141a5a', '#5a6af0', '#f4f0ff'], lotus: ['#12806a', '#4fd8a8', '#ffe0f0'], warcamp: ['#5a4320', '#b08a4a', '#ffe8b0'], fogvale: ['#3a3a6a', '#8a88c8', '#eeeaff'], quarry: ['#4a4034', '#8f8472', '#f0e4c8'], temple: ['#0f6a8a', '#3fc0d8', '#fff0b0'], plum: ['#6a8ac0', '#c4e0ff', '#ffffff'], saltflat: ['#58b8c8', '#b8f4f0', '#ffffff'], jade: ['#04503a', '#18c88a', '#d0ffe8'], cinder: ['#5a1408', '#e0541a', '#ffc060'], cloudbridge: ['#8ab8f0', '#e8f4ff', '#ffffff'], roost: ['#8a1c08', '#ff7a1e', '#ffe08a'], necropolis: ['#2a2450', '#6a5ac0', '#e0d8ff'], deluge: ['#043a70', '#1890d8', '#e0f8ff'], summit: ['#1a5a9e', '#4ab0f0', '#fff4c0'],  coral: ['#0a7a9a', '#2fd8e0', '#e0ffff'], bamboo: ['#0f7a7a', '#3fd0c0', '#e0fff4'], market: ['#1a4f9e', '#3a9cf0', '#dcf2ff'], pass: ['#1a4f9e', '#3a9cf0', '#dcf2ff'], savanna: ['#1a4f9e', '#3a9cf0', '#dcf2ff'], volcano: ['#8a1c08', '#ff7a1e', '#ffe08a'], inferno: ['#7a1004', '#ff5a14', '#ffd060'], bog: ['#3a5210', '#86b02a', '#dcff8a'], bloodcave: ['#4a0416', '#b01634', '#ff8aa0'], clockwork: ['#1c1814', '#4a4038', '#e0b070'], rift: ['#2a0a5a', '#9a3cff', '#f0c8ff'], starsea: ['#0a0c3a', '#3040c0', '#e8f0ff'], sunken: ['#04306a', '#18a0d8', '#d8fbff'], bronze: ['#0c4a44', '#2fb890', '#d0ffe8'], throne: ['#8a5a0c', '#ffc93a', '#fff8d0'] };
// small things that grow or stand on the grass of the far regions, one painter for each
const DECO = {
  flagfield: (g, i) => { if (i % 3) { g.lineCap = 'round'; for (const x of [-.24, -.08, .1, .26]) { g.strokeStyle = '#b89a3a'; g.lineWidth = .05; ln(g, x * .6, .3, x, -.4 - Math.abs(x)); E(g, x, -.5 - Math.abs(x), .055, .18, '#fff4d0'); } g.strokeStyle = INK; } else { box(g, -.04, -.75, .08, 1.05, .03, WOOD); poly(g, [[.04, -.72], [.55, -.6], [.42, -.42], [.55, -.24], [.04, -.3]], i % 2 ? '#7ad84a' : '#ff8ac8'); } },
  borderfort: (g, i) => { if (i % 2) { for (const x of [-.34, -.12, .1, .32]) poly(g, [[x - .1, .32], [x - .1, -.35], [x, -.55], [x + .1, -.35], [x + .1, .32]], '#a8703a'); box(g, -.46, -.1, .92, .1, .03, '#6a4222'); } else { box(g, -.34, -.2, .68, .52, .03, '#a49a88'); for (const x of [-.34, -.08, .18]) box(g, x, -.38, .17, .2, .02, '#b8ae9c'); box(g, -.1, .02, .2, .3, .08, '#3a2a20'); } },
  starhill: (g, i) => { if (i % 2) { E(g, 0, .14, .46, .22, '#6a5ab0'); E(g, .02, .1, .3, .13, '#1e1850'); glow(g, .02, .08, .4, '130,210,255', .7, .25); poly(g, [[-.08, .12], [-.02, -.16], [.1, -.02], [.13, .12]], '#8ae0ff'); } else { g.strokeStyle = INK; box(g, -.05, -.1, .1, .42, .03, '#7a5aa8'); E(g, 0, -.32, .32, .3, '#5a6af0'); E(g, -.1, -.4, .06, .06, '#fff6b0', false); E(g, .12, -.3, .05, .05, '#fff6b0', false); E(g, 0, -.18, .04, .04, '#fff6b0', false); } },
  lampway: (g, i) => { box(g, -.04, -.7, .08, 1.02, .02, '#7a2a20'); ln(g, 0, -.62, .3, -.62); ln(g, .3, -.62, .3, -.5); const c = ['#ff4a3a', '#ffb52e', '#ff7ab8'][i % 3]; glow(g, .3, -.3, .6, '255,150,60', .75); E(g, .3, -.3, .2, .19, c); E(g, .3, -.3, .09, .19, '#ffe8a0', false); box(g, .22, -.52, .16, .05, .01, GOLD); box(g, .22, -.13, .16, .05, .01, GOLD); ln(g, .3, -.08, .3, .08); },
  trophywood: (g, i) => { if (i % 2) { poly(g, [[-.42, .1], [0, -.95], [.42, .1]], '#1f7a3a'); poly(g, [[-.34, -.25], [0, -1], [.34, -.25]], '#2f9a4a'); box(g, -.07, .1, .14, .22, .02, WOOD); } else { box(g, -.05, -.3, .1, .62, .02, WOOD); E(g, 0, -.42, .2, .22, '#f0e6cc'); for (const q of [-1, 1]) { g.lineWidth = .07; g.beginPath(); g.moveTo(q * .14, -.55); g.quadraticCurveTo(q * .5, -.6, q * .46, -.95); g.stroke(); g.lineWidth = .036; E(g, q * .08, -.42, .05, .06, INK, false); } } },
  hourglass: (g, i) => { if (i % 2) { box(g, -.3, -.66, .6, .1, .03, '#a86a2a'); box(g, -.3, .22, .6, .1, .03, '#a86a2a'); poly(g, [[-.23, -.56], [.23, -.56], [.03, -.17], [.23, .22], [-.23, .22], [-.03, -.17]], '#e0f8ff'); poly(g, [[-.13, -.4], [.13, -.4], [0, -.18]], '#ffc04a', false); poly(g, [[-.19, .2], [0, -.02], [.19, .2]], '#ffc04a', false); } else { poly(g, [[-.6, .3], [-.05, -.5], [.6, .3]], '#e8b85a'); poly(g, [[-.05, -.5], [.6, .3], [.12, .3]], '#c08a38', false); } },
  bloodring: (g, i) => { if (i % 2) { box(g, -.05, -.55, .1, .87, .02, WOOD); E(g, 0, -.45, .26, .3, '#d83a2e'); box(g, -.26, -.52, .52, .08, .01, '#fff0d0', false); ln(g, 0, -.75, 0, -.9); } else { box(g, -.36, .0, .72, .32, .03, '#8a4a2a'); for (const [x, q] of [[-.14, -.45], [.14, .45]]) { g.save(); g.translate(x, 0); g.rotate(q); box(g, -.035, -.6, .07, .6, .02, STEEL); box(g, -.1, -.12, .2, .05, .01, GOLD); g.restore(); } } },
  luckyfair: (g, i) => { if (i % 3 === 0) { poly(g, [[-.5, -.2], [-.36, -.55], [.36, -.55], [.5, -.2]], '#ff5a8a'); poly(g, [[-.18, -.2], [-.12, -.55], [.12, -.55], [.18, -.2]], '#fff6e0'); box(g, -.42, -.2, .84, .5, .02, '#ffd86a'); box(g, -.3, -.08, .6, .2, .02, '#8a3a6a'); } else { g.save(); g.rotate((i % 5 - 2) * .15); box(g, -.27, -.26, .54, .54, .1, i % 2 ? '#ffffff' : '#ff4a5a'); const c = i % 2 ? '#d8303a' : '#ffffff'; for (const [x, y] of i % 2 ? [[-.13, -.12], [.13, .14], [0, .01]] : [[-.13, -.12], [.13, -.12], [-.13, .14], [.13, .14]]) E(g, x, y, .055, .055, c, false); g.restore(); } },
  titanland: (g, i) => { if (i % 2) { poly(g, [[-.32, .32], [-.38, -.4], [-.2, -.75], [.2, -.75], [.38, -.4], [.32, .32]], '#a8a48e'); box(g, -.3, -.42, .6, .1, .02, '#8a8672'); box(g, -.08, -.36, .16, .34, .03, '#c0bca4'); E(g, -.16, -.26, .06, .05, '#3a3428', false); E(g, .16, -.26, .06, .05, '#3a3428', false); box(g, -.16, .08, .32, .06, .02, '#5a5444'); } else { E(g, 0, .05, .48, .32, '#8f8a72'); E(g, -.12, -.05, .26, .16, '#aca78e', false); E(g, .2, .2, .2, .1, '#7ab04a', false); } },
  twintown: (g, i) => { for (const q of [-1, 1]) { const c = i % 2 ? ['#7ab8ff', '#ff8ad0'][q > 0 ? 1 : 0] : '#fff0d0'; box(g, q * .24 - .19, -.12, .38, .44, .02, c); poly(g, [[q * .24 - .26, -.12], [q * .24, -.5], [q * .24 + .26, -.12]], i % 2 ? '#5a4ab0' : '#d85a4a'); box(g, q * .24 - .06, .08, .12, .24, .02, '#5a3a2a'); E(g, q * .24, -.2, .05, .05, '#ffe88a', false); } },
  nomagic: (g, i) => { if (i % 2) { box(g, -.05, -.2, .1, .52, .02, '#8a8f9e'); E(g, 0, -.42, .3, .3, '#ffffff'); g.lineWidth = .09; g.strokeStyle = '#e0303a'; g.beginPath(); g.arc(0, -.42, .23, 0, TAU); g.stroke(); ln(g, -.16, -.58, .16, -.26); g.lineWidth = .036; g.strokeStyle = INK; } else { box(g, -.3, -.55, .6, .87, .04, '#7a8294'); for (const y of [-.3, -.04, .2]) { g.lineWidth = .025; ln(g, -.3, y, .3, y); } g.lineWidth = .036; box(g, -.38, -.68, .76, .15, .02, '#98a0b2'); } },
  lampglass: (g, i) => { const c = ['120,255,220', '255,190,240', '150,220,255'][i % 3]; glow(g, 0, -.2, .75, c, .65); E(g, 0, -.2, .27, .32, `rgba(${c},.7)`); E(g, -.09, -.32, .07, .1, '#ffffff', false); box(g, -.13, -.6, .26, .1, .03, '#e8c86a'); box(g, -.16, .1, .32, .1, .03, '#e8c86a'); E(g, 0, -.14, .07, .11, '#fff3b0', false); },
  drybed: (g, i) => { if (i % 2) { g.lineCap = 'round'; for (const [w, c] of [[.13, INK], [.07, '#fbf2dc']]) { g.strokeStyle = c; g.lineWidth = w; ln(g, -.4, .16, .4, .1); for (const x of [-.26, -.06, .14]) { g.beginPath(); g.moveTo(x, .14); g.quadraticCurveTo(x - .06, -.3, x + .14, -.36); g.stroke(); } } g.strokeStyle = INK; g.lineWidth = .036; E(g, .44, .02, .15, .13, '#fbf2dc'); E(g, .47, 0, .04, .04, INK, false); } else { poly(g, [[-.4, .3], [-.28, -.1], [-.02, -.24], [.3, -.06], [.42, .3]], '#c8703a'); poly(g, [[-.02, -.24], [.3, -.06], [.42, .3], [.1, .3]], '#a0522a', false); } },
  fourbridge: (g, i) => { if (i % 2) { g.lineWidth = .1; g.strokeStyle = INK; g.beginPath(); g.arc(0, .3, .4, Math.PI, 0); g.stroke(); g.lineWidth = .05; g.strokeStyle = '#d8543a'; g.beginPath(); g.arc(0, .3, .4, Math.PI, 0); g.stroke(); g.strokeStyle = INK; g.lineWidth = .036; for (const x of [-.36, 0, .36]) box(g, x - .035, x ? -.05 : -.3, .07, .3, .02, '#e86a4a'); } else { box(g, -.05, -.05, .1, .37, .02, WOOD); g.strokeStyle = '#3a8a3a'; g.lineWidth = .07; for (const x of [-.4, -.22, 0, .22, .4]) { g.beginPath(); g.moveTo(0, -.3); g.quadraticCurveTo(x, -.55, x * 1.15, .08); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .036; E(g, 0, -.34, .3, .2, '#5ab84a'); } },
  turnvale: (g, i) => { glow(g, 0, -.15, .7, i % 2 ? '150,220,255' : '200,130,255', .6); g.save(); g.translate(0, -.15); g.lineCap = 'round'; for (const q of [0, Math.PI]) { g.save(); g.rotate(q + i); for (const [w, c] of [[.2, INK], [.12, i % 2 ? '#7ad8ff' : '#c08aff']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(0, 0, .3, .3, 2.5); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .036; poly(g, [[-.42, .1], [-.08, .08], [-.26, .36]], i % 2 ? '#7ad8ff' : '#c08aff'); g.restore(); } g.restore(); },
  grandfair: (g, i) => { if (i % 3 === 0) { poly(g, [[-.52, -.05], [0, -.7], [.52, -.05]], '#ff4a5a'); poly(g, [[-.18, -.05], [0, -.7], [.18, -.05]], '#fff2c8'); box(g, -.42, -.05, .84, .36, .02, '#ffc83a'); poly(g, [[-.12, .31], [0, .02], [.12, .31]], '#7a1a3a'); E(g, 0, -.74, .06, .06, GOLD); } else { const c = i % 2 ? ['255,90,90', '#ff4a3a'] : ['255,210,90', '#ffb52e']; glow(g, 0, -.28, .7, c[0], .75); ln(g, 0, -.02, 0, .3); E(g, 0, -.28, .26, .24, c[1]); E(g, 0, -.28, .12, .24, '#fff0b0', false); box(g, -.1, -.56, .2, .06, .01, WOOD2); box(g, -.1, -.06, .2, .06, .01, WOOD2); } },
  cardarena: (g, i) => { g.save(); g.rotate((i % 5 - 2) * .16); box(g, -.26, -.44, .52, .76, .06, '#fff6e0'); box(g, -.2, -.38, .4, .64, .04, ['#ff5a7a', '#4aa8ff', '#ffb52e'][i % 3]); E(g, 0, -.06, .1, .13, '#fff6e0', false); E(g, -.14, -.31, .03, .03, '#ffffff', false); E(g, .14, .19, .03, .03, '#ffffff', false); g.restore(); },
  glassworks: (g, i) => { if (i % 2) { poly(g, [[-.13, -.42], [.13, -.42], [.1, -.2], [.3, .3], [-.3, .3], [-.1, -.2]], '#c8f4ff'); poly(g, [[-.2, .08], [.2, .08], [.3, .3], [-.3, .3]], ['#ff7ab8', '#7affc0', '#ffd24a'][i % 3], false); box(g, -.16, -.5, .32, .09, .03, '#8ad0ea'); g.strokeStyle = '#ffffff'; ln(g, -.12, -.1, -.2, .2); g.strokeStyle = INK; } else { box(g, -.36, -.1, .72, .42, .06, '#b8583a'); g.beginPath(); g.arc(0, -.1, .3, Math.PI, 0); g.closePath(); g.fillStyle = '#d0704a'; g.fill(); g.stroke(); glow(g, 0, .1, .4, '255,150,50', .9); E(g, 0, .1, .15, .14, '#ffd86a'); box(g, .14, -.62, .16, .34, .03, '#8a4430'); } },
  runefield: (g, i) => { const c = ['#8ab4ff', '#ff9ae0', '#8affc8'][i % 3], w = i % 2 ? .22 : .28, h = i % 2 ? .95 : .7; poly(g, [[-w, .3], [-w * .85, .3 - h * .8], [-w * .2, .3 - h], [w * .8, .3 - h * .86], [w, .3]], '#7a7f94'); poly(g, [[-w, .3], [-w * .85, .3 - h * .8], [-w * .2, .3 - h], [-w * .3, .3]], '#989db4', false); g.globalCompositeOperation = 'lighter'; glow(g, .04, -.05, .4, '140,180,255', .5); g.globalCompositeOperation = 'source-over'; g.strokeStyle = c; g.lineWidth = .055; g.beginPath(); g.moveTo(.04, -.24); g.lineTo(-.06, -.08); g.lineTo(.12, -.04); g.lineTo(.02, .14); g.stroke(); g.strokeStyle = INK; g.lineWidth = .04; },
  soulcrypt: (g, i) => { if (i % 2) { poly(g, [[-.2, -.52], [.2, -.52], [.32, -.26], [.2, .32], [-.2, .32], [-.32, -.26]], '#5a4632'); poly(g, [[-.13, -.42], [.13, -.42], [.22, -.24], [.13, .24], [-.13, .24], [-.22, -.24]], '#7a6046', false); g.fillStyle = '#e8d8a8'; g.fillRect(-.03, -.34, .06, .38); g.fillRect(-.11, -.24, .22, .06); } else { glow(g, 0, -.2, .7, '110,255,190', .7); g.beginPath(); g.moveTo(-.2, .2); g.lineTo(-.2, -.2); g.arc(0, -.2, .2, Math.PI, 0); g.lineTo(.2, .2); g.lineTo(.1, .1); g.lineTo(0, .22); g.lineTo(-.1, .1); g.closePath(); g.fillStyle = '#d8fff0'; g.fill(); g.stroke(); E(g, -.07, -.2, .035, .05, INK, false); E(g, .08, -.2, .035, .05, INK, false); } },
  library: (g, i) => { if (i % 2) { box(g, -.36, -.6, .72, .92, .03, '#6a4028'); for (const y of [-.54, -.26, .02]) { box(g, -.3, y, .6, .24, .01, '#3a2014', false); let x = -.28; for (const [w, c] of [[.1, '#e0484a'], [.07, '#4a8ae0'], [.12, '#5ab060'], [.08, '#e8b03a'], [.1, '#a85ad8']]) { g.fillStyle = c; g.fillRect(x, y + .04, w - .015, .2); x += w; } } } else { for (const [y, w, c, o] of [[.18, .54, '#a03a3a', 0], [.06, .46, '#3a6ab0', .04], [-.06, .5, '#4a9a5a', -.03]]) box(g, -w / 2 + o, y, w, .13, .02, c); poly(g, [[-.24, -.2], [0, -.12], [.24, -.2], [.24, -.06], [0, .0], [-.24, -.06]], '#fff4d8'); ln(g, 0, -.12, 0, 0); } },
  bloodmoon: (g, i) => { if (i % 2) { g.lineCap = 'round'; for (const [w, c] of [[.15, INK], [.08, '#4a2030']]) { g.strokeStyle = c; g.lineWidth = w; ln(g, 0, .3, -.02, -.3); ln(g, -.01, -.02, .28, -.34); ln(g, -.02, -.14, -.28, -.44); ln(g, .16, -.2, .36, -.18); } g.strokeStyle = INK; g.lineWidth = .04; for (const [x, y] of [[.28, -.38], [-.3, -.48], [.38, -.2], [-.04, -.36]]) E(g, x, y, .07, .06, '#e0304a'); } else { glow(g, 0, -.24, .8, '255,70,90', .6); g.beginPath(); g.arc(0, -.24, .3, .7, TAU - .7); g.quadraticCurveTo(-.02, -.24, .23, -.05); g.closePath(); g.fillStyle = '#ff5a6a'; g.fill(); g.stroke(); box(g, -.05, .06, .1, .26, .02, '#6a2a3a'); } },
  sunflower: (g, i) => { for (const [w, c] of [[.12, INK], [.065, '#4f9a2e']]) { g.strokeStyle = c; g.lineWidth = w; ln(g, 0, .32, 0, -.2); } g.strokeStyle = INK; g.lineWidth = .035; E(g, -.13, .12, .13, .06, '#6fc03a', true, .5); E(g, .13, .02, .13, .06, '#6fc03a', true, -.5); for (let k = 0; k < 12; k++) { const a = k * TAU / 12; E(g, Math.cos(a) * .25, -.36 + Math.sin(a) * .25, .12, .06, k % 2 ? '#ffd21e' : '#ffb01e', true, a); } E(g, 0, -.36, .17, .17, '#7a4420'); E(g, -.03, -.39, .09, .09, '#9a5a2c', false); },
  crystalmine: (g, i) => { glow(g, 0, -.1, .8, i % 2 ? '255,120,230' : '120,200,255', .55); const c = i % 2 ? ['#ff8ae0', '#ffd8f8'] : ['#7ac8ff', '#e0f8ff']; for (const [x, h, q] of [[-.2, .55, -.14], [.04, .95, .03], [.24, .6, .15]]) { poly(g, [[x - .12, .3], [x - .1 + q, .4 - h], [x + q, .3 - h], [x + .1 + q, .4 - h], [x + .12, .3]], c[0]); poly(g, [[x - .1, .28], [x - .08 + q, .42 - h], [x + q - .01, .34 - h], [x - .02, .28]], c[1], false); } },
  ghostship: (g, i) => { if (i % 2) { poly(g, [[-.48, -.06], [.5, -.12], [.36, .28], [-.32, .28]], '#6a4a38'); ln(g, -.4, .08, .44, .04); box(g, -.03, -.8, .07, .72, .02, '#4a3428'); poly(g, [[.04, -.76], [.42, -.6], [.3, -.44], [.4, -.22], [.04, -.2]], '#c8e8e0'); g.strokeStyle = '#6a9a94'; ln(g, .1, -.5, .28, -.4); g.strokeStyle = INK; } else { g.lineCap = 'round'; for (const [w, c] of [[.17, INK], [.09, '#8a98a8']]) { g.strokeStyle = c; g.lineWidth = w; ln(g, 0, -.4, 0, .22); ln(g, -.18, -.24, .18, -.24); g.beginPath(); g.arc(0, 0, .26, .3, Math.PI - .3); g.stroke(); g.beginPath(); g.arc(0, -.48, .08, 0, TAU); g.stroke(); } g.strokeStyle = INK; } },
  chessland: (g, i) => { const c = i % 2 ? ['#fff4e0', '#e0cfa8'] : ['#4a4260', '#6a6088']; box(g, -.27, .18, .54, .14, .05, c[1]); if (i % 3 === 0) { poly(g, [[-.18, .18], [-.1, -.2], [.1, -.2], [.18, .18]], c[0]); E(g, 0, -.28, .17, .17, c[0]); } else if (i % 3 === 1) { poly(g, [[-.18, .18], [-.14, -.26], [.14, -.26], [.18, .18]], c[0]); box(g, -.23, -.44, .46, .2, .02, c[0]); for (const x of [-.23, -.06, .11]) box(g, x, -.54, .12, .13, .01, c[0]); } else { poly(g, [[-.19, .18], [-.06, -.08], [-.24, -.08], [-.28, -.22], [-.04, -.46], [.02, -.56], [.08, -.44], [.22, -.2], [.19, .18]], c[0]); E(g, -.02, -.3, .03, .03, i % 2 ? INK : '#ffe95a', false); } },
  candytown: (g, i) => { if (i % 3) { box(g, -.035, -.2, .07, .52, .02, '#ffffff'); const c = i % 2 ? '#ff5a9a' : '#5ac8ff'; E(g, 0, -.38, .28, .28, c); g.strokeStyle = '#ffffff'; g.lineWidth = .07; g.beginPath(); for (let k = 0; k < 34; k++) { const a = k * .42, r = k * .0068; g.lineTo(Math.cos(a) * r, -.38 + Math.sin(a) * r); } g.stroke(); g.strokeStyle = INK; } else { poly(g, [[-.32, .3], [-.24, -.02], [.24, -.02], [.32, .3]], '#ffcf6a'); for (const x of [-.14, 0, .14]) ln(g, x, .02, x * 1.2, .28); for (const [x, y, r] of [[-.18, -.1, .16], [.18, -.1, .16], [0, -.24, .2]]) E(g, x, y, r, r * .8, '#ffd8ec'); E(g, 0, -.45, .08, .08, '#ff3a5a'); } },
  floatisle: (g, i) => { if (i % 2) { poly(g, [[-.42, -.02], [.42, -.02], [.18, .24], [.04, .42], [-.16, .22]], '#a07850'); E(g, 0, -.04, .43, .13, '#6fc84a'); box(g, -.03, -.36, .06, .3, .01, '#7a5030'); E(g, 0, -.42, .19, .17, '#4fb04a'); E(g, -.05, -.46, .09, .07, '#8ae06a', false); } else { for (const [x, y, r] of [[-.24, .08, .2], [.24, .08, .18], [0, -.04, .27]]) E(g, x, y, r, r * .8, '#ffffff'); box(g, -.3, .04, .6, .14, .07, '#ffffff', false); g.strokeStyle = '#ffd24a'; g.lineWidth = .05; g.beginPath(); g.arc(0, .04, .46, -2.6, -.55); g.stroke(); g.strokeStyle = '#ff7aa8'; g.beginPath(); g.arc(0, .04, .53, -2.6, -.55); g.stroke(); g.strokeStyle = INK; } },
  goldcity: (g, i) => { if (i % 2) { glow(g, 0, -.2, .8, '255,215,90', .5); poly(g, [[-.38, .3], [-.32, .0], [.32, .0], [.38, .3]], '#e8a82a'); poly(g, [[-.26, .0], [-.2, -.26], [.2, -.26], [.26, .0]], '#ffcf4a'); poly(g, [[-.32, -.24], [0, -.54], [.32, -.24]], '#ff9a2a'); box(g, -.03, -.72, .06, .2, .02, '#ffe58a'); box(g, -.08, .06, .16, .24, .07, '#7a3a10'); } else { for (const [x, y] of [[-.2, .2], [.18, .22], [0, .12], [-.1, .02], [.1, .02], [0, -.1]]) { E(g, x, y, .15, .09, '#ffc82a'); E(g, x - .03, y - .02, .07, .035, '#fff2a8', false); } } },
  mushglow: (g, i) => { const c = [['#4ae0ff', '80,220,255'], ['#ff7ae0', '255,120,225'], ['#9aff6a', '150,255,110']][i % 3]; glow(g, 0, -.2, .9, c[1], .65); for (const [x, h, r] of i % 2 ? [[-.02, .56, .34], [.28, .24, .17]] : [[-.22, .34, .22], [.16, .46, .27]]) { box(g, x - .06, .32 - h, .12, h, .04, '#e8f4ff'); g.beginPath(); g.arc(x, .34 - h, r, Math.PI, 0); g.quadraticCurveTo(x, .46 - h, x - r, .34 - h); g.closePath(); g.fillStyle = c[0]; g.fill(); g.stroke(); for (const [a, b, q] of [[-.5, -.35, .16], [.1, -.62, .18], [.55, -.3, .13]]) E(g, x + a * r, .34 - h + b * r, r * q, r * q, '#ffffff', false); } },
  dragonbone: (g, i) => { if (i % 2) { g.lineCap = 'round'; for (const x of [-.34, -.12, .1, .32]) for (const [w, c] of [[.15, INK], [.085, '#f4ead0']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(x, .3); g.quadraticCurveTo(x - .18, -.2, x + .1, -.44 + Math.abs(x) * .4); g.stroke(); } g.strokeStyle = INK; } else { poly(g, [[-.36, -.14], [-.1, -.32], [.18, -.26], [.46, .04], [.44, .2], [.1, .16], [-.06, .26], [-.32, .16]], '#f4ead0'); poly(g, [[-.28, -.2], [-.5, -.5], [-.12, -.3]], '#d8c8a0'); poly(g, [[-.02, -.3], [-.1, -.62], [.14, -.27]], '#d8c8a0'); E(g, -.04, -.08, .085, .075, INK, false); glow(g, -.04, -.08, .16, '255,110,40', .9); for (const x of [.14, .24, .34]) poly(g, [[x, .14], [x + .035, .27], [x + .07, .15]], '#ffffff'); } },
  clocktower: (g, i) => { if (i % 2) { box(g, -.22, -.5, .44, .82, .03, '#8a6a4a'); poly(g, [[-.3, -.48], [0, -.84], [.3, -.48]], '#4a6a9a'); E(g, 0, -.24, .17, .17, '#fff6dc'); g.lineWidth = .035; ln(g, 0, -.24, 0, -.36); ln(g, 0, -.24, .08, -.2); g.lineWidth = .04; box(g, -.08, .06, .16, .26, .07, '#4a3020'); } else { const p = []; for (let k = 0; k < 32; k++) { const a = k * TAU / 32, r = k % 4 < 2 ? .36 : .27; p.push([Math.cos(a) * r, -.02 + Math.sin(a) * r]); } poly(g, p, i % 4 ? '#c89a4a' : '#a8b0c0'); E(g, 0, -.02, .13, .13, '#5a4a3a'); } },
  shadowfort: (g, i) => { if (i % 2) { box(g, -.28, -.4, .56, .72, .03, '#4a4064'); for (const x of [-.3, -.08, .14]) box(g, x, -.54, .16, .18, .02, '#5a4e7a'); box(g, -.1, .02, .2, .3, .1, '#150c24'); glow(g, 0, -.18, .3, '190,90,255', .9); E(g, 0, -.18, .06, .09, '#e0a8ff'); } else { glow(g, 0, -.4, .7, '180,90,255', .8); box(g, -.05, -.24, .1, .56, .02, '#3a3050'); poly(g, [[-.18, -.24], [.18, -.24], [.1, -.12], [-.1, -.12]], '#5a4e7a'); poly(g, [[-.13, -.26], [-.14, -.46], [-.04, -.42], [.02, -.68], [.08, -.44], [.15, -.48], [.13, -.26]], '#b46aff'); poly(g, [[-.05, -.26], [0, -.46], [.06, -.26]], '#f4d8ff', false); } },
  sealshrine: (g, i) => { if (i % 2) { box(g, -.4, -.5, .1, .82, .02, '#d8382e'); box(g, .3, -.5, .1, .82, .02, '#d8382e'); poly(g, [[-.58, -.68], [.58, -.68], [.5, -.52], [-.5, -.52]], '#e84a3a'); box(g, -.44, -.36, .88, .1, .02, '#d8382e'); for (const x of [-.2, 0, .2]) box(g, x - .05, -.26, .1, .22, .01, '#fff6d0'); } else { box(g, -.28, .16, .56, .16, .03, '#8a8498'); poly(g, [[-.2, .16], [-.22, -.2], [0, -.4], [.22, -.2], [.2, .16]], '#a8a2b8'); g.save(); g.rotate(.06); box(g, -.09, -.26, .18, .4, .01, '#fff2b0'); g.strokeStyle = '#d8302a'; g.lineWidth = .045; ln(g, -.03, -.18, .04, -.1); ln(g, .04, -.1, -.04, -.02); ln(g, -.04, -.02, .03, .07); g.strokeStyle = INK; g.restore(); } },
  cardking: (g, i) => { if (i % 2) { glow(g, 0, -.3, .9, '255,210,90', .6); poly(g, [[-.34, .0], [-.42, -.44], [-.2, -.2], [0, -.58], [.2, -.2], [.42, -.44], [.34, .0]], '#ffc82a'); box(g, -.35, -.04, .7, .15, .04, '#ffe07a'); for (const [x, c] of [[-.2, '#ff4a6a'], [0, '#4ab8ff'], [.2, '#5ae08a']]) E(g, x, .035, .055, .055, c); box(g, -.4, .12, .8, .2, .07, '#c0284a'); } else { for (const [a, c] of [[-.45, '#ff5a7a'], [-.12, '#ffb52e'], [.22, '#4aa8ff'], [.54, '#a85af0']]) { g.save(); g.translate(0, .28); g.rotate(a); box(g, -.13, -.74, .26, .44, .04, '#fff6e0'); box(g, -.09, -.7, .18, .36, .02, c, false); E(g, 0, -.52, .045, .06, '#ffffff', false); g.restore(); } } },
  cactus: (g, i) => { if (i % 3) { box(g, -.12, -.55, .24, .87, .11, '#4fa84a'); box(g, -.4, -.25, .14, .3, .07, '#4fa84a'); box(g, -.4, -.02, .32, .12, .05, '#4fa84a'); box(g, .26, -.42, .14, .34, .07, '#4fa84a'); box(g, .08, -.16, .32, .12, .05, '#4fa84a'); for (const y of [-.4, -.15, .1]) ln(g, 0, y, 0, y + .1); E(g, 0, -.58, .11, .08, '#ff6fa8'); } else { E(g, -.12, .16, .28, .16, '#d8a868'); E(g, .2, .2, .18, .11, '#b8844a'); } },
  orchard: (g, i) => { box(g, -.07, -.1, .14, .42, .03, '#8a5a34'); for (const [x, y, r] of [[-.24, -.24, .26], [.24, -.26, .26], [0, -.46, .3]]) E(g, x, y, r, r * .9, i % 2 ? '#ffb6d0' : '#6fc04a'); E(g, 0, -.26, .3, .2, i % 2 ? '#ffd2e2' : '#8ad85e', false); for (const [x, y] of [[-.24, -.2], [.2, -.3], [.02, -.52]]) { E(g, x, y, .1, .1, '#ff9a6a'); E(g, x - .03, y - .03, .035, .03, '#ffe0c8', false); } },
  oldwood: (g, i) => { if (i % 2) { poly(g, [[-.3, .32], [-.16, .1], [-.18, -.4], [.18, -.4], [.16, .1], [.32, .32], [.08, .24], [-.06, .24]], '#6a4a30'); for (const [x, y, r] of [[-.3, -.5, .28], [.3, -.52, .28], [0, -.74, .32]]) E(g, x, y, r, r * .85, '#2f7a34'); E(g, -.04, -.66, .3, .2, '#4fa04a', false); E(g, 0, -.1, .06, .09, '#2a1a10'); } else { for (const [x, h, c] of [[-.16, .34, '#e0503a'], [.16, .24, '#e8b04a']]) { box(g, x - .05, .3 - h, .1, h, .03, '#f0e4cc'); g.beginPath(); g.arc(x, .32 - h, .19, Math.PI, 0); g.closePath(); g.fillStyle = c; g.fill(); g.stroke(); E(g, x - .06, .24 - h, .035, .03, '#fff', false); E(g, x + .07, .26 - h, .03, .025, '#fff', false); } } },
  looking: (g, i) => { if (i % 2) { E(g, 0, -.2, .3, .4, '#c8a24a'); E(g, 0, -.2, .22, .32, '#bfeaff'); poly(g, [[-.1, -.02], [.04, -.44], [.12, -.4], [-.02, .02]], '#ffffff', false); box(g, -.05, .18, .1, .14, .02, '#a8803a'); box(g, -.2, .27, .4, .07, .02, '#c8a24a'); } else { E(g, 0, .16, .42, .16, '#8fd8f0'); E(g, -.08, .12, .2, .05, '#f0fcff', false); for (const x of [-.36, .34]) { ln(g, x, .2, x - .03, -.2); E(g, x - .03, -.24, .045, .11, '#8a5a30'); } } },
  drill: (g, i) => { if (i % 2) { box(g, -.03, -.72, .06, 1.04, .02, '#8a5a30'); poly(g, [[.03, -.7], [.44, -.6], [.3, -.44], [.44, -.28], [.03, -.3]], i % 4 === 1 ? '#e0402e' : '#ffc83a'); } else { box(g, -.04, -.1, .08, .42, .02, '#8a5a30'); box(g, -.26, -.14, .52, .08, .02, '#8a5a30'); box(g, -.14, -.12, .28, .28, .06, '#e8c878'); E(g, 0, -.3, .15, .15, '#e8c878'); E(g, 0, .02, .09, .09, '#ffffff'); E(g, 0, .02, .045, .045, '#e0402e', false); } },
  terraces: (g, i) => { if (i % 3) { for (const x of [-.3, -.15, 0, .15, .3]) { g.strokeStyle = INK; g.lineWidth = .1; g.beginPath(); g.moveTo(x, .3); g.quadraticCurveTo(x, -.1, x + .14, -.28); g.stroke(); g.strokeStyle = '#a8c83a'; g.lineWidth = .055; g.stroke(); g.strokeStyle = INK; g.lineWidth = .03; E(g, x + .15, -.28, .05, .11, '#ffd24a'); } } else { poly(g, [[-.34, .3], [-.26, -.1], [.26, -.1], [.34, .3]], '#e8c468'); poly(g, [[-.42, -.06], [0, -.5], [.42, -.06]], '#c89a3a'); ln(g, -.1, .3, -.1, .02); ln(g, .1, .3, .1, .02); } },
  lanternst: (g, i) => { box(g, -.03, -.8, .06, 1.12, .02, '#5a3a34'); ln(g, 0, -.76, .3, -.76); const c = ['#ff5a3a', '#ffb02a', '#ff6fb0'][i % 3]; glow(g, .28, -.42, .75, '255,170,70', .7); ln(g, .28, -.76, .28, -.62); E(g, .28, -.42, .2, .22, c); box(g, .18, -.66, .2, .06, .02, '#ffd86a'); box(g, .18, -.24, .2, .06, .02, '#ffd86a'); E(g, .24, -.46, .05, .1, '#fff0c0', false); ln(g, .28, -.18, .28, -.02); },
  pearl: (g, i) => { if (i % 2) { g.beginPath(); g.arc(0, .16, .38, Math.PI, 0); g.closePath(); g.fillStyle = '#ffb8c8'; g.fill(); g.stroke(); for (const a of [-.24, -.08, .08, .24]) ln(g, a * .4, .14, a, -.14); g.beginPath(); g.arc(0, .12, .38, 0, Math.PI); g.closePath(); g.fillStyle = '#ffd8e0'; g.fill(); g.stroke(); glow(g, 0, .1, .4, '255,255,255', .8); E(g, 0, .1, .11, .11, '#ffffff'); } else { const P = []; for (let k = 0; k < 10; k++) { const a = k * TAU / 10 - Math.PI / 2, r = k % 2 ? .15 : .36; P.push([Math.cos(a) * r, .06 + Math.sin(a) * r]); } poly(g, P, '#ff9a5a'); for (let k = 0; k < 5; k++) { const a = k * TAU / 5 - Math.PI / 2; E(g, Math.cos(a) * .17, .06 + Math.sin(a) * .17, .03, .03, '#ffe0b0', false); } } },
  thunder: (g, i) => { poly(g, [[-.4, .3], [-.2, -.3], [-.02, -.12], [.14, -.5], [.4, .3]], '#5a6484'); poly(g, [[.14, -.5], [.4, .3], [.18, .3]], '#3e4664', false); if (i % 2) { glow(g, -.02, -.3, .8, '255,245,130', .6); poly(g, [[.06, -.86], [-.2, -.36], [-.02, -.36], [-.12, .04], [.22, -.5], [.03, -.5], [.18, -.86]], '#ffe84a'); } },
  vineruin: (g, i) => { if (i % 2) { box(g, -.17, -.5, .34, .8, .02, '#b8b098'); box(g, -.24, -.6, .48, .13, .03, '#cfc8b0'); box(g, -.24, .22, .48, .1, .03, '#a49c84'); } else { box(g, -.4, -.02, .8, .32, .03, '#b0a890'); box(g, -.4, -.26, .34, .26, .03, '#c4bca4'); ln(g, 0, -.02, 0, .3); } for (const w of [.11, .06]) { g.strokeStyle = w > .1 ? INK : '#4f9a3a'; g.lineWidth = w; g.beginPath(); g.moveTo(-.2, .3); g.bezierCurveTo(.3, .16, -.34, -.1, .18, -.34); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .03; for (const [x, y] of [[.04, .16], [-.1, -.04], [.14, -.32]]) E(g, x, y, .09, .06, '#6fc04a'); },
  theatre: (g, i) => { if (i % 2) { box(g, -.42, -.5, .84, .8, .03, '#7a1a2a'); for (const q of [-1, 1]) poly(g, [[q * .4, -.44], [q * .06, -.44], [q * .26, -.1], [q * .24, .24], [q * .4, .24]], '#e0384a'); box(g, -.46, -.58, .92, .14, .04, '#ffc83a'); box(g, -.46, .22, .92, .1, .02, '#b8743a'); } else { for (const [x, c, m] of [[-.16, '#fff4e0', 1], [.18, '#ffc0c8', -1]]) { E(g, x, x < 0 ? -.1 : .06, .21, .25, c); const y = x < 0 ? -.1 : .06; E(g, x - .08, y - .05, .03, .04, INK, false); E(g, x + .08, y - .05, .03, .04, INK, false); g.beginPath(); g.arc(x, y + (m > 0 ? .06 : .15), .08, m > 0 ? 0 : Math.PI, m > 0 ? Math.PI : 0); g.stroke(); } } },
  dinovale: (g, i) => { if (i % 2) { for (const a of [-1, -.55, 0, .55, 1]) { const x = Math.sin(a) * .5, y = .26 - Math.cos(a) * .62; poly(g, [[-.05, .28], [x * .5 - .09, (y + .26) / 2 - .06], [x, y], [x * .5 + .09, (y + .26) / 2 + .02], [.05, .28]], a ? '#4fae3a' : '#76cc4e'); } } else { E(g, 0, .02, .24, .3, '#f4ecd0'); for (const [x, y, r] of [[-.08, -.1, .06], [.09, .02, .07], [-.05, .15, .05]]) E(g, x, y, r, r, '#7ac06a', false); ln(g, -.4, .28, -.2, .22); ln(g, .4, .28, .2, .22); } },
  icehall: (g, i) => { glow(g, 0, -.2, .8, '170,210,255', .5); if (i % 2) { box(g, -.15, -.56, .3, .84, .03, '#c4dcff'); box(g, -.23, -.66, .46, .13, .03, '#eef6ff'); box(g, -.23, .2, .46, .11, .03, '#9fc0f0'); box(g, -.1, -.5, .07, .68, .02, '#ffffff'); } else { for (const [x, h, q] of [[-.22, .5, -.1], [.02, .9, 0], [.24, .6, .1]]) { poly(g, [[x - .12, .3], [x + q, .3 - h], [x + .12, .3]], '#a8ccff'); poly(g, [[x - .07, .26], [x + q, .36 - h], [x - .01, .26]], '#ffffff', false); } } },
  sungate: (g, i) => { if (i % 2) { glow(g, 0, -.3, .9, '255,200,70', .6); for (let k = 0; k < 8; k++) { const a = k * TAU / 8; poly(g, [[Math.cos(a - .22) * .24, -.3 + Math.sin(a - .22) * .24], [Math.cos(a) * .44, -.3 + Math.sin(a) * .44], [Math.cos(a + .22) * .24, -.3 + Math.sin(a + .22) * .24]], '#ff9a2a'); } E(g, 0, -.3, .24, .24, '#ffe05a'); box(g, -.06, .1, .12, .22, .02, '#c8843a'); } else { poly(g, [[-.4, .3], [-.3, 0], [.3, 0], [.4, .3]], '#d8a04a'); poly(g, [[-.28, 0], [-.18, -.28], [.18, -.28], [.28, 0]], '#ecbc62'); poly(g, [[-.12, -.28], [0, -.56], [.12, -.28]], '#ffd95a'); } },
  moonhall: (g, i) => { if (i % 2) { glow(g, 0, -.3, .9, '200,210,255', .7); g.beginPath(); g.arc(0, -.3, .34, .6, TAU - .6); g.quadraticCurveTo(-.02, -.3, .28, -.11); g.closePath(); g.fillStyle = '#fff2b8'; g.fill(); g.stroke(); box(g, -.05, .06, .1, .26, .02, '#8a8ad0'); } else { E(g, 0, .1, .27, .21, '#ffffff'); E(g, .22, -.06, .16, .15, '#ffffff'); for (const x of [.15, .27]) E(g, x, -.3, .05, .16, '#ffffff'); E(g, .28, -.08, .025, .03, '#e0486a', false); E(g, -.27, .08, .08, .08, '#f0f0ff'); } },
  lotus: (g, i) => { E(g, 0, .2, .4, .16, '#2f9a5a'); E(g, -.06, .17, .24, .08, '#58c47a', false); if (i % 3) { for (const q of [-.24, .24, -.13, .13, 0]) poly(g, [[q * .4 - .08, .14], [q, -.36 + Math.abs(q)], [q * .4 + .08, .14]], Math.abs(q) > .2 ? '#ff8ac0' : '#ffc0de'); E(g, 0, .1, .06, .05, '#ffe27a', false); } },
  warcamp: (g, i) => { if (i % 2) { poly(g, [[-.46, .3], [0, -.5], [.46, .3]], '#e8dcb8'); poly(g, [[-.14, .3], [0, -.06], [.14, .3]], '#4a2e1c'); poly(g, [[0, -.5], [0, -.78], [.26, -.66]], '#e0402e'); } else { for (const [x, y] of [[-.2, .2], [.06, .2], [-.07, -.03]]) E(g, x, y, .14, .14, '#3c4152'); box(g, .2, -.1, .2, .42, .05, '#a8743a'); ln(g, .2, .04, .4, .04); ln(g, .2, .2, .4, .2); } },
  fogvale: (g, i) => { if (i % 2) { for (const [x, y, r] of [[-.12, -.35, .26], [.14, -.55, .2]]) glow(g, x, y, r * 1.8, '225,220,255', .6); box(g, -.22, -.08, .44, .3, .1, '#b0843a'); for (const x of [-.18, .1]) box(g, x, .18, .08, .14, .02, '#8a642a'); box(g, -.28, -.14, .56, .09, .03, '#d8a84a'); } else { poly(g, [[-.12, .3], [-.05, -.3], [.06, -.3], [.12, .3]], '#4a4064'); for (const [a, b] of [[-.36, -.5], [.34, -.62], [-.2, -.75]]) ln(g, 0, -.22, a, b); glow(g, 0, .2, .7, '215,210,255', .5, .3); } },
  quarry: (g, i) => { box(g, -.36, .0, .42, .3, .04, '#a59a86'); box(g, .02, .08, .34, .22, .04, '#8a8070'); if (i % 2) { box(g, -.2, -.26, .36, .27, .04, '#bdb29c'); } else { g.save(); g.rotate(.5); box(g, -.03, -.55, .06, .6, .02, '#7a5230'); poly(g, [[-.3, -.44], [0, -.6], [.3, -.44], [0, -.5]], '#cfd6e2'); g.restore(); } },
  temple: (g, i) => { if (i % 2) { for (const [w, y] of [[.42, .1], [.32, -.18], [.22, -.44]]) { box(g, -w * .6, y, w * 1.2, .2, .02, '#d86a3a'); poly(g, [[-w - .06, y + .03], [-w * .6, y - .1], [w * .6, y - .1], [w + .06, y + .03]], '#5a3a34'); } poly(g, [[-.04, -.54], [0, -.8], [.04, -.54]], GOLD); } else { box(g, -.2, .16, .4, .16, .03, '#a59a86'); box(g, -.1, -.2, .2, .38, .02, '#c4baa4'); poly(g, [[-.26, -.16], [0, -.42], [.26, -.16]], '#8a8070'); g.fillStyle = '#ffd86a'; g.fillRect(-.05, -.1, .1, .14); } },
  palms: (g, i) => { g.lineWidth = .2; g.strokeStyle = INK; g.beginPath(); g.moveTo(0, .32); g.quadraticCurveTo(.02, -.2, .14, -.6); g.stroke(); g.lineWidth = .12; g.strokeStyle = '#a8794a'; g.stroke(); g.strokeStyle = INK; g.lineWidth = .05; for (const [a, b] of [[-.42, -.5], [-.3, -.9], [.18, -1.05], [.56, -.82], [.6, -.42]]) poly(g, [[.12, -.66], [(a + .14) / 2, (b - .62) / 2 - .12], [a, b], [(a + .14) / 2 + .04, (b - .62) / 2 + .05]], '#4fae34'); E(g, .08, -.56, .07, .07, '#8a5a30'); E(g, .2, -.54, .07, .07, '#8a5a30'); },
  plum: (g, i) => { g.strokeStyle = INK; for (const w of [.17, .09]) { g.strokeStyle = w > .1 ? INK : '#6a4038'; g.lineWidth = w; ln(g, 0, .32, -.03, -.14); ln(g, -.03, -.1, -.32, -.46); ln(g, -.02, -.14, .26, -.54); ln(g, .12, -.32, .4, -.28); } g.strokeStyle = INK; g.lineWidth = .035; for (const [x, y] of [[-.32, -.46], [.26, -.56], [.4, -.28], [-.14, -.28], [.08, -.36], [-.04, -.58]]) { E(g, x, y, .1, .1, i % 2 ? '#ff7fb0' : '#ffd0e2'); E(g, x, y, .035, .035, '#ffe27a', false); } E(g, 0, .32, .3, .08, '#ffffff', false); },
  saltflat: (g, i) => { poly(g, [[-.42, .3], [-.06, -.32], [.08, -.32], [.42, .3]], '#ffffff'); poly(g, [[.02, -.32], [.08, -.32], [.42, .3], [.12, .3]], '#c8dcec', false); if (i % 2) { g.save(); g.translate(.3, .1); g.rotate(.4); box(g, -.025, -.5, .05, .62, .02, '#8a5a30'); box(g, -.16, -.58, .32, .12, .02, '#c49a5a'); g.restore(); } },
  jade: (g, i) => { glow(g, 0, -.1, .7, '80,255,180', .45); for (const [x, h, w] of [[-.2, .55, .12], [.04, .9, .16], [.26, .5, .11]]) { poly(g, [[x - w, .3], [x - w, .3 - h * .7], [x, .3 - h], [x + w, .3 - h * .7], [x + w, .3]], '#2fc98a'); poly(g, [[x - w * .5, .26], [x - w * .5, .3 - h * .66], [x, .3 - h * .88], [x, .26]], '#b8ffdf', false); } },
  cinder: (g, i) => { box(g, -.17, -.5 + (i % 3) * .14, .3, .82 - (i % 3) * .14, .03, '#3a3036'); poly(g, [[-.17, -.5 + (i % 3) * .14], [-.06, -.66 + (i % 3) * .14], [.02, -.5 + (i % 3) * .14]], '#3a3036', false); g.strokeStyle = '#ff7a2a'; g.lineWidth = .045; ln(g, -.06, -.24, .02, .0); ln(g, .02, 0, -.05, .2); g.strokeStyle = INK; glow(g, 0, .26, .55, '255,100,30', .6, .25); },
  cloudbridge: (g, i) => { for (const [x, y, r] of [[-.24, .12, .2], [.22, .12, .18], [0, .0, .26]]) E(g, x, y, r, r * .8, '#ffffff'); E(g, 0, .1, .34, .13, '#ffffff', false); if (i % 2) { box(g, -.03, -.72, .06, .56, .02, '#c49a5a'); poly(g, [[.03, -.72], [.36, -.62], [.03, -.46]], '#5fa8ff'); } },
  roost: (g, i) => { for (const x of [-.22, .02, .24]) { E(g, x, x ? .06 : -.02, .15, .2, ['#ffb03a', '#e8503a', '#ffd86a'][(i + (x > 0 ? 1 : x < 0 ? 2 : 0)) % 3]); E(g, x - .04, .0, .035, .05, '#fff6d0', false); } poly(g, [[-.46, .12], [-.3, .18], [-.1, .13], [.1, .18], [.3, .12], [.46, .14], [.34, .34], [-.34, .34]], '#7a5230'); for (const x of [-.3, -.05, .2]) ln(g, x, .22, x + .16, .3); },
  necropolis: (g, i) => { if (i % 2) { for (const sg of [-1, 1]) { g.lineWidth = .16; g.strokeStyle = INK; g.beginPath(); g.moveTo(sg * .34, .3); g.quadraticCurveTo(sg * .44, -.36, sg * .06, -.5); g.stroke(); g.lineWidth = .09; g.strokeStyle = '#efe8d4'; g.stroke(); } g.strokeStyle = INK; g.lineWidth = .05; } else { box(g, -.22, -.4, .44, .7, .18, '#9a98ac'); ln(g, 0, -.24, 0, .06); ln(g, -.11, -.13, .11, -.13); glow(g, 0, .2, .6, '150,120,255', .5, .3); } },
  deluge: (g, i) => { if (i % 2) { g.beginPath(); g.moveTo(-.5, -.02); g.quadraticCurveTo(0, .12, .5, -.02); g.quadraticCurveTo(.36, .32, 0, .32); g.quadraticCurveTo(-.36, .32, -.5, -.02); g.closePath(); g.fillStyle = '#9a6236'; g.fill(); g.stroke(); box(g, -.03, -.7, .06, .74, .02, '#7a5230'); poly(g, [[.05, -.66], [.38, -.12], [.05, -.12]], '#f4ead0'); } else { for (const [y, w] of [[.2, .42], [0, .32]]) { g.lineWidth = .14; g.strokeStyle = INK; g.beginPath(); g.arc(-w * .3, y, w * .4, Math.PI, 0); g.arc(w * .5, y, w * .4, Math.PI, 0); g.stroke(); g.lineWidth = .08; g.strokeStyle = '#9fe6ff'; g.stroke(); } g.strokeStyle = INK; g.lineWidth = .05; } },
  summit: (g, i) => { if (i % 2) { box(g, -.38, -.5, .1, .82, .02, '#d83a2e'); box(g, .28, -.5, .1, .82, .02, '#d83a2e'); box(g, -.3, -.3, .6, .08, .02, '#d83a2e'); poly(g, [[-.56, -.52], [-.4, -.68], [.4, -.68], [.56, -.52]], '#2f3a5a'); E(g, 0, -.4, .07, .06, GOLD); } else { poly(g, [[-.44, .3], [-.1, -.55], [.1, -.2], [.2, -.36], [.46, .3]], '#8d8576'); poly(g, [[-.23, -.22], [-.1, -.55], [.02, -.34], [-.08, -.26]], '#ffffff', false); E(g, -.2, .26, .2, .08, '#5fae3a', false); } },
  coral: (g, i) => { g.strokeStyle = INK; const c = ['#ff6f7a', '#ffa04a', '#e86ad0'][i % 3]; for (const w of [.19, .11]) { g.strokeStyle = w > .15 ? INK : c; g.lineWidth = w; ln(g, 0, .3, 0, -.1); ln(g, 0, .1, -.26, -.2); ln(g, 0, 0, .24, -.3); ln(g, -.14, -.05, -.12, -.34); ln(g, .13, -.16, .32, -.14); } },
  bamboo: (g, i) => { for (const [x, h] of [[-.18, 1], [.06, 1.35], [.26, .85]]) { box(g, x - .06, .3 - h, .12, h, .04, i % 2 ? '#6fb83a' : '#86c848'); for (let y = .3 - h + .25; y < .25; y += .28) ln(g, x - .06, y, x + .06, y); poly(g, [[x + .05, .35 - h], [x + .36, .22 - h], [x + .1, .5 - h]], '#4f9a2a'); } },
  volcano: (g, i) => { poly(g, [[-.42, .3], [-.15, -.3], [.14, -.3], [.44, .3]], '#4a3430'); poly(g, [[-.15, -.3], [-.05, .05], [.02, -.18], [.1, .2], [.14, -.3]], '#ff7a1e', false); E(g, 0, -.3, .15, .06, '#ffd060', false); },
  icefall: (g, i) => { for (const [x, h, w] of [[-.2, .6, .13], [.05, .9, .17], [.28, .5, .11]]) { poly(g, [[x - w, .3], [x, .3 - h], [x + w, .3]], '#a8e4ff'); poly(g, [[x - w * .3, .25], [x, .3 - h * .9], [x + w * .1, .25]], '#f4fdff', false); } },
  market: (g, i) => { box(g, -.04, -.6, .08, .95, .02, '#6b4a2b'); ln(g, 0, -.55, .3, -.55); const c = ['#ff4a4a', '#ffb02a', '#4ac8ff'][i % 3]; glow(g, .3, -.3, .55, '255,190,90', .5); E(g, .3, -.3, .17, .2, c); g.fillStyle = '#fff2b0'; g.fillRect(.25, -.36, .1, .12); },
  pass: (g, i) => { box(g, -.26, .1, .52, .22, .03, '#8a7e6c'); if (i % 2) { box(g, -.17, -.62, .34, .74, .04, '#b8aa90'); for (const x of [-.07, .05]) ln(g, x, -.55, x, .08); box(g, -.24, -.74, .48, .16, .03, '#cbbd9f'); } else { box(g, -.17, -.2, .34, .32, .04, '#b8aa90'); g.save(); g.translate(.35, .2); g.rotate(1.3); box(g, -.14, -.25, .28, .4, .04, '#a5987f'); g.restore(); } },
  bog: (g, i) => { for (const [x, z] of [[-.16, 1], [.22, .7]]) { box(g, x - .06 * z, .3 - .4 * z, .12 * z, .4 * z, .04, '#e8dfc0'); g.beginPath(); g.ellipse(x, .3 - .36 * z, .24 * z, .22 * z, 0, Math.PI, 0); g.closePath(); g.fillStyle = i % 2 ? '#a04ac8' : '#7fc83a'; g.fill(); g.stroke(); E(g, x - .08 * z, .3 - .46 * z, .045 * z, .04 * z, '#f4ffd0', false); } },
  bloodcave: (g, i) => { if (i % 3) { for (const [x, h, w] of [[-.18, .75, .16], [.16, .5, .14]]) { poly(g, [[x - w, .3], [x - w * .1, .3 - h], [x + w, .3]], '#5a2a38'); poly(g, [[x - w * .5, .28], [x - w * .1, .3 - h * .9], [x, .28]], '#8a4456', false); } } else { E(g, 0, .1, .22, .19, '#efe6d2'); box(g, -.12, .2, .24, .12, .03, '#efe6d2'); E(g, -.08, .08, .06, .06, '#2a0a14', false); E(g, .09, .08, .06, .06, '#2a0a14', false); } },
  clockwork: (g, i) => { if (i % 2) { box(g, -.22, -.18, .44, .5, .1, '#a84a2a'); for (const y of [-.08, .18]) ln(g, -.22, y, .22, y); g.strokeStyle = '#e8d090'; ln(g, 0, -.18, .14, -.42); g.strokeStyle = INK; E(g, .15, -.44, .07, .07, '#ffd23f', false); } else { for (let q = 0; q < 8; q++) { g.save(); g.rotate(q * TAU / 8); box(g, -.07, -.4, .14, .18, .02, '#c9963a'); g.restore(); } E(g, 0, 0, .29, .29, '#d9a84a'); E(g, 0, 0, .1, .1, '#3a2a18'); } },
  savanna: (g, i) => { if (i % 3) { for (let q = -3; q < 4; q++) { g.strokeStyle = q % 2 ? '#d8a02a' : '#a8741a'; g.lineWidth = .07; g.beginPath(); g.moveTo(q * .06, .3); g.quadraticCurveTo(q * .09, -.1, q * .17, -.45 + Math.abs(q) * .06); g.stroke(); } } else { g.save(); g.rotate(.5); box(g, -.32, -.05, .64, .1, .04, '#f4ecd6'); for (const x of [-.34, .34]) for (const y of [-.07, .07]) E(g, x, y, .08, .08, '#f4ecd6'); g.restore(); } },
  bronze: (g, i) => { box(g, -.36, -.62, .08, .95, .02, '#6b4a2b'); box(g, .28, -.62, .08, .95, .02, '#6b4a2b'); box(g, -.44, -.7, .88, .1, .03, '#8a5c34'); g.beginPath(); g.moveTo(-.1, -.58); g.quadraticCurveTo(-.2, -.1, -.27, .08); g.lineTo(.27, .08); g.quadraticCurveTo(.2, -.1, .1, -.58); g.closePath(); g.fillStyle = '#3fa884'; g.fill(); g.stroke(); box(g, -.29, .03, .58, .09, .03, '#d9a84a'); },
  rift: (g, i) => { glow(g, 0, -.1, .7, '170,80,255', .5); poly(g, [[-.16, .15], [-.1, -.45], [.06, -.6], [.18, -.1], [.06, .2]], '#7a3ad0'); poly(g, [[-.1, .05], [-.04, -.4], [.04, -.5], [.02, .1]], '#e0b0ff', false); E(g, 0, .32, .26, .08, 'rgba(10,0,30,.5)', false); },
  aurora: (g, i) => { if (i % 2) { poly(g, [[-.3, .1], [0, -.95], [.3, .1]], '#2f8a7a'); poly(g, [[-.38, .3], [0, -.5], [.38, .3]], '#2f8a7a'); poly(g, [[-.17, -.38], [0, -.95], [.17, -.38]], '#eefcff', false); poly(g, [[-.22, .0], [0, -.42], [.2, .0]], '#d8f6ff', false); } else { glow(g, 0, -.1, .6, '120,255,210', .5); poly(g, [[-.18, .3], [-.12, -.3], [.02, -.55], [.17, -.2], [.16, .3]], '#8affd8'); poly(g, [[-.06, .25], [-.04, -.3], [.02, -.45], [.03, .25]], '#ffffff', false); } },
  sunken: (g, i) => { if (i % 2) { g.beginPath(); g.moveTo(0, .28); for (let q = 0; q <= 6; q++) { const a = Math.PI + q / 6 * Math.PI, r = q % 2 ? .36 : .42; g.lineTo(Math.cos(a) * r, .1 + Math.sin(a) * r); } g.closePath(); g.fillStyle = '#ffc6dc'; g.fill(); g.stroke(); E(g, 0, .14, .1, .1, '#ffffff'); } else for (const x of [-.2, 0, .2]) for (const w of [.15, .08]) { g.strokeStyle = w > .1 ? INK : '#2fd08a'; g.lineWidth = w; g.beginPath(); g.moveTo(x, .3); g.bezierCurveTo(x - .2, .05, x + .22, -.2, x + .02, -.6 + Math.abs(x)); g.stroke(); } },
  inferno: (g, i) => { for (const [x, h, w] of [[-.22, .55, .14], [.04, .95, .18], [.28, .6, .13]]) { poly(g, [[x - w, .3], [x + .04, .3 - h], [x + w, .3]], '#241a26'); ln(g, x + .04, .3 - h, x, .25); } glow(g, 0, .3, .55, '255,90,20', .8, .25); },
  starsea: (g, i) => { const z = i % 2 ? .36 : .24; glow(g, 0, -.1, z * 2.6, i % 3 ? '255,235,150' : '150,200,255', .6); g.beginPath(); for (let q = 0; q < 10; q++) { const a = -Math.PI / 2 + q * Math.PI / 5, r = q % 2 ? z * .45 : z; q ? g.lineTo(Math.cos(a) * r, -.1 + Math.sin(a) * r) : g.moveTo(Math.cos(a) * r, -.1 + Math.sin(a) * r); } g.closePath(); g.fillStyle = i % 3 ? '#ffe27a' : '#bfe0ff'; g.fill(); g.stroke(); },
  throne: (g, i) => { box(g, -.25, .12, .5, .2, .03, '#a8741a'); box(g, -.13, -.35, .26, .5, .04, '#e8b83a'); box(g, -.22, -.45, .44, .13, .04, '#ffd95a'); glow(g, 0, -.62, .6, '255,210,90', .75); poly(g, [[-.12, -.46], [-.06, -.7], [0, -.62], [.05, -.85], [.13, -.46]], '#ff9a2a', false); poly(g, [[-.05, -.46], [0, -.66], [.06, -.46]], '#fff2b0', false); },
};
// the fields of the party borrow what stands on the grass from places that look alike
for (const [a, b] of [['goalrun', 'flagfield'], ['goldvault', 'grandfair'], ['suddenkeep', 'bloodring'], ['dragonnest', 'drybed'], ['stampede', 'fourbridge'], ['risingsun', 'lampway'], ['magicmarket', 'lampglass'], ['herohall', 'titanland'], ['drafttable', 'luckyfair'], ['geniepeak', 'starhill']]) DECO[a] = DECO[b];
let bgReg = '';
function drawBg() {
  const w = Math.round(FW * PX), h = Math.round(FH * PX);
  bgC = bgC || document.createElement('canvas'); bgC.width = w; bgC.height = h;
  const g = bgC.getContext('2d'); g.setTransform(w / FW, 0, 0, h / FH, 0, 0); g.lineJoin = 'round'; g.lineCap = 'round';
  let sd = 11; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const onPath = (tx, ty, m = 0) => {
    for (const bx of BR) if (Math.abs(tx - bx) < .95 + m && ty > 3.2 - m && ty < FH - 3.2 + m) return true;
    for (const y of [2.6, FH - 2.6]) if (Math.abs(ty - y) < 1.9 + m && Math.abs(tx - 9) < 2.6 + m) return true;
    for (const y of [5.7, FH - 5.7]) if (Math.abs(ty - y) < .7 + m && tx > 3 - m && tx < 15 + m) return true;
    return false;
  };
  // meadow in soft mown bands, cooler on the computer's half
  for (let y = 0; y < FH; y += 1.5) { const top = y < RIVER0, b = Math.round(y / 1.5) & 1; g.fillStyle = top ? (b ? '#4f9566' : '#4a8c5f') : (b ? '#66b15d' : '#5ea857'); g.fillRect(0, y, FW, 1.5); }
  for (let i = 0; i < 70; i++) { const x = rnd() * FW, y = rnd() * FH; g.fillStyle = y < RIVER0 ? 'rgba(30,70,50,.18)' : 'rgba(40,90,30,.16)'; g.beginPath(); g.ellipse(x, y, .5 + rnd() * .9, .3 + rnd() * .5, 0, 0, TAU); g.fill(); }
  // paths: a dark rim, sandy earth, a lighter worn middle
  const paths = [];
  for (const bx of BR) paths.push([bx - .95, 3.2, 1.9, FH - 6.4]);
  for (const y of [2.6, FH - 2.6]) paths.push([9 - 2.6, y - 1.9, 5.2, 3.8]);
  for (const y of [5.7, FH - 5.7]) paths.push([3, y - .7, 12, 1.4]);
  g.fillStyle = 'rgba(20,40,20,.25)'; for (const [x, y, a, b] of paths) { rr(g, x - .2, y - .1, a + .4, b + .4, .6); g.fill(); }
  g.fillStyle = '#86603a'; for (const [x, y, a, b] of paths) { rr(g, x - .12, y - .12, a + .24, b + .24, .55); g.fill(); }
  g.fillStyle = '#cfa36a'; for (const [x, y, a, b] of paths) { rr(g, x, y, a, b, .45); g.fill(); }
  g.fillStyle = '#dcb47e'; for (const [x, y, a, b] of paths) { rr(g, x + .22, y + .22, a - .44, b - .44, .3); g.fill(); }
  for (let i = 0; i < 160; i++) { const x = rnd() * FW, y = rnd() * FH; if (!onPath(x, y, -.15)) continue; g.fillStyle = rnd() < .5 ? '#b08654' : '#ecca94'; g.beginPath(); g.ellipse(x, y, .05 + rnd() * .05, .035 + rnd() * .03, 0, 0, TAU); g.fill(); }
  // tufts, flowers and stones on the grass
  for (let i = 0; i < 230; i++) {
    const x = rnd() * FW, y = rnd() * FH, kind = rnd();
    if (y > RIVER0 - .6 && y < RIVER1 + .6 || onPath(x, y, .25)) continue;
    const top = y < RIVER0;
    if (kind < .55) { g.strokeStyle = top ? '#36744c' : '#3f8a3e'; g.lineWidth = .05; for (const [dx, dy] of [[-.1, -.16], [0, -.24], [.1, -.16]]) { g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + dx * .3, y + dy * .6, x + dx, y + dy); g.stroke(); } }
    else if (kind < .85) { const col = ['#ffffff', '#ffd2e6', '#ffe27a', '#c9b6ff'][Math.floor(rnd() * 4)]; g.fillStyle = col; for (let p = 0; p < 5; p++) { const a = p / 5 * TAU; g.beginPath(); g.arc(x + Math.cos(a) * .065, y + Math.sin(a) * .065, .05, 0, TAU); g.fill(); } g.fillStyle = '#ffb83a'; g.beginPath(); g.arc(x, y, .04, 0, TAU); g.fill(); }
    else { g.fillStyle = 'rgba(0,0,0,.2)'; g.beginPath(); g.ellipse(x + .03, y + .05, .17, .09, 0, 0, TAU); g.fill(); g.fillStyle = '#9497a3'; g.strokeStyle = '#4c4e58'; g.lineWidth = .03; g.beginPath(); g.ellipse(x, y, .16, .11, 0, 0, TAU); g.fill(); g.stroke(); g.fillStyle = '#c3c6cf'; g.beginPath(); g.ellipse(x - .04, y - .04, .07, .04, 0, 0, TAU); g.fill(); }
  }
  const icy = board === 'icy', dry = board === 'dry', rv = icy ? ['#a8dcf2', '#e4f7ff', '#ffffff'] : dry ? ['#9a6a3c', '#cfa062', '#f2d8a4'] : RIVC[bgReg];
  // the stream between sandy banks
  g.fillStyle = '#6b4a2a'; g.fillRect(0, RIVER0 - .32, FW, RIVER1 - RIVER0 + .64);
  g.fillStyle = '#e2c68e'; g.fillRect(0, RIVER0 - .22, FW, .16); g.fillRect(0, RIVER1 + .06, FW, .16);
  const wg = g.createLinearGradient(0, RIVER0, 0, RIVER1); wg.addColorStop(0, rv ? rv[0] : '#2a68b8'); wg.addColorStop(.5, rv ? rv[1] : '#3f95e2'); wg.addColorStop(1, rv ? rv[0] : '#2a68b8');
  g.fillStyle = wg; g.fillRect(0, RIVER0 - .06, FW, RIVER1 - RIVER0 + .12);
  g.strokeStyle = 'rgba(225,242,255,.3)'; g.lineWidth = .05;
  if (icy) {    // a sheet of ice: cracks, and light lying on it
    g.strokeStyle = 'rgba(90,150,190,.6)'; g.lineWidth = .045; for (let i = 0; i < 13; i++) { let x = rnd() * FW, y = RIVER0 + .2 + rnd() * 1.6; g.beginPath(); g.moveTo(x, y); for (let q = 0; q < 4; q++) { x += rnd() * 1.1 - .4; y = Math.max(RIVER0 + .05, Math.min(RIVER1 - .05, y + rnd() * 1 - .5)); g.lineTo(x, y); } g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 12; i++) { const x = rnd() * FW, y = RIVER0 + .2 + rnd() * 1.4; poly(g, [[x, y], [x + .7, y - .12], [x + .9, y], [x + .2, y + .13]], 'rgba(255,255,255,.7)', false); }
  } else if (dry) {    // cracked mud with stones and bones where the stream used to be
    g.strokeStyle = 'rgba(80,44,20,.75)'; g.lineWidth = .05; for (let i = 0; i < 22; i++) { let x = rnd() * FW, y = RIVER0 + .15 + rnd() * 1.7; g.beginPath(); g.moveTo(x, y); for (let q = 0; q < 3; q++) { x += rnd() * .9 - .3; y = Math.max(RIVER0 + .05, Math.min(RIVER1 - .05, y + rnd() * .9 - .45)); g.lineTo(x, y); } g.stroke(); }
    g.strokeStyle = '#3e2716'; g.lineWidth = .04; for (let i = 0; i < 16; i++) E(g, rnd() * FW, RIVER0 + .25 + rnd() * 1.5, .12 + rnd() * .14, .08 + rnd() * .08, i % 3 ? '#b8a48a' : '#8a7a68');
  } else if (rv) { g.fillStyle = rv[2]; for (let i = 0; i < 34; i++) { g.globalAlpha = .25 + rnd() * .5; g.beginPath(); g.ellipse(rnd() * FW, RIVER0 + .15 + rnd() * 1.7, .08 + rnd() * .22, .035 + rnd() * .05, 0, 0, TAU); g.fill(); } g.globalAlpha = 1; }
  else for (let i = 0; i < 26; i++) { const x = rnd() * FW, y = RIVER0 + .25 + rnd() * (RIVER1 - RIVER0 - .5); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + .25, y - .1, x + .5, y); g.stroke(); }
  if (!rv) for (let i = 0; i < 7; i++) {
    const x = rnd() * FW, y = RIVER0 + .5 + rnd() * (RIVER1 - RIVER0 - 1); if (BR.some(b => Math.abs(x - b) < BRW + .6)) continue;
    g.fillStyle = '#52b25c'; g.strokeStyle = '#2c7a3a'; g.lineWidth = .03; g.beginPath(); g.moveTo(x, y); g.ellipse(x, y, .3, .2, 0, .35, TAU - .35); g.closePath(); g.fill(); g.stroke();
    if (rnd() < .4) { g.fillStyle = '#ffb3d6'; for (let p = 0; p < 5; p++) { const a = p / 5 * TAU; g.beginPath(); g.arc(x - .08 + Math.cos(a) * .05, y - .02 + Math.sin(a) * .05, .045, 0, TAU); g.fill(); } g.fillStyle = '#ffe27a'; g.beginPath(); g.arc(x - .08, y - .02, .035, 0, TAU); g.fill(); }
  }
  // wooden bridges with rails
  for (const bx of BR) {
    const x0 = bx - BRW, y0 = RIVER0 - .5, bw = BRW * 2, bh = RIVER1 - RIVER0 + 1;
    g.fillStyle = 'rgba(0,0,0,.25)'; rr(g, x0 + .08, y0 + .16, bw, bh, .14); g.fill();
    g.fillStyle = '#b47c45'; g.strokeStyle = '#4e3220'; g.lineWidth = .07; rr(g, x0, y0, bw, bh, .14); g.fill(); g.stroke();
    g.strokeStyle = '#7d522c'; g.lineWidth = .045; for (let y = y0 + .36; y < y0 + bh - .1; y += .36) { g.beginPath(); g.moveTo(x0 + .06, y); g.lineTo(x0 + bw - .06, y); g.stroke(); }
    g.fillStyle = 'rgba(255,230,180,.18)'; for (let y = y0 + .06; y < y0 + bh - .2; y += .36) g.fillRect(x0 + .1, y, bw - .2, .08);
    for (const xr of [x0 - .1, x0 + bw - .1]) { g.fillStyle = '#7a4f2a'; g.strokeStyle = '#3e2716'; g.lineWidth = .05; rr(g, xr, y0 - .12, .2, bh + .24, .09); g.fill(); g.stroke(); for (const yy of [y0 - .02, y0 + bh / 2, y0 + bh + .02]) { g.fillStyle = '#5e3b20'; g.beginPath(); g.arc(xr + .1, yy, .13, 0, TAU); g.fill(); g.stroke(); } }
  }
  // soft dark edges
  const vg = g.createRadialGradient(FW / 2, FH / 2, 7, FW / 2, FH / 2, 19); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,18,12,.3)');
  g.fillStyle = vg; g.fillRect(0, 0, FW, FH);
  // a faint dashed line on each half: the edge of where cards can go
  g.setLineDash([.3, .25]); g.strokeStyle = 'rgba(255,255,255,.14)'; g.lineWidth = .05;
  for (const y of [RIVER1 + .5, RIVER0 - .5]) { g.beginPath(); g.moveTo(0, y); g.lineTo(FW, y); g.stroke(); }
  g.setLineDash([]);
  // the colour of the region, but not over a stream that has its own
  const tn = TINT[bgReg], wash = () => { if (rv) { g.fillRect(0, 0, FW, RIVER0 - .32); g.fillRect(0, RIVER1 + .32, FW, FH); } else g.fillRect(0, 0, FW, FH); };
  if (tn) { g.globalCompositeOperation = 'color'; g.globalAlpha = tn[1]; g.fillStyle = tn[0]; wash(); g.globalCompositeOperation = 'source-over'; g.globalAlpha = tn[3]; g.fillStyle = tn[2]; wash(); g.globalAlpha = 1; }
  const dc = DECO[bgReg]; if (dc) {
    const put = []; for (let i = 0; i < 500 && put.length < 24; i++) {
      const x = .5 + rnd() * (FW - 1), y = 1 + rnd() * (FH - 1.6); if (y > RIVER0 - .9 && y < RIVER1 + 1.3 || onPath(x, y, .4) || put.some(p => Math.hypot(p[0] - x, p[1] - y) < 1.7) || [[3.5, 5.7], [14.5, 5.7], [3.5, 24.3], [14.5, 24.3], [9, 2.6], [9, 27.4]].some(p => Math.hypot(p[0] - x, p[1] - y) < 2.4)) continue; put.push([x, y]);
    }
    put.sort((a, b) => a[1] - b[1]).forEach(([x, y], i) => { g.save(); g.translate(x, y); g.scale(1.25, 1.25); g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.ellipse(.04, .33, .42, .13, 0, 0, TAU); g.fill(); g.strokeStyle = INK; g.lineWidth = .036; dc(g, i); g.restore(); });
  }
}
// a stone keep with a lantern on top; the sprite is baked once, the glow is drawn live
function towerBody(g, team, main, dead) {
  const s = main ? 1.3 : 1, P = PAL[team === 0 ? 0 : 2], st = team === 0 ? ['#717f9c', '#8f9cb9', '#4e5873'] : ['#6c6189', '#8a7fab', '#473e62'];
  g.lineWidth = .06; g.strokeStyle = '#120e18';
  if (dead) {
    for (const [x, y, w, h, c] of [[-1, .3, .8, .5, st[2]], [-.3, .1, .9, .7, st[0]], [.4, .45, .7, .4, st[1]], [-.7, .0, .5, .35, st[1]], [.1, -.2, .45, .35, st[2]]]) { g.fillStyle = c; g.fillRect(x * s, y * s, w * s, h * s); g.strokeRect(x * s, y * s, w * s, h * s); }
    return;
  }
  // walls
  g.fillStyle = st[2]; g.fillRect(-1.2 * s, -.35 * s, 2.4 * s, 1.45 * s); g.strokeRect(-1.2 * s, -.35 * s, 2.4 * s, 1.45 * s);
  g.save(); g.beginPath(); g.rect(-1.15 * s, -.3 * s, 2.3 * s, 1.35 * s); g.clip();
  for (let r = 0; r < 5; r++) for (let c = -1; c < 5; c++) { g.fillStyle = (r + c) % 3 ? st[0] : st[1]; g.fillRect((-1.15 + c * .5 + (r & 1) * .25) * s, (-.3 + r * .28) * s, .45 * s, .23 * s); }
  g.restore();
  // battlements
  g.fillStyle = st[1]; for (let i = 0; i < 5; i++) { const x = (-1.2 + i * .52) * s; g.fillRect(x, -.6 * s, .36 * s, .3 * s); g.strokeRect(x, -.6 * s, .36 * s, .3 * s); }
  // door
  g.fillStyle = '#21182a'; g.beginPath(); g.moveTo(-.25 * s, 1.1 * s); g.lineTo(-.25 * s, .65 * s); g.arc(0, .65 * s, .25 * s, Math.PI, 0); g.lineTo(.25 * s, 1.1 * s); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = WOOD; g.fillRect(-.18 * s, .7 * s, .36 * s, .4 * s);
  // banners
  g.fillStyle = P.a; for (const x of [-.85, .62]) { g.fillRect(x * s, -.2 * s, .24 * s, .5 * s); g.beginPath(); g.moveTo(x * s, .3 * s); g.lineTo((x + .12) * s, .2 * s); g.lineTo((x + .24) * s, .3 * s); g.lineTo((x + .24) * s, .38 * s); g.lineTo(x * s, .38 * s); g.fill(); g.strokeRect(x * s, -.2 * s, .24 * s, .5 * s); }
  // the lantern: a post, a cage, a hood (a pointed roof on the main keep)
  g.fillStyle = '#2a2230'; g.fillRect(-.08 * s, -.85 * s, .16 * s, .3 * s);
  const ly = -1.15 * s;
  g.fillStyle = P.a; g.fillRect(-.3 * s, ly - .3 * s, .6 * s, .6 * s);
  g.fillStyle = '#fff4c8'; g.fillRect(-.16 * s, ly - .18 * s, .32 * s, .36 * s);
  g.fillStyle = '#2a2230'; for (const x of [-.3, -.04, .22]) g.fillRect(x * s, ly - .32 * s, .08 * s, .64 * s);
  g.fillRect(-.36 * s, ly + .26 * s, .72 * s, .1 * s);
  if (main) { g.fillStyle = P.b; g.beginPath(); g.moveTo(-.62 * s, ly - .26 * s); g.lineTo(0, ly - .82 * s); g.lineTo(.62 * s, ly - .26 * s); g.closePath(); g.fill(); g.stroke(); g.fillStyle = P.a; g.fillRect(-.06 * s, ly - .98 * s, .12 * s, .2 * s); }
  else { g.fillStyle = '#2a2230'; g.fillRect(-.4 * s, ly - .4 * s, .8 * s, .12 * s); }
}
function drawTower(g, t, T) {
  if (bare && t.k !== 'M') return; const main = t.k === 'M', s = main ? 1.3 : 1, P = PAL[t.team === 0 ? 0 : 2], ch = bare === 'vault' && !t.dead; if (ch) chestAt(g, t, T);
  if (!t.dead && !ch) {
    const fl = 1 + .08 * Math.sin(T * 7 + t.id) + .04 * Math.sin(T * 17 + t.id * 3), ly = t.y - 1.15 * s;
    const halo = g.createRadialGradient(t.x, ly, .1, t.x, ly, 2.8 * s); halo.addColorStop(0, `rgba(${P.glow},${.38 * fl})`); halo.addColorStop(1, `rgba(${P.glow},0)`);
    g.fillStyle = halo; g.beginPath(); g.arc(t.x, ly, 2.8 * s, 0, TAU); g.fill();
  }
  if (!ch) drawSprite(g, towerSprite(t.team, main, t.dead), t.x, t.y - .6, 1, 1);
  if (t.dead) return;
  const ly = t.y - 1.15 * s, z = .2 * s * (1 + .2 * Math.sin(T * 11 + t.id));
  if (!ch) { g.fillStyle = 'rgba(255,255,235,.95)'; g.beginPath(); g.ellipse(t.x, ly, z * .5, z * .7, 0, 0, TAU); g.fill(); }
  if (t.fl > 0 && !ch) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = .3; drawSprite(g, towerSprite(t.team, main, false), t.x, t.y - .6, 1, 1); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
  if (t.sh > 0) drawShield(g, t.x, t.y - .45 * s, 1.75 * s, Math.min(1, t.sh / (t.sm || t.sh)), t.fl > 0, T, t.id, 1);
  const bw = 2.2 * s, by = t.y + 1.25 * s;
  box(g, t.x - bw / 2 - .08, by - .08, bw + .16, .36, .16, '#120e18', false);
  box(g, t.x - bw / 2, by, bw, .2, .1, '#3a2f3f', false);
  const hw = bw * Math.max(0, t.hp / t.mh); box(g, t.x - bw / 2, by, hw, .2, .1, t.team === 0 ? '#ffc86b' : '#c98bff', false);
  box(g, t.x - bw / 2 + .05, by + .02, Math.max(0, hw - .1), .06, .03, 'rgba(255,255,255,.35)', false);
  if (TS >= 14) { g.font = '800 .5px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = .12; g.strokeStyle = 'rgba(0,0,0,.75)'; const tx = String(Math.ceil(t.hp)); g.strokeText(tx, t.x, by + .55); g.fillStyle = '#fff'; g.fillText(tx, t.x, by + .55);
    if (t.sh > 0) { const sx = String(Math.ceil(t.sh)); g.strokeText(sx, t.x, by - .62); g.fillStyle = '#9fe6ff'; g.fillText(sx, t.x, by - .62); } }
  if (t.sh > 0) shieldBar(g, t.x, by - .3, bw, Math.min(1, t.sh / (t.sm || t.sh)));
}

/* ------------------------------------------------------------------ effects (both sides draw them) */
const spotT = {};
let fxAll = [], parts = [], banners = [], shake = 0, ground = [], flashA = 0;
const CALM = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);    // no shaking and no flashes for those who asked for less motion
const secs = () => performance.now() / 1000, rnd = (a, b) => a + Math.random() * (b - a);
// how hard a shot kicks its shooter back
const KICK = { shotgun: .3, cannoncart: .3, cartgun: .25, cannoneer: .4, cart: .55, cannon: .2, catapult: .22, potter: .12, elder: .2, shaman: .14, hunter: .12 };
// soft lights are painted once per colour and then stamped, which is far cheaper than a gradient each time
const GLOWS = new Map();
function glowSprite(c) {
  let s = GLOWS.get(c); if (s) return s; s = document.createElement('canvas'); s.width = s.height = 64;
  const q = s.getContext('2d'), r = q.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, `rgba(${c},1)`); r.addColorStop(.35, `rgba(${c},.5)`); r.addColorStop(1, `rgba(${c},0)`); q.fillStyle = r; q.fillRect(0, 0, 64, 64);
  GLOWS.set(c, s); return s;
}
function glow(g, x, y, r, c, a, ry = r) { if (a <= .01 || r <= 0) return; g.globalAlpha = Math.min(1, a); g.drawImage(glowSprite(c), x - r, y - ry, r * 2, ry * 2); g.globalAlpha = 1; }
// particles: dots by default, 's' smoke, 'g' light, 'l' streak, 'q' tumbling chip, 'p' plus sign
let FXQ = 1, fxMs = 14, fxAt = 0;    // 1 = everything, .35 = a slow phone
function emit(n, f) { if (FXQ < 1 && n > 2) n = Math.ceil(n * FXQ); if (parts.length > 480 * FXQ) n = Math.ceil(n / 3); const t = secs(); for (let i = 0; i < n; i++) parts.push(Object.assign({ x: 0, y: 0, vx: 0, vy: 0, t, life: .5, c: '#fff', r: .08 }, f(i))); }
const around = (x, y, v0, v1, up = 0) => { const a = Math.random() * TAU, v = rnd(v0, v1); return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * .8 - up }; };
const smoke = (x, y, n, r = .3, c = '90,84,96', dl = 0) => emit(n, () => ({ ...around(x, y, .1, .9, .6), ty: 's', c, r: rnd(r * .6, r), life: rnd(.5, 1), t: secs() + dl }));
const addShake = v => { if (!CALM) shake = Math.max(shake, v); };
const screenFlash = v => { const t = secs(); if (!CALM && t - (screenFlash.t || 0) > .7) { screenFlash.t = t; flashA = v; } };
function explode(x, y, r, c = '255,140,50', o = {}) {
  const t = secs();
  fxAll.push({ k: 'glow', x, y, t, life: .5, r: r * 1.9, c }, { k: 'glow', x, y, t, life: .16, r: r * 1.3, c: '255,250,225' }, { k: 'wave', x, y, t, life: .42, r: r * 1.2, c });
  if (!o.clean) ground.push({ k: 'scorch', x, y, r: r * .85, t, life: o.burn || 2 });
  const n = Math.round(5 + r * 5);
  emit(n, i => ({ ...around(x, y, 1, 2.6 * r, 1.2), ty: 'g', c: i % 2 ? c : '255,225,120', r: rnd(.12, .26), life: rnd(.3, .65), gr: 2.5 }));
  emit(Math.round(n * .6), () => ({ ...around(x, y, 1.2, 2.8 * r, 2), ty: 'q', c: o.chip || '#3a3038', r: rnd(.05, .1), life: rnd(.45, .8), gr: 5 }));
  smoke(x, y, Math.round(2 + r * 2), .26 + r * .12);
}
// ---- big words on the field, a camera that punches in, kill streaks, the sky over each region
let punch = 0, pops = [], ko = { n: 0, t: -9 }, gloom = 0, party = null;
const addPunch = v => { if (!CALM) punch = Math.max(punch, v); };
const pop = (txt, x, y, c, z = 1, life = 1.1) => { pops.push({ txt, x, y, c, z, life, t: secs() }); if (pops.length > 14) pops.shift(); };
function koStreak(x, y) {
  const t = secs(); ko.n = t - ko.t > 1.5 ? 1 : ko.n + 1; ko.t = t; const i = [5, 10, 18, 28].indexOf(ko.n); if (i < 0) return;
  pop('×' + ko.n + ' ' + U('ko' + (i + 1)), FW / 2, 18.6 - i * .2, ['#ffe27a', '#7ff0ff', '#ff9ae8', '#ffb03a'][i], 1.15 + i * .3, 1.5); addPunch(.02 + i * .012); if (i) addShake(.1 + i * .08);
  const n = 14 + i * 8; emit(n, j => { const a = j / n * TAU; return { x: FW / 2, y: 18.6, vx: Math.cos(a) * 7, vy: Math.sin(a) * 3, ty: 'l', c: HUES[j % 4][1], r: .09, life: .5, gr: 0 }; }); [659, 784, 988, 1319].slice(0, i + 2).forEach((f, j) => tone(f, .16, 'triangle', .05, 1.05, j * .06));
}
function bossIn(x, y) {
  const t = secs(); gloom = t + 1.7; addShake(.7); addPunch(.05); for (let i = 0; i < 6; i++) fxAll.push({ k: 'bolt', x: x + rnd(-1.6, 1.6), y: y + rnd(-.6, .6), t: t + i * .13, life: .22, s: Math.random() * 99 });
  for (let i = 0; i < 4; i++) fxAll.push({ k: 'wave', x, y, t: t + .2 + i * .16, life: .8, r: 4 + i, c: i % 2 ? '255,90,60' : '255,200,90' }); for (let i = 0; i < 3; i++) fxAll.push({ k: 'pillar', x: x + (i - 1) * .7, y, t: t + .3 + i * .1, life: 1, r: 1.5, c: i === 1 ? '255,220,120' : '255,60,60' });
  ground.push({ k: 'crack', x, y, r: 2.2, s: x, t: t + .2, life: 3 }, { k: 'rune', x, y, r: 2.4, t, life: 2, c: '255,90,60', n: 8 }); smoke(x, y, 10, .7, '70,40,50', .2); tone(70, 1.3, 'sawtooth', .1, .5); tone(105, 1.1, 'sawtooth', .07, .6, .1); noise(.9, .5);
}
function bossOut(x, y) {
  const t = secs(); for (let i = 0; i < 7; i++) { const a = i * 2.4, r = i ? 1.1 : 0; fxAll.push({ k: 'glow', x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, t: t + i * .09, life: .45, r: 2.2, c: i % 2 ? '255,140,50' : '255,230,140' }, { k: 'wave', x, y, t: t + i * .09, life: .6, r: 2 + i * .7, c: '255,200,100' }); }
  emit(60, i => ({ ...around(x, y, 2, 7, 5), ty: i % 3 ? 'g' : 'q', c: i % 3 ? '255,215,90' : '#ffd25e', r: rnd(.1, .22), life: rnd(.8, 1.5), gr: 6 })); fxAll.push({ k: 'rays', x, y, t, life: 1.6, r: 6, c: '255,220,120' });
  addShake(.8); addPunch(.06); screenFlash(.3); pop(U('bossDown'), FW / 2, 12.4, '#ffd25e', 1.7, 2); noise(.9, .6); [392, 523, 659, 784, 1047].forEach((f, i) => tone(f, .35, 'triangle', .07, 1, i * .09));
}
// the weather of each region, drawn without keeping any particles
const SKY = { goalrun: 'petal', goldvault: 'glim', suddenkeep: 'ember', dragonnest: 'ember', stampede: 'sand', risingsun: 'cloud', magicmarket: 'wisp', herohall: 'glim', drafttable: 'leaf', geniepeak: 'star', flagfield: 'leaf', borderfort: 'sand', starhill: 'star', lampway: 'glim', trophywood: 'leaf', hourglass: 'sand', bloodring: 'ember', luckyfair: 'petal', titanland: 'cloud', twintown: 'glim', nomagic: 'mote', lampglass: 'glim', drybed: 'sand', fourbridge: 'bubble', turnvale: 'void', grandfair: 'petal', cardarena: 'glim', glassworks: 'glim', runefield: 'wisp', soulcrypt: 'wisp', library: 'glim', bloodmoon: 'mote', sunflower: 'petal', crystalmine: 'glim', ghostship: 'rain', chessland: 'cloud', candytown: 'petal', floatisle: 'cloud', goldcity: 'glim', mushglow: 'spore', dragonbone: 'ember', clocktower: 'ember', shadowfort: 'void', sealshrine: 'petal', cardking: 'star', cactus: 'sand', orchard: 'petal', oldwood: 'leaf', looking: 'glim', drill: 'sand', terraces: 'leaf', lanternst: 'glim', pearl: 'bubble', thunder: 'rain', vineruin: 'spore', theatre: 'glim', dinovale: 'leaf', icehall: 'flake', sungate: 'ember', moonhall: 'star', lotus: 'petal', warcamp: 'sand', fogvale: 'wisp', quarry: 'sand', temple: 'glim', palms: 'fly', plum: 'petal', saltflat: 'glim', jade: 'glim', cinder: 'ember', cloudbridge: 'cloud', roost: 'ember', necropolis: 'wisp', deluge: 'rain', summit: 'cloud',  coral: 'bubble', bamboo: 'leaf', volcano: 'ember', icefall: 'flake', market: 'glim', pass: 'sand', bog: 'spore', bloodcave: 'mote', clockwork: 'ember', savanna: 'sand', bronze: 'glim', rift: 'void', aurora: 'flake', sunken: 'bubble', inferno: 'ember', starsea: 'star', throne: 'glim', woods: 'fly', marsh: 'spore', peaks: 'ember', frost: 'flake', citadel: 'mote', sands: 'sand', jungle: 'spore', glacier: 'flake', graves: 'wisp', sky: 'cloud', hellforge: 'ember', void: 'void', storm: 'rain', delta: 'fly', tombs: 'sand', foxwood: 'petal', dragons: 'ember', heaven: 'cloud' };
function skyFx(g, reg, T) {
  const k = SKY[reg]; if (!k || k === 'fly') return; const n = Math.round(26 * FXQ), hz = (a, b, i) => ((Math.sin(i * a + b) * 43758.5) % 1 + 1) % 1; g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const a = hz(12.9, 1, i), b = hz(78.2, 4, i), z = .5 + b * .8;
    if (k === 'ember') { const p = (T * (.07 + a * .09) + b) % 1, x = a * FW + Math.sin(T * 1.3 + i) * .7, y = FH * (1 - p); glow(g, x, y, .16 * z, i % 3 ? '255,120,40' : '255,210,90', Math.sin(p * Math.PI) * .95); }
    else if (k === 'sand') { const p = (T * (.16 + a * .2) + b) % 1, x = p * (FW + 4) - 2, y = a * FH + Math.sin(T + i) * .5; glow(g, x, y, 1.3 * z, '255,205,130', Math.sin(p * Math.PI) * .2, .09); }
    else if (k === 'spore') { const x = (a * FW + Math.sin(T * .4 + i * 2) * 1.4), y = (b * FH + Math.cos(T * .3 + i) * 1.2); glow(g, x, y, .2 * z, i % 4 ? '150,255,120' : '255,170,230', .35 + .35 * Math.sin(T * 1.7 + i)); }
    else if (k === 'flake') { const p = (T * (.04 + a * .05) + b) % 1, x = (a * FW + Math.sin(T * .7 + i) * .9), y = p * FH; glow(g, x, y, .13 * z, '235,250,255', .85); }
    else if (k === 'wisp' && i < 9) { const p = (T * (.03 + a * .03) + b) % 1, x = a * FW + Math.sin(T * .8 + i * 2) * 1.6, y = FH * (1 - p), q = Math.sin(p * Math.PI); glow(g, x, y, .42, '150,200,255', q * .55); glow(g, x, y + .35, .26, '170,150,255', q * .4, .6); glow(g, x, y - .04, .13, '255,255,255', q * .8); }
    else if (k === 'mote') { const p = (T * .06 + b) % 1, x = a * FW + Math.sin(T + i) * .5, y = FH * (1 - p); glow(g, x, y, .14 * z, '200,130,255', Math.sin(p * Math.PI) * .8); }
    else if (k === 'rain') { const p = (T * (1.1 + a * .5) + b) % 1, x = (a * (FW + 4) - 2) - p * 1.6, y = p * (FH + 2) - 1; g.strokeStyle = 'rgba(170,205,255,.5)'; g.lineWidth = .05; ln(g, x, y, x + .09, y - .9); if (p > .5 && i % 3 === 0) { const q = (p * 2) % 1; g.strokeStyle = `rgba(190,220,255,${.4 * (1 - q)})`; g.beginPath(); g.ellipse(a * FW, b * FH, .1 + q * .35, .05 + q * .17, 0, 0, TAU); g.stroke(); } }
    else if (k === 'petal') { const p = (T * (.05 + a * .05) + b) % 1, x = a * FW + Math.sin(T * .9 + i) * 1.5, y = p * FH; g.save(); g.translate(x, y); g.rotate(T * 1.5 + i); g.globalAlpha = .8 * Math.sin(p * Math.PI); g.fillStyle = i % 2 ? '#ff9ac4' : '#ffd0e2'; g.beginPath(); g.ellipse(0, 0, .15 * z, .08 * z, 0, 0, TAU); g.fill(); g.restore(); g.globalAlpha = 1; }
    else if (k === 'bubble') { const p = (T * (.05 + a * .06) + b) % 1, x = a * FW + Math.sin(T * 1.6 + i) * .4, y = FH * (1 - p), r = .07 + .11 * z * a; g.globalAlpha = Math.sin(p * Math.PI) * .75; g.strokeStyle = '#d8fbff'; g.lineWidth = .035; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x - r * .35, y - r * .35, r * .25, 0, TAU); g.fill(); g.globalAlpha = 1; }
    else if (k === 'leaf') { const p = (T * (.05 + a * .05) + b) % 1, x = a * (FW + 4) - p * 3 + Math.sin(T + i) * .8, y = p * FH; g.save(); g.translate(x, y); g.rotate(T * 1.2 + i * 2); g.globalAlpha = .8 * Math.sin(p * Math.PI); g.fillStyle = i % 2 ? '#a8e05a' : '#6fc03a'; g.beginPath(); g.ellipse(0, 0, .2 * z, .055 * z, 0, 0, TAU); g.fill(); g.restore(); g.globalAlpha = 1; }
    else if (k === 'glim') { const p = (T * (.035 + a * .03) + b) % 1, x = a * FW + Math.sin(T * .8 + i) * .7, y = FH * (1 - p), q = Math.sin(p * Math.PI) * (.6 + .4 * Math.sin(T * 3 + i)); glow(g, x, y, .3 * z, '255,190,80', q * .6); glow(g, x, y, .1 * z, '255,250,210', q); }
    else if (k === 'star') { const q = Math.max(0, Math.sin(T * (.8 + a) + i * 2)); glow(g, a * FW, b * FH, .3, i % 3 ? '170,200,255' : '255,225,150', q * .7); g.strokeStyle = `rgba(255,255,255,${q * .8})`; g.lineWidth = .03; const r = .22 * q; ln(g, a * FW - r, b * FH, a * FW + r, b * FH); ln(g, a * FW, b * FH - r, a * FW, b * FH + r); if (i < 2) { const p = (T * .13 + i * .5) % 1; if (p < .14) { const m = p / .14, x = 2 + i * 9 + m * 7, y = 2 + i * 12 + m * 6; for (let w = 0; w < 7; w++) glow(g, x - w * .3, y - w * .26, .22 - w * .022, '230,240,255', (1 - w / 7) * Math.sin(m * Math.PI)); } } }
    else if (k === 'cloud') { const p = (T * .05 + b) % 1, x = a * FW, y = FH * (1 - p); glow(g, x, y, .12 * z, i % 2 ? '255,235,160' : '255,190,235', Math.sin(p * Math.PI) * .9); }
    else if (k === 'void') { const p = (T * (.06 + a * .05) + b) % 1, an = i * 2.4 + p * 5, r = (1 - p) * 13; glow(g, FW / 2 + Math.cos(an) * r * .7, FH / 2 + Math.sin(an) * r, .15 + .1 * z, i % 3 ? '190,110,255' : '120,220,255', Math.min(1, p * 4) * .9); }
  }
  if (reg === 'glacier' || reg === 'aurora') for (let i = 0; i < 7; i++) { const x = i * 3 + Math.sin(T * .35 + i) * 1.5; glow(g, x, 2.5 + Math.sin(T * .5 + i * 1.3) * .8, 2.6, i % 2 ? '90,255,190' : '130,150,255', .16, 5); }    // northern lights
  if (reg === 'hellforge' || reg === 'peaks' || reg === 'volcano' || reg === 'inferno') for (const x of [0, FW]) glow(g, x, FH / 2, 3, '255,70,20', .2 + .08 * Math.sin(T * 2 + x), FH * .6);
  if (reg === 'sky') for (let i = 0; i < 4; i++) { g.save(); g.translate(2 + i * 5, -1); g.rotate(.35 + .05 * Math.sin(T * .4 + i)); glow(g, 0, 9, 1, '255,240,200', .12 + .05 * Math.sin(T + i * 2), 13); g.restore(); }
  if (reg === 'volcano' || reg === 'inferno' || reg === 'bloodcave' || reg === 'rift' || reg === 'throne' || reg === 'sungate' || reg === 'moonhall' || reg === 'goldcity' || reg === 'cardking') for (let i = 0; i < 5; i++) glow(g, ((i * 4.1 + T * .4) % (FW + 4)) - 2, 15 + Math.sin(T + i * 2) * .3, 2.4, reg === 'bloodcave' ? '255,30,70' : reg === 'rift' ? '160,70,255' : reg === 'moonhall' ? '150,170,255' : reg === 'throne' || reg === 'sungate' || reg === 'goldcity' || reg === 'cardking' ? '255,200,70' : '255,100,20', .3, 1.1);    // the stream shines
  if (reg === 'void') { glow(g, FW / 2, FH / 2, 3.4 + .3 * Math.sin(T * 2), '130,50,255', .35); if ((T * .23) % 1 < .03) glow(g, (Math.floor(T * .23) * 7.3) % FW, 3, 9, '200,170,255', .4); }
  if (reg === 'storm' && !CALM) { const q = (T * .19) % 1; if (q < .035) glow(g, (Math.floor(T * .19) * 5.7) % FW, 2, 12, '190,210,255', .5 * (1 - q / .035)); }
  if (reg === 'delta' || reg === 'market') for (let i = 0; i < 7; i++) { const x = ((T * .25 + i * 2.9) % (FW + 2)) - 1, y = 15 + Math.sin(T * .8 + i * 2) * .45; glow(g, x, y, .75, '255,170,70', .5); glow(g, x, y - .06, .2, '255,245,200', .95); }    // floating lanterns on the stream
  if (reg === 'foxwood') for (let i = 0; i < 6; i++) { const an = T * .35 + i * 1.05; glow(g, FW / 2 + Math.cos(an) * 6.5, FH / 2 + Math.sin(an * 1.3) * 11, .5, i % 2 ? '120,200,255' : '255,120,200', .5 + .25 * Math.sin(T * 3 + i)); }
  if (reg === 'dragons' || reg === 'heaven' || reg === 'sunken' || reg === 'throne') for (let i = 0; i < 4; i++) { g.save(); g.translate(2 + i * 5, -1); g.rotate(.35 + .05 * Math.sin(T * .4 + i)); glow(g, 0, 9, 1, reg === 'heaven' || reg === 'throne' ? '255,225,130' : '120,255,220', .13 + .05 * Math.sin(T + i * 2), 13); g.restore(); }
  g.globalCompositeOperation = 'source-over';
  if (reg === 'heaven' || reg === 'dragons') for (let i = 0; i < 6; i++) glow(g, ((i * 5.3 + T * .5) % (FW + 10)) - 5, 2 + i * 5.2, 3.2, '255,250,235', .17, 1.1);
  if (reg === 'graves' || reg === 'marsh') for (let i = 0; i < 7; i++) glow(g, ((i * 4.1 + T * .35) % (FW + 8)) - 4, 4 + i * 3.9, 4, reg === 'graves' ? '170,160,215' : '190,225,215', .17, 1.1);
  if (reg === 'sky') for (let i = 0; i < 6; i++) glow(g, ((i * 5.3 + T * .5) % (FW + 10)) - 5, 2 + i * 5.2, 3.4, '255,255,255', .2, 1.2);
}
// a turning circle of signs on the ground
// a shield anyone can see: a bright blue shell with a turning gleam; it cracks as it wears thin
function drawShield(g, x, y, w, q, hit, T, id, al) {
  const h = w * 1.06, b = .5 + .5 * Math.sin(T * 4 + id), thin = q < .4;
  g.globalCompositeOperation = 'lighter'; glow(g, x, y, w * 1.45, '60,170,255', al * (.3 + .14 * b + (hit ? .35 : 0)), h * 1.45); g.globalCompositeOperation = 'source-over';
  g.globalAlpha = al * (hit ? .42 : .1 + .08 * q); g.fillStyle = hit ? '#e6faff' : '#4fc3ff'; g.beginPath(); g.ellipse(x, y, w, h, 0, 0, TAU); g.fill();
  g.globalAlpha = al; g.strokeStyle = '#0d5fa8'; g.lineWidth = .13; g.stroke(); g.strokeStyle = thin ? '#a8dcff' : '#7fe6ff'; g.lineWidth = .075; g.stroke();
  g.lineCap = 'round'; g.strokeStyle = '#ffffff'; g.lineWidth = .06; g.globalAlpha = al * .95; g.beginPath(); g.ellipse(x, y, w * .82, h * .82, 0, -2.6, -1.75); g.stroke();
  g.globalAlpha = al * .75; for (let i = 0; i < 2; i++) { const a = T * 1.8 + id + i * Math.PI; g.beginPath(); g.ellipse(x, y, w, h, 0, a, a + .6); g.stroke(); }
  if (thin) { g.globalAlpha = al * .95; g.lineWidth = .045; for (const [a, l] of [[.5, .5], [2.4, .45], [4.4, .4]]) { const x0 = x + Math.cos(a) * w, y0 = y + Math.sin(a) * h; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x + Math.cos(a + .25) * w * (1 - l * .5), y + Math.sin(a + .25) * h * (1 - l * .5)); g.lineTo(x + Math.cos(a - .1) * w * (1 - l), y + Math.sin(a - .1) * h * (1 - l)); g.stroke(); } }
  g.globalAlpha = 1;
}
function shieldBar(g, x, y, w, q) {
  g.globalAlpha = 1; g.lineJoin = 'round'; box(g, x - w / 2 - .04, y - .04, w + .08, .2, .1, '#06203c', false); box(g, x - w / 2, y, w * q, .12, .05, '#4fd0ff', false); g.fillStyle = 'rgba(255,255,255,.65)'; g.fillRect(x - w / 2 + .03, y + .015, Math.max(0, w * q - .06), .03);
  const X = x - w / 2 - .12, Y = y + .05; g.strokeStyle = '#06203c'; g.lineWidth = .07; g.beginPath(); g.moveTo(X - .13, Y - .13); g.lineTo(X, Y - .18); g.lineTo(X + .13, Y - .13); g.quadraticCurveTo(X + .13, Y + .1, X, Y + .2); g.quadraticCurveTo(X - .13, Y + .1, X - .13, Y - .13); g.closePath(); g.stroke(); g.fillStyle = '#c9f3ff'; g.fill(); g.fillStyle = '#4fb8ff'; g.fillRect(X, Y - .12, .07, .2);
}
function rune(g, x, y, r, c, a, T, n = 6) {
  g.save(); g.translate(x, y); g.scale(1, .62); g.globalAlpha = a; g.globalCompositeOperation = 'lighter'; g.strokeStyle = `rgb(${c})`; g.lineWidth = .07; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke(); g.lineWidth = .04; g.beginPath(); g.arc(0, 0, r * .8, 0, TAU); g.stroke();
  g.rotate(T * 1.6); g.beginPath(); for (let q = 0; q < 2; q++) for (let i = 0; i <= 3; i++) { const an = (i % 3) / 3 * TAU + q * Math.PI / 3; i ? g.lineTo(Math.cos(an) * r * .8, Math.sin(an) * r * .8) : g.moveTo(Math.cos(an) * r * .8, Math.sin(an) * r * .8); } g.stroke();
  g.rotate(T * -2.6); g.fillStyle = `rgb(${c})`; for (let i = 0; i < n; i++) { g.rotate(TAU / n); g.fillRect(r * .85, -.05, r * .11, .1); } g.restore(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
}
const RARC = { 1: null, 2: '255,170,70', 3: '205,110,255', 4: '255,215,90' };
// fireworks and confetti after a win, ashes after a loss
function partyFx() {
  const t = secs(); if (!party || t > party.end || CALM) return; if (t < party.nx) return;
  if (party.win) { party.nx = t + .28; const x = rnd(2, FW - 2), y = rnd(2, FH - 4); firework(x, y, rnd(1.4, 2.6), Math.floor(Math.random() * 4), 0); firework(x, y, rnd(.8, 1.3), Math.floor(Math.random() * 4), .07); emit(12, i => ({ x: rnd(0, FW), y: -1, vx: rnd(-1, 1), vy: rnd(2, 6), ty: 'q', c: HUES[i % 4][1], r: rnd(.08, .15), life: rnd(2, 3.4), gr: .8 })); if (Math.random() < .5) noise(.14, .12); }
  else { party.nx = t + .2; emit(4, i => ({ x: rnd(0, FW), y: rnd(-1, 10), vx: rnd(-.6, .2), vy: rnd(1, 2.4), ty: i % 2 ? 's' : 'q', c: i % 2 ? '70,66,84' : '#6f6a80', r: rnd(.06, .16), life: rnd(1.6, 2.6), gr: 0 })); }
}
let hitMem = [];
const HUES = [['255,210,80', '#ffd23f'], ['255,110,200', '#ff7ad1'], ['110,215,255', '#7ae0ff'], ['150,255,140', '#9dff8a']];
function firework(x, y, r, i, dl) {
  const [c, h] = HUES[i % 4], t = secs() + dl; fxAll.push({ k: 'glow', x, y, t, life: .35, r: r * 1.5, c });
  emit(11, j => { const a = j / 11 * TAU + i, v = r * 2.8; return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ty: 'l', c: h, r: .07, life: .42, t, gr: 1.5 }; });
}
const SPC = { mirrorcoat: '140,225,255', mirrortrap: '255,110,170', pitfall: '230,170,90', snare: '230,170,90', nullify: '90,195,255', recall: '120,255,190', mindtake: '215,100,255', fusion: '255,190,80', blackhole: '165,80,255', flare: '255,240,140', bigwind: '215,250,255', shower: '120,200,255', sunray: '255,210,90', turnwind: '190,170,255', snowball: '190,235,255', rollbarrel: '230,180,110', vines: '120,220,90', digbomb: '255,140,50', judge: '255,240,120', flyby: '255,120,40', rocket: '255,90,40', geyser: '255,110,30', quake: '215,160,95', ward: '120,205,255', smoke: '170,150,215', twin: '110,230,255', cracker: '255,245,120', freeze: '170,240,255', meteor: '255,140,60', spring: '140,255,140', thunder: '255,250,170', mud: '170,120,60', rage: '255,90,200', arrows: '235,225,205', graves: '170,110,255', impstorm: '255,90,110', poison: '120,230,90', tornado: '205,228,255', barrel: '230,180,110', reinforce: '255,210,120', roll: '240,180,90' };
// a spell touches down
function spellFx(e) {
  if (SPS[e.c]) snd(SPS[e.c], { v: e.c === 'rocket' || e.c === 'meteor' ? .6 : .42, x: e.x, gap: .15 });
  const d = CARDS[e.c], x = e.x, y = e.y, R = d.rad, t = secs(), c = SPC[e.c] || '255,210,90', spread = (q = 1) => { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * R * q; return { x: x + Math.cos(a) * r, y: y + Math.sin(a) * r }; };
  fxAll.push({ k: 'wave', x, y, t, life: .45, r: R, c }, { k: 'wave', x, y, t: t + .08, life: .55, r: R * 1.25, c: '255,255,255' }, { k: 'rays', x, y, t, life: .55, r: R * 1.35, c }); ground.push({ k: 'rune', x, y, r: R * .9, t, life: 1.1, c, n: 10 }); addShake(.12); if (d.c >= 4) addPunch(.025);
  switch (e.c) {
    case 'fire': for (let i = 0; i < 7; i++) { const p = spread(.75); firework(p.x, p.y, .9, i, i * .06); } ground.push({ k: 'scorch', x, y, r: R * .7, t, life: 1.6 }); addShake(.25); noise(.45, .35); [0, .1, .2].forEach((dl, i) => tone(700 + i * 240, .12, 'square', .025, .5, dl)); break;
    case 'cracker': for (let i = 0; i < 9; i++) { const p = spread(.9), dl = i * .035; fxAll.push({ k: 'glow', x: p.x, y: p.y, t: t + dl, life: .16, r: .7, c: '255,240,150' }); emit(4, () => ({ ...around(p.x, p.y, 1.5, 4), ty: 'l', c: i % 2 ? '#fff6a8' : '#ff8a5a', r: .05, life: .22, t: t + dl })); } noise(.25, .3); tone(900, .15, 'square', .05, .3); break;
    case 'spring': ground.push({ k: 'spring', x, y, r: R, t, life: 1.3 }); emit(20, i => ({ ...spread(.9), vy: -1.5, ty: i % 3 ? 'g' : 'p', c: i % 3 ? '140,255,150' : '#c8ffc0', r: i % 3 ? .16 : .13, life: rnd(.6, 1.1), gr: 0, t: t + Math.random() * .4 })); tone(660, .25, 'sine', .05, 1.5); tone(990, .3, 'sine', .04, 1.3, .1); break;
    case 'thunder': screenFlash(.22); smoke(x, y - 2.4, 6, .5, '60,64,92'); break;
    case 'mud': ground.push({ k: 'mud', x, y, r: R, t, life: 2.2 }); emit(22, i => ({ ...around(x, y, .5, 3, 1.8), c: i % 2 ? '#7a5532' : '#a07a4a', r: rnd(.07, .15), life: .65, gr: 4 })); noise(.3, .25); tone(140, .3, 'sine', .06, .6); break;
    case 'twin': for (let i = 0; i < 3; i++) fxAll.push({ k: 'wave', x, y, t: t + i * .1, life: .5, r: R, c }); emit(26, i => ({ ...spread(), vy: rnd(-2.2, -.8), ty: 'g', c: i % 3 ? '110,230,255' : '240,255,255', r: rnd(.1, .22), life: rnd(.5, .9), gr: 0 })); [523, 784, 1047, 1568].forEach((f, i) => tone(f, .3, 'sine', .045, 1.02, i * .06)); break;
    case 'rage': for (let i = 0; i < 3; i++) fxAll.push({ k: 'wave', x, y, t: t + i * .13, life: .5, r: R * 1.05, c }); emit(22, i => ({ ...spread(), vy: rnd(-2.6, -1.2), ty: 'g', c: i % 3 ? '255,90,200' : '255,215,245', r: rnd(.1, .22), life: rnd(.5, .9), gr: 0 })); [196, 294, 392].forEach((f, i) => tone(f, .55, 'sawtooth', .035, 1.12, i * .07)); break;
    case 'arrows': ground.push({ k: 'arrows', x, y, r: R, t, life: 1.5 }); smoke(x, y, 5, .3, '190,175,140'); emit(16, () => ({ ...spread(), vy: -1.2, ty: 'q', c: '#cdbb8c', r: .05, life: .4 })); addShake(.2); noise(.35, .25); break;
    case 'freeze': ground.push({ k: 'ice', x, y, r: R, t, life: d.stun }); fxAll.push({ k: 'glow', x, y, t, life: .4, r: R * 1.4, c: '200,245,255' }); emit(22, i => ({ ...around(x, y, 1, 4.2, 1), ty: i % 2 ? 'q' : 'g', c: i % 2 ? '#dff8ff' : '170,235,255', r: i % 2 ? .08 : .2, life: rnd(.4, .8), gr: 2.5 })); tone(1500, .5, 'sine', .05, .45); tone(2200, .25, 'triangle', .03, .6, .04); noise(.2, .12); break;
    case 'rocket': {    // the biggest blast of all: a white flash, three rings, a mushroom of smoke, then sparks raining down
      explode(x, y, R * 1.5, '255,110,40', { burn: 5, chip: '#c8322a' }); fxAll.push({ k: 'pillar', x, y, t, life: .8, r: 2.2, c: '255,140,50' }, { k: 'pillar', x, y, t: t + .05, life: .55, r: 1.1, c: '255,250,210' }, { k: 'rays', x, y, t, life: .9, r: R * 2.4, c: '255,220,120' });
      for (let i = 0; i < 3; i++) fxAll.push({ k: 'wave', x, y, t: t + i * .1, life: .6, r: R * (1.3 + i * .45), c: i % 2 ? '255,240,190' : '255,120,50' }); ground.push({ k: 'scorch', x, y, r: R * 1.05, t, life: 3 }, { k: 'crack', x, y, r: R * 1.1, s: x * 3 + y, t, life: 2.4 });
      for (let i = 0; i < 6; i++) { smoke(x + rnd(-.5, .5), y - i * .5, 2, .45 + i * .05, i < 2 ? '120,80,60' : '74,66,76', i * .05); const p = spread(1.1); firework(p.x, p.y - .4, .8, i, .12 + i * .07); }
      emit(26, i => ({ ...around(x, y - .4, 3, 8, 3.4), ty: i % 3 ? 'g' : 'q', c: i % 3 ? (i % 2 ? '255,200,90' : '255,110,40') : '#c8322a', r: rnd(.09, .24), life: rnd(.7, 1.3), gr: 7 }));
      addShake(.95); addPunch(.07); screenFlash(.42); noise(1.1, .7); noise(.3, .5); tone(46, 1.1, 'sawtooth', .11, .45); tone(92, .5, 'square', .05, .4); break; }
    case 'meteor': explode(x, y, R * 1.15, '255,120,40', { burn: 4 }); emit(14, () => ({ ...spread(.7), vy: rnd(-1.6, -.6), ty: 'g', c: '255,130,40', r: rnd(.15, .3), life: rnd(.4, .7), gr: 0, t: t + rnd(.2, 1.3) })); smoke(x, y, 6, .5, '70,62,70', .2); addShake(.6); screenFlash(.3); noise(.8, .55); tone(62, .7, 'sawtooth', .09, .5); break;
    case 'mirrorcoat': for (let i = 0; i < 9; i++) { const p = spread(.8); fxAll.push({ k: 'slash', x: p.x, y: p.y, a: -.8, r: .8, t: t + i * .04, life: .3, c: i % 2 ? '255,255,255' : '140,225,255' }); } fxAll.push({ k: 'pillar', x, y, t, life: .5, r: R * .8, c: '160,230,255' }); [1320, 1760, 2093].forEach((f, i) => tone(f, .25, 'triangle', .04, 1.02, i * .05)); break;
    case 'recall': screenFlash(.12); fxAll.push({ k: 'pillar', x, y, t, life: 1.1, r: 1.8, c: '120,255,190' }, { k: 'pillar', x, y, t: t + .1, life: .8, r: .8, c: '235,255,245' }, { k: 'rays', x, y: y - .4, t, life: 1, r: 3, c: '150,255,205' }); ground.push({ k: 'crack', x, y, r: 1.6, t, life: 1.8 }); for (let i = 0; i < 5; i++) fxAll.push({ k: 'soul', x: x + rnd(-1, 1), y: y + rnd(-.5, .5), t: t + i * .09, life: 1, r: .5, c: '120,255,190' }); emit(26, () => ({ ...spread(1.3), vy: rnd(-3.2, -1), ty: 'g', c: Math.random() < .5 ? '120,255,190' : '230,255,240', r: rnd(.1, .22), life: rnd(.6, 1.2), gr: 0 })); addShake(.3); [262, 330, 392, 523].forEach((f, i) => tone(f, .7, 'sine', .05, 1.01, i * .09)); break;
    case 'mindtake': fxAll.push({ k: 'wave', x, y, t: t + .1, life: .6, r: R * 1.4, c: '235,150,255' }); tone(240, .7, 'sine', .06, 2.4); break;
    case 'fusion': fxAll.push({ k: 'wave', x, y, t, life: .35, r: R * 1.2, c: '255,220,140' }); break;
    case 'blackhole': addShake(.35); tone(70, 1.6, 'sawtooth', .07, .5); noise(1.6, .25); break;
    case 'flare': screenFlash(.18); fxAll.push({ k: 'glow', x, y: y - 1.2, t, life: .9, r: R * 1.3, c: '255,245,180' }, { k: 'rays', x, y: y - 1.2, t, life: .8, r: R * 1.2, c: '255,240,140' }, { k: 'wave', x, y, t, life: .5, r: R, c: '255,250,200' }); firework(x, y - 1.4, 1.2, 1); emit(22, () => ({ ...spread(), y: y - 1.2 + rnd(-.6, .6), vy: rnd(.3, 1.1), ty: 'g', c: '255,240,150', r: rnd(.1, .22), life: rnd(.8, 1.4), gr: 0 })); tone(1200, .4, 'sine', .05, .5); noise(.25, .25); break;
    case 'bigwind': fxAll.push({ k: 'wave', x, y, t, life: .4, r: R * 1.2, c: '225,252,255' }); noise(1.1, .3); tone(260, 1, 'sine', .05, 2.2); break;
    case 'shower': fxAll.push({ k: 'glow', x, y: y - 1.6, t, life: .5, r: R * 1.2, c: '110,150,210' }, { k: 'wave', x, y, t, life: .4, r: R, c: '140,210,255' }); noise(2.4, .16); tone(210, .5, 'sine', .04, .6); break;
    case 'sunray': screenFlash(.25); fxAll.push({ k: 'pillar', x, y, t, life: .8, r: R * 1.1, c: '255,225,110' }, { k: 'pillar', x, y, t, life: .6, r: R * .5, c: '255,255,225' }, { k: 'rays', x, y, t, life: .8, r: R * 1.7, c: '255,215,90' }, { k: 'wave', x, y, t, life: .45, r: R * 1.2, c: '255,245,180' }); ground.push({ k: 'scorch', x, y, r: R * .8, t, life: 2.4 }, { k: 'rune', x, y, r: R, t, life: 1.1, c: '255,215,90', n: 8 }); emit(20, () => ({ ...spread(), vy: rnd(-3, -1), ty: 'g', c: '255,225,120', r: rnd(.12, .25), life: rnd(.5, .9), gr: 0 })); addShake(.35); noise(.5, .35); [523, 784, 1046].forEach((f, i) => tone(f, .5, 'triangle', .05, .98, i * .04)); break;
    case 'turnwind': for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; fxAll.push({ k: 'slash', x: x + Math.cos(a) * R * .75, y: y + Math.sin(a) * R * .75, a: a + Math.PI / 2, r: .9, t: t + i * .03, life: .35, c: i % 2 ? '200,180,255' : '215,250,255' }); } fxAll.push({ k: 'wave', x, y, t: t + .1, life: .5, r: R * 1.1, c: '200,180,255' }); emit(24, () => { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * R; return { x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: -Math.sin(a) * 5, vy: Math.cos(a) * 5, ty: 's', c: Math.random() < .5 ? '190,170,235' : '220,245,250', r: rnd(.2, .45), life: rnd(.4, .8), gr: 0 }; }); noise(.7, .28); tone(330, .5, 'sine', .05, .5); tone(330, .5, 'sine', .05, 2, .15); break;
    case 'snowball': ground.push({ k: 'ice', x, y, r: R, t, life: 1.6 }); fxAll.push({ k: 'glow', x, y, t, life: .35, r: R * 1.3, c: '230,248,255' }); smoke(x, y, 8, .45, '236,246,255'); emit(24, i => ({ ...around(x, y, 1.5, 5, 1.8), ty: i % 3 ? 'q' : 'g', c: i % 3 ? '#f4fbff' : '190,235,255', r: i % 3 ? rnd(.07, .15) : .2, life: rnd(.4, .8), gr: 6 })); addShake(.22); noise(.3, .3); tone(160, .25, 'triangle', .07, .5); break;
    case 'vines': ground.push({ k: 'crack', x, y, r: R * .8, s: x * 3 + y, t, life: 1.6 }); emit(20, i => ({ ...spread(), vy: rnd(-2.6, -1), ty: i % 2 ? 'q' : 'g', c: i % 2 ? '#6fc84a' : '140,240,100', r: rnd(.07, .15), life: rnd(.5, .9), gr: 3 })); noise(.35, .2); tone(130, .5, 'sawtooth', .04, 1.7); break;
    case 'digbomb': explode(x, y, R * 1.05, '255,140,50', { burn: 3, chip: '#6b4a2a' }); smoke(x, y, 6, .45, '120,95,70'); addShake(.4); noise(.5, .45); tone(70, .5, 'sawtooth', .08, .5); break;
    case 'rollbarrel': smoke(x, y, 5, .3, '200,180,140'); tone(120, .5, 'triangle', .1, .7); noise(.35, .25); break;
    case 'barrel': case 'reinforce': smoke(x, y, 7, .4, '190,165,120'); emit(12, () => ({ ...around(x, y, 1, 3, 1.8), ty: 'q', c: '#8a5a33', r: rnd(.06, .12), life: .6, gr: 5 })); addShake(.22); noise(.25, .3); tone(120, .2, 'triangle', .07, .5); break;
    case 'roll': smoke(x, y, 6, .34, '200,180,140'); tone(95, .5, 'triangle', .12, .6); tone(140, .9, 'triangle', .06, .8, .12); noise(.4, .3); addShake(.2); break;
    case 'quake': addShake(.5); addPunch(.03); ground.push({ k: 'crack', x, y, r: R, s: x * 3 + y, t, life: 3.4 }); smoke(x, y, 8, .45, '180,150,110'); emit(16, () => ({ ...spread(), vy: rnd(-4, -1.8), ty: 'q', c: '#8a6a48', r: rnd(.07, .16), life: .7, gr: 9 })); noise(1.4, .4); tone(48, 1.6, 'sawtooth', .07, .7); break;
    case 'geyser': fxAll.push({ k: 'pillar', x, y, t, life: .8, r: 1.5, c: '255,110,30' }, { k: 'pillar', x, y, t: t + .08, life: .6, r: .8, c: '255,235,150' }); explode(x, y, R * .9, '255,120,40', { burn: 2, chip: '#5a3a30' }); emit(16, i => ({ x: x + rnd(-.4, .4), y, vx: rnd(-2, 2), vy: rnd(-7, -4), ty: i % 3 ? 'g' : 'q', c: i % 3 ? '255,140,40' : '#4a3028', r: rnd(.1, .24), life: rnd(.7, 1.1), gr: 9 })); addShake(.2); noise(.4, .3); tone(70, .5, 'sawtooth', .06, 1.8); break;
    case 'smoke': for (let i = 0; i < 9; i++) { const p = spread(.8); smoke(p.x, p.y, 3, .55, i % 2 ? '120,104,160' : '176,160,214'); } emit(16, i => ({ ...spread(), vy: rnd(-1.4, -.4), ty: 'g', c: i % 2 ? '200,180,255' : '120,100,190', r: rnd(.12, .24), life: rnd(.7, 1.2), gr: 0 })); noise(.5, .3); tone(180, .4, 'sine', .07, .5); break;
    case 'ward': for (let i = 0; i < 2; i++) fxAll.push({ k: 'wave', x, y, t: t + i * .12, life: .5, r: R, c }, { k: 'pillar', x, y, t: t + i * .1, life: .6, r: R * .5, c }); emit(20, i => ({ ...spread(), vy: rnd(-1.8, -.6), ty: 'g', c: i % 3 ? '120,205,255' : '255,232,140', r: rnd(.1, .2), life: rnd(.5, .9), gr: 0 })); [392, 587, 784].forEach((f, i) => tone(f, .4, 'sine', .05, 1.01, i * .08)); break;
    case 'poison': emit(16, i => ({ ...spread(), vy: -.7, ty: i % 2 ? 'g' : 's', c: i % 2 ? '150,255,90' : '90,150,60', r: rnd(.2, .4), life: rnd(.5, .9), gr: 0 })); tone(180, .5, 'sine', .05, .7); noise(.3, .1); break;
    default: emit(18, i => ({ ...around(x, y, .6, 3, .6), ty: 'g', c: i % 2 ? c : '255,245,255', r: rnd(.1, .2), life: .55, gr: 0 })); tone(e.c === 'tornado' ? 240 : 150, .5, 'sine', .06, e.c === 'tornado' ? 2 : .7); noise(.3, .15);
  }
}
// marks on the ground, under everybody's feet
function drawGround(g, f, k, T) {
  if (f.k === 'rune') { rune(g, f.x, f.y, f.r * Math.min(1, .5 + k * 3), f.c, Math.min(1, (1 - k) * 1.6) * .85, T, f.n); return; }
  const a = Math.min(1, (1 - k) * 2.5); g.save(); g.translate(f.x, f.y);
  if (f.k === 'hole') { const q = Math.min(1, k * 8, (1 - k) * 4); g.globalAlpha = 1; g.strokeStyle = INK; g.lineWidth = .07; E(g, 0, 0, f.r * .95 * q, f.r * .62 * q, '#6a4426'); E(g, 0, f.r * .06, f.r * .74 * q, f.r * .46 * q, '#0e080c', false); for (const x of [-.4, 0, .4]) poly(g, [[f.r * (x - .09) * q, f.r * .34 * q], [f.r * x * q, -f.r * .1 * q], [f.r * (x + .09) * q, f.r * .34 * q]], '#e8dcc8', false); }
  if (f.k === 'scorch') { glow(g, 0, 0, f.r * 1.25, '22,14,16', a * .75, f.r * 1.05); if (k < .5) { g.globalCompositeOperation = 'lighter'; glow(g, 0, 0, f.r * .8, '255,90,20', (.5 - k) * 1.1); } }
  else if (f.k === 'crack') { g.globalAlpha = a * .7; g.strokeStyle = '#2a1f1c'; g.lineWidth = .07; g.beginPath(); for (let i = 0; i < 7; i++) { const an = i * .9 + f.s, r = f.r * (.65 + .35 * Math.sin(i * 5 + f.s)); g.moveTo(Math.cos(an) * .12, Math.sin(an) * .1); g.lineTo(Math.cos(an + .22) * r * .5, Math.sin(an + .22) * r * .4); g.lineTo(Math.cos(an - .05) * r, Math.sin(an - .05) * r * .75); } g.stroke(); }
  else if (f.k === 'ice') {
    const p = Math.min(1, k * 12); g.globalAlpha = a * .55; g.fillStyle = '#a9e6fa'; g.beginPath(); for (let i = 0; i <= 18; i++) { const an = i / 18 * TAU, r = f.r * p * (i % 2 ? 1 : .88); i ? g.lineTo(Math.cos(an) * r, Math.sin(an) * r) : g.moveTo(r, 0); } g.fill();
    g.globalAlpha = a * .8; g.strokeStyle = '#f2fdff'; g.lineWidth = .06; for (let i = 0; i < 6; i++) { const an = i / 6 * TAU + .3, r = f.r * p * .85; ln(g, 0, 0, Math.cos(an) * r, Math.sin(an) * r); for (const q of [.45, .7]) for (const sg of [-1, 1]) ln(g, Math.cos(an) * r * q, Math.sin(an) * r * q, Math.cos(an + sg * .22) * r * (q + .18), Math.sin(an + sg * .22) * r * (q + .18)); }
    for (let i = 0; i < 8; i++) { const an = i * .785 + .2, r = f.r * .93, h = .35 + .2 * (i % 3); g.globalAlpha = a * .9; poly(g, [[Math.cos(an) * r - .13, Math.sin(an) * r], [Math.cos(an) * r, Math.sin(an) * r - h * p], [Math.cos(an) * r + .13, Math.sin(an) * r]], '#d9f6ff', false); }
  } else if (f.k === 'spring') { g.globalCompositeOperation = 'lighter'; glow(g, 0, 0, f.r * 1.1, '90,255,120', a * .55); g.strokeStyle = `rgba(190,255,190,${a})`; g.lineWidth = .08; for (let i = 0; i < 2; i++) { const q = (k * 1.6 + i * .5) % 1; g.globalAlpha = (1 - q) * a; g.beginPath(); g.arc(0, 0, f.r * q, 0, TAU); g.stroke(); } }
  else if (f.k === 'mud') { g.globalAlpha = a * .8; g.fillStyle = '#5f4227'; g.beginPath(); for (let i = 0; i <= 36; i++) { const an = i / 36 * TAU, r = f.r * Math.min(1, k * 14) * (.9 + .06 * Math.sin(an * 5) + .04 * Math.sin(an * 3 + 1)); i ? g.lineTo(Math.cos(an) * r, Math.sin(an) * r) : g.moveTo(r, 0); } g.fill(); g.fillStyle = '#86633c'; for (let i = 0; i < 9; i++) { const q = (T * .9 + i * .31) % 1, r = f.r * .25 * (i % 3 + .8); g.globalAlpha = a * (1 - q); g.beginPath(); g.arc(Math.cos(i * 2.4) * r, Math.sin(i * 2.4) * r, .1 + q * .16, 0, TAU); g.fill(); } }
  else if (f.k === 'arrows') { g.globalAlpha = a; for (let i = 0; i < 18; i++) { const an = i * 2.39996, r = f.r * Math.sqrt((i * .618) % 1), ax = Math.cos(an) * r, ay = Math.sin(an) * r; g.strokeStyle = '#3a2416'; g.lineWidth = .06; ln(g, ax, ay, ax + .1, ay - .5); g.strokeStyle = '#e8d8b0'; g.lineWidth = .1; ln(g, ax + .08, ay - .42, ax + .1, ay - .54); } }
  g.restore();
}
// spells that stay: the part under the fighters, then the part that rises above them
function drawZone(g, c, d, T, top) {
  if (c.du && c.du !== d.dur) d = Object.assign({}, d, { dur: c.du });    // a high level makes it last longer
  const q = -c.t / d.dur, a = Math.max(0, Math.min(1, -c.t * 5, (1 - q) * d.dur * 1.6)), R = d.rad * Math.min(1, .4 - c.t * 4); g.save(); g.translate(c.x, c.y);
  const ring = (col, w, r, al = 1) => { g.globalAlpha = a * al; g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke(); };
  if (d.trap) {    // yours show what they are, theirs only their back
    if (top) { g.restore(); return; } const own = !c.team, col = own ? SPC[c.k] : '185,110,255', left = d.dur + c.t, bl = left < 4 ? .55 + .45 * Math.sin(T * 9) : 1, y = Math.sin(T * 2 + c.x) * .03;
    if (own) { g.globalAlpha = a * .13; g.fillStyle = `rgb(${col})`; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill(); g.save(); g.rotate(T * .25); g.setLineDash([.34, .26]); ring(`rgb(${col})`, .06, R, .8 * bl); g.setLineDash([]); g.restore(); }
    glow(g, 0, 0, 1.1, col, a * (.4 + .12 * Math.sin(T * 3))); g.globalAlpha = a * bl * (own ? 1 : .8); g.translate(0, y); g.transform(1, 0, -.12, .74, 0, 0); g.lineWidth = .06; g.strokeStyle = INK; box(g, -.36, -.5, .76, 1.06, .08, '#1a1024', false); box(g, -.38, -.54, .76, 1.06, .08, own ? '#b8641f' : '#4a2288'); box(g, -.31, -.47, .62, .92, .05, own ? '#ffb547' : '#8a44d8', false); g.strokeStyle = own ? '#fff0c0' : '#e6ccff'; g.lineWidth = .05; g.beginPath(); g.ellipse(0, -.01, .22, .3, 0, 0, TAU); g.stroke();
    if (own) drawSprite(g, sprite(c.k, 0, 0, 0), 0, 0, 1, .62); else { g.beginPath(); for (let i = 0; i < 26; i++) { const an = i * .5 - T * 1.2, r = i * .0085; g.lineTo(Math.cos(an) * r, -.01 + Math.sin(an) * r * 1.3); } g.stroke(); }
    g.restore(); return;
  }
  if (d.voidP) {    // a hole in the world: bright arms winding into a black heart
    const z = Math.min(1, q * 3) * (1 + .06 * Math.sin(T * 18)); if (!top) { g.globalAlpha = a * .75; g.fillStyle = '#0c0418'; g.beginPath(); g.arc(0, 0, R * .98, 0, TAU); g.fill(); g.globalCompositeOperation = 'lighter'; glow(g, 0, 0, R * 1.3, '140,60,255', a * .8); g.lineCap = 'round'; for (let i = 0; i < 6; i++) { g.strokeStyle = ['#ff8a4a', '#ff5ac0', '#a86aff', '#6ab8ff', '#ff5ac0', '#c88aff'][i]; g.globalAlpha = a * .85; g.lineWidth = .14; g.beginPath(); for (let j = 0; j < 22; j++) { const r = R * (1 - j / 23), an = -T * 5 + i * TAU / 6 + j * .13; g.lineTo(Math.cos(an) * r, Math.sin(an) * r * .86); } g.stroke(); } g.globalCompositeOperation = 'source-over'; }
    else { g.globalAlpha = a; g.fillStyle = '#05010c'; g.beginPath(); g.ellipse(0, 0, R * .34 * z, R * .3 * z, 0, 0, TAU); g.fill(); g.strokeStyle = '#ffe0ff'; g.lineWidth = .08; g.stroke(); for (let i = 0; i < 12; i++) { const p = (T * 1.2 + i * .37) % 1, r = R * (1.1 - p), an = i * 2.4 - p * 4; g.globalAlpha = a * p; g.fillStyle = i % 2 ? '#ffd0a0' : '#e0b0ff'; g.save(); g.translate(Math.cos(an) * r, Math.sin(an) * r * .86); g.rotate(an + T * 6); g.fillRect(-.09, -.05, .18, .1); g.restore(); } }
    g.restore(); return;
  }
  if (d.judge) {
    if (!top) { g.globalAlpha = a * .2; g.fillStyle = '#2a2c5a'; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill(); ring('#ffe95a', .1, R, .9); g.rotate(T * .8); g.setLineDash([.4, .3]); ring('#fffbe0', .06, R * .86, .9); g.setLineDash([]); g.globalAlpha = a * .7; g.strokeStyle = '#ffe95a'; g.lineWidth = .07; g.beginPath(); for (let i = 0; i <= 3; i++) { const an = i * TAU / 3; i ? g.lineTo(Math.cos(an) * R * .84, Math.sin(an) * R * .84) : g.moveTo(R * .84, 0); } g.stroke(); }
    else for (let i = 0; i < 7; i++) { const x = Math.cos(i * 2.4 + T * .3) * R * .7, y = -3 + Math.sin(i * 1.7) * .3; glow(g, x, y, 1.2, i % 2 ? '60,64,112' : '96,102,160', a * .75, .7); }
    g.restore(); return;
  }
  if (d.surge) {    // a tall wave with a white crest runs over the ground
    const bk = c.team ? -1 : 1, al = Math.min(1, -c.t * 8, (d.dur + c.t) * 5); if (al > 0) { if (!top) { for (let i = 0; i < 5; i++) glow(g, 0, bk * (.4 + i * .45), R * (1.05 - i * .08), '60,180,240', al * (.5 - i * .09), .6); } else { g.globalAlpha = al; const w = d.rad, y = c.team ? .15 : 0; g.lineWidth = .06; g.strokeStyle = '#0c3a66'; g.beginPath(); g.moveTo(-w, y + .4); for (let i = 0; i <= 12; i++) g.lineTo(-w + i * w / 6, y - .55 - Math.sin(i / 12 * Math.PI) * .35 - Math.sin(T * 11 + i * 1.3) * .1); g.lineTo(w, y + .4); g.closePath(); g.fillStyle = '#2f9fe0'; g.fill(); g.stroke(); g.strokeStyle = '#ffffff'; g.lineWidth = .2; g.lineCap = 'round'; g.beginPath(); for (let i = 0; i <= 12; i++) { const X = -w + i * w / 6, Y = y - .55 - Math.sin(i / 12 * Math.PI) * .35 - Math.sin(T * 11 + i * 1.3) * .1; i ? g.lineTo(X, Y) : g.moveTo(X, Y); } g.stroke(); g.fillStyle = '#eafaff'; for (let i = 0; i < 10; i++) { const p = (T * 2.2 + i * .37) % 1; g.globalAlpha = al * (1 - p); g.beginPath(); g.arc(-w + ((i * .618) % 1) * 2 * w, y - .8 - p * .9, .09, 0, TAU); g.fill(); } } }
    g.restore(); return;
  }
  if (d.sweep) {    // a wall of wind: curling white streaks with leaves and dust, tearing the smoke along
    const bk = c.team ? -1 : 1, al = Math.min(1, -c.t * 8, (d.dur + c.t) * 5); if (al > 0) { if (!top) { for (let i = 0; i < 5; i++) glow(g, 0, bk * (.2 + i * .5), d.rad * (1.1 - i * .08), '205,245,255', al * (.42 - i * .07), .7); }
      else { g.lineCap = 'round'; for (let i = 0; i < 11; i++) { const x = ((i * .618) % 1 * 2 - 1) * d.rad, p = (T * 2.2 + i * .37) % 1, y = bk * (1.5 - p * 2.3), h = .55 + (i % 3) * .2; g.globalAlpha = al * Math.sin(p * Math.PI); for (const [w, q] of [[.17, 'rgba(70,130,160,.5)'], [.09, '#f4feff']]) { g.strokeStyle = q; g.lineWidth = w; g.beginPath(); g.moveTo(x, y + bk * h); g.quadraticCurveTo(x + .12, y + bk * h * .3, x, y); g.arc(x + (i % 2 ? .16 : -.16), y, .16, i % 2 ? Math.PI : 0, i % 2 ? Math.PI * 2.4 : -Math.PI * 1.4, !(i % 2)); g.stroke(); } } for (let i = 0; i < 7; i++) { const p = (T * 1.7 + i * .29) % 1; g.globalAlpha = al * (1 - p); g.save(); g.translate(((i * .43) % 1 * 2 - 1) * d.rad * .9, bk * (1.6 - p * 2.6) - Math.sin(p * 6 + i) * .3); g.rotate(T * 8 + i); g.fillStyle = i % 2 ? '#8fdc5a' : '#ffd05a'; g.fillRect(-.12, -.05, .24, .1); g.restore(); } } }
    g.restore(); return;
  }
  if (d.dry) {    // rain: a dark cloud above, streaks falling, rings on the wet ground
    if (!top) { g.globalAlpha = a * .3; g.fillStyle = '#2a5a8a'; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill(); ring('#8fd8ff', .09, R, .85); for (let i = 0; i < 9; i++) { const p = (T * 1.5 + i * .383) % 1, an = i * 2.39996, r = R * .85 * Math.sqrt((i * .618) % 1); g.globalAlpha = a * (1 - p) * .9; g.strokeStyle = '#d8f4ff'; g.lineWidth = .05; g.beginPath(); g.ellipse(Math.cos(an) * r, Math.sin(an) * r, .08 + p * .35, .04 + p * .17, 0, 0, TAU); g.stroke(); } }
    else { g.lineCap = 'round'; for (let i = 0; i < 26; i++) { const p = (T * 2.6 + i * .383) % 1, an = i * 2.39996, r = R * .92 * Math.sqrt((i * .618) % 1), x = Math.cos(an) * r + (1 - p) * .5, y = Math.sin(an) * r - (1 - p) * 3.4; g.globalAlpha = a * .85; g.strokeStyle = i % 3 ? '#8fdcff' : '#ffffff'; g.lineWidth = .06; ln(g, x, y, x + .07, y - .45); } for (let i = 0; i < 7; i++) { const x = Math.cos(i * 2.4 + T * .25) * R * .65, y = -3.5 + Math.sin(i * 1.7) * .3; glow(g, x + .5, y, 1.3, i % 2 ? '70,90,130' : '120,140,180', a * .7, .7); } }
    g.restore(); return;
  }
  if (d.rollAir) {    // the fire dragon sweeps low over the lane, its breath burning the strip below
    const bk = c.team ? -1 : 1, al = Math.min(1, -c.t * 6, (d.dur + c.t) * 5); if (al > 0) { if (!top) { const n = Math.min(9, -c.t * d.roll); g.globalCompositeOperation = 'lighter'; for (let i = 0; i < n * 2; i++) glow(g, Math.sin(i * 2.4) * d.rad * .5, bk * i * .5, d.rad * (.95 - i * .03), i % 2 ? '255,90,20' : '255,170,50', al * (.8 - i * .042), .8); g.globalCompositeOperation = 'source-over'; glow(g, .3, .9, 1.7, '10,8,14', al * .5, .9); }
      else { g.globalAlpha = al; for (let i = 0; i < 9; i++) { const x = ((i * .618) % 1 * 2 - 1) * d.rad * .9, y = bk * (.4 + (i % 4) * .75), h = .5 + .35 * Math.sin(T * 14 + i * 2); poly(g, [[x - .2, y + .15], [x - .08, y - h * .7], [x, y - h * .3], [x + .08, y - h * 1.2], [x + .2, y + .15]], i % 2 ? '#ff7a1e' : '#ffb52e', false); } g.save(); g.translate(0, -1.5); g.rotate(bk * -Math.PI / 2); g.scale(2.6, 2.6); drakeTop(g, T, '#e8402a', '#b8241e', '#ffb03a'); g.restore(); g.globalCompositeOperation = 'lighter'; glow(g, 0, -1.5 - bk * 2, 1.1, '255,190,80', al * .9); g.globalCompositeOperation = 'source-over'; } }
    g.restore(); return;
  }
  if (d.tail) {    // a barrel with somebody inside
    const bk = c.team ? -1 : 1, al = Math.min(1, -c.t * 8, (d.dur + c.t) * 9); if (top && al > 0) { g.globalAlpha = al; glow(g, 0, .4, d.rad * 1.1, '10,8,14', .5, .45); for (let i = 0; i < 8; i++) { const p = (T * 2.8 + i * .37) % 1; glow(g, ((i * .618) % 1 * 2 - 1) * d.rad, bk * (.3 + p * 1.4), .18 + p * .3, '206,186,146', al * (1 - p) * .55); } g.save(); g.lineWidth = .06; g.strokeStyle = INK; g.lineJoin = 'round'; g.translate(0, -.12 - Math.abs(Math.sin(T * 17)) * .07); rollBarrel(g, d.rad * .92, .42, -c.t * 13 * bk); g.restore(); }
    g.restore(); return;
  }
  if (d.roll) {    // the rolling drum, dust flying off behind it
    const bk = c.team ? -1 : 1, al = Math.min(1, -c.t * 8, (d.dur + c.t) * 6); if (top && al > 0) {
      g.globalAlpha = al; glow(g, 0, .45, d.rad * 1.15, '10,8,14', .55, .5); for (let i = 0; i < 12; i++) { const p = (T * 2.6 + i * .37) % 1; glow(g, ((i * .618) % 1 * 2 - 1) * d.rad, bk * (.3 + p * 1.7), .2 + p * .34, '206,186,146', al * (1 - p) * .55); }
      g.save(); g.lineWidth = .06; g.strokeStyle = INK; g.lineJoin = 'round'; g.translate(0, -.14 + Math.abs(Math.sin(T * 17)) * -.06); drumFig(g, d.rad * .88, .46, -c.t * 2.1 * bk); g.restore();
    }
  } else if (d.hasteT) {
    if (!top) {
      const beat = .5 + .5 * Math.sin(T * 9); g.globalAlpha = a * .34; g.fillStyle = '#ff3fb4'; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill();
      g.globalCompositeOperation = 'lighter'; glow(g, 0, 0, R * 1.25, '255,60,180', a * (.5 + .2 * beat)); for (let i = 0; i < 3; i++) { const p = (T * 1.1 + i / 3) % 1; ring('#ff9ae0', .12 * (1 - p) + .03, R * p, (1 - p) * .8); }
      g.globalCompositeOperation = 'source-over'; ring('#ffd0f1', .12, R, .95); g.rotate(T * 1.4); g.setLineDash([.5, .35]); ring('#ff6ccb', .1, R * .86, .9); g.setLineDash([]);
    } else {    // quick arrows shoot up all over the zone
      g.strokeStyle = '#ffe3f7'; g.lineWidth = .09; g.lineCap = 'round'; for (let i = 0; i < 12; i++) { const p = (T * 1.7 + i * .383) % 1, an = i * 2.39996, r = R * .9 * Math.sqrt((i * .618) % 1), x = Math.cos(an) * r, y = Math.sin(an) * r - p * 1.3; g.globalAlpha = a * Math.sin(p * Math.PI) * .95; g.beginPath(); g.moveTo(x - .13, y + .1); g.lineTo(x, y - .04); g.lineTo(x + .13, y + .1); g.moveTo(x - .13, y + .28); g.lineTo(x, y + .14); g.lineTo(x + .13, y + .28); g.stroke(); }
    }
  } else if (d.veil) {    // violet smoke rolls over the ground, thin enough on top to see who fights inside
    if (!top) { g.globalAlpha = a * .42; g.fillStyle = '#4a3b70'; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill(); for (let i = 0; i < 9; i++) { const an = T * .45 * (i % 2 ? 1 : -1) + i * .7, r = R * (.35 + (i % 3) * .24); glow(g, Math.cos(an) * r, Math.sin(an) * r, R * .55, i % 2 ? '150,128,205' : '98,80,150', a * .5); } ring('#cbb6ff', .09, R, .75); g.rotate(-T * .5); g.setLineDash([.3, .45]); ring('#f0e6ff', .06, R * .9, .8); g.setLineDash([]); }
    else for (let i = 0; i < 13; i++) { const p = (T * .32 + i * .383) % 1, an = i * 2.39996 + T * .3, r = R * .95 * Math.sqrt((i * .618) % 1); glow(g, Math.cos(an) * r, Math.sin(an) * r - p * 1.1, .7 + p * .75, i % 3 ? '178,160,220' : '232,222,255', a * Math.sin(p * Math.PI) * .42); }
  } else if (d.gnd) {    // the ground heaves and stones jump
    if (!top) { g.globalAlpha = a * .32; g.fillStyle = '#4a3018'; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill(); for (let i = 0; i < 3; i++) { const p = (T * 1.6 + i / 3) % 1; ring('#e8c088', .16 * (1 - p) + .03, R * p, (1 - p) * .85); } ring('#ffdca0', .09, R, .8); if (!CALM && shake < .08) addShake(.05); }
    else for (let i = 0; i < 14; i++) { const p = (T * 2 + i * .383) % 1, an = i * 2.39996, r = R * .92 * Math.sqrt((i * .618) % 1), h = Math.sin(p * Math.PI) * (.5 + i % 3 * .2); g.globalAlpha = a; g.fillStyle = i % 2 ? '#8a6a48' : '#b99a70'; g.beginPath(); g.arc(Math.cos(an) * r, Math.sin(an) * r - h, .09 + (i % 3) * .035, 0, TAU); g.fill(); }
  } else if (d.pull) {
    if (!top) { glow(g, 0, 0, R * 1.1, '70,86,110', a * .55); for (let i = 0; i < 4; i++) { g.globalAlpha = a * .6; g.strokeStyle = '#dcebff'; g.lineWidth = .09; g.beginPath(); for (let s2 = 0; s2 < 4; s2 += .2) { const r = R * (1 - s2 / 4), an = s2 * 1.5 - T * 8 + i * TAU / 4, x = Math.cos(an) * r, y = Math.sin(an) * r * .75; s2 ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); } }
    else { for (let i = 0; i < 9; i++) { const h = i / 8, w = .3 + h * 1.15, sx = Math.sin(T * 5 + h * 4) * .22 * h; g.globalAlpha = a * (.62 - h * .25); g.fillStyle = i % 2 ? '#c9dcf2' : '#93a9c6'; g.beginPath(); g.ellipse(sx, .2 - h * 3, w, w * .3, 0, 0, TAU); g.fill(); g.strokeStyle = '#f5faff'; g.lineWidth = .06; g.beginPath(); g.ellipse(sx, .2 - h * 3, w, w * .3, 0, T * 14 + i, T * 14 + i + 2.2); g.stroke(); }
      g.fillStyle = '#6b5a3a'; for (let i = 0; i < 8; i++) { const p = (T * .8 + i / 8) % 1, an = T * 9 + i * 1.9, w = .5 + p * 1.2; g.globalAlpha = a * (1 - p); g.fillRect(Math.cos(an) * w, .1 - p * 2.8 + Math.sin(an) * .25, .14, .14); } }
  } else {
    const [c1, c2, c3] = d.zone === 'imp' ? ['150,20,60', '255,80,110', '#ffb0a0'] : d.zone ? ['70,30,120', '170,100,255', '#e2c8ff'] : ['50,130,40', '140,240,80', '#dcffb0'];
    if (!top) {
      g.globalAlpha = a * .3; g.fillStyle = `rgb(${c1})`; g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill(); for (let i = 0; i < 6; i++) { const an = T * .5 * (i % 2 ? 1 : -1) + i * 1.05, r = R * .5; glow(g, Math.cos(an) * r, Math.sin(an) * r, R * .62, c2, a * .34); }
      ring(`rgba(${c2},.95)`, .1, R, .7 + .3 * Math.sin(T * 5));
      if (d.zone) { g.rotate(T * .6); g.globalAlpha = a * .75; g.strokeStyle = c3; g.lineWidth = .06; g.beginPath(); for (let i = 0; i <= 5; i++) { const an = i * 2 * TAU / 5; i ? g.lineTo(Math.cos(an) * R * .82, Math.sin(an) * R * .82) : g.moveTo(R * .82, 0); } g.stroke(); ring(c3, .05, R * .82, .75); }
    } else for (let i = 0; i < 12; i++) { const p = (T * .75 + i * .37) % 1, an = i * 2.4, r = R * .3 * (i % 3 + .6), x = Math.cos(an) * r + Math.sin(T * 3 + i) * .08, y = Math.sin(an) * r - p * 1.2; g.globalAlpha = a * (1 - p); if (d.zone) { g.fillStyle = c3; g.beginPath(); g.arc(x, y, .09 * (1 - p * .5), 0, TAU); g.fill(); } else { g.strokeStyle = c3; g.lineWidth = .05; g.beginPath(); g.arc(x, y, .08 + p * .12, 0, TAU); g.stroke(); } }
  }
  g.restore();
}
function fx(e) { addFx(e); if (S && conn && role === 'host') S.fxOut.push(e); }
/* ------------------------------------------------------------------ emotes
   A little living lantern in the colour of whoever sends it, drawn live so it can move. */
const ROCOL = { medic: '130,240,130', shadow: '190,130,255', beast: '255,170,70', horde: '255,225,110', necro: '180,255,190', archer: '130,220,255', guard: '150,205,255', vanguard: '255,150,60', thief: '255,120,200', titan: '255,120,200' };
const EMOS = ['haha', 'tease', 'cool', 'gg', 'love', 'proud', 'angry', 'cry', 'wow', 'scared', 'sleep', 'help'];
const CHATS = [
  ['haha', 'Gà thế!', 'Too easy!'], ['tease', 'Có thế thôi à?', 'Is that all?'], ['proud', 'Run chưa?', 'Scared yet?'], ['tease', 'Cay chưa?', 'Salty yet?'],
  ['haha', 'Nhà sắp sập kìa!', 'Your castle is falling!'], ['cool', 'Về luyện thêm đi!', 'Go and practise!'], ['angry', 'Đỡ chiêu này!', 'Take this!'], ['tease', 'Ăn may thôi nhé!', 'Just lucky!'],
  ['sleep', 'Chậm quá, buồn ngủ!', 'So slow, I am sleepy!'], ['gg', 'Đánh hay đấy!', 'Well played!'], ['help', 'Cứu tôi với!', 'Help me!'], ['proud', 'Cùng đẩy nào!', 'Push together!'],
  // 12: it puts out one of your lanterns
  ['haha', 'Tắt đèn rồi, đi ngủ thôi!', 'Lights out, go to bed!'], ['tease', 'Thêm một đèn nữa nhé?', 'One more lantern, please?'], ['cool', 'Dễ như ăn kẹo!', 'Easy as candy!'], ['proud', 'Đèn đẹp đấy, giờ là của tôi!', 'Nice lantern. Mine now!'],
  // 16: it loses one
  ['angry', 'Chờ đấy, tôi đòi lại ngay!', 'Wait, I will get it back!'], ['cry', 'Á, đèn của tôi!', 'Ah, my lantern!'], ['tease', 'Nhường bạn một đèn cho vui!', 'I let you have that one!'], ['angry', 'Ăn may thôi, đừng vội mừng!', 'Pure luck, no party yet!'],
  // 20: ahead, or just bored
  ['sleep', 'Ngủ quên rồi à?', 'Did you fall asleep?'], ['haha', 'Bài đẹp mà đánh chán thế?', 'Nice cards, boring play!'], ['cool', 'Tôi còn chưa đánh hết sức đâu!', 'I am not even trying yet!'], ['tease', 'Chỉ có vậy mà đòi qua ải?', 'And you want to pass this?'], ['proud', 'Đầu hàng đi cho nhanh!', 'Just give up already!'], ['haha', 'Gọi thêm người tới cứu đi!', 'Better call for help!'],
  // 26: behind
  ['angry', 'Chưa xong đâu nhé!', 'This is not over!'], ['tease', 'Tôi giả vờ thua thôi!', 'I only pretend to lose!'], ['cool', 'Cứ cười đi, lát nữa khóc!', 'Laugh now, cry later!'],
  // 29: its boss walks in
  ['proud', 'Ông lớn của tôi tới rồi!', 'My big friend is here!'], ['haha', 'Chạy đi còn kịp!', 'Run while you can!'],
  // 31: your expensive unit fell
  ['haha', 'Đắt thế mà chết nhanh nhỉ!', 'So pricey, so dead!'], ['tease', 'Con to thế mà yếu xìu!', 'Big body, no muscle!'], ['gg', 'Cảm ơn đã nộp mạng!', 'Thanks for the free kill!'],
  // 34: it answers you
  ['tease', 'Gáy sớm thế?', 'Bragging already?'], ['cool', 'Nói ít thôi, đánh đi!', 'Less talk, more fight!'], ['proud', 'Để xem ai cười sau cùng!', 'We will see who laughs last!'], ['haha', 'Mạnh miệng thế!', 'Big words!'],
  // 38: the end
  ['cry', 'Trận sau biết tay tôi!', 'I will get you next time!'], ['angry', 'Không tính, đánh lại!', 'Does not count, again!'], ['haha', 'Về luyện thêm đi nhé!', 'Go and train some more!'], ['proud', 'Thắng dễ quá, chán ghê!', 'Too easy, how boring!']];
const CQ = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i), chatTx = c => CHATS[c][LANG === 'vi' ? 1 : 2];
let emos = [], emoMute = false; try { emoMute = localStorage.getItem('ll-emute') === '1'; } catch (e) {}
function heart(g, x, y, r, c) { g.beginPath(); g.moveTo(x, y + r); g.bezierCurveTo(x - r * 1.7, y - r * .1, x - r * .9, y - r * 1.3, x, y - r * .4); g.bezierCurveTo(x + r * .9, y - r * 1.3, x + r * 1.7, y - r * .1, x, y + r); g.fillStyle = c; g.fill(); g.stroke(); }
function emoFig(g, id, o, T) {
  const P = PAL[o], S1 = Math.sin, D = '#2a1020', W1 = '#ffffff', base = id === 'angry' ? '#ff5a3c' : id === 'scared' ? '#a9c8ff' : P.a;
  const M = { haha: [0, -Math.abs(S1(T * 11)) * .13, .13 * S1(T * 15)], tease: [0, 0, .16 * S1(T * 8)], cool: [0, 0, -.06 + .03 * S1(T * 3)], gg: [0, -Math.abs(S1(T * 7)) * .07, 0], love: [0, -.04 * S1(T * 5), .09 * S1(T * 4)], proud: [0, -.05 - .04 * S1(T * 4), -.05], angry: [.035 * S1(T * 55), .02 * S1(T * 47), 0], cry: [.02 * S1(T * 20), .03, 0], wow: [0, -Math.abs(S1(T * 6)) * .08, 0], scared: [.045 * S1(T * 48), .02, 0], sleep: [0, .03 * S1(T * 2), .12 * S1(T * 1.4)], help: [0, -Math.abs(S1(T * 9)) * .12, .07 * S1(T * 12)] }[id];
  g.save(); g.lineJoin = g.lineCap = 'round'; g.lineWidth = .07; g.strokeStyle = INK; g.translate(M[0], M[1]); g.rotate(M[2]);
  const hand = (x, y, r = .15) => E(g, x, y, r, r, P.c), br = id === 'sleep' ? .03 * S1(T * 2) : id === 'haha' ? .03 * S1(T * 22) : 0;
  // behind the body: steam, rays, hearts
  if (id === 'angry') for (const q of [-1, 1]) for (let i = 0; i < 3; i++) { const p = (T * 1.8 + i / 3) % 1; g.globalAlpha = 1 - p; E(g, q * (.7 + p * .45), -.35 - p * .3, .08 + p * .13, .08 + p * .12, '#f4ecec', false); g.globalAlpha = 1; }
  if (id === 'proud') { g.save(); g.rotate(T * .7); g.fillStyle = 'rgba(255,205,70,.6)'; for (let i = 0; i < 8; i++) { g.rotate(TAU / 8); g.beginPath(); g.moveTo(-.02, 0); g.lineTo(-.14, -1.05); g.lineTo(.14, -1.05); g.fill(); } g.restore(); }
  if (id === 'tease') for (const q of [-1, 1]) { g.save(); g.translate(q * .74, -.22); g.rotate(q * (.5 + .4 * S1(T * 14))); for (let i = -1; i < 2; i++) box(g, i * .09 - .04, -.28, .08, .24, .04, P.c); g.restore(); hand(q * .72, -.2, .12); }
  // the lantern: tassel, paper belly with ribs, two wooden caps
  g.strokeStyle = P.b; g.lineWidth = .08; g.beginPath(); g.moveTo(0, .66); g.quadraticCurveTo(.06 * S1(T * 5), .8, .1 * S1(T * 5), .95); g.stroke(); g.strokeStyle = INK; g.lineWidth = .07;
  g.beginPath(); g.arc(0, -.84, .11, 0, TAU); g.stroke(); E(g, 0, 0, .76 + br, .66 - br, base);
  g.globalAlpha = .22; g.lineWidth = .04; for (const r of [.5, .2]) { g.beginPath(); g.ellipse(0, 0, r, .66 - br, 0, 0, TAU); g.stroke(); } g.globalAlpha = .4; E(g, -.36, -.3, .16, .1, W1, false, -.6); g.globalAlpha = 1; g.lineWidth = .07;
  box(g, -.32, -.78, .64, .17, .05, WOOD); box(g, -.26, .57, .52, .14, .05, WOOD);
  const cheeks = a => { g.globalAlpha = a; for (const q of [-1, 1]) E(g, q * .5, .12, .1, .065, '#ff5a7a', false); g.globalAlpha = 1; };
  const eye = (x, y, r, p, dx = 0, dy = 0) => { E(g, x, y, r, r * 1.2, W1); E(g, x + dx, y + dy, p, p * 1.15, D, false); E(g, x + dx - p * .35, y + dy - p * .4, p * .3, p * .3, W1, false); };
  const arc = (x, y, r, up) => { g.beginPath(); g.arc(x, y, r, up ? Math.PI * 1.1 : Math.PI * .1, up ? Math.PI * 1.9 : Math.PI * .9); g.stroke(); };
  const maw = (w, h, y = .06) => { g.beginPath(); g.moveTo(-w, y); g.quadraticCurveTo(0, y - .05, w, y); g.bezierCurveTo(w * .95, y + h * 1.25, -w * .95, y + h * 1.25, -w, y); g.closePath(); g.fillStyle = '#6a1226'; g.fill(); g.save(); g.clip(); E(g, 0, y + h * .95, w * .6, h * .35, '#ff7a92', false); g.fillStyle = W1; g.fillRect(-w, y - .06, w * 2, .12); g.restore(); g.stroke(); };
  const drop = (x, y, r, c = '#5cc4ff') => { g.lineWidth = .04; g.beginPath(); g.moveTo(x, y - r * 1.7); g.quadraticCurveTo(x + r * 1.2, y, x, y + r * .8); g.quadraticCurveTo(x - r * 1.2, y, x, y - r * 1.7); g.fillStyle = c; g.fill(); g.stroke(); g.lineWidth = .07; };
  switch (id) {
    case 'haha': cheeks(.6); for (const q of [-1, 1]) { g.beginPath(); g.moveTo(q * .4, -.28); g.lineTo(q * .17, -.17); g.lineTo(q * .4, -.06); g.stroke(); } maw(.36, .34 + .1 * Math.abs(S1(T * 15)));
      for (const q of [-1, 1]) for (let i = 0; i < 2; i++) { const p = (T * 1.6 + i / 2) % 1; g.globalAlpha = 1 - p * p; drop(q * (.55 + p * .5), -.2 - Math.sin(p * 3) * .35 + p * .5, .08); g.globalAlpha = 1; } hand(-.16 + .05 * S1(T * 15), .5); break;
    case 'tease': cheeks(.6); eye(-.25, -.14, .14, .08, .03, .02); g.beginPath(); g.moveTo(.4, -.25); g.lineTo(.16, -.14); g.lineTo(.4, -.05); g.stroke(); arc(0, .02, .3, false); g.beginPath(); g.moveTo(-.12, .28); g.lineTo(-.12, .46 + .04 * S1(T * 14)); g.arc(0, .46 + .04 * S1(T * 14), .12, Math.PI, 0, true); g.lineTo(.12, .28); g.closePath(); g.fillStyle = '#ff6a8a'; g.fill(); g.stroke(); ln(g, 0, .3, 0, .44); break;
    case 'cool': box(g, -.5, -.28, .44, .27, .09, '#15131f'); box(g, .06, -.28, .44, .27, .09, '#15131f'); ln(g, -.08, -.2, .08, -.2); { const p = (T * .6) % 1; g.save(); g.beginPath(); g.rect(-.48, -.26, .4, .23); g.rect(.08, -.26, .4, .23); g.clip(); g.strokeStyle = 'rgba(255,255,255,.75)'; ln(g, -.9 + p * 2.2, 0, -.7 + p * 2.2, -.3); g.restore(); }
      g.beginPath(); g.moveTo(-.16, .22); g.quadraticCurveTo(.1, .34, .28, .12); g.stroke(); { const y = .2 - .06 * Math.abs(S1(T * 4)); box(g, .66, y - .34, .13, .3, .06, P.c); box(g, .56, y - .1, .34, .28, .09, P.c); ln(g, .64, y, .82, y); ln(g, .64, y + .08, .82, y + .08); } break;
    case 'gg': cheeks(.6); arc(-.27, -.08, .12, true); arc(.27, -.08, .12, true); maw(.22, .2, .08); { const q = Math.abs(S1(T * 7)), x = .06 + q * .3; hand(-x, .5, .17); hand(x, .5, .17); if (q < .35) { g.strokeStyle = '#fff3a0'; for (const a of [-2.5, -1.57, -.64]) ln(g, Math.cos(a) * .28, .5 + Math.sin(a) * .28, Math.cos(a) * .45, .5 + Math.sin(a) * .45); g.strokeStyle = INK; } } break;
    case 'love': cheeks(.8); { const r = .15 + .025 * S1(T * 9); heart(g, -.27, -.13, r, '#ff3f6e'); heart(g, .27, -.13, r, '#ff3f6e'); } maw(.2, .2, .13); g.lineWidth = .045; for (let i = 0; i < 4; i++) { const p = (T * .7 + i / 4) % 1; g.globalAlpha = Math.min(1, (1 - p) * 2); heart(g, (i % 2 ? .75 : -.75) + .12 * S1(T * 3 + i), .3 - p * 1.2, .1 + .05 * p, i % 3 ? '#ff6a90' : '#ffa6c8'); } g.globalAlpha = 1; break;
    case 'proud': poly(g, [[-.36, -.7], [-.4, -1.08], [-.18, -.9], [0, -1.16], [.18, -.9], [.4, -1.08], [.36, -.7]], GOLD); E(g, 0, -.82, .06, .06, '#ff4a6a'); arc(-.27, -.05, .12, true); arc(.27, -.05, .12, true); g.beginPath(); g.moveTo(-.2, .18); g.quadraticCurveTo(0, .38, .2, .18); g.stroke(); cheeks(.5); hand(-.62, .38); hand(.62, .38); break;
    case 'angry': for (const q of [-1, 1]) { eye(q * .25, -.06, .13, .07, -q * .03, .02); g.lineWidth = .11; ln(g, q * .44, -.36, q * .1, -.18); g.lineWidth = .07; } box(g, -.28, .17, .56, .2, .06, W1); g.lineWidth = .04; for (let i = 1; i < 5; i++) ln(g, -.28 + i * .112, .18, -.28 + i * .112, .36); ln(g, -.27, .27, .27, .27); g.lineWidth = .07; g.strokeStyle = '#a3122a'; { const z = 1 + .2 * S1(T * 12); for (const a of [0, 1, 2, 3]) { g.save(); g.translate(.46, -.46); g.rotate(a * Math.PI / 2); g.scale(z, z); g.beginPath(); g.moveTo(.04, .13); g.quadraticCurveTo(.04, .04, .13, .04); g.stroke(); g.restore(); } } g.strokeStyle = INK; break;
    case 'cry': for (const q of [-1, 1]) { g.fillStyle = '#6fd0ff'; g.globalAlpha = .9; g.beginPath(); g.moveTo(q * .34, -.08); for (let i = 0; i <= 6; i++) g.lineTo(q * (.36 + .07 * i / 6) + .02 * S1(T * 18 + i), -.08 + i * .11); for (let i = 6; i >= 0; i--) g.lineTo(q * (.2 + .06 * i / 6) + .02 * S1(T * 18 + i), -.08 + i * .11); g.fill(); g.globalAlpha = 1; arc(q * .27, -.06, .12, true); g.lineWidth = .06; ln(g, q * .42, -.22, q * .16, -.34); g.lineWidth = .07; }
      g.beginPath(); g.ellipse(0, .27, .16, .13 + .03 * S1(T * 14), 0, 0, TAU); g.fillStyle = '#6a1226'; g.fill(); g.stroke(); for (let i = 0; i < 3; i++) { const p = (T * 1.3 + i / 3) % 1; g.globalAlpha = 1 - p; drop((i - 1) * .75, .55 + p * .4, .07); g.globalAlpha = 1; } break;
    case 'wow': eye(-.26, -.14, .19, .05); eye(.26, -.14, .19, .05); E(g, 0, .3, .13, .18, '#6a1226'); for (const q of [-1, 1]) hand(q * .6, .22, .16); g.strokeStyle = '#fff3a0'; g.lineWidth = .08; for (const a of [-2.3, -1.9, -1.24, -.84]) { const r = .98 + .08 * S1(T * 12); ln(g, Math.cos(a) * r, Math.sin(a) * r, Math.cos(a) * (r + .18), Math.sin(a) * (r + .18)); } g.strokeStyle = INK; break;
    case 'scared': eye(-.25, -.12, .16, .045, .02 * S1(T * 30)); eye(.25, -.12, .16, .045, .02 * S1(T * 30)); g.beginPath(); for (let i = 0; i <= 8; i++) { const x = -.26 + i * .065, y = .24 + (i % 2 ? .05 : -.04); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.globalAlpha = .3; g.strokeStyle = '#2d4aa0'; for (let i = -2; i < 3; i++) ln(g, i * .15, -.56, i * .15, -.4); g.globalAlpha = 1; g.strokeStyle = INK; hand(-.2, .48, .13); hand(.2, .48, .13); for (const q of [-1, 1]) { const p = (T * 1.4 + (q > 0 ? .5 : 0)) % 1; g.globalAlpha = 1 - p; drop(q * .78, -.3 + p * .5, .08); g.globalAlpha = 1; } break;
    case 'sleep': arc(-.27, -.12, .12, false); arc(.27, -.12, .12, false); E(g, .02, .22, .07, .07 + .02 * S1(T * 2), '#6a1226'); { const r = .12 + .09 * (1 + S1(T * 2)); g.globalAlpha = .75; E(g, .16 + r * .6, .2 - r * .2, r, r, '#bfe9ff'); g.globalAlpha = 1; } g.textAlign = 'center'; g.textBaseline = 'middle'; for (let i = 0; i < 3; i++) { const p = (T * .45 + i / 3) % 1; g.globalAlpha = Math.sin(p * Math.PI); g.font = `900 ${(.22 + p * .2).toFixed(2)}px "Baloo 2", system-ui`; g.lineWidth = .06; g.strokeText('Z', .5 + p * .4, -.45 - p * .5); g.fillStyle = W1; g.fillText('Z', .5 + p * .4, -.45 - p * .5); } g.globalAlpha = 1; break;
    case 'help': eye(-.26, -.16, .15, .07, 0, -.04); eye(.26, -.16, .15, .07, 0, -.04); g.lineWidth = .06; ln(g, -.4, -.36, -.16, -.44); ln(g, .4, -.36, .16, -.44); g.lineWidth = .07; maw(.2, .3, .08); for (const q of [-1, 1]) { const a = -1.57 + q * (.75 + .35 * S1(T * 12)); g.lineWidth = .1; ln(g, q * .6, -.1, q * .6 + Math.cos(a) * .4, -.1 + Math.sin(a) * .4); g.lineWidth = .07; hand(q * .6 + Math.cos(a) * .42, -.1 + Math.sin(a) * .42); } g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 .5px "Baloo 2", system-ui'; g.lineWidth = .1; g.strokeText('!', 0, -1.12 - .05 * S1(T * 12)); g.fillStyle = '#ff5a5a'; g.fillText('!', 0, -1.12 - .05 * S1(T * 12)); break;
  }
  g.restore();
}
function emoSound(id) {
  const n = (f, d, ty, v, sl, t) => tone(f, d, ty, v, sl, t);
  if (id === 'haha') for (let i = 0; i < 6; i++) n(620 - i * 38, .1, 'square', .035, .75, i * .12);
  else if (id === 'tease') [660, 550, 740, 660, 550].forEach((f, i) => n(f, .13, 'square', .03, .98, i * .14));
  else if (id === 'cool') [392, 523, 784].forEach((f, i) => n(f, .2, 'triangle', .06, 1, i * .08));
  else if (id === 'gg') for (let i = 0; i < 5; i++) setTimeout(() => noise(.06, .3), i * 140);
  else if (id === 'love') [784, 988, 1319].forEach((f, i) => n(f, .25, 'sine', .05, 1.05, i * .12));
  else if (id === 'proud') [523, 523, 523, 784].forEach((f, i) => n(f, i === 3 ? .4 : .1, 'triangle', .07, 1, i * .12));
  else if (id === 'angry') { n(130, .5, 'sawtooth', .07, .7); n(98, .55, 'square', .04, .8, .08); }
  else if (id === 'cry') for (let i = 0; i < 4; i++) n(780 - i * 90, .24, 'sine', .05, .72, i * .22);
  else if (id === 'wow') n(330, .4, 'sine', .07, 2.6);
  else if (id === 'scared') for (let i = 0; i < 8; i++) n(i % 2 ? 620 : 560, .06, 'triangle', .04, 1, i * .06);
  else if (id === 'sleep') { n(420, .7, 'sine', .05, .5); n(210, .5, 'sawtooth', .015, .8, .75); }
  else if (id === 'help') [880, 660, 880, 660].forEach((f, i) => n(f, .14, 'square', .04, 1, i * .15));
}
// where each speaker's bubble stands: the players beside their big lantern, the computers beside theirs
const emoAt = (o, a2, two) => o === 2 ? [two ? (a2 ? 11 : 7) : 9, 6.4, 1] : [two ? (o === 1 ? 11 : 7) : 9, FH - 6.6, -1];
function drawEmos(g, T) {
  emos = emos.filter(e => T - e.t < 3.2);
  for (const e of emos) {
    const two = emos.some(x => x !== e && (x.o === 2) === (e.o === 2)), a = T - e.t, [x2, y1, up] = emoAt(e.o, e.a, two), x1 = e.c == null || !two ? x2 : x2 < 9 ? 4.6 : 13.4, cy = up > 0 ? 2.2 : FH - 3, c = PAL[e.a ? 3 : e.o], out = Math.max(0, a - 2.95) / .25;
    const k = Math.min(1, a / .3), fly = 1 - (1 - k) ** 3, x = 9 + (x1 - 9) * fly, y = cy + (y1 - cy) * fly - Math.sin(k * Math.PI) * .9 * (up > 0 ? -.4 : 1) + (CALM ? 0 : Math.sin(a * 3.4) * .1);
    const sp = a < .3 ? 0 : Math.exp(-(a - .3) * 6) * Math.sin((a - .3) * 24) * .16, z = (two ? 1.36 : 1.6) * (.15 + .85 * fly) * (1 - out), q = x < 9 ? 1 : x > 9 ? -1 : 0;
    if (a < .55) { g.globalCompositeOperation = 'lighter'; glow(g, 9, cy, 3.2 * (1 - a / .55) + .6, c.glow, .8 * (1 - a / .55)); g.globalCompositeOperation = 'source-over'; }
    g.save(); g.translate(x, y); g.rotate(CALM ? 0 : Math.sin(a * 2.6) * .035 + (1 - fly) * .5 * (q || 1)); g.scale(z * (1 + sp), z * (1 - sp)); if (e.c != null) { g.scale(1 / (two ? 1.36 : 1.6), 1 / (two ? 1.36 : 1.6)); drawSay(g, e, a, up, 9 - x); g.restore(); continue; } g.lineWidth = .1; g.strokeStyle = INK; g.lineJoin = 'round';
    g.globalAlpha = .3; E(g, .06, .12, 1.34, 1.28, '#05040c', false); g.globalAlpha = 1;
    const ty = -up * 1.2; poly(g, [[-.32 + q * .3, ty], [q * .75, -up * 1.95], [.32 + q * .3, ty]], '#fffaf0'); rr(g, -1.3, -1.28, 2.6, 2.56, .75); g.fillStyle = '#fffaf0'; g.fill(); g.stroke(); poly(g, [[-.27 + q * .3, ty + up * .08], [.27 + q * .3, ty + up * .08], [.2 + q * .36, -up * 1.42], [-.2 + q * .36, -up * 1.42]], '#fffaf0', false);
    g.lineWidth = .07; g.strokeStyle = c.a; rr(g, -1.19, -1.17, 2.38, 2.34, .66); g.stroke(); g.translate(0, .1); emoFig(g, e.e, e.a ? 3 : e.o, a); g.restore();
  }
}
// the computer has feelings too: it answers, gloats and sulks
const EMOANS = { haha: ['angry', 'cry', 'sleep'], tease: ['angry', 'tease', 'wow'], cool: ['cool', 'sleep', 'tease'], gg: ['gg', 'cool', 'love'], love: ['wow', 'love', 'scared'], proud: ['angry', 'sleep', 'haha'], angry: ['haha', 'tease', 'scared'], cry: ['haha', 'tease', 'love'], wow: ['proud', 'cool', 'haha'], scared: ['haha', 'proud', 'angry'], sleep: ['angry', 'sleep', 'tease'], help: ['haha', 'tease', 'proud'] };
// a list holds faces (names) and lines (numbers)
function aiSay(e, a) { S.emT = S.t; const c = typeof e === 'number' ? e : null; fx(Object.assign({ k: 'emo', e: c == null ? e : CHATS[c][0], o: 2, a: S.ais.length > 1 ? a : 0 }, c == null ? {} : { c })); }
function aiFeel(list, p = 1, dl = 0, who = -1) {
  if (!S || Math.random() > p) return; let e; do e = list[Math.floor(Math.random() * list.length)]; while (list.length > 2 && e === S.emL); S.emL = e;
  const a = who >= 0 ? who : S.ais.length > 1 && Math.random() < .5 ? 1 : 0; if (dl) (S.emq = S.emq || []).push({ t: S.t + dl, e, a }); else if (S.t - (S.emT == null ? -9 : S.emT) > 3 || S.ph === 'over') aiSay(e, a);
}
function sayEmo(i, e, c) {
  const P = S && S.pl[i], n = performance.now(); if (!P || n - (P.em || -9e9) < 900) return; c = Number.isInteger(c) && c >= 0 && c < 12 ? c : null; if (c != null) e = CHATS[c][0]; if (!EMOS.includes(e)) return;
  P.em = n; fx(Object.assign({ k: 'emo', e, o: i, a: 0 }, c == null ? {} : { c })); if (S.ph !== 'play' || (S.emq || []).length) return;
  aiFeel(c == null ? [...EMOANS[e], ...EMOANS[e], 34, 35] : c > 9 ? ['haha', 'tease', 25] : c === 9 ? ['gg', 'cool', 'proud', 22] : [...CQ(34, 37), ...CQ(34, 37), ...EMOANS[e]], .75, 1.1 + Math.random());
}
// between blows it keeps needling you: gloats when ahead, talks big when behind
function aiTaunt(dt) {
  S.tnt = (S.tnt == null ? 9 + Math.random() * 8 : S.tnt) - dt; if (S.tnt > 0) return; S.tnt = 15 + Math.random() * 14; if ((S.emq || []).length) return;
  const hp = t => S.towers.reduce((n, q) => n + (q.team === t && !q.dead ? q.hp / q.mh * (q.k === 'M' ? 2 : 1) : 0), 0), lead = hp(1) - hp(0), M = S.towers.find(t => t.team === 0 && t.k === 'M');
  aiFeel(M && M.hp < M.mh * .4 ? [4, 24, 30, 'haha', 'proud'] : lead > .5 ? [...CQ(20, 25), 'haha', 'tease', 'cool', 'sleep', 'proud'] : lead < -.5 ? [...CQ(26, 28), 22, 'angry', 'tease', 'scared'] : [20, 21, 22, 23, 2, 'tease', 'cool', 'sleep'], 1);
  if (S.ais.length > 1 && Math.random() < .4) (S.emq = S.emq || []).push({ t: S.t + 1.3, e: ['haha', 'gg', 'cool', 'tease'][Math.floor(Math.random() * 4)], a: Math.random() < .5 ? 1 : 0 });
}
// one spoken line: a small face and the words, in a wide bubble
function drawSay(g, e, a, up, hw) {
  const c = PAL[e.a ? 3 : e.o]; g.font = '800 10px "Baloo 2", system-ui'; if (e.lg !== LANG) { e.lg = LANG; e.ln = ['']; for (const w of chatTx(e.c).split(' ')) { const l = e.ln.length - 1, t = e.ln[l] ? e.ln[l] + ' ' + w : w; if (e.ln[l] && g.measureText(t).width > 78) e.ln.push(w); else e.ln[l] = t; } e.w = Math.max(...e.ln.map(t => g.measureText(t).width)) * .072; }
  const w = e.w + 2.25, h = Math.max(1.75, e.ln.length * .78 + .5), tx = Math.max(-w / 2 + .6, Math.min(w / 2 - .6, hw)); g.lineWidth = .1; g.strokeStyle = INK; g.lineJoin = 'round';
  g.globalAlpha = .3; rr(g, -w / 2 + .06, -h / 2 + .14, w, h, .55); g.fillStyle = '#05040c'; g.fill(); g.globalAlpha = 1; const ty = -up * (h / 2 - .06);
  poly(g, [[tx - .3, ty], [tx + Math.max(-.5, Math.min(.5, hw - tx)), -up * (h / 2 + .65)], [tx + .3, ty]], '#fffaf0'); rr(g, -w / 2, -h / 2, w, h, .55); g.fillStyle = '#fffaf0'; g.fill(); g.stroke(); poly(g, [[tx - .24, ty + up * .1], [tx + .24, ty + up * .1], [tx + .18, ty - up * .12], [tx - .18, ty - up * .12]], '#fffaf0', false);
  g.lineWidth = .06; g.strokeStyle = c.a; rr(g, -w / 2 + .09, -h / 2 + .09, w - .18, h - .18, .47); g.stroke();
  g.save(); g.translate(-w / 2 + 1.02, .06); g.scale(.72, .72); emoFig(g, e.e, e.a ? 3 : e.o, a); g.restore();
  g.save(); g.translate(-w / 2 + 1.95, 0); g.scale(.072, .072); g.fillStyle = '#241634'; g.textAlign = 'left'; g.textBaseline = 'middle'; let n = CALM ? 999 : Math.floor(a * 42); e.ln.forEach((t, i) => { if (n > 0) g.fillText(t.slice(0, n), 0, (i - (e.ln.length - 1) / 2) * 10.6 + .8); n -= t.length; }); g.restore();
}
function addFx(e) {
  if (e.k === 'emo') { if ((e.o === 2 && emoMute) || (role === 'guest' && e.o === 1 && !e.me) || !EMOS.includes(e.e) || (e.c != null && !CHATS[e.c])) return; const t = secs(); emos = emos.filter(x => x.o !== e.o || !!x.a !== !!e.a); emos.push({ e: e.e, o: e.o, a: e.a ? 1 : 0, t, c: e.c == null ? null : e.c }); if (e.c == null) emoSound(e.e); else for (let i = 0; i < 6; i++) tone((e.o === 2 ? 250 : 420) * (1 + .5 * Math.random()), .06, 'triangle', .05, e.o === 2 ? .8 : 1.15, i * .075); emit(12, i => ({ ...around(9, e.o === 2 ? 2.2 : FH - 3, 2, 5, e.o === 2 ? -2 : 3), ty: i % 2 ? 'g' : 'p', c: i % 2 ? PAL[e.a ? 3 : e.o].glow : PAL[e.a ? 3 : e.o].c, r: .13, life: .6, gr: 2 })); return; }
  const now = performance.now() / 1000;
  if (e.k === 'die' && e.o === 2) koStreak(e.x, e.y); if (e.k === 'die' && e.s) bossOut(e.x, e.y);
  if (e.k === 'boss') bossIn(e.x, e.y);
  else if (e.k === 'die') { fxAll.push({ k: 'soul', x: e.x, y: e.y, t: now, life: .8, r: e.b ? .5 : .28, c: (PAL[e.a2 ? 3 : e.o] || PAL[2]).glow }); const P = PAL[e.a2 ? 3 : e.o] || PAL[2]; smoke(e.x, e.y, e.b ? 6 : 2, e.b ? .42 : .24); fxAll.push({ k: 'glow', x: e.x, y: e.y - .2, t: now, life: .3, r: e.b ? 1.5 : .7, c: P.glow }); if (e.b) { ground.push({ k: 'crack', x: e.x, y: e.y, r: 1.1, s: e.x, t: now, life: 1.6 }); addShake(.16); emit(8, () => ({ ...around(e.x, e.y, 1, 3, 2), ty: 'q', c: P.m, r: rnd(.07, .13), life: .7, gr: 5 })); } for (let i = 0; i < (e.b ? 14 : 6); i++) { const a = Math.random() * TAU, v = .6 + Math.random() * 1.6; parts.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: now, life: .5 + Math.random() * .3, c: i % 2 ? P.a : P.c, r: .07 + Math.random() * .06 }); } if (now - (addFx.pop || 0) > .06) { addFx.pop = now; if (!e.c) tone(220 + Math.random() * 80, .08, 'triangle', .04, .5); } if (e.c) sFall(e.c, e.x, e.s); }
  else if (e.k === 'tw') { addPunch(e.m ? .08 : .05); fxAll.push({ k: 'rays', x: e.x, y: e.y - .6, t: now, life: 1.3, r: e.m ? 8 : 5.5, c: e.team === 0 ? '255,120,70' : '215,160,255' }, { k: 'pillar', x: e.x, y: e.y, t: now, life: 1, r: 2, c: '255,235,180' }); for (let i = 1; i < 5; i++) fxAll.push({ k: 'glow', x: e.x + rnd(-1.3, 1.3), y: e.y + rnd(-1.5, .8), t: now + i * .13, life: .35, r: 1.7, c: i % 2 ? '255,150,60' : '255,225,130' }); pop(U(e.team === 0 ? 'lampLost' : 'lampDown'), clamp(e.x, 5.5, FW - 5.5), e.y + (e.y < 15 ? 2.6 : -3.2), e.team === 0 ? '#ff8f7a' : '#ffe27a', 1.35, 1.8); explode(e.x, e.y - .6, e.m ? 3.4 : 2.4, e.team === 0 ? '255,170,70' : '190,110,255', { burn: 6, chip: '#6c7488' }); fxAll.push({ k: 'wave', x: e.x, y: e.y - .6, t: now + .14, life: .6, r: e.m ? 6 : 4, c: '255,245,215' }); smoke(e.x, e.y - 1, 10, .7, '84,80,94', .1); emit(16, () => ({ ...around(e.x, e.y - 1, 1.5, 5, 3), ty: 'q', c: '#8d96ab', r: rnd(.1, .2), life: rnd(.7, 1.1), gr: 6 })); screenFlash(e.m ? .4 : .22); addShake(e.m ? 1 : .6); for (let i = 0; i < 40; i++) { const a = Math.random() * TAU, v = 1 + Math.random() * 4; parts.push({ x: e.x, y: e.y - .8, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, t: now, life: .8 + Math.random() * .6, c: i % 3 ? (e.team === 0 ? '#ffc86b' : '#c98bff') : '#fff', r: .1 + Math.random() * .1 }); } fxAll.push({ k: 'ring', x: e.x, y: e.y - .6, t: now, life: .7, r: 3.5, c: '255,240,200' }); noise(.6, .45); tone(90, .6, 'sawtooth', .07, .4); }
  else if (e.k === 'land') spellFx(e);
  else if (e.k === 'shot') {    // a heavy shot: flash, smoke, kick
    const big = e.c === 'cart', mx = e.x + Math.cos(e.a) * (big ? 1.05 : .7), my = e.y - .4 + Math.sin(e.a) * (big ? .8 : .5); kicks.set(e.i, { t: now, p: KICK[e.c] || .1, a: e.a });
    if (e.c === 'shaman') { fxAll.push({ k: 'glow', x: mx, y: my, t: now, life: .2, r: 1, c: '150,225,255' }); return; }
    if (e.c === 'hunter') return;
    fxAll.push({ k: 'muzzle', x: mx, y: my, a: e.a, t: now, life: big ? .2 : .12, r: big ? 2.2 : .9 }, { k: 'glow', x: mx, y: my, t: now, life: big ? .28 : .16, r: big ? 2.2 : 1, c: '255,190,90' });
    emit(big ? 12 : 4, () => { const a = e.a + rnd(-.45, .45), v = rnd(.8, big ? 4 : 2); return { x: mx, y: my, vx: Math.cos(a) * v, vy: Math.sin(a) * v - .3, ty: 's', c: '190,182,176', r: rnd(.16, big ? .42 : .24), life: rnd(.35, big ? .95 : .5) }; });
    if (big) { emit(10, () => { const a = e.a + rnd(-.3, .3), v = rnd(4, 9); return { x: mx, y: my, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ty: 'l', c: '#ffe08a', r: .07, life: rnd(.14, .28) }; }); fxAll.push({ k: 'wave', x: e.x, y: e.y + .2, t: now, life: .35, r: 1.7, c: '235,215,170' }); addShake(.42); }
  }
  else if (e.k === 'slam') { const r = e.r || 1.2; ground.push({ k: 'crack', x: e.x, y: e.y, r: r * .95, s: e.x * 3 + e.y, t: now, life: 1.3 }); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: r * 1.15, c: '235,210,160' }); emit(9, i => { const a = i / 9 * TAU; return { x: e.x + Math.cos(a) * .3, y: e.y + Math.sin(a) * .2, vx: Math.cos(a) * r * 2, vy: Math.sin(a) * r * 1.3 - .2, ty: 's', c: '178,156,118', r: rnd(.14, .26), life: .42 }; }); emit(4, () => ({ ...around(e.x, e.y, 1, 2.4, 2), ty: 'q', c: '#7a6a50', r: .07, life: .5, gr: 6 })); addShake(.06 + r * .06); if (now - (addFx.bm || 0) > .1) { addFx.bm = now; noise(.16, .2); tone(95, .16, 'triangle', .06, .5); } }
  else if (e.k === 'heal') { for (let i = 0; i < 6; i++) parts.push({ x: e.x + (Math.random() - .5) * 2.4, y: e.y + (Math.random() - .5) * 2.4, vx: 0, vy: -1.6, t: now, life: .55, c: i % 2 ? '#8dff8a' : '#e6ffd8', r: .07 }); if (now - (addFx.hl || 0) > .5) { addFx.hl = now; tone(880, .08, 'sine', .02, 1.3); } }
  else if (e.k === 'sum') { fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .45, r: .9, c: '190,120,255' }); for (let i = 0; i < 6; i++) { const a = Math.random() * TAU; parts.push({ x: e.x, y: e.y, vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 1.2 - .8, t: now, life: .5, c: i % 2 ? '#c79aff' : '#f0e0ff', r: .07 }); } if (now - (addFx.sm || 0) > .25) { addFx.sm = now; tone(330, .12, 'sine', .03, 1.6); } }
  else if (e.k === 'rl') {    // a role at work: its own colour around the fighters, and its sign over the first of them
    const c = ROCOL[ROLES[e.i]] || '255,220,140', m = e.o === myIdx(); for (let i = 0; i < e.p.length; i += 2) { const x = e.p[i], y = e.p[i + 1]; fxAll.push({ k: 'ring', x, y, t: now, life: .5, r: .8, c }); emit(5, j => ({ x: x + (Math.random() - .5) * .7, y: y - .1, vy: -1.2 - Math.random(), ty: 'g', c: j % 2 ? '255,255,235' : c, r: .16, life: .6, gr: 0 })); }
    if (e.i !== 4 || e.p.length < 4) pop(e.n ? '+' + e.n + '⚡' : ROICO[ROLES[e.i]], e.p[0], e.p[1] - .9, `rgb(${c})`, e.n ? .62 : .75, .9); if (e.n && m) tone(990, .12, 'sine', .035, 1.4);
  }
  else if (e.k === 'pump') { for (let i = 0; i < 8; i++) parts.push({ x: e.x + (Math.random() - .5) * .8, y: e.y - .3, vx: 0, vy: -1.8, t: now, life: .7, c: i % 2 ? '#ff6ad0' : '#ffc2f0', r: .08 }); if (e.o === myIdx()) tone(880, .15, 'sine', .04, 1.5); }
  else if (e.k === 'chain') { fxAll.push({ k: 'chain', p: e.p, t: now, life: .3 }); if (now - (addFx.ch || 0) > .1) { addFx.ch = now; tone(1700, .08, 'square', .03, .4); } }
  else if (e.k === 'beam') { fxAll.push({ k: 'beam', x: e.x, y: e.y, x1: e.x1, y1: e.y1, w: e.w, t: now, life: .42 }); if (now - (addFx.fb || 0) > .35) { addFx.fb = now; noise(.15, .06); } }
  else if (e.k === 'lance') { fxAll.push({ k: 'lance', x: e.x, y: e.y, x1: e.x1, y1: e.y1, t: now, life: .34 }, { k: 'glow', x: e.x, y: e.y, t: now, life: .16, r: .9, c: '150,235,255' }); emit(7, i => ({ x: e.x + (e.x1 - e.x) * i / 7, y: e.y + (e.y1 - e.y) * i / 7, vx: rnd(-.5, .5), vy: rnd(-.9, .1), t: now + i * .012, ty: 'g', c: '150,235,255', r: .11, life: .4, gr: 0 })); if (now - (addFx.ln || 0) > .1) { addFx.ln = now; tone(1250, .14, 'triangle', .035, .45); } }
  else if (e.k === 'gulp') { fxAll.push({ k: 'tongue', x: e.x, y: e.y, x1: e.x1, y1: e.y1, t: now, life: .38 }, { k: 'ring', x: e.x1, y: e.y1, t: now, life: .35, r: .8, c: '255,140,180' }); pop('+', e.x, e.y - 1.2, '#7dff8a', .8, .9); emit(6, () => ({ ...around(e.x1, e.y1, 1, 2.2, 1.6), ty: 'q', c: '#7cc84a', r: .08, life: .5, gr: 5 })); if (now - (addFx.gu || 0) > .12) { addFx.gu = now; tone(260, .14, 'sine', .09, 2.4); tone(130, .12, 'triangle', .07, .6, .13); } }
  else if (e.k === 'hook') { fxAll.push({ k: 'hook', x: e.x, y: e.y, x1: e.x1, y1: e.y1, t: now, life: .55 }, { k: 'wave', x: e.x1, y: e.y1, t: now + .14, life: .3, r: 1, c: '190,235,255' }); emit(8, () => ({ ...around(e.x1, e.y1, 1, 2.6, 1.6), t: now + .14, ty: 'q', c: '#bfeaff', r: .06, life: .5, gr: 5 })); tone(900, .16, 'triangle', .05, .35); noise(.1, .12); }
  else if (e.k === 'grow') {    // the hero rises: a pillar of fire, a shock wave and a number that counts his growth
    const n = e.n || 1, m = Math.min(n, 8), z = 1 + m * .12, top = n % 6 === 0; fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .65, r: 1.2 * z, c: '255,170,50' }, { k: 'rays', x: e.x, y: e.y, t: now, life: top ? 1.1 : .55, r: (top ? 3.6 : 2) * z, c: '255,215,90' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: 1.8 * z, c: '255,220,120' }, { k: 'wave', x: e.x, y: e.y, t: now + .1, life: .5, r: 2.5 * z, c: '255,120,40' });
    ground.push({ k: 'crack', x: e.x, y: e.y, r: 1.1 * z, s: e.x * 3 + e.y, t: now, life: 1.6 }); emit(16, i => ({ ...around(e.x, e.y, 1, 3.4, 2.6), ty: i % 3 ? 'g' : 'p', c: i % 3 ? (i % 2 ? '255,130,40' : '255,215,90') : '#ffe27a', r: rnd(.1, .22), life: rnd(.5, .9), gr: 0 })); addShake(top ? .3 : .12);
    if (now - (addFx.gw || 0) > .15) { addFx.gw = now; pop('💪 ' + n, e.x, e.y - 1.6, '#ffd84a', top ? 1.4 : 1.05, top ? 1.5 : .9); addFx.gp = pops[pops.length - 1]; tone(300 + m * 60, .24, 'sawtooth', .04, 1.6); tone(450 + m * 90, .28, 'triangle', .055, 1.5, .06); if (top) { noise(.5, .3); tone(70, .6, 'sawtooth', .08, .6); } } else if (addFx.gp) { addFx.gp.txt = '💪 ' + n; addFx.gp.y = e.y - 1.6; } }
  else if (e.k === 'breath') {    // the iron horse breathes fire over whoever it tramples
    const a = Math.atan2(e.y1 - e.y, e.x1 - e.x), f = Math.cos(a) >= -.15 ? 1 : -1, n = Math.min(8, e.n || 0), mx = e.x + f * .9, my = e.y - .55, L = 2.1 + n * .14;
    fxAll.push({ k: 'glow', x: mx, y: my, t: now, life: .22, r: 1.1, c: '255,190,80' }, { k: 'glow', x: e.x1, y: e.y1, t: now + .06, life: .4, r: 1.7 + n * .1, c: '255,100,30' }); ground.push({ k: 'scorch', x: e.x1, y: e.y1, r: 1.1 + n * .06, t: now, life: 2.6 });
    const b = Math.atan2(e.y1 - my, e.x1 - mx); emit(18 + n * 2, i => { const q = b + rnd(-.42, .42), v = rnd(2.2, 4.6) * L / 2; return { x: mx, y: my, vx: Math.cos(q) * v, vy: Math.sin(q) * v, t: now + i * .007, ty: i % 6 ? 'g' : 's', c: i % 6 ? ['255,240,170', '255,170,50', '255,90,25'][i % 3] : '80,66,66', r: rnd(.18, .38), life: rnd(.28, .55), gr: -.8 }; });
    if (now - (addFx.br || 0) > .12) { addFx.br = now; noise(.3, .24); tone(130, .3, 'sawtooth', .05, .55); } }
  else if (e.k === 'toad') { if (e.p) fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .5, r: .9, c: '200,100,255' }, { k: 'ring', x: e.x, y: e.y, t: now, life: .5, r: 1.2, c: '255,220,110' }); smoke(e.x, e.y, 4, .3, e.p ? '180,110,220' : '120,200,80'); fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .3, r: 1, c: '150,255,90' }); emit(7, i => ({ ...around(e.x, e.y, .8, 2, 1.4), c: i % 2 ? '#a8ff5a' : '#ff9be0', r: .07, life: .5, gr: 3 })); if (now - (addFx.td || 0) > .15) { addFx.td = now; tone(150, .12, 'square', .04, .7); tone(190, .12, 'square', .04, .7, .13); } }
  else if (e.k === 'echo') {    // the Copycat: a mirror flash, two blue rings sliding apart and a paw-print of sparks
    for (let i = 0; i < 3; i++) fxAll.push({ k: 'wave', x: e.x + (i - 1) * .6, y: e.y, t: now + i * .06, life: .5, r: 1.7, c: i === 1 ? '255,225,130' : '110,230,255' });
    fxAll.push({ k: 'rays', x: e.x, y: e.y, t: now, life: .7, r: 2.4, c: '130,235,255' }, { k: 'pillar', x: e.x, y: e.y, t: now, life: .5, r: 1, c: '110,230,255' });
    emit(16, i => ({ ...around(e.x, e.y - .2, 1.4, 3.4, 1.4), ty: i % 3 ? 'g' : 'p', c: i % 3 ? '150,240,255' : '#fff3b0', r: rnd(.08, .17), life: rnd(.4, .8), gr: 0 }));
    pop(U('echoT'), clamp(e.x, 3, FW - 3), e.y - 3.5, '#8ff0ff', 1, 1.1); [[880, 0], [1320, .09], [880, .18]].forEach(([f, dl]) => tone(f, .1, 'triangle', .05, 1.4, dl));
  }
  else if (e.k === 'twin') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: 1, c: '150,240,255' }); emit(7, () => ({ x: e.x + rnd(-.3, .3), y: e.y + rnd(-.4, .2), vy: rnd(-1.8, -.6), ty: 'g', c: '190,245,255', r: rnd(.08, .16), life: rnd(.3, .6), gr: 0 })); }
  else if (e.k === 'shock') {    // the drum answers a blow
    fxAll.push({ k: 'chain', p: [e.x, e.y - .5, e.x1, e.y1], t: now, life: .3 }, { k: 'chain', p: [e.x, e.y - .2, e.x1, e.y1], t: now + .06, life: .24 }, { k: 'glow', x: e.x1, y: e.y1, t: now, life: .25, r: 1, c: '255,245,130' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: 3, c: '140,210,255' }); emit(6, () => ({ ...around(e.x1, e.y1, 1.5, 4), ty: 'l', c: '#fff9b0', r: .05, life: .22 }));
    if (now - (addFx.sk || 0) > .12) { addFx.sk = now; tone(1500, .1, 'square', .03, .35); tone(120, .22, 'triangle', .07, .6); }
  }
  else if (e.k === 'charm') { fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .6, r: 1, c: '255,120,200' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .5, r: 1.8, c: '255,170,220' }); emit(12, i => ({ x: e.x + rnd(-.6, .6), y: e.y + rnd(-.5, .3), vy: rnd(-2, -.8), ty: 'g', c: i % 2 ? '255,120,200' : '255,225,240', r: rnd(.12, .22), life: rnd(.5, .9), gr: 0 })); pop('💗', e.x, e.y - 1, '#ff9ad6', 1.1, 1); [659, 880, 1175].forEach((f, i) => tone(f, .2, 'sine', .045, 1.05, i * .06)); }
  else if (e.k === 'shon') {    // a shield closes around someone
    const r = (e.r || .4) + .7; fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .45, r: r * .6, c: '90,190,255' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: r * 1.7, c: '150,225,255' }, { k: 'ring', x: e.x, y: e.y, t: now + .08, life: .4, r: r * 1.3, c: '255,255,255' });
    emit(9, i => { const a = i / 9 * TAU; return { x: e.x + Math.cos(a) * r * 1.3, y: e.y + Math.sin(a) * r * 1.3, vx: -Math.cos(a) * r * 2.4, vy: -Math.sin(a) * r * 2.4 - .4, ty: 'g', c: i % 3 ? '120,215,255' : '255,255,255', r: .15, life: .45, gr: 0 }; });
    if (e.n) pop('🛡 +' + e.n, e.x, e.y - (e.r || .4) - .9, '#8fe6ff', .62, 1.2); if (now - (addFx.so || 0) > .12) { addFx.so = now; tone(660, .22, 'triangle', .05, 1.5); tone(1320, .26, 'sine', .035, 1.2, .06); }
  }
  else if (e.k === 'curse') {    // the curse jumps from the dead to the living
    for (let i = 0; i < e.p.length; i += 2) { fxAll.push({ k: 'chain', p: [e.x, e.y, e.p[i], e.p[i + 1]], t: now, life: .5, c: '150,255,80' }, { k: 'ring', x: e.p[i], y: e.p[i + 1], t: now, life: .5, r: .9, c: '150,255,90' }); emit(4, () => ({ ...around(e.p[i], e.p[i + 1], .3, 1.2, .8), ty: 'g', c: '140,255,80', r: .16, life: .5, gr: 0 })); }
    fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: 2, c: '130,240,70' }); if (now - (addFx.cj || 0) > .12) { addFx.cj = now; tone(240, .25, 'sawtooth', .035, 2.2); tone(480, .2, 'sine', .04, .6, .06); }
  }
  else if (e.k === 'mend') {    // a golden ring opens around the healer and light runs to everybody it mends
    fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .6, r: e.r, c: '255,235,150' }, { k: 'glow', x: e.x, y: e.y - .4, t: now, life: .5, r: 1.3, c: '255,240,170' });
    for (let i = 0; i < e.p.length; i += 3) { const x = e.p[i], y = e.p[i + 1]; if (Math.hypot(x - e.x, y - e.y) > .2) fxAll.push({ k: 'chain', p: [e.x, e.y - .6, x, y], t: now, life: .4, c: '255,240,150' }); fxAll.push({ k: 'glow', x, y, t: now, life: .6, r: 1.1, c: '130,255,140' }); emit(4, () => ({ x: x + rnd(-.4, .4), y: y + rnd(-.2, .3), vy: rnd(-1.8, -.9), ty: 'g', c: Math.random() < .5 ? '140,255,140' : '255,245,180', r: rnd(.1, .18), life: rnd(.5, .8), gr: 0 })); if (i < 15) pop('+' + e.p[i + 2], x, y - .8, '#8dff8a', .85, .8); }
    if (now - (addFx.hl || 0) > .5) { addFx.hl = now; tone(880, .14, 'sine', .03, 1.3); tone(1320, .16, 'sine', .02, 1.2, .07); }
  }
  else if (e.k === 'gust') {    // the wind rolls over the smoke and tears it away
    const a = Math.atan2(e.y1 - e.y, e.x1 - e.x), ca = Math.cos(a), sa = Math.sin(a);
    fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .45, r: 2.2, c: '215,250,255' }, { k: 'wave', x: e.x1, y: e.y1, t: now + .1, life: .6, r: e.r * 1.4, c: '235,255,250' }, { k: 'glow', x: e.x1, y: e.y1, t: now + .05, life: .5, r: e.r * 1.2, c: '190,245,255' });
    for (let i = 0; i < 5; i++) fxAll.push({ k: 'slash', x: e.x + ca * (.8 + i * .8), y: e.y + sa * (.8 + i * .8), a, r: .9 + i * .2, t: now + i * .05, life: .3, c: '225,255,255' });
    emit(26, () => { const q = Math.random() * TAU, r = Math.sqrt(Math.random()) * e.r, v = rnd(4, 9); return { x: e.x1 + Math.cos(q) * r, y: e.y1 + Math.sin(q) * r, vx: ca * v + rnd(-1, 1), vy: sa * v + rnd(-1, 1), ty: 's', c: Math.random() < .5 ? '176,160,214' : '215,205,240', r: rnd(.3, .65), life: rnd(.4, .9), gr: 0 }; });
    emit(14, () => { const v = rnd(7, 12); return { x: e.x + rnd(-.8, .8), y: e.y + rnd(-.8, .8), vx: ca * v, vy: sa * v, ty: 'l', c: '#e9ffff', r: .06, life: rnd(.25, .5) }; }); pop('💨', e.x, e.y - 1.5, '#eaffff', 1.2, 1); addShake(.12); noise(.7, .3); tone(300, .5, 'sine', .04, 2.2);
  }
  else if (e.k === 'gale') {    // he lands and fans with all his might: rings of wind and leaves in every direction
    for (let i = 0; i < 3; i++) fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now + i * .09, life: .5, r: e.r * (1.05 - i * .15), c: i ? '200,245,255' : '255,255,255' });
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; fxAll.push({ k: 'slash', x: e.x + Math.cos(a) * 1.7, y: e.y + Math.sin(a) * 1.7, a, r: 1, t: now + .05, life: .3, c: '225,255,255' }); }
    emit(30, i => { const a = Math.random() * TAU, v = rnd(5, 10); return { x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ty: i % 3 ? 'l' : 'q', c: i % 3 ? '#e9ffff' : i % 2 ? '#8fd14a' : '#e8bf74', r: i % 3 ? .06 : .1, life: rnd(.3, .6) }; }); addShake(.25); noise(.6, .35); tone(220, .45, 'sine', .05, 2.4);
  }
  else if (e.k === 'chop') { fxAll.push({ k: 'slash', x: e.x, y: e.y, a: e.a, r: 1, t: now, life: .25, c: '255,225,140' }); emit(5, () => ({ ...around(e.x, e.y, 1.5, 4), ty: 'l', c: '#ffe9a0', r: .05, life: .22 })); if (now - (addFx.ch || 0) > .07) { addFx.ch = now; noise(.08, .2); tone(190, .08, 'triangle', .06, .6); } }
  else if (e.k === 'parry') { fxAll.push({ k: 'rays', x: e.x, y: e.y, t: now, life: .3, r: 1.7, c: '255,220,110' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .3, r: 1.4, c: '255,240,170' }, { k: 'slash', x: e.x + Math.cos(e.a) * .5, y: e.y + Math.sin(e.a) * .5, a: e.a, r: .8, t: now, life: .25, c: '255,245,190' }); if (now - (addFx.pr || 0) > .08) { addFx.pr = now; tone(1050, .2, 'triangle', .05, 1.4); } }
  else if (e.k === 'palm') { for (let i = 0; i < 3; i++) fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now + i * .1, life: .5, r: 2.2 - i * .4, c: '255,215,110' }); fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .6, r: 1.1, c: '255,205,80' }); ground.push({ k: 'rune', x: e.x, y: e.y + .1, r: 1.5, t: now, life: e.l, c: '255,215,110', n: 8 }); [262, 330, 392].forEach((f, i) => tone(f, .7, 'sine', .05, 1, i * .05)); }
  else if (e.k === 'cut') { fxAll.push({ k: 'slash', x: e.x, y: e.y, a: e.a + (e.n % 2 ? .6 : -.6), r: 1.3, t: now, life: .28, c: '190,235,255' }, { k: 'slash', x: e.x, y: e.y, a: e.a + (e.n % 2 ? -.6 : .6), r: 1, t: now + .04, life: .24, c: '255,255,255' }, { k: 'glow', x: e.x, y: e.y, t: now, life: .2, r: 1.3, c: '180,230,255' }); emit(8, () => { const v = rnd(3, 8); return { x: e.x, y: e.y, vx: Math.cos(e.a) * v + rnd(-1.5, 1.5), vy: Math.sin(e.a) * v + rnd(-1.5, 1.5), ty: 'l', c: '#e2f6ff', r: .05, life: .22 }; }); if (e.n > 2) pop('×' + e.n, e.x, e.y - 1.2, '#dff4ff', .9, .6); addShake(.08); noise(.08, .2); tone(900 + 90 * e.n, .1, 'triangle', .05, 1.8); }
  else if (e.k === 'cloak') { smoke(e.x, e.y - .2, 9, .45, '150,110,210'); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: 1.6, c: '205,150,255' }, { k: 'rays', x: e.x, y: e.y, t: now, life: .4, r: 1.9, c: '255,130,200' }); tone(520, .35, 'sine', .05, 2); }
  else if (e.k === 'peak') {    // rock spikes shoot out of the ground
    fxAll.push({ k: 'peaks', x: e.x, y: e.y, t: now, life: 1.1, r: e.r }, { k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: e.r * 1.3, c: '225,195,140' }); ground.push({ k: 'crack', x: e.x, y: e.y, r: e.r * 1.1, s: e.x * 3 + e.y, t: now, life: 2.4 }); smoke(e.x, e.y, 8, .45, '170,150,120'); emit(16, i => ({ ...around(e.x, e.y, 1.5, 4.5, 3), ty: 'q', c: i % 2 ? '#8d8576' : '#b5ac9a', r: rnd(.07, .15), life: .7, gr: 8 })); addShake(.35); noise(.4, .4); tone(75, .4, 'sawtooth', .07, .6);
  }
  else if (e.k === 'chillpop') { ground.push({ k: 'ice', x: e.x, y: e.y, r: e.r, t: now, life: e.l }); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: e.r * 1.3, c: '200,245,255' }, { k: 'glow', x: e.x, y: e.y, t: now, life: .35, r: e.r * 1.6, c: '160,230,255' }); emit(14, () => ({ ...around(e.x, e.y, 1, 4, 1), ty: 'q', c: '#e2f8ff', r: rnd(.05, .1), life: .5, gr: 3 })); tone(1700, .3, 'sine', .05, .5); noise(.12, .12); }
  else if (e.k === 'judge') {    // one great bolt when it stands alone, many small ones into a crowd
    const c = ['255,215,80', '255,245,150', '150,225,255'][e.n], P2 = e.p.length ? e.p : [e.x, e.y]; for (let i = 0; i < P2.length; i += 2) { const x = P2[i], y = P2[i + 1]; for (let j = 0; j < (e.n === 0 ? 4 : 2); j++) fxAll.push({ k: 'bolt', x: x + (e.n === 0 ? rnd(-.15, .15) : 0), y, t: now + j * .05, life: .2, s: Math.random() * 99 }); fxAll.push({ k: 'glow', x, y, t: now, life: .35, r: [2.6, 1.7, 1.2][e.n], c }, { k: 'wave', x, y, t: now, life: .35, r: [2, 1.3, .9][e.n], c }); if (e.n === 0) { fxAll.push({ k: 'pillar', x, y, t: now, life: .5, r: 1.6, c }, { k: 'rays', x, y, t: now, life: .5, r: 3, c }); ground.push({ k: 'scorch', x, y, r: 1.1, t: now, life: 2.4 }); } emit(e.n === 0 ? 14 : 5, () => ({ ...around(x, y, 2, 6, 1), ty: 'l', c: '#fffbd0', r: .05, life: .25 })); }
    screenFlash([.2, .1, .06][e.n]); addShake([.5, .3, .18][e.n]); noise(.4, [.6, .45, .3][e.n]); tone(60, .4, 'sawtooth', .07, .5, .04);
  }
  else if (e.k === 'pellets') {    // a fan of hot lead
    const P2 = []; for (let i = 0; i < e.p.length; i += 2) { P2.push(e.p[i], e.p[i + 1]); emit(1, () => ({ ...around(e.p[i], e.p[i + 1], 1, 2.6, .6), ty: 'l', c: '#ffe08a', r: .05, life: .2 })); } fxAll.push({ k: 'fan', x: e.x, y: e.y - .15, p: P2, t: now, life: .16 }, { k: 'glow', x: e.x + Math.cos(e.a) * .7, y: e.y - .15 + Math.sin(e.a) * .7, t: now, life: .18, r: 1.1, c: '255,170,60' }); smoke(e.x + Math.cos(e.a) * .8, e.y - .15 + Math.sin(e.a) * .8, 3, .3, '150,140,140'); addShake(.12); if (now - (addFx.pe || 0) > .1) { addFx.pe = now; noise(.22, .35); tone(110, .16, 'square', .06, .4); }
  }
  else if (e.k === 'lasso') { fxAll.push({ k: 'lasso', x: e.x, y: e.y, x1: e.x1, y1: e.y1, t: now, life: .4 }); if (now - (addFx.la || 0) > .3) { addFx.la = now; tone(700, .12, 'triangle', .035, .5); } }
  else if (e.k === 'runeon') { ground.push({ k: 'rune', x: e.x, y: e.y + .15, r: 1, t: now, life: .9, c: '110,255,220', n: 6 }); fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .5, r: .7, c: '110,255,220' }); if (now - (addFx.ru || 0) > .3) { addFx.ru = now; tone(784, .25, 'sine', .04, 1.5); } }
  else if (e.k === 'runehit') { fxAll.push({ k: 'rays', x: e.x, y: e.y - .1, t: now, life: .3, r: 1.2, c: '110,255,220' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .28, r: .9, c: '190,255,240' }); emit(7, () => ({ ...around(e.x, e.y - .1, 1.5, 4), ty: 'l', c: '#9dffe6', r: .06, life: .25 })); if (now - (addFx.rh || 0) > .12) { addFx.rh = now; tone(1180, .1, 'triangle', .04, .6); } }
  else if (e.k === 'drill') { emit(2 + Math.min(5, e.w), i => ({ ...around(e.x, e.y - .1, 2, 5, .8), ty: 'l', c: i % 2 ? '#ffe08a' : '#ff9a3a', r: .05, life: .2 })); if (e.w >= 5) fxAll.push({ k: 'glow', x: e.x, y: e.y - .1, t: now, life: .18, r: .3 + e.w * .06, c: '255,140,40' }); if (now - (addFx.dr || 0) > .3) { addFx.dr = now; tone(150 + e.w * 22, .18, 'sawtooth', .025, 1.1); } }
  else if (e.k === 'dig') { smoke(e.x, e.y, 8, .4, '150,115,75'); emit(14, () => ({ ...around(e.x, e.y, 1, 3.6, 3), ty: 'q', c: '#8a6238', r: rnd(.07, .15), life: .7, gr: 9 })); for (let i = 1; i < 9; i++) { const x = e.x + (e.x1 - e.x) * i / 9; ground.push({ k: 'scorch', x, y: e.y, r: .4, t: now + i * .07, life: 1.2 }); emit(2, () => ({ ...around(x, e.y, .3, 1.2, 1.8), t: now + i * .07, ty: 'q', c: '#a07a4a', r: .1, life: .45, gr: 8 })); } fxAll.push({ k: 'fuse', x: e.x, y: e.y, t: now, life: .9 }); tone(180, .6, 'sawtooth', .05, .6); noise(.3, .2); }
  else if (e.k === 'royal') { fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .7, r: 1.4, c: '255,220,110' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: e.r, c: '255,235,160' }, { k: 'rays', x: e.x, y: e.y, t: now, life: .6, r: 2.4, c: '120,170,255' }); emit(12, () => ({ ...around(e.x, e.y, 1.5, 4, 1), ty: 'g', c: '255,220,110', r: rnd(.1, .2), life: .6, gr: 1 })); addShake(.2); [523, 659, 784].forEach((f, i) => tone(f, .18, 'square', .03, 1, i * .07)); }
  else if (e.k === 'vines') { for (let i = 0; i < e.p.length; i += 2) { const x = e.p[i], y = e.p[i + 1]; fxAll.push({ k: 'wave', x, y, t: now + .05, life: .35, r: 1.1, c: '150,240,100' }); smoke(x, y + .2, 3, .25, '120,95,60'); } }
  else if (e.k === 'tail') { smoke(e.x, e.y, 6, .36, '190,165,120'); emit(12, () => ({ ...around(e.x, e.y, 1.5, 4, 2), ty: 'q', c: Math.random() < .5 ? '#8a5a33' : '#5b6274', r: rnd(.06, .14), life: .6, gr: 7 })); addShake(.15); noise(.2, .3); tone(140, .15, 'square', .04, .5); }
  else if (e.k === 'feed') { const n = 9; for (let i = 0; i < n; i++) { const q = i / n, x = e.x + (e.x1 - e.x) * q, y = e.y - .4 + (e.y1 - e.y) * q - Math.sin(q * Math.PI) * 1.6; emit(1, () => ({ x, y, t: now + q * .45, vy: -.3, ty: 'g', c: i % 2 ? '255,245,205' : '255,210,100', r: .24, life: .4, gr: 0 })); } fxAll.push({ k: 'bowl', x: e.x, y: e.y - .4, x1: e.x1, y1: e.y1, t: now, life: .5 }, { k: 'wave', x: e.x1, y: e.y1, t: now + .48, life: .4, r: 1.5, c: '255,235,160' }); tone(660, .15, 'sine', .04, 1.3); tone(990, .2, 'sine', .04, 1.2, .45); }
  else if (e.k === 'forge') { fxAll.push({ k: 'rays', x: e.x, y: e.y - .1, t: now, life: .35, r: 1.8, c: '255,190,80' }); emit(16, i => ({ ...around(e.x, e.y - .1, 2, 5.5, 1.5), ty: 'l', c: i % 2 ? '#ffe08a' : '#ff8a2a', r: .07, life: .35 })); tone(1400, .22, 'triangle', .05, .7); tone(2100, .3, 'sine', .03, .9, .02); }
  else if (e.k === 'refl') { fxAll.push({ k: 'chain', p: [e.x, e.y - .3, e.x1, e.y1 - .3], t: now, life: .2, c: '190,240,255' }, { k: 'ring', x: e.x, y: e.y - .2, t: now, life: .3, r: .9, c: '200,245,255' }); emit(5, () => ({ ...around(e.x, e.y - .3, 2, 5), ty: 'l', c: Math.random() < .5 ? '#ffffff' : '#8fe6ff', r: .05, life: .2 })); if (now - (spotT.refl || 0) > .12) { spotT.refl = now; tone(1500, .08, 'triangle', .03, 1.4); } }
  else if (e.k === 'block') { fxAll.push({ k: 'dome', x: e.x, y: e.y, t: now, life: .35, r: 1, c: '255,225,120' }, { k: 'ring', x: e.x, y: e.y - .1, t: now, life: .35, r: 1.1, c: '255,235,150' }); emit(7, () => ({ ...around(e.x, e.y - .2, 2, 4), ty: 'g', c: '255,230,130', r: .12, life: .35, gr: 0 })); if (!e.n) pop('💔', e.x, e.y - 1.1, '#ffe07a', .9, .8); tone(e.n ? 980 : 420, .14, 'triangle', .05, .8); }
  else if (e.k === 'leech' && e.u) {    // drops of blood run back along the arrow to the archer
    const D = Math.hypot(e.x1 - e.x, e.y1 - .6 - e.y), l = clamp(D / 13, .22, .6); for (let i = 0; i < 8; i++) emit(1, () => { const X = e.x + rnd(-.25, .25), Y = e.y - .3 + rnd(-.2, .2), big = i % 2; return { x: X, y: Y, vx: (e.x1 - X) / l / .65, vy: (e.y1 - .6 - Y) / l / .65, ty: big ? 'c' : 'g', c: big ? (i % 4 === 1 ? '#ff2a4a' : '#c4102e') : '255,40,80', r: big ? rnd(.12, .19) : rnd(.22, .34), life: l, t: now + i * .025, gr: 0 }; });
    fxAll.push({ k: 'glow', x: e.x1, y: e.y1 - .6, t: now + l * .8, life: .4, r: 1.3, c: '255,60,90' }); if (now - (addFx.lu || 0) > .3) { addFx.lu = now; pop('❤️', e.x1 + .45, e.y1 - 1.5, '#ff6a80', .5, .7); }
  }
  else if (e.k === 'leech') { const n = 9; for (let i = 0; i < n; i++) emit(1, () => ({ x: e.x + rnd(-.2, .2), y: e.y - .3, vx: (e.x1 - e.x) / .55, vy: (e.y1 - .6 - e.y) / .55, ty: 'g', c: i % 2 ? '255,60,100' : '255,150,170', r: rnd(.12, .22), life: .55, t: now + i * .02, gr: 0 })); fxAll.push({ k: 'glow', x: e.x1, y: e.y1 - .6, t: now + .5, life: .35, r: e.u ? .8 : 1.4, c: '255,120,140' }); }
  else if (e.k === 'slay') { fxAll.push({ k: 'slash', x: e.x, y: e.y - .3, a: -.7, r: 2.3, t: now, life: .4, c: '255,70,120' }, { k: 'slash', x: e.x, y: e.y - .3, a: -.7, r: 1.7, t: now + .04, life: .35, c: '255,240,250' }, { k: 'soul', x: e.x, y: e.y, t: now + .1, life: 1.1, r: .6, c: '255,90,150' }, { k: 'pillar', x: e.x, y: e.y, t: now, life: .5, r: 1, c: '150,40,120' }); emit(14, () => ({ ...around(e.x, e.y - .2, 1, 4, 1), ty: 's', c: Math.random() < .5 ? '60,30,80' : '130,40,90', r: rnd(.2, .4), life: rnd(.4, .8), gr: 0 })); pop('💀', e.x, e.y - 1.2, '#ff9ac0', 1.3, 1); addShake(.2); tone(180, .5, 'sawtooth', .07, .4); tone(1400, .15, 'sine', .05, .5); }
  else if (e.k === 'prow') { fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .5, r: 1.1, c: '140,170,255' }); emit(6, i => ({ x: e.x + rnd(-.4, .4), y: e.y + rnd(-.2, .3), vy: rnd(-2.2, -1), ty: 'g', c: ['120,160,255', '255,130,200', '255,235,120'][i % 3], r: rnd(.09, .16), life: rnd(.4, .8), gr: 0 })); if (now - (spotT.prow || 0) > .15) { spotT.prow = now; tone(700 + e.n * 90, .2, 'sine', .04, 1.3); } }
  else if (e.k === 'settrap') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: 1.1, c: e.m ? '190,120,255' : '255,210,110' }); emit(6, () => ({ ...around(e.x, e.y + .2, .8, 2), ty: 's', c: '200,180,150', r: rnd(.12, .22), life: .4, gr: 0 })); tone(300, .1, 'square', .025, .6); tone(520, .1, 'triangle', .04, 1.2, .08); }
  else if (e.k === 'trapgo') {    // the card flips up, then does its work
    fxAll.push({ k: 'flip', c: e.c, x: e.x, y: e.y, t: now, life: .8 }, { k: 'rays', x: e.x, y: e.y - .8, t: now, life: .6, r: 2.4, c: SPC[e.c] }); addShake(.25);
    if (e.c === 'mirrortrap') { screenFlash(.2); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now + .08, life: .45, r: e.r * 1.2, c: '255,150,200' }, { k: 'wave', x: e.x, y: e.y, t: now + .14, life: .5, r: e.r * 1.4, c: '255,255,255' }); for (let i = 0; i < e.p.length; i += 2) { fxAll.push({ k: 'lance', x: e.x, y: e.y - .5, x1: e.p[i], y1: e.p[i + 1] - .2, t: now + .06, life: .35 }); emit(5, () => ({ ...around(e.p[i], e.p[i + 1] - .2, 2, 5), ty: 'l', c: Math.random() < .5 ? '#ffffff' : '#ff9ac8', r: .06, life: .3, t: now + .1 })); } noise(.4, .4); [1046, 1568, 2093].forEach((f, i) => tone(f, .3, 'triangle', .05, .9, i * .04)); }
    else { ground.push({ k: 'hole', x: e.x, y: e.y, r: e.r, t: now, life: 1.5 }); emit(16, () => ({ ...around(e.x, e.y + .1, 1, 3.4, 1.6), ty: 'q', c: Math.random() < .5 ? '#8a5a33' : '#5a3820', r: rnd(.06, .13), life: rnd(.4, .7), gr: 7 })); smoke(e.x, e.y, 4, .5, '150,120,90', .2); noise(.35, .45); tone(110, .35, 'sawtooth', .07, .4); }
  }
  else if (e.k === 'nulled') { screenFlash(.12); if (e.x !== e.x1 || e.y !== e.y1) fxAll.push({ k: 'chain', p: [e.x1, e.y1, e.x, e.y], t: now, life: .4, c: '110,205,255' }, { k: 'flip', c: 'nullify', x: e.x1, y: e.y1, t: now, life: .8 }); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .55, r: 2.8, c: '110,205,255' }, { k: 'ring', x: e.x, y: e.y, t: now, life: .5, r: 2, c: '255,90,110' }, { k: 'ring', x: e.x, y: e.y, t: now + .1, life: .5, r: 1.4, c: '255,90,110' }); emit(20, () => ({ ...around(e.x, e.y - .3, 1.5, 5), ty: 'l', c: Math.random() < .5 ? '#8fdcff' : '#ffffff', r: .06, life: .4 })); pop('🚫', e.x, e.y - 1, '#ff9aa8', 1.7, 1.3); addShake(.2); tone(900, .35, 'square', .04, .3); tone(300, .4, 'triangle', .06, .5, .1); }
  else if (e.k === 'fizz') { emit(8, () => ({ ...around(e.x, e.y, .5, 1.6, .6), ty: 's', c: '190,190,210', r: rnd(.15, .3), life: .6, gr: 0 })); pop('💨', e.x, e.y - .6, '#ffffff', 1.1, .9); tone(260, .25, 'triangle', .04, .5); }
  else if (e.k === 'mind') { const f = e.x === e.x1 && e.y === e.y1; fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .7, r: 1.1, c: f ? '160,235,255' : '215,100,255' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .5, r: 1.9, c: f ? '200,245,255' : '240,170,255' }); if (!f) for (let i = 0; i < 3; i++) fxAll.push({ k: 'ring', x: e.x, y: e.y - .5, t: now + i * .1, life: .5, r: 1.3 - i * .25, c: '240,150,255' }); pop(f ? '👻' : '🌀', e.x, e.y - 1.1, '#f0c0ff', 1.4, 1.1); tone(f ? 380 : 520, .5, 'sine', .05, f ? 1.8 : .5); }
  else if (e.k === 'fused') { screenFlash(.2); for (let i = 0; i < e.p.length; i += 2) emit(8, () => { const X = e.p[i] + rnd(-.3, .3), Y = e.p[i + 1] + rnd(-.3, .3), l = rnd(.25, .5); return { x: X, y: Y, vx: (e.x - X) / l, vy: (e.y - .4 - Y) / l, ty: 'g', c: Math.random() < .5 ? '255,140,60' : '90,180,255', r: rnd(.18, .34), life: l, gr: 0 }; }); fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now + .35, life: .8, r: 1.9, c: '255,215,110' }, { k: 'rays', x: e.x, y: e.y - .4, t: now + .35, life: .8, r: 3.4, c: '255,225,140' }, { k: 'wave', x: e.x, y: e.y, t: now + .35, life: .6, r: 3, c: '255,240,190' }); pop('💥', e.x, e.y - 1.8, '#ffe07a', 1.6, 1.2); addShake(.35); [392, 523, 659, 880].forEach((f, i) => tone(f, .4, 'triangle', .05, 1.02, .1 + i * .07)); }
  else if (e.k === 'voidend') { screenFlash(.35); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .6, r: e.r * 1.6, c: '190,110,255' }, { k: 'wave', x: e.x, y: e.y, t: now + .08, life: .6, r: e.r * 1.2, c: '255,150,90' }, { k: 'rays', x: e.x, y: e.y, t: now, life: .6, r: e.r * 1.9, c: '220,150,255' }); explode(e.x, e.y, e.r, '170,80,255', {}); ground.push({ k: 'scorch', x: e.x, y: e.y, r: e.r * .9, t: now, life: 2.4 }); addShake(.6); addPunch(.05); noise(.8, .55); tone(55, .9, 'sawtooth', .1, .5); }
  else if (e.k === 'seal') { fxAll.push({ k: 'ring', x: e.x, y: e.y - .3, t: now, life: .5, r: 1.6, c: '255,210,90' }); emit(12, () => ({ ...around(e.x, e.y - .4, 1.5, 4, 1.4), ty: 'q', c: Math.random() < .5 ? '#fff2b0' : '#ffd25e', r: rnd(.06, .12), life: rnd(.4, .8), gr: 5 })); addShake(.1); tone(300 + e.n * 110, .3, 'triangle', .06, .8); noise(.15, .3); }
  else if (e.k === 'sealgod') { screenFlash(.4); fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: 1.3, r: 2.6, c: '255,200,90' }, { k: 'pillar', x: e.x, y: e.y, t: now, life: 1, r: 1.1, c: '255,255,230' }, { k: 'rays', x: e.x, y: e.y - .5, t: now, life: 1.3, r: 5, c: '255,215,110' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .7, r: 4, c: '255,220,130' }); ground.push({ k: 'crack', x: e.x, y: e.y, r: 2.4, t: now, life: 2.6 }); emit(30, () => ({ ...around(e.x, e.y - .3, 2, 6, 2.6), ty: 'q', c: Math.random() < .5 ? '#a29db2' : '#ffd25e', r: rnd(.08, .2), life: rnd(.6, 1.1), gr: 8 })); pop('🗿', e.x, e.y - 2, '#ffe07a', 2, 1.6); addShake(.7); addPunch(.06); noise(.9, .5); [98, 147, 196].forEach((f, i) => tone(f, 1, 'sawtooth', .06, 1.05, i * .1)); }
  else if (e.k === 'vcount') { pop(e.n + '/4 🚫', e.x, e.y - .8, '#ffc0c8', .95, 1); }
  else if (e.k === 'spot') { fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .4, r: e.r + .55, c: '255,225,90' }, { k: 'glow', x: e.x, y: e.y - .1, t: now, life: .3, r: e.r + .7, c: '255,235,140' }); }
  else if (e.k === 'swallow') {    // the smoke streams into his mouth, then flies out over the lantern
    for (let i = 0; i < e.p.length; i += 2) { const x = e.p[i], y = e.p[i + 1]; emit(30, () => { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * 3, X = x + Math.cos(a) * r, Y = y + Math.sin(a) * r, l = rnd(.3, .6); return { x: X, y: Y, vx: (e.x - X) / l, vy: (e.y - .7 - Y) / l, ty: 's', c: Math.random() < .5 ? '176,160,214' : '215,205,240', r: rnd(.25, .5), life: l, gr: 0 }; }); }
    if (e.y1) emit(24, i => ({ x: e.x, y: e.y - .7, vx: (e.x1 - e.x) / .6 + rnd(-.8, .8), vy: (e.y1 - e.y) / .6 + rnd(-.8, .8), ty: 's', c: i % 2 ? '120,104,160' : '176,160,214', r: rnd(.25, .5), life: .6, t: now + .45 + i * .01, gr: 0 }));
    fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now + .3, life: .5, r: 2.4, c: '200,235,255' }, { k: 'pillar', x: e.x, y: e.y, t: now + .3, life: .6, r: 1.3, c: '170,225,255' }, { k: 'rays', x: e.x, y: e.y - .3, t: now + .3, life: .5, r: 2.2, c: '200,180,255' }); pop('💪', e.x, e.y - 2.2, '#dff6ff', 1.3, 1.1); addShake(.25); noise(.9, .35); tone(140, .5, 'sawtooth', .05, 2.2); tone(300, .5, 'sine', .05, .4, .45);
  }
  else if (e.k === 'ignite') {    // a tongue of fire, and the whole cloud goes up
    const n = 8; for (let i = 0; i < n; i++) emit(2, () => ({ ...around(e.x + (e.x1 - e.x) * i / n, e.y - .4 + (e.y1 - e.y) * i / n, .2, 1), t: now + i * .015, ty: 'g', c: i % 2 ? '255,170,50' : '255,100,30', r: .35, life: .35, gr: 0 }));
    explode(e.x1, e.y1, e.r * 1.05, '255,130,40', { burn: 5 }); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, x = e.x1 + Math.cos(a) * e.r * .6, y = e.y1 + Math.sin(a) * e.r * .6; explode(x, y, 1.1, i % 2 ? '255,190,70' : '255,110,40', {}); smoke(x, y, 2, .5, '70,60,80', .15); } fxAll.push({ k: 'rays', x: e.x1, y: e.y1, t: now, life: .5, r: e.r * 1.6, c: '255,170,60' }); addShake(.45); screenFlash(.2); noise(.7, .5); tone(80, .6, 'sawtooth', .08, .5);
  }
  else if (e.k === 'bare') { fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .45, r: e.r + .7, c: '255,245,160' }); pop('!', e.x, e.y - e.r - .7, '#fff07a', 1.1, .7); }
  else if (e.k === 'aegis') {    // blue light runs from the healer to every building she shields
    fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .7, r: e.r, c: '110,205,255' }, { k: 'pillar', x: e.x, y: e.y, t: now, life: .6, r: .8, c: '110,205,255' });
    for (let i = 0; i < e.p.length; i += 2) fxAll.push({ k: 'chain', p: [e.x, e.y - .6, e.p[i], e.p[i + 1]], t: now, life: .6, c: '130,215,255' }, { k: 'glow', x: e.p[i], y: e.p[i + 1], t: now, life: .7, r: 1.8, c: '110,205,255' });
    tone(520, .22, 'sine', .035, 1.5); tone(780, .24, 'sine', .025, 1.4, .08);
  }
  else if (e.k === 'shoff') { fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .4, r: (e.r || .5) + .6, c: '150,220,255' }); emit(6, () => ({ x: e.x + rnd(-.7, .7), y: e.y + rnd(-.5, .4), vy: rnd(-1.4, -.6), ty: 'g', c: '150,225,255', r: rnd(.08, .15), life: rnd(.4, .7), gr: 0 })); }
  else if (e.k === 'theal') {    // green light runs from the apprentice to every hurt toad
    fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .5, r: 1.1, c: '120,255,130' });
    for (let i = 0; i < e.p.length; i += 2) { const x = e.p[i], y = e.p[i + 1]; fxAll.push({ k: 'chain', p: [e.x, e.y, x, y], t: now, life: .45, c: '110,255,120' }, { k: 'glow', x, y, t: now, life: .6, r: 1.1, c: '90,255,120' }); emit(4, () => ({ x: x + rnd(-.4, .4), y: y + rnd(-.2, .3), vy: rnd(-1.8, -.9), ty: 'g', c: Math.random() < .5 ? '110,255,120' : '230,255,190', r: rnd(.1, .18), life: rnd(.5, .8), gr: 0 })); if (i < 8) pop('+', x, y - .7, '#7dff8a', .8, .8); }
    if (now - (addFx.th || 0) > .3) { addFx.th = now; tone(620, .16, 'sine', .035, 1.4); tone(930, .16, 'sine', .025, 1.3, .07); }
  }
  else if (e.k === 'blind') { for (let i = 0; i < 6; i++) smoke(e.x + rnd(-1.1, 1.1), e.y + rnd(-1.5, .4), 3, .6, i % 2 ? '96,80,140' : '165,150,205', i * e.l / 7); pop('🌫️', e.x, e.y - 2, '#e6dcff', 1.2, 1.4); }
  else if (e.k === 'sneak') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: 1.5, c: '190,150,255' }, { k: 'rays', x: e.x, y: e.y, t: now, life: .4, r: 1.8, c: '215,190,255' }); pop('×2', e.x, e.y - 1, '#d9c2ff', 1.3, .9); if (now - (addFx.sn || 0) > .12) { addFx.sn = now; tone(1500, .12, 'triangle', .06, .3); noise(.12, .2); } }
  else if (e.k === 'note') { fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .5, r: 1, c: '255,150,220' }); if (now - (addFx.nt || 0) > .2) { addFx.nt = now; [784, 988, 1175].forEach((f, i) => tone(f, .13, 'sine', .04, 1, i * .08)); } }
  else if (e.k === 'shbrk') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .25, r: Math.max(.9, (e.r || 0) * 1.6), c: '150,220,255' }); emit(e.r > 1.2 ? 18 : 7, i => ({ ...around(e.x, e.y - .1, 1.2, 3.2, 1.2), ty: 'q', c: i % 2 ? '#bfe9ff' : '#e8c884', r: rnd(.05, .1), life: .45, gr: 6 })); if (now - (addFx.sb || 0) > .12) { addFx.sb = now; tone(1300, .08, 'triangle', .035, .5); noise(.07, .1); } }
  else if (e.k === 'fist') { fxAll.push({ k: 'rays', x: e.x, y: e.y, t: now, life: .35, r: 1.9, c: '255,200,90' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .3, r: 1.5, c: '255,230,150' }); emit(9, () => ({ ...around(e.x, e.y, 2, 6), ty: 'l', c: '#ffe08a', r: .06, life: .22 })); addShake(.14); noise(.12, .22); tone(110, .16, 'triangle', .09, .5); }
  else if (e.k === 'spin') { for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; fxAll.push({ k: 'slash', x: e.x + Math.cos(a) * e.r * .7, y: e.y + Math.sin(a) * e.r * .5, a, r: .75, t: now + i * .025, life: .22, c: '255,240,200' }); } fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: e.r * 1.15, c: '225,205,160' }); smoke(e.x, e.y + .2, 3, .26, '200,180,140'); if (now - (addFx.sn || 0) > .12) { addFx.sn = now; noise(.16, .18); } }
  else if (e.k === 'tide') {    // a wall of water runs out from the stream to both sides
    for (let i = 0; i < 4; i++) fxAll.push({ k: 'flood', x: 9, y: 15, t: now + i * .09, life: .85, r: 5.6 - i * .5 }); emit(70, i => ({ x: rnd(0, FW), y: 15 + rnd(-1, 1), vx: rnd(-1, 1), vy: (i % 2 ? 1 : -1) * rnd(3, 7), ty: i % 3 ? 'q' : 's', c: i % 3 ? '#d8f6ff' : '190,235,255', r: i % 3 ? rnd(.06, .13) : rnd(.3, .6), life: rnd(.6, 1), gr: 0 })); addShake(.35); noise(1.2, .4); tone(90, 1, 'sine', .08, .5);
  }
  else if (e.k === 'vamp') emit(5, i => ({ x: e.x1 + (e.x - e.x1) * i / 5, y: e.y1 + (e.y - e.y1) * i / 5 - .2, vx: (e.x - e.x1) * 1.2, vy: (e.y - e.y1) * 1.2 - .4, ty: 'g', c: '255,30,70', r: rnd(.12, .2), life: .45, gr: 0 }));
  else if (e.k === 'burst') { explode(e.x, e.y, 1.2, '255,130,40', { burn: 1, chip: '#5a4038' }); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: 1.7, c: '255,190,90' }); addShake(.1); if (now - (addFx.bu || 0) > .12) { addFx.bu = now; noise(.25, .25); tone(95, .2, 'sawtooth', .04, .5); } }
  else if (e.k === 'thorn') { emit(5, () => ({ ...around(e.x, e.y - .2, 1.6, 3.4), ty: 'l', c: '#d8ff7a', r: .05, life: .22 })); }
  else if (e.k === 'aged') { emit(e.n > 7 ? 9 : 4, i => ({ x: e.x + rnd(-.35, .35), y: e.y + rnd(-.2, .3), vy: rnd(-1.7, -.7), ty: 'g', c: i % 2 ? '150,255,110' : '255,240,130', r: rnd(.07, .13), life: rnd(.35, .7), gr: 0 })); if (e.n > 7) fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: 1.1, c: '170,255,120' }); }
  else if (e.k === 'flag') { const c = TEAMC[e.m][1]; fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .6, r: 3, c }, { k: 'pillar', x: e.x, y: e.y, t: now, life: .8, r: 1.4, c }); emit(18, i => ({ ...around(e.x, e.y - .6, 1.5, 4, 1), ty: 'g', c: i % 2 ? c : '255,255,255', r: rnd(.08, .18), life: rnd(.4, .9), gr: 0 })); tone(e.m ? 294 : 587, .16, 'triangle', .07); tone(e.m ? 220 : 880, .3, 'triangle', .07, 1, .13); }
  else if (e.k === 'starland') { explode(e.x, e.y, .9, '255,215,90', { burn: 0 }); tone(1320, .2, 'sine', .04, .6); }
  else if (e.k === 'starget') { const c = TEAMC[e.m][1]; fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .5, r: 2.2, c }); emit(18, i => ({ ...around(e.x, e.y - .3, 1.5, 4.5, 1), ty: 'g', c: i % 2 ? '255,225,110' : c, r: rnd(.08, .18), life: rnd(.4, .9), gr: 0 })); pop('+1 ★', e.x, e.y - 1, e.m ? '#d8b0ff' : '#ffe27a', 1.2, 1.1); tone(e.m ? 392 : 1047, .14, 'triangle', .06); tone(e.m ? 294 : 1568, .22, 'triangle', .05, 1, .1); }
  else if (e.k === 'cartin') { for (let i = 0; i < 5; i++) { const x = e.x1 + rnd(-2.2, 2.2), y = e.y1 + rnd(-1.6, 1.4), c = ['255,90,90', '255,215,90', '110,220,255', '255,130,225', '150,255,140'][i]; fxAll.push({ k: 'wave', x, y, t: now + i * .13, life: .6, r: 2.2, c }, { k: 'pillar', x, y, t: now + i * .13, life: .5, r: .8, c }); emit(12, () => ({ ...around(x, y, 1.5, 5, 1), ty: 'g', c, r: rnd(.09, .2), life: rnd(.5, 1.1), gr: 2 })); tone(180 + i * 60, .22, 'sawtooth', .05, .4, i * .13); } explode(e.x1, e.y1, 1.8, '255,170,60', { burn: 3 }); addShake(.3); }
  else if (e.k === 'swap') { for (let i = 0; i < e.p.length; i += 2) { const x = e.p[i], y = e.p[i + 1]; fxAll.push({ k: 'pillar', x, y, t: now, life: .5, r: .7, c: '150,235,255' }); if (i < 24) emit(4, () => ({ ...around(x, y - .3, .8, 2.6, 1), ty: 'g', c: '190,245,255', r: rnd(.08, .16), life: rnd(.3, .6), gr: 0 })); } for (const y of [9, 15, 21]) fxAll.push({ k: 'wave', x: 9, y, t: now, life: .7, r: 8, c: '130,220,255' }); tone(420, .5, 'sine', .07, 2.4); tone(840, .5, 'sine', .05, .45, .08); }
  else if (e.k === 'orbnew') { fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .7, r: 1.1, c: '255,130,225' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .5, r: 1.8, c: '255,170,235' }); tone(660, .3, 'sine', .05, 1.6); }
  else if (e.k === 'orbget') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .5, r: 2.4, c: e.m ? '190,120,255' : '255,200,90' }); emit(20, i => ({ ...around(e.x, e.y - .3, 1.5, 4.5, 1), ty: 'g', c: i % 2 ? '255,110,220' : '255,225,250', r: rnd(.08, .18), life: rnd(.4, .9), gr: 0 })); pop('+3 ⚡', e.x, e.y - 1, e.m ? '#d8b0ff' : '#ffd0f4', 1.2, 1.1); tone(e.m ? 330 : 880, .22, 'triangle', .06, e.m ? .7 : 1.5); }
  else if (e.k === 'hush') { fxAll.push({ k: 'hush', x: e.x, y: e.y, t: now, life: 8, r: e.m ? 2.3 : 1.8 }); smoke(e.x, e.y - .6, 7, .5, '60,60,110'); [392, 330, 262, 196].forEach((f, i) => tone(f, .35, 'sine', .05, .95, i * .12)); }
  else if (e.k === 'wake') {
    fxAll.push({ k: 'dome', x: e.x, y: e.y, t: now, life: e.l || 4, r: 2.7 }, { k: 'rays', x: e.x, y: e.y, t: now, life: 1, r: 6, c: '255,215,110' }, { k: 'pillar', x: e.x, y: e.y, t: now, life: .9, r: 2.6, c: '255,190,80' });
    for (let i = 0; i < 4; i++) fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now + i * .09, life: .6, r: 5.6, c: i % 2 ? '255,245,200' : '255,150,50' }); ground.push({ k: 'crack', x: e.x, y: e.y + .6, r: 4, s: e.x, t: now, life: 2.6 });
    for (let i = 0; i < 14; i++) { const a = i / 14 * TAU; smoke(e.x + Math.cos(a) * 3, e.y + Math.sin(a) * 2.6, 1, .5, '190,160,110', .08); } emit(30, i => ({ ...around(e.x, e.y, 4, 9, 1.5), ty: i % 3 ? 'g' : 'q', c: i % 3 ? '255,200,90' : '#ffe08a', r: rnd(.1, .22), life: rnd(.5, 1), gr: 3 }));
    addShake(.7); addPunch(.05); screenFlash(.25); noise(.7, .5); tone(70, .9, 'sawtooth', .1, .6); [392, 523, 659, 784].forEach((f, i) => tone(f, .45, 'square', .03, 1, i * .07));
  }
  else if (e.k === 'gate') { fxAll.push({ k: 'rift', x: e.x, y: e.y, t: now, life: 1.9, r: 1.5 }); for (let i = 0; i < 3; i++) fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now + i * .3, life: .6, r: 2, c: '180,90,255' }); emit(26, i => ({ ...around(e.x, e.y, 1, 3, 1), ty: 'g', c: i % 2 ? '190,100,255' : '110,220,255', r: rnd(.1, .22), life: rnd(.7, 1.4), gr: 0 })); tone(110, 1, 'sawtooth', .05, 2.2); tone(440, .8, 'sine', .04, .5, .1); }
  else if (e.k === 'snow') { screenFlash(.25); for (let i = 0; i < 5; i++) fxAll.push({ k: 'wave', x: 3 + i * 3, y: 17 + (i % 2) * 7, t: now + i * .07, life: .8, r: 5, c: '200,240,255' }); emit(60, () => ({ x: rnd(0, FW), y: rnd(13, FH), vx: rnd(2, 5), vy: rnd(-.5, 1), ty: 'q', c: '#eefaff', r: rnd(.05, .12), life: rnd(.7, 1.4), gr: 0 })); noise(.8, .2); tone(1300, .7, 'sine', .03, .4); }
  else if (e.k === 'hatch') { explode(e.x, e.y, 1.3, '255,140,40', { burn: 1.5, chip: '#ffb04a' }); for (let i = 0; i < 2; i++) fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now + i * .1, life: .7, r: 1.1, c: i ? '255,230,120' : '255,110,30' }); [523, 784, 1047].forEach((f, i) => tone(f, .22, 'triangle', .05, 1, i * .07)); }
  else if (e.k === 'zap') { for (let i = 0; i < 3; i++) fxAll.push({ k: 'bolt', x: e.x, y: e.y, t: now + i * .07, life: .18, s: Math.random() * 99 }); explode(e.x, e.y, .9, '255,245,140'); emit(10, () => ({ ...around(e.x, e.y, 2, 6, 1), ty: 'l', c: '#fffbd0', r: .05, life: .22 })); if (now - (addFx.zp || 0) > .08) { addFx.zp = now; noise(.35, .45); tone(1400, .1, 'square', .04, .2); tone(70, .35, 'sawtooth', .06, .5, .04); } addShake(.35); }
  else if (e.k === 'hop') { fxAll.push({ k: 'wave', x: e.x, y: e.y - .1, t: now, life: .2, r: .55, c: '255,225,130' }); emit(3, () => ({ ...around(e.x, e.y - .1, 1.5, 3.5), ty: 'l', c: '#ffe08a', r: .05, life: .2 })); }
  else if (e.k === 'claw') {    // golden claws tear outwards from the arrow
    fxAll.push({ k: 'rays', x: e.x, y: e.y - .1, t: now, life: .32, r: e.r * 1.2, c: '255,214,90' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .32, r: e.r, c: '255,170,60' }, { k: 'glow', x: e.x, y: e.y - .1, t: now, life: .25, r: e.r * 1.1, c: '255,235,160' });
    for (let i = 0; i < 3; i++) fxAll.push({ k: 'slash', x: e.x + (i - 1) * .32, y: e.y - .1, a: -1.1, r: e.r * .6, t: now + i * .03, life: .24, c: '255,240,190' });
    emit(8, () => ({ ...around(e.x, e.y - .1, 2, 5), ty: 'l', c: Math.random() < .5 ? '#ffd65a' : '#ff9a3a', r: .07, life: .3 })); if (now - (addFx.cw || 0) > .15) { addFx.cw = now; tone(160, .16, 'sawtooth', .04, .5); noise(.12, .12); }
  }
  else if (e.k === 'blast') { explode(e.x, e.y, 1.6); addShake(.35); noise(.4, .4); tone(80, .3, 'sawtooth', .05, .5); }
  else if (e.k === 'boom') {
    const r = e.r || 1, q = now - (addFx.bm || 0) > .1; if (q) addFx.bm = now;
    if (e.p === 'shell') { explode(e.x, e.y, r, '255,140,50', { burn: 3.5 }); addPunch(.035); fxAll.push({ k: 'rays', x: e.x, y: e.y, t: now, life: .5, r: r * 2.2, c: '255,180,80' }, { k: 'wave', x: e.x, y: e.y, t: now + .08, life: .5, r: r * 1.5, c: '255,235,190' }); addShake(.6); screenFlash(.14); noise(.65, .6); tone(58, .55, 'sawtooth', .1, .45); }
    else if (e.p === 'mortar') { explode(e.x, e.y, r * .8); if (q) noise(.2, .2); }
    else if (e.p === 'boulder') { addFx.bm = 0; addFx({ k: 'slam', x: e.x, y: e.y, r: r * 1.1 }); emit(7, () => ({ ...around(e.x, e.y, 1.2, 3.4, 2.6), ty: 'q', c: '#9aa0ab', r: rnd(.08, .16), life: .7, gr: 7 })); addShake(.24); }
    else if (e.p === 'flame') { explode(e.x, e.y, r * .6, '255,110,30', { burn: .9 }); if (q) noise(.14, .12); }
    else if (e.p === 'farrow') { explode(e.x, e.y, r * .65, '255,120,30', { burn: 1.4 }); if (q) noise(.16, .15); }
    else if (e.p === 'curse') { fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .3, r: r * 1.2, c: '130,255,70' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .35, r, c: '190,255,140' }); emit(7, i => ({ ...around(e.x, e.y, .8, 2.2, .6), ty: 'g', c: i % 2 ? '140,255,80' : '255,150,225', r: .13, life: .42, gr: 0 })); if (q) tone(240, .12, 'square', .025, .6); }
    else if (e.p === 'ice') { fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .3, r: r * 1.2, c: '150,230,255' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .35, r, c: '190,240,255' }); emit(Math.round(4 + r * 4), () => ({ ...around(e.x, e.y, .8, 1.8 * r, .6), ty: 'q', c: '#e2f8ff', r: rnd(.04, .08), life: .45, gr: 2.5 })); if (q) tone(1700, .1, 'sine', .025, .6); }
    else if (e.p === 'orb') { fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .3, r: 1.1, c: '255,120,200' }); }
    else if (e.p === 'gust') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: r * 1.2, c: '215,250,255' }); emit(7, i => { const a = i / 7 * TAU + rnd(-.2, .2), v = rnd(2.5, 4.5); return { x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ty: i % 2 ? 'l' : 's', c: i % 2 ? '#e9ffff' : '215,225,225', r: i % 2 ? .05 : .2, life: .35 }; }); if (q) noise(.16, .1); }
    else if (e.p === 'acid') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .35, r: r * 1.1, c: '190,255,90' }); emit(9, i => ({ ...around(e.x, e.y, .8, 2.6, 1.4), ty: i % 3 ? 'q' : 'g', c: i % 3 ? '#a8f040' : '180,255,90', r: rnd(.05, .1), life: .45, gr: 5 })); if (q) noise(.14, .1); }
    else if (e.p === 'water') { fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .4, r: r * 1.25, c: '130,220,255' }, { k: 'glow', x: e.x, y: e.y, t: now, life: .25, r: r * 1.2, c: '120,215,255' }); emit(11, () => ({ ...around(e.x, e.y, .8, 2.8, 2), ty: 'q', c: Math.random() < .5 ? '#d8f6ff' : '#5fc8f6', r: rnd(.05, .1), life: .5, gr: 6 })); if (q) noise(.16, .12); }
    else if (e.p === 'spark') { fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .2, r: .9, c: '255,150,50' }); emit(4, () => ({ ...around(e.x, e.y, .8, 2.4, .4), ty: 'g', c: '255,170,70', r: .11, life: .3, gr: 0 })); }
    else if (e.p === 'hex') { fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .35, r: r * 1.2, c: '190,90,255' }, { k: 'wave', x: e.x, y: e.y, t: now, life: .35, r, c: '215,150,255' }); emit(8, i => ({ ...around(e.x, e.y, .8, 2.6, .5), ty: 'g', c: i % 2 ? '200,110,255' : '120,255,170', r: .15, life: .45, gr: 0 })); if (q) tone(420, .14, 'sine', .04, .5); }
    else { fxAll.push({ k: 'glow', x: e.x, y: e.y, t: now, life: .2, r: 1.2, c: '255,235,180' }); emit(8, () => ({ ...around(e.x, e.y, 2, 5), ty: 'l', c: '#fff0b8', r: .06, life: .2 })); if (q) noise(.12, .14); addShake(.1); }
  }
  else if (e.k === 'dep') {
    const rc = RARC[rarOf(e.c || 'guard')] || (PAL[e.o] || PAL[2]).glow; if (e.o === myIdx()) fxAll.push({ k: 'comet', x: 9, y: FH + 2, x1: e.x, y1: e.y, t: now, life: .3, c: rc }); ground.push({ k: 'rune', x: e.x, y: e.y + .1, r: 1 + .22 * rarOf(e.c || 'guard'), t: now, life: 1.2, c: rc, n: 4 + 2 * rarOf(e.c || 'guard') });
    if (e.c && rarOf(e.c) === 3) { fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .6, r: 1.1, c: '205,110,255' }); emit(10, i => { const a = i / 10 * TAU; return { x: e.x + Math.cos(a) * .9, y: e.y + Math.sin(a) * .55, vy: rnd(-2.6, -1.2), ty: 'g', c: i % 2 ? '205,110,255' : '240,210,255', r: rnd(.09, .17), life: rnd(.4, .8), gr: 0 }; }); }
    if (e.c && rarOf(e.c) === 4) { fxAll.push({ k: 'rays', x: e.x, y: e.y, t: now, life: 1, r: 3.6, c: '255,215,90' }); addPunch(.03); if (e.o !== 2) pop(CNm(e.c), clamp(e.x, 5, FW - 5), e.y - 2.4, '#ffd25e', 1, 1.4); }
    if (e.c && rarOf(e.c) === 4) {    // a legendary arrives
      for (let i = 0; i < 3; i++) fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now + i * .08, life: .7, r: 1.2 - i * .25, c: ['255,200,70', '255,120,220', '120,230,255'][i] }); fxAll.push({ k: 'wave', x: e.x, y: e.y, t: now, life: .6, r: 2.4, c: '255,225,130' });
      emit(20, i => { const a = i / 20 * TAU; return { x: e.x + Math.cos(a) * .9, y: e.y + Math.sin(a) * .6, vx: Math.cos(a) * .5, vy: rnd(-3, -1.4), ty: 'g', c: ['255,215,90', '255,130,225', '130,235,255'][i % 3], r: rnd(.1, .2), life: rnd(.5, 1), gr: 0 }; }); if (e.o !== 2) [523, 659, 784, 1047].forEach((f, i) => tone(f, .28, 'triangle', .045, 1, i * .06));
    } fxAll.push({ k: 'pillar', x: e.x, y: e.y, t: now, life: .4, r: .9, c: (PAL[e.o] || PAL[2]).glow }); fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .5, r: 1, c: (PAL[e.o] || PAL[2]).glow }); if (e.o !== 2) tone(e.o ? 660 : 520, .1, 'sine', .03, 1.4); if (e.c) sDep(e.c, e.x, e.o === 2 ? .75 : 1); }
  else if (e.k === 'cast') {
    if (e.c === 'rocket') { const lx = 9, ly = e.o === 2 ? 2.4 : FH - 3.6; fxAll.push({ k: 'glow', x: lx, y: ly, t: now, life: .4, r: 2.2, c: '255,190,90' }, { k: 'wave', x: lx, y: ly, t: now, life: .4, r: 1.8, c: '255,170,80' }); smoke(lx, ly, 8, .45, '170,160,170'); noise(1.3, .22); tone(180, 1.4, 'sawtooth', .04, 4.5); tone(420, 1.4, 'sine', .035, 3.4); addShake(.15); }
    if (e.o === myIdx()) fxAll.push({ k: 'comet', x: 9, y: FH + 2, x1: e.x, y1: e.y, t: now, life: .34, c: SPC[e.c] || '255,220,110' }); if (e.o !== 2) tone(760, .15, 'triangle', .05, 1.5); }
  else if (e.k === 'ban') { const dl = e.dl || 0; banners.push({ txt: e.b, s: e.s, t: now + dl }); tone(e.b === 'ot' ? 330 : 520, .3, 'triangle', .07, 1.5, dl); tone(e.b === 'ot' ? 440 : 780, .35, 'triangle', .06, 1.2, .15 + dl); }
  else if (e.k === 'gift') { toast(U('giftT', { p: e.n })); tone(990, .12, 'triangle', .06); tone(1320, .14, 'triangle', .05, 1, .08); }
  else if (e.k === 'up') { toast(U('upT', { p: e.n, u: upName(e.u) })); tone(784, .14, 'triangle', .06); }
  else if (e.k === 'end') { const w = e.r === 'win'; party = { win: w, end: now + (w ? 7 : 5), nx: now + .2 }; if (w) { screenFlash(.35); fxAll.push({ k: 'rays', x: FW / 2, y: FH / 2, t: now, life: 2.5, r: 15, c: '255,225,130' }); } [0, .15, .3].forEach((d, i) => tone(w ? [523, 659, 784][i] : [392, 330, 262][i], .35, 'triangle', .08, 1, d)); }
  if (parts.length > 600) parts.splice(0, parts.length - 600); if (fxAll.length > 160) fxAll.splice(0, fxAll.length - 160); if (ground.length > 26) ground.splice(0, ground.length - 26);
}
// what the screen remembers about each fighter and shot between frames (to see a landing, a hit, a charge begin)
let uMem = new Map(), pMem = new Map(), kicks = new Map();

/* ------------------------------------------------------------------ sound */
let AC = null, soundOn = true;
try { soundOn = localStorage.getItem('ll-sound') !== 'off'; } catch (e) {}
function audio() { if (!AC && soundOn) try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} if (AC) sWork(); if (AC && AC.state !== 'running') AC.resume().catch(() => {}); }
// everything goes through one limiter, so a big fight stays clear and never crackles
let sBus = null;
function sOut() { if (!sBus) try { const c = AC.createDynamicsCompressor(), g = AC.createGain(); c.threshold.value = -14; c.knee.value = 10; c.ratio.value = 8; c.attack.value = .004; c.release.value = .16; g.gain.value = .75; c.connect(g).connect(AC.destination); sBus = c; } catch (e) { sBus = AC.destination; } return sBus; }
function tone(f, d, type = 'sine', v = .08, slide = 1, delay = 0) {
  if (!soundOn || !AC) return; try { const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (slide !== 1) o.frequency.exponentialRampToValueAtTime(Math.max(30, f * slide), t + d);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g).connect(sOut()); o.start(t); o.stop(t + d); } catch (e) {}
}
const NBUF = new Map();
function noise(d, v = .3) {
  if (!soundOn || !AC) return; try { const key = Math.round(d * 50); let b = NBUF.get(key); if (!b) { b = AC.createBuffer(1, Math.max(1, AC.sampleRate * d), AC.sampleRate); const c = b.getChannelData(0); for (let i = 0; i < c.length; i++) c[i] = (Math.random() * 2 - 1) * (1 - i / c.length) ** 2; NBUF.set(key, b); }
    const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = b; f.type = 'lowpass'; f.frequency.value = 700; g.gain.value = v; s.connect(f).connect(g).connect(sOut()); s.start(); } catch (e) {}
}

/* every card has a voice of its own, a weapon and a way to fall. All of it is worked out here in code, once, and kept as short clips:
   playing a clip is far cheaper on a phone than building the sound anew each time */
const SR = 24000, VOW = { a: [800, 1250, 2700], o: [480, 850, 2500], u: [330, 760, 2300], e: [520, 1850, 2600], i: [300, 2300, 3100], r: [420, 1300, 1750] };
const sN = (d, f0, f1, v, o) => ({ t: 'n', d, f0, f1, v, ...o }), sO = (w, d, f0, f1, v, o) => ({ t: 'o', w, d, f0, f1, v, ...o });
const sMet = (f, d, v, at = 0) => [1, 2.76, 5.4, 8.93].filter(m => f * m < 11000).map((m, i) => sO('s', d / (1 + i * .5), f * m, f * m * .995, v / (1 + i * .6), { at, a: .001, c: 2.5 }));
const sV = (o) => ({ t: 'v', ...o });    // a throat: syl = [from Hz, to Hz, seconds, first vowel, last vowel, gap after]
function sLayer(b, L) {
  const at = Math.floor((L.at || 0) * SR);
  if (L.t === 'v') {
    let p = at; const z = L.z || 1, br = L.br == null ? .12 : L.br, gr = L.gr || 0, gf = L.gf || 28, v = L.v || 1;
    for (const [f0, f1, d, a, e, gap] of L.syl) {
      const n = Math.floor(d * SR), A = VOW[a], E = VOW[e || a], st = [0, 0, 0, 0, 0, 0]; let ph = 0, gp = Math.random(), jit = 0, c1 = 0, c2 = 0, c3 = 0, r = 0;
      const co = [0, 0, 0], g = [1, .65, .32], bw = [90, 120, 190].map(q => q * z * (1 + br));
      for (let i = 0; i < n && p + i < b.length; i++) {
        const k = i / n; if (i % 32 === 0) { jit = (Math.random() - .5) * (.015 + gr * .06); for (let j = 0; j < 3; j++) co[j] = 2 * Math.cos(TAU * Math.min(10500, (A[j] + (E[j] - A[j]) * k) * z) / SR); }
        const hump = 1 + (L.up == null ? .12 : L.up) * Math.sin(k * Math.PI), f = f0 * Math.pow(f1 / f0, k) * hump * (1 + jit + (L.vb ? L.vb * Math.sin(TAU * (L.vf || 7) * i / SR) : 0)); ph += f / SR; if (ph >= 1) ph -= 1; gp += gf * (1 + jit * 4) / SR;
        let s = (1 - 2 * ph) * (1 - br) * .5 + (Math.random() * 2 - 1) * br; if (gr) s *= 1 - gr * (.5 + .5 * Math.sin(TAU * gp));
        let o = 0; for (let j = 0; j < 3; j++) { r = Math.exp(-Math.PI * bw[j] / SR); const y = s * (1 - r) + co[j] * r * st[j * 2] - r * r * st[j * 2 + 1]; st[j * 2 + 1] = st[j * 2]; st[j * 2] = y; o += y * g[j]; }
        b[p + i] += o * v * 2.2 * Math.min(1, k / .08, (1 - k) / (L.rl || .35));
      }
      p += n + Math.floor((gap || 0) * SR);
    } return;
  }
  const n = Math.min(b.length - at, Math.floor(L.d * SR)), a = Math.max(1, (L.a || .002) * SR), c = L.c || 2; let ph = 0, mp = 0, z1 = 0, z2 = 0, g = 0, h = 0, k2 = 1 / (L.q || .8), am = 0;
  for (let i = 0; i < n; i++) {
    const k = i / n, f = L.f0 * Math.pow(L.f1 / L.f0, k); let s;
    if (L.t === 'n') {
      if (i % 16 === 0) { g = Math.tan(Math.PI * Math.min(f, SR * .45) / SR); h = 1 / (1 + g * (g + k2)); }
      const x = Math.random() * 2 - 1, v3 = x - z2, v1 = h * (z1 + g * v3), v2 = z2 + g * v1; z1 = 2 * v1 - z1; z2 = 2 * v2 - z2; s = L.m === 'l' ? v2 : L.m === 'h' ? x - k2 * v1 - v2 : v1 * 1.4;
    } else { mp += f * (L.fr || 1) / SR; ph += f / SR + (L.fm ? L.fm * (1 - k) * Math.sin(TAU * mp) * f / SR : 0) + (L.jt && i % 40 === 0 ? (Math.random() - .5) * L.jt : 0); const q = ph - Math.floor(ph); s = L.w === 's' ? Math.sin(TAU * q) : L.w === 't' ? 4 * Math.abs(q - .5) - 1 : L.w === 'q' ? (q < .5 ? .6 : -.6) : 1 - 2 * q; }
    if (L.am) { am += L.am / SR; s *= .5 + .5 * Math.sin(TAU * am); } if (L.dr) s = Math.tanh(s * L.dr);
    b[at + i] += s * L.v * Math.min(1, i / a) * Math.pow(1 - k, c);
  }
}
const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i)).flat();
const SFX = {
  // blows
  sword: () => [sN(.12, 5200, 1900, .6, { q: 1.3 }), ...sMet(2150, .24, .3, .02)], bigsword: () => [sN(.2, 3000, 700, .9, { q: 1.1 }), ...sMet(1240, .4, .34, .04), sO('s', .14, 170, 60, .6, { at: .04 })],
  blunt: () => [sO('s', .16, 200, 58, 1), sN(.07, 1100, 300, .7, { m: 'l' })], fist: () => [sO('s', .1, 260, 85, .8), sN(.05, 2100, 600, .7)], spear: () => [sN(.11, 3200, 6000, .7, { q: 2, a: .02 }), sO('t', .06, 480, 190, .5, { at: .06 })],
  axe: () => [sN(.12, 2600, 700, .6, { a: .03 }), sO('q', .06, 340, 130, .7, { at: .05 }), sN(.05, 1900, 900, .8, { at: .05 })], bite: () => [sN(.03, 2800, 1700, .9), sN(.06, 1500, 500, 1, { at: .05 }), sO('s', .08, 300, 110, .6, { at: .05 })],
  claw: () => rep(3, i => sN(.07, 5200 - i * 700, 2400, .8, { q: 1.6, at: i * .035, a: .006 })), scythe: () => [sN(.32, 1300, 7000, .8, { q: 2.4, a: .1, c: 1.4 }), ...sMet(1580, .45, .26, .12)], bone: () => rep(3, i => sO('t', .05, [980, 740, 1150][i], [900, 690, 1060][i], .7, { at: i * .045, c: 3 })),
  stomp: () => [sO('s', .34, 118, 36, 1.2, { dr: 1.6 }), sN(.22, 620, 110, .8, { m: 'l' }), sN(.12, 2400, 900, .16, { at: .03 })], whip: () => [sN(.12, 1500, 7500, .5, { q: 2, a: .06, c: 1 }), sN(.04, 6500, 3500, 1.2, { at: .1 })],
  drum: () => [sO('s', .42, 165, 58, 1.2, { dr: 1.4 }), sN(.04, 1700, 700, .6), sO('s', .3, 250, 120, .3)], flute: () => [sO('s', .16, 880, 880, .5, { a: .03, c: 1 }), sO('s', .24, 1175, 1175, .5, { at: .13, a: .03, c: 1 }), sN(.34, 2500, 2500, .08, { q: 3, a: .03 })],
  broom: () => [sN(.2, 2300, 4600, .7, { q: .8, a: .06 }), sO('t', .06, 420, 260, .3, { at: .1 })], drill: () => [sO('w', .2, 95, 130, .7, { am: 44, dr: 2, c: .7 }), sN(.2, 3200, 2600, .35, { am: 44, c: .7 })], staff: () => [sN(.12, 2100, 3700, .4, { a: .03 }), sO('t', .1, 620, 330, .8, { at: .06 })],
  slap: () => [sN(.09, 1700, 500, 1), sO('s', .16, 190, 420, .5, { at: .02 })], horn: () => [sO('w', .1, 180, 90, .8, { dr: 2 }), sO('s', .2, 130, 44, 1), sN(.1, 900, 300, .7)],
  // shots
  bow: () => [sO('t', .15, 360, 150, .7, { c: 3 }), sN(.18, 2400, 6000, .55, { q: 2, a: .03 })], xbow: () => [sO('q', .05, 240, 100, .6), sO('t', .12, 460, 170, .7, { c: 3 }), sN(.2, 2000, 6500, .7, { q: 2, a: .02 })], sling: () => [sN(.16, 1300, 4200, .7, { q: 2, a: .07 }), sO('t', .05, 700, 260, .6, { at: .11 })],
  puff: () => [sN(.1, 1900, 900, 1, { q: 2.5, a: .008 }), sO('s', .06, 620, 300, .4)], gun: () => [sN(.32, 4200, 260, 1.3, { m: 'l', dr: 1.6 }), sO('s', .22, 190, 44, 1), sN(.03, 7000, 4000, .8)], cannon: () => [sN(.4, 2000, 110, 1.2, { m: 'l', dr: 1.5 }), sO('s', .42, 132, 34, 1.3, { dr: 1.7 })],
  cannonXL: () => [sN(.85, 2600, 70, 1.4, { m: 'l', dr: 2 }), sO('s', .8, 112, 26, 1.6, { dr: 2.2 }), sN(.06, 6000, 2500, .9), sN(.6, 900, 200, .4, { at: .12, a: .08 })], mortar: () => [sO('s', .2, 330, 80, 1.2, { c: 1.6 }), sN(.14, 800, 220, .7, { m: 'l' })],
  zap: () => [sO('w', .24, 1700, 260, .6, { jt: .7, am: 95, c: 1.2 }), sN(.22, 6000, 2400, .7, { am: 130, q: 1 }), sO('q', .05, 2600, 700, .4)], fireb: () => [sN(.36, 480, 1900, 1.1, { q: .7, a: .07, c: 1.5 }), sO('w', .22, 130, 55, .3, { a: .03 }), sN(.3, 3500, 5500, .16, { am: 38, a: .05 })],
  magic: () => [sO('s', .22, 820, 1500, .6, { fm: 1.4, fr: 2, a: .01 }), ...rep(3, i => sO('s', .14, 1750 + i * 520, 1900 + i * 520, .28, { at: .05 + i * .045 }))], hex: () => [sO('t', .3, 560, 190, .8, { fm: 2.4, fr: 1.5, a: .02 }), sN(.24, 900, 2200, .3, { q: 3, a: .05 })],
  ice: () => [...sMet(3350, .32, .4), sN(.18, 8500, 6000, .4, { m: 'h' }), sO('s', .12, 2400, 1500, .3)], water: () => [sN(.26, 1700, 500, .8, { a: .03 }), ...rep(3, i => sO('s', .07, 380 + i * 130, 850 + i * 190, .5, { at: .03 + i * .05, a: .01 }))], acid: () => [sN(.12, 2700, 800, .8, { q: 1.6 }), ...rep(3, i => sO('s', .06, 260 + i * 90, 640 + i * 110, .6, { at: .06 + i * .05, a: .008 }))],
  wind: () => [sN(.45, 480, 1700, 1, { q: 1.7, a: .16, c: 1.2 }), sN(.4, 2400, 4200, .2, { a: .14 })], beam: () => [sO('w', .34, 640, 700, .3, { a: .05, c: 1 }), sO('w', .34, 646, 712, .3, { a: .05, c: 1 }), sN(.34, 4200, 5200, .24, { q: 2, a: .05, c: 1 })], stoneT: () => [sN(.2, 700, 220, .9, { a: .03 }), sO('s', .16, 170, 70, .8, { at: .04 })],
  // coming down, moving, falling
  thud: () => [sO('s', .16, 150, 52, .9), sN(.12, 900, 220, .5, { m: 'l' }), sN(.16, 3200, 1500, .16, { at: .02, a: .02 })], build: () => [...rep(3, i => [sO('q', .045, 420 - i * 30, 210, .55, { at: i * .12 }), sN(.04, 2600, 1200, .6, { at: i * .12 })]), sO('s', .26, 120, 40, 1.2, { at: .38, dr: 1.4 }), sN(.2, 800, 160, .8, { m: 'l', at: .38 })],
  gallop: () => rep(6, i => { const at = [0, .09, .18, .4, .49, .58][i]; return [sO('s', .07, 210, 90, .8, { at }), sN(.05, 1300, 500, .6, { at })]; }), rush: () => [sN(.45, 400, 2600, 1, { q: 1.2, a: .3, c: .8 })], gear: () => rep(4, i => [sO('q', .03, 700 + (i % 2) * 160, 420, .5, { at: i * .07 }), ...sMet(1900 + i * 140, .06, .2, i * .07)]),
  fallM: () => [sV({ syl: [[185, 82, .34, 'a', 'u']], br: .3 }), sO('s', .16, 130, 50, .5, { at: .22 })], fallW: () => [sV({ syl: [[390, 190, .32, 'a', 'o']], z: 1.17, br: .28 }), sO('s', .12, 140, 60, .4, { at: .2 })], fallK: () => [sV({ syl: [[480, 250, .26, 'a', 'u']], z: 1.32, br: .22 }), sO('s', .1, 150, 70, .4, { at: .18 })],
  fallG: () => [sV({ syl: [[110, 42, .75, 'o', 'u']], z: .76, br: .35, gr: .5 }), sO('s', .5, 92, 28, 1.3, { at: .5, dr: 1.8 }), sN(.4, 600, 90, .9, { m: 'l', at: .5 })], fallB: () => [...rep(9, i => sO('t', .05, 620 + ((i * 397) % 700), 560 + ((i * 397) % 600), .6, { at: i * .045 + (i * 31 % 7) * .004, c: 3 })), sN(.3, 2400, 900, .2)],
  fallS: () => [...rep(6, i => sN(.12, 1400 - i * 130, 300, .8, { at: i * .06 })), sO('s', .4, 105, 32, 1, { at: .1, dr: 1.5 })], fallH: () => [...rep(6, i => [sO('q', .05, 380 - i * 28, 130, .5, { at: i * .055 }), sN(.08, 2100 - i * 200, 600, .7, { at: i * .055 })]), sO('s', .5, 100, 30, 1.2, { at: .28, dr: 1.6 }), sN(.45, 900, 120, .9, { m: 'l', at: .28 })],
  fallP: () => [sO('s', .22, 1250, 320, .7, { fm: .8, fr: 2 }), sN(.2, 2600, 900, .5, { a: .02 })],
  // spells
  boomF: () => [sN(.7, 3200, 90, 1.3, { m: 'l', dr: 1.7 }), sO('s', .6, 120, 30, 1.4, { dr: 1.8 }), sN(.7, 1400, 2600, .3, { at: .08, am: 31, a: .05 })], boomI: () => [...rep(7, i => sMet(2300 + ((i * 611) % 2300), .34, .2, i * .035)), sN(.45, 9000, 5000, .5, { m: 'h' }), sO('s', .2, 160, 60, .7)], boomE: () => [sN(.09, 9000, 3000, 1.4), sN(.75, 2600, 100, 1.2, { m: 'l', at: .03, dr: 1.6 }), sO('w', .3, 2100, 120, .6, { jt: .8, am: 80 }), sO('s', .6, 95, 28, 1, { at: .05, dr: 1.6 })],
  gale: () => [sN(1.2, 300, 1500, 1, { q: 2.2, a: .35, c: 1.1 }), sN(1.1, 900, 2900, .5, { q: 2.8, a: .4, am: 5, c: 1 })], balm: () => rep(5, i => [sO('s', .55, [523, 659, 784, 1047, 1319][i], [523, 659, 784, 1047, 1319][i], .4, { at: i * .07, a: .01 }), sO('s', .3, [1046, 1318, 1568, 2094, 2638][i], [1046, 1318, 1568, 2094, 2638][i], .12, { at: i * .07 })]),
  wood: () => [sO('q', .08, 260, 90, .7), sO('s', .3, 140, 44, 1.2), ...rep(4, i => sN(.07, 1900 - i * 260, 600, .7, { at: .03 + i * .055 }))], rocks: () => [sO('s', .9, 78, 30, 1.3, { dr: 2, am: 13, c: 1 }), sN(.95, 500, 130, 1, { m: 'l', am: 17, c: 1 }), ...rep(5, i => sN(.09, 1500, 420, .5, { at: .1 + i * .13 }))], volley: () => rep(9, i => [sN(.15, 5200, 2100, .5, { q: 2.4, at: i * .035, a: .03 }), sO('t', .04, 360 + i * 22, 170, .4, { at: .1 + i * .035 })]),
  brass: () => [[196, 0, .22], [262, .2, .2], [330, .38, .55]].flatMap(([f, at, d]) => [sO('w', d, f, f * 1.01, .5, { at, a: .03, c: .7, dr: 1.4 }), sO('w', d, f * 1.006, f * 1.5 / 1.5, .4, { at, a: .03, c: .7 })]), brew: () => [sN(.7, 700, 420, .4, { a: .1 }), ...rep(8, i => sO('s', .08, 190 + ((i * 83) % 190), 430 + ((i * 97) % 330), .6, { at: i * .08, a: .012 }))], splash: () => [sN(.7, 2300, 420, 1.1, { a: .02 }), sO('s', .25, 190, 70, .8), ...rep(5, i => sO('s', .06, 480 + i * 120, 1000 + i * 160, .35, { at: .12 + i * .06, a: .01 }))],
  spellM: () => [sO('s', .5, 420, 1250, .6, { fm: 1.8, fr: 1.5, a: .04, c: 1.2 }), ...rep(5, i => sO('s', .2, 1150 + i * 330, 1250 + i * 330, .25, { at: .12 + i * .06 }))], spellD: () => [sO('t', .75, 330, 84, .8, { fm: 3, fr: .5, a: .05, c: 1.1 }), sN(.7, 500, 1800, .4, { q: 3.4, a: .3, c: 1 })], cardS: () => [sN(.05, 5200, 2600, .8), sO('t', .05, 520, 230, .7, { at: .045 }), sN(.07, 1500, 600, .8, { at: .045 })],
  flareS: () => [sN(.55, 1300, 6200, .5, { q: 4, a: .05, c: .8 }), sO('s', .5, 700, 2700, .3, { c: .7 }), sN(.3, 3500, 900, 1, { at: .5 })], roll: () => [sO('s', .7, 90, 62, 1.2, { am: 11, c: .8, dr: 1.5 }), sN(.7, 640, 380, .8, { am: 11, c: .8 })]
};
// throats: how each kind of creature calls. q = a card's own pitch, n = its own number, so no two sound the same
const pickV = (n, a) => a[n % a.length];
const VOXT = {
  m: (q, n) => [sV({ syl: pickV(n, [[[135, 165, .13, 'o', 'a', .03], [190, 120, .3, 'a', 'a']], [[170, 205, .34, 'a', 'o']], [[150, 180, .1, 'u', 'a', .04], [175, 170, .1, 'e', 'a', .03], [200, 130, .24, 'a', 'o']], [[215, 130, .32, 'e', 'a']]]).map(s => [s[0] * q, s[1] * q, ...s.slice(2)]), br: .16, gr: n % 3 ? 0 : .25 })],
  w: (q, n) => [sV({ syl: pickV(n, [[[290, 420, .11, 'i', 'a', .02], [440, 290, .25, 'a', 'a']], [[330, 450, .3, 'a', 'e']], [[380, 300, .12, 'e', 'i', .03], [410, 480, .2, 'a', 'a']], [[460, 300, .3, 'i', 'a']]]).map(s => [s[0] * q, s[1] * q, ...s.slice(2)]), z: 1.17, br: .14 })],
  k: (q, n) => [sV({ syl: pickV(n, [[[420, 560, .11, 'i', 'a', .02], [590, 480, .18, 'a', 'i']], [[480, 640, .26, 'e', 'a']], [[520, 460, .09, 'a', 'a', .03], [540, 620, .19, 'i', 'a']]]).map(s => [s[0] * q, s[1] * q, ...s.slice(2)]), z: 1.33, br: .1 })],
  G: (q, n) => [sV({ syl: pickV(n, [[[72, 98, .22, 'o', 'a', .02], [102, 58, .5, 'a', 'o']], [[88, 60, .7, 'a', 'u']], [[66, 104, .6, 'u', 'a']]]).map(s => [s[0] * q, s[1] * q, ...s.slice(2)]), z: .76, br: .24, gr: .5, gf: 24 }), sO('s', .5, 62 * q, 40, .35, { a: .05 })],
  r: (q, n) => [sV({ syl: [[620 * q, 980 * q, .09, 'e', 'i', .02], [1050 * q, 520 * q, .26, 'i', 'a']], z: 1.25, br: .3, gr: .55, gf: 42 + n % 9, up: .25 })], R: (q, n) => [sV({ syl: [[95 * q, 175 * q, .25, 'o', 'a'], [180 * q, 62 * q, .75, 'a', 'o']], z: .78, br: .42, gr: .75, gf: 30 + n % 8, up: .2 }), sN(.95, 380, 700, .22, { a: .15, am: 27 })],
  d: (q, n) => [sV({ syl: [[330 * q, 620 * q, .16, 'r', 'a'], [600 * q, 260 * q, .3, 'a', 'e']], z: 1.1, br: .34, gr: .6, gf: 36 + n % 7 }), sN(.3, 900, 2600, .2, { a: .1, at: .12 })], D: (q, n) => [sV({ syl: [[120 * q, 260 * q, .28, 'r', 'a'], [270 * q, 84 * q, .7, 'a', 'o']], z: .86, br: .42, gr: .7, gf: 33 + n % 6 }), sN(.7, 420, 2100, .4, { a: .3, at: .25 })],
  b: (q, n) => [sV({ syl: [[1250 * q, 1750 * q, .1, 'i', 'e', .04], [1850 * q, 950 * q, .32, 'i', 'a']], z: 1.4, br: .25, gr: .3, gf: 60 })], t: (q, n) => rep(4, i => sO('s', .06, (2900 + (i * 700) % 1300) * q, (4300 - (i * 300) % 900) * q, .5, { at: i * .075, a: .01, fm: .5, fr: .5 })),
  i: (q, n) => [sV({ syl: [560, 690, 610, 760].map((f, i) => [f * q, f * .82 * q, .075, i % 2 ? 'i' : 'e', 'a', .035]), z: 1.4, br: .15, gr: .35, gf: 50 })], g: (q, n) => [sV({ syl: [[260 * q, 420 * q, .35, 'u', 'o'], [420 * q, 210 * q, .5, 'o', 'u']], z: 1.02, br: .5, vb: .05, vf: 6 }), sN(.8, 900, 2300, .16, { q: 4, a: .3 })],
  s: (q, n) => [...rep(6, i => sO('t', .045, (820 + (i * 353) % 620) * q, (760 + (i * 353) % 560) * q, .6, { at: i * .05, c: 3 })), sV({ syl: [[150 * q, 110 * q, .34, 'e', 'a']], z: 1.1, br: .7, gr: .6, v: .8, at: .08 })], z: (q, n) => [sO('w', .4, 190 * q, 240 * q, .6, { am: 23, a: .06, c: .8 }), sO('w', .4, 196 * q, 232 * q, .5, { a: .06, c: .8 })],
  f: (q, n) => [sV({ syl: [[125 * q, 175 * q, .13, 'o', 'e', .05], [155 * q, 120 * q, .26, 'e', 'o']], z: .95, br: .08, gr: .85, gf: 48 + n % 9 })], h: (q, n) => [sV({ syl: [[620 * q, 1020 * q, .16, 'i', 'e'], [1000 * q, 380 * q, .6, 'e', 'a']], z: 1.02, br: .24, vb: .1, vf: 13, gr: .2 })],
  e: (q, n) => [sV({ syl: [[260 * q, 620 * q, .22, 'u', 'a'], [640 * q, 430 * q, .55, 'a', 'e']], z: .92, br: .25, gr: .5, gf: 70 }), sO('w', .7, 300 * q, 480 * q, .2, { a: .1, dr: 2, c: 1 })], c: (q, n) => [sV({ syl: [[150 * q, 260 * q, .16, 'r', 'a'], [250 * q, 105 * q, .45, 'a', 'o']], z: .94, br: .4, gr: .7, gf: 34 })],
  p: (q, n) => [sO('s', .12, 700 * q, 1500 * q, .6, { a: .01, fm: .6, fr: 2 }), sO('s', .16, 1100 * q, 2100 * q, .5, { at: .1, a: .01, fm: .6, fr: 2 })], x: (q, n) => [sN(.55, 420 * q, 190, 1, { q: 2, am: 21, a: .05, c: 1 }), sO('s', .5, 70 * q, 42, 1, { am: 21, dr: 2, c: 1 }), sV({ syl: [[74 * q, 52 * q, .55, 'o', 'u']], z: .7, br: .5, gr: .6, v: .8 })],
  a: (q, n) => [...SFX.gear(), sO('w', .4, 70 * q, 118 * q, .5, { am: 19, dr: 2, a: .05, c: 1, at: .1 })], u: (q, n) => [sV({ syl: [[115 * q, 170 * q, .2, 'u', 'o'], [172 * q, 92 * q, .45, 'o', 'u']], z: .84, br: .2, gr: .35 })], S: (q, n) => [sN(.6, 6200 * q, 7600, .8, { m: 'h', a: .15, am: 9, c: 1 }), sV({ syl: [[190 * q, 120 * q, .4, 'r', 'a']], z: .9, br: .6, gr: .6, v: .6 })]
};
// card: throat, weapon. A building has the sound of what lives in it; a crowd calls together
const SND = {}; `guard m sword,sling k sling,raptors r bite,drakes d claw,trike R horn,potter m mortar,dragon D fireb,blade m sword,hut B bow,giant G stomp,rider h spear,ptero b claw,nest B.r,mage w ice,hunter m puff,healer o staff,assassin w sword,trex R bite,elder D fireb,catapult B.a stoneT,lancer h spear,ankylo R stomp,sapper k mortar,drummer m drum,paladin m bigsword,firebirds b fireb,mother r bite,spears m spear,wall B,cannon B.a cannon,pouncer c claw,bats t bite,shaman o zap,forge B.fireb fireb,turtle f blunt,balloon a mortar,golem x stomp,pebble x blunt,mole i claw,geckos r bite,crypt B.s,lair B.d,slingtower B.k sling,caller w fireb,boneking s bigsword,batcave B.t,tigerden B.c,knighthall B.m,general m bigsword,brachio R stomp,workshop B.x,barracks B.m,portal B.i,hive B.z,witch w hex,herder k whip,pump B.water,warlord G blunt,ghost g sword,magma x fireb,cart a cannonXL,maiden w bow,sundrake D beam,countess w claw,piercer w bow,angler m whip,toadmum w hex,everbird b fireb,logger m axe,ironhorse h bigsword,drumgiant G drum,hydra D fireb,elephant e stomp,foxlady w magic,puppeteer w ice,boxer m fist,serpent S bite,stego R stomp,ramhead u horn,rattan m spear,kiteboy k zap,snowman k ice,kiln B.fireb,bigbow B.a xbow,fanboy k wind,icespirit p ice,firespirit p fireb,cannoneer G cannon,axeman m axe,monk o fist,dasher m sword,archqueen w bow,spitter r acid,darkrider h blunt,zaptower B.zap zap,cage B.G,tunnel B.i,mountaingod G stomp,seagod o water,wrestler G fist,digger k blunt,rock B,lampgirl w fireb,owleye w bow,sniffer r bite,windlord G stomp,firejug m fireb,dawndrake D magic,beacon B.fireb fireb,windmill B.wind,mirrorknight m sword,holyguard w blunt,moonblade w sword,reaper g scythe,spellsage o magic,trapper w xbow,sealstone B.x,sealgod G stomp,sparkspirit p zap,healspirit p magic,potboy k mortar,axegirl w axe,bonearmy s bone,darter k puff,irondrake d claw,prince k bow,ram m blunt,shotgun m gun,driller m drill,runegiant G stomp,bombtower B mortar,buffalo u horn,brothers m axe,bowler G stoneT,stormdrake D zap,rebels m spear,lassogirl h whip,cannoncart a cannon,shieldline m sword,ricepot B.brew,smith m blunt,herald k staff,bodyguard m sword,bigbro G fist,cartgun B.a cannon,toadboy k sling,toadking f stomp,tadjar B.f,toadgirl w flute,ptoad f slap,gulper f slap,sweeper o broom,warden m bigsword,puppet i fist,clay m sword,warlady w sword,toad f slap,egg p,stoneguard x stomp,skel s bone,imp i claw,recruit m spear,wasp z puff,raider m axe,ember p fireb`.split(',').forEach(x => { const [k, v, w] = x.split(' '); SND[k] = [v, w || '']; });
const SPS = {}; `boomF fire cracker meteor rocket digbomb,boomI freeze snowball,boomE thunder judge,gale tornado bigwind turnwind,balm spring recall sunray,wood barrel rollbarrel vines reinforce,roll roll,rocks quake geyser,volley arrows,brass rage,brew poison mud acid,splash shower surge,spellM twin ward mirrorcoat fusion copycat,spellD mindtake blackhole smoke,cardS mirrortrap pitfall snare nullify,flareS flare`.split(',').forEach(x => { const [n, ...k] = x.split(' '); k.forEach(q => SPS[q] = n); }); Object.assign(SPS, { impstorm: 'v:imp', graves: 'v:skel', flyby: 'v:dragon' });
const hashK = k => { let h = 7; for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
function sMake(name) {
  let L; if (name[0] === 'v' && name[1] === ':') { const k = name.slice(2), t = (SND[k] || ['m'])[0], n = hashK(k), T = t.startsWith('B.') ? t.slice(2) : t; const old = T === 'o', F = VOXT[old ? 'm' : T]; L = F ? F((.88 + n % 25 / 100) * (old ? .8 : 1), n >>> 5) : (SFX[T] || SFX.thud)(); } else L = (SFX[name] || SFX.thud)();
  L = L.flat(); let len = 0; for (const q of L) len = Math.max(len, (q.at || 0) + (q.t === 'v' ? q.syl.reduce((s, y) => s + y[2] + (y[5] || 0), 0) : q.d)); const b = new Float32Array(Math.ceil((len + .02) * SR)); L.forEach(q => sLayer(b, q));
  // a phone speaker is deaf under about 300 Hz: give the deep sounds overtones it can play, then set all to the same loudness as heard there
  let p0 = 1e-6; for (const x of b) p0 = Math.max(p0, Math.abs(x)); const K = Math.exp(-TAU * 320 / SR), hp = src => { const o = new Float32Array(src.length); let a = 0, z = 0, c = 0, y = 0; for (let i = 0; i < src.length; i++) { a = K * (a + src[i] - z); z = src[i]; y = K * (y + a - c); c = a; o[i] = y; } return o; };
  const loud = f => { let m = 1e-6; const w = SR / 20; for (let i = 0; i < f.length; i += w / 2) { let q = 0; const e = Math.min(f.length, i + w); for (let j = i; j < e; j++) q += f[j] * f[j]; m = Math.max(m, Math.sqrt(q / w)); } return m; };
  const all = loud(b), mid = loud(hp(b)); if (mid < all * .6) { const h = hp(Float32Array.from(b, x => { const q = x / p0; return Math.tanh(5 * q + 2.2 * q * q) * p0; })), k = Math.min(1.6, (all * .6 - mid) / loud(h) * 1.2); for (let i = 0; i < b.length; i++) b[i] += h[i] * k; }
  let pk = 1e-6; for (const x of b) pk = Math.max(pk, Math.abs(x)); const g = Math.min(2 / pk, .24 / loud(hp(b)), .5 / loud(b));
  for (let i = 0; i < b.length; i++) { const x = b[i] * g; b[i] = Math.abs(x) < .6 ? x : Math.sign(x) * (.6 + .38 * Math.tanh((Math.abs(x) - .6) / .38)); } return b;
}
const SBUF = new Map(), sLast = {}; let sLive = 0, sHot = 0, sHotT = 0;
// clips are worked out beside the game (in a worker), so a new card never makes the picture stop; without a worker it is done here
let sWk = null; const sAsk = new Map();
const sPut = (name, f) => { const b = AC.createBuffer(1, f.length, SR); b.getChannelData(0).set(f); SBUF.set(name, b); return b; };
function sWork() {
  if (sWk) return; sWk = { w: null, on: 1 }; const off = () => { sWk = { w: null, on: 0 }; sAsk.clear(); };
  try {
    const el = [...document.scripts].find(e => /lanterns\.js/.test(e.src)); if (!el || !window.Worker) return off();
    fetch(el.src).then(r => r.ok ? r.text() : Promise.reject()).then(tx => {
      const a = tx.indexOf('\nconst SR = 24000'), z = tx.indexOf('\nconst SBUF = new Map'); if (a < 0 || z < a) return off();
      const w = new Worker(URL.createObjectURL(new Blob(['const TAU = Math.PI * 2;' + tx.slice(a, z) + '\nonmessage = e => { const f = sMake(e.data); postMessage([e.data, f], [f.buffer]); };'], { type: 'text/javascript' })));
      w.onmessage = e => { const [n, f] = e.data, L = sAsk.get(n) || []; sAsk.delete(n); if (!AC) return; sPut(n, f); for (const [o, t] of L) if (AC.currentTime - t < .3) snd(n, { ...o, gap: 0 }); };
      w.onerror = off; sWk = { w, on: 1 }; for (const n of sAsk.keys()) w.postMessage(n);
    }).catch(off);
  } catch (e) { off(); }
}
// the clip, or null while it is being made (o: play it as soon as it is there)
function sBuf(name, o) {
  const b = SBUF.get(name); if (b || !AC) return b; sWork(); if (!sWk.on) return sPut(name, sMake(name));
  let L = sAsk.get(name); if (!L) { sAsk.set(name, L = []); if (sWk.w) sWk.w.postMessage(name); } if (o && L.length < 4) L.push([o, AC.currentTime]); return null;
}
// o: v loudness, x where on the field, r speed (and pitch), dl delay, gap the shortest wait before the same sound again, low: may be dropped in a crowd
function snd(name, o = {}) {
  if (!soundOn || !AC || AC.state !== 'running') return; const t = AC.currentTime; if (sLive > (o.low ? 12 : 22) || t - (sLast[name] == null ? -9 : sLast[name]) < (o.gap == null ? .07 : o.gap)) return;
  try {
    const bf = sBuf(name, o); sLast[name] = t; if (!bf) return; let v = o.v || .3; if (o.low) { sHot = sHot * Math.exp((sHotT - t) * 4) + 1; sHotT = t; v /= Math.sqrt(1 + sHot * .35); }
    const s = AC.createBufferSource(), g = AC.createGain(); s.buffer = bf; s.playbackRate.value = (o.r || 1) * (.96 + Math.random() * .08); g.gain.value = v; let e = s.connect(g);
    if (o.x != null && AC.createStereoPanner) { const p = AC.createStereoPanner(); p.pan.value = clamp((o.x - FW / 2) / FW * 1.1, -.6, .6); e = e.connect(p); } e.connect(sOut()); sLive++; s.onended = () => { sLive--; }; s.start(t + (o.dl || 0));
  } catch (e) {}
}
const isB = k => CARDS[k].kind === 'bld';
// a card comes down: the ground, then its call (a crowd calls with several voices)
function sDep(k, x, v = 1) {
  k = baseOf(k); const d = CARDS[k]; if (!d) return; if (d.kind === 'spell') return snd(SPS[k] || 'spellM', { v: .45 * v, x });
  const big = d.r >= .8, q = SND[k] || ['m', '']; if (isB(k)) { snd('build', { v: .42 * v, x, gap: .1 }); if (q[0].length > 1) snd('v:' + k, { v: .3 * v, x, dl: .45 }); return; }
  if (!d.air) snd(big ? 'stomp' : 'thud', { v: (big ? .4 : .24) * v, x }); const m = d.n >= 5 ? 4 : d.n >= 2 ? Math.min(3, d.n) : 1; for (let i = 0; i < m; i++) snd('v:' + k, { v: (m > 1 ? .3 : .46) * v, x, r: [1, 1.12, .9, 1.22][i], dl: .05 + i * .07, gap: 0 });
}
function sHit(k, x, foe, gr) { k = baseOf(k); const w = (SND[k] || [0, 'blunt'])[1], d = CARDS[k]; if (!w) return; const big = d.r >= .8 || w === 'cannonXL'; snd(w, { v: (big ? .3 : d.r < .35 ? .12 : .2) * (foe ? .85 : 1), x, low: !big, gap: w === 'beam' || w === 'drill' ? .55 : .07, r: clamp(1.18 - d.r * .3 - (gr || 0) * .01, .8, 1.15) }); }
function sFall(k, x, boss) {
  k = baseOf(k); const d = CARDS[k], t = (SND[k] || ['m'])[0]; if (!d) return; if (boss) return snd('fallG', { v: .6, x, r: .85 });
  const n = isB(k) ? 'fallH' : { m: 'fallM', o: 'fallM', w: 'fallW', k: 'fallK', G: 'fallG', s: 'fallB', x: 'fallS', a: 'fallH', p: 'fallP', g: 'fallP', z: 'fallP' }[t]; if (n) snd(n, { v: d.r >= .8 ? .42 : .24, x, low: d.r < .8, gap: .09, r: t === 'o' ? .85 : 1 }); else snd('v:' + k, { v: d.r >= .8 ? .36 : .2, x, low: d.r < .8, r: .7, gap: .09 });
}
// the card window: hear the call, then the weapon
function sCard(k) { audio(); const go = () => { sDep(k, null); const w = (SND[baseOf(k)] || [])[1]; if (w) snd(w, { v: .3, dl: .75, gap: 0 }); }; if (AC && AC.state !== 'running') AC.resume().then(go).catch(() => {}); else go(); }

/* ------------------------------------------------------------------ rendering */
let RES = 1, resT = 0, resWas = 0, resOld = 1, resNo = 0, DP0 = 1;    // RES: share of the screen's own sharpness, lowered when frames take too long
try { const d = JSON.parse(localStorage.getItem('ll-res') || 'null'); if (d && d.r >= .55 && d.r < 1 && Date.now() - d.t < 7 * 864e5) RES = d.r; } catch (e) {}
function sizeCv() { DP0 = Math.min(devicePixelRatio || 1, 2); DPR = Math.max(Math.min(DP0, 1.1), DP0 * RES); cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); }
function tuneFx(T) {    // called every 1.5 s of play
  if (resT) { if (T < resT) return; resT = 0; if (fxMs > resWas * .93) { RES = resOld; resNo = 1; sizeCv(); } else try { localStorage.setItem('ll-res', JSON.stringify({ r: RES, t: Date.now() })); } catch (e) {} return; }    // no faster for it: give the sharp picture back
  if (fxMs > 21) { if (FXQ > .6) FXQ = Math.max(.35, FXQ - .22); else if (!resNo && RES > .6 && DPR > 1.15) { resOld = RES; resWas = fxMs; RES = RES > .8 ? .75 : .6; resT = T + 4; sizeCv(); } else if (FXQ > .35) FXQ = Math.max(.35, FXQ - .22); }
  else if (fxMs < 18 && FXQ < 1) FXQ = Math.min(1, FXQ + .08);
}
function resize() {
  W = innerWidth; H = innerHeight; sizeCv();
  const top = $('#top').hidden ? 0 : $('#top').offsetHeight, bot = $('#bar').hidden ? 0 : $('#bar').offsetHeight;
  TS = Math.max(4, Math.min(W / FW, (H - top - bot - 4) / FH)); OX = (W - TS * FW) / 2; OY = top + Math.max(0, (H - top - bot - TS * FH) / 2);
  // figures and the field are baked at the screen's own resolution
  const nP = Math.round(TS * DP0 * 4) / 4, nU = Math.round(TS * VS * DP0 * 4) / 4;
  if (nP !== PX || nU !== UPX) { PX = nP; UPX = nU; SPR.clear(); }
  drawBg(); barKey = '';
}
addEventListener('resize', resize);
// what a goal puts on the field: a ring and a flag at every bridge, stars on their way down and lying there
const TEAMC = [['#ffb52e', '255,190,70'], ['#b56cff', '190,120,255'], ['#e8ecf6', '225,232,250']];
function goalFloor(g, G, T) {
  if (!G.f) return;
  G.f.forEach(([o, p], i) => {
    const x = BR[i], y = 15, [c, rgb] = TEAMC[o < 0 ? 2 : o], wv = Math.sin(T * 4 + i) * .06; g.globalCompositeOperation = 'lighter'; glow(g, x, y, 2.3, rgb, .34 + .08 * Math.sin(T * 3 + i)); g.globalCompositeOperation = 'source-over';
    g.save(); g.translate(x, y); g.rotate(T * .25); g.strokeStyle = c; g.lineWidth = .1; g.setLineDash([.7, .35]); g.beginPath(); g.arc(0, 0, 2.05, 0, TAU); g.stroke(); g.setLineDash([]); g.restore();
    if (p > 0) { g.strokeStyle = '#ffffff'; g.lineWidth = .16; g.beginPath(); g.arc(x, y, 1.75, -Math.PI / 2, -Math.PI / 2 + TAU * p); g.stroke(); }
    const fx0 = x + BRW + .18; g.strokeStyle = INK; g.lineWidth = .05; E(g, fx0, y + .3, .24, .12, '#6a6078'); box(g, fx0 - .05, y - 1.5, .1, 1.8, .04, '#e8d8b0'); E(g, fx0, y - 1.54, .09, .09, GOLD);
    g.beginPath(); g.moveTo(fx0 + .05, y - 1.45); g.quadraticCurveTo(fx0 + .4, y - 1.6 + wv, fx0 + .95, y - 1.38 + wv); g.lineTo(fx0 + .78, y - 1.1 + wv); g.lineTo(fx0 + .95, y - .82 + wv); g.quadraticCurveTo(fx0 + .4, y - .98 + wv, fx0 + .05, y - .78); g.closePath(); g.fillStyle = c; g.fill(); g.stroke();
  });
}
// the two end zones of a run: chequered ground behind a glowing line
function endZones(g, T) {
  for (const m of [0, 1]) {
    const y0 = m ? 0 : FH - DASHY, y1 = m ? DASHY : FH, [c, rgb] = TEAMC[m], ln0 = m ? DASHY : FH - DASHY; g.fillStyle = `rgba(${rgb},.26)`; g.fillRect(0, y0, FW, y1 - y0);
    g.fillStyle = 'rgba(255,255,255,.13)'; for (let i = 0; i < 12; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) g.fillRect(i * 1.5, y0 + j * DASHY / 4, 1.5, DASHY / 4);
    g.globalCompositeOperation = 'lighter'; for (let i = 0; i < 6; i++) glow(g, 1.5 + i * 3, ln0, 2.1, rgb, .32 + .14 * Math.sin(T * 4 + i), .7); g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#ffffff'; g.fillRect(0, ln0 - .1, FW, .2); g.fillStyle = c; g.setLineDash([]); for (let i = -1; i < 12; i++) g.fillRect(((i * 1.6 + T * .8) % 19.2), ln0 - .1, .8, .2);
  }
}
// the treasure chest that stands in for the big lantern
function chestAt(g, t, T) {
  const P = PAL[t.team === 0 ? 0 : 2], hurt = t.hp / t.mh, sh = t.fl > 0 ? Math.sin(T * 60) * .05 : 0; g.save(); g.translate(t.x + sh, t.y - .2); g.strokeStyle = INK; g.lineWidth = .08; g.lineJoin = 'round';
  g.globalCompositeOperation = 'lighter'; glow(g, 0, -.7, 3, '255,205,80', .5 + .12 * Math.sin(T * 3)); g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(0, 1.05, 2, .5, 0, 0, TAU); g.fill();
  poly(g, [[-1.7, -.55], [-1.45, -1.75], [1.45, -1.75], [1.7, -.55]], '#7a3f1c'); box(g, -1.5, -1.62, 3, .22, .08, '#a8622c', false); for (const x of [-1.05, .8]) box(g, x, -1.74, .26, 1.2, .04, GOLD);
  for (let i = 0; i < 9; i++) E(g, -1.35 + i * .34, -.52 - (i % 3) * .14, .22, .18, i % 2 ? '#ffd23a' : '#ffb81e'); E(g, -.5, -.78, .17, .17, '#ff4a6a'); E(g, .55, -.8, .17, .17, '#4ad0ff');
  box(g, -1.7, -.42, 3.4, 1.42, .1, '#8f4c22'); box(g, -1.62, -.34, 3.24, .3, .06, '#b8703a', false); for (const x of [-1.25, 1]) box(g, x, -.42, .26, 1.42, .04, GOLD); box(g, -1.7, .82, 3.4, .2, .06, GOLD);
  box(g, -.36, -.3, .72, .74, .12, P.a); E(g, 0, 0, .13, .13, INK, false); box(g, -.05, 0, .1, .26, .02, INK, false);
  if (hurt < .66) { g.lineWidth = .07; ln(g, -1, .1, -.7, .5); ln(g, -.7, .5, -.95, .85); } if (hurt < .33) { g.lineWidth = .07; ln(g, .7, -.1, .95, .35); ln(g, .95, .35, .65, .75); } g.restore();
}
// the dragon egg on a bridge, with what each side still has to crack
function eggAt(g, [i, a, b], T) {
  const x = BR[i], y = 14.7, w = Math.min(a, b), sh = Math.sin(T * (w < .5 ? 26 : 5)) * (w < .5 ? .07 : .03); g.save(); g.translate(x, y);
  g.globalCompositeOperation = 'lighter'; glow(g, 0, 0, 2.6, '255,120,60', .5 + .15 * Math.sin(T * 4)); glow(g, 0, .3, 1.6, '255,230,120', .5); g.globalCompositeOperation = 'source-over'; g.strokeStyle = INK; g.lineWidth = .07; g.lineJoin = 'round';
  E(g, 0, .72, .95, .3, '#8a5a2a'); for (let q = 0; q < 7; q++) ln(g, -.8 + q * .27, .62, -.7 + q * .24, .86); g.rotate(sh); E(g, 0, 0, .68, .88, '#e8452e'); E(g, -.12, -.12, .46, .6, '#ff7a4a', false); E(g, -.24, -.36, .14, .2, '#ffe0c0', false);
  for (const [X, Y] of [[.3, -.3], [-.3, .25], [.2, .3], [.02, -.02], [-.02, -.62]]) poly(g, [[X - .12, Y], [X, Y - .14], [X + .12, Y], [X, Y + .14]], '#ffcf4a');
  g.strokeStyle = '#fff6d0'; g.lineWidth = .06; if (w < .75) { ln(g, -.1, -.85, .08, -.5); ln(g, .08, -.5, -.12, -.22); } if (w < .4) { ln(g, .62, .05, .28, .12); ln(g, .28, .12, .1, .45); ln(g, -.62, -.1, -.3, 0); } g.restore();
  [[a, '#ffb52e', -1.42], [b, '#b56cff', -1.2]].forEach(([q, c, Y]) => { box(g, x - .85, y + Y, 1.7, .18, .06, '#120e18', false); box(g, x - .82, y + Y + .03, 1.64 * Math.max(0, 1 - q), .12, .04, c, false); });
}
function starShape(g, r, fill) { g.beginPath(); for (let q = 0; q < 10; q++) { const a = -Math.PI / 2 + q * Math.PI / 5, z = q % 2 ? r * .48 : r; q ? g.lineTo(Math.cos(a) * z, Math.sin(a) * z) : g.moveTo(Math.cos(a) * z, Math.sin(a) * z); } g.closePath(); g.fillStyle = fill; g.fill(); g.stroke(); }
function starAt(g, [x, y, d, t], T) {
  const k = d / 2.2, up = k * 9, X = x + k * 3, Y = y - .35 - up + (d ? 0 : Math.sin(T * 3 + x) * .1), a = t < 4 && !d ? .55 + .45 * Math.sin(T * 14) : 1; g.save();
  if (d) { g.strokeStyle = `rgba(255,235,140,${.9 - k * .5})`; g.lineWidth = .08; g.setLineDash([.25, .2]); g.beginPath(); g.arc(x, y, .6 + k * .9, 0, TAU); g.stroke(); g.setLineDash([]); }
  g.globalCompositeOperation = 'lighter'; if (d) for (let i = 1; i < 8; i++) glow(g, X + i * .2, Y - i * .6, 1 - i * .1, i < 3 ? '255,240,160' : '255,170,80', .7 - i * .08); glow(g, X, Y, 1.5, '255,220,90', .75 * a); g.globalCompositeOperation = 'source-over';
  g.globalAlpha = a; g.translate(X, Y); g.rotate(d ? T * 6 : Math.sin(T * 2 + y) * .2); g.strokeStyle = '#7a4a08'; g.lineWidth = .07; g.lineJoin = 'round'; starShape(g, .5, '#ffcf2e'); g.lineWidth = .001; starShape(g, .27, '#fff3b0'); g.restore();
}
const flies = Array.from({ length: 14 }, (_, i) => ({ x: (i * 7.3) % FW, y: (i * 11.7) % FH, p: i * 1.7 }));
function render(v, now) {
  const T = now / 1000, g = cx, sg = v.md && v.md.m === 'camp' ? stageOf(v.md.st, v.md.at) : null, gl = v.md && v.md.gl || null, RU = sg ? sg.ru : [], reg = sg ? REGIONS[sg.r].id : '';
  bare = bareOf(RU); if (reg !== bgReg || boardOf(RU) !== board) { bgReg = reg; setBoard(RU); drawBg(); }
  const raw = now - (render.last || now); if (raw > 4 && raw < 120) { fxMs += (raw - fxMs) * .04; if (T - fxAt > 1.5) { fxAt = T; tuneFx(T); } }
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.fillStyle = '#0b1117'; g.fillRect(0, 0, W, H);
  if (punch > 0) { const z = 1 + punch; g.translate(W / 2, OY + FH * TS / 2); g.scale(z, z); g.translate(-W / 2, -OY - FH * TS / 2); punch = Math.max(0, punch - raw / 1000 * .22); }
  let sx = 0, sy = 0; if (shake > 0) { sx = (Math.random() - .5) * shake * 12; sy = (Math.random() - .5) * shake * 12; }
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = FXQ < 1 || RES < 1 ? 'low' : 'high';
  g.drawImage(bgC, OX + sx, OY + sy, FW * TS, FH * TS);
  g.save(); g.translate(OX + sx, OY + sy); g.scale(TS, TS);
  // the stream moves
  g.strokeStyle = RIVC[reg] ? RIVC[reg][2] : 'rgba(205,235,255,.45)'; g.globalAlpha = RIVC[reg] ? .5 : 1; g.lineWidth = .06; g.lineCap = 'round';
  if (board !== 'icy' && board !== 'dry') for (let i = 0; i < 10; i++) { const x = ((T * .6 + i * 1.9) % (FW + 2)) - 1, y = RIVER0 + .4 + (i % 3) * .55; if (Math.abs(x - brAt(x)) < BRW + .7) continue; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + .3, y - .12, x + .6, y); g.stroke(); } g.globalAlpha = 1;
  // where a picked card can go
  const myTeam = 0, selK = selKey(v);
  if (selK && (CARDS[selK].kind !== 'spell' || CARDS[selK].own) && !CARDS[selK].any) {
    g.fillStyle = 'rgba(5,6,14,.42)';
    for (const l of [0, 1]) { const open = v.towers[3 + l].dead, x0 = l ? 9 : 0; g.fillRect(x0, 0, 9, open ? 9.5 : RIVER1 + .5); }
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.setLineDash([.3, .25]); g.lineWidth = .06;
    for (const l of [0, 1]) { const open = v.towers[3 + l].dead, x0 = l ? 9 : 0, y = open ? 9.5 : RIVER1 + .5; ln(g, x0, y, x0 + 9, y); }
    g.setLineDash([]);
  }
  const now0 = T, dR = Math.min(.05, Math.max(0, T - (render.t0 || T))); render.t0 = T; const often = n => Math.random() < n * dR;    // often(8): about 8 times a second
  ground = ground.filter(f => T - f.t < f.life); for (const f of ground) if (T >= f.t) drawGround(g, f, (T - f.t) / f.life, T);
  // spells on the way
  for (const c of v.casts) {
    const d = CARDS[c.k], k = 1 - c.t / d.delay;
    if (d.dur && c.t <= 0) { drawZone(g, c, d, T, 0); continue; }
    g.globalCompositeOperation = 'lighter'; glow(g, c.x, c.y, d.rad * (1.2 - .4 * k), SPC[c.k] || '255,220,110', .12 + .3 * k); g.globalCompositeOperation = 'source-over';
    if (c.k === 'barrel') drawSprite(g, sprite('barrel', 0, 0, 0), c.x - (1 - k) * 4, c.y - Math.sin(k * Math.PI) * 3 - (1 - k) * 2, 1, 1.1);
    g.strokeStyle = `rgba(255,230,120,${.25 + .3 * k})`; g.lineWidth = .06; g.setLineDash([.25, .2]); g.beginPath(); g.arc(c.x, c.y, d.rad, 0, TAU); g.stroke(); g.setLineDash([]);
    if (c.k === 'fire') for (let i = 0; i < 16; i++) { const a = i * 2.39996, r = d.rad * Math.sqrt(((i * .618) % 1)), fy = (1 - k) * 4 + (i % 4) * .4; g.fillStyle = ['#fff6a8', '#ff7ad1', '#7ae0ff', '#ffd23f'][i % 4]; g.beginPath(); g.arc(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r - fy, .11, 0, TAU); g.fill(); }
    if (c.k === 'thunder') { g.fillStyle = 'rgba(70,75,100,.85)'; for (const [dx, r] of [[-.9, .5], [0, .72], [.9, .48], [-.42, .5], [.46, .55]]) { g.beginPath(); g.arc(c.x + dx, c.y - 2.5 + Math.abs(dx) * .15, r, 0, TAU); g.fill(); } }
    if (c.k === 'arrows') for (let i = 0; i < 14; i++) { const a = i * 2.39996, r = d.rad * Math.sqrt((i * .618) % 1), ax = c.x + Math.cos(a) * r, ay = c.y + Math.sin(a) * r - (1 - k) * 5 - (i % 3) * .4; g.strokeStyle = '#3a2416'; g.lineWidth = .06; ln(g, ax, ay - .45, ax, ay); g.fillStyle = '#c3ccd9'; g.beginPath(); g.moveTo(ax - .08, ay - .04); g.lineTo(ax + .08, ay - .04); g.lineTo(ax, ay + .12); g.fill(); }
    if (c.k === 'rocket') {    // it leaves the big lantern of whoever fired it, climbs, turns over and dives
      const M = v.towers.find(q => q.team === c.team && q.k === 'M') || { x: 9, y: c.team ? 3 : FH - 3 }, X0 = M.x, Y0 = M.y - 1.2, at = q => { const e = q ** 1.35; return [X0 + (c.x - X0) * e, Y0 + (c.y - Y0) * e - Math.sin(e * Math.PI) * 4.2]; }, q1 = Math.max(0, Math.min(1, k)), [rx, ry] = at(q1), [nx, ny] = at(Math.min(1, q1 + .02)), [ox, oy] = at(Math.max(0, q1 - .02)), an = Math.atan2(ny - oy, nx - ox);
      g.save(); g.translate(c.x, c.y); g.rotate(T * 1.6); g.strokeStyle = `rgba(255,70,50,${.5 + .4 * k})`; g.lineWidth = .1; const tr = d.rad * (1.5 - .75 * k); for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(0, 0, tr, i * TAU / 4 + .25, (i + 1) * TAU / 4 - .25); g.stroke(); g.save(); g.rotate(i * TAU / 4); ln(g, tr - .35, 0, tr + .3, 0); g.restore(); } g.restore();
      g.fillStyle = `rgba(0,0,0,${.15 + .25 * k})`; g.beginPath(); g.ellipse(X0 + (c.x - X0) * q1 ** 1.35, Y0 + (c.y - Y0) * q1 ** 1.35 + .5, .5, .22, 0, 0, TAU); g.fill();
      g.globalCompositeOperation = 'lighter'; for (let i = 1; i < 12; i++) { const [tx, ty] = at(Math.max(0, q1 - i * .022)); glow(g, tx, ty, 1.15 - i * .075, i < 4 ? '255,220,120' : i < 8 ? '255,120,40' : '200,60,40', .8 - i * .06); } g.globalCompositeOperation = 'source-over';
      if (!v.pz && often(50)) emit(1, () => ({ x: ox + rnd(-.15, .15), y: oy + rnd(-.15, .15), vx: rnd(-.5, .5), vy: rnd(-.3, .5), ty: Math.random() < .6 ? 's' : 'g', c: Math.random() < .5 ? '150,140,150' : '255,150,60', r: rnd(.2, .38), life: rnd(.5, .9), gr: 0 }));
      g.save(); g.translate(rx, ry); g.rotate(an + Math.PI / 2 - .75); drawSprite(g, sprite('rocket', 0, 0, 0), 0, 0, 1, 1.35 + .5 * Math.sin(q1 * Math.PI)); g.restore();
    }
    if (c.k === 'meteor') { const mx = c.x - (1 - k) * 3, my = c.y - (1 - k) * 7; glow(g, c.x, c.y, .5 + 1.3 * k, '20,10,14', .5 * k); g.globalCompositeOperation = 'lighter'; glow(g, mx, my, 1.9, '255,120,40', .9); for (let i = 1; i < 6; i++) glow(g, mx - i * .32, my - i * .72, 1.3 - i * .18, i < 3 ? '255,170,60' : '255,80,30', .65 - i * .09); g.globalCompositeOperation = 'source-over'; if (!v.pz && often(40)) emit(1, () => ({ x: mx - .4, y: my - .8, vx: rnd(-.8, .2), vy: rnd(-1.4, -.4), ty: Math.random() < .5 ? 's' : 'g', c: Math.random() < .5 ? '90,70,70' : '255,120,40', r: rnd(.2, .4), life: .5, gr: 0 })); }
    if (c.k === 'geyser') { g.globalAlpha = .35 + .5 * k; g.fillStyle = '#2a0c06'; g.beginPath(); g.ellipse(c.x, c.y, d.rad * .55 * k, d.rad * .4 * k, 0, 0, TAU); g.fill(); g.globalAlpha = 1; g.globalCompositeOperation = 'lighter'; glow(g, c.x, c.y, d.rad * .9 * k, '255,110,20', .9 * k); g.globalCompositeOperation = 'source-over'; if (!v.pz && often(20)) emit(1, () => ({ x: c.x + rnd(-.7, .7), y: c.y + rnd(-.4, .4), vy: rnd(-2.4, -1), ty: 'g', c: '255,140,40', r: rnd(.1, .22), life: .5, gr: 0 })); }
    if (c.k === 'twin') { g.save(); g.translate(c.x, c.y - (1 - k) * 4); g.rotate(k * 5); drawSprite(g, sprite('twin', 0, 0, 0), 0, 0, 1, 1); g.restore(); }
    if (c.k === 'rage') for (let i = 0; i < 2; i++) { const q = (k + i * .5) % 1; g.strokeStyle = `rgba(255,120,210,${1 - q})`; g.lineWidth = .12; g.beginPath(); g.arc(c.x, c.y, d.rad * (1 - q), 0, TAU); g.stroke(); }
    if (c.k === 'freeze') for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + T * 2, r = d.rad * (1 - k); g.fillStyle = '#dff8ff'; g.beginPath(); g.arc(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, .12, 0, TAU); g.fill(); }
    if (c.k === 'snowball') { g.save(); g.translate(c.x - (1 - k) * 3 * (c.team ? -1 : 1), c.y - Math.sin(k * Math.PI * .5 + Math.PI * .5) * 5.5); g.rotate(k * 9); drawSprite(g, sprite('snowball', 0, 0, 0), 0, 0, 1, .9 + k * .6); g.restore(); }
    if (c.k === 'meteor') drawSprite(g, sprite('meteor', 2, 0, 0), c.x - (1 - k) * 3, c.y - (1 - k) * 7, 1, 1.8);
  }
  for (const t of v.towers) { drawTower(g, t, T); if (!v.pz && !t.dead && t.hp < t.mh * .4 && often(t.hp < t.mh * .2 ? 12 : 6)) { const tx = t.x + rnd(-.8, .8), ty = t.y - rnd(.3, 1.3); emit(1, () => ({ x: tx, y: ty, vy: rnd(-1.4, -.7), vx: rnd(-.2, .2), ty: Math.random() < .45 ? 'g' : 's', c: Math.random() < .45 ? '255,130,40' : '70,64,74', r: rnd(.2, .42), life: rnd(.5, .9), gr: 0 })); } }
  // ground first, flyers on top
  g.lineWidth = .05;
  if (bare === 'dash') endZones(g, T);
  if (gl) goalFloor(g, gl, T);
  if (RU.includes('shield') && shielded(v.towers) || gl && gl.k === 'hunt' && !v.towers[5].dead) { const t = v.towers[5]; g.globalCompositeOperation = 'lighter'; glow(g, t.x, t.y - .5, 3, '130,120,255', .4 + .1 * Math.sin(T * 3)); g.globalCompositeOperation = 'source-over'; g.strokeStyle = 'rgba(200,190,255,.85)'; g.lineWidth = .1; g.beginPath(); g.arc(t.x, t.y - .4, 2.55, 0, TAU); g.stroke(); g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = .06; g.beginPath(); g.arc(t.x, t.y - .4, 2.3, T, T + 1.3); g.stroke(); }
  // a night stage: the computer's fighters only show near your own fighters and lanterns
  const giga = RU.includes('giga'), night = RU.includes('dark'), lamps = night ? v.units.filter(u => u.o !== 2).map(u => [u.x, u.y, 5.2]).concat(v.towers.filter(t => t.team === 0 && !t.dead).map(t => [t.x, t.y, 7.5])) : [], unseen = u => night && u.o === 2 && !u.bs && !lamps.some(l => Math.hypot(l[0] - u.x, l[1] - u.y) < l[2]);
  if (night) { g.fillStyle = 'rgba(4,5,26,.5)'; g.fillRect(0, 0, FW, FH); g.globalCompositeOperation = 'lighter'; for (const l of lamps) glow(g, l[0], l[1], l[2], '255,190,110', l[2] > 6 ? .26 : .16); g.globalCompositeOperation = 'source-over'; }
  const mem2 = new Map(), ices = ground.filter(f => f.k === 'ice');
  for (const pass of [0, 1]) {
    for (const u of v.units) {
      const air = !!CARDS[u.k].air; if (air !== !!pass) continue;
      if (unseen(u)) { if (u.dep <= 0 && (T * .6 + u.id * .37) % 1 > .12) for (const sx of [-.11, .11]) { glow(g, u.x + sx, u.y - .25, .16, '255,70,90', .9); g.fillStyle = '#ffe3a0'; g.beginPath(); g.arc(u.x + sx, u.y - .25, .04, 0, TAU); g.fill(); } continue; }
      if (CARDS[u.k].hole && u.iv && u.dep <= 0) {    // the lightning tower sleeps under a steel lid
        const x = u.x, y = u.y + .15, C = PAL[u.a2 ? 3 : u.o] || PAL[2]; g.lineWidth = .06; g.strokeStyle = INK; E(g, x, y, .72, .46, '#6a5240'); E(g, x, y - .04, .56, .34, '#8b93a8'); g.strokeStyle = '#4a5064'; ln(g, x - .52, y - .04, x + .52, y - .04); for (const q of [-.3, .3]) ln(g, x + q, y - .28, x + q, y + .2); g.strokeStyle = INK; E(g, x, y - .06, .16, .11, C.a);
        g.globalCompositeOperation = 'lighter'; glow(g, x, y - .06, .5, '120,215,255', .3 + .25 * Math.sin(T * 4 + u.id)); g.globalCompositeOperation = 'source-over'; mem2.set(u.id, uMem.get(u.id) || { dep: 0, fl: 0, cg: 0, land: -9 }); if (u.hp < 1) { g.fillStyle = '#14101c'; g.fillRect(x - .5, y - .72, 1, .16); g.fillStyle = C.a; g.fillRect(x - .47, y - .69, .94 * u.hp, .1); } continue;
      }
      const d = CARDS[u.k], lift = air ? u.vn ? .04 : .5 + .06 * Math.sin(T * 3 + u.id) : u.ch && d.leap ? .4 : 0;
      g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.ellipse(u.x + .05, u.y + .12, d.r * VS * (air ? .7 : 1), d.r * VS * (air ? .45 : .7), 0, 0, TAU); g.fill();
      // what changed since the last frame: it touched down, was hit, or began to gather power
      const m0 = uMem.get(u.id) || { dep: u.dep, fl: 1, cg: 0, land: -9 }, M = { dep: u.dep, fl: u.fl > 0 ? 1 : 0, cg: u.cg || 0, land: m0.land }; mem2.set(u.id, M);
      const drops = (u.dep0 || 0) >= .7 && !d.any && !air;
      if (m0.dep > 0 && u.dep <= 0 && drops) { M.land = T; smoke(u.x, u.y + .2, d.r >= .7 ? 6 : 3, .2 + d.r * .25, '196,180,140'); if (d.r >= .7) { addShake(.16); snd('stomp', { v: .3, x: u.x, r: 1.1, gap: .2 }); fxAll.push({ k: 'wave', x: u.x, y: u.y + .15, t: T, life: .32, r: d.r * 2, c: '240,220,175' }); } if (d.grow) { addFx({ k: 'slam', x: u.x, y: u.y + .1, r: 1.9 }); explode(u.x, u.y + .1, 1.5, '255,140,40', { burn: 3 }); } }
      if (M.fl && !m0.fl && u.dep <= 0) emit(2, () => ({ ...around(u.x, u.y - lift - .1, 1.5, 3.6, .6), ty: 'l', c: '#fff3c4', r: .05, life: .18 }));
      if (M.cg > 0 && !m0.cg && u.k === 'cart') { tone(110, 1.3, 'sawtooth', .035, 4.5); tone(220, 1.3, 'sine', .04, 5); }
      if (u.dep > 0 && d.any) { g.fillStyle = '#6b4a2a'; g.beginPath(); g.ellipse(u.x, u.y + .1, .55, .3, 0, 0, TAU); g.fill(); g.fillStyle = '#8a6238'; g.beginPath(); g.ellipse(u.x, u.y, .4, .22 + .05 * Math.sin(T * 12), 0, Math.PI, 0); g.fill(); for (let i = 0; i < 3; i++) { const q = (T * 2 + i / 3) % 1; g.fillStyle = '#a07a4a'; g.beginPath(); g.arc(u.x + (i - 1) * .3, u.y - q * .5, .07, 0, TAU); g.fill(); } continue; }
      M.a = u.a > 0 ? 1 : 0; M.ua = u.a || 0; M.ch = u.ch ? 1 : 0; M.x = u.x; M.y = u.y; if (u.dep <= 0 && !v.pz) { if (M.ua > (m0.ua || 0) + .01) sHit(u.k, u.x, u.o === 2, u.gr); if (M.ch && !m0.ch && m0.ua != null) snd((SND[baseOf(u.k)] || '')[0] === 'h' || u.k === 'ram' ? 'gallop' : 'rush', { v: .22, x: u.x, low: 1, gap: .3 }); }
      if (u.dep <= 0 && !v.pz) {
        if (M.a && !m0.a && !d.proj && !u.bl && d.dmg && d.rng < 1.6 && d.kind !== 'bld' && fxAll.length < 110) fxAll.push({ k: 'slash', x: u.x + Math.cos(u.ang) * d.r * .7, y: u.y - lift + Math.sin(u.ang) * d.r * .7, a: u.ang, r: .34 + d.r * .75, t: T, life: .2, c: u.cl ? '120,230,255' : RARC[rarOf(u.k)] || '255,240,200' });
        const mv = m0.x != null && Math.hypot(u.x - m0.x, u.y - m0.y) > .002;
        if (mv && rarOf(u.k) === 4 && often(5)) emit(1, () => ({ x: u.x + rnd(-.3, .3), y: u.y + rnd(0, .3), vy: -.5, ty: 'g', c: u.o === 2 ? '205,120,255' : '255,215,100', r: rnd(.08, .15), life: .6, gr: 0 }));
        if (mv && air && d.r >= .45 && often(4)) emit(1, () => ({ x: u.x - Math.cos(u.ang) * d.r, y: u.y - lift, vx: -Math.cos(u.ang) * .6, vy: -Math.sin(u.ang) * .6, ty: 's', c: '235,240,250', r: .16, life: .5, gr: 0 }));
        if (mv && !air && (d.r >= .7 || u.bs) && often(7)) emit(1, () => ({ x: u.x + rnd(-.4, .4), y: u.y + .35, vy: -.3, ty: 's', c: '205,185,145', r: .24, life: .5, gr: 0 }));
        if (d.grow && mv && often(9 + Math.min(8, u.gr || 0))) emit(1, () => ({ x: u.x - Math.cos(u.ang) * d.r * .7 + rnd(-.25, .25), y: u.y + .3 - Math.sin(u.ang) * d.r * .5, vx: -Math.cos(u.ang) * .7, vy: rnd(-1.5, -.6), ty: 'g', c: Math.random() < .5 ? '255,110,30' : '255,200,80', r: rnd(.14, .28), life: rnd(.4, .75), gr: 0 }));
        if (d.grow && mv && T - (M.hf = m0.hf || 0) > .26) { M.hf = T; ground.push({ k: 'scorch', x: u.x - Math.cos(u.ang) * .4, y: u.y + .3 - Math.sin(u.ang) * .3, r: .34, t: T, life: 1.5 }); }
        if (u.bs && often(10)) emit(1, () => ({ x: u.x + rnd(-.9, .9), y: u.y + rnd(-.2, .5), vy: rnd(-2, -1), ty: 'g', c: Math.random() < .5 ? '255,80,50' : '255,200,80', r: rnd(.12, .24), life: .8, gr: 0 }));
      }
      const sp = uSprite(u.k, u.a2 ? 3 : u.o, Math.floor(T * (u.hz ? 20 : 12) + u.id * .7) & 7, u.a > 0 ? 1 : 0, u.fz && u.fv > 1.45 ? Math.round(UPX * 1.8) : 0), f = d.kind === 'bld' || Math.cos(u.ang) >= -.15 ? 1 : -1;
      if (u.dep > 0) g.globalAlpha = .55;
      if (u.iv && !d.ghost) { for (let i = 0; i < 4; i++) { const a = T * 1.7 + i * 1.57 + u.id, q = d.r * VS * .85; glow(g, u.x + Math.cos(a) * q, u.y - .15 + Math.sin(a) * q * .5, d.r * .7 + .3, i % 2 ? '150,125,205' : '205,190,240', .42); } g.globalAlpha = 1; }    // wisps of smoke
      if (u.iv) g.globalAlpha = u.o === 2 ? .2 : d.ghost ? .38 : .5;
      const vs = (u.bs ? VS * 1.45 : u.fz ? VS * (u.fv || 1.22) : u.el ? VS * 1.22 : VS) * (giga && d.kind === 'unit' && !d.hide ? 1.24 : 1) * (1 + Math.min(u.gr || 0, 6) * .06 + clamp((u.gr || 0) - 6, 0, 14) * .015);
      if (u.bs && u.dep <= 0) rune(g, u.x, u.y + .15, d.r * vs * 1.5, '255,110,60', .7, T, 8);
      if (u.el && u.dep <= 0) { g.globalCompositeOperation = 'lighter'; glow(g, u.x, u.y + .15, d.r * vs * 1.7, '255,150,40', .5, d.r * vs * 1.1); g.globalCompositeOperation = 'source-over'; rune(g, u.x, u.y + .15, d.r * vs * 1.3, '255,205,80', .65, T, 5); g.globalAlpha = 1; if (u.iv) g.globalAlpha = .2; }
      if (u.bs) { g.globalAlpha = .55 + .2 * Math.sin(T * 5); g.strokeStyle = '#ffcf4a'; g.lineWidth = .12; g.beginPath(); g.ellipse(u.x, u.y + .15, d.r * vs * .9, d.r * vs * .55, 0, 0, TAU); g.stroke(); g.globalAlpha = 1; if (u.dep > 0) g.globalAlpha = .55; }
      let ux = u.x, uy = u.y - lift, sx = 1, sy = 1; const al = g.globalAlpha;
      if (u.dep > 0 && drops) { const q = Math.min(1, u.dep / .3); uy -= q * q * 2.4; if (q < 1) { sx = .92; sy = 1.1; } }
      const ld = (T - M.land) / .2; if (ld < 1) { const q = Math.sin((1 - ld) * Math.PI * .5); sx = 1 + .22 * q; sy = 1 - .24 * q; }
      const kk = kicks.get(u.id); if (kk) { const q = (T - kk.t) / .4; if (q >= 1) kicks.delete(u.id); else { const p = kk.p * Math.min(1, q * 8) * (1 - q) ** 2 * 1.5; ux -= Math.cos(kk.a) * p; uy -= Math.sin(kk.a) * p * .8; sx *= 1 - p * .35; } }
      else if (u.a > 0 && !d.proj && !u.bl && d.kind !== 'bld') { const p = .17 * Math.sin(Math.min(1, u.a / .22) * Math.PI); ux += Math.cos(u.ang) * p; uy += Math.sin(u.ang) * p; }
      if (u.cg > 0) {    // gathering power: the ground lights up, the body trembles
        const c = u.cg, cc = u.k === 'shaman' ? '120,215,255' : u.k === 'elder' ? '255,100,40' : u.k === 'angler' ? '130,220,255' : '255,190,80'; if (!CALM) { ux += (Math.random() - .5) * .09 * c; uy += (Math.random() - .5) * .06 * c; } if (u.k === 'cart') { ux -= Math.cos(u.ang) * .16 * c; sx *= 1 + .05 * c; }
        g.globalCompositeOperation = 'lighter'; glow(g, u.x, u.y + .25, (.8 + .9 * c) * (u.k === 'cart' ? 1.25 : .8), cc, .55 * c, .5 + .45 * c); g.globalCompositeOperation = 'source-over'; g.globalAlpha = al;
      }
      if (d.rar === 4 && u.dep <= 0 && u.o !== 2) { g.globalCompositeOperation = 'lighter'; glow(g, u.x, u.y + .2, d.r * vs * 1.3, '255,205,90', .3 + .08 * Math.sin(T * 3), d.r * vs * .7); g.globalCompositeOperation = 'source-over'; g.globalAlpha = al; }
      if (d.grow && u.dep <= 0) {    // iron and fire: hotter with every enemy beaten, and a ring of gold from the sixth on
        const n = Math.min(8, u.gr || 0), w = d.r * vs, fk = .85 + .15 * Math.sin(T * 13 + u.id); g.globalCompositeOperation = 'lighter'; glow(g, u.x, u.y + .15, w * (1.35 + n * .07) * fk, '255,100,30', .4 + n * .06, w * (.8 + n * .04)); glow(g, u.x, u.y - .2, w * 1.05, '255,190,70', .12 + n * .05); g.globalCompositeOperation = 'source-over'; g.globalAlpha = al;
        if (n >= 6) { rune(g, u.x, u.y + .15, w * 1.45, '255,200,70', .75, T, 8); g.globalAlpha = al; } if (n && !v.pz && often(2 + n * 1.5)) emit(1, () => ({ x: u.x + rnd(-w, w) * .8, y: u.y + rnd(-.1, .4), vy: rnd(-2.2, -1), ty: 'g', c: Math.random() < .5 ? '255,120,30' : '255,215,90', r: rnd(.1, .22), life: rnd(.5, .9), gr: 0 }));
      }
      if (u.hz) {    // in the pink: a glow under the feet and shadows of itself trailing behind
        g.globalCompositeOperation = 'lighter'; glow(g, u.x, u.y + .1, d.r * vs * 1.5, '255,60,180', .7, d.r * vs); g.globalCompositeOperation = 'source-over';
        if (d.kind !== 'bld') for (const i of [2, 1]) { g.globalAlpha = al * (.36 - i * .12); drawSprite(g, sp, ux - Math.cos(u.ang) * .2 * i + Math.sin(T * 30 + i) * .03, uy - Math.sin(u.ang) * .2 * i, f, vs); } g.globalAlpha = al;
      } else if (u.hs) { g.globalCompositeOperation = 'lighter'; glow(g, u.x, u.y + .1, d.r * vs * 1.2, '255,150,50', .4, d.r * vs * .8); g.globalCompositeOperation = 'source-over'; g.globalAlpha = al; }
      if (u.cl) {    // a copy is a see-through blue figure
        g.globalCompositeOperation = 'lighter'; glow(g, u.x, u.y + .1, d.r * vs * 1.25, '70,200,255', .5, d.r * vs * .9); g.globalCompositeOperation = 'source-over'; g.globalAlpha = al * .55; drawSprite(g, sp, ux, uy, f, vs, sx, sy);
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = al * (.42 + .12 * Math.sin(T * 6 + u.id)); drawSprite(g, ghostOf(sp), ux, uy, f, vs, sx, sy); g.globalCompositeOperation = 'source-over'; g.globalAlpha = al;
      } else drawSprite(g, sp, ux, uy, f, vs, sx, sy);
      if (u.sh && u.dep <= 0) { drawShield(g, ux, uy - .08, d.r * vs * 1.12 + .12, u.sh / 7, u.fl > 0, T, u.id, al); g.globalAlpha = al; }
      if (u.pm && u.dep <= 0 && d.palm) {    // open palms: a golden wheel turns in front of him and throws shots back
        const w = d.r * vs * 1.5; g.globalCompositeOperation = 'lighter'; glow(g, ux, uy - .1, w * 1.5, '255,205,80', .55); g.globalCompositeOperation = 'source-over'; g.save(); g.translate(ux, uy - .1); g.rotate(T * 2.2); g.strokeStyle = '#ffe48a'; g.lineWidth = .09; g.beginPath(); g.arc(0, 0, w, 0, TAU); g.stroke(); g.lineWidth = .05; g.beginPath(); g.arc(0, 0, w * .78, 0, TAU); g.stroke(); for (let i = 0; i < 8; i++) { g.rotate(TAU / 8); ln(g, w * .78, 0, w, 0); E(g, w * .89, .12, .05, .05, '#fffbe0', false); } g.restore(); g.globalAlpha = al;
      }
      if (u.pm && d.cloak && !v.pz && often(16)) emit(1, () => ({ x: ux + rnd(-.5, .5), y: uy + rnd(-.5, .4), vy: -.8, ty: 'g', c: Math.random() < .5 ? '190,120,255' : '255,130,190', r: rnd(.1, .2), life: .5, gr: 0 }));
      if (u.ch && d.dash) { g.globalCompositeOperation = 'lighter'; for (let i = 1; i < 5; i++) { g.globalAlpha = .42 - i * .08; drawSprite(g, sp, ux - Math.cos(u.ang) * .34 * i, uy - Math.sin(u.ang) * .34 * i, f, vs); } glow(g, ux, uy, d.r * vs * 1.7, '170,225,255', .7); g.globalCompositeOperation = 'source-over'; g.globalAlpha = al; }
      if (d.rise && u.dep <= 0 && !v.pz && often(5)) emit(1, () => ({ ...around(u.x, u.y + .3, .5, 1.6, 1.6), ty: 'q', c: Math.random() < .5 ? '#8d8576' : '#6fae4a', r: rnd(.05, .1), life: .5, gr: 6 }));
      if (u.fs && u.dep <= 0) { g.globalAlpha = al; g.font = '800 .42px "Baloo 2", system-ui'; g.textAlign = 'center'; g.fillStyle = '#ffd6f0'; g.strokeStyle = '#6a1f50'; g.lineWidth = .1; const q = (T * .9 + u.id * .37) % 1; g.globalAlpha = al * (1 - q); g.strokeText('♪', ux + .34, uy - .3 - q * .5); g.fillText('♪', ux + .34, uy - .3 - q * .5); g.globalAlpha = al; }
      if (d.shock && u.dep <= 0) { g.globalAlpha = al * (.32 + .12 * Math.sin(T * 7)); g.strokeStyle = '#9fdcff'; g.lineWidth = .06; g.setLineDash([.4, .3]); g.lineDashOffset = -T * 1.5; g.beginPath(); g.ellipse(u.x, u.y + .1, d.shR + d.r, (d.shR + d.r) * .92, 0, 0, TAU); g.stroke(); g.setLineDash([]); g.globalAlpha = al; if (!v.pz && often(9)) { const an = rnd(0, TAU), r = rnd(.6, 1.3); fxAll.push({ k: 'chain', p: [ux, uy - .3, ux + Math.cos(an) * r, uy + Math.sin(an) * r], t: T, life: .16 }); } }
      if (d.swim && u.dep <= 0 && u.y > RIVER0 - .2 && u.y < RIVER1 + .2 && !v.pz && often(14)) emit(1, () => ({ ...around(u.x, u.y + .3, .6, 2, 1.4), ty: 'q', c: '#d8f3ff', r: rnd(.05, .1), life: .5, gr: 6 }));
      if (u.fl > 0) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = .5; drawSprite(g, sp, ux, uy, f, vs, sx, sy); g.globalCompositeOperation = 'source-over'; }
      if (u.cg > 0) {    // and the light runs together at the muzzle
        const c = u.cg, cart = u.k === 'cart', cc = u.k === 'shaman' ? '120,215,255' : u.k === 'elder' ? '255,100,40' : u.k === 'angler' ? '130,220,255' : '255,190,80', mx = ux + f * d.r * (cart ? 1.35 : .9), my = uy - (cart ? .5 : .35), z = cart ? 1.35 : .6;
        g.globalCompositeOperation = 'lighter'; glow(g, mx, my, (.25 + .85 * c) * z, cc, .5 + .5 * c); glow(g, mx, my, (.1 + .36 * c) * z, '255,255,240', c);
        g.strokeStyle = `rgb(${cc})`; g.lineCap = 'round'; g.lineWidth = .06 * z; for (let i = 0; i < (cart ? 10 : 6); i++) { const q = (T * 2.2 + i * .37) % 1, an = i * 2.4 + T, r0 = (1 - q) * 1.5 * z; g.globalAlpha = q * (.3 + .7 * c); ln(g, mx + Math.cos(an) * r0, my + Math.sin(an) * r0, mx + Math.cos(an) * (r0 + .22), my + Math.sin(an) * (r0 + .22)); }
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      }
      if (u.st && ices.some(f => Math.hypot(f.x - u.x, f.y - u.y) < f.r + d.r)) {    // frozen solid
        const w = d.r * vs * 1.12; g.globalAlpha = .5; poly(g, [[ux - w, uy + w * .85], [ux - w * 1.05, uy - w * .4], [ux - w * .45, uy - w * 1.15], [ux + w * .5, uy - w * 1.1], [ux + w * 1.05, uy - w * .3], [ux + w, uy + w * .85]], '#9fe2ff', false); g.globalAlpha = .9; g.strokeStyle = '#f0fcff'; g.lineWidth = .07; ln(g, ux - w * .7, uy - w * .2, ux - w * .35, uy - w * .8); ln(g, ux - w * .5, uy + .05, ux - w * .3, uy - w * .3); g.globalAlpha = 1;
      }
      if (u.ch) { g.globalAlpha = .6; g.fillStyle = '#e6d6b8'; for (let i = 0; i < 3; i++) { const q = (T * 3 + i / 3) % 1; g.beginPath(); g.arc(u.x - Math.cos(u.ang) * (.5 + q * .8), u.y + .3 - Math.sin(u.ang) * (.5 + q * .8) - q * .3, .1 * (1 - q) + .05, 0, TAU); g.fill(); } }
      if (u.hs || u.hz) { g.globalAlpha = .9; g.strokeStyle = u.hz ? '#ffb3ea' : '#ff9a3a'; g.lineWidth = .07; const q = (T * 1.5 + u.id * .3) % 1, hx = u.x + .32, hy = u.y - lift - d.r * VS - q * .4; g.beginPath(); g.moveTo(hx - .1, hy + .08); g.lineTo(hx, hy - .02); g.lineTo(hx + .1, hy + .08); g.stroke(); }
      if ((d.grow || d.prow || d.seals) && (u.gr || d.seals) && u.dep <= 0) { const w = d.r * vs, x = u.x - w * .15, y = uy - w * 2; g.globalAlpha = 1; g.font = '800 .52px "Baloo 2", system-ui'; g.textAlign = 'center'; g.lineJoin = 'round'; g.lineWidth = .15; g.strokeStyle = '#4a1a08'; g.fillStyle = '#ffe07a'; const tx = d.seals ? (u.gr || 0) + '/' + d.seals : '×' + u.gr; g.strokeText(tx, x, y); g.fillText(tx, x, y); }    // how many he has beaten
      if (u.cu) { for (let i = 0; i < 4; i++) { const q = (T * 1.1 + i / 4) % 1, an = T * 4 + i * 1.57; g.globalAlpha = 1 - q; g.fillStyle = i % 2 ? '#a8ff5a' : '#5fc23a'; g.beginPath(); g.arc(u.x + Math.cos(an) * d.r * .9, u.y - lift - q * .9, .08, 0, TAU); g.fill(); } }
      if ((u.rf || d.refl) && u.dep <= 0) {    // a skin of glass, a glint running over it
        const w = d.r * vs * 1.12, q = (T * .7 + u.id * .31) % 1; g.globalCompositeOperation = 'lighter'; if (u.rf) { glow(g, ux, uy, w * 1.5, '120,215,255', .4); g.strokeStyle = '#c8f4ff'; g.lineWidth = .07; g.globalAlpha = .85; g.beginPath(); for (let i = 0; i <= 6; i++) { const an = i * TAU / 6 + Math.PI / 6; g.lineTo(ux + Math.cos(an) * w, uy - .05 + Math.sin(an) * w); } g.stroke(); } if (q < .4) { const k = q / .4; g.globalAlpha = Math.sin(k * Math.PI) * .9; g.strokeStyle = '#ffffff'; g.lineWidth = .11; ln(g, ux - w + k * w * 1.3, uy + w * .5, ux - w * .3 + k * w * 1.3, uy - w * .7); } g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      }
      if (u.br && u.dep <= 0) for (let i = 0; i < Math.min(3, u.br); i++) { const an = T * 2.2 + i * TAU / 3, X = ux + Math.cos(an) * d.r * vs * 1.15, Y = uy + .05 + Math.sin(an) * d.r * vs * .45; g.globalCompositeOperation = 'lighter'; glow(g, X, Y, .32, '255,215,100', .7); g.globalCompositeOperation = 'source-over'; g.lineWidth = .045; g.strokeStyle = INK; g.beginPath(); g.moveTo(X - .12, Y - .13); g.lineTo(X + .12, Y - .13); g.quadraticCurveTo(X + .12, Y + .07, X, Y + .16); g.quadraticCurveTo(X - .12, Y + .07, X - .12, Y - .13); g.closePath(); g.fillStyle = '#ffe48a'; g.fill(); g.stroke(); }
      if (u.fz && u.dep <= 0) { g.globalCompositeOperation = 'lighter'; glow(g, ux, uy, d.r * vs * 1.7, '255,190,80', .34 + .1 * Math.sin(T * 5)); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.lineCap = 'round'; for (const [w, q, c] of [[.24, 0, INK], [.24, Math.PI, INK], [.14, 0, '#ff7a1a'], [.14, Math.PI, '#2a9dff']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.ellipse(u.x, u.y + .15, d.r * vs * 1.2, d.r * vs * .55, 0, T * 3 + q, T * 3 + q + 2.3); g.stroke(); } g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; }
      if (u.mc && u.dep <= 0) { const Y = uy - d.r * vs - .55; g.strokeStyle = '#f0a8ff'; g.lineWidth = .045; g.globalAlpha = .8; for (const x of [-.22, 0, .22]) ln(g, ux + x * 1.4, Y, ux + x, uy - d.r * vs * .5); g.globalAlpha = 1; g.strokeStyle = INK; box(g, ux - .4, Y - .06, .8, .12, .03, '#a84af0'); g.strokeStyle = '#ffd8ff'; g.beginPath(); for (let i = 0; i < 20; i++) { const an = i * .5 + T * 5, r = i * .009; g.lineTo(ux + Math.cos(an) * r, Y - .28 + Math.sin(an) * r); } g.stroke(); }
      if (d.slay && u.rv && u.dep <= 0) { g.globalCompositeOperation = 'lighter'; glow(g, ux, uy - .2, d.r * vs * (.9 + u.rv * .35), '255,40,110', .22 + u.rv * .2); g.globalCompositeOperation = 'source-over'; for (let i = 0; i < u.rv; i++) { g.font = '.36px system-ui'; g.textAlign = 'center'; g.fillText('💀', ux - .2 + i * .4, uy - d.r * vs - .3); } }
      if (u.mk && u.dep <= 0) {    // lit up: a bright ring at the feet and an open eye overhead, smoke or no smoke
        g.globalCompositeOperation = 'lighter'; glow(g, ux, uy + .1, d.r * vs * 1.5 + .2, '255,225,100', .42, d.r * vs + .1); g.globalCompositeOperation = 'source-over'; g.globalAlpha = .95; g.strokeStyle = '#ffe95a'; g.lineWidth = .06; g.setLineDash([.18, .12]); g.lineDashOffset = -T * .8; g.beginPath(); g.ellipse(u.x, u.y + .12, d.r * vs * 1.15 + .1, d.r * vs * .6 + .06, 0, 0, TAU); g.stroke(); g.setLineDash([]);
        const X = ux + d.r * vs * .9 + .1, Y = uy - d.r * vs - .28; g.lineWidth = .05; g.strokeStyle = INK; g.beginPath(); g.moveTo(X - .2, Y); g.quadraticCurveTo(X, Y - .2, X + .2, Y); g.quadraticCurveTo(X, Y + .2, X - .2, Y); g.closePath(); g.fillStyle = '#fff9d0'; g.fill(); g.stroke(); E(g, X, Y, .07, .08, '#ff8a1e', false); E(g, X, Y, .035, .045, INK, false); g.globalAlpha = 1;
      }
      if (u.vn) {    // vines wind around the body and hold it to the ground
        const w = d.r * vs * .95 + .1; for (let i = 0; i < 4; i++) { const yy = uy + w * (.75 - i * .42), ww = w * (1 - i * .1); for (const [q, c] of [[.15, INK], [.09, i % 2 ? '#58b83e' : '#3f9a3a']]) { g.strokeStyle = c; g.lineWidth = q; g.lineCap = 'round'; g.beginPath(); g.moveTo(ux - ww, yy + .1); g.quadraticCurveTo(ux, yy + .28, ux + ww, yy - .1 + Math.sin(T * 5 + i) * .03); g.stroke(); } g.strokeStyle = INK; g.lineWidth = .035; const lx = ux + (i % 2 ? -1 : 1) * ww * .6; poly(g, [[lx, yy + .14], [lx + .14, yy - .1], [lx + .24, yy + .1]], '#9bea62'); }
        g.globalAlpha = 1;
      }
      if (u.en && u.dep <= 0) { g.globalCompositeOperation = 'lighter'; glow(g, ux, uy + .1, d.r * vs * 1.2, '90,255,215', .3 + .1 * Math.sin(T * 6), d.r * vs * .8); g.globalCompositeOperation = 'source-over'; const a = T * 2.4 + u.id; for (let i = 0; i < 3; i++) { const q = a + i * TAU / 3, X = ux + Math.cos(q) * d.r * vs * 1.15, Y = uy + Math.sin(q) * d.r * vs * .55; g.save(); g.translate(X, Y); g.lineWidth = .1; for (const [w, c] of [[.11, '#0c3a3a'], [.05, '#9dffe6']]) { g.strokeStyle = c; g.lineWidth = w; ln(g, 0, -.13, 0, .13); ln(g, 0, -.13, .09, -.04); ln(g, 0, 0, .09, .07); } g.restore(); } g.globalAlpha = 1; }
      if (u.rv && d.rev && u.dep <= 0) { g.globalCompositeOperation = 'lighter'; glow(g, ux + f * .4, uy - .15, .25 + u.rv * .16, '255,215,90', .25 + u.rv * .18); g.globalCompositeOperation = 'source-over'; }
      if (u.sl) { g.globalAlpha = .9; g.fillStyle = '#9feaff'; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(u.x - .3 + i * .3, u.y - lift + .25 + ((T * 2 + i) % 1) * -.5, .065, 0, TAU); g.fill(); } }
      g.globalAlpha = 1;
      if (u.dep > 0) { g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = .07; g.beginPath(); g.arc(u.x, u.y - lift, d.r * VS + .15, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - u.dep / (u.dep0 || 1))); g.stroke(); }
      if (u.st) { g.fillStyle = '#fff36b'; for (let i = 0; i < 3; i++) { const a = T * 6 + i * 2.1; g.beginPath(); g.arc(u.x + Math.cos(a) * d.r, u.y - lift - d.r - .1 + Math.sin(a) * .1, .07, 0, TAU); g.fill(); } }
      if (u.el && u.dep <= 0) { const cy = u.y - lift - d.r * vs - .42; g.lineWidth = .05; g.strokeStyle = INK; poly(g, [[u.x - .22, cy + .12], [u.x - .26, cy - .16], [u.x - .1, cy - .02], [u.x, cy - .24], [u.x + .1, cy - .02], [u.x + .26, cy - .16], [u.x + .22, cy + .12]], '#ffd23f'); }
      if (u.bs) { g.font = '800 .62px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineWidth = .16; g.strokeStyle = '#1a0a10'; g.lineJoin = 'round'; const ny = u.y - lift - d.r * vs - (u.sh ? .78 : .5); g.strokeText('👑 ' + CNm(u.k), u.x, ny); g.fillStyle = '#ffd98a'; g.fillText('👑 ' + CNm(u.k), u.x, ny); g.lineWidth = .05; }
      if (u.sh && u.dep <= 0) shieldBar(g, u.x, u.y - lift - d.r * vs - (u.hp < .995 ? .5 : .3), Math.max(.6, d.r * (u.bs ? 3 : 1.7)), u.sh / 7);
      if (u.hp < .995 && u.dep <= 0) { const bw = Math.max(.6, d.r * (u.bs ? 3 : 1.7)), by = u.y - lift - d.r * vs - .3; box(g, u.x - bw / 2 - .04, by - .04, bw + .08, .18, .09, 'rgba(0,0,0,.65)', false); box(g, u.x - bw / 2, by, bw * Math.max(0, u.hp), .1, .05, u.a2 ? '#ff7a95' : u.o === 2 ? '#c98bff' : PAL[u.o].a, false); }
    }
  }
  uMem = mem2;
  if (gl && gl.s) for (const q of gl.s) starAt(g, q, T);
  if (v.md && v.md.eg) eggAt(g, v.md.eg, T);
  if (v.orb) { const O = v.orb, y = O.y - .35 + Math.sin(T * 3) * .12, a = O.t < 3 ? .55 + .45 * Math.sin(T * 14) : 1; g.save(); g.globalAlpha = a; glow(g, O.x, y, 1.7, '255,110,220', .7); g.save(); g.translate(O.x, y); g.rotate(T * .7); g.strokeStyle = 'rgba(255,230,250,.9)'; g.lineWidth = .06; g.setLineDash([.3, .24]); g.beginPath(); g.arc(0, 0, .78, 0, TAU); g.stroke(); g.setLineDash([]); g.restore(); g.strokeStyle = INK; g.lineWidth = .07; E(g, O.x, y, .46, .46, '#ff5ec8'); E(g, O.x - .13, y - .15, .17, .13, '#ffe6f8', false); g.fillStyle = '#fff'; g.strokeStyle = '#5a1048'; g.lineWidth = .1; g.font = '800 .46px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.strokeText('+3', O.x, y + .04); g.fillText('+3', O.x, y + .04); g.restore(); }
  for (const c of v.casts) if (CARDS[c.k].dur && c.t <= 0) drawZone(g, c, CARDS[c.k], T, 1);
  // what flies through the air
  const pm2 = new Map(), lite = (x, y, r, c, a) => { g.globalCompositeOperation = 'lighter'; glow(g, x, y, r, c, a); g.globalCompositeOperation = 'source-over'; };
  const blk = (x, y, z, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, z / 2, 0, TAU); g.fill(); };
  for (const p of v.pj) {
    const k = PJK[p.k] || p.k, o = pMem.get(p.id) || { x: p.x, y: p.y, tx: p.x, ty: p.y, a: 0 }, mv = Math.hypot(p.x - o.x, p.y - o.y), N = { x: p.x, y: p.y, tx: o.tx, ty: o.ty, a: mv > .01 ? Math.atan2(p.y - o.y, p.x - o.x) : o.a }; pm2.set(p.id, N); if (k === 'bolt' && !pMem.has(p.id)) snd('bow', { v: .1, x: p.x, low: 1, gap: .12, r: .9 });
    const ca = Math.cos(N.a), sa = Math.sin(N.a), step = k === 'shell' ? .22 : .42, puffNow = Math.hypot(p.x - N.tx, p.y - N.ty) > step; if (puffNow) { N.tx = p.x; N.ty = p.y; }
    const tail = (n, r, c, a) => { g.globalCompositeOperation = 'lighter'; for (let i = n; i > 0; i--) glow(g, p.x - ca * i * r * .55, p.y - sa * i * r * .55, r * (1 - i / (n + 1.5)), c, a * (1 - i / (n + 1))); g.globalCompositeOperation = 'source-over'; };
    if (k === 'shell') {    // the big one: a burning ball with a trail of fire and smoke
      glow(g, p.x, p.y + .5, .6, '10,8,14', .5, .3); tail(6, .75, '255,120,30', .95); lite(p.x, p.y, 1.05, '255,170,60', .9); blk(p.x, p.y, .62, '#14121a'); blk(p.x, p.y, .5, '#4a3a3e'); blk(p.x + ca * .08, p.y + sa * .08, .32, '#ff9a3a'); blk(p.x + ca * .1, p.y + sa * .1, .16, '#fff2c0');
      if (puffNow) { smoke(p.x - ca * .4, p.y - sa * .4, 1, .34, '120,108,108'); emit(1, () => ({ ...around(p.x, p.y, .3, 1.2), ty: 'g', c: '255,150,50', r: .16, life: .4, gr: 1 })); }
    }
    else if (k === 'bolt') { const c = p.team === 0 ? '255,190,90' : '185,110,255'; tail(4, .34, c, .8); lite(p.x, p.y, .42, c, .9); blk(p.x, p.y, .17, '#fff'); }
    else if (k === 'stone') { glow(g, p.x, p.y + .3, .2, '10,8,14', .4, .1); blk(p.x, p.y, .22, '#20161e'); blk(p.x, p.y, .15, '#b9bec8'); }
    else if (k === 'mortar') { tail(3, .3, '255,140,50', .7); blk(p.x, p.y, .34, '#20161e'); blk(p.x, p.y, .27, '#9a5b32'); lite(p.x, p.y - .2, .34, '255,180,70', 1); if (puffNow) smoke(p.x, p.y - .2, 1, .16, '110,100,100'); }
    else if (k === 'flame') { tail(5, .46, '255,90,20', .85); lite(p.x, p.y, .6, '255,150,50', .95); blk(p.x, p.y, .2, '#fff0a0'); if (puffNow) emit(1, () => ({ ...around(p.x, p.y, .2, .9), ty: 'g', c: '255,120,40', r: .16, life: .35, gr: 0 })); }
    else if (k === 'farrow') { tail(6, .42, '255,110,30', .9); lite(p.x, p.y, .5, '255,170,60', .95); g.strokeStyle = '#3a2416'; g.lineWidth = .09; ln(g, p.x - ca * .5, p.y - sa * .5, p.x, p.y); blk(p.x, p.y, .24, '#ff8a2a'); blk(p.x, p.y, .12, '#fff3b0'); if (puffNow) emit(1, () => ({ ...around(p.x, p.y, .2, .8), ty: 'g', c: '255,140,50', r: .14, life: .4, gr: 0 })); }
    else if (k === 'curse') { tail(4, .38, '110,230,60', .8); lite(p.x, p.y, .5, '150,255,90', .95); blk(p.x, p.y, .2, '#e9ffc8'); for (let i = 0; i < 2; i++) blk(p.x + Math.cos(T * 13 + i * Math.PI) * .25, p.y + Math.sin(T * 13 + i * Math.PI) * .25, .1, '#ff9be0'); }
    else if (k === 'ice') { tail(4, .34, '120,220,255', .75); g.save(); g.translate(p.x, p.y); g.rotate(N.a); poly(g, [[-.22, 0], [-.05, -.1], [.26, 0], [-.05, .1]], '#dff8ff', false); g.restore(); if (puffNow) emit(1, () => ({ ...around(p.x, p.y, .1, .5), ty: 'q', c: '#e8fbff', r: .05, life: .4, gr: 1 })); }
    else if (k === 'boulder') { glow(g, p.x, p.y + .7, .5, '10,8,14', .5, .25); g.save(); g.translate(p.x, p.y); g.rotate(T * 9); poly(g, [[-.28, -.1], [-.1, -.28], [.2, -.22], [.3, .08], [.08, .28], [-.22, .2]], '#8a8f99'); poly(g, [[-.12, -.18], [.1, -.16], [0, .02]], '#c4c8d0', false); g.restore(); if (puffNow) smoke(p.x, p.y, 1, .16, '150,145,140'); }
    else if (k === 'ball') { tail(3, .26, '255,170,90', .45); blk(p.x, p.y, .34, '#14121a'); blk(p.x, p.y, .24, '#4a4e5e'); blk(p.x - .05, p.y - .05, .08, '#9aa0b0'); }
    else if (k === 'orb') { tail(5, .4, '255,110,190', .8); lite(p.x, p.y, .55, '255,150,215', .95); blk(p.x, p.y, .2, '#fff0f8'); for (let i = 0; i < 2; i++) blk(p.x + Math.cos(T * 12 + i * Math.PI) * .26, p.y + Math.sin(T * 12 + i * Math.PI) * .26, .1, '#ffd0e6'); }
    else if (k === 'gust') { const a = N.a; tail(2, .4, '200,240,255', .4); g.lineCap = 'round'; for (let i = 0; i < 3; i++) { const q = .5 - i * .17, X = p.x - Math.cos(a) * i * .24, Y = p.y - Math.sin(a) * i * .24; g.strokeStyle = i ? 'rgba(235,255,255,.8)' : '#ffffff'; g.lineWidth = .11 - i * .025; g.beginPath(); g.arc(X - Math.cos(a) * q, Y - Math.sin(a) * q, q, a - .95, a + .95); g.stroke(); } }
    else if (k === 'axe') { glow(g, p.x, p.y + .5, .55, '10,8,14', .45, .25); g.globalCompositeOperation = 'lighter'; glow(g, p.x, p.y, 1.1, '255,190,80', .5); g.strokeStyle = 'rgba(255,235,170,.8)'; g.lineWidth = .12; for (const q of [0, Math.PI]) { g.beginPath(); g.arc(p.x, p.y, .66, T * 20 + q, T * 20 + q + 1.5); g.stroke(); } g.globalCompositeOperation = 'source-over'; g.save(); g.translate(p.x, p.y); g.rotate(T * 20); g.translate(0, .22); g.lineWidth = .05; g.strokeStyle = INK; axeFig(g, 1.25); g.restore(); if (puffNow) emit(1, () => ({ ...around(p.x, p.y, .3, 1.2), ty: 'g', c: '255,215,110', r: .12, life: .35, gr: 0 })); }
    else if (k === 'acid') { tail(4, .36, '150,255,60', .75); lite(p.x, p.y, .5, '190,255,90', .9); blk(p.x, p.y, .3, '#3f7a14'); blk(p.x, p.y, .22, '#b6ff4a'); blk(p.x - .05, p.y - .05, .08, '#f4ffd0'); if (puffNow) emit(1, () => ({ ...around(p.x, p.y, .1, .6), ty: 'q', c: '#a8f040', r: .06, life: .4, gr: 5 })); }
    else if (k === 'water') { tail(5, .4, '70,190,255', .75); lite(p.x, p.y, .55, '140,225,255', .9); blk(p.x, p.y, .32, '#1a7ac0'); blk(p.x, p.y, .24, '#7fdcff'); blk(p.x - .05, p.y - .06, .1, '#ffffff'); if (puffNow) emit(1, () => ({ ...around(p.x, p.y, .1, .8), ty: 'q', c: '#c8f2ff', r: .06, life: .4, gr: 5 })); }
    else if (k === 'rollrock') { glow(g, p.x, p.y + .4, .75, '10,8,14', .55, .35); g.save(); g.translate(p.x, p.y - .05 - Math.abs(Math.sin(T * 14)) * .08); g.rotate(T * 11 * (ca >= 0 ? 1 : -1)); g.lineWidth = .07; g.strokeStyle = INK; poly(g, [[-.52, -.16], [-.22, -.52], [.26, -.5], [.54, -.08], [.42, .36], [-.02, .54], [-.46, .3]], '#8d8a96'); poly(g, [[-.3, -.2], [-.08, -.4], [.2, -.3], [.02, 0]], '#c4c8d0', false); g.strokeStyle = '#5e5a6a'; g.lineWidth = .05; ln(g, .06, .06, .34, .16); ln(g, .06, .06, -.08, .36); g.restore(); if (puffNow) { smoke(p.x - ca * .4, p.y + .3, 2, .28, '195,175,140'); emit(1, () => ({ ...around(p.x, p.y + .3, .5, 1.6, 1), ty: 'q', c: '#8d8a96', r: .07, life: .4, gr: 7 })); } }
    else if (k === 'spark') { tail(3, .3, '255,140,40', .8); lite(p.x, p.y, .34, '255,170,60', .9); blk(p.x, p.y, .12, '#fff3b0'); }
    else if (k === 'hex') { tail(4, .4, '180,90,255', .8); lite(p.x, p.y, .55, '200,120,255', .95); blk(p.x, p.y, .18, '#f4dcff'); for (let i = 0; i < 2; i++) blk(p.x + Math.cos(T * 14 + i * Math.PI) * .26, p.y + Math.sin(T * 14 + i * Math.PI) * .26, .1, '#9dffb0'); }
    else if (k === 'zap') { lite(p.x, p.y, .7, '120,215,255', 1); g.strokeStyle = '#e8fbff'; g.lineWidth = .07; g.beginPath(); g.moveTo(p.x, p.y); for (let i = 1; i < 5; i++) g.lineTo(p.x - ca * i * .22 + (Math.random() - .5) * .28, p.y - sa * i * .22 + (Math.random() - .5) * .28); g.stroke(); blk(p.x, p.y, .18, '#fff'); }
    else if (k === 'tarrow') {    // the crossbow's bolt: long, golden, with a streak of light behind it
      tail(5, .42, '255,205,90', .75); g.strokeStyle = '#3a2416'; g.lineWidth = .15; ln(g, p.x - ca * .6, p.y - sa * .6, p.x, p.y); g.strokeStyle = '#ffd65a'; g.lineWidth = .07; ln(g, p.x - ca * .58, p.y - sa * .58, p.x, p.y);
      g.save(); g.translate(p.x, p.y); g.rotate(N.a); poly(g, [[-.06, -.15], [.3, 0], [-.06, .15]], '#fff3c0', false); poly(g, [[-.7, -.13], [-.5, 0], [-.7, .13]], '#e2553a', false); g.restore();
    }
    else if (k === 'dart' || k === 'arrow') { g.globalAlpha = .4; g.strokeStyle = '#fff'; g.lineWidth = .05; ln(g, p.x - ca * 1, p.y - sa * 1, p.x, p.y); g.globalAlpha = 1; g.strokeStyle = '#3a2416'; g.lineWidth = .09; ln(g, p.x - ca * .4, p.y - sa * .4, p.x, p.y); g.save(); g.translate(p.x, p.y); g.rotate(N.a); poly(g, [[-.04, -.1], [.2, 0], [-.04, .1]], '#e6ecf4', false); poly(g, [[-.48, -.1], [-.34, 0], [-.48, .1]], k === 'dart' ? '#ff9a5a' : '#f0e0c0', false); g.restore(); }
    else blk(p.x, p.y, .12, '#ffd84a');
  }
  pMem = pm2;
  const lane = (d, x, y) => { g.setLineDash([.3, .22]); g.strokeRect(x - d.rad, y - d.roll * d.dur, d.rad * 2, d.roll * d.dur); g.setLineDash([]); poly(g, [[x - .5, y - 1.2], [x, y - 2], [x + .5, y - 1.2]], '#fff', false); };
  // your partner's plans: where they hold a card right now, and cards of theirs that wait for energy
  if (v.mate && !v.mate.off && v.ph === 'play') {
    const o = 1 - myIdx(), C = PAL[o], M = v.mate, tag = (tx, x, y) => { g.font = '800 .6px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; const w = g.measureText(tx).width + .5, X = Math.max(w / 2 + .1, Math.min(FW - w / 2 - .1, x)); g.globalAlpha = .92; rr(g, X - w / 2, y - .42, w, .84, .4); g.fillStyle = '#120c22'; g.fill(); g.strokeStyle = C.a; g.lineWidth = .06; g.stroke(); g.fillStyle = C.c; g.fillText(tx, X, y + .04); };
    const plan = (k, x, y, held) => {
      const d = CARDS[k], sp = d.kind === 'spell', r = sp ? d.rad : d.r * VS + .35, up = y - (sp ? Math.min(1.4, d.rad) : 1.9) - .5; g.save(); g.strokeStyle = C.a; g.lineWidth = .1;
      if (d.roll) lane(d, x, y); else { g.globalAlpha = .16; g.fillStyle = C.a; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.globalAlpha = .95; g.setLineDash([.32, .22]); g.lineDashOffset = CALM ? 0 : -now / 260; g.stroke(); g.setLineDash([]); }
      if (!sp) { g.globalAlpha = held ? .62 + .12 * Math.sin(now / 170) : .45; drawSprite(g, sprite(k, o, 0, 0), x, y, 1, VS); }
      tag((held ? '' : '⏳ ') + M.n, x, Math.max(.6, up)); g.restore();
    };
    for (const q of M.w) plan(q.k, q.x, q.y, false);
    const a = M.am; if (a && a.x != null) { const p = render.mt; if (!p || p.k !== a.k || now - p.t > 400) render.mt = { k: a.k, x: a.x, y: a.y, t: now }; else { const f = 1 - Math.exp(-(now - p.t) / 55); p.x += (a.x - p.x) * f; p.y += (a.y - p.y) * f; p.t = now; } plan(a.k, render.mt.x, render.mt.y, true); } else render.mt = null;
  }
  // your cards waiting on the field for energy
  waits.forEach((q, i) => {
    const d = CARDS[q.k], sp = d.kind === 'spell', r = sp ? Math.min(1.1, d.rad) : d.r * VS + .25, p = v.me && !i ? Math.max(0, Math.min(1, v.me.e / d.c)) : 0; g.save(); g.globalAlpha = .5 + .12 * Math.sin(now / 160);
    if (sp) { g.strokeStyle = '#fff'; g.lineWidth = .07; g.setLineDash([.25, .2]); g.beginPath(); g.arc(q.x, q.y, d.rad, 0, TAU); g.stroke(); g.setLineDash([]); } else drawSprite(g, sprite(q.k, myIdx(), 0, 0), q.x, q.y, 1, VS);
    g.globalAlpha = 1; g.lineWidth = .2; g.strokeStyle = 'rgba(10,6,24,.75)'; g.beginPath(); g.arc(q.x, q.y, r, 0, TAU); g.stroke(); g.lineWidth = .13; g.strokeStyle = '#ff6ad8'; g.lineCap = 'round'; if (p) { g.beginPath(); g.arc(q.x, q.y, r, -Math.PI / 2, -Math.PI / 2 + TAU * p); g.stroke(); }
    const tx = v.me && !i ? '⚡' + Math.ceil(Math.max(0, d.c - v.me.e)) : '⏳'; g.font = '800 .62px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = .16; g.strokeStyle = '#1a0a24'; g.lineJoin = 'round'; g.strokeText(tx, q.x, q.y + r + .3); g.fillStyle = '#ffd0f4'; g.fillText(tx, q.x, q.y + r + .3); g.restore();
  });
  // the guest's own cards on their way to the host
  for (const q of v.ghosts || []) {
    const d = CARDS[q.k]; g.save(); g.globalAlpha = .45;
    if (d.kind === 'spell') { g.strokeStyle = '#fff'; g.lineWidth = .07; g.setLineDash([.25, .2]); g.beginPath(); g.arc(q.x, q.y, d.rad, 0, TAU); g.stroke(); g.setLineDash([]); }
    else { drawSprite(g, sprite(q.k, myIdx(), 0, 0), q.x, q.y, 1, VS); g.globalAlpha = .9; g.strokeStyle = '#fff'; g.lineWidth = .07; g.beginPath(); g.arc(q.x, q.y, d.r * VS + .15, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, (now - q.t0) / 1000)); g.stroke(); }
    g.restore();
  }
  // aiming a card (mouse hover or a drag)
  if (selK && aim) {
    const d = CARDS[selK], q = nearOk(v.towers, selK, aim.x, aim.y), ok = !!q, off = q && Math.hypot(q.x - aim.x, q.y - aim.y) > .3, aimAt = aim; aim = q || aim;
    g.save(); if (off) { const ax = Math.max(0, Math.min(FW, aimAt.x)), ay = Math.max(0, Math.min(FH, aimAt.y)); g.globalAlpha = .85; g.strokeStyle = '#ffe08a'; g.lineWidth = .09; g.setLineDash([.28, .22]); g.lineDashOffset = -now / 120; ln(g, ax, ay, q.x, q.y); g.setLineDash([]); g.beginPath(); g.arc(q.x, q.y, .75 + .08 * Math.sin(now / 130), 0, TAU); g.stroke(); }
    g.globalAlpha = .5;
    if (d.roll) { g.strokeStyle = ok ? '#fff' : '#ff5a5a'; g.lineWidth = .08; lane(d, aim.x, aim.y); }
    else if (d.kind === 'spell') { g.strokeStyle = '#fff'; g.lineWidth = .07; g.beginPath(); g.arc(aim.x, aim.y, d.rad, 0, TAU); g.stroke(); }
    else { drawSprite(g, sprite(selK, myIdx(), 0, 0), aim.x, aim.y, 1, VS); if (!ok) { g.globalAlpha = .8; g.strokeStyle = '#ff5a5a'; g.lineWidth = .1; ln(g, aim.x - .5, aim.y - .5, aim.x + .5, aim.y + .5); ln(g, aim.x + .5, aim.y - .5, aim.x - .5, aim.y + .5); } }
    g.restore(); aim = aimAt;
  }
  // effects
  const nowS = now / 1000;
  fxAll = fxAll.filter(f => nowS - f.t < f.life);
  for (const f of fxAll) {
    if (nowS < f.t) continue;
    const k = Math.max(0, (nowS - f.t) / f.life);
    if (f.k === 'glow') { g.globalCompositeOperation = 'lighter'; glow(g, f.x, f.y, f.r * (.55 + .45 * Math.sqrt(k)), f.c, (1 - k) ** 1.5); g.globalCompositeOperation = 'source-over'; continue; }
    if (f.k === 'flip') { const a = Math.min(1, k * 8, (1 - k) * 4), q = Math.abs(Math.cos(Math.min(1, k * 2.4) * Math.PI)); g.globalCompositeOperation = 'source-over'; g.globalAlpha = a; drawSprite(g, sprite(f.c, 0, 0, 0), f.x, f.y - .7 - Math.sin(Math.min(1, k * 1.6) * Math.PI / 2) * .9, 1, 1.7, Math.max(.08, q), 1); g.globalAlpha = 1; }
    if (f.k === 'wave') { const r = f.r * (1 - (1 - k) ** 3); g.globalAlpha = (1 - k) * .16; g.fillStyle = `rgb(${f.c})`; g.beginPath(); g.arc(f.x, f.y, r, 0, TAU); g.fill(); g.globalAlpha = 1 - k; g.strokeStyle = `rgb(${f.c})`; g.lineWidth = .26 * (1 - k) + .02; g.stroke(); g.globalAlpha = 1; continue; }
    if (f.k === 'pillar') { g.globalCompositeOperation = 'lighter'; glow(g, f.x, f.y - 1.3, f.r * (1 - k * .6), f.c, (1 - k) * .9, 2.6); glow(g, f.x, f.y, f.r * 1.4, f.c, 1 - k, f.r * .7); g.globalCompositeOperation = 'source-over'; continue; }
    if (f.k === 'muzzle') { g.save(); g.translate(f.x, f.y); g.rotate(f.a); g.globalCompositeOperation = 'lighter'; const L = f.r * (.7 + .3 * k), w = f.r * .34 * (1 - k); g.globalAlpha = 1 - k; poly(g, [[-.1, -w * .5], [L * .45, -w], [L * .4, -w * .35], [L, 0], [L * .4, w * .35], [L * .45, w], [-.1, w * .5]], '#ffb040', false); poly(g, [[-.1, -w * .3], [L * .62, 0], [-.1, w * .3]], '#fff6d0', false); g.restore(); continue; }
    if (f.k === 'rays') { g.save(); g.translate(f.x, f.y); g.rotate(T * .5 + f.x); g.globalCompositeOperation = 'lighter'; g.fillStyle = `rgb(${f.c})`; const L = f.r * (.45 + .55 * Math.sqrt(k)); for (let i = 0; i < 10; i++) { g.rotate(TAU / 10); const w = .05 + (i % 3) * .035; g.globalAlpha = (1 - k) * .34; g.beginPath(); g.moveTo(0, 0); g.lineTo(L * Math.cos(w), -L * Math.sin(w)); g.lineTo(L * Math.cos(w), L * Math.sin(w)); g.fill(); } g.restore(); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; continue; }
    if (f.k === 'comet') { g.globalCompositeOperation = 'lighter'; for (let i = 0; i < 9; i++) { const q = Math.max(0, Math.min(1, k * 1.15 - i * .035)), m = 1 - (1 - q) ** 2; glow(g, f.x + (f.x1 - f.x) * m, f.y + (f.y1 - f.y) * m - Math.sin(m * Math.PI) * 1.5, .55 - i * .05, i ? f.c : '255,255,240', (1 - i / 10) * (k > .85 ? (1 - k) / .15 : 1)); } g.globalCompositeOperation = 'source-over'; continue; }
    if (f.k === 'soul') { g.globalCompositeOperation = 'lighter'; const y = f.y - .3 - k * 1.9, x = f.x + Math.sin(k * 7 + f.x) * .22; glow(g, x, y, f.r, f.c, (1 - k) * .8, f.r * 1.6); glow(g, x, y - .05, f.r * .4, '255,255,255', 1 - k); g.globalCompositeOperation = 'source-over'; continue; }
    if (f.k === 'slash') { g.save(); g.translate(f.x, f.y); g.rotate(f.a); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; const a0 = -1.15 + k * 1.2, a1 = Math.min(1.15, a0 + 1.5 * (1 - k * .5)); g.strokeStyle = `rgba(${f.c},${(1 - k) * .75})`; g.lineWidth = f.r * .34 * (1 - k); g.beginPath(); g.arc(0, 0, f.r, a0, a1); g.stroke(); g.strokeStyle = `rgba(255,255,255,${1 - k})`; g.lineWidth = f.r * .12 * (1 - k); g.beginPath(); g.arc(0, 0, f.r, a0, a1); g.stroke(); g.restore(); g.globalCompositeOperation = 'source-over'; continue; }
    if (f.k === 'fan') { g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; for (let i = 0; i < f.p.length; i += 2) { const X = f.p[i], Y = f.p[i + 1], q0 = Math.min(1, k * 1.3), q1 = Math.min(1, k * 1.3 + .45); g.strokeStyle = `rgba(255,190,80,${1 - k * .6})`; g.lineWidth = .11; ln(g, f.x + (X - f.x) * q0, f.y + (Y - f.y) * q0, f.x + (X - f.x) * q1, f.y + (Y - f.y) * q1); g.strokeStyle = '#fff6d0'; g.lineWidth = .045; ln(g, f.x + (X - f.x) * q0, f.y + (Y - f.y) * q0, f.x + (X - f.x) * q1, f.y + (Y - f.y) * q1); } g.globalCompositeOperation = 'source-over'; }
    else if (f.k === 'lasso') { const q = Math.min(1, k * 3), x = f.x + (f.x1 - f.x) * q, y = f.y - .5 + (f.y1 - f.y + .4) * q, a = Math.min(1, (1 - k) * 3); g.globalAlpha = a; for (const [w, c] of [[.12, INK], [.06, '#f0d088']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(f.x, f.y - .5); g.quadraticCurveTo((f.x + x) / 2, (f.y - .5 + y) / 2 - .5 * (1 - q), x, y); g.stroke(); g.beginPath(); g.ellipse(x, y + .1, .42 - .1 * q, .18, 0, 0, TAU); g.stroke(); } g.globalAlpha = 1; }
    else if (f.k === 'fuse') { const q = 1 + .18 * Math.sin(k * 40) * k; g.save(); g.translate(f.x, f.y); g.scale(q, q); g.lineWidth = .06; g.strokeStyle = INK; E(g, 0, 0, .3, .3, k > .6 && Math.sin(k * 60) > 0 ? '#ff5a3a' : '#2b2638'); E(g, -.09, -.1, .08, .06, 'rgba(255,255,255,.6)', false); g.restore(); glow(g, f.x + .1, f.y - .42, .3, '255,220,90', .9); }
    else if (f.k === 'bowl') { const q = Math.min(1, k * 1.1), x = f.x + (f.x1 - f.x) * q, y = f.y + (f.y1 - f.y) * q - Math.sin(q * Math.PI) * 1.6; g.lineWidth = .05; g.strokeStyle = INK; E(g, x, y - .1, .24, .15, '#ffffff'); g.fillStyle = '#d8544a'; g.beginPath(); g.arc(x, y - .04, .27, 0, Math.PI); g.closePath(); g.fill(); g.stroke(); }
    else if (f.k === 'peaks') { const h = Math.min(1, k * 9) * Math.min(1, (1 - k) * 3.2); g.lineWidth = .06; for (let i = 0; i < 9; i++) { const a = i * 2.4, q = i ? f.r * (.35 + .5 * ((i * .618) % 1)) : 0, x = f.x + Math.cos(a) * q, y = f.y + Math.sin(a) * q * .7, H = (i ? .8 + (i % 3) * .3 : 1.9) * h, w = i ? .24 : .42; if (H < .05) continue; g.strokeStyle = INK; poly(g, [[x - w, y + .15], [x + .03, y - H], [x + w, y + .15]], i % 2 ? '#8d8576' : '#9d9482'); poly(g, [[x - w * .35, y + .1], [x + .03, y - H * .93], [x + w * .1, y + .1]], '#d0c6b2', false); } }
    else if (f.k === 'ring') { g.strokeStyle = `rgba(${f.c},${(1 - k) * .8})`; g.lineWidth = .12 * (1 - k) + .02; g.beginPath(); g.arc(f.x, f.y, f.r * (.3 + .7 * k), 0, TAU); g.stroke(); }
    else if (f.k === 'flood') { for (const sg of [-1, 1]) { const y = f.y + sg * f.r * Math.min(1, k * 1.5), a = 1 - k; g.globalAlpha = a * .5; g.fillStyle = '#4ab8f0'; g.beginPath(); g.moveTo(0, f.y); g.lineTo(0, y); for (let x = 0; x <= FW; x += .75) g.lineTo(x, y + Math.sin(x * 1.9 + k * 9) * .22); g.lineTo(FW, f.y); g.closePath(); g.fill(); g.globalAlpha = a; g.strokeStyle = '#f0fdff'; g.lineWidth = .2; g.beginPath(); for (let x = 0; x <= FW; x += .75) x ? g.lineTo(x, y + Math.sin(x * 1.9 + k * 9) * .22) : g.moveTo(x, y); g.stroke(); g.globalAlpha = 1; } }
    else if (f.k === 'dome') {
      const a = Math.min(1, k * 14, (1 - k) * 9), y = f.y - .4, R = f.r * (k < .06 ? k / .06 : 1) * (1 + .02 * Math.sin(T * 9)); g.globalCompositeOperation = 'lighter'; glow(g, f.x, y, R * 1.35, '255,190,70', .4 * a); g.globalCompositeOperation = 'source-over';
      g.globalAlpha = .2 * a; g.fillStyle = '#ffd45a'; g.beginPath(); g.arc(f.x, y, R, 0, TAU); g.fill(); g.globalAlpha = a; g.strokeStyle = '#ffe9a0'; g.lineWidth = .13; g.stroke(); g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = .06;
      for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(f.x, y, R * .88, T * 1.6 + i * TAU / 3, T * 1.6 + i * TAU / 3 + 1.1); g.stroke(); } g.strokeStyle = 'rgba(255,226,140,.55)'; for (let i = 0; i < 6; i++) { const an = i * TAU / 6 - T * .5; g.beginPath(); for (let j = 0; j <= 6; j++) { const b = j * TAU / 6, x1 = f.x + Math.cos(an) * R * .56 + Math.cos(b) * R * .3, y1 = y + Math.sin(an) * R * .56 + Math.sin(b) * R * .3; j ? g.lineTo(x1, y1) : g.moveTo(x1, y1); } g.stroke(); }
      g.strokeStyle = '#ff8a2a'; g.lineWidth = .16; g.beginPath(); g.arc(f.x, y, R + .22, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - k)); g.stroke(); g.globalAlpha = 1;
    }
    else if (f.k === 'hush') { const a = Math.min(1, k * 12, (1 - k) * 10), y = f.y - .6; g.globalAlpha = a * .55; g.fillStyle = '#141236'; g.beginPath(); g.arc(f.x, y, f.r, 0, TAU); g.fill(); g.globalAlpha = a * .9; g.strokeStyle = '#8f9bff'; g.lineWidth = .08; g.setLineDash([.35, .25]); g.stroke(); g.setLineDash([]); g.fillStyle = '#dfe4ff'; g.textAlign = 'center'; g.textBaseline = 'middle'; for (let i = 0; i < 3; i++) { const q = (k * 5 + i / 3) % 1; g.globalAlpha = a * Math.sin(q * Math.PI); g.font = `800 ${.5 + q * .5}px "Baloo 2", system-ui`; g.fillText('Z', f.x + .2 + q * .9 + Math.sin(q * 6) * .15, y - q * 1.9); } g.globalAlpha = 1; }
    else if (f.k === 'rift') { const a = Math.min(1, k * 6, (1 - k) * 4), w = f.r * a, T1 = k * 9; g.globalCompositeOperation = 'lighter'; glow(g, f.x, f.y - .3, w * 1.9, '150,60,255', .7 * a); g.globalCompositeOperation = 'source-over'; g.globalAlpha = a; E(g, f.x, f.y - .3, w * .75, w * 1.05, '#14042e', false); g.lineWidth = .09; for (let i = 0; i < 4; i++) { g.strokeStyle = i % 2 ? '#c07aff' : '#7fe0ff'; g.beginPath(); g.ellipse(f.x, f.y - .3, w * (.75 - i * .15), w * (1.05 - i * .2), 0, T1 + i * 1.5, T1 + i * 1.5 + 3.6); g.stroke(); } g.globalAlpha = 1; }
    else if (f.k === 'chain') { g.strokeStyle = `rgba(${f.c || '170,230,255'},${1 - k})`; g.lineWidth = .1; g.beginPath(); for (let i = 0; i < f.p.length; i += 2) { if (!i) { g.moveTo(f.p[0], f.p[1] - .3); continue; } const x0 = f.p[i - 2], y0 = f.p[i - 1] - .3, x1 = f.p[i], y1 = f.p[i + 1] - .3; g.lineTo((x0 + x1) / 2 + (Math.random() - .5) * .4, (y0 + y1) / 2 + (Math.random() - .5) * .4); g.lineTo(x1, y1); } g.stroke(); }
    else if (f.k === 'lance') {    // the arrow of light: a long streak with a bright head running ahead
      const q = Math.min(1, k * 2.6), hx = f.x + (f.x1 - f.x) * q, hy = f.y + (f.y1 - f.y) * q, a = (1 - k) ** 1.3; g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
      g.strokeStyle = `rgba(70,190,255,${a * .5})`; g.lineWidth = .42 * (1 - k) + .05; ln(g, f.x, f.y, hx, hy); g.strokeStyle = `rgba(220,250,255,${a})`; g.lineWidth = .13; ln(g, f.x, f.y, hx, hy); glow(g, hx, hy, .7, '150,235,255', a); g.globalCompositeOperation = 'source-over';
    }
    else if (f.k === 'tongue') {    // out like a whip, back with a toad on its tip
      const q = k < .3 ? k / .3 : 1 - (k - .3) / .7, ox = f.x, oy = f.y - .45, hx = ox + (f.x1 - ox) * q, hy = oy + (f.y1 - oy) * q; g.lineCap = 'round'; for (const [w, c] of [[.26, '#3a1024'], [.16, '#ff7fae']]) { g.strokeStyle = c; g.lineWidth = w; ln(g, ox, oy, hx, hy); } E(g, hx, hy, .16, .14, '#ff9cc0', false); if (k >= .3) { g.lineWidth = .05; g.strokeStyle = '#160d22'; E(g, hx, hy, .24, .19, '#7cc84a'); }
    }
    else if (f.k === 'hook') {    // the line flies out, then reels in
      const q = k < .3 ? k / .3 : 1 - (k - .3) / .7, hx = f.x + (f.x1 - f.x) * q, hy = f.y + (f.y1 - f.y) * q; g.strokeStyle = '#16202c'; g.lineWidth = .13; g.beginPath(); g.moveTo(f.x, f.y - .5); g.quadraticCurveTo((f.x + hx) / 2, (f.y + hy) / 2 - .3, hx, hy - .1); g.stroke(); g.strokeStyle = '#eaf7ff'; g.lineWidth = .06; g.stroke();
      const an = Math.atan2(f.y1 - f.y, f.x1 - f.x); g.save(); g.translate(hx, hy - .1); g.rotate(an); for (const [w, c] of [[.2, '#16202c'], [.1, '#f2f8ff']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(-.1, 0); g.lineTo(.22, 0); g.arc(.22, .17, .17, -Math.PI / 2, Math.PI * .75); g.stroke(); } g.restore();
    }
    else if (f.k === 'beam') { g.strokeStyle = `rgba(255,${Math.max(60, 170 - f.w * 12)},40,${.85 * (1 - k)})`; g.lineWidth = .1 + f.w * .025; ln(g, f.x, f.y, f.x1, f.y1); g.strokeStyle = `rgba(255,245,190,${1 - k})`; g.lineWidth = .04 + f.w * .008; ln(g, f.x, f.y, f.x1, f.y1); }
    else if (f.k === 'bolt') {    // a forked bolt from the clouds, with a wide soft edge and a white heart
      const pts = []; let x = f.x + Math.sin(f.s || 1) * 1.2; for (let i = 0; i <= 7; i++) { const q = i / 7; pts.push([x + (f.x - x) * q + (i && i < 7 ? (Math.random() - .5) * .9 : 0), f.y - 7 * (1 - q)]); }
      const path = () => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.moveTo(pts[3][0], pts[3][1]); g.lineTo(pts[3][0] + .8, pts[3][1] + .7); g.lineTo(pts[3][0] + .7, pts[3][1] + 1.5); g.stroke(); };
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = (1 - k) * .45; g.strokeStyle = '#9ab8ff'; g.lineWidth = .42; path(); g.globalAlpha = 1 - k; g.strokeStyle = '#fffbe0'; g.lineWidth = .13; path(); glow(g, f.x, f.y, 1.5, '255,250,190', 1 - k); g.globalCompositeOperation = 'source-over';
    }
  }
  parts = parts.filter(p => nowS - p.t < p.life);
  for (const p of parts) {
    if (nowS < p.t) continue; const a = nowS - p.t, k = a / p.life, gr = p.gr != null ? p.gr : p.ty === 's' ? 0 : 1.5, dg = 1 - k * .35, x = p.x + p.vx * a * dg, y = p.y + p.vy * a * dg + a * a * gr;
    if (p.ty === 's') { glow(g, x, y, p.r * (.8 + 1.5 * k), p.c, (1 - k) * .5); continue; }
    if (p.ty === 'g') { g.globalCompositeOperation = 'lighter'; glow(g, x, y, p.r * (1.2 - .7 * k), p.c, 1 - k); g.globalCompositeOperation = 'source-over'; continue; }
    g.globalAlpha = 1 - k * k; const z = p.r * (1 - k * .4);
    if (p.ty === 'l') { g.strokeStyle = p.c; g.lineWidth = z; g.lineCap = 'round'; ln(g, x - p.vx * .06, y - p.vy * .06, x, y); }
    else if (p.ty === 'q') { g.save(); g.translate(x, y); g.rotate(a * 9 + p.vx); g.fillStyle = p.c; g.fillRect(-z, -z, z * 2, z * 1.6); g.restore(); }
    else if (p.ty === 'p') { g.fillStyle = p.c; g.fillRect(x - z, y - z * .35, z * 2, z * .7); g.fillRect(x - z * .35, y - z, z * .7, z * 2); }
    else { g.fillStyle = p.c; g.beginPath(); g.arc(x, y, z, 0, TAU); g.fill(); }
  }
  g.globalAlpha = 1;
  if (RU.includes('snow')) { g.fillStyle = '#ffffff'; for (let i = 0; i < 46; i++) { const p = (T * (.09 + (i % 5) * .02) + i * .618) % 1; g.globalAlpha = .75; g.beginPath(); g.arc(((i * 3.77) % FW + Math.sin(T + i) * .6 + p * 2) % FW, p * FH, .05 + (i % 3) * .025, 0, TAU); g.fill(); } g.globalAlpha = 1; }
  if (RU.includes('miasma')) { for (let i = 0; i < 9; i++) { const x = ((i * 4.7 + T * (.35 + i % 3 * .12)) % (FW + 8)) - 4, y = 14 + (i * 2.9) % 16; glow(g, x, y + Math.sin(T * .5 + i) * .6, 3.4, i % 2 ? '170,240,50' : '130,205,50', .5 + .08 * Math.sin(T + i), 1.8); } }
  skyFx(g, reg, T); partyFx();
  if (gloom > T) { g.globalAlpha = Math.min(1, (gloom - T) * 1.5) * .5; g.fillStyle = '#12040c'; g.fillRect(0, 0, FW, FH); g.globalAlpha = 1; }
  // numbers over a lantern that is being hit, and big words
  v.towers.forEach((t, i) => { const q = hitMem[i] = hitMem[i] && hitMem[i].id === (v.md && v.md.id) ? hitMem[i] : { id: v.md && v.md.id, hp: t.hp, n: 0, t: T }; if (t.hp < q.hp) q.n += q.hp - t.hp; q.hp = t.hp; if (q.n >= 1 && T - q.t > .45) { q.t = T; pop('-' + Math.round(q.n), t.x + rnd(-.8, .8), t.y - 1.6, t.team === 0 ? '#ff9a8a' : '#fff2b0', Math.min(1.1, .55 + q.n / 900), .8); q.n = 0; } });
  pops = pops.filter(p => T - p.t < p.life);
  for (const p of pops) { const k = (T - p.t) / p.life, z = p.z * (k < .12 ? .4 + k / .12 * .85 : k < .2 ? 1.25 - (k - .12) / .08 * .25 : 1); g.save(); g.translate(p.x, p.y - k * 1.1); g.scale(z, z); g.globalAlpha = k > .7 ? (1 - k) / .3 : 1; g.font = '800 1px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.strokeStyle = '#1b1020'; g.lineWidth = .24; const mw = (FW - 1) / z; g.strokeText(p.txt, 0, 0, mw); g.fillStyle = p.c; g.fillText(p.txt, 0, 0, mw); g.restore(); }
  drawEmos(g, T);
  // fireflies over the meadow
  for (const f of flies) { const x = (f.x + Math.sin(T * .3 + f.p) * 1.5 + FW) % FW, y = (f.y + Math.cos(T * .23 + f.p) * 1.2 + FH) % FH, a = .35 + .35 * Math.sin(T * 2 + f.p); g.fillStyle = `rgba(255,250,170,${a * .3})`; g.beginPath(); g.arc(x, y, .16, 0, TAU); g.fill(); g.fillStyle = `rgba(255,250,190,${a})`; g.beginPath(); g.arc(x, y, .06, 0, TAU); g.fill(); }
  g.restore();
  // the edges of the field: gold in double energy, red when your big lantern is dying
  const mn = v.towers[2], lowL = !mn.dead && mn.hp < mn.mh * .35, edge = lowL ? '255,40,40' : v.tri ? '255,90,200' : v.dbl || v.ot ? '255,190,70' : '';
  if (edge && v.ph === 'play') { const a = (lowL ? .34 : .16) + (lowL ? .16 : .07) * Math.sin(T * (lowL ? 6 : 3)); g.globalCompositeOperation = 'lighter'; for (const x of [0, W]) glow(g, x, H / 2, W * .16, edge, a, H * .62); g.globalCompositeOperation = 'source-over'; }
  if (flashA > 0) { g.globalAlpha = flashA; g.fillStyle = '#fff8e8'; g.fillRect(0, 0, W, H); g.globalAlpha = 1; flashA = Math.max(0, flashA - (now - (render.last || now)) / 1000 * 1.8); }
  if (CALM) shake = 0; if (shake > 0) shake = Math.max(0, shake - (now - (render.last || now)) / 1000 * 1.2);
  render.last = now;
  // a banner across the stream
  banners = banners.filter(b => nowS - b.t < 2.2);
  for (const b of banners) {
    if (nowS < b.t) continue;
    const k = (nowS - b.t) / 2.2, y = OY + 15 * TS, a = k < .15 ? k / .15 : k > .8 ? (1 - k) / .2 : 1;
    g.globalAlpha = a; g.fillStyle = 'rgba(10,8,20,.75)'; g.fillRect(0, y - 22, W, 44);
    g.fillStyle = b.txt === 'ot' ? '#ff8a8a' : b.txt === 'go' ? '#ffd27a' : '#ff9ae0'; g.font = '800 24px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = (b.s ? '800 19px' : '800 24px') + ' "Baloo 2", system-ui'; g.fillText(U(b.txt, { s: b.s == null ? '' : TX.en['st_' + b.s] ? U('st_' + b.s) : b.s }), W / 2, y + 2); g.globalAlpha = 1;
  }
}

/* ------------------------------------------------------------------ the views both sides draw */
const myIdx = () => role === 'guest' ? 1 : 0;
const mdOf = () => ({ m: S.mode, st: S.stage, w: S.wave, wt: Math.max(0, Math.ceil(S.wt)), id: S.mid, eb: S.eb, g: S.gold, tm: S.towers.map(t => t.mh), at: S.at, gl: glPack(), eg: S.eg && S.eg.i >= 0 ? [S.eg.i, r2(S.eg.h[0] / S.eg.n), r2(S.eg.h[1] / S.eg.n)] : null });
const glPack = () => { const G = S.gl || S.gn && { k: 'genie', a: S.gn[0], b: S.gn[1], n: genieN() }; if (!G) return null; const o = { k: G.k, a: r2(G.a), b: r2(G.b), n: G.n }; if (G.f) o.f = G.f.map(f => [f[0], r2(f[1])]); if (G.s) o.s = G.s.map(q => [q.x, q.y, r2(Math.max(0, q.d)), r2(q.t)]); return o; };
// what a player is about to do: the card in their hand, where they aim it, and cards already dropped that wait for energy
let mateAim = null, aimKey = '', aimT = 0;
function aimPack(v) {
  const k = v && v.ph === 'play' ? selKey(v) : null, p = k && aim ? nearOk(v.towers, k, aim.x, aim.y) : null, w = [];
  if (v && v.me) for (const q of waits) if (v.me.hand.includes(q.k)) w.push(CK.indexOf(q.k), q.x, q.y);
  return { am: k ? p ? [CK.indexOf(k), r2(p.x), r2(p.y)] : [CK.indexOf(k)] : null, w };
}
function aimRead(q, hand) {
  const ok = a => { const k = CK[a[0]]; return k && hand && hand.includes(k) ? k : null; }, at = (x, y) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= FW && y >= 0 && y <= FH;
  const A = q && Array.isArray(q.am) ? q.am : null, k = A && ok(A), W0 = q && Array.isArray(q.w) ? q.w : [], w = [];
  for (let i = 0; i + 2 < W0.length && w.length < 4; i += 3) { const n = ok([W0[i]]); if (n && at(W0[i + 1], W0[i + 2])) w.push({ k: n, x: W0[i + 1], y: W0[i + 2] }); }
  return { am: k ? at(A[1], A[2]) ? { k, x: A[1], y: A[2] } : { k } : null, w };
}
// the guest tells the host as it aims (the host puts its own aim in every snapshot)
function sendAim(now) {
  if (!conn || !conn.open) { aimKey = ''; return; }
  const q = aimPack(V), key = JSON.stringify(q); if (key === aimKey ? (!q.am && !q.w.length) || now - aimT < 1500 : now - aimT < (conn.relay ? 150 : 70)) return;
  if (backlog(conn) > 24000) return; aimKey = key; aimT = now; try { conn.send(Object.assign({ t: 'aim' }, q)); } catch (e) {}
}
const pickFor = o => S.pick && S.pick.o[o] ? { kd: S.pick.kd || '', n: S.pick.n || 0, o: S.pick.o[o], d: S.pick.d[o], t: Math.max(0, Math.ceil(S.pick.t)) } : null;
function hostView() {
  const me = S.pl[0], mate = S.pl[1];
  return { left: S.left, ot: S.ot, dbl: S.dbl, tri: S.tri, ph: S.ph, pz: S.paused, res: S.res, df: S.df, as: S.ais[0].st, as2: S.ais[1] ? S.ais[1].st : null, cr: S.cr,
    towers: S.towers, units: S.units.map(u => ({ id: u.id, k: u.k, x: u.x, y: u.y, hp: u.hp / u.mh, o: u.o, ang: u.ang, a: u.a, dep: u.dep, dep0: u.dep0, st: u.stun > 0, sl: u.slow > 0, ch: u.run >= (CARDS[u.k].charge || 99) || u.jp > 0 || u.dsh > 0, iv: hidden(u), pm: u.pm > 0 || u.qk > 0, hs: u.hs > 0, hz: u.hz > 0, cg: u.cg || 0, cu: u.cu > 0, cl: !!u.cl, gr: u.gr || 0, fl: u.fl, bs: u.boss, el: !!u.el, a2: u.a2, fs: !!u.fs, vn: u.vn > 0, en: u.en > 0, rv: u.rv || 0, br: u.br || 0, rf: u.rfx > S.t, fz: !!u.fz, fv: u.fv || 0, mc: u.mcT > 0, mk: u.mk > 0, sh: u.sh > 0 ? Math.max(1, Math.round(Math.min(1, u.sh / (u.sm || u.sh)) * 7)) : 0 })),
    orb: S.orb || null, md: mdOf(), pick: pickFor(0), pj: S.pj, casts: S.casts, me: { e: me.e, hand: me.hand, nx: me.q[0] }, mate: mate ? Object.assign({ n: mate.name, r: GROW[S.mode] ? mate.role : '', e: mate.e, off: role === 'host' && (!(conn && conn.open) || !!(mateP && mateP.aw)), aw: !!(conn && conn.open), hand: mate.hand, nx: mate.q[0] }, aimRead(conn && conn.open && mateAim && performance.now() - mateAim.at < 5000 ? mateAim : null, mate.hand)) : null };
}
function snap() {
  const Uu = [], PJ = [], C = [];
  for (const u of S.units) Uu.push(u.id, CK.indexOf(u.k), r2(u.x), r2(u.y), Math.ceil(u.hp / u.mh * 100), u.o, Math.round(((u.ang % TAU) + TAU) % TAU / TAU * 32) & 31, (u.a > 0 ? 1 : 0) | (u.stun > 0 ? 2 : 0) | (u.fl > 0 ? 4 : 0) | (u.slow > 0 ? 128 : 0) | (u.run >= (CARDS[u.k].charge || 99) || u.jp > 0 || u.dsh > 0 ? 256 : 0) | (u.pm > 0 || u.qk > 0 ? 4194304 : 0) | (u.hs > 0 ? 512 : 0) | (hidden(u) ? 1024 : 0) | (u.boss ? 2048 : 0) | (u.a2 ? 4096 : 0) | (u.hz > 0 ? 8192 : 0) | (Math.round((u.cg || 0) * 7) << 14) | (u.cu > 0 ? 131072 : 0) | ((Math.min(63, u.gr || 0) & 7) << 18) | ((Math.min(63, u.gr || 0) >> 3) << 28) | (u.cl ? 2097152 : 0) | (u.el ? 8388608 : 0) | ((u.sh > 0 ? Math.max(1, Math.round(Math.min(1, u.sh / (u.sm || u.sh)) * 7)) : 0) << 24) | (u.fs ? 134217728 : 0) | (u.dep > 0 ? Math.max(1, Math.round(u.dep / (u.dep0 || 1) * 15)) << 3 : 0), u.dep > 0 ? r2(u.dep0) : 0);
  for (const p of S.pj) PJ.push(p.id, PJK.indexOf(p.k), r2(p.x), r2(p.y), p.team);
  for (const c of S.casts) C.push(CK.indexOf(c.k), r2(c.x), r2(c.y), r2(c.t), c.team);
  const CD = S.casts.flatMap((c, i) => c.du && c.du !== CARDS[c.k].dur ? [i, r2(c.du)] : []);
  const g = S.pl[1], h = S.pl[0], XS = []; for (const u of S.units) { const f = (u.vn > 0 ? 1 : 0) | (u.en > 0 ? 2 : 0) | (u.rv || 0) << 2 | (u.mk > 0 ? 16 : 0) | Math.min(3, u.br || 0) << 5 | (u.rfx > S.t ? 128 : 0) | (u.fz ? 256 : 0) | (u.mcT > 0 ? 512 : 0) | (u.fz ? Math.round((u.fv || 1.22) * 10) << 10 : 0); if (f) XS.push(u.id, f); }
  return { t: 's', ak: hostSeq, hq: lastSeen ? Math.min(99, Math.round((Date.now() - lastSeen) / 100)) : 0, L: r2(S.left), ot: S.ot ? 1 : 0, db: S.tri ? 2 : S.dbl ? 1 : 0, ph: S.ph, pz: S.paused, res: S.res, df: S.df, as: S.ais[0].st, as2: S.ais[1] ? S.ais[1].st : null, cr: S.cr,
    tw: S.towers.map(t => t.dead ? -1 : Math.ceil(t.hp)), fl: S.towers.map(t => t.fl > 0 ? 1 : 0), ts: S.towers.some(t => t.sh > 0) ? S.towers.map(t => t.sh > 0 && !t.dead ? [Math.ceil(t.sh), t.sm] : 0) : 0, U: Uu, PJ, C, CD: CD.length ? CD : undefined, OB: S.orb ? [S.orb.x, S.orb.y, r2(S.orb.t)] : undefined, XS, FX: S.fxOut.slice(-40),
    me: g ? { e: r2(g.e), h: g.hand.map(k => CK.indexOf(k)), nx: CK.indexOf(g.q[0]), rg: r2(g.rg || 1) } : null, mate: Object.assign({ n: h.name, r: GROW[S.mode] ? ROLES.indexOf(h.role) : -1, e: r2(h.e), h: h.hand.map(k => CK.indexOf(k)), nx: CK.indexOf(h.q[0]) }, aimPack(V)), md: mdOf(), pk: pickFor(1) };
}
const mateOf = m => { const hand = Array.isArray(m.h) ? m.h.map(i => CK[i]) : null; return Object.assign({ n: m.n, r: ROLES[m.r] || '', e: m.e, hand, nx: CK[m.nx] }, aimRead(m, hand)); };
const TW0 = mkTowers();
function decode(m) {
  const towers = TW0.map((t, i) => Object.assign({}, t, { hp: Math.max(0, m.tw[i]), mh: m.md && m.md.tm ? m.md.tm[i] : t.mh, dead: m.tw[i] < 0, fl: m.fl ? m.fl[i] : 0, sh: m.ts && m.ts[i] ? m.ts[i][0] : 0, sm: m.ts && m.ts[i] ? m.ts[i][1] : 0 }));
  const units = [], pj = [], casts = [];
  for (let i = 0; i < m.U.length; i += 9) { const f = m.U[i + 7], dq = (f >> 3) & 15, d0 = m.U[i + 8] || 1; units.push({ id: m.U[i], k: CK[m.U[i + 1]], x: m.U[i + 2], y: m.U[i + 3], hp: m.U[i + 4] / 100, o: m.U[i + 5], ang: m.U[i + 6] / 32 * TAU, a: f & 1 ? .15 : 0, st: !!(f & 2), sl: !!(f & 128), ch: !!(f & 256), hs: !!(f & 512), iv: !!(f & 1024), bs: !!(f & 2048), a2: !!(f & 4096), hz: !!(f & 8192), cg: ((f >> 14) & 7) / 7, cu: !!(f & 131072), gr: ((f >> 18) & 7) | (((f >> 28) & 7) << 3), cl: !!(f & 2097152), pm: !!(f & 4194304), sh: (f >> 24) & 7, fs: !!(f & 134217728), el: !!(f & 8388608), fl: f & 4 ? .1 : 0, dep: dq ? dq / 15 * d0 : 0, dep0: d0 }); }
  if (m.XS && m.XS.length) { const q = new Map(units.map(u => [u.id, u])); for (let i = 0; i < m.XS.length; i += 2) { const u = q.get(m.XS[i]), f = m.XS[i + 1]; if (u) { u.vn = !!(f & 1); u.en = !!(f & 2); u.rv = f >> 2 & 3; u.mk = !!(f & 16); u.br = f >> 5 & 3; u.rf = !!(f & 128); u.fz = !!(f & 256); u.mc = !!(f & 512); u.fv = (f >> 10 & 31) / 10; } } }
  for (let i = 0; i < m.PJ.length; i += 5) pj.push({ id: m.PJ[i], k: PJK[m.PJ[i + 1]], x: m.PJ[i + 2], y: m.PJ[i + 3], team: m.PJ[i + 4] });
  for (let i = 0; i < m.C.length; i += 5) casts.push({ k: CK[m.C[i]], x: m.C[i + 1], y: m.C[i + 2], t: m.C[i + 3], team: m.C[i + 4] });
  if (m.CD) for (let i = 0; i < m.CD.length; i += 2) if (casts[m.CD[i]]) casts[m.CD[i]].du = m.CD[i + 1];
  return { left: m.L, ot: !!m.ot, dbl: !!m.db, tri: m.db === 2, ph: m.ph, pz: m.pz, res: m.res, df: m.df, as: m.as, as2: m.as2 || null, cr: m.cr, towers, units, pj, casts,
    meRaw: m.me ? { e: m.me.e, hand: m.me.h.map(i => CK[i]), nx: CK[m.me.nx], rg: m.me.rg || 1 } : null, mate: m.mate ? mateOf(m.mate) : null, md: m.md || null, pick: m.pk || null, orb: m.OB ? { x: m.OB[0], y: m.OB[1], t: m.OB[2] } : null };
}
// the guest's view: blend between the last two snapshots, then lay its own unconfirmed cards on top
function guestView(now) {
  const cur = G.cur, prev = G.prev || cur, k = clamp((now - G.at) / Math.max(sendMs(), G.iv || 0), 0, 1);
  const pm = new Map(prev.units.map(u => [u.id, u])), qm = new Map(prev.pj.map(p => [p.id, p]));
  const units = cur.units.map(u => { const o = pm.get(u.id); return o ? Object.assign({}, u, { x: o.x + (u.x - o.x) * k, y: o.y + (u.y - o.y) * k }) : u; });
  const pj = cur.pj.map(p => { const o = qm.get(p.id); return o ? Object.assign({}, p, { x: o.x + (p.x - o.x) * k, y: o.y + (p.y - o.y) * k }) : p; });
  const live = cur.ph === 'play' && !cur.pz, el = live ? (now - G.at) / 1000 : 0;
  const tn = performance.now(); pend = pend.filter(q => tn - q.t0 < 5000);
  let me = null;
  if (cur.meRaw) {
    const r = cur.meRaw, hand = r.hand.slice(); let nx = r.nx, e = Math.min(EMAX, r.e + el / EREGEN * Math.max(cur.md && cur.md.eb || 1, cur.tri ? 3 : cur.dbl ? 2 : 1) * (r.rg || 1));
    for (const q of pend) { const i = hand[q.s] === q.k ? q.s : hand.indexOf(q.k); if (i < 0) continue; hand[i] = nx || null; nx = null; e -= CARDS[q.k].c; const b = baseOf(q.k); catTo(hand, b); if (isCat(nx)) nx = '~' + b; }
    me = { e: Math.max(0, e), hand, nx };
  }
  return Object.assign({}, cur, { units, pj, left: cur.left - (live ? el : 0), casts: cur.casts.map(c => Object.assign({}, c, { t: CARDS[c.k].dur ? c.t - el : Math.max(0, c.t - el), y: CARDS[c.k].roll && c.t < el ? c.y + (c.team ? 1 : -1) * CARDS[c.k].roll * Math.min(el, el - c.t) : c.y })), me, ghosts: pend });
}

/* ------------------------------------------------------------------ the card bar and the top bar */
let sel = -1, aim = null, V = null;
const selKey = v => sel >= 0 && v && v.me && v.me.hand[sel] || null;
const cardsEl = $('#cards');
const cardEls = [0, 1, 2, 3].map(i => { const b = document.createElement('button'); b.type = 'button'; b.className = 'card'; b.dataset.i = i; b.innerHTML = '<span class="pic"><img alt=""></span><span class="nm"></span><b></b><i></i>'; cardsEl.appendChild(b); return b; });
const upName = u => u.includes(':') ? U('bo_' + u.split(':')[0], { c: CNm(u.split(':')[1]) }) : U('up_' + u);
// what this battle is about: a clock to hold or to beat, or a race between the two sides
const goalEl = $('#goal'), mmss = t => { t = Math.max(0, Math.ceil(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
function goalHud(G) {
  if (goalEl.hidden === !!G) goalEl.hidden = !G; if (!G) { goalHud.k = ''; return; }
  const race = G.k === 'dash' || G.k === 'genie' || G.k === 'flag' || G.k === 'kill' || G.k === 'star', a = Math.min(G.n, Math.floor(G.a)), b = Math.min(G.n, Math.floor(G.b)), tm = G.k === 'hold' || G.k === 'rush', key = [G.k, tm ? mmss(G.a) : G.k === 'hunt' ? Math.ceil(G.a) : a, b, LANG].join(); if (goalHud.k === key) return; goalHud.k = key;
  goalEl.className = (race ? 'race' : '') + (G.k === 'rush' && G.a <= 20 ? ' hot' : ''); const bar = (n, c) => `<s class="${c}"><i style="transform:scaleX(${Math.min(1, n / G.n).toFixed(3)})"></i></s>`;
  goalEl.innerHTML = `<span aria-hidden="true">${RICO[G.k]}</span>` + (race ? `<b class="us">${a}</b>${bar(G.a, 'us')}<em>${G.n}</em>${bar(G.b, 'th')}<b class="th">${b}</b>` : `<em>${esc(U('gl_' + G.k))}</em>${bar(G.a, G.k === 'hunt' ? 'th' : 'us')}<b>${tm ? mmss(G.a) : G.k === 'hunt' ? Math.ceil(G.a) + '%' : a + '/' + G.n}</b>`);
}
let barKey = '', lastClock = '', lastCr = '', lastMate = '';
function hud(v) {
  const L = Math.max(0, MATCH - v.left), m = Math.floor(L / 60), s = Math.floor(L % 60), ct = m + ':' + String(s).padStart(2, '0');
  if (ct !== lastClock) { if (!!v.ot !== lastClock.startsWith('+')) lastCr = ''; lastClock = ct; const c = $('#clock'); c.textContent = ct; c.className = v.tri ? 'ot' : v.dbl ? 'dbl' : ''; $('#bar').classList.toggle('x2', !!v.dbl); }
  const cr = v.cr.join() + LANG + v.df + !!v.as2; if (cr !== lastCr) { lastCr = cr; $('#crUs').textContent = v.cr[0]; $('#crThem').textContent = v.cr[1]; $('#aiTag').textContent = U(v.as2 ? 'aiTag2' : 'aiTag', { d: U('d_' + (v.df || 'normal')) }); $('#usTag').textContent = U(v.mate ? 'usTag2' : 'usTag'); $('#clockL').textContent = U(v.ot ? 'otL' : 'timeL'); }
  goalHud(v.md && v.ph === 'play' ? v.md.gl : null);
  hud.wv = v.md && v.md.m === 'waves' && v.ph === 'play' ? v : null;
  const md = v.md, ml = !md || md.m === 'quick' ? '' : md.m === 'camp' ? U('stageN', { n: stNo(md.st) }) : U('waveN', { n: md.w, t: md.wt });
  if (ml + '|' + lastCr !== hud.ml) { hud.ml = ml + '|' + lastCr; $('#clockL').textContent = ml || U(v.ot ? 'otL' : 'timeL'); }
  const pk = v.pick, pkey = pk ? pk.o.join() + pk.d + LANG + (pk.d ? '' : pk.t) : '';
  if (pkey !== hud.pk) { hud.pk = pkey; const p = $('#pickPane'); p.hidden = !pk || v.ph !== 'play';
    if (pk) { $('#pickH').textContent = pk.d ? U('pickWait') : pk.kd === 'draft' ? U('draftH', { n: pk.n, m: DRAFTN }) : U(pk.kd === 'boon' ? 'boonH' : 'pickH'); $('#pickT').textContent = pk.d ? '' : (pk.kd === 'draft' ? U('draftT') + ' ' : '') + U('pickT', { t: pk.t }); const b = $('#pickBtns'); b.className = 'btns ' + (pk.kd === 'draft' ? 'dcards' : 'col');
      b.innerHTML = pk.d ? '' : pk.o.map((u, i) => `<button type="button" class="btn up" data-i="${i}">${pk.kd === 'draft' ? `<img alt="" src="${portrait(u, myIdx())}"><b>${CARDS[u].c}</b><span>${esc(CNm(u))}</span>` : (u.includes(':') ? `<img alt="" src="${portrait(u.split(':')[1], myIdx())}">` : '') + `<span>${esc(upName(u))}</span>`}</button>`).join(''); b.querySelectorAll('button').forEach(x => x.onclick = () => act({ t: 'pick', i: +x.dataset.i })); } }
  const mt = v.mate ? `${myIdx() ? 'p0' : ''}|${v.mate.off ? (v.mate.aw ? 2 : 1) : 0}|${v.mate.r}|${v.mate.n} ⚡${Math.floor(v.mate.e)}` : '';
  if (mt !== lastMate) { lastMate = mt; const el = $('#mate'); el.hidden = !v.mate; if (v.mate) { el.textContent = `${v.mate.off ? '' : '🎁 '}${v.mate.n} ${v.mate.off ? '· ' + U(v.mate.aw ? 'mateAway' : 'mateOff') : '⚡' + Math.floor(v.mate.e)}`; el.title = (v.mate.r ? U('r_' + v.mate.r) + ' · ' : '') + U('giftHint'); el.className = 'mate' + (myIdx() ? ' p0' : '') + (v.mate.off ? ' off' : ''); } }
  matePanel(v.mate, v.ph);
  const me = v.me; if (!me) return;
  const ef = (me.e / EMAX).toFixed(3); if (hud.ef !== ef) { hud.ef = ef; $('#eFill').style.transform = 'scaleX(' + ef + ')'; }
  const en = String(Math.floor(me.e)); if ($('#eNum').textContent !== en) $('#eNum').textContent = en;
  const o = myIdx(), key = me.hand.join() + '|' + me.nx + '|' + sel + '|' + o + '|' + LANG + '|' + waits.map(w => w.k);
  if (key !== barKey) {
    barKey = key; selInfo(sel >= 0 ? me.hand[sel] : null);
    me.hand.forEach((k, i) => { const b = cardEls[i]; b.classList.toggle('unk', !k); b.classList.toggle('sel', i === sel && !!k); b.classList.toggle('wait', waits.some(w => w.k === k)); b.classList.toggle('p1', o === 1); b.querySelector('img').src = k ? portrait(k, o) : ''; b.querySelector('img').style.visibility = k ? '' : 'hidden'; b.classList.toggle('cat', isCat(k)); b.querySelector('b').textContent = k ? costL(k) : ''; b.querySelector('.nm').textContent = k ? CNm(k) : ''; b.title = k ? CNm(k) : ''; b.dataset.kind = k ? CARDS[k].kind : ''; b.dataset.rar = k ? rarOf(k) : ''; });
    const ni = $('#nextImg'); ni.src = me.nx ? portrait(me.nx, o) : portrait('fire', o); ni.classList.toggle('unk', !me.nx);
  }
  me.hand.forEach((k, i) => { const b = cardEls[i], c = k && !CARDS[k].echo ? CARDS[k].c : 99, f = c > me.e ? (1 - me.e / c) * 100 : 0, fs = f.toFixed(0) + '%'; if (b._f !== fs) { b._f = fs; b.querySelector('i').style.height = fs; b.classList.toggle('poor', f > 0); b.classList.toggle('ready', !!k && f === 0); } });
  $('#pausePane').hidden = !(v.pz && v.ph === 'play');
  if (v.pz) { const t = U('pausedBy', { p: v.pz }); if ($('#pauseBy').textContent !== t) $('#pauseBy').textContent = t; }
  const over = v.ph === 'over'; if (!over) hud.ov = 0; else if (!hud.ov) hud.ov = performance.now();
  $('#endPane').hidden = !over || performance.now() - hud.ov < (CALM ? 300 : 1500); $('#endPane').classList.toggle('won', v.res === 'win');    // first the last lantern falls, then the result if (over) $('#sinfo').hidden = true;
  if (over) {
    const k = v.res + LANG + v.cr.join() + (v.md ? v.md.id : '');
    if ($('#endPane')._k !== k) { $('#endPane')._k = k; $('#endTitle').textContent = U(v.res || 'draw'); $('#endTitle').style.color = v.res === 'win' ? '#ffcf7a' : v.res === 'lose' ? '#c98bff' : '#fff'; $('#endSub').textContent = U('endSub', { a: v.cr[0], b: v.cr[1], d: U('d_' + (v.df || 'normal')), s: v.as ? U('st_' + v.as) + (v.as2 ? ' + ' + U('st_' + v.as2) : '') : '' });
      const md = v.md, r = grant(v); $('#againBtn').hidden = false; $('#nextBtn').hidden = !(md && md.m === 'camp' && v.res === 'win' && !lastSt(md.st));
      if (md && md.m === 'waves') { $('#endTitle').textContent = U('wavesOver'); $('#endTitle').style.color = '#ffcf7a'; $('#endSub').textContent = U('wavesEnd', { w: md.w }) + (r && r.rec ? ' · ' + U('newRec') : ''); }
      else if (md && md.m === 'camp') $('#endSub').textContent = v.res === 'win' && r ? '★'.repeat(r.stars || 1) + '☆'.repeat(3 - (r.stars || 1)) + (r.cap ? ' · ' + U('capUp', { n: r.cap }) : r.first && !lastSt(md.st) ? ' · ' + U('nextOpen') : '') : U('campLose', { n: stNo(md.st) });
      $('#endGold').innerHTML = r && r.g ? r.items.map(x => `<li><span>${esc(U('g_' + x[0], x[2]))}</span><b>+${fmtG(x[1])}</b></li>`).join('') + `<li class="tot"><span>${esc(U('goldTot', { g: fmtG(PROG.gold) }))}</span><b>+${fmtG(r.g)} 🪙</b></li>` : ''; }
  }
}
// your partner's hand and energy, small, above the right end of your own cards
const mpEl = $('#matePanel'); mpEl.innerHTML = '<div class="mpc">' + '<div class="mpk"><img alt=""><b></b><i></i></div>'.repeat(4) + '</div><div class="mpe"><b></b><span><i></i></span></div>';
const mpK = [...mpEl.querySelectorAll('.mpk')], mpN = mpEl.querySelector('.mpe b'), mpF = mpEl.querySelector('.mpe i');
function matePanel(m, ph) {
  const on = !!(m && m.hand && ph === 'play'); if (mpEl.hidden === on) mpEl.hidden = !on; if (!on) return;
  const o = 1 - myIdx(), key = m.hand.join() + '|' + o + LANG + (m.off ? 1 : 0) + m.r + m.n, st = (m.am ? m.am.k : '') + '|' + m.w.map(w => w.k);
  if (mpEl._k !== key) { mpEl._k = key; mpEl._s = null; mpEl.className = (o ? 'p1' : 'p0') + (m.off ? ' off' : ''); if (m.r) mpEl.dataset.ro = ROICO[m.r]; else delete mpEl.dataset.ro; mpEl.setAttribute('aria-label', (m.r ? U('r_' + m.r) + '. ' : '') + U('mateHand', { p: m.n, c: m.hand.filter(Boolean).map(CNm).join(', ') })); m.hand.forEach((k, i) => { const b = mpK[i], im = b.firstChild; im.style.visibility = k ? '' : 'hidden'; if (k) im.src = portrait(k, o); b.classList.toggle('cat', isCat(k)); b.children[1].textContent = k ? costL(k) : ''; b._f = null; }); }
  if (mpEl._s !== st) { mpEl._s = st; m.hand.forEach((k, i) => { mpK[i].classList.toggle('held', !!k && !!m.am && m.am.k === k); mpK[i].classList.toggle('wait', !!k && m.w.some(w => w.k === k)); }); }
  const n = String(Math.floor(m.e)); if (mpN.textContent !== n) mpN.textContent = n; mpF.style.width = (m.e / EMAX * 100).toFixed(1) + '%';
  m.hand.forEach((k, i) => { const c = k && !CARDS[k].echo ? CARDS[k].c : 99, f = c > m.e ? Math.round((1 - m.e / c) * 100) : 0; if (mpK[i]._f !== f) { mpK[i]._f = f; mpK[i].lastChild.style.height = f + '%'; mpK[i].classList.toggle('ready', !!k && !f); } });
}
let toastT = 0;
function toast(msg, warn) { const el = $('#toast'); el.textContent = msg; el.style.color = warn ? '#ffb3a0' : ''; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 2200); }

/* ------------------------------------------------------------------ input */
function toTile(px, py) { return { x: (px - OX) / TS, y: (py - OY) / TS }; }
const inField = p => p.x >= 0 && p.x <= FW && p.y >= 0 && p.y <= FH;
function pickCard(i) {
  const v = V; if (!v || !v.me) return; const k = v.me.hand[i];
  if (!k) return toast(U('no_wait'));
  waits = waits.filter(w => w.k !== k);    // tapping a waiting card takes it back
  sel = sel === i ? -1 : i; audio(); barKey = '';
  if (sel >= 0) tone(CARDS[k].c > v.me.e ? 200 : 440, .06, 'sine', .03);
}
function tryPlay(p) {
  const v = V; if (!v || !v.me || sel < 0 || v.ph !== 'play') return;
  const k = v.me.hand[sel]; if (!k) return;
  if (CARDS[k].echo) { sel = -1; aim = null; barKey = ''; tone(160, .1, 'square', .04); return toast(U('no_echo'), true); }
  if (v.pz) return toast(U('no_paused'), true);
  const q = nearOk(v.towers, k, p.x, p.y); if (!q) { toast(U('no_zone'), true); tone(160, .1, 'square', .04); return; }
  if (Math.hypot(q.x - p.x, q.y - p.y) > .3) tone(300, .08, 'triangle', .05, 1.5);
  const w = { k, x: r2(q.x), y: r2(q.y), t0: performance.now() }; waits = waits.filter(o => o.k !== k);
  if (CARDS[k].c > v.me.e - (role === 'guest' ? .1 : 0)) { waits.push(w); tone(260, .07, 'sine', .04); if (waitTip++ < 3) toast(U('waitE')); } else playWait(w);
  sel = -1; aim = null; barKey = '';
}
// cards already dropped on the field that still lack energy: first dropped, first paid
let waits = [], waitTip = 0, lastW = null;
function playWait(w) { const h = V.me.hand, i = h.indexOf(w.k); if (i < 0) return; lastW = w; act({ t: 'play', s: i, k: w.k, x: w.x, y: w.y }); }
function tickWait(v) {
  if (!waits.length) return; if (v.ph !== 'play' || !v.me) { waits = []; barKey = ''; return; }
  const n = performance.now(), w0 = waits.length; waits = waits.filter(w => v.me.hand.includes(w.k) || n - w.t0 < 1500); if (waits.length !== w0) barKey = '';
  const w = waits.find(q => v.me.hand.includes(q.k)); if (!w || v.pz || n - (w.hold || -9e9) < 350 || v.me.e < Math.min(EMAX, CARDS[w.k].c + (role === 'guest' ? .1 : 0))) return;
  const q = nearOk(v.towers, w.k, w.x, w.y); waits = waits.filter(o => o !== w); barKey = ''; if (q) playWait(Object.assign(w, { x: r2(q.x), y: r2(q.y), t0: n }));
}
let drag = null, hold = null;
// hold a card to read what it does; let go to close
// a short line about the picked card, at the top where it never covers your half
function selInfo(k) {
  const el = $('#sinfo'); if (!k) { el.hidden = true; return; }
  const A = abilities(k, nowF(k)).slice(0, 2), bits = tipBits(k);
  el.innerHTML = `<b><span class="cost">${costL(k)}</span>${esc(CNm(k))}</b><span>${esc((CN[LANG][baseOf(k)] || CN.en[baseOf(k)])[1])}</span>${bits.length ? `<em>${bits.map(esc).join(' · ')}</em>` : ''}${A.length ? `<i>${A.map(esc).join(' · ')}</i>` : ''}`;
  el.style.top = ($('#top').getBoundingClientRect().bottom + 6) + 'px'; el.hidden = false;
}
function tipBits(k) {
  const d = CARDS[k], f = nowF(k), s = cstat(k, f), bits = [];
  if (s.hp) bits.push('❤️ ' + (d.n > 1 ? d.n + '×' + Math.round(d.hp * f) : s.hp));
  if (s.dps) bits.push('⚔️ ' + nf(s.dps >= 1000 ? Math.round(s.dps) : s.dps) + '/s');
  if (s.dmg) bits.push('💥 ' + s.dmg);
  if (d.rng) bits.push('🎯 ' + (d.rng < 1.3 ? I('melee') : I('tiles', { n: nf(d.rng) })));
  if (d.spd) bits.push('👟 ' + (d.spd < .8 ? I('slow') : d.spd < 1.2 ? I('mid') : d.spd < 1.7 ? I('fast') : I('vfast')));
  if (d.rad && d.kind === 'spell' && !d.echo) bits.push('◎ ' + I('tiles', { n: nf(d.rad) }));
  const g = ugf(f), hq = d.hasteT ? faster(HZ, g) : d.swift || d.aura ? faster(HS, g) : 0; if (hq) bits.push('⚡ +' + Math.round(hq * 100) + '%');
  if (d.life || d.hasteT || d.veil) bits.push('⏳ ' + I('sec', { n: d.life || nf(durUp(d, g)) }));
  if (d.dmg) bits.push(d.bt ? I('tBld') : d.hitsAir ? I('tAll') : I('tGround'));
  return bits;
}
function showTip(k) {
  const d = CARDS[k], el = $('#tip'), A = abilities(k, nowF(k)).slice(0, 4), bits = tipBits(k);
  el.innerHTML = `<div class="th ${d.kind}"><img alt="" src="${portrait(k, myIdx())}"><div><b>${esc(CNm(k))}</b><small><span class="cost">${costL(k)}</span> ${esc(I('kind.' + d.kind))} <em class="rar r${rarOf(k)}">${esc(IX[LANG].rar[rarOf(k)])}</em></small></div></div>
    <p class="td">${esc((CN[LANG][baseOf(k)] || CN.en[baseOf(k)])[1])}</p>${bits.length ? `<p class="ts">${bits.map(esc).join(' · ')}</p>` : ''}${A.length ? `<ul>${A.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  el.style.bottom = (innerHeight - $('#bar').getBoundingClientRect().top + 8) + 'px'; el.hidden = false;
}
function endHold() { if (!hold) return; clearTimeout(hold.t); if (hold.on) { $('#tip').hidden = true; barKey = ''; } hold = null; }
cardsEl.addEventListener('contextmenu', e => e.preventDefault());
cardsEl.addEventListener('pointerdown', e => {
  const b = e.target.closest('.card'); if (!b) return; e.preventDefault();
  const i = +b.dataset.i, was = sel === i; if (!was) pickCard(i);    // a picked card can still be dragged; a plain tap lets it go
  if (sel === i) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, off: was };
  endHold(); const k = V && V.me && V.me.hand[i];
  if (k) hold = { id: e.pointerId, i, x: e.clientX, y: e.clientY, t: setTimeout(() => { if (!hold) return; hold.on = 1; if (sel !== i) { sel = i; barKey = ''; } if (drag) drag = null; $('#sinfo').hidden = true; showTip(k); }, 380) };
});
addEventListener('pointermove', e => {
  if (hold && e.pointerId === hold.id && !hold.on && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 14) endHold();
  if (drag && e.pointerId === drag.id) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 14) drag.moved = true; if (drag.moved) { const p = toTile(e.clientX, e.clientY); aim = e.clientY < $('#bar').getBoundingClientRect().top ? p : null; } return; }
  if (e.pointerType === 'mouse' && sel >= 0) { const p = toTile(e.clientX, e.clientY); aim = inField(p) ? p : null; }
});
addEventListener('pointerup', e => {
  if (hold && e.pointerId === hold.id) endHold();
  if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null; if (d.off && !d.moved) { sel = -1; aim = null; barKey = ''; }
  if (d.moved) { const p = toTile(e.clientX, e.clientY); if (e.clientY < $('#bar').getBoundingClientRect().top) tryPlay(p); aim = null; }
});
addEventListener('pointercancel', () => { drag = null; endHold(); });
cv.addEventListener('pointerdown', e => {
  if (!playing()) return; audio();
  const p = toTile(e.clientX, e.clientY); if (!inField(p)) return;
  if (sel >= 0) tryPlay(p);
});
addEventListener('keydown', e => {
  if (e.code === 'Escape' && !$('#pop').hidden) { closePop(); return; }
  if (!playing()) return;
  const n = /^Digit([1-4])$/.exec(e.code); if (n) pickCard(+n[1] - 1);
  if (e.code === 'Escape') { if (sel >= 0) { sel = -1; barKey = ''; } else act({ t: 'pause' }); }
});
$('#pauseBtn').onclick = () => act({ t: 'pause' });
$('#resumeBtn').onclick = () => act({ t: 'pause' });
$('#againBtn').onclick = () => act({ t: 'again' });
$('#nextBtn').onclick = () => act({ t: 'next' });
// back to the lobby without loading the page again: that would hang up on your partner
document.querySelectorAll('#pausePane a, #endPane a').forEach(a => a.addEventListener('click', e => { e.preventDefault(); toLobby(); }));
$('#mate').onclick = () => act({ t: 'gift' });

/* ------------------------------------------------------------------ actions (local or over the wire) */
// the guest's plays are numbered and sent again until a snapshot says the host has them (ak)
let actQ = [], actSeq = 0, hostSeq = -1, pend = [];
function act(a) {
  if (role === 'guest') {
    const q = { n: ++actSeq, a, at: performance.now(), t0: performance.now() }; actQ.push(q); if (actQ.length > 30) actQ.shift();
    if (a.t === 'play') pend.push({ n: q.n, s: a.s, k: a.k, x: a.x, y: a.y, t0: performance.now() });
    if (conn && conn.open) try { conn.send({ t: 'act', n: q.n, a, lo: actQ[0].n - 1 }); } catch (e) {}
    return;
  }
  hostAct(0, a);
}
function hostAct(i, a) {
  if (!S || !a) return;
  if (a.t === 'play') {
    // the guest's tap left its phone a while ago: let its critters land sooner so the wait feels the same
    const r = playCard(i, a.s | 0, String(a.k), +a.x, +a.y, i === 1 ? Math.max(.4, 1 - RTT / 2000) : 1);
    if (r) { if (i === 0) toast(U('no_' + r), true); else if (conn && conn.open) try { conn.send({ t: 'no', r }); } catch (e) {} }
  } else if (a.t === 'pause') { if (S.ph === 'play') S.paused = S.paused ? null : (S.pl[i] || {}).name || '?'; }
  else if (a.t === 'again' || a.t === 'next') { if (S.ph === 'over') { const c = Object.assign({}, S.cfg); if (a.t === 'next' && c.m === 'camp' && S.res === 'win') c.st = Math.min(NSTAGE - 1, c.st + 1); const L = S.pl.map(p => ({ n: p.name, deck: p.deck0 || p.deck, g: p.g, lv: p.lv, role: p.role, base: p.base })); newGame(role !== 'host' ? L : roomMate() ? [L[0], mateP] : [L[0]], S.df, c); if (roomMate()) mateP.aw = 0; } }
  else if (a.t === 'emo') sayEmo(i, a.e, a.c);
  else if (a.t === 'pick') { if (S.pick) doPick(i, a.i); }
  else if (a.t === 'gift') { const P = S.pl[i], M = S.pl[1 - i]; if (S.ph === 'play' && !S.paused && P && M && P.e >= 2) { P.e -= 2; M.e = Math.min(EMAX, M.e + (GROW[S.mode] && P.role === 'quarter' ? 3 : 2)); fx({ k: 'gift', n: P.name }); } }
}
const playing = () => !$('#bar').hidden;
// the emote button above your cards: tap, choose a face, done
let emoT = 0, emoLast = -9e9, emoTab = 0;
function emoPanel(open) {
  const p = $('#emoPanel'); clearInterval(emoT); p.hidden = !open; $('#emoBtn').setAttribute('aria-expanded', String(!!open)); if (!open) return;
  const me = myIdx(), px = Math.min(devicePixelRatio || 1, 2) * 58;
  p.innerHTML = `<div class="etabs">${[0, 1].map(i => `<button type="button" data-tab="${i}" aria-pressed="${i === emoTab}">${i ? '💬' : '😆'} ${esc(U(i ? 'emoTxt' : 'emoFc'))}</button>`).join('')}</div>${emoTab ? `<div class="echat">${CHATS.slice(0, 12).map((c, i) => `<button type="button" data-c="${i}">${esc(chatTx(i))}</button>`).join('')}</div>` : `<div class="egrid">${EMOS.map(k => `<button type="button" data-e="${k}" aria-label="${esc(U('e_' + k))}" title="${esc(U('e_' + k))}"><canvas width="${px}" height="${px}"></canvas></button>`).join('')}</div>`}<button type="button" class="emute" aria-pressed="${emoMute}">${esc(U(emoMute ? 'emoOn' : 'emoOff'))}</button>`;
  const cs = [...p.querySelectorAll('canvas')], paint = () => cs.forEach((c, i) => { const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, px, px); g.setTransform(px / 2.5, 0, 0, px / 2.5, px / 2, px / 2 + px * .05); emoFig(g, EMOS[i], me, CALM ? .4 : secs()); }); paint(); if (!CALM) emoT = setInterval(paint, 50);
  const send = m => { emoPanel(false); const n = performance.now(); if (n - emoLast < 1200) return; emoLast = n; if (role === 'guest') addFx(Object.assign({ k: 'emo', o: 1, me: 1 }, m)); act(Object.assign({ t: 'emo' }, m)); };
  p.querySelectorAll('[data-e]').forEach(b => b.onclick = () => send({ e: b.dataset.e }));
  p.querySelectorAll('[data-c]').forEach(b => b.onclick = () => send({ e: CHATS[+b.dataset.c][0], c: +b.dataset.c }));
  p.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { emoTab = +b.dataset.tab; emoPanel(true); });
  p.querySelector('.emute').onclick = () => { emoMute = !emoMute; try { localStorage.setItem('ll-emute', emoMute ? '1' : '0'); } catch (e) {} if (emoMute) emos = emos.filter(x => x.o !== 2); emoPanel(true); };
}
$('#emoBtn').onclick = () => emoPanel($('#emoPanel').hidden);
document.addEventListener('pointerdown', e => { if (!$('#emoPanel').hidden && !(e.target.closest && e.target.closest('#emoPanel,#emoBtn'))) emoPanel(false); });
function emoIcon() { const c = $('#emoBtn canvas'), g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); g.setTransform(c.width / 2.3, 0, 0, c.width / 2.3, c.width / 2, c.width / 2 + c.width * .05); emoFig(g, EMOS[CALM ? 0 : Math.floor(secs() / 2.4) % EMOS.length], myIdx(), CALM ? .3 : secs()); if (emoIcon.l !== LANG) { emoIcon.l = LANG; $('#emoBtn').setAttribute('aria-label', U('emoBtn')); } }

/* ------------------------------------------------------------------ networking */
let RTT = 0, LK = '';
function gotPong(k) { const r = performance.now() - k; if (r >= 0 && r < 30000) RTT = RTT ? RTT * .7 + r * .3 : r; }
async function linkKind() {
  const c = conn && conn.open && (conn.cur || conn); if (!c) return;
  if (c.relay) { LK = 'srv'; return; }
  const pc = c.pc || c.peerConnection; if (!pc || !pc.getStats) return;
  const st = await pc.getStats(); let pair = null;
  st.forEach(r => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId); });
  if (!pair) st.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
  if (!pair) return;
  const l = st.get(pair.localCandidateId), m = st.get(pair.remoteCandidateId), t = x => x && (x.candidateType || x.type);
  LK = t(l) === 'relay' || t(m) === 'relay' ? 'srv' : t(l) === 'host' && t(m) === 'host' ? 'lan' : 'p2p';
}
setInterval(() => { linkKind().catch(() => {}); }, 4000);
let lastPing = '', newVer = false, verChk = 0;
function checkVersion() {     // every 3 minutes: is a newer game on the site? then a small button offers to reload
  const n = performance.now(); if (newVer || n - verChk < 180000) return; verChk = n;
  fetch('./?v=' + Date.now(), { cache: 'no-store' }).then(r => r.text()).then(t => { const m = /lanterns\.js\?v=(\d+)/.exec(t); if (m && +m[1] > BUILD) { newVer = true; const el = $('#newVer'); el.hidden = false; el.textContent = U('newVer'); } }).catch(() => {});
}
// in the lobby nothing can be lost, so a page left open or kept by the browser moves to the newest game by itself.
// It tries once for each new version, and a gift code typed into an old page goes along
async function freshen(gift) {
  const idle = () => !S && !conn && !peer && !$('#sLobby').hidden && (gift || $('#pop').hidden); if (!idle()) return false;
  try {
    const m = /lanterns\.js\?v=(\d+)/.exec(await (await fetch('./?v=' + Date.now(), { cache: 'no-store' })).text()), n = m ? +m[1] : 0;
    if (n <= BUILD || !idle() || sessionStorage.getItem('ll-upd') === String(n)) return false;
    sessionStorage.setItem('ll-upd', n); const p = new URLSearchParams(location.search); p.set('v', n); if (gift) p.set('gift', gift); location.replace(location.pathname + '?' + p); return true;
  } catch (e) { return false; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) freshen(); });
addEventListener('pageshow', e => { if (e.persisted) freshen(); });
$('#newVer').addEventListener('click', () => { if (!V || V.ph !== 'play' || V.pz) location.reload(); else toast(U('newVer') + ' ⏸'); });
function pingHud() {
  checkVersion();
  const el = $('#ping'), on = !!(conn && conn.open && RTT && role !== 'solo');
  const t = on ? `${Math.round(RTT)} ms${LK && innerWidth >= 600 ? ' · ' + U({ lan: 'lkLan', p2p: 'lkP2p', srv: 'lkSrv' }[LK]) : ''}` : '';
  if (t === lastPing) return; lastPing = t; el.hidden = !on; el.textContent = t; el.title = U('pingT');
  el.className = 'ping ' + (RTT < 90 ? 'ok' : RTT < 250 ? 'mid' : 'bad');
}
const seenErr = new Set();
addEventListener('error', e => { const m = String(e.message || e).slice(0, 90) + (e.lineno ? ' @' + e.lineno : ''); if (seenErr.has(m) || seenErr.size > 5) return; seenErr.add(m); try { toast(U('jsErr', { e: m }), true); } catch (x) {} });
// a steady id for this browser, so the host knows it is the same partner coming back
const GID = (() => { try { let g = localStorage.getItem('ll-gid'); if (!g) { g = Math.random().toString(36).slice(2, 10); localStorage.setItem('ll-gid', g); } return g; } catch (e) { return Math.random().toString(36).slice(2, 10); } })();
let peer = null, conn = null, role = null, myName = 'Player', lastSeen = 0, guestLost = null, mateWas = '';
let G = { prev: null, cur: null, at: 0, iv: 0, sendT: 0 };
function show(id) {
  $('#sLobby').hidden = id !== 'sLobby'; const game = id === 'game'; if (game) { closePop(); const f = document.activeElement; if (f && f !== document.body && f.blur) f.blur(); }
  $('#top').hidden = $('#bar').hidden = !game;
  if (!game) { hud.pk = null; $('#pickPane').hidden = $('#pausePane').hidden = $('#endPane').hidden = $('#sinfo').hidden = $('#tip').hidden = true; }
  emoPanel(false); emoIcon(); sel = -1; aim = null; barKey = ''; lastClock = lastCr = lastMate = ''; resize(); syncRoom();
}
const NETK = new Set(['connecting', 'netRetry', 'netErr', 'holdRoom', 'waitHost', 'natErr', 'joinedWait', 'rejoining']);    // shown inside the room card
// the room outlives the battles: { r: 'h' host or 'g' guest, c: code, on: the room is up, lob: what the host last told us }. mateP: the partner's name, deck and levels
let RM = null, mateP = null, skipMid = null, inMid = null;
const linkUp = () => !!(conn && conn.open) && (!lastSeen || Date.now() - lastSeen < 10000), roomMate = () => role === 'host' && mateP && linkUp();    // a partner silent for 10 s is away: start without them, they get their seat when they are back
function setSess(r, c) { try { if (r) sessionStorage.setItem('ll-sess', JSON.stringify({ r, c })); else sessionStorage.removeItem('ll-sess'); } catch (e) {} }    // this tab's room, so a reload walks back into it
function readSess() { try { const x = JSON.parse(sessionStorage.getItem('ll-sess') || 'null'); return x && /^[hg]$/.test(x.r) && /^[a-z0-9]{4,12}$/.test(x.c) ? x : null; } catch (e) { return null; } }
const mePack = () => { const ok = validDeck(myDeck); return { name: myName, deck: ok ? myDeck : undefined, ed: ok ? 0 : 1, lv: PROG.lv, role: PROG.role, base: PROG.base, g: GID, aw: playing() ? 0 : 1 }; };
// each side tells the other what changed: the guest its deck and levels, the host the battle it picked
function syncRoom() {
  if (!conn || !conn.open || !RM || RM.r === 'g' && !conn._in) return;
  const q = role === 'host' ? { t: 'lob', n: myName, m: PROG.mode, st: PROG.stage, df: myDiff, g: S ? S.ph === 'play' ? 1 : 2 : 0 } : role === 'guest' ? Object.assign({ t: 'me' }, mePack()) : null, k = JSON.stringify(q);
  if (q && conn._sy !== k) { conn._sy = k; try { conn.send(q); } catch (e) {} }
}
const nextName = b => b.m === 'camp' ? U('stageN', { n: stNo(b.st) }) + ' · ' + U('reg_' + REGIONS[Math.floor(b.st / 6)].id) : b.m === 'waves' ? U('m_waves') : U('m_quick') + ' · ' + U('d_' + b.df);
const inviteUrl = () => location.origin + '/play/lanterns/?room=' + RM.c;
function renderRoom() {
  const el = $('#room'); if (el.hidden !== !RM) el.hidden = !RM; if (!RM) { el._k = ''; return; }
  const h = RM.r === 'h', on = linkUp(), L = RM.lob, msg = NETK.has(lobbyKey) ? U(lobbyKey, lobbyArgs) : '', seat = (i, n, t, c) => `<li class="${c}"><span aria-hidden="true">${i}</span><b>${esc(n)}</b><small>${esc(t)}</small></li>`;
  let r = '';
  if (h) r = seat('👑', U('rmYou', { p: myName }), '', 'ok') + (mateP ? seat(on ? '🟢' : '🟠', mateP.n, U(!on ? 'rmOff' : mateP.ed ? 'rmEd' : 'rmOk'), on ? 'ok' : 'off') : RM.on ? `<li class="wait"><span aria-hidden="true">⏳</span><b class="dots">${esc(U('rmWait'))}</b></li>` : '');
  else if (L) r = seat(on ? '👑' : '🟠', L.n, on ? L.g === 2 ? U('rmEnd') : L.g ? U('rmPlay') : '' : U('rmOff'), on ? 'ok' : 'off') + seat('🟢', U('rmYou', { p: myName }), validDeck(myDeck) ? '' : U('rmEd'), 'ok');
  const inv = h && RM.on && !(mateP && on), html = `<div class="rmh"><span>${esc(U('roomT'))}</span><strong>${esc(RM.c.toUpperCase())}</strong><button type="button" class="chip" id="rmLeave">${esc(U('leaveRm'))}</button></div>
    ${r ? `<ul class="rms">${r}</ul>` : ''}${inv ? `<p>${esc(U('rmInv'))}</p><div class="invite"><input id="invite" readonly aria-label="Link" value="${esc(inviteUrl())}"><button class="btn" type="button" id="copyBtn">${esc(U('copy'))}</button>${navigator.share ? `<button class="btn ghost" type="button" id="shareBtn">${esc(U('share'))}</button>` : ''}</div>` : ''}
    ${h || L ? `<p class="rmn">${esc(U('rmPick', { s: nextName(h ? { m: PROG.mode, st: PROG.stage, df: myDiff } : L) }))}</p>` : ''}${!h && L && on && !L.g ? `<p>${esc(U('rmGw'))}</p>` : ''}
    ${msg ? `<p class="msg${lobbyErr ? ' err' : ''}">${esc(msg)}</p>` : ''}${h && RM.on ? `<button type="button" class="btn ${mateP && on ? 'big' : 'ghost'} rmgo" id="rmGo">${esc(U(mateP && on ? 'rmGo' : 'soloInstead'))}</button>` : ''}${!h && on && L && L.g === 1 ? `<button type="button" class="btn big rmgo" id="rmIn">${esc(U('rmIn'))}</button>` : ''}`;
  if (el._k === html) return; el._k = html; el.innerHTML = html;
  $('#rmLeave').onclick = () => leaveRoom(); const a = $('#rmGo'), b = $('#rmIn'), c = $('#copyBtn'), d = $('#shareBtn'), x = $('#lobbyBtns .rmgo');
  if (a) a.onclick = startRoom; if (b) b.onclick = () => { readName(); skipMid = null; };
  if (c) c.onclick = async () => { const i = $('#invite'); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } c.textContent = U('copied'); setTimeout(() => { c.textContent = U('copy'); }, 1500); };
  if (d) d.onclick = () => navigator.share({ title: 'Lantern Lanes', url: inviteUrl() }).catch(() => {});
  if (x) { x.textContent = U(mateP && on ? 'rmGo' : 'soloInstead'); x.className = 'btn rmgo ' + (mateP && on ? 'big' : 'ghost'); }
}
// the host starts: whoever is in the room goes in at the same moment. Alone is fine too, the partner can walk in later
function startRoom() {
  readName(); if (role !== 'host' || S || !deckOk()) return; const two = roomMate();
  newGame(two ? [me0(), mateP] : [me0()], myDiff, gcfg()); keepCode(hostCode); mateAim = null; if (two) mateP.aw = 0; show('game');
  if (two) try { conn.send(snap()); S.fxOut = []; } catch (e) {}
}
const freshG = () => ({ prev: null, cur: null, at: 0, iv: 0, sendT: 0 });
// leave the battle, keep the room
function toLobby() {
  settle(); const v = G.cur;
  if (role === 'guest') { if (v && v.ph === 'play' && v.md) { skipMid = v.md.id; if (v.pz) act({ t: 'pause' }); } G = freshG(); pend = []; actQ = []; }
  else if (role === 'host') { if (S && S.pl[1] && conn && conn.open) try { conn.send(snap()); } catch (e) {} S = null; }
  else { reset(); role = null; }
  V = null; waits = []; show('sLobby'); buildLobby(); $('#sLobby').scrollTop = 0; if (!peer) freshen();
}
function leaveRoom() {
  const c = conn, p = peer; try { if (c && c.open) c.send({ t: 'bye' }); } catch (e) {}
  conn = peer = null; setTimeout(() => { try { c && c.close(); } catch (e) {} try { p && p.destroy(); } catch (e) {} }, 400);
  noRoom(); reset(); role = null; lobbyMsg(null); show('sLobby'); buildLobby();
}
function noRoom() { RM = null; hostCode = null; mateP = null; skipMid = inMid = null; setSess(); if (q.get('room')) { q.delete('room'); history.replaceState(null, '', location.pathname + (String(q) ? '?' + q : '')); } }
let lobbyKey = null, lobbyArgs = null, lobbyErr = false;
function lobbyMsg(k, err, a) { lobbyKey = k; lobbyErr = !!err; lobbyArgs = a; const m = $('#lobbyMsg'); const r = RM && NETK.has(k); m.textContent = k && !r ? U(k, a) : ''; m.classList.toggle('err', lobbyErr); renderRoom(); }
function reset() { settle(); const c0 = conn, p0 = peer; peer = conn = null; try { c0 && c0.close(); } catch (e) {} try { p0 && p0.destroy(); } catch (e) {} pend = []; actQ = []; RTT = 0; LK = ''; S = null; lastSeen = 0; guestLost = null; G = { prev: null, cur: null, at: 0, iv: 0, sendT: 0 }; }
function deckOk() { if (validDeck(myDeck)) return true; lobbyMsg('deckNeed', true, { n: myDeck.length }); return false; }
function startSolo() { if (!deckOk()) return; noRoom(); reset(); role = 'solo'; newGame([me0()], myDiff, gcfg()); show('game'); }
// the room code is kept for 30 days: the link you once sent keeps working
function savedCode() { try { const r = JSON.parse(localStorage.getItem('ll-room') || 'null'); if (r && Date.now() - r.t < 30 * 864e5 && /^[a-z0-9]{4}$/.test(r.c)) return r.c; } catch (e) {} return null; }
function keepCode(c) { try { localStorage.setItem('ll-room', JSON.stringify({ c, t: Date.now() })); } catch (e) {} }
let hostCode = null, holdN = 0, netN = 0, gNet = 0;
const knownCodes = new Set();
// the same token after a reload lets this tab take its room back from the meeting server at once
const TOK = (() => { try { let t = sessionStorage.getItem('ll-tok'); if (!t) { t = Math.random().toString(36).slice(2, 13); sessionStorage.setItem('ll-tok', t); } return t; } catch (e) { return Math.random().toString(36).slice(2, 13); } })();
function host(want) {
  if (!want && !deckOk()) return;
  const code = want || savedCode() || Array.from({ length: 4 }, () => CODE_AB[Math.floor(Math.random() * CODE_AB.length)]).join('');
  const again = code === hostCode, keep = again && role === 'host' && S ? S : null;    // the link died mid-battle: keep playing while the room comes back
  reset(); role = 'host'; hostCode = code; if (keep) S = keep; RM = { r: 'h', c: code, on: again && !!(RM && RM.on) }; if (!again) { holdN = 0; lobbyMsg('connecting'); buildLobby(); $('#sLobby').scrollTop = 0; }
  const id = PREFIX + code, me = peer = new DualPeer(id, Object.assign({ token: TOK }, PEER_OPTS));
  me.on('open', () => { knownCodes.add(code); holdN = 0; netN = 0; keepCode(code); setSess('h', code); const first = !RM.on; RM.on = true; if (NETK.has(lobbyKey)) lobbyMsg(null); else renderRoom(); if (first && !S) buildLobby(); });
  const onGuest = c => {
    // a new link is let in on its 'join': the same phone coming back, or anyone when nobody live is connected
    const admit = d => { const live = conn && conn.open && Date.now() - lastSeen < 4000, seat = S && S.pl[1]; if (d.g && seat && seat.g === d.g) return true; if (d.g && conn && conn.g === d.g) return true; return !live; };
    c.on('data', d => {
      if (!d) return;
      if (c !== conn) {
        if (conn && conn.peer === c.peer) conn = c;
        else if (d.t === 'join' && admit(d)) { const old = conn; conn = c; c.g = d.g; if (old) { try { old.close(); } catch (e) {} } }
        else { if (d.t === 'join') { try { c.send({ t: 'busy' }); } catch (e) {} setTimeout(() => { try { c.close(); } catch (e) {} }, 400); } return; }
      }
      lastSeen = Date.now(); if (d.t !== 'join' && d.t !== 'bye') seatMate();
      if (d.t === 'join') {
        hostSeq = typeof d.n0 === 'number' ? d.n0 : -1;
        const nm = clean(d.name), was = mateP; takeMate(d);
        if (S && S.pl[1]) { S.pl[1].name = nm; S.pl[1].g = d.g; }
        else seatMate();
        if (S ? mateWas !== nm : !was) { toast(U(S ? 'mateIn' : 'mateRm', { p: nm })); if (!S) [660, 880].forEach((f, i) => tone(f, .16, 'triangle', .06, 1, i * .1)); } mateWas = nm;
        c._sy = ''; syncRoom(); renderRoom(); if (S && S.pl[1]) try { c.send(snap()); S.fxOut = []; } catch (e) {}
      }
      else if (d.t === 'me') { takeMate(d); renderRoom(); }
      else if (d.t === 'bye') { if (mateP) toast(U('mateBye', { p: mateP.n })); mateP = null; mateWas = ''; dropGuest(c, true); }
      else if (d.t === 'ping') { if (d.k != null) try { c.send({ t: 'pong', k: d.k }); } catch (e) {} }
      else if (d.t === 'pong') gotPong(d.k);
      else if (d.t === 'aim') mateAim = { am: d.am, w: d.w, at: performance.now() };
      else if (d.t === 'act') {
        if (typeof d.lo === 'number' && hostSeq >= 0 && d.lo > hostSeq) hostSeq = d.lo;     // the guest gave up on those: do not wait for them
        if (d.n == null) hostAct(1, d.a || {}); else if (hostSeq < 0 || d.n === hostSeq + 1) { hostSeq = d.n; hostAct(1, d.a || {}); }
      }
    });
    c.on('close', () => dropGuest(c));
  };
  me.on('connection', onGuest);
  relayHub(me, 'll1', onGuest);
  calmReconnect(me);
  me.on('error', e => {
    if (e.type === 'unavailable-id' && peer === me) {
      try { me.destroy(); } catch (x) {}
      // our own room is still held by the old connection: wait for it instead of making a new code
      if ((knownCodes.has(code) || code === savedCode()) && holdN < 25) { holdN++; lobbyMsg('holdRoom', false, { c: code.toUpperCase() }); return setTimeout(() => { if (role === 'host' && hostCode === code) host(code); }, 3000); }
      try { localStorage.removeItem('ll-room'); } catch (x) {} hostCode = null; return host();
    }
    if (['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type) && peer === me) { lobbyMsg('netRetry'); const w = netWait(netN++); return setTimeout(() => { if (role !== 'host' || hostCode !== code || peer !== me) return; if (me.destroyed) host(code); else if (me.disconnected) try { me.reconnect(); } catch (x) {} }, w); }
    if (e.type !== 'peer-unavailable') lobbyMsg('netErr', true, { e: e.type });
  });
}
function takeMate(d) { mateP = { n: clean(d.name), deck: validDeck(d.deck) ? d.deck : mateP && mateP.g === d.g && mateP.deck || DEF_DECK, g: d.g, lv: d.lv, role: d.role, base: d.base, ed: d.ed ? 1 : 0, aw: d.aw ? 1 : 0 }; }
function seatMate() { if (S && S.ph === 'play' && !S.pl[1] && mateP) { S.pl.push(mkPl(mateP)); ruleHand(S.pl[1]); tuneLamps(); aiTune(); } }
function dropGuest(c, quiet) {
  if (c !== conn) return; conn = null; try { c.close(); } catch (e) {} renderRoom();
  if (!quiet && S && S.pl[1]) toast(U('mateLeft', { p: S.pl[1].name }), true);
}
function hostWatch() {
  if (role !== 'host' || !hostCode || conn && conn.open) return;
  if (!peer || peer.destroyed) { if (knownCodes.has(hostCode)) host(hostCode); }
  else if (peer.disconnected && !peer._rcT) { try { peer.reconnect(); } catch (e) {} }
}
// a phone cuts the lines of a page you are not looking at (you went to a chat app to send the link), and often does not say so.
// Coming back, the page checks: does the partner still answer? If not, every line is opened afresh right away
let hidAt = 0, wakeT = 0;
function wakeUp() {
  const me = peer; if (!RM || !me) return; if (me.destroyed) return hostWatch();
  if (!conn || !conn.open) { me.wake(); if (me._kick) setTimeout(me._kick, 900); return; }
  const t = Date.now(); try { conn.send({ t: 'ping', k: Math.round(performance.now()) }); } catch (e) {}
  clearTimeout(wakeT); wakeT = setTimeout(() => { if (peer !== me || !conn || lastSeen > t + 700) return; if (role === 'host') { me.wake(); dropGuest(conn); } else if (guestLost) guestLost(); }, 3200);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { hidAt = Date.now(); return; } if (hidAt && Date.now() - hidAt > 5000) wakeUp(); else hostWatch(); hidAt = 0; keepOn(); });
addEventListener('online', wakeUp);
addEventListener('pageshow', hostWatch);
addEventListener('pagehide', e => { if (!e.persisted && conn) try { conn.close(); } catch (x) {} });    // a reload tells the partner at once
// the screen stays on while you wait in a room or play: a sleeping phone hangs up
let wl = null, wlT = 0;
async function keepOn() {
  if (!navigator.wakeLock || wl === 1) return; const want = !document.hidden && (RM || playing()), n = performance.now();
  if (want && !wl && n > wlT) { wlT = n + 10000; wl = 1; try { const x = await navigator.wakeLock.request('screen'); wl = x; x.addEventListener('release', () => { if (wl === x) wl = null; }); } catch (e) { wl = null; } }
  else if (!want && wl) { const x = wl; wl = null; try { x.release(); } catch (e) {} }
}
setInterval(hostWatch, 5000);
function rejoin(room) { reset(); role = null; show('sLobby'); buildLobby(); join(room); lobbyMsg('rejoining'); }
function join(room) {
  room = room.toLowerCase(); const back = !!(RM && RM.r === 'g' && RM.c === room && RM.lob); reset(); role = 'guest'; if (!back) RM = { r: 'g', c: room, lob: null }; lobbyMsg('connecting'); buildLobby(); if (!back) $('#sLobby').scrollTop = 0;
  const id = PREFIX + room, me = peer = new DualPeer(PEER_OPTS), t0 = Date.now(); let joined = false, retry = null, stuckN = 0, busyN = 0;
  const ok = () => peer === me && !me.destroyed;
  const fail = (k, a) => { if (!ok()) return; clearTimeout(retry); noRoom(); reset(); role = null; show('sLobby'); lobbyMsg(k, true, a); buildLobby(); };
  const again = m => { if (!ok() || joined || conn && conn.open) return; if (Date.now() - t0 > (back ? 3 * 3600e3 : 600000)) return fail(stuckN ? 'natErr' : 'roomClosed'); lobbyMsg(m || (stuckN >= 2 ? 'natErr' : 'waitHost')); clearTimeout(retry); retry = setTimeout(attempt, Date.now() - t0 > 180000 ? 6000 : 2500); };
  const entered = () => { joined = true; gNet = 0; clearTimeout(retry); lobbyMsg(null); try { localStorage.setItem('ll-last', JSON.stringify({ c: room, t: Date.now() })); } catch (e) {} setSess('g', room); guestLost = () => rejoin(room); };
  me._kick = () => { if (!ok() || joined) return; clearTimeout(retry); attempt(); };
  // if the direct link does not open in a while, also try through the relay; whichever opens first is used
  let hub = null, rc = null;
  const useRelay = () => { if (!ok() || joined || rc && !rc._closed) return; hub = hub || relayHub(me, 'll1'); const c = rc = hub.dial(id); bindGuest(c); };
  function attempt() {
    if (!ok() || joined || conn && conn.open) return;
    if (me.disconnected) return again();
    try { conn && !conn.relay && conn.close(); } catch (e) {}
    const c = conn = me.connect(id, { reliable: true });
    setTimeout(() => { if (!c.open) useRelay(); }, 6000);
    // without the backup route, a call nobody picks up is made again sooner
    if (c.routes && !c.routes.some(r => r._kind === 'mq')) setTimeout(() => { if (c === conn && !c.open && !joined && !c.routes.some(r => r.peerConnection && r.peerConnection.remoteDescription)) { clearTimeout(stuck); again(); } }, 6000);
    const stuck = setTimeout(() => { if (c === conn && !c.open) { stuckN++; again(); } }, 12000);
    const pc = c.peerConnection; if (pc) pc.addEventListener('iceconnectionstatechange', () => { if (pc.iceConnectionState === 'failed' && c === conn && !c.open) { clearTimeout(stuck); stuckN = Math.max(2, stuckN + 1); again('natErr'); } });
    c.on('open', () => clearTimeout(stuck));
    bindGuest(c);
  }
  function bindGuest(c) {
    c.on('open', () => {
      if (conn && conn.open && conn !== c) { c.close(); return; }
      conn = c; lobbyMsg('joinedWait'); c.send(Object.assign({ t: 'join' }, mePack(), { n0: actQ.length ? actQ[0].n - 1 : actSeq })); c._sy = JSON.stringify(Object.assign({ t: 'me' }, mePack())); c._in = 1;
    });
    c.on('data', d => {
      if (!d || c !== conn) return;
      lastSeen = Date.now();
      if (d.t === 'no' && d.r === 'energy' && lastW && performance.now() - lastW.t0 < 4000) { const w = lastW; lastW = null; w.hold = w.t0 = performance.now(); waits = [w, ...waits.filter(q => q.k !== w.k)]; barKey = ''; return; }
      if (d.t === 'no') { toast(U('no_' + d.r), true); return; }
      if (d.t === 'ping') { if (d.k != null) try { c.send({ t: 'pong', k: d.k }); } catch (e) {} return; }
      if (d.t === 'pong') { gotPong(d.k); return; }
      if (d.t === 'busy') { if (busyN++ < 3) { try { c.close(); } catch (e) {} conn = null; return again('rejoining'); } return fail('full'); }
      if (d.t === 'bye') { const w = RM && RM.lob; return fail('roomShut', w ? { p: w.n } : null); }
      if (d.t === 'lob') {
        if (!joined) entered(); d.n = clean(d.n); d.st = clamp(d.st | 0, 0, NSTAGE - 1); if (!DIFF[d.df]) d.df = 'normal'; RM.lob = d; const v = G.cur;
        if (!d.g && playing()) { if (v && v.ph === 'over') { grant(v); $('#againBtn').hidden = $('#nextBtn').hidden = true; } else { toLobby(); toast(U('hostLob', { p: d.n })); } }    // the host left: stay on the result as long as you like
        renderRoom(); return;
      }
      if (d.t === 's') {
        if (d.ak != null) { actQ = actQ.filter(q => q.n > d.ak); pend = pend.filter(q => q.n > d.ak); }
        // the game arrives but the host has not heard us for 4 s: the link works one way only, so make a new one
        if (joined && d.hq >= 40) { const tn = performance.now(); c._hq0 = c._hq0 || tn; if (tn - c._hq0 > 3000 && !c._oneWay) { c._oneWay = true; try { c.close(); } catch (e) {} return; } } else c._hq0 = 0;
        if (!joined) entered();
        const v = decode(d), id = v.md && v.md.id;
        if (!playing()) {    // in the lobby: a battle that starts takes you in, unless it is the one you walked out of
          if (id === skipMid || v.ph !== 'play' && (id !== inMid || id === granted)) return;
          skipMid = null; G = freshG(); pend = []; actQ = []; audio(); show('game');
        }
        inMid = id;
        const tn = performance.now(), gap = tn - (G.at || tn); if (gap > 20 && gap < 400) G.iv = (G.iv || gap) * .8 + gap * .2;
        G.prev = G.cur || v; G.cur = v; G.at = tn;
        (d.FX || []).forEach(addFx);
      }
    });
    c.on('close', () => { if (c !== conn || !ok()) return; if (joined) rejoin(room); else { if (c === rc) rc = null; again(); } });
  }
  me.on('open', attempt);
  calmReconnect(me);
  me.on('error', e => {
    if (peer === me && me.destroyed && !joined && ['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type)) { lobbyMsg('netRetry'); return setTimeout(() => { if (peer === me) join(room); }, netWait(gNet++)); }
    if (!ok()) return; if (!joined && ['peer-unavailable', 'network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type)) return again(); if (!joined) fail('netErr', { e: e.type });
  });
}
// heartbeat: both sides ping every second. A phone stops the page while its owner is in another app, so the host keeps
// the line for 45 s. The guest looks for the room again much sooner: that costs nothing, its seat is kept
let beatT = 0;
setInterval(() => {
  pingHud(); keepOn(); if (!conn) beatT = 0; syncRoom(); if (RM && !$('#sLobby').hidden) renderRoom();
  if (!conn || !conn.open) return;
  try { conn.send({ t: 'ping', k: Math.round(performance.now()) }); } catch (e) {}
  // a hidden host page gets no animation frames: keep the guest's view fed
  if (role === 'host' && S && S.pl[1] && performance.now() - G.sendT > 1000 && backlog(conn) < 64000) try { conn.send(snap()); S.fxOut = []; } catch (e) {}
  const lim = role === 'host' ? 45000 : playing() ? 15000 : 8000, t = Date.now(), slept = beatT && t - beatT > 5000; beatT = t;
  if (slept && lastSeen) lastSeen = Math.max(lastSeen, t - lim + 4000);    // this page itself was asleep: give the partner a moment to answer
  if (!lastSeen || t - lastSeen < lim) return;
  if (role === 'host') dropGuest(conn);
  else if (role === 'guest' && guestLost) guestLost();
}, 1000);

/* ------------------------------------------------------------------ main loop */
let last = 0;
const warmQ = [], SEEN = new Map();
function warm(v) {
  if (!v) return;
  const t0 = performance.now();
  if (!warmQ.length && t0 - (warm.t || 0) > 200) {
    warm.t = t0; const ks = new Set(v.units.map(u => baseOf(u.k) + '|' + (u.a2 ? 3 : u.o))); if (v.me) for (const k of v.me.hand) if (k && CARDS[k].kind !== 'spell') ks.add(baseOf(k) + '|' + myIdx());
    for (const ko of ks) { SEEN.set(ko, t0); const [k, o] = ko.split('|'); for (let fr = 0; fr < 8; fr++) for (const a of [0, 1]) if (!SPR.has(ko + '|' + fr + '|' + a + '|' + UPX)) warmQ.push([k, +o, fr, a]); }
    // figures nobody has used for a while make room: a phone has little memory for pictures
    if (SPR.size > 500 && t0 - (warm.sw || 0) > 3000) { warm.sw = t0; for (const key of SPR.keys()) { const p = key.split('|'); if (p.length === 5 && t0 - (SEEN.get(p[0] + '|' + p[1]) || 0) > 15000) SPR.delete(key); } }
  }
  if (AC && soundOn && v.me) {
    if (S && warm.S !== S.mid) { warm.S = S.mid; for (const P of S.pl.concat(S.ais)) for (const h of P.deck || []) { const k = baseOf(h), q = SND[k]; for (const n of q ? ['v:' + k, q[1]] : [SPS[k]]) if (n && sWk && sWk.w) sBuf(n); } if (!(sWk && sWk.w)) { sWork(); if (sWk.on) warm.S = 0; } }
    for (const h of v.me.hand) { if (!h) continue; const k = baseOf(h), q = SND[k]; for (const n of q ? ['v:' + k, q[1]] : [SPS[k]]) if (n && !SBUF.has(n) && !sAsk.has(n)) { sBuf(n); break; } }
  }
  while (warmQ.length && performance.now() - t0 < (FXQ < 1 ? 2 : 4)) { const [k, o, fr, a] = warmQ.shift(); sprite(k, o, fr, a); }
}
function frame(now) {
  requestAnimationFrame(frame);
  const raw = now - (last || now), dt = Math.min(.05, raw / 1000); last = now;
  if (!playing()) return; if (!CALM && now - (emoIcon.t || 0) > 60) { emoIcon.t = now; emoIcon(); }
  if (role === 'solo' || role === 'host') {
    if (!S) return;
    if (dt > .025) { step(dt / 2); step(dt / 2); } else step(dt);
    if (role === 'host' && S.pl[1] && conn && conn.open && now - G.sendT > sendMs() && backlog(conn) < 24000) { G.sendT = now; try { conn.send(snap()); } catch (e) {} S.fxOut = []; }
    else if (!conn) S.fxOut = [];
    if (S.fxOut.length > 200) S.fxOut.splice(0, S.fxOut.length - 200);
    V = hostView(); tickWait(V); render(V, now); hud(V); warm(V);
  } else if (role === 'guest' && G.cur) {
    // a play the host has not confirmed for a while: say so, and send it again
    if (conn && conn.open) {
      actQ = actQ.filter(q => now - q.t0 < 5000);
      if (actQ.length && now - actQ[0].t0 > 1500 && !actQ[0].warned) { actQ[0].warned = 1; toast(U('slowNet'), true); }
      for (const q of actQ) if (now - q.at > 500) { q.at = now; try { conn.send({ t: 'act', n: q.n, a: q.a, lo: actQ[0].n - 1 }); } catch (e) {} }
    }
    V = guestView(now); tickWait(V); sendAim(now); render(V, now); hud(V); warm(V);
  }
}
requestAnimationFrame(frame);

/* ------------------------------------------------------------------ lobby + language */
const q = new URLSearchParams(location.search);
let myDeck = DEF_DECK.slice(), myDiff = 'normal', infoK = null;
try { const d = JSON.parse(localStorage.getItem('ll-deck') || 'null'); if (Array.isArray(d) && d.every(k => CARDS[k] && !CARDS[k].hide)) myDeck = [...new Set(d)].slice(0, DMAX); } catch (e) {}
const okDeck = d => Array.isArray(d) ? [...new Set(d.filter(k => CARDS[k] && !CARDS[k].hide))].slice(0, DMAX) : null;
let DSL = { i: 0, d: [null, null, null] };
try { const d = JSON.parse(localStorage.getItem('ll-decks') || 'null'); if (d && Array.isArray(d.d)) DSL = { i: Math.max(0, Math.min(2, d.i | 0)), d: [0, 1, 2].map(i => okDeck(d.d[i])) }; } catch (e) {}
try { const d = localStorage.getItem('ll-diff'); if (DIFF[d]) myDiff = d; } catch (e) {}
try { $('#name').value = localStorage.getItem('mm-name') || ''; } catch (e) {}
function readName() { myName = clean($('#name').value); try { localStorage.setItem('mm-name', myName); } catch (e) {} audio(); }
function buildDiff() {
  const box = $('#diff'); box.innerHTML = DKEYS.map(k => `<button type="button" data-d="${k}" class="${k === myDiff ? 'sel' : ''}">${esc(U('d_' + k))}</button>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => { myDiff = b.dataset.d; try { localStorage.setItem('ll-diff', myDiff); } catch (e) {} buildDiff(); });
}
/* ------------------------------------------------------------------ card sheet and suggested decks */
const DECKS = [
  { id: 'cardtable', k: ['mirrorknight', 'mirrortrap', 'nullify', 'pitfall', 'reaper', 'spellsage', 'mirrorcoat', 'mindtake', 'holyguard', 'recall'],
    vi: ['Phản đòn và bẫy', 'Úp Bẫy Gương trước đèn, Hố Tử Thần giữa đường, rồi chờ máy tự lao vào. Hiệp Sĩ Gương đi trước hứng đòn cho địch tự đau, Đạo Sĩ Bài Phép đứng sau mạnh dần theo từng phép. Giữ Hóa Giải Phép cho phép đắt nhất của máy, và Gọi Hồn khi quân to vừa ngã.'],
    en: ['Counter and Traps', 'Lay a Mirror Trap before your lantern and a Pitfall in the lane, and let them walk in. The Mirror Knight leads and makes them hurt themselves; the Card Sage behind him grows with every spell. Save the Counterspell for their dearest spell and the Call for when a big fighter falls.'] },
  { id: 'onebody', k: ['fusion', 'spears', 'raptors', 'guard', 'reaper', 'healer', 'sealstone', 'recall', 'mirrorcoat', 'arrows'],
    vi: ['Hợp thể khổng lồ', 'Thả Đội Giáo, Khiên Binh, Bầy Khủng Long đi chung một đường rồi đánh Hợp Thể: tất cả nhập lại thành một quân cực mạnh. Khoác Áo Gương cho nó, Thầy Thuốc theo sau. Khổng Lồ Phong Ấn đặt sau đèn, cứ đánh bài đều tay là nó thức dậy.'],
    en: ['One Mighty Body', 'Send the Spears, the Guard and the Raptors down one lane and cast Fusion: they become one enormous fighter. Give it the Mirror Coat and let the Healer follow. Put the Sealed Colossus behind your lantern and keep playing cards until it wakes.'] },
  { id: 'clearsky', k: ['windlord', 'owleye', 'firejug', 'lampgirl', 'sniffer', 'beacon', 'flare', 'bigwind', 'turnwind', 'healer'],
    vi: ['Quang mây tan khói', 'Giữ Pháo Sáng hoặc Đổi Chiều Gió chờ máy ném khói. Đài Lửa Canh giữ đèn, Cô Gái Rước Đèn đi cùng Khổng Lồ Nuốt Khói: máy càng ném khói thì Khổng Lồ càng khỏe. Nghệ Nhân Phun Lửa đứng sau, hễ có khói là châm nổ.'],
    en: ['Clear Skies', 'Keep the Signal Flare or the Turning Wind for the moment smoke comes. The Beacon guards your lantern, the Lantern Girl walks with the Smoke-Eater Giant: the more smoke they throw, the stronger he gets. The Fire Breather behind them blows up any cloud he meets.'] },
  { id: 'giong', k: ['ironhorse', 'ricepot', 'smith', 'herald', 'healer', 'sling', 'potboy', 'mage', 'rollbarrel', 'arrows'],
    vi: ['Thánh Gióng ra trận', 'Đặt Nồi Cơm Làng Gióng trước, rồi thả Dũng Sĩ Ngựa Sắt sau đèn lớn. Thợ Rèn và Thầy Thuốc theo sau rèn giáp, hồi máu. Khi địch kéo ra đông thì thả Sứ Giả Cờ Lệnh: cả đội hạ được bao nhiêu, Dũng Sĩ lớn thêm bấy nhiêu.'],
    en: ['The Hero of Gióng', 'Put down the Village Rice Pot first, then the Iron Horse Hero behind your big lantern. The Smith and the Healer follow with armour and healing. When a crowd comes out, send the Banner Herald: whatever the group beats makes the Hero grow.'] },
  { id: 'village', k: ['brothers', 'rebels', 'ram', 'buffalo', 'axegirl', 'potboy', 'darter', 'healspirit', 'bombtower', 'snowball'],
    vi: ['Cả làng ra trận', 'Ba Anh Em đi đầu, Cậu Bé Pháo Đất và Thợ Săn Ống Xì Đồng bắn phía sau. Bên kia thả Khúc Gỗ Công Thành hoặc Đàn Nghé để máy phải chia quân. Tháp Ném Bom giữ nhà.'],
    en: ['The Whole Village', 'The Three Brothers lead with the Clay-Pot Boy and the Blowpipe Hunter behind them. Send the Siege Log or the Young Buffaloes down the other lane so the computer has to split. The Bomb Tower guards home.'] },
  { id: 'stormy', k: ['runegiant', 'stormdrake', 'shotgun', 'bowler', 'driller', 'prince', 'cannoncart', 'vines', 'sparkspirit', 'arrows'],
    vi: ['Bão sấm và bùa phép', 'Khổng Lồ Phù Phép đi trước, Rồng Sấm và Thợ Săn Súng Hoa Cải theo sau nhận bùa: cứ đòn thứ ba là đau gấp bội. Dây Leo trói con to nhất lại cho cả đội đánh. Khổng Lồ Đá Lăn dọn bầy đông.'],
    en: ['Storm and Runes', 'The Rune Giant walks first; the Storm Drake and the Blunderbuss Hunter behind him carry his runes, so every third blow is a heavy one. Vines hold the biggest enemy still. The Boulder Giant clears crowds.'] },
  { id: 'myths', k: ['mountaingod', 'seagod', 'axeman', 'healer', 'icespirit', 'zaptower', 'tornado', 'arrows', 'stormdrake', 'snowball'],
    vi: ['Sơn Tinh Thủy Tinh', 'Thả Sơn Tinh đi trước, Thầy Thuốc theo sau, Thủy Tinh và Thạch Sanh đứng xa đánh lan. Lốc Xoáy gom quân địch vào chỗ núi mọc để choáng cả đám. Tháp Sét và Tinh Linh Băng giữ sân nhà.'],
    en: ['Mountain and Sea', 'The Lord of the Mountain walks in front with the Healer behind him, the Lord of the Sea and the Woodsman hit groups from afar. The Whirlwind gathers enemies where the peaks rise. The Lightning Tower and the Frost Sprite guard home.'] },
  { id: 'blades', k: ['dasher', 'darkrider', 'archqueen', 'tunnel', 'firespirit', 'icespirit', 'judge', 'rage', 'axegirl', 'sparkspirit'],
    vi: ['Lướt nhanh chém gọn', 'Bộ bài rẻ, đánh liên tục. Đào Cửa Địa Đạo sát đèn cho máy phải lo, rồi Kỵ Sĩ và Kiếm Khách xông vào phía kia. Hai Tinh Linh dọn bầy nhỏ, Sét Phán Xử hạ con to đi một mình.'],
    en: ['Quick Blades', 'A cheap deck that never stops. Dig a Secret Tunnel next to a lantern, then send the Rider and the Swordsman down the other side. The two Sprites clear swarms, the Judging Bolts finish a big one that walks alone.'] },
  { id: 'shadow', k: ['assassin', 'logger', 'pouncer', 'hunter', 'smoke', 'rage', 'angler', 'ward', 'darter', 'healspirit'],
    vi: ['Sát thủ trong khói', 'Thả Sát Thủ và Tiều Phu ở cầu, ném Bom Khói cho cả nhóm lẻn qua mặt đèn. Tới nơi thì thổi Tù Và hoặc dán Bùa Hộ Thân: Hộ Pháp có nhảy ra cũng không đánh choáng được. Ông Lão Thả Câu kéo Hộ Pháp ra khỏi đèn, Thợ Săn Rồng lo quân bay.'],
    en: ['Killers in the Smoke', 'Drop the Assassin and the Woodcutter at the bridge and hide the group in a Smoke Bomb. Once there, blow the War Horn or use the Guardian Charm: the Lantern Warden cannot stun them. The Angler drags him away from his lantern and the Dragon Hunter handles flyers.'] },
  { id: 'toads', k: ['toadmum', 'toadboy', 'toadking', 'tadjar', 'tornado', 'arrows', 'guard', 'shaman', 'toadgirl', 'icespirit'],
    vi: ['Vương quốc cóc', 'Mọi lá xoay quanh bùa của Bà Đồng Cóc. Cóc Tía đi trước, Bà Đồng và Đệ Tử theo sau. Địch kéo tới thì Lốc Xoáy gom lại cho bà yểm, Mưa Tên hoặc Pháp Sư Sấm kết liễu: bùa lây cả đám, cả đám thành cóc chạy thẳng vào đèn. Đặt Chum Nòng Nọc trước lúc đánh lớn để ra nhiều cóc hơn.'],
    en: ['Kingdom of Toads', 'Everything turns around the Toad Enchantress and her curse. The Toad King walks in front, she and the Apprentice behind. When enemies come, the Whirlwind gathers them for her curse and Arrow Rain or the Storm Shaman finishes them: the curse jumps through the group and all of them become toads that run for the lanterns. Place the Tadpole Jar before a big fight for more toads.'] },
  { id: 'folk', k: ['drumgiant', 'foxlady', 'puppeteer', 'rattan', 'kiteboy', 'snowman', 'ward', 'quake', 'healer', 'arrows'],
    vi: ['Truyện cổ tích', 'Khổng Lồ Trống Sấm đi đầu, đứa nào lại gần đánh là bị giật. Hồ Ly và Nghệ Nhân Rối Nước theo sau: con thì bắt quân địch về phe mình, con thì thả rối liên tục. Dán Bùa Hộ Thân lúc cả đoàn qua cầu, dùng Động Đất phá nhà cửa.'],
    en: ['Folk Tales', 'The Thunderdrum Giant leads and shocks whoever comes close. The Fox and the Water Puppeteer follow: one steals enemies, the other keeps sending puppets. Use the Guardian Charm as the group crosses the bridge and the Earthquake against buildings.'] },
  { id: 'clay', k: ['elephant', 'kiln', 'hydra', 'stego', 'boxer', 'serpent', 'bigbow', 'roll', 'healer', 'snowball'],
    vi: ['Voi chiến và rồng ba đầu', 'Lò Gốm Binh ra lính có khiên đều đều. Voi đi trước, Rồng Ba Đầu phun lửa phía sau, voi ngã thì nữ tướng đánh tiếp. Thuồng Luồng bơi qua sông đánh úp đèn bên kia.'],
    en: ['Elephant and Dragon', 'The Kiln keeps sending shielded soldiers. The Elephant walks first with the Three-Headed Dragon burning everything behind it; when the Elephant falls its rider fights on. The Serpent swims over to surprise the other lantern.'] },
  { id: 'legend', k: ['countess', 'toadmum', 'logger', 'angler', 'everbird', 'piercer', 'roll', 'poison', 'prince', 'lassogirl'],
    vi: ['Toàn huyền thoại', 'Chín lá huyền thoại và Đầm Độc. Ông Lão Thả Câu kéo từng quân địch vào giữa đội mình, Bà Đồng Cóc biến xác chúng thành cóc. Nữ Bá Tước gọi dơi, Phượng Hoàng chết vẫn sống lại. Tiều Phu chạy trước, ngã xuống thì cả đội tăng tốc.'],
    en: ['All Legends', 'Nine legends and Poison Bog. The Angler drags enemies into your group one by one and the Toad Enchantress turns the dead into toads. The Countess calls bats, the Everflame Bird comes back. The Woodcutter runs ahead; when he falls the whole team speeds up.'] },
  { id: 'rockets', k: ['rocket', 'tornado', 'maiden', 'cannon', 'guard', 'spears', 'roll', 'pump', 'bombtower', 'arrows'],
    vi: ['Bệ phóng hỏa tiễn', 'Giữ nhà bằng Ụ Đại Bác, Khiên Binh và Đội Giáo. Dùng Lốc Xoáy gom quân địch lại một chỗ rồi bắn Hỏa Tiễn Rồng vào giữa. Cuối trận bắn thẳng hỏa tiễn vào đèn địch cho tới khi sập.'],
    en: ['Launch Pad', 'Defend with the Cannon Post, the Shield Guard and the Spear Squad. Pull enemies together with the Whirlwind, then fire the Dragon Rocket into the middle. Late in the battle send rockets straight at a lantern until it falls.'] },
  { id: 'copycats', k: ['copycat', 'cart', 'giant', 'boneking', 'spears', 'healer', 'roll', 'fire', 'mage', 'arrows'],
    vi: ['Hai lần hàng khủng', 'Đánh Xe Đại Pháo hoặc Vua Xương rồi dùng Mèo Nhại đánh thêm một lần nữa: hai con khủng cùng ra trận. Để dành đủ năng lượng trước khi bắt đầu. Khi bí, nhại lại Đội Giáo để vây quân lớn.'],
    en: ['Double Heavy', 'Play the Siege Cart or the Bone King, then use the Copycat to play it again: two heavies march together. Save up energy before you start. In trouble, copy the Spear Squad to surround a big fighter.'] },
  { id: 'twins', k: ['boneking', 'countess', 'balloon', 'witch', 'spears', 'twin', 'rage', 'arrows', 'healer', 'stormdrake'],
    vi: ['Bóng Ma Nhân Đôi', 'Để Vua Xương, Nữ Bá Tước hay Khinh Khí Cầu đi qua sông rồi ném Thuốc Nhân Bản: bản sao đánh đau y như thật. Thổi thêm Tù Và Xung Trận để kịp phá đèn trước khi bản sao tan. Giữ Mưa Tên dọn quân nhỏ.'],
    en: ['Double Trouble', 'Let the Bone King, the Countess or the balloon cross the river, then throw the Twin Potion: copies hit as hard as the real ones. Blow the War Horn so they reach the lantern before they fade. Keep the arrows for small fry.'] },
  { id: 'nightfall', k: ['witch', 'countess', 'toadmum', 'boneking', 'crypt', 'batcave', 'rage', 'roll', 'herder', 'bonearmy'],
    vi: ['Đêm của bầy quái', 'Bộ triệu hồi: Phù Thủy, Nữ Bá Tước và Vua Xương thay nhau gọi quái, Hầm Mộ và Hang Dơi ra thêm. Quân địch chết bầy mình lại có thêm cóc. Trống Đồng Lăn dọn quân nhỏ, Tù Và Xung Trận khi cả bầy đã qua sông.'],
    en: ['Night of the Horde', 'A summoning deck: the Witch, the Countess and the Bone King keep calling monsters while the Crypt and the Bat Cave add more. Fallen enemies become your toads. The Bronze Drum clears small fry; blow The War Horn once the horde is across.'] },
  { id: 'horde', k: ['crypt', 'nest', 'barracks', 'hive', 'workshop', 'pump', 'witch', 'graves', 'batcave', 'arrows'],
    vi: ['Đội quân bất tận', 'Năm nhà đẻ quái, quái ra liên tục từ khắp nơi. Xưởng Người Đá nặn Hộ Vệ Đá trâu bò đi đầu hứng đòn cho cả bầy. Mở trận đặt Giếng Năng Lượng ở sau, rồi xây nhà gần giữa sân để chúng hút quân địch. Khi bầy quái đã đông, thả Gọi Hồn lên đèn địch. Phù Thủy đi sau bầy để bắn quân bay.'],
    en: ['Endless Army', 'Five monster buildings, so monsters keep coming from everywhere. The Golem Workshop makes tough Stone Guardians that lead and soak hits for the horde. Open with the Energy Well at the back, then build near the middle so the buildings pull enemies. Once the horde is big, drop Raise the Dead on a lantern. The Witch walks behind to shoot flyers.'] },
  { id: 'coven', k: ['guard', 'witch', 'herder', 'drummer', 'crypt', 'hive', 'rage', 'arrows', 'potboy', 'healspirit'],
    vi: ['Phù thủy dẫn bầy', 'Rẻ, xoay bài nhanh. Khiên Binh đi đầu đỡ đòn, Phù Thủy và Người Chăn Khủng Long theo sau, cứ vài giây lại gọi thêm quái. Tay Trống Trận hoặc Tù Và Xung Trận làm cả bầy chạy và đánh nhanh hơn. Hầm Mộ và Tổ Ong để giữ nhà.'],
    en: ['Witch\'s Horde', 'Cheap and fast to cycle. The Shield Guard leads, the Witch and the Dino Herder follow and keep calling monsters. The Drummer or The War Horn makes the whole horde faster. Crypt and Hive defend.'] },
  { id: 'legion', k: ['boneking', 'caller', 'lair', 'slingtower', 'crypt', 'portal', 'reinforce', 'rage', 'healer', 'arrows'],
    vi: ['Quân đoàn bất tử', 'Hai tướng gọi quái đi cùng bầy: Vua Xương đi đầu, cứ 5 giây gọi bốn Lính Xương, Pháp Sư Gọi Rồng theo sau gọi Rồng Nhí. Hang Rồng, Tháp Ná Thủ, Hầm Mộ và Cổng Quỷ giữ nhà và đẻ thêm quân. Quân Tiếp Viện thả thẳng lên đèn, Tù Và cho cả đoàn chạy nhanh.'],
    en: ['Undying Legion', 'Two summoning heroes lead the horde: the Bone King up front, raising four skeletons every 5 seconds, and the Dragon Caller behind calling Dragonlings. Dragon Lair, Slinger Tower, Crypt and Imp Portal defend and keep adding troops. Reinforcements land right on a lantern; the War Horn speeds up the whole army.'] },
  { id: 'kingdom', k: ['knighthall', 'general', 'barracks', 'tigerden', 'batcave', 'brachio', 'impstorm', 'arrows', 'healer', 'rollbarrel'],
    vi: ['Vương quốc chiến binh', 'Sảnh Hiệp Sĩ và Doanh Trại cho ra tank và lính liên tục; Đại Tướng đi giữa làm cả đoàn nhanh hơn và gọi thêm lính. Khủng Long Cổ Dài đi đầu hứng đòn của đèn. Hang Dơi chặn quân bay. Bão Tiểu Quỷ thả lên đèn khi đoàn quân tới nơi.'],
    en: ['Warrior Kingdom', 'Knight Hall and Barracks keep sending tanks and soldiers; the War General marches in the middle, speeding everyone up and calling more Recruits. The Longneck leads and soaks lantern fire. The Bat Cave stops flyers. Drop the Imp Storm on a lantern when the army arrives.'] },
  { id: 'giant', k: ['giant', 'potter', 'healer', 'hunter', 'mage', 'raptors', 'fire', 'cracker', 'runegiant', 'arrows'],
    vi: ['Khổng lồ dẫn đường', 'Thả Khổng Lồ Núi ở sau đèn lớn, chờ năng lượng rồi cho Thợ Ném Hũ Dầu và Thầy Thuốc theo sau. Khổng Lồ hứng đòn, đội sau bắn. Mưa Pháo Hoa dọn bầy chặn đường.'],
    en: ['Giant Push', 'Drop the Giant behind your main lantern, build energy, then send the Oil Pot Thrower and Healer behind him. He tanks, they shoot. Firework Rain clears swarms in the way.'] },
  { id: 'air', k: ['balloon', 'ptero', 'dragon', 'firebirds', 'bats', 'mage', 'freeze', 'arrows', 'irondrake', 'stormdrake'],
    vi: ['Bầu trời rực lửa', 'Gần như toàn quân bay, quân cận chiến dưới đất không đánh được. Khinh Khí Cầu với Thằn Lằn Bay Thả Đá phá đèn; khi chúng tới đèn thì Băng Phong đóng băng quân phòng thủ. Mưa Tên dọn quân bắn cung.'],
    en: ['Burning Sky', 'Almost all flyers, so ground melee cannot touch them. Balloon and Rock Pterosaur crush lanterns; when they arrive, Frost Seal freezes the defenders. Arrow Rain clears the archers.'] },
  { id: 'rush', k: ['rider', 'assassin', 'raptors', 'ghost', 'barrel', 'cracker', 'sapper', 'blade', 'axegirl', 'ram'],
    vi: ['Đánh chớp nhoáng', 'Toàn lá rẻ và nhanh, đánh liên tục cả hai làn. Thùng Cướp Rừng ném thẳng lên đèn. Bóng Ma tàng hình nên đèn không bắn được. Pháo Tép dọn bầy nhỏ cho Kỵ Sĩ Khủng Long vào.'],
    en: ['Blitz', 'All cheap, fast cards: keep hitting both lanes. Throw the Raider Barrel straight on a lantern. The Phantom is invisible, so lanterns cannot shoot it. Firecracker clears small swarms for the Raptor Rider.'] },
  { id: 'siege', k: ['catapult', 'wall', 'cannon', 'forge', 'guard', 'hunter', 'arrows', 'freeze', 'bombtower', 'sling'],
    vi: ['Pháo đài', 'Đặt Máy Bắn Đá ngay trước sông, Tường Cọc Gỗ chặn trước mặt nó. Ụ Đại Bác và Lò Lửa Thần giữ nhà. Ngồi phòng thủ, để Máy Bắn Đá bắn đèn từ xa.'],
    en: ['Fortress', 'Put the Catapult just before the stream, with the Stake Wall in front. Cannon and Forge defend. Sit back and let the Catapult shell lanterns from afar.'] },
  { id: 'warlord', k: ['warlord', 'cart', 'turtle', 'shaman', 'bats', 'tornado', 'poison', 'pump', 'healer', 'mage'],
    vi: ['Búa tạ và đại pháo', 'Lốc Xoáy gom quân địch vào một chỗ rồi Chiến Tướng nhảy vào đập, Xe Đại Pháo bắn một phát trúng cả đám. Đầm Độc làm yếu cả đèn. Giếng Năng Lượng giúp đủ năng lượng cho các lá 6–7.'],
    en: ['Hammer and Cannon', 'Whirlwind bunches enemies, the Warlord leaps in to smash, and the Siege Cart hits the whole pile. Poison Bog wears down lanterns. The Energy Well pays for the 6–7 cost cards.'] },
  { id: 'rex', k: ['trex', 'mother', 'lancer', 'healer', 'spring', 'geckos', 'mud', 'thunder', 'mage', 'arrows'],
    vi: ['Bầy khủng long', 'Khủng Long Bạo Chúa với Khủng Long Mẹ đi đầu, Kỵ Sĩ Cầm Thương lao theo. Suối Hồi Sinh giữ chúng sống lâu. Hố Bùn làm chậm quân chặn đường, Sấm Sét diệt ba con trâu nhất.'],
    en: ['Dino Stampede', 'Tyrant Rex and Raptor Mother up front, the Lance Knight charges behind. Healing Spring keeps them alive. Mud Pit slows blockers; Thunderstrike kills the three toughest.'] },
  { id: 'magma', k: ['magma', 'balloon', 'elder', 'drakes', 'sling', 'mole', 'mud', 'fire', 'irondrake', 'arrows'],
    vi: ['Hỏa thú và khí cầu', 'Hỏa Thú Bay đi trước hứng đạn của đèn, Khinh Khí Cầu núp sau. Khi Hỏa Thú chết, sáu Đốm Lửa bay ra cùng đánh. Chuột Chũi đào thẳng tới sau đèn để kéo quân phòng thủ.'],
    en: ['Lava and Balloon', 'The Magma Beast flies first and soaks lantern fire while the Balloon hides behind. When it dies, six Embers join in. The Mole digs behind a lantern to distract defenders.'] },
  { id: 'iron', k: ['golem', 'ankylo', 'paladin', 'pouncer', 'spears', 'trike', 'meteor', 'spring', 'healer', 'arrows'],
    vi: ['Giáp sắt', 'Toàn quân trâu và có giáp. Người Đá Khổng Lồ chậm nhưng khi chết tách ra hai Người Đá Con. Thiên Thạch nghiền quân bắn xa đứng sau đèn.'],
    en: ['Iron Wall', 'All tough, armoured fighters. The Stone Golem is slow but splits into two Pebbles when it falls. Meteor crushes the ranged units behind lanterns.'] },
];
const COMBOS = [
  [['mirrorknight', 'healer'], 'Hiệp Sĩ Gương càng đứng lâu địch càng tự đau, có Thầy Thuốc thì đứng rất lâu.', 'The longer the Mirror Knight stands, the more they hurt themselves; the Healer keeps him standing.'],
  [['mirrorcoat', 'giant'], 'Khổng Lồ khoác Áo Gương: ai đánh vào cũng tự mất máu.', 'A Giant in a Mirror Coat: everybody who hits him bleeds.'],
  [['mirrorcoat', 'ironhorse'], 'Áo Gương hạ bớt máu địch để Dũng Sĩ Ngựa Sắt kết liễu và mạnh thêm.', 'The coat wears enemies down and the Hero finishes them, growing each time.'],
  [['mirrortrap', 'tornado'], 'Lốc Xoáy gom địch vào đúng chỗ úp Bẫy Gương.', 'The Whirlwind drags them right onto the Mirror Trap.'],
  [['mirrortrap', 'guard'], 'Khiên Binh đứng trên bẫy làm mồi: địch vung tay là dính cả đám.', 'The Guard stands on the trap as bait: one swing and all of them are hit.'],
  [['pitfall', 'cannon'], 'Hố Tử Thần giữ chân quân to ngay trước nòng pháo.', 'The Pitfall holds the big one right in front of the cannon.'],
  [['nullify', 'bonearmy'], 'Đàn xương sợ nhất phép nổ lan, úp Hóa Giải Phép là yên tâm thả.', 'Skeletons fear area spells most; lay a Counterspell first.'],
  [['nullify', 'spellsage'], 'Máy đánh phép thì Đạo Sĩ mạnh thêm mà phép lại bị hủy.', 'Their spell makes the Sage stronger and then fizzles.'],
  [['recall', 'reaper'], 'Thần Bóng Đêm ngã thì gọi dậy ngay, chém thêm vài quân nữa.', 'When the Reaper falls, call him back for a few more heads.'],
  [['recall', 'golem'], 'Người Đá vừa vỡ thì gọi lại với hơn nửa máu, chỉ tốn 4.', 'The Golem breaks, and 4 energy brings him back with over half his health.'],
  [['mindtake', 'rocket'], 'Bắt quân to nhất về phe mình, phần còn lại để hỏa tiễn dọn.', 'Take their biggest fighter and let the rocket deal with the rest.'],
  [['fusion', 'twin'], 'Nhân bản trước rồi hợp thể: bản sao góp đủ máu và sát thương, ra một quân mạnh hơn gấp đôi.', 'Copy first, then fuse: copies bring full health and damage, so one fighter comes out over twice as strong.'],
  [['fusion', 'bigbow'], 'Nhân bản Nỏ Thần rồi hợp thể: một cây nỏ bắn đau gấp đôi, đứng thật chứ không tan sau 3 đòn.', 'Copy the Crossbow, then fuse: one crossbow that hits over twice as hard and no longer falls to three blows.'],
  [['fusion', 'bonearmy'], 'Mười hai bộ xương nhập thành một bộ xương khổng lồ, phép nổ lan không quét sạch được nữa.', 'Twelve skeletons become one giant skeleton that no area spell can sweep away.'],
  [['fusion', 'spears'], 'Cả Đội Giáo nhập thành một chiến binh khổng lồ, hết sợ phép nổ lan.', 'The whole Spear squad becomes one giant warrior who no longer fears area spells.'],
  [['healer', 'bigbow'], 'Thầy Thuốc đứng sau hồi máu cho Nỏ Thần: nhà mất máu dần theo thời gian cũng được bù, đứng lâu hơn hẳn.', 'The Healer mends the Crossbow from behind, even what time wears away, so it stands far longer.'],
  [['fusion', 'healer'], 'Quân hợp thể máu cực dày, Thầy Thuốc hồi theo phần trăm nên rất lời.', 'A fused fighter has huge health, and the Healer heals by percent.'],
  [['blackhole', 'nest'], 'Hố Đen nuốt hết quân trên sân, còn nhà của bạn vẫn đẻ quân tiếp.', 'The Black Hole empties the field while your buildings keep sending fighters.'],
  [['holyguard', 'smith'], 'Chặn 3 đòn trước, còn khiên của Thợ Rèn đỡ tiếp phía sau.', 'She blocks 3 blows, then the Smith\'s shield takes over.'],
  [['moonblade', 'rage'], 'Chém càng nhanh thì cô và đèn hồi máu càng nhiều.', 'The faster she cuts, the more she and your lantern heal.'],
  [['sealstone', 'copycat'], 'Mèo Nhại cũng tính là một lá: gỡ bùa rất nhanh.', 'The Copycat counts as a card too, so the seals break fast.'],
  [['sealstone', 'flare'], 'Pháo Sáng chỉ 1 năng lượng mà gỡ được một lá bùa.', 'The Signal Flare breaks a seal for just 1 energy.'],
  [['trapper', 'wall'], 'Tường chặn đường, Cô Gái Gài Bẫy úp hố ngay trước tường.', 'The wall stops them while the Trap Girl lays snares in front of it.'],
  [['turnwind', 'assassin'], 'Máy vừa ném khói thì Đổi Chiều Gió: khói đó che luôn Sát Thủ của bạn tới tận đèn.', 'As soon as they throw smoke, turn the wind: that same smoke now covers your Assassin on the way to the lantern.'],
  [['windlord', 'healer'], 'Khổng Lồ nuốt càng nhiều khói càng mạnh, có Thầy Thuốc theo sau thì sống đủ lâu để nuốt tiếp.', 'Every cloud makes the Giant stronger, and the Healer keeps him alive for the next one.'],
  [['flare', 'hunter'], 'Pháo Sáng làm lộ cả đám 8 giây, Thợ Săn đứng xa bắn từng đứa.', 'The Flare lights up the whole group for 8 seconds and the Hunter picks them off.'],
  [['flare', 'thunder'], 'Bắn Pháo Sáng trước rồi mới gọi sét, cả đám hết chỗ nấp.', 'Flare first, then the thunder: nobody is left hiding.'],
  [['shower', 'cart'], 'Mưa giữ chân địch và cấm khói, Đại Pháo cứ thế nã vào giữa.', 'Rain slows them and keeps smoke away while the Great Cannon shells the middle.'],
  [['tornado', 'sunray'], 'Lốc Xoáy gom địch lại một chỗ rồi chiếu Gương Mặt Trời.', 'Pull them together with the Whirlwind, then burn them with the Sun Mirror.'],
  [['beacon', 'cannon'], 'Đài Lửa Canh đứng cạnh pháo: khói không bịt được mắt đèn, pháo vẫn thấy địch mà bắn.', 'A Beacon next to a cannon: smoke blinds nobody and the cannon always has a target.'],
  [['lampgirl', 'ironhorse'], 'Dũng Sĩ tự đánh được quân trong khói, Cô Gái Rước Đèn soi thêm quân tàng hình và giúp cả đội cùng nhắm.', 'The Hero fights through smoke on his own; the Lantern Girl also reveals stealthy enemies and lets the whole team aim.'],
  [['owleye', 'giant'], 'Khổng Lồ đi trước chịu đòn, Xạ Thủ Mắt Cú phía sau soi từng đứa cho đèn và cả đội bắn.', 'The Giant takes the blows while the Archer marks targets for the whole team.'],
  [['sniffer', 'spears'], 'Khủng Long đè đứa đang nấp, Đội Giáo ùa vào đâm.', 'The Dinosaur pins down whoever hides and the Spears finish the job.'],
  [['firejug', 'tornado'], 'Hút địch vào khói của chính nó rồi để Nghệ Nhân châm lửa.', 'Drag them into their own smoke and let the Fire Breather light it.'],
  [['windmill', 'bigbow'], 'Cối Xay Gió hất văng quân áp sát, Nỏ Thần thảnh thơi bắn.', 'The Windmill keeps attackers away from the Great Crossbow.'],
  [['dawndrake', 'drakes'], 'Rồng Bình Minh soi sáng, đàn Rồng Nhí lao vào cắn.', 'The Dawn Dragon lights them up, the Dragonlings bite.'],
  [['ironhorse', 'ricepot'], 'Đặt Nồi Cơm trước, Dũng Sĩ vừa ra sân đã lớn dần, đi tới đâu cơm bay theo tới đó.', 'Put the Rice Pot down first: the Hero grows from the moment he arrives, wherever he goes.'],
  [['ironhorse', 'smith', 'healer'], 'Thợ Rèn che giáp, Thầy Thuốc hồi máu: Dũng Sĩ không bị choáng, không bị đẩy lùi, đi thẳng tới đèn.', 'Armour from the Smith, health from the Healer: nothing stuns the Hero or throws him back.'],
  [['ironhorse', 'herald', 'arrows'], 'Có Sứ Giả đứng cạnh, Mưa Tên quét cả bầy cũng tính cho Dũng Sĩ: một trận mưa lớn thêm mấy bậc.', 'With the Herald close by, a swarm cleared by Arrow Rain counts for the Hero: he grows several times at once.'],
  [['runegiant', 'bigbow'], 'Đặt Nỏ Thần rồi thả Khổng Lồ ngay cạnh: nỏ bắn rất nhanh, bùa nổ liên tục cho tới khi Khổng Lồ ngã.', 'Put the Crossbow down and the Giant right beside it: it shoots so fast that the rune keeps going off until he falls.'],
  [['runegiant', 'prince'], 'Thái Tử bắn rất nhanh nên đòn thứ ba có bùa nổ liên tục.', 'The Prince shoots so fast that the runed third blow comes again and again.'],
  [['runegiant', 'axegirl', 'darter'], 'Hai cô đánh nhanh nhận bùa của Khổng Lồ, sát thương tăng vọt.', 'Two fast hitters carry the Giant\'s runes and their damage shoots up.'],
  [['vines', 'shotgun'], 'Trói con to lại rồi cho Thợ Săn đứng sát, ăn trọn 8 viên.', 'Hold the big one with Vines and let the Hunter fire all eight pellets from close by.'],
  [['vines', 'rebels'], 'Dây Leo kéo quân bay xuống đất cho Nghĩa Quân chém.', 'Vines drag flyers down and the Rebels finish them.'],
  [['ram', 'healspirit'], 'Gỗ gãy, hai anh lực điền còn lại được Tinh Linh hồi máu để đánh tiếp vào đèn.', 'When the log breaks, the Sprite mends the two carriers so they keep hitting the lantern.'],
  [['buffalo', 'snowball'], 'Đàn Nghé qua sông, Quả Cầu Tuyết đẩy lùi quân chặn đường.', 'The Buffaloes cross, the Snowball throws the defenders back.'],
  [['buffalo', 'rollbarrel'], 'Thùng Lăn dọn quân nhỏ trước mặt, Đàn Nghé húc thẳng đèn.', 'The Barrel clears small fry in front, the Buffaloes hit the lantern.'],
  [['bowler', 'tornado'], 'Lốc Xoáy gom địch thành một hàng, tảng đá lăn qua trúng hết.', 'The Whirlwind lines them up and one boulder goes through them all.'],
  [['stormdrake', 'giant'], 'Khổng Lồ đỡ đòn, Rồng Sấm phía sau giật cả đám khựng lại.', 'The Giant takes the hits while the Storm Drake keeps stunning the group.'],
  [['driller', 'cannoncart'], 'Thợ Mỏ khoan ở trước, Xe Pháo bắn sau lưng; Thợ Mỏ chui sang làn kia thì địch phải chia quân.', 'The Miner drills in front with the Cannon behind; when he tunnels over, the enemy has to split.'],
  [['lassogirl', 'potboy'], 'Thòng lọng giữ quân địch chậm lại cho pháo đất ném trúng.', 'The rope slows them down and the clay pots hit.'],
  [['shieldline', 'healer'], 'Hàng Quân Khiên ép cả hai làn, Thầy Thuốc lo làn đang bị đánh mạnh.', 'The Shield Line pushes both lanes, the Healer helps the one in trouble.'],
  [['bonearmy', 'twin'], 'Mười hai con xương thành hai mươi tư con.', 'Twelve skeletons become twenty-four.'],
  [['brothers', 'bombtower'], 'Tháp Ném Bom dọn bầy đông, Ba Anh Em phản công ngay sau đó.', 'The Bomb Tower clears the crowd, the Brothers strike back at once.'],
  [['irondrake', 'balloon'], 'Rồng Giáp Sắt đi trước cắn quân bắn lên trời, Khinh Khí Cầu ung dung thả bom.', 'The Ironclad Drake bites whoever shoots upwards while the Balloon drops its bombs.'],
  [['sparkspirit', 'axegirl'], 'Tinh Linh làm địch khựng nửa giây, Song Rìu lao vào chém trước.', 'The Sprite stuns them for half a second and the Twin-Axe Girl strikes first.'],
  [['mountaingod', 'seagod'], 'Sơn Tinh dựng núi làm choáng phía trước, Thủy Tinh đứng sau cho sóng cuốn cả đám lùi lại.', 'The Lord of the Mountain stuns them in front, the Lord of the Sea sweeps them back from behind.'],
  [['mountaingod', 'healer'], 'Thầy Thuốc giữ Sơn Tinh sống lâu, dựng được nhiều núi hơn.', 'The Healer keeps the giant alive, so more peaks come up.'],
  [['cannoneer', 'fanboy'], 'Khổng Lồ Thần Công nã đèn từ xa, Bờm quạt bật quân định áp sát.', 'The Cannon Giant shells from afar while the boy blows back whoever wants to reach him.'],
  [['cannoneer', 'spears'], 'Đội Giáo chặn quân cận chiến, Khổng Lồ Thần Công thảnh thơi bắn đèn.', 'The Spears stop melee fighters and leave the Cannon Giant free to shoot.'],
  [['axeman', 'tornado'], 'Lốc Xoáy gom cả đám lại, rìu của Thạch Sanh chém hai lượt.', 'The Whirlwind gathers them and the axe cuts everybody twice.'],
  [['axeman', 'giant'], 'Người khổng lồ đỡ đòn phía trước, rìu bay qua đầu dọn sạch quân bu quanh.', 'The giant takes the blows in front while the axe clears everyone around him.'],
  [['monk', 'archqueen'], 'Thiền Sư bật đạn ngược lại, Nữ Xạ Thủ nấp sau bắn hạ từng đứa.', 'The Monk throws shots back while the Archer picks them off behind him.'],
  [['dasher', 'icespirit'], 'Tinh Linh Băng đóng băng cả đám, Kiếm Khách lướt qua chém từng đứa.', 'The Frost Sprite freezes the group, the Swordsman cuts through it.'],
  [['dasher', 'darkrider'], 'Kỵ Sĩ Chùy Gai phi vào trước hút đòn, Kiếm Khách lướt theo dọn phần còn lại.', 'The Mace Rider charges in first, the Swordsman cleans up behind him.'],
  [['tunnel', 'smoke'], 'Đào cửa địa đạo sát đèn, ném Bom Khói: đèn ngừng bắn, lính tha hồ chui lên.', 'Dig next to a lantern and throw a Smoke Bomb: it stops shooting while soldiers climb out.'],
  [['tunnel', 'rage'], 'Tù Và Xung Trận làm lính địa đạo chui lên và chém nhanh hơn.', 'The War Horn makes the tunnel soldiers come and strike faster.'],
  [['zaptower', 'icespirit'], 'Đóng băng quân địch ngay dưới Tháp Sét để tháp giật thêm vài phát.', 'Freeze enemies right under the Lightning Tower for a few free zaps.'],
  [['cage', 'spitter'], 'Cũi hút quân địch đứng một chỗ, Khủng Long phun độc lên cả đám.', 'The cage holds them in one place while the dino covers them in venom.'],
  [['judge', 'angler'], 'Ông Lão kéo riêng một con to ra, Sét Phán Xử giáng trọn 3 phát vào nó.', 'The Angler pulls one big enemy out alone and all three bolts land on it.'],
  [['flyby', 'mud'], 'Bẫy Bùn giữ quân địch thành hàng, Rồng Lửa bay qua đốt cả hàng.', 'The mud holds them in line, the dragon burns the whole line.'],
  [['firespirit', 'icespirit'], '2 năng lượng dọn gọn một bầy: đóng băng trước, đốt sau.', 'A whole swarm gone for 2 energy: freeze it, then burn it.'],
  [['assassin', 'smoke'], 'Khói che Sát Thủ tới tận chân đèn, nhát đầu tiên đau gấp đôi.', 'The smoke hides the Assassin all the way to the lantern and doubles the first stab.'],
  [['smoke', 'logger', 'rage'], 'Lẻn tới đèn trong khói rồi thổi Tù Và: chém nhanh, không bị đánh choáng.', 'Sneak up in the smoke, then blow the War Horn: fast blows and no stuns.'],
  [['angler', 'assassin'], 'Ông Lão kéo Hộ Pháp ra khỏi đèn, Sát Thủ lẻn vào sau lưng.', 'The Angler drags the Warden away while the Assassin slips in behind him.'],
  [['assassin', 'ward'], 'Còn khiên thì Sát Thủ không bị đánh choáng, đứng chém đèn được lâu hơn.', 'While the shield holds the Assassin cannot be stunned and keeps stabbing the lantern.'],
  [['drumgiant', 'healer'], 'Quân địch đánh Khổng Lồ là tự bị giật, Thầy Thuốc giữ nó sống lâu để giật được nhiều hơn.', 'Enemies hurt themselves on the Giant; the Healer keeps him up so he shocks more of them.'],
  [['drumgiant', 'tornado'], 'Lốc Xoáy hút cả bầy vào sát Khổng Lồ Trống Sấm: đứa nào vung tay là bị sét.', 'The Whirlwind pulls the crowd onto the Giant: whoever swings gets struck.'],
  [['foxlady', 'poison'], 'Đầm Độc bào máu cả đám xuống thấp, Hồ Ly bắt từng con về phe mình.', 'The Bog wears a group down, the Fox takes them over one by one.'],
  [['puppeteer', 'ward'], 'Dán Bùa Hộ Thân cho cả đoàn rối: mỗi con có thêm khiên, đèn bắn mãi không hết.', 'A Guardian Charm on the whole puppet troupe: too many shields for a lantern to break.'],
  [['fanboy', 'hunter'], 'Bờm quạt tan khói, Thợ Săn đứng sau bắn hạ từng đứa vừa lộ ra.', 'The boy blows the smoke away, the Hunter shoots whoever was hiding in it.'],
  [['fanboy', 'spears'], 'Đội Giáo chặn trước đèn, Bờm quạt cho quân nấp trong khói lộ ra để cả đội đâm.', 'The Spears hold the lantern while the boy uncovers whoever hides in the smoke.'],
  [['bigbow', 'ward'], 'Dán bùa cho Nỏ Thần: địch phải phá hết khiên mới đụng được vào nỏ.', 'Shield the Crossbow: enemies must break the shield before they can hurt it.'],
  [['poison', 'ward'], 'Địch thả bầy quái lên đèn: Bùa Hộ Thân che đèn, Đầm Độc diệt cả bầy.', 'When a swarm lands on your lantern: the Charm shields it, the Bog kills the swarm.'],
  [['knighthall', 'healer'], 'Thầy Thuốc đi sau hàng Khiên Binh hồi máu, địch tới gần nhà thì che khiên cho nhà.', 'The Healer follows the Shield Guards and shields the Hall when enemies come near.'],
  [['kiln', 'general'], 'Lính Đất Nung có khiên, Đại Tướng làm chúng chạy và đánh nhanh hơn.', 'Shielded Clay Soldiers, sped up by the War General.'],
  [['bigbow', 'rattan'], 'Đội Khiên Mây đứng chặn trước Nỏ Thần, cho nó yên ổn bắn đèn.', 'The Rattan Shields hold the front so the Crossbow can keep shooting the lantern.'],
  [['elephant', 'hydra'], 'Voi hứng đòn, Rồng Ba Đầu đứng sau đốt ba mục tiêu một lúc.', 'The Elephant soaks hits while the Dragon burns three targets at once.'],
  [['snowman', 'serpent'], 'Người Tuyết thu hút đạn đèn, vỡ ra làm chậm quân thủ, Thuồng Luồng lao vào.', 'The Snowman draws fire and slows the defenders as it breaks; the Serpent strikes.'],
  [['quake', 'boxer'], 'Động Đất làm chậm và phá nhà, Võ Sư áp sát đấm chết quân còn lại.', 'The Earthquake slows walkers and cracks buildings, the Boxer finishes the rest.'],
  [['angler', 'cart'], 'Ông Lão kéo quân địch lại gần, Xe Đại Pháo bắn một phát trúng cả đám.', 'The Angler drags enemies in, the Siege Cart hits them all with one shot.'],
  [['toadmum', 'toadboy'], 'Bà yểm bùa vài con, con đầu tiên chết là bùa lây sang cả đám.', 'She curses a few; when the first one dies, the curse jumps to the whole group.'],
  [['toadmum', 'toadking'], 'Cóc Tía đi trước che cho bà. Địch dính bùa chết quanh nó thì hóa Cóc Tía Con, nó lại hồi máu.', 'The Toad King shields her. Cursed enemies dying around him become Purple Toads and heal him.'],
  [['toadmum', 'tadjar'], 'Đặt chum sau đèn nhỏ rồi yểm bùa: mỗi con chết ra 2 tới 4 cóc.', 'Put the jar behind a small lantern, then curse: each kill leaves 2 to 4 toads.'],
  [['toadmum', 'toadgirl'], 'Đứng cạnh nhau: cóc vừa sinh ra là có khiên ngay, chạy thẳng vào đèn.', 'Side by side: every newborn toad gets a shield at once and runs for the lantern.'],
  [['toadboy', 'toadking'], 'Cóc Tía đi trước đỡ đòn, Đệ Tử đứng sau hồi máu liên tục cho nó.', 'The Toad King soaks up the hits while the Apprentice keeps healing him from behind.'],
  [['toadboy', 'raptors'], 'Bầy quân rẻ chết con nào cũng hóa thành cóc chạy tiếp vào đèn.', 'Cheap swarms fall, and every one of them gets up as a toad and runs on to the lantern.'],
  [['toadboy', 'arrows'], 'Mưa Tên giết cả đám cùng lúc, bùa vẫn kịp lây: con nào ngã cũng thành cóc.', 'Arrow Rain kills the whole group at once and the curse still jumps: everyone who falls becomes a toad.'],
  [['toadmum', 'arrows'], 'Bà Đồng yểm bùa cả bầy, Mưa Tên kết liễu: cả bầy thành cóc phe mình.', 'She curses the swarm, Arrow Rain finishes it: the whole swarm becomes your toads.'],
  [['countess', 'witch'], 'Dơi trên trời, Lính Xương dưới đất: đèn bắn không xuể.', 'Bats above, skeletons below: more targets than a lantern can shoot.'],
  [['logger', 'boneking'], 'Tiều Phu chạy trước, ngã xuống để lại vùng hồng cho Vua Xương và bầy xương.', 'The Woodcutter runs ahead and leaves the pink zone for the Bone King and his skeletons.'],
  [['piercer', 'giant'], 'Khổng Lồ Núi hứng đòn, Cung Thủ đứng sau bắn xuyên cả hàng quân lẫn đèn.', 'The Giant soaks hits while the Piercer shoots through the whole line and the lantern.'],
  [['everbird', 'balloon'], 'Phượng Hoàng bay trước dọn quân bắn lên trời, Khinh Khí Cầu theo sau.', 'The Everflame Bird clears anti-air first, the Balloon follows.'],
  [['ironhorse', 'roll'], 'Trống Đồng làm yếu quân nhỏ, Dũng Sĩ hạ nốt và lớn lên.', 'The Drum weakens small fry, the Hero finishes them and grows.'],
  [['sundrake', 'guard'], 'Khiên Binh giữ chân khổng lồ, Rồng Tia Nắng đốt tan từ trên cao.', 'The Guard holds a giant in place while the Drake melts it from above.'],
  [['maiden', 'wall'], 'Nàng Tiễn Lửa bắn từ sau bức tường, quân cận chiến không chạm tới.', 'The Maiden shoots from behind the wall, out of melee reach.'],
  [['general', 'barracks'], 'Đại Tướng đứng cạnh Doanh Trại: Lính Mới ra là được tăng tốc ngay, cộng thêm lính Đại Tướng tự gọi.', 'The General next to the Barracks: every Recruit gets his speed boost, plus the ones he calls himself.'],
  [['knighthall', 'witch'], 'Khiên Binh từ Sảnh Hiệp Sĩ đỡ đòn, Phù Thủy đứng sau bắn lan và gọi xương.', 'Shield Guards from the Hall tank while the Witch splashes and raises skeletons behind them.'],
  [['brachio', 'general'], 'Khủng Long Cổ Dài hứng đạn đèn, Đại Tướng dẫn lính bám sau.', 'The Longneck soaks lantern fire while the General leads his soldiers right behind.'],
  [['impstorm', 'graves'], 'Thả Bão Tiểu Quỷ và Gọi Hồn cùng lúc lên một đèn: quái trên trời lẫn dưới đất.', 'Imp Storm and Raise the Dead on the same lantern: monsters from the sky and the ground.'],
  [['batcave', 'tigerden'], 'Dơi chặn quân bay, Hổ Răng Kiếm vồ quân đất: giữ nhà rất chắc.', 'Bats stop flyers, Sabertooths pounce on ground troops: a solid defence.'],
  [['boneking', 'caller'], 'Vua Xương hứng đòn đi đầu, Pháp Sư Gọi Rồng đứng sau: quái dưới đất lẫn trên trời ra liên tục.', 'The Bone King leads and tanks, the Dragon Caller stays behind: monsters keep coming on the ground and in the air.'],
  [['tornado', 'rocket'], 'Lốc xoáy gom cả bầy vào một chỗ, hỏa tiễn rơi đúng giữa.', 'The Whirlwind pulls the crowd together and the rocket lands right in the middle.'],
  [['rocket', 'copycat'], 'Bắn hỏa tiễn rồi nhại lại: hai quả liên tiếp vào một đèn.', 'Fire the rocket and copy it: two in a row on one lantern.'],
  [['rocket', 'freeze'], 'Đóng băng quân lớn để chúng đứng yên cho hỏa tiễn rơi trúng.', 'Freeze big fighters so they stand still until the rocket lands.'],
  [['cart', 'copycat'], 'Thả Xe Đại Pháo rồi nhại lại ngay: hai khẩu pháo cùng bắn lan.', 'Drop the Siege Cart and copy it at once: two cannons blast together.'],
  [['copycat', 'boneking'], 'Hai Vua Xương cùng gọi lính, bầy xương đông gấp đôi.', 'Two Bone Kings call skeletons together: twice the crowd.'],
  [['barracks', 'copycat'], 'Xây Doanh Trại rồi nhại lại: hai nhà cùng đẻ lính liên tục.', 'Build the Barracks and copy it: two buildings keep sending soldiers.'],
  [['balloon', 'twin'], 'Nhân đôi quân bay ngay trước đèn địch: hai con cùng thả bom, máy khó đỡ cả hai.', 'Copy the balloon right at the lantern: two sets of bombs are hard to stop.'],
  [['twin', 'barracks', 'portal'], 'Xây Doanh Trại cạnh Cổng Quỷ rồi nhân đôi cả hai: bốn nhà cùng đẻ quái.', 'Build the Barracks next to the Imp Portal and copy both: four buildings pour out fighters.'],
  [['twin', 'witch', 'boneking'], 'Nhân đôi cả Phù Thủy lẫn Vua Xương: cả hai bản sao vẫn tiếp tục gọi quái.', 'Copy the Witch and the Bone King together: both copies keep calling monsters.'],
  [['giant', 'twin', 'rage'], 'Người khổng lồ thật đi trước đỡ đòn, bản sao theo sau đấm đèn, thêm Tù Và Xung Trận để đấm nhanh.', 'The real giant soaks the hits while his copy punches the lantern; the War Horn speeds both up.'],
  [['boneking', 'rage'], 'Tù Và Xung Trận cho Vua Xương và cả bầy xương chạy nhanh, đánh nhanh.', 'The War Horn speeds up the Bone King and his whole skeleton crowd.'],
  [['lair', 'slingtower'], 'Rồng Nhí bay và Ná Thủ bắn xa: hai nhà giữ được cả quân bay lẫn quân đất.', 'Flying Dragonlings plus long-range Slingers: two buildings that stop both ground and air.'],
  [['reinforce', 'workshop'], 'Hộ Vệ Đá đi tới đèn thì thả Quân Tiếp Viện ngay sau lưng nó.', 'When the Stone Guardian reaches a lantern, drop Reinforcements right behind it.'],
  [['workshop', 'crypt'], 'Hộ Vệ Đá đi trước hứng đòn của đèn, Lính Xương bu theo sau đánh.', 'The Stone Guardian takes the lantern fire while skeletons swarm in behind it.'],
  [['workshop', 'witch'], 'Hộ Vệ Đá làm khiên, Phù Thủy đứng sau bắn và gọi thêm xương.', 'The Guardian is the shield; the Witch shoots and raises more skeletons behind it.'],
  [['workshop', 'pump'], 'Giếng Năng Lượng giúp xây Xưởng Người Đá sớm và xây lại liên tục.', 'The Well pays for the Workshop early and again and again.'],
  [['witch', 'guard'], 'Khiên Binh đỡ đòn phía trước, Phù Thủy đứng sau bắn và gọi Lính Xương.', 'The Guard tanks in front while the Witch shoots and calls skeletons.'],
  [['crypt', 'nest', 'barracks'], 'Ba nhà đặt giữa sân: quái ra từ ba nguồn, đối thủ dọn không kịp.', 'Three buildings mid-field: monsters from three sources, faster than they can be cleared.'],
  [['pump', 'barracks'], 'Giếng nuôi năng lượng để xây Doanh Trại liên tục.', 'The Well pays for Barracks again and again.'],
  [['graves', 'rage'], 'Gọi Hồn lên đèn rồi thả Tù Và Xung Trận: cả bầy Lính Xương đánh nhanh hơn hẳn.', 'Raise the Dead on a lantern, then War Horn: the whole skeleton crowd hits much faster.'],
  [['graves', 'poison'], 'Đầm Độc diệt quân phòng thủ trong khi Lính Xương bò lên đánh đèn.', 'The Bog kills defenders while skeletons climb out onto the lantern.'],
  [['witch', 'drummer'], 'Tay Trống Trận làm Phù Thủy và mọi Lính Xương quanh nó nhanh hơn.', 'The drum speeds up the Witch and every skeleton around her.'],
  [['herder', 'drummer'], 'Tay Trống Trận cho bầy khủng long con chạy nhanh hơn, nhanh tới đèn.', 'The drum makes the baby raptor pack rush the lantern.'],
  [['hive', 'portal'], 'Hai nhà đẻ quái bay: chặn quân bay của địch và quấy đèn.', 'Two flying-monster buildings: stop enemy flyers and harass lanterns.'],
  [['witch', 'nest'], 'Lính Xương và khủng long con ra liên tục, làm đối thủ phải dùng phép.', 'Skeletons and raptors pour out nonstop, forcing them to burn spells.'],
  [['giant', 'potter'], 'Khổng Lồ Núi hứng đòn, Thợ Ném Hũ Dầu phía sau dọn bầy nhỏ.', 'The Giant tanks while the Oil Pot Thrower clears swarms behind him.'],
  [['giant', 'healer'], 'Thầy Thuốc đi sau hồi máu, Khổng Lồ Núi sống lâu tới tận đèn.', 'The Healer keeps the Giant alive all the way to the lantern.'],
  [['balloon', 'freeze'], 'Khinh Khí Cầu tới đèn thì đóng băng đèn và quân phòng thủ.', 'When the Balloon arrives, freeze the lantern and its defenders.'],
  [['magma', 'balloon'], 'Hỏa Thú hứng đạn, Khinh Khí Cầu núp sau phá đèn.', 'The Magma Beast soaks fire while the Balloon smashes the lantern.'],
  [['tornado', 'cart'], 'Lốc Xoáy gom quân lại, Xe Đại Pháo bắn một phát trúng cả đám.', 'Whirlwind bunches them, the Cart hits them all with one shot.'],
  [['tornado', 'potter'], 'Gom quân bằng Lốc Xoáy rồi Thợ Ném Hũ Dầu ném lan trúng hết.', 'Pull them together, then the Oil Pot Thrower splashes them all.'],
  [['warlord', 'bats'], 'Chiến Tướng hứng đòn, Bầy Dơi Hút Máu theo sau.', 'The Warlord tanks while the Vampire Bats feed behind him.'],
  [['ghost', 'barrel'], 'Hai lá rẻ đánh hai làn khác nhau, đối thủ phải chia quân.', 'Two cheap threats in different lanes split their defence.'],
  [['mole', 'poison'], 'Chuột Chũi đào tới đèn, Đầm Độc giết quân ra chặn.', 'The Mole digs in and the Bog kills whoever comes to stop it.'],
  [['catapult', 'wall'], 'Tường Cọc Gỗ giữ quân địch đứng trong tầm Máy Bắn Đá.', 'The Stake Wall holds enemies inside the Catapult\'s reach.'],
  [['trex', 'spring'], 'Suối Hồi Sinh giữ Khủng Long Bạo Chúa sống thêm vài đòn.', 'The Spring keeps the Tyrant Rex alive for a few more bites.'],
  [['lancer', 'rage'], 'Tù Và Xung Trận cho Kỵ Sĩ Cầm Thương lao xa hơn và đâm mạnh hơn.', 'The War Horn makes the Lance Knight charge sooner and hit harder.'],
  [['mother', 'rage'], 'Khủng Long Mẹ chết thì ba con ra, Tù Và Xung Trận cho cả bầy cắn nhanh.', 'When the Raptor Mother falls three raptors come out; The War Horn makes them all bite faster.'],
  [['trike', 'sapper'], 'Khủng Long Ba Sừng hứng đòn, Lính Đặt Mìn chạy theo nổ tung đèn.', 'The Triceratops tanks while the Sappers run in and blow the lantern.'],
  [['paladin', 'mage'], 'Hiệp Sĩ Giáp Bạc chịu đòn, Pháp Sư Băng làm chậm quân địch.', 'The Paladin holds, the Frost Mage slows everything he fights.'],
  [['elder', 'guard'], 'Khiên Binh giữ quân cận chiến lại, Rồng Cổ Đại phun lửa lan từ trên cao.', 'The Guard holds melee in place while the Ancient Dragon burns them from above.'],
  [['golem', 'shaman'], 'Người Đá Khổng Lồ hứng đòn, Pháp Sư Sấm giật dây chuyền dọn bầy.', 'The Stone Golem tanks while the Shaman chains through swarms.'],
  [['rider', 'cracker'], 'Pháo Tép dọn bầy nhỏ và làm choáng, Kỵ Sĩ vào thẳng đèn.', 'Firecracker clears and stuns small fry, the Rider goes straight in.'],
  [['forge', 'tornado'], 'Hút quân vào tầm Lò Lửa Thần, tia lửa càng bắn càng nóng.', 'Pull them into the Forge\'s beam, which gets hotter the longer it fires.'],
];
const IX = {
  vi: { kind: { unit: 'Quân', bld: 'Công trình', spell: 'Phép' }, cost: 'Năng lượng', hp: 'Máu', healL: 'Hồi máu', wardL: 'Khiên', fastL: 'Tăng tốc', fastT: 'Nhanh trong', stunL: 'Choáng', slowL: 'Làm chậm', bindL: 'Trói', litL: 'Soi sáng', rfL: 'Dội đòn trong', mcL: 'Điều khiển', rvL: 'Máu sống lại', fzL: 'Mạnh thêm', blindL: 'Bịt mắt đèn', twinL: 'Đòn bản sao', kidH: 'Máu lính', kidD: 'Đòn lính', auraL: 'Trống thúc', pumpL: '+1 năng lượng', nthL: 'Nổ % máu', copyL: 'Lá chép mạnh thêm', copyV: 'Cấp tối thiểu', ps: '{n} / giây', rngH: 'Tầm hỗ trợ', dps: 'Sát thương/s', dmg: 'Sát thương', hit: 'Tốc đánh', rng: 'Tầm đánh', spd: 'Tốc chạy', tgt: 'Đánh', life: 'Tồn tại', rad: 'Bán kính', n: 'Số lượng',
    melee: 'cận chiến', tiles: '{n} ô', sec: '{n} giây', each: 'mỗi con', slow: 'Chậm', mid: 'Vừa', fast: 'Nhanh', vfast: 'Rất nhanh',
    tGround: 'Quân dưới đất', tAll: 'Dưới đất và trên không', tBld: 'Chỉ đèn và công trình', none: 'Không đánh',
    tabA: 'Sức mạnh', tabB: 'Combo & bộ bài', abil: 'Chức năng', combos: 'Combo hợp', inDeck: 'Có trong bộ gợi ý', add: 'Thêm vào bộ bài', rem: 'Bỏ khỏi bộ bài', close: 'Đóng', full: 'Bộ bài đã đủ 10 lá, bỏ bớt một lá trước.',
    decks: '💡 Bộ bài gợi ý', decksH: 'Bộ bài gợi ý', decksSub: 'Chạm vào lá bài để xem chi tiết. Bấm "Dùng bộ này" là thay cả bộ.', use: 'Dùng bộ này', using: 'Đang dùng', avg: 'Trung bình {n} năng lượng', used: 'Đã đổi sang bộ “{n}”.',
    rar: ['', 'Thường', 'Hiếm', 'Sử thi', 'Huyền thoại'],
    a: { refl: 'Dội lại {p}% mỗi đòn trúng mình, cả đòn bắn xa', bar: 'Chặn hoàn toàn {n} đòn đầu tiên', lampD: 'Hồi cho đèn yếu nhất của bạn {p}% sát thương gây ra', slay: 'Đòn thứ {n} hạ gục ngay một quân. Trùm, đèn, công trình thì đau gấp 3', prow: 'Mỗi phép được đánh ra: thêm {p}% sát thương, hồi 15% máu, tối đa {n} lần', lays: 'Cứ {s} giây úp một bẫy hố: {d} sát thương, choáng ngắn', seals: 'Đánh đủ {n} lá khi tượng còn đứng: gọi ra {m}', seals1: 'Tượng vỡ sớm thì không gọi được', rfl: 'Quân, công trình và đèn của bạn dội lại {p}% đòn trong {s} giây', trapM: 'Địch ra đòn trong vùng thì bẫy bật, trúng cả đám', trapP: 'Chỉ bẫy quân to đi dưới đất, giữ chân {s} giây', trapN: 'Hủy một phép của địch, trả bạn tối đa {n} năng lượng', trapH: 'Địch không biết lá úp là bẫy gì. Mỗi loại tối đa 3 lá trên sân', recall: 'Sống lại với {p}% máu, đặt bên sân của bạn', recall1: 'Chưa có ai ngã xuống thì được trả lại năng lượng', mind: 'Điều khiển trong {s} giây rồi trả lại', mind1: 'Không bắt được trùm và công trình', fuse: 'Xương, cóc, quân gọi ra đều nhập được. Máu, khiên, sát thương cộng hết, thêm {p}%. Công trình tính lại thời gian tồn tại từ đầu', fuse2: 'Về quân trâu nhất; công trình thì về cái biết đánh trâu nhất. Đẻ quân, gọi quân cũng nhân lên', fuse1: 'Bản sao góp đủ máu như thật. Không có 2 quân hay 2 công trình thì trả lại năng lượng', voidP: 'Thêm {p}% máu tối đa của mỗi quân. Khiên vô dụng', void1: 'Quân của bạn đứng trong đó cũng dính', lit: 'Soi sáng {r} ô: khói và tàng hình không che được quân địch', lit1: 'Đèn của bạn ở trong vùng sáng không bị khói che', keen: 'Nhìn xuyên khói và tàng hình, đánh quân đang nấp đau gấp {m}', nab: 'Quân đang nấp bị cắn trúng: choáng {s} giây', paint: 'Ai trúng đòn bị soi sáng {s} giây, khói không che được nữa', swallow: 'Hút hết khói của địch trong {r} ô, mỗi lần: mạnh thêm {p}%, hồi {p}% máu', swallow1: 'Rồi phun khói đó vào đèn địch gần nhất: đèn ngừng bắn 4 giây', ignite: 'Châm nổ khói của địch trong {r} ô: {d} sát thương cho cả đám nấp bên trong', blow: 'Cứ {s} giây thổi văng quân địch trong {r} ô, {d} sát thương', bright: 'Tan khói, quân địch bị soi sáng {s} giây: khói mới cũng không che được', glare: 'Quân đang nấp chịu sát thương gấp {m}', sweep: 'Cuốn sạch khói trên đường đi, đẩy lùi cả quân bay', dry: 'Trong mưa không có khói, không ai nấp được', slowIn: 'Quân địch trong vùng đi và đánh chậm', steal: 'Khói của địch trong vùng thành khói của bạn, kéo dài {s} giây', swift: 'Thổi lùi quân địch; quân bạn chạy và đánh nhanh hơn {p}% trong {s} giây', arcs: 'Nổ thành sét: giật {n} mục tiêu, mỗi đứa choáng {s} giây', mend: 'Vỡ ra: hồi {n} máu cho quân mình trong {r} ô', tail: 'Cuối đường lăn: thả ra 1 × {m}', mix: 'Ra sân: {m}', rev: 'Đứng yên bắn càng lâu càng nhanh, tối đa nhanh gấp {n}', guard: 'Còn dưới {p}% máu: gọi {m} và hất văng quân địch (một lần)', once: 'Húc một cú là gỗ gãy, người vác nhảy xuống', pel: 'Bắn {n} viên tỏa quạt, tầm {r} ô. Đứng gần trúng nhiều viên hơn', dig: 'Còn dưới {p}% máu: để lại bom {d} sát thương, chui sang làn kia (một lần)', rune: 'Vẽ bùa cho {n} quân mình gần nhất: cứ đòn thứ 3 thêm {d} sát thương', runeB: 'Thêm {n} công trình biết bắn ở gần, bùa còn tới khi Khổng Lồ ngã', vines: 'Trói {n} quân địch nhiều máu nhất trong {s} giây', vines1: 'Quân bay bị kéo xuống đất. Trúng đèn chỉ còn 35% sát thương', bowl: 'Đá lăn {n} ô, xuyên qua mọi quân dưới đất', lasso: 'Quăng thòng lọng mỗi {e} giây: {d} sát thương, làm chậm {s} giây, trúng cả quân bay', line: 'Dàn hàng ngang khắp sân, cả hai làn đều có quân', feed: 'Cứ {s} giây: Dũng Sĩ Ngựa Sắt lớn thêm 1 bậc và hồi {n} máu, ở đâu cũng tới', feed1: 'Không có Dũng Sĩ: hồi {n} máu cho quân đang yếu nhất', smith: 'Cứ {e} giây rèn giáp: {n} máu cộng {p}% máu tối đa. Dũng Sĩ Ngựa Sắt được giáp dày gấp 1,6', smith1: 'Không đánh, luôn đi sau quân mình', banner: 'Quân địch gục trong {n} ô quanh Dũng Sĩ Ngựa Sắt: tính là Dũng Sĩ hạ, ai đánh cũng được', boomStun: 'Nổ băng: đóng băng quân, nhà và đèn {s} giây', axe: 'Rìu bay {n} ô rồi quay về, trúng mọi quân ở cả hai chiều', palm: 'Mở chưởng {s} giây: giảm {p}% sát thương, bật đạn ngược lại', palm1: 'Dùng lại sau {s} giây; đạn của đèn cũng bật lại', dash: 'Lướt qua từng quân trong {n} ô, mỗi nhát {d} sát thương, tối đa 10 quân', dash1: 'Lướt lại sau {s} giây', cloak: 'Còn dưới {p}% máu mà bị đánh: tàng hình {s} giây, bắn nhanh gấp {m}', cloak1: 'Dùng lại sau {s} giây', pool: 'Vũng độc: {n} máu/giây trong {s} giây, làm chậm', hole: 'Ẩn dưới đất khi không có địch: đòn đánh và phép đều không trúng', judge: '1 mục tiêu: {a}, 2 đến 4: {b}, đông hơn: {c} mỗi lần', judge1: 'Đánh đèn chỉ còn 12%', rollA: 'Trúng cả quân bay', fly: 'Bay thẳng {n} ô, chỉ gọi từ bên sân nhà', rise: 'Cứ {s} giây dựng núi: {d} sát thương, choáng {t} giây', rise1: 'Tảng đá ở lại 6 giây, chặn đường quân địch', wave: 'Phát thứ {n}: sóng {d} sát thương, cuốn lùi và làm chậm', steady: 'Trong vùng này quân mình không bị choáng, không bị hất văng', steadyW: 'Còn khiên thì không bị choáng, không bị hất văng', veil: 'Ra khỏi khói vẫn tàng hình thêm {s} giây, tới khi ra đòn', veil1: 'Đòn đầu tiên của quân cận chiến đau gấp {m} (trừ quân chỉ đánh đèn)', blind: 'Đèn địch trong khói ngừng bắn {s} giây', clear: 'Quạt tan khói của địch trong {r} ô, quân tàng hình ở gần đều lộ ra', clear1: 'Quân bị lộ mất luôn đòn đầu gấp đôi; đèn bị khói che bắn lại ngay', kbS: 'Vừa ra sân quạt bật lùi quân địch trong 3,5 ô, đánh phát nào thổi lùi phát đó. Con to lùi ít, trùm không lùi', veil2: 'Máy không thấy quân trong khói; đòn lan và phép vẫn trúng', hkS: 'Quân bị kéo choáng {s} giây; kéo được cả Hộ Pháp ra khỏi đèn', echo: 'Trong trận, lá này tự đổi thành lá bạn vừa đánh, có viền xanh', echo1: 'Chép được quân, nhà và phép. Lá chép lấy cấp của lá nào cao hơn, rồi máu và sát thương mạnh thêm {p}%', echo2: 'Đầu trận phải đánh một lá khác trước', shock: 'Ai đánh nó trong vòng {r} ô bị giật lại {d} sát thương và choáng {s} giây', multi: 'Đánh {n} mục tiêu khác nhau cùng lúc', combo: 'Cú thứ {n} liên tiếp đau gấp {m} và hất văng quân nhỏ', around: 'Đánh một vòng quanh mình', chStun: 'Cú húc làm choáng {s} giây', charm: 'Quân địch còn dưới {p}% máu trúng đòn thì đổi phe', swim: 'Bơi qua sông ở bất cứ đâu', frost: 'Khi vỡ: làm chậm quân địch xung quanh 2,5 giây', sh: 'Khiên {n} máu, đỡ trọn cú đánh làm vỡ khiên', ward: 'Khiên {n} máu, cộng {p}% máu tối đa của từng quân, công trình, đèn', theal: 'Hồi {n} máu/giây cho mọi con cóc trong {r} ô, cả Cóc Tía', fell: 'Quân mình chết ở đâu cũng hóa thành 1 con cóc, trừ cóc và bản sao', spread: 'Bùa lây trong {r} ô, kéo dài {s} giây. Cần Bà Đồng Cóc', king: 'Quân dính bùa chết trong {r} ô: hóa Cóc Tía Con, nó hồi {p}% máu', jar: 'Quân dính bùa chết ra {a} cóc, quân từ 5 năng lượng ra {b}. Cần Bà Đồng Cóc', jar1: 'Hai chum không cộng dồn, mỗi phe tối đa 20 con cóc', flute: 'Cóc tới gần trong {r} ô: khiên {n} máu, đánh đèn ×{m}', bldM: 'Công trình bị đau gấp {n}', gnd: 'Không trúng quân bay', nth: 'Cứ phát thứ {n} thì nổ: ai trong {r} ô mất {p}% máu tối đa', nth1: 'Đèn và trùm chỉ mất một phần tư số đó', two: 'Bắn {n} tên một lúc, ưu tiên hai con khác nhau', hop: 'Tên nảy thêm {n} lần trong {r} ô, mỗi lần yếu đi {p}%', pierce: 'Xuyên qua mọi quân địch trên đường dài {n} ô', haze: 'Bắn xuyên khói: ngắm trúng cả quân nấp trong Bom Khói', hazeM: 'Đánh được cả quân nấp trong Bom Khói', hook: 'Kéo quân địch cách tới {n} ô về sát mình', curse: 'Yểm bùa {s} giây: chết là biến thành cóc phe mình', reborn: 'Để lại trứng, {s} giây sau sống lại với 80% máu (một lần)', deathCast: 'Khi chết: để lại vùng hồng tăng tốc', grow: 'Mỗi lần hạ địch: +11% sức đánh, +8% máu và hồi máu, không giới hạn số lần', roll: 'Lăn thẳng {n} ô, chỉ đặt bên sân nhà', rollG: 'Không trúng quân bay', knock: 'Hất văng quân nhỏ ra xa', minR: 'Không bắn được quân đứng sát bên', chill: 'Ra sân: làm chậm mọi quân địch xung quanh', zapHit: 'Làm mục tiêu khựng {s} giây', dodge: 'Đang vồ thì không ai đánh trúng', air: 'Bay: quân cận chiến dưới đất không đánh được', splash: 'Đánh lan: trúng cả đám quanh mục tiêu', summon: 'Gọi quái: {n} × {m} mỗi {s} giây', spawn: 'Đẻ quái: {n} × {m} mỗi {s} giây', burst: 'Khi chết/sập: thả ra {n} × {m}', deathBoom: 'Khi chết: nổ gây {d} sát thương xung quanh', armor: 'Giáp: giảm {p}% mọi sát thương nhận vào', charge: 'Lao tới: chạy đủ xa thì tốc gấp đôi, đòn đầu ×2', leap: 'Nhảy bổ vào mục tiêu từ xa, đòn đầu mạnh hơn', drain: 'Hút máu mỗi lần cắn', drainP: 'Hút máu {p}% sát thương gây ra: xuyên trúng càng nhiều địch, hồi càng nhiều', chain: 'Tia sét giật lan sang {n} mục tiêu', ramp: 'Tia lửa càng bắn lâu càng mạnh', trail: 'Không đánh, luôn đi sau quân mình; hết quân thì giữ công trình hoặc đèn', bsh: 'Địch tới gần đèn hay công trình: che khiên {n} máu cộng {p}% máu tối đa trong {s} giây, cứ {e} giây một lần', heal: 'Mỗi giây hồi {n} máu cộng {p}% máu tối đa cho quân mình trong {r} ô; đèn và công trình được một nửa', aura: 'Trống: quân xung quanh nhanh hơn {p}%', slowHit: 'Đòn đánh làm chậm mục tiêu', ghost: 'Tàng hình khi không đánh: không ai nhắm được', any: 'Đào hầm: thả được ở bất cứ đâu, kể cả sau đèn địch', boom: 'Tự nổ khi tới mục tiêu', pump: '+1 năng lượng mỗi {s} giây', land: 'Rơi xuống gây {d} sát thương xung quanh', twMul: 'Đánh đèn yếu hơn (35%)', wall: 'Không đánh, chỉ chặn và hút quân địch', stun: 'Làm choáng {s} giây', slowT: 'Làm chậm {s} giây', hasteT: 'Quân mình và nhà đẻ quái trong vùng nhanh hơn {p}% trong {s} giây', twin: 'Nhân đôi mọi quân và nhà của mình trong vùng', twin1: 'Bản sao chịu được 3 đòn, sát thương như bản thật; mỗi cấp của thuốc thêm 2%', twin2: 'Nhà bản sao cũng đẻ quái, bắn, cho năng lượng như nhà thật; quái nó đẻ ra cũng là bản sao', healS: 'Hồi {n} máu cho quân mình trong vùng', zone: 'Trong {s} giây, Lính Xương liên tục chui lên', dps: 'Rút {n} máu/giây trong {s} giây, làm chậm', pull: 'Hút quân địch về giữa trong {s} giây', drop: 'Thả ra {n} × {m} ở bất cứ đâu', bolts: 'Đánh {n} mục tiêu trâu nhất trong vùng' } },
  en: { kind: { unit: 'Troop', bld: 'Building', spell: 'Spell' }, cost: 'Energy', hp: 'Health', healL: 'Healing', wardL: 'Shield', fastL: 'Speed-up', fastT: 'Fast for', stunL: 'Stun', slowL: 'Slow', bindL: 'Hold', litL: 'Lit up', rfL: 'Reflects for', mcL: 'Controlled', rvL: 'Health back', fzL: 'Bonus', blindL: 'Lantern blind', twinL: 'Copy damage', kidH: 'Troop health', kidD: 'Troop damage', auraL: 'Drum', pumpL: '+1 energy', nthL: 'Burst % health', copyL: 'Copy stronger by', copyV: 'Lowest level', ps: '{n} / sec', rngH: 'Reach', dps: 'Damage/sec', dmg: 'Damage', hit: 'Hit speed', rng: 'Range', spd: 'Speed', tgt: 'Targets', life: 'Lasts', rad: 'Radius', n: 'Count',
    melee: 'melee', tiles: '{n} tiles', sec: '{n} s', each: 'each', slow: 'Slow', mid: 'Medium', fast: 'Fast', vfast: 'Very fast',
    tGround: 'Ground troops', tAll: 'Ground and air', tBld: 'Lanterns and buildings only', none: 'Does not attack',
    tabA: 'Power', tabB: 'Combos & decks', abil: 'Abilities', combos: 'Good combos', inDeck: 'In suggested deck', add: 'Add to deck', rem: 'Remove from deck', close: 'Close', full: 'Your deck already has 10 cards; remove one first.',
    decks: '💡 Suggested decks', decksH: 'Suggested decks', decksSub: 'Tap a card for its details. "Use this deck" replaces your whole deck.', use: 'Use this deck', using: 'In use', avg: 'Average {n} energy', used: 'Switched to “{n}”.',
    rar: ['', 'Common', 'Rare', 'Epic', 'Legendary'],
    a: { refl: 'Throws back {p}% of every blow, from shooters too', bar: 'Blocks the first {n} blows completely', lampD: 'Heals your weakest lantern by {p}% of the damage dealt', slay: 'Blow number {n} kills a fighter outright. Bosses, lanterns and buildings take 3×', prow: 'Each spell cast: +{p}% damage and 15% health back, up to {n} times', lays: 'Every {s} s lays a snare: {d} damage and a short stun', seals: 'Play {n} cards while it stands to call the {m}', seals1: 'If the statue breaks first, nobody comes', rfl: 'Your fighters, buildings and lanterns throw back {p}% for {s} s', trapM: 'Springs when an enemy strikes in the circle, hits everybody there', trapP: 'Only catches big walkers, holds them {s} s', trapN: 'Calls off one enemy spell and gives you up to {n} energy', trapH: 'They cannot see which trap it is. At most 3 of a kind on the field', recall: 'Comes back with {p}% health on your side', recall1: 'If nobody has fallen, you get the energy back', mind: 'Yours for {s} s, then it goes back', mind1: 'Not for bosses or buildings', fuse: 'Skeletons, toads and summons join too. Health, shields and damage all add up, plus {p}%. A building starts its time over', fuse2: 'The toughest one stays; among buildings, the toughest that shoots. Huts and summoners send more', fuse1: 'A copy counts with full health. Without 2 fighters or 2 buildings: energy back', voidP: 'Plus {p}% of each fighter\'s full health. Shields do not help', void1: 'Your own fighters in there are hit too', lit: 'Lights up {r} tiles: neither smoke nor stealth hides an enemy there', lit1: 'Your lanterns in the light cannot be blinded by smoke', keen: 'Sees through smoke and stealth, and hits hidden enemies {m}× as hard', nab: 'A hidden enemy it bites is stunned for {s} s', paint: 'Whoever is hit stays lit up for {s} s: smoke cannot hide them', swallow: 'Breathes in enemy smoke within {r} tiles; each cloud makes him {p}% stronger and heals {p}%', swallow1: 'Then blows it over the nearest enemy lantern, which stops shooting for 4 s', ignite: 'Blows up enemy smoke within {r} tiles: {d} damage to everybody inside', blow: 'Every {s} s throws back enemies within {r} tiles, {d} damage', bright: 'Clears smoke and lights enemies up for {s} s: new smoke cannot hide them either', glare: 'Hidden enemies take {m}× the damage', sweep: 'Sweeps up all smoke on its way and pushes flyers back too', dry: 'No smoke and no hiding in the rain', slowIn: 'Enemies inside move and hit slowly', steal: 'Enemy smoke in the area becomes yours for another {s} s', swift: 'Blows enemies back; your fighters move and hit {p}% faster for {s} s', arcs: 'Bursts into lightning: {n} targets, each stunned for {s} s', mend: 'Bursts: friends within {r} tiles get {n} health back', tail: 'Where it stops: 1 × {m} jumps out', mix: 'Brings {m}', rev: 'Shoots faster the longer he stands still, up to {n}×', guard: 'Under {p}% health: calls the {m} and throws enemies back (once)', once: 'The log breaks on its first hit and the carriers jump down', pel: 'Fires {n} pellets in a fan, {r} tiles far. More of them hit from close by', dig: 'Under {p}% health: leaves a bomb ({d} damage) and tunnels to the other lane (once)', rune: 'Marks the {n} nearest friends: every 3rd blow does {d} extra damage', runeB: 'Also {n} shooting building nearby, which keeps the rune until he falls', vines: 'Holds the {n} enemies with the most health for {s} s', vines1: 'Flyers are pulled to the ground. Lanterns take only 35%', bowl: 'The boulder rolls {n} tiles through everybody on the ground', lasso: 'Throws a rope every {e} s: {d} damage, slows for {s} s, flyers too', line: 'Lines up across the whole field, some in each lane', feed: 'Every {s} s the Iron Horse Hero grows once and gets {n} health, wherever he is', feed1: 'With no Hero: {n} health for the friend who is hurt most', smith: 'Every {e} s hammers armour: {n} health plus {p}% of maximum. 1.6 times as thick for the Iron Horse Hero', smith1: 'Does not fight, always walks behind a friend', banner: 'Enemies that fall within {n} tiles of the Iron Horse Hero count for him, whoever beat them', boomStun: 'Bursts into ice: freezes fighters, buildings and lanterns for {s} s', axe: 'The axe flies {n} tiles and comes back, hitting everybody both ways', palm: 'Open palms for {s} s: takes {p}% less damage and sends shots back', palm1: 'Ready again after {s} s; lantern shots bounce too', dash: 'Dashes from enemy to enemy within {n} tiles, {d} damage each, 10 at most', dash1: 'Dashes again after {s} s', cloak: 'Hit while under {p}% health: invisible for {s} s and shoots {m}× as fast', cloak1: 'Ready again after {s} s', pool: 'Venom puddle: {n} health/s for {s} s and slows', hole: 'Underground while no enemy is near: blows and spells cannot hurt it', judge: '1 target: {a}, 2 to 4: {b}, more: {c} per strike', judge1: 'Only 12% against lanterns', rollA: 'Hits flyers too', fly: 'Flies {n} tiles straight ahead; call it on your side', rise: 'Raises peaks every {s} s: {d} damage and a {t} s stun', rise1: 'A rock stays for 6 s and blocks the way', wave: 'Throw number {n}: a wave for {d} damage that sweeps back and slows', steady: 'Friends inside can\'t be stunned or thrown back', steadyW: 'While the shield holds: no stun, no being thrown back', veil: 'Outside the smoke they stay hidden for {s} s more, until they strike', veil1: 'The first melee blow does {m}× damage (not from fighters that only attack lanterns)', blind: 'Enemy lanterns in the smoke stop shooting for {s} s', clear: 'Blows away enemy smoke within {r} tiles and reveals hidden enemies nearby', clear1: 'Revealed enemies lose their double first blow; a blinded lantern shoots again at once', kbS: 'Lands with a gale that throws back everybody within 3.5 tiles; every gust pushes again, flyers too. Giants move less, bosses not at all', veil2: 'The computer does not see who is inside; splash and spells still hit', hkS: 'Whoever is dragged is stunned for {s} s; even the Lantern Warden can be pulled away', echo: 'In battle it turns into the card you just played, with a blue frame', echo1: 'Copies fighters, buildings and spells. The copy takes the higher level of the two, then gets {p}% more health and damage', echo2: 'At the start you must play another card first', shock: 'Whoever hits it within {r} tiles takes {d} damage back and is stunned for {s} s', multi: 'Hits {n} different targets at once', combo: 'Punch number {n} does {m}× damage and throws light fighters', around: 'Hits all the way around itself', chStun: 'Its charge stuns for {s} s', charm: 'Enemies left under {p}% health change sides when hit', swim: 'Swims across the stream anywhere', frost: 'When it breaks: slows enemies around for 2.5 s', sh: 'A shield of {n} that takes the whole blow that breaks it', ward: 'A shield of {n} plus {p}% of the full health of each fighter, building or lantern', theal: 'Heals every toad within {r} tiles {n} a second, the Toad King too', fell: 'A friend who dies anywhere becomes 1 toad, except toads and copies', spread: 'The curse jumps {r} tiles and lasts {s} s. Needs the Toad Enchantress', king: 'Cursed enemies dying within {r} tiles become Purple Toads and heal him {p}%', jar: 'Cursed enemies leave {a} toads, {b} if they cost 5 or more. Needs the Toad Enchantress', jar1: 'Two jars do not add up; 20 toads a side at most', flute: 'Toads within {r} tiles: a shield of {n} and ×{m} damage to lanterns', bldM: '{n}× damage to buildings', gnd: 'Does not hit flyers', nth: 'Every {n}rd arrow bursts: everybody within {r} tiles loses {p}% of their full health', nth1: 'Lanterns and bosses lose only a quarter of that', two: 'Shoots {n} bolts at once, at two enemies if it can', hop: 'Bolts jump {n} times within {r} tiles, {p}% weaker each', pierce: 'Goes through every enemy in a {n}-tile line', haze: 'Shoots through smoke: can aim at enemies hidden by a Smoke Bomb', hazeM: 'Can hit enemies hidden by a Smoke Bomb', hook: 'Drags an enemy up to {n} tiles away to him', curse: 'Curses for {s} s: the dead become your toads', reborn: 'Leaves an egg and is reborn after {s} s with 80% health (once)', deathCast: 'On death: leaves a pink speed zone', grow: 'Each kill: +11% damage, +8% health and some healing, with no limit', roll: 'Rolls {n} tiles straight ahead; place it on your side', rollG: 'Does not hit flyers', knock: 'Throws light fighters back', minR: 'Cannot hit what stands right next to it', chill: 'On arrival: slows every enemy around', zapHit: 'Stuns what it hits for {s} s', dodge: 'Cannot be hurt while pouncing', air: 'Flies: ground melee cannot reach it', splash: 'Splash: hits the whole group around its target', summon: 'Summons {n} × {m} every {s} s', spawn: 'Spawns {n} × {m} every {s} s', burst: 'On death: releases {n} × {m}', deathBoom: 'On death: explodes for {d} damage around it', armor: 'Armour: takes {p}% less damage', charge: 'Charge: after a long run it doubles speed and its first hit', leap: 'Leaps onto targets from range; the first hit is stronger', drain: 'Heals itself with every bite', drainP: 'Drinks {p}% of the damage dealt: the more enemies pierced, the more health back', chain: 'Lightning chains to {n} targets', ramp: 'Its beam gets stronger the longer it fires', trail: 'Never fights, always walks behind your fighters; with none left she guards buildings or lanterns', bsh: 'When enemies come near your lanterns or buildings: a shield of {n} plus {p}% of full health for {s} s, once every {e} s', heal: 'Heals friends within {r} tiles {n} plus {p}% of their full health a second; lanterns and buildings get half', aura: 'Drum: nearby friends are {p}% faster', slowHit: 'Hits slow the target', ghost: 'Invisible while not attacking: nothing can aim at it', any: 'Digs: can be dropped anywhere, even behind enemy lanterns', boom: 'Blows itself up on its target', pump: '+1 energy every {s} s', land: 'Lands for {d} damage around it', twMul: 'Weaker against lanterns (35%)', wall: 'Does not fight: only blocks and pulls enemies', stun: 'Stuns for {s} s', slowT: 'Slows for {s} s', hasteT: 'Fighters and spawning buildings in the zone are {p}% faster for {s} s', twin: 'Copies every friendly fighter and building in the area', twin1: 'Copies take 3 hits and do full damage, +2% per level of this card', twin2: 'A copied building spawns, shoots or gives energy like the real one; whatever it spawns is a copy too', healS: 'Heals {n} to friends in the area', zone: 'For {s} s, skeletons keep climbing out', dps: 'Drains {n} health/s for {s} s and slows', pull: 'Pulls enemies to the middle for {s} s', drop: 'Drops {n} × {m} anywhere', bolts: 'Hits the {n} toughest targets in the area' } },
};
const I = (k, a) => fmt(k.split('.').reduce((o, p) => o && o[p], IX[LANG]) || k, a);
const nf = x => { const s = String(Math.round(x * 10) / 10); return LANG === 'vi' ? s.replace('.', ',') : s; };
const VIS = () => CK.filter(k => !CARDS[k].hide);
const statMax = {};
// how much the levels you bought add to a card's numbers; in a battle only the modes that count levels
const lvF = k => CARDS[k].of ? copyF(cardLv(CARDS[k].of), cardLv('copycat')) : plMul(cardLv(k)), nowF = k => V && V.md && GROW[V.md.m] ? lvF(k) : 1;
function cstat(k, f = 1) {
  const d = CARDS[k], n = d.n || 1, o = {};
  if (d.kind === 'spell') { if (d.dmg) o.dmg = Math.round(d.dmg * f); if (d.dps) o.dmg = Math.round(d.dps * durUp(d, ugf(f)) * f); if (d.judge) o.dmg = Math.round(d.judge[0] * f); return o; }
  o.hp = Math.round(d.hp * f) * n; if (d.dmg) o.dps = d.dmg * f / d.hit * n * (d.pel || 1) * (d.two || 1) * (d.ramp ? 3 : 1);
  if (d.rng) o.rng = d.rng; if (d.spd) o.spd = d.spd;
  return o;
}
for (const k of VIS()) { const s = cstat(k); for (const q in s) statMax[q] = Math.max(statMax[q] || 0, s[q]); }
function abilities(k, f = 1) {
  const d = CARDS[k], A = [], g = ugf(f), L = n => Math.round(n * f), a = (q, x) => A.push(I('a.' + q, x));
  if (d.refl) a('refl', { p: d.refl * 100 }); if (d.bar) a('bar', { n: d.bar }); if (d.lampD) a('lampD', { p: d.lampD * 100 }); if (d.slay) a('slay', { n: d.slay }); if (d.prow) a('prow', { p: d.prow * 100, n: d.prowN }); if (d.lays) a('lays', { s: d.lays, d: L(CARDS.snare.dmg) }); if (d.seals) { a('seals', { n: d.seals, m: CNm(d.sealed) }); a('seals1'); }
  if (d.rfl) a('rfl', { p: d.rfl * 100, s: nf(up5(d.rflT, g)) }); if (d.trap === 'mirror') a('trapM'); if (d.trap === 'pit') a('trapP', { s: nf(d.hold) }); if (d.trap === 'null') a('trapN', { n: d.back }); if (d.trap) a('trapH'); if (d.recall) { a('recall', { p: Math.round(Math.min(.9, up5(d.recall, g)) * 100) }); a('recall1'); } if (d.mind) { a('mind', { s: nf(up5(d.mind, g)) }); a('mind1'); } if (d.fuse) { a('fuse', { p: Math.round(up5(d.fuse, g) * 100) }); a('fuse2'); a('fuse1'); } if (d.voidP) { a('voidP', { p: d.voidP * 100 }); a('void1'); }
  if (d.lit) { a('lit', { r: nf(d.lit) }); a('lit1'); } if (d.keen) a('keen', { m: nf(d.keen) }); if (d.nab) a('nab', { s: nf(d.nab) }); if (d.paint || d.dawn) a('paint', { s: d.paint || d.dawn }); if (d.swallow) { a('swallow', { r: nf(d.swallow), p: Math.round(d.swP * 100) }); a('swallow1'); } if (d.ignite) a('ignite', { r: d.ignite, d: L(d.igD) }); if (d.blow) a('blow', { s: d.blow, r: d.blowR, d: L(d.blowD) });
  if (d.bright) a('bright', { s: nf(up5(d.bright, g)) }); if (d.glare) a('glare', { m: nf(d.glare) }); if (d.sweep) a('sweep'); if (d.dry) { a('dry'); a('slowIn'); } if (d.steal) { a('steal', { s: nf(durUp(CARDS.smoke, g)) }); a('swift', { s: nf(up5(d.swift, g)), p: Math.round(faster(HS, g) * 100) }); }
  if (d.arcs) a('arcs', { n: d.arcs, s: nf(d.zap) }); if (d.mend) a('mend', { n: L(d.mend), r: nf(d.mendR) }); if (d.mix && k !== 'bonearmy') a('mix', { m: d.mix.map(q => q[1] + ' × ' + CNm(q[0])).join(', ') }); if (d.rev) a('rev', { n: nf(1 / (1 - d.rev * d.revN)) }); if (d.guard) a('guard', { p: Math.round(d.guardAt * 100), m: CNm(d.guard) }); if (d.once) a('once');
  if (d.pel) a('pel', { n: d.pel, r: nf(d.pelR) }); if (d.dig) a('dig', { p: Math.round(d.dig * 100), d: L(CARDS.digbomb.dmg) }); if (d.rune) { a('rune', { n: d.rune, d: L(d.runeD) }); a('runeB', { n: d.runeB }); } if (d.vines) { a('vines', { n: d.vines, s: nf(up5(d.bind, g)) }); a('vines1'); } if (d.bowl) a('bowl', { n: d.bowl }); if (d.lasso) a('lasso', { e: nf(d.lasE), d: L(d.lasD), s: nf(d.lasS) }); if (d.line) a('line');
  if (d.feed) { a('feed', { s: d.feed, n: L(d.feedH) }); a('feed1', { n: L(d.feedH) }); } if (d.smith) { a('smith', { e: d.smithE, n: L(d.smith), p: Math.round(d.smithP * 100) }); a('smith1'); a('steadyW'); } if (d.banner) a('banner', { n: d.banner });
  if (d.boomStun) a('boomStun', { s: nf(d.boomStun) }); if (d.axe) a('axe', { n: nf(d.axe) }); if (d.palm) { a('palm', { s: nf(d.palm), p: Math.round((1 - d.palmC) * 100) }); a('palm1', { s: d.palmE }); } if (d.dash) { a('dash', { n: nf(d.dash), d: L(d.dmg * d.dashM) }); a('dash1', { s: d.dashE }); }
  if (d.cloak) { a('cloak', { p: Math.round(d.cloak * 100), s: nf(d.ckT), m: nf(d.ckM) }); a('cloak1', { s: d.ckE }); } if (d.pool) a('pool', { n: L(CARDS[d.pool].dps), s: nf(CARDS[d.pool].dur) }); if (d.hole) a('hole'); if (d.judge) { a('judge', { a: L(d.judge[0]), b: L(d.judge[1]), c: L(d.judge[2]) }); a('judge1'); } if (d.rise) { a('rise', { s: d.rise, d: L(d.riseD), t: nf(d.riseS) }); a('rise1'); } if (d.wave) a('wave', { n: d.wave, d: L(CARDS.surge.dmg) });
  if (d.shock) a('shock', { r: d.shR, d: L(d.shock), s: nf(d.shS) }); if (d.multi) a('multi', { n: d.multi }); if (d.combo) a('combo', { n: d.combo, m: d.cbM }); if (d.charm) a('charm', { p: d.charm * 100 }); if (d.swim) a('swim'); if (d.sh) a('sh', { n: L(d.sh) }); if (d.ward) a('ward', { n: L(d.ward), p: d.wardP * 100 }); if (d.steady) a(d.ward ? 'steadyW' : 'steady'); if (d.veil) { a('veil', { s: nf(up5(d.veil, g)) }); a('veil1', { m: d.veilM }); a('blind', { s: nf(up5(d.blind, g)) }); a('veil2'); } if (d.clear) { a('clear', { r: d.clear }); a('clear1'); a('kbS'); } if (d.theal) { a('theal', { n: L(d.theal), r: d.thealR }); a('fell'); } if (d.spread) a('spread', { r: d.spread, s: d.spreadT }); if (d.king) a('king', { r: nf(d.king), p: Math.round(d.kingH * 100) }); if (d.jar) { a('jar', { a: d.jar[0], b: d.jar[1] }); a('jar1'); } if (d.flute) a('flute', { r: d.flute, n: L(d.fluteSh), m: nf(d.fluteM) }); if (d.bldM) a('bldM', { n: nf(d.bldM) }); if (d.gnd) a('gnd'); if (d.chStun) a('chStun', { s: nf(d.chStun) }); if (d.frost) a('frost');
  if (d.air) a('air'); if (d.around) a('around'); else if (d.splash) a('splash'); if (d.armor) a('armor', { p: d.armor * 100 }); if (d.charge) a('charge'); if (d.leap) a('leap'); if (d.dodge) a('dodge'); if (d.chill) a('chill'); if (d.zap) a('zapHit', { s: nf(d.zap) }); if (d.kb) a('knock'); if (d.minR) a('minR'); if (d.land) a('land', { d: L(d.land) });
  if (d.drain) d.pierce ? a('drainP', { p: Math.round(d.drain * 100) }) : a('drain'); if (d.chain) a('chain', { n: d.chain }); if (d.ramp) a('ramp'); if (d.heal && d.kind !== 'spell') { a('heal', { n: L(d.heal), p: d.healP * 100, r: nf(d.hr) }); if (d.bsh) a('bsh', { n: L(d.bsh), p: d.bshP * 100, s: d.bshT, e: d.bshE }); if (d.trail) a('trail'); } if (d.aura) a('aura', { p: Math.round(faster(HS, g) * 100) }); if (d.slow) a('slowHit');
  if (d.ghost) a('ghost'); if (d.any) a('any'); if (d.boom) a('boom'); if (d.twMul) a('twMul'); if (d.pump) a('pump', { s: nf(pumpT(d, g)) });
  if (d.summon) a('summon', { n: d.sN, m: CNm(d.summon), s: nf(d.sEvery) });
  if (d.spawn) a('spawn', { n: d.sn || CARDS[d.spawn].n || 1, m: CNm(d.spawn), s: nf(d.every) });
  if (d.nth) { a('nth', { n: d.nth, r: nf(d.nthR), p: nf(up5(d.nthP, g) * 100) }); a('nth1'); } if (d.two) a('two', { n: d.two }); if (d.hop) a('hop', { n: d.hop, r: nf(d.hopR), p: Math.round((1 - d.hopM) * 100) }); if (d.pierce) a('pierce', { n: d.pierce }); if (d.haze) a(d.rng > 2 ? 'haze' : 'hazeM'); if (d.hook) { a('hook', { n: nf(d.hook) }); a('hkS', { s: nf(d.hkS) }); } if (d.curse) a('curse', { s: d.curse }); if (d.grow) a('grow'); if (d.deathCast) a('deathCast'); if (d.roll) { a(d.rollAir ? 'fly' : 'roll', { n: nf(Math.round(d.roll * d.dur)) }); a(d.rollAir ? 'rollA' : 'rollG'); } if (d.tail) a('tail', { m: CNm(d.tail) });
  if (d.onDeath === 'egg') a('reborn', { s: nf(CARDS.egg.hatch) });
  else if (d.onDeath || (d.burst && d.spawn)) a('burst', { n: d.burst, m: CNm(d.onDeath || d.spawn) });
  if (d.deathBoom) a('deathBoom', { d: L(d.deathBoom) });
  if (d.kind === 'bld' && !d.dmg && !d.spawn && !d.pump && !d.feed && !d.blow && !d.seals) a('wall');
  if (d.bolts) a('bolts', { n: d.bolts }); if (d.stun) a('stun', { s: nf(up5(d.stun, g)) }); if (d.slowT) a('slowT', { s: nf(up5(d.slowT, g)) }); if (d.hasteT) a('hasteT', { s: nf(durUp(d, g)), p: Math.round(faster(HZ, g) * 100) });
  if (d.heal && d.kind === 'spell') a('healS', { n: L(d.heal) }); if (d.zone) a('zone', { s: nf(d.dur) }); if (d.dps) a('dps', { n: L(d.dps), s: nf(durUp(d, g)) }); if (d.pull) a('pull', { s: nf(durUp(d, g)) });
  if (d.twin) { a('twin'); a('twin1'); a('twin2'); } if (d.echo) { a('echo'); a('echo1', { p: nf((copyM(f) - 1) * 100) }); a('echo2'); }
  if (d.drop) a('drop', { n: d.dn, m: CNm(d.drop) });
  return A;
}
const n2 = x => { const s = String(Math.round(x * 100) / 100); return LANG === 'vi' ? s.replace('.', ',') : s; };
// every number of a card: [label, value, bar, bar value, does a level raise it, the bare number for the "next level" line]
function statList(k, f = 1) {    // the bars compare cards at the same level, the numbers are what this one has now
  const d = CARDS[k], s = cstat(k, f), s1 = cstat(k), n = d.n || 1, R = [], g = ugf(f), row = (...a) => R.push(a), secs = (lab, x) => row(I(lab), I('sec', { n: nf(x) }), '', 0, 1, n2(x)), pct = (lab, x) => row(I(lab), '+' + Math.round(x * 100) + '%', '', 0, 1, nf(x * 100) + '%');
  const kids = () => { const q = CARDS[d.drop || d.zone || d.spawn || d.summon || d.sealed]; if (!q) return; const h = Math.round(q.hp * f), m = Math.round((q.dmg || 0) * f); row(I('kidH'), String(h), '', 0, 1, h); if (m) row(I('kidD'), String(m), '', 0, 1, m); };
  if (d.echo) { const q = (copyM(f) - 1) * 100, lv = Math.round((f - 1) / LVUP) + 1; row(I('copyL'), '+' + nf(q) + '%', '', 0, 1, nf(q) + '%'); row(I('copyV'), String(lv), '', 0, 1, lv); return R; }
  if (d.kind === 'spell') {
    if (s.dmg) row(I('dmg'), String(s.dmg), 'dmg', s1.dmg, 1, s.dmg); if (d.heal) row(I('healL'), String(Math.round(d.heal * f)), '', 0, 1, Math.round(d.heal * f)); if (d.ward) row(I('wardL'), String(Math.round(d.ward * f)), '', 0, 1, Math.round(d.ward * f));
    if (d.hasteT) pct('fastL', faster(HZ, g)); if (d.swift) { pct('fastL', faster(HS, g)); secs('fastT', up5(d.swift, g)); } if (d.stun) secs('stunL', up5(d.stun, g)); if (d.slowT) secs('slowL', up5(d.slowT, g)); if (d.bind) secs('bindL', up5(d.bind, g)); if (d.bright) secs('litL', up5(d.bright, g)); if (d.rfl) secs('rfL', up5(d.rflT, g)); if (d.mind) secs('mcL', up5(d.mind, g)); if (d.recall) { const q = Math.min(.9, up5(d.recall, g)) * 100; row(I('rvL'), nf(q) + '%', '', 0, 1, n2(q) + '%'); } if (d.fuse) pct('fzL', up5(d.fuse, g)); if (d.blind) secs('blindL', up5(d.blind, g));
    if (d.twin) { const q = 100 + 20 * (f - 1); row(I('twinL'), Math.round(q) + '%', '', 0, 1, nf(q) + '%'); } kids();
    row(I('rad'), I('tiles', { n: nf(d.rad) }));
    if (d.dur && !d.roll) { const D = durUp(d, g); if (d.hasteT || d.veil || d.pull || d.trap === 'null') secs('life', D); else row(I('life'), I('sec', { n: nf(D) })); }
    return R;
  }
  if (n > 1) row(I('n'), '× ' + n);
  row(I('hp'), Math.round(d.hp * f) + (n > 1 ? ' ' + I('each') : ''), 'hp', s1.hp, 1, Math.round(d.hp * f));
  if (d.dmg) { row(I('dmg'), Math.round(d.dmg * f) + (n > 1 ? ' ' + I('each') : ''), '', 0, 1, Math.round(d.dmg * f)); row(I('dps'), nf(s.dps >= 1000 ? Math.round(s.dps) : s.dps), 'dps', s1.dps, 1); row(I('hit'), I('sec', { n: nf(d.hit) })); row(I('rng'), d.rng < 1.3 ? I('melee') : I('tiles', { n: nf(d.rng) }), 'rng', d.rng); }
  if (d.heal && !d.dmg) { row(I('healL'), I('ps', { n: Math.round(d.heal * f) }), '', 0, 1, Math.round(d.heal * f)); row(I('rngH'), I('tiles', { n: nf(d.hr) }), 'rng', d.hr); }
  if (d.smith) row(I('wardL'), String(Math.round(d.smith * f)), '', 0, 1, Math.round(d.smith * f)); if (d.blow) row(I('dmg'), String(Math.round(d.blowD * f)), '', 0, 1, Math.round(d.blowD * f));
  if (d.aura) pct('auraL', faster(HS, g)); if (d.nth) { const q = up5(d.nthP, g) * 100; row(I('nthL'), nf(q) + '%', '', 0, 1, n2(q) + '%'); } if (d.pump) secs('pumpL', pumpT(d, g)); kids();
  if (d.spd) row(I('spd'), d.spd < .8 ? I('slow') : d.spd < 1.2 ? I('mid') : d.spd < 1.7 ? I('fast') : I('vfast'), 'spd', d.spd);
  row(I('tgt'), !d.dmg ? I('none') : d.bt ? I('tBld') : d.hitsAir ? I('tAll') : I('tGround'));
  if (d.life) row(I('life'), I('sec', { n: d.life }));
  return R;
}
function statRows(k, f = 1) {
  const bar = (q, v) => statMax[q] ? `<i class="bar"><i style="width:${Math.max(6, Math.min(100, v / statMax[q] * 100)).toFixed(0)}%"></i></i>` : '';
  return statList(k, f).map(([lab, val, q, v, up]) => `<div class="sr${up && f > 1 ? ' up' : ''}"><span>${esc(lab)}</span><b>${esc(val)}</b>${q ? bar(q, v) : ''}</div>`).join('');
}
// what the next level of a card brings, old number and new
function nextUp(k) {
  const lv = cardLv(k); if (lv >= lvCap()) return ''; const a = statList(k, plMul(lv)), b = statList(k, plMul(lv + 1));
  return a.map((x, i) => x[5] != null && x[5] !== b[i][5] ? x[0] + ' ' + x[5] + ' → ' + b[i][5] : '').filter(Boolean).slice(0, 4).join(' · ');
}
const mini = (k, cls = '') => `<button type="button" class="mc ${CARDS[k].kind} r${rarOf(k)} ${cls}" data-k="${k}" title="${esc(CNm(k))}"><img alt="" src="${portrait(k, 0)}"><b>${costL(k)}</b></button>`;
const popBox = () => $('#pop .pbox');
function openPop(html, cls = '') { const p = $('#pop'); popBox().className = 'pbox ' + cls; popBox().innerHTML = html; p.hidden = false; popBox().scrollTop = 0; }
function closePop() { $('#pop').hidden = true; }
// one phone screen, no scrolling: numbers and abilities on the first tab, combos and decks on the second
function cardPop(k) {
  if ($('#pop').hidden || cardPop.k !== k) sCard(k); cardPop.k = k;
  const d = CARDS[k], inD = myDeck.includes(k), cb = COMBOS.filter(c => c[0].includes(k)).slice(0, 3), dk = DECKS.filter(x => x.k.includes(k)).slice(0, 4), f = lvF(k), ab = abilities(k, f);
  const comboHtml = cb.map(c => `<div class="combo"><div class="cr">${c[0].map(x => mini(x, x === k ? 'me' : '')).join('<span>+</span>')}</div><p>${esc(LANG === 'vi' ? c[1] : c[2])}</p></div>`).join('');
  const deckHtml = dk.length ? `<h4>${esc(I('inDeck'))}</h4><div class="dl">${dk.map(x => `<button type="button" class="chip" data-deck="${x.id}">${esc(x[LANG][0])}</button>`).join('')}</div>` : '';
  const two = !!(comboHtml || deckHtml);
  openPop(`<div class="ph ${d.kind} r${rarOf(k)}"><img alt="" src="${portrait(k, 0)}"><div><h3>${esc(CNm(k))}</h3><p class="pk"><span class="cost">${costL(k)}</span> ${esc(I('kind.' + d.kind))} <em class="rar r${rarOf(k)}">${esc(IX[LANG].rar[rarOf(k)])}</em></p></div><button type="button" class="px" id="popClose" aria-label="${esc(I('close'))}">✕</button></div>
    ${two ? `<div class="ptabs" role="tablist"><button type="button" role="tab" data-tab="0" aria-selected="true">${esc(I('tabA'))}</button><button type="button" role="tab" data-tab="1" aria-selected="false">${esc(I('tabB'))}</button></div>` : ''}
    <div class="pbody"><section><p class="pd">${esc((CN[LANG][baseOf(k)] || CN.en[baseOf(k)])[1])}</p><div class="stats">${statRows(k, f)}</div>${ab.length ? `<ul class="ab">${ab.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</section>${two ? `<section hidden>${comboHtml}${deckHtml}</section>` : ''}</div>
    ${lvBlock(k)}
    <p class="pmsg" id="popMsg"></p>
    <button type="button" class="btn ${inD ? 'ghost' : 'big'} ptog" id="popToggle">${esc(inD ? I('rem') : myDeck.length < DMAX ? I('add') : U('swapIn'))}</button>`, 'sheet');
  const tb = [...popBox().querySelectorAll('[data-tab]')], sec = popBox().querySelectorAll('.pbody section');
  tb.forEach((b, i) => b.onclick = () => { tb.forEach((x, n) => x.setAttribute('aria-selected', n === i)); sec.forEach((x, n) => x.hidden = n !== i); popBox().querySelector('.pbody').scrollTop = 0; });
  wirePop(); wireLv(k); const im = popBox().querySelector('.ph img'); im.onclick = () => sCard(k);
  $('#popToggle').onclick = () => {
    if (myDeck.includes(k)) myDeck = myDeck.filter(x => x !== k);
    else if (myDeck.length < DMAX) myDeck.push(k);
    else return startSwap(k);
    saveDeck(); closePop();
  };
}
function decksPop(focus) {
  openPop(`<h3 class="dh">${esc(I('decksH'))}</h3><p class="pd">${esc(I('decksSub'))}</p>` + DECKS.map(x => {
    const avg = avgC(x.k), cur = x.k.every(k => myDeck.includes(k)) && myDeck.length === x.k.length;
    return `<div class="sdk" id="dk-${x.id}"><h4>${esc(x[LANG][0])} <small>${esc(I('avg', { n: nf(avg) }))}</small></h4><div class="sg">${x.k.map(k => mini(k)).join('')}</div><p>${esc(x[LANG][1])}</p><button type="button" class="btn ${cur ? 'ghost' : 'big'} sm" data-use="${x.id}">${esc(I(cur ? 'using' : 'use'))}</button></div>`;
  }).join('') + `<div class="btns"><button type="button" class="btn ghost" id="popClose">${esc(I('close'))}</button></div>`);
  wirePop();
  popBox().querySelectorAll('[data-use]').forEach(b => b.onclick = () => { const x = DECKS.find(q => q.id === b.dataset.use); myDeck = x.k.slice(); saveDeck(); closePop(); lobbyMsg('deckUsed', false, { n: x[LANG][0] }); });
  if (focus) { const el = $('#dk-' + focus); if (el) { el.classList.add('hl'); popBox().scrollTop = el.offsetTop - 12; } }
}
function wirePop() {
  const c = $('#popClose'); if (c) c.onclick = closePop;
  popBox().querySelectorAll('.mc').forEach(b => b.onclick = () => cardPop(b.dataset.k));
  popBox().querySelectorAll('[data-deck]').forEach(b => b.onclick = () => decksPop(b.dataset.deck));
}
$('#pop').addEventListener('click', e => { if (e.target.id === 'pop') closePop(); });
function saveDeck() {
  DSL.d[DSL.i] = myDeck.slice(); try { localStorage.setItem('ll-deck', JSON.stringify(myDeck)); localStorage.setItem('ll-decks', JSON.stringify(DSL)); } catch (e) {}
  if (myDeck.length >= DMIN && lobbyKey === 'deckNeed') lobbyMsg(null);
  buildDeck(); syncRoom();
}
// the lobby's two areas: the ten cards you fight with on top, every other card below it
let swapK = null, colF = 'all', colS = 0, colQ = '';
// names are matched without accents and in both languages: "phao" finds Pháo, "dragon" finds Rồng
const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const findAt = (k, q) => { let b = 9; for (const l of [LANG, LANG === 'vi' ? 'en' : 'vi']) { const n = ' ' + plain((CN[l][k] || CN.en[k])[0]), i = n.indexOf(' ' + q), v = (i === 0 ? 0 : i > 0 ? 1 : n.includes(q) ? 2 : 9) + (l === LANG ? 0 : 3); b = Math.min(b, v); } return b; };
const CFIL = ['all', 'unit', 'bld', 'spell', 'r4'], CSORT = ['sCost', 'sRar', 'sLv'];
const cardBtn = (k, cls = '') => `<button type="button" class="dc ${CARDS[k].kind} r${rarOf(k)} ${cls}" data-k="${k}" title="${esc(CNm(k))}" aria-label="${esc(CNm(k))}, ${costL(k)}"><img alt="" src="${portrait(k, 0)}"><b>${costL(k)}</b>${PROG.mode !== 'quick' && cardLv(k) > 1 ? `<s class="lv">${cardLv(k)}</s>` : ''}</button>`;
function buildDeck() {
  const n = myDeck.length, avg = avgC(myDeck), box = $('#bslots');
  if (swapK && (n < DMAX || myDeck.includes(swapK))) swapK = null;
  $('#bdeck').classList.toggle('swap', !!swapK); $('#deckN').textContent = n + '/' + DMAX; $('#deckN').className = n >= DMIN ? 'ok' : 'low';
  $('#dslots').innerHTML = [0, 1, 2].map(i => `<button type="button" data-i="${i}" aria-pressed="${i === DSL.i}" aria-label="${esc(U('deckSlot', { n: i + 1 }))}">${i + 1}</button>`).join('');
  $('#dslots').querySelectorAll('button').forEach(b => b.onclick = () => { const i = +b.dataset.i; if (i === DSL.i) return; DSL.d[DSL.i] = myDeck.slice(); DSL.i = i; myDeck = (DSL.d[i] || myDeck).slice(); swapK = null; saveDeck(); });
  box.innerHTML = myDeck.map(k => `<div class="bs">${cardBtn(k)}<small>${esc(CNm(k))}</small></div>`).join('') + `<div class="bs"><span class="dempty" aria-hidden="true">+</span><small>${esc(U('slotE'))}</small></div>`.repeat(DMAX - n);
  box.querySelectorAll('.dc').forEach((b, i) => b.onclick = () => {
    if (!swapK) return cardPop(b.dataset.k);
    myDeck[i] = swapK; swapK = null; saveDeck(); tone(660, .1, 'triangle', .06); tone(990, .14, 'triangle', .05, 1, .07);
  });
  const sw = $('#swapBar'); sw.hidden = !swapK;
  if (swapK) { sw.innerHTML = `${mini(swapK)}<span>${esc(U('swapT', { n: CNm(swapK) }))}</span><button type="button" class="btn sm ghost" id="swapNo">${esc(U('swapNo'))}</button>`; $('#swapNo').onclick = () => { swapK = null; buildDeck(); }; }
  $('#cinfo').innerHTML = `<span class="avg">${n ? esc(I('avg', { n: nf(avg) })) : ''}</span><button type="button" class="btn sm" id="decksBtn">${esc(I('decks'))}</button>`;
  $('#decksBtn').onclick = () => decksPop();
  // the collection
  const key = k => colS === 1 ? -rarOf(k) * 100 + CARDS[k].c : colS === 2 ? -cardLv(k) * 100 + CARDS[k].c : CARDS[k].c * 10 + ({ unit: 0, bld: 1, spell: 2 })[CARDS[k].kind];
  const q = plain(colQ), hit = {}; if (q) { for (const k of VIS()) hit[k] = findAt(k, q); const w = colQ.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' '), ex = plain(w) === w ? [] : VIS().filter(k => CNm(k).normalize('NFC').toLowerCase().includes(w)); if (ex.length) for (const k of VIS()) if (!ex.includes(k)) hit[k] = 9; }    // typed with accents: only those very letters
  const rest = VIS().filter(k => q ? hit[k] < 9 : !myDeck.includes(k)), show = rest.filter(k => colF === 'all' || (colF === 'r4' ? rarOf(k) === 4 : CARDS[k].kind === colF)).sort((a, b) => (q ? hit[a] - hit[b] : 0) || key(a) - key(b));
  $('#collN').textContent = q ? U('findN', { n: show.length }) : U('collN', { n: VIS().length }); const fi = $('#find'); fi.placeholder = U('findL'); fi.setAttribute('aria-label', U('findL')); $('#findX').hidden = !colQ; $('#findX').setAttribute('aria-label', U('findX'));
  $('#cfil').innerHTML = CFIL.map(f => `<button type="button" data-f="${f}" class="${f}" aria-pressed="${f === colF}">${esc(f === 'all' ? U('fAll') : f === 'r4' ? IX[LANG].rar[4] : I('kind.' + f))}</button>`).join('');
  $('#cfil').querySelectorAll('button').forEach(b => b.onclick = () => { colF = b.dataset.f; buildDeck(); });
  $('#sortBtn').textContent = '⇅ ' + U(CSORT[colS]); $('#sortBtn').onclick = () => { colS = (colS + 1) % (PROG.mode === 'quick' ? 2 : 3); buildDeck(); };
  $('#deck').classList.toggle('finding', !!q);
  $('#deck').innerHTML = show.map(k => q ? `<div class="bs">${cardBtn(k, myDeck.includes(k) ? 'in' : '')}<small>${esc(CNm(k))}</small>${myDeck.includes(k) ? `<i class="vh">${esc(U('inDeck'))}</i>` : ''}</div>` : cardBtn(k)).join('') || `<p class="none">${esc(U('find0'))}</p>`; $('#deck').querySelectorAll('.dc').forEach(b => b.onclick = () => cardPop(b.dataset.k));
}
$('#find').addEventListener('input', e => { if (!colQ) colF = 'all'; colQ = e.target.value; buildDeck(); });
$('#find').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); else if (e.key === 'Escape') $('#findX').click(); });
$('#findX').addEventListener('click', () => { colQ = $('#find').value = ''; buildDeck(); $('#find').focus(); });
// the deck is full: pick which of its cards makes room
function startSwap(k) { swapK = k; closePop(); buildDeck(); $('#bdeck').scrollIntoView({ block: 'center', behavior: CALM ? 'auto' : 'smooth' }); }

/* ------------------------------------------------------------------ the mode picker, the stage map and card levels */
const gcfg = () => ({ m: PROG.mode, st: PROG.stage });
const me0 = () => ({ n: myName, deck: myDeck, g: GID, lv: PROG.lv, role: PROG.role, base: PROG.base });
const CHAP = 10; let mapR = null;    // the region the map shows
function buildMode() {
  const seg = $('#mode'); seg.innerHTML = MODES.map(m => `<button type="button" data-m="${m}" class="${m === PROG.mode ? 'sel' : ''}">${esc(U('m_' + m))}</button>`).join('');
  seg.querySelectorAll('button').forEach(b => b.onclick = () => { PROG.mode = b.dataset.m; saveProg(); buildMode(); buildDeck(); });
  $('#diffBox').hidden = PROG.mode !== 'quick';
  const box = $('#modeBox'), gold = `<div class="goldrow"><p class="gold">${esc(U('goldL', { g: fmtG(PROG.gold) }))}</p><button type="button" class="giftbtn" id="giftOpen">🎁 ${esc(U('giftH'))}</button></div>`, earn = `<details class="earn"><summary>${esc(U('earnH'))}</summary><ul>${TX[LANG].earn.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>`;
  const wire = () => { $('#giftOpen').onclick = () => giftPop(); };
  if (PROG.mode === 'quick') { box.innerHTML = gold + earn; wire(); return; }
  let h = gold + baseBlock() + `<label>${esc(U('roleL'))}</label><button type="button" class="rolebtn" id="roleOpen"><span class="ri" aria-hidden="true">${ROICO[PROG.role]}</span><span class="rt"><b>${esc(U('r_' + PROG.role))}</b><small>${esc(U('rd_' + PROG.role))}</small></span><em>${esc(U('roleCh'))}</em></button>`;
  if (PROG.mode === 'camp') {
    const NR = REGIONS.length, rs = r => [0, 1, 2, 3, 4, 5].reduce((n, j) => n + (PROG.stars[r * 6 + j] | 0), 0); if (mapR == null || mapR >= NR) mapR = Math.floor(PROG.stage / 6);
    const r = mapR, R = REGIONS[r], st = stageOf(PROG.stage), sc = secOf(r), [lo, hi] = SECS[sc], chOf = n => Math.floor((n - lo) / CHAP), won = q => { const [a, b] = SECS[q]; let n = 0; for (let i = a * 6; i < b * 6; i++) if ((PROG.stars[i] | 0) > 0) n++; return n ? n + '/' + (b - a) * 6 : esc(U('newT')); };
    h += `<div class="mtabs" role="tablist">${[['tabCamp', ''], ['tabTrial', '🎪 '], ['tabParty', '🎉 ']].map(([k, e], q) => `<button type="button" role="tab" data-w="${q}" aria-selected="${sc === q}">${e}${esc(U(k))}${q ? `<small>${won(q)}</small>` : ''}</button>`).join('')}</div>`;
    h += `<div class="map"><div class="reg g-${R.id}"><div class="rnav"><button type="button" data-g="-1" aria-label="${esc(U('regPrev'))}" ${r > lo ? '' : 'disabled'}>‹</button><div><small>${esc(U('regN', { a: r - lo + 1, b: hi - lo }))} · ★ ${rs(r)}/18</small><b>${esc(U('reg_' + R.id))}</b></div><button type="button" data-g="1" aria-label="${esc(U('regNext'))}" ${r < hi - 1 ? '' : 'disabled'}>›</button></div>${sc === 2 && r !== Math.floor(PROG.stage / 6) ? `<p class="rwhat">${RICO[PARTY[r - lo]]} ${esc(U('mod_' + PARTY[r - lo], { c: CNm(superOf({ deck: myDeck.length ? myDeck : DEF_DECK }) || 'giant') }))}</p>` : ''}
      <div class="stg">${[0, 1, 2, 3, 4, 5].map(j => { const i = r * 6 + j, s = PROG.stars[i] | 0, op = stageOpen(i);
      return `<button type="button" data-s="${i}" class="${i === PROG.stage ? 'sel' : ''} ${op ? '' : 'lock'} ${j === 5 ? 'boss' : ''}" ${op ? '' : 'aria-disabled="true"'}><span>${op ? stNo(i) : '🔒'}</span><em>${stageOf(i, 0).ru.map(k => RICO[k] || '').join('')}</em><i>${'★'.repeat(s)}${'☆'.repeat(op ? 3 - s : 0)}</i></button>`; }).join('')}</div>
      <div class="chaps">${Array.from({ length: Math.ceil((hi - lo) / CHAP) }, (_, c) => { const i0 = (lo + c * CHAP) * 6, a = stNo(i0), b = stNo(Math.min(hi, lo + (c + 1) * CHAP) * 6 - 1), op = stageOpen(i0); return `<button type="button" data-c="${c}" class="${chOf(r) === c ? 'on' : ''} ${op ? '' : 'lock'}" aria-label="${esc(U('chap', { n: c + 1, a, b }))}">${a}–${b}</button>`; }).join('')}</div>
      <div class="rdots">${REGIONS.map((x, n) => n < lo || n >= hi || chOf(n) !== chOf(r) ? '' : `<button type="button" data-d="${n}" class="${n === r ? 'on' : ''} ${rs(n) >= 18 ? 'full' : stageOpen(n * 6) ? 'open' : ''}" aria-label="${esc(U('reg_' + x.id))}"><i></i></button>`).join('')}</div></div></div>`;
    h += `<div class="sinfo2"><b>${esc(U('stageInfo', { n: stNo(st.i), r: U('reg_' + REGIONS[st.r].id), l: st.lv, s: U('st_' + st.st) }))}</b><ul class="rules">${(st.ru.length ? st.ru : ['none']).map(k => `<li><span>${RICO[k] || '🏮'}</span>${esc(U('mod_' + k, { n: mirN(st.mir, myDeck.length || DMAX) + '/' + (myDeck.length || DMAX), b: st.boss ? CNm(st.boss) : '', b2: st.boss2 ? CNm(st.boss2) : '', k: killN(st.em), c: CNm(superOf({ deck: myDeck.length ? myDeck : DEF_DECK }) || 'giant'), q: st.hb ? st.hb.map(CNm).join(' + ') : '' }))}</li>`).join('')}${st.sp ? `<li><span>${secOf(st.r) > 1 ? '🎉' : '🎪'}</span>${esc(U('trialInfo', { n: st.at + 1 }))}</li>` : ''}${st.cas ? `<li><span>🏯</span>${esc(U('aiCas', { n: st.cas, e: nf(Math.round(st.em * 10) / 10), l: Math.round(BASE.lamp * 100 * st.cas), h: Math.round(AIHUNT * 100 * st.cas) }))}</li>` : ''}${st.at >= HUNT_AT ? `<li><span>🎯</span>${esc(U('huntInfo'))}</li>` : ''}${bareOf(st.ru) ? '' : `<li><span>💠</span>${esc(U('wakeInfo', { p: WAKE.p * 100, t: WAKE.t, n: WAKE.n }))}</li>`}<li><span>👥</span>${esc(U('duoInfo', { n: duoOf(st.at).n, t: duoOf(st.at).t }))}</li></ul>${st.cas && Math.min(...Object.keys(BASE).map(k => PROG.base[k])) < st.cas - 2 ? `<span class="low">${esc(U('recC', { n: st.cas }))}</span><br>` : ''}<span class="${deckLv() + .5 >= recLv(st.at) ? 'ok' : 'low'}">${esc(U('recL', { n: recLv(st.at), m: nf(deckLv()) }))}${st.boss ? ' · ' + esc(U('recB')) : ''}</span></div>`;
  } else h += `<p class="sinfo2">${esc(U('wavesInfo', { b: PROG.best | 0 }))}</p>`;
  h += `<p class="phint">${esc(U('progHint'))}</p>` + earn;
  box.innerHTML = h; wire();
  box.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { const k = b.dataset.b, c = baseCost(PROG.base[k]); if (PROG.base[k] >= bCap()) return; if (PROG.gold < c) return lobbyMsg('noGold', true); PROG.gold -= c; PROG.base[k]++; saveProg(); tone(880, .12, 'triangle', .06); lobbyMsg(null); buildMode(); });
  $('#roleOpen').onclick = () => rolePop();
  box.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { const i = +b.dataset.s; if (!stageOpen(i)) { lobbyMsg('locked', true); return; } PROG.stage = i; saveProg(); lobbyMsg(null); buildMode(); });
  box.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { const [lo, hi] = SECS[secOf(mapR)]; mapR = clamp(mapR + +b.dataset.g, lo, hi - 1); buildMode(); });
  box.querySelectorAll('[data-w]').forEach(b => b.onclick = () => { const w = +b.dataset.w, at = Math.floor(PROG.stage / 6); if (w === secOf(mapR)) return; mapR = secOf(at) === w ? at : w ? SECS[w][0] : Math.floor(refAt() / 6); buildMode(); });
  box.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { const c = +b.dataset.c, at = Math.floor(PROG.stage / 6); const q = secOf(mapR), lo = SECS[q][0]; mapR = secOf(at) === q && Math.floor((at - lo) / CHAP) === c ? at : lo + c * CHAP; buildMode(); });
  box.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { mapR = +b.dataset.d; buildMode(); });
}
// every role on one phone screen: tap one to take it, and read what it does under the grid
function rolePop() {
  const r = PROG.role, n = roleFits(r, 'guard') === null ? null : myDeck.filter(k => roleFits(r, baseOf(k))).length;
  openPop(`<div class="rhead"><h3>${esc(U('roleL'))}</h3><button type="button" class="px" id="popClose" aria-label="${esc(I('close'))}">✕</button></div>
    <div class="rgrid">${ROLES.map(x => `<button type="button" data-r="${x}" aria-pressed="${x === r}" class="${x === r ? 'sel' : ''}"><span aria-hidden="true">${ROICO[x]}</span><b>${esc(U('r_' + x))}</b></button>`).join('')}</div>
    <div class="rinfo" aria-live="polite"><b>${ROICO[r]} ${esc(U('r_' + r))}</b><p>${esc(U('rd_' + r))}</p><small class="${n === 0 ? 'low' : ''}">${esc(n === null ? U('roleAny') : U('roleFit', { n, m: myDeck.length }))}</small></div>
    <button type="button" class="btn big ptog" id="roleOk">${esc(U('roleOk'))}</button>`, 'sheet roles');
  wirePop(); $('#roleOk').onclick = closePop;
  popBox().querySelectorAll('[data-r]').forEach(b => b.onclick = () => { PROG.role = b.dataset.r; saveProg(); tone(760, .08, 'triangle', .05); buildMode(); rolePop(); const q = popBox().querySelector('.rgrid .sel'); if (q) q.focus({ preventScroll: true }); });
}
// the highest level your gold can reach in one go
function maxUp(lv) { let c = 0; while (lv < lvCap() && PROG.gold >= c + upCost(lv)) c += upCost(lv++); return { lv, c }; }
function baseBlock() {
  return `<div class="base"><b>${esc(U('baseH'))}</b>${Object.keys(BASE).map(k => { const lv = PROG.base[k], c = baseCost(lv), p = Math.round(BASE[k] * 100 * lv); return `<div class="brow"><span><b>${esc(U('b_' + k))} ${lv}/${bCap()}</b><small>${esc(U('bd_' + k, { p }))}</small></span>${lv < bCap() ? `<button type="button" class="btn sm ${PROG.gold >= c ? '' : 'ghost'}" data-b="${k}">${esc(U('baseUp', { c: fmtG(c) }))}</button>` : `<em>${esc(U(bCap() < BMAX && deeds() ? 'capLv' : 'maxLv'))}</em>`}</div>`; }).join('')}</div>`;
}
const deckLv = () => myDeck.length ? myDeck.reduce((n, k) => n + cardLv(k), 0) / myDeck.length : 1;
function lvBlock(k) {
  if (CARDS[k].hide) return '';
  const lv = cardLv(k), c = upCost(lv), mx = maxUp(lv), nx = nextUp(k);
  return `<div class="lvl"><b>${esc(U('lvL', { n: lv }))}</b> <span class="gold">${esc(U('goldL', { g: fmtG(PROG.gold) }))}</span>${lv < lvCap() ? `<button type="button" class="btn sm ${PROG.gold >= c ? '' : 'ghost'}" id="popUp">${esc(U('upBtn', { c: fmtG(c) }))}</button>${mx.lv > lv + 1 ? `<button type="button" class="btn sm" id="popMax">${esc(U('upMax', { n: mx.lv, c: fmtG(mx.c) }))}</button>` : ''}` : `<span>${esc(U(lvCap() < LVMAX ? 'capLv' : 'maxLv'))}</span>`}${nx ? `<small class="nx">${esc(U('lvNext', { n: lv + 1, x: nx }))}</small>` : ''}<small>${esc(lv > 1 ? U('lvNow', { n: lv }) : U('lvHint'))}</small></div>`;
}
function wireLv(k) {
  const b = $('#popUp'); if (!b) return;
  const bm = $('#popMax'); if (bm) bm.onclick = () => { const m = maxUp(cardLv(k)); PROG.gold -= m.c; PROG.lv[k] = m.lv; saveProg(); tone(1100, .16, 'triangle', .06); cardPop(k); buildDeck(); buildMode(); };
  b.onclick = () => { const lv = cardLv(k), c = upCost(lv); if (lv >= lvCap()) return; if (PROG.gold < c) { $('#popMsg').textContent = U('noGold'); return; } PROG.gold -= c; PROG.lv[k] = lv + 1; saveProg(); tone(880, .12, 'triangle', .06); cardPop(k); buildDeck(); buildMode(); };
}
// what a match gives you (each phone keeps its own gold and levels). Every mode pays, a loss pays a little if you really fought,
// and each reward is a line of its own so the end screen can show where the gold came from
const QUICKG = { easy: 60, normal: 120, hard: 220, nightmare: 350 };
const stageG = i => 250 + 15 * i + 4 * i * i, starG = (i, s) => s > 0 ? stageG(i) * (.5 + s / 2) : 0;
const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
let granted = '';
function grant(v) {
  const md = v && v.md; if (!md) return null;
  if (granted === md.id) return grant.last; if (v.ph === 'over') granted = md.id;
  const paid = PROG.paid && PROG.paid.id === md.id ? PROG.paid.g : null, items = [], r = { items, g: 0 }, add = (k, n, a) => { n = Math.round(n); if (n > 0) { items.push([k, n, a]); r.g += n; } };
  const win = v.res === 'win', down = Math.min(2, v.cr[0]), fought = MATCH - v.left >= 60; let good = win;
  if (md.m === 'waves') {    // also settled when you leave halfway: a later call for the same match pays only what is new
    add('waves', (md.g | 0) - (paid || 0), { w: md.w }); good = md.w >= 5; r.rec = md.w > (PROG.best | 0); if (r.rec) PROG.best = md.w;
  } else if (paid != null) return grant.last = r;
  else if (md.m === 'camp') {
    const i = md.st, at = i < NC ? i : md.at | 0, old = PROG.stars[i] | 0;    // a trial pays like the stage it is as strong as
    if (win) {
      const st = r.stars = 3 - Math.min(2, v.cr[1]); r.first = !old;
      add('stars', starG(at, st) - starG(at, old), { s: '★'.repeat(st) }); if (old) add('again', starG(at, st) * .4);
      if (!old && i % 6 === 5) add('boss', 500 * (Math.floor(at / 6) + 1));
      PROG.stars[i] = Math.max(old, st); if (!old && i % 6 === 5 && i >= 29 && i + 1 < NC) r.cap = lvCap(); if (PROG.stage === i && !lastSt(i)) PROG.stage = i + 1;
    } else if (fought) add('lose', stageG(at) * (.2 + .15 * down));
  } else { const b = QUICKG[v.df] || QUICKG.normal; if (win) add('quick', b); else if (fought) add('lose', b * (.2 + .15 * down)); }
  if (r.g && v.mate && !v.mate.off) add('duo', r.g * .25);
  const today = dayKey(Date.now());
  if (good && PROG.day !== today) { PROG.streak = PROG.day === dayKey(Date.now() - 864e5) ? (PROG.streak | 0) + 1 : 1; PROG.day = today; add('day', 300 + 100 * Math.min(PROG.streak - 1, 6), { n: PROG.streak }); }
  PROG.gold += r.g; PROG.paid = { id: md.id, g: md.g | 0 }; saveProg(); return grant.last = r;
}
// leaving a defence halfway still keeps the gold of the waves you held
function settle() { const v = hud.wv; hud.wv = null; if (v) grant(v); }
addEventListener('pagehide', settle);
// gift codes: only the hash is kept here. A code can be used again and again, as often as you like
const GIFTS = { '07822181a5ae3604fbfbb04d21acc3832dd77087fcd0572085668c59ccca0d07': 100000 };
async function redeem(code) {
  const c = String(code || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase().replace(/[^A-Z0-9]/g, '');    // accents, spaces and case do not matter
  if (!c) return;
  let h = ''; try { h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('lanterns:' + c)))].map(x => x.toString(16).padStart(2, '0')).join(''); } catch (e) {}
  if (!GIFTS[h]) return (await freshen(c)) ? null : giftPop('giftBad');
  PROG.gold += GIFTS[h]; saveProg(); buildMode(); giftPop('giftOk', GIFTS[h], c); [523, 659, 784, 1047].forEach((f, i) => tone(f, .25, 'triangle', .05, 1, i * .08));
}
// the gift window: type a code, or see what a gift link just gave you
function giftPop(res, g, code) {
  const ok = res === 'giftOk';
  openPop(`<div class="gift"><span class="gbox" aria-hidden="true">🎁</span><h3>${esc(ok ? U('giftOk', { g: fmtG(g) }) : U('giftH'))}</h3>
    ${res && !ok ? `<p class="gerr" role="alert">${esc(U(res))}</p>` : ''}${ok ? `<p class="gold">${esc(U('goldTot', { g: fmtG(PROG.gold) }))}</p>` : ''}<p>${esc(U(ok ? 'giftUse' : 'codeHint'))}</p>
    ${ok ? `<button type="button" class="btn big ptog" id="giftMore">🎁 ${esc(U('giftMore', { g: fmtG(g) }))}</button>` : `<form class="codejoin" id="giftForm"><input maxlength="24" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="${esc(U('giftIn'))}" aria-label="${esc(U('giftIn'))}"><button class="btn big" type="submit">${esc(U('giftBtn'))}</button></form>`}
    <button type="button" class="btn ghost ptog" id="popClose">${esc(I('close'))}</button></div>`);
  wirePop(); const m = $('#giftMore'); if (m) m.onclick = () => redeem(code); const f = $('#giftForm'); if (f) f.onsubmit = e => { e.preventDefault(); redeem(f.querySelector('input').value); };
}
function buildLobby() {
  buildDiff(); buildMode(); buildDeck();
  const b = $('#lobbyBtns'); b.innerHTML = '';
  const add = (k, cls, fn, a) => { const x = document.createElement('button'); x.type = 'button'; x.className = 'btn ' + cls; x.textContent = U(k, a); x.onclick = () => { readName(); fn(); }; b.appendChild(x); };
  if (RM) { if (RM.r === 'h' && RM.on) { add('soloInstead', 'ghost rmgo', startRoom); $('#room')._k = ''; } renderRoom(); return; }
  renderRoom(); const room = (q.get('room') || '').replace(/[^a-z0-9]/gi, '').slice(0, 12).toLowerCase();
  if (room) { add('join', 'big', () => join(room)); if (!$('#lobbyMsg').textContent) lobbyMsg('invited', false, { c: room.toUpperCase() }); }
  let last = null; try { last = JSON.parse(localStorage.getItem('ll-last') || 'null'); } catch (e) {}
  const lastOk = !room && last && Date.now() - last.t < 30 * 864e5 && /^[a-z0-9]{4}$/.test(last.c);
  add('solo', room ? 'ghost' : 'big', startSolo);
  if (!room) add('create', 'ghost', () => host());
  if (lastOk) add('rejoinRoom', 'ghost', () => join(last.c), { c: last.c.toUpperCase() });
  if (!room) { const f = document.createElement('form'); f.className = 'codejoin'; f.innerHTML = `<input maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${esc(U('codeIn'))}" aria-label="${esc(U('codeIn'))}"><button class="btn" type="submit">${esc(U('joinCode'))}</button>`;
    f.onsubmit = e => { e.preventDefault(); const c = f.querySelector('input').value.replace(/[^a-z0-9]/gi, '').toLowerCase(); if (c.length >= 4) { readName(); join(c); } }; b.appendChild(f); }
}
function applyLang() {
  document.documentElement.lang = LANG;
  $('#langBtn').innerHTML = LANG === 'en' ? '<b>EN</b> · VI' : 'EN · <b>VI</b>';
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = U(el.dataset.t); });
  $('#how').innerHTML = `<ul>${(TX[LANG].how || TX.en.how).map(s => `<li>${esc(s)}</li>`).join('')}</ul>`;
  $('#pLang').innerHTML = $('#langBtn').innerHTML;
  if (lobbyKey) lobbyMsg(lobbyKey, lobbyErr, lobbyArgs);
  buildLobby(); barKey = ''; lastClock = ''; lastMate = ''; $('#endPane')._k = '';
}
$('#pLang').onclick = () => $('#langBtn').click();
$('#langBtn').onclick = () => { LANG = LANG === 'en' ? 'vi' : 'en'; try { localStorage.setItem('ll-lang', LANG); } catch (e) {} applyLang(); };
const setSound = () => { $('#soundBtn').textContent = soundOn ? '🔊' : '🔇'; };
$('#soundBtn').onclick = () => { soundOn = !soundOn; try { localStorage.setItem('ll-sound', soundOn ? 'on' : 'off'); } catch (e) {} setSound(); audio(); };
$('#name').addEventListener('change', () => { readName(); syncRoom(); renderRoom(); });
setSound(); applyLang(); resize();
// a reload walks back into its room, and an invite link goes straight in: no code to type. First a quick look for a newer game
(async () => {
  const gift = q.get('gift'), room = (q.get('room') || '').replace(/[^a-z0-9]/gi, '').slice(0, 12).toLowerCase(), ss = readSess(); myName = clean($('#name').value);
  if (!gift && await Promise.race([freshen(), new Promise(r => setTimeout(r, 1500))])) return;
  if (typeof DualPeer === 'undefined' || peer || S || RM) return;
  if (ss && (!room || room === ss.c)) ss.r === 'h' ? host(ss.c) : join(ss.c); else if (room.length >= 4) join(room);
})();
if (q.get('gift')) { redeem(q.get('gift')); q.delete('gift'); history.replaceState(null, '', location.pathname + (String(q) ? '?' + q : '')); }
if (typeof DualPeer === 'undefined') lobbyMsg('libErr', true);
window.__ll = { doPick, volley, PARTY, superOf, secOf, lastSt, stageOpen, TRIAL, GOAL, NC, REGIONS, stNo, refAt, get BR() { return BR; }, warm, hud, tuneFx, sBuf, get fxMs() { return fxMs; }, set fxMs(x) { fxMs = x; }, get RES() { return RES; }, get DPR() { return DPR; }, get sWk() { return sWk; }, SPR, GLOWS, get FXQ() { return FXQ; }, set FXQ(x) { FXQ = x; }, SND, SPS, SFX, sMake, snd, sDep, sHit, sFall, SBUF, get AC() { return AC; }, get sOut() { return sOut(); }, get sLive() { return sLive; }, ROLES, RO, roleFits, WAKE, DUO, duoOf, HUNT_AT, get mateAim() { return mateAim; }, aimRead, CHATS, nearOk, drawSay, get waits() { return waits; }, emoFig, EMOS, get emos() { return emos; }, TUNE, playCard, guestView, snap2: () => decode(JSON.parse(JSON.stringify(snap()))), render, hostView, fx, get parts() { return parts; }, get fxAll() { return fxAll; }, PROG, stageOf, doPick, grant, settle, get S() { return S; }, get V() { return V; }, get G() { return G; }, act, hostAct, step, snap: () => snap(), get role() { return role; }, get conn() { return conn; }, get peer() { return peer; }, get RM() { return RM; }, get mateP() { return mateP; }, toLobby, leaveRoom, startRoom, wakeUp, get pend() { return pend; }, canPlace, CARDS, spawn, sprite, newGame, STYLES, aiDeck };   // for debugging in the console
})();
