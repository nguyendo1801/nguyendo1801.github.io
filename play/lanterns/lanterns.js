/* Lantern Lanes: a real-time lane card battle for one or two players in co-op against the computer.
   Peer to peer (PeerJS / WebRTC, with the MQTT and relay fallbacks of /play/mqnet.js and /play/relay.js).
   The host runs the whole battle and sends snapshots about 15 times a second. The guest sends its card plays
   and shows each one at once (a see-through critter where it will land, the energy spent, the next card in
   its hand), then draws everything else from the snapshots. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const PREFIX = 'lanternlanes-v1-', CODE_AB = 'abcdefghjkmnpqrstuvwxyz23456789';
const PEER_OPTS = { debug: 0, config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] } };
const BUILD = 2;
const TAU = Math.PI * 2, SEND_MS = 66;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const r2 = v => Math.round(v * 100) / 100;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';
const backlog = c => { try { const x = c && (c.cur || c), dc = x && (x.dc || x.dataChannel); return (dc && dc.bufferedAmount || 0) + (x && x.bufferSize ? x.bufferSize * 4000 : 0); } catch (e) { return 0; } };
const sendMs = () => conn && conn.relay ? 120 : SEND_MS;

/* ------------------------------------------------------------------ the field (in tiles) */
const FW = 18, FH = 30, RIVER0 = 14, RIVER1 = 16, BR = [3.5, 14.5], BRW = 1.15;
const MATCH = 180, DOUBLE_AT = 60, OT = 60, EMAX = 10, EREGEN = 2.8;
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
  dragon:    { c: 4, kind: 'unit', n: 1, hp: 540, dmg: 95, hit: 1.3, rng: 4, spd: 1.15, r: .5, air: true, hitsAir: true, proj: 'flame', pv: 10 },
  blade: { c: 4, kind: 'unit', n: 1, hp: 980, dmg: 270, hit: 1.6, rng: .7, spd: 1.2, r: .5 },
  hut:   { c: 4, kind: 'bld', n: 1, hp: 1100, dmg: 72, hit: .9, rng: 6, r: .9, life: 35, hitsAir: true, proj: 'arrow', pv: 11 },
  fire:  { c: 4, kind: 'spell', rad: 2.8, dmg: 330, delay: .9 },
  cracker:    { c: 2, kind: 'spell', rad: 2.2, dmg: 170, stun: .7, delay: .15 },
  giant:  { c: 6, kind: 'unit', n: 1, hp: 3600, dmg: 210, hit: 1.8, rng: .6, spd: .6, r: .85, splash: 1.4 },
  rider:  { c: 4, kind: 'unit', n: 1, hp: 900, dmg: 160, hit: 1.1, rng: .5, spd: 2, r: .55 },
  ptero:  { c: 5, kind: 'unit', n: 1, hp: 1300, dmg: 320, hit: 2.2, rng: .2, spd: 1.1, r: .55, air: true, bt: true, splash: 1.1 },
  nest:   { c: 5, kind: 'bld', n: 1, hp: 900, r: .9, life: 40, spawn: 'raptors', every: 4.5, burst: 2 },
  mage:   { c: 4, kind: 'unit', n: 1, hp: 520, dmg: 85, hit: 1.3, rng: 5, spd: 1, r: .45, hitsAir: true, proj: 'ice', pv: 9, slow: 2 },
  hunter: { c: 4, kind: 'unit', n: 1, hp: 420, dmg: 125, hit: 1.5, rng: 7, spd: 1, r: .42, hitsAir: true, proj: 'dart', pv: 14 },
  healer: { c: 4, kind: 'unit', n: 1, hp: 700, dmg: 50, hit: 1.2, rng: .5, spd: 1, r: .45, heal: 55, hr: 3 },
  assassin: { c: 3, kind: 'unit', n: 1, hp: 520, dmg: 210, hit: .9, rng: .4, spd: 2.2, r: .4 },
  trex:   { c: 7, kind: 'unit', n: 1, hp: 4200, dmg: 340, hit: 1.7, rng: .7, spd: .9, r: .95 },
  elder:  { c: 7, kind: 'unit', n: 1, hp: 2600, dmg: 170, hit: 1.8, rng: 3, spd: .8, r: .9, air: true, hitsAir: true, splash: 1.2, proj: 'flame', pv: 8 },
  catapult: { c: 6, kind: 'bld', n: 1, hp: 1300, dmg: 170, hit: 3.2, rng: 10.5, r: .95, life: 40, splash: 1.3, proj: 'boulder', pv: 7 },
  freeze: { c: 4, kind: 'spell', rad: 2.5, dmg: 90, stun: 3, delay: .2 },
  meteor: { c: 5, kind: 'spell', rad: 2, dmg: 620, delay: 1.3 },
};
const CK = Object.keys(CARDS), PJK = ['stone', 'mortar', 'flame', 'arrow', 'bolt', 'ice', 'boulder', 'dart'];
const DEF_DECK = ['guard', 'sling', 'raptors', 'drakes', 'trike', 'potter', 'hut', 'fire'];
const AI_DECKS = [
  ['trike', 'sling', 'potter', 'raptors', 'dragon', 'blade', 'fire', 'cracker'],
  ['guard', 'drakes', 'sling', 'hut', 'potter', 'blade', 'fire', 'cracker'],
  ['trike', 'guard', 'drakes', 'dragon', 'raptors', 'hut', 'fire', 'sling'],
  ['trike', 'blade', 'dragon', 'sling', 'raptors', 'potter', 'cracker', 'hut'],
  ['giant', 'sling', 'drakes', 'rider', 'potter', 'hut', 'fire', 'cracker'],
  ['ptero', 'guard', 'raptors', 'dragon', 'nest', 'blade', 'fire', 'sling'],
  ['giant', 'rider', 'dragon', 'raptors', 'blade', 'nest', 'cracker', 'fire'],
  ['trex', 'mage', 'hunter', 'raptors', 'healer', 'freeze', 'meteor', 'drakes'],
  ['elder', 'assassin', 'sling', 'guard', 'catapult', 'cracker', 'fire', 'mage'],
  ['giant', 'healer', 'hunter', 'dragon', 'assassin', 'meteor', 'cracker', 'hut'],
];
const DIFF = {
  easy:      { mul: .72, think: 1.5, push: 9.6, err: .3 },
  normal:    { mul: 1, think: .85, push: 8.6, err: .06 },
  hard:      { mul: 1.22, think: .5, push: 7.6, err: 0 },
  nightmare: { mul: 1.5, think: .32, push: 7, err: 0 },
};
const DKEYS = Object.keys(DIFF);
const validDeck = d => Array.isArray(d) && d.length === 8 && new Set(d).size === 8 && d.every(k => CARDS[k]);

/* ------------------------------------------------------------------ text */
const TX = {
  en: {
    tagline: 'A real-time card battle: two friends guard the lanterns together against the computer.',
    yourName: 'Your name', diffL: 'Computer strength', d_easy: 'Easy', d_normal: 'Normal', d_hard: 'Hard', d_nightmare: 'Nightmare',
    deckL: 'Your deck (tap to pick 8)', deckNeed: 'Your deck needs exactly 8 cards (you have {n}).', deckFull: 'You already have 8: take one out first.',
    solo: 'Play solo', create: 'Make a co-op room', join: 'Join the room', joinCode: 'Join', codeIn: 'Room code', rejoinRoom: 'Back to room {c}', invited: 'You are invited to room {c}.',
    roomReady: 'Room ready', roomSub: 'Send this link to your partner. The battle starts as soon as they open it.', roomCode: 'Room code', copy: 'Copy link', copied: 'Copied!', share: 'Share…', waiting: 'Waiting for your partner', soloInstead: 'Start alone, they can jump in',
    connecting: 'Connecting…', netRetry: 'The network dropped, trying again…', netErr: 'Network error ({e}). Try again.', holdRoom: 'Getting room {c} back…', waitHost: 'Looking for the room… (the host must have the page open)', natErr: 'The two phones cannot reach each other yet, trying another way…', roomClosed: 'No room with that code. Check it and try again.', joinedWait: 'In! Loading the battle…', rejoining: 'Reconnecting…', full: 'That room already has two players.', libErr: 'The connection library did not load: only solo works now.',
    next: 'Next', no_energy: 'Not enough energy.', no_zone: 'Drop units on your own half (dark areas are closed).', no_gone: 'That card is no longer in your hand.', no_over: 'The battle is over.', no_paused: 'The game is paused.', no_wait: 'Wait for the next card.',
    dbl: 'Double energy!', go: 'Fight!', aiTag: 'Computer · {d}', usTag: 'You', usTag2: 'Your team', timeL: 'Time left', otL: 'Overtime', ot: 'Overtime: next lantern wins!', win: 'Victory!', lose: 'Defeat', draw: 'Draw', endSub: 'Lanterns out: {a} for you, {b} for the computer · {d}', again: 'Play again', menu: 'Back to menu',
    paused: 'Paused', pausedBy: '{p} paused the game', resume: 'Resume', quit: 'Quit', mateOff: 'offline', mateLeft: '{p} lost the connection: their cards wait until they come back.', mateIn: '{p} joined the battle!',
    slowNet: 'Slow connection: sending your card…', jsErr: 'Error (send a screenshot to Nguyen): {e}', newVer: 'New version: tap', pingT: 'Round trip to your partner', lkLan: 'same Wi-Fi', lkP2p: 'direct', lkSrv: 'relay',
    how: ['Tap a card, then tap your half of the field to drop it (or drag the card onto the field). Spells go anywhere.', 'Energy ⚡ refills by itself, twice as fast in the last minute.', 'Fighters walk their lane, cross a bridge and fight the nearest enemy. Put out the big lantern to win at once.', 'After 3 minutes the side with more lanterns out wins; if tied, overtime: the next lantern out decides.', 'Co-op: each of you has your own hand and energy, and your fighters have your own colour (amber and mint). The computer gets more energy to make up for it.'],
  },
  vi: {
    tagline: 'Đấu thẻ bài thời gian thực: hai người cùng giữ đèn lồng, đánh với máy.',
    yourName: 'Tên của bạn', diffL: 'Độ khó của máy', d_easy: 'Dễ', d_normal: 'Vừa', d_hard: 'Khó', d_nightmare: 'Ác mộng',
    deckL: 'Bộ bài (chạm để chọn 8 lá)', deckNeed: 'Bộ bài cần đúng 8 lá (đang có {n}).', deckFull: 'Đã đủ 8 lá: bỏ bớt một lá trước.',
    solo: 'Chơi một mình', create: 'Tạo phòng chơi đôi', join: 'Vào phòng', joinCode: 'Vào', codeIn: 'Mã phòng', rejoinRoom: 'Vào lại phòng {c}', invited: 'Bạn được mời vào phòng {c}.',
    roomReady: 'Phòng đã sẵn sàng', roomSub: 'Gửi link này cho đồng đội. Trận bắt đầu ngay khi họ mở link.', roomCode: 'Mã phòng', copy: 'Chép link', copied: 'Đã chép!', share: 'Chia sẻ…', waiting: 'Đang chờ đồng đội', soloInstead: 'Đánh trước, bạn vào sau cũng được',
    connecting: 'Đang kết nối…', netRetry: 'Mạng chập chờn, đang thử lại…', netErr: 'Lỗi mạng ({e}). Thử lại nhé.', holdRoom: 'Đang lấy lại phòng {c}…', waitHost: 'Đang tìm phòng… (chủ phòng phải đang mở trang)', natErr: 'Hai máy chưa nối được với nhau, đang thử đường khác…', roomClosed: 'Không thấy phòng có mã này. Kiểm tra lại nhé.', joinedWait: 'Vào rồi! Đang tải trận…', rejoining: 'Đang nối lại…', full: 'Phòng này đã đủ hai người.', libErr: 'Không tải được thư viện kết nối: giờ chỉ chơi một mình được.',
    next: 'Tiếp', no_energy: 'Chưa đủ năng lượng.', no_zone: 'Chỉ thả quân ở nửa sân của mình (vùng tối là không được).', no_gone: 'Lá này không còn trong tay.', no_over: 'Trận đã xong.', no_paused: 'Đang tạm dừng.', no_wait: 'Chờ lá bài tiếp theo.',
    dbl: 'Năng lượng ×2!', go: 'Bắt đầu!', aiTag: 'Máy · {d}', usTag: 'Bạn', usTag2: 'Đội mình', timeL: 'Thời gian', otL: 'Hiệp phụ', ot: 'Hiệp phụ: hạ đèn trước là thắng!', win: 'Chiến thắng!', lose: 'Thua rồi', draw: 'Hòa', endSub: 'Đèn bị hạ: máy mất {a}, mình mất {b} · {d}', again: 'Đấu lại', menu: 'Về sảnh',
    paused: 'Tạm dừng', pausedBy: '{p} đã tạm dừng', resume: 'Chơi tiếp', quit: 'Thoát', mateOff: 'mất mạng', mateLeft: '{p} mất kết nối: bài của họ chờ tới khi họ vào lại.', mateIn: '{p} đã vào trận!',
    slowNet: 'Mạng chậm: đang gửi lá bài…', jsErr: 'Lỗi (chụp màn hình gửi Nguyên): {e}', newVer: 'Có bản mới: chạm', pingT: 'Thời gian đi và về tới đồng đội', lkLan: 'cùng Wi-Fi', lkP2p: 'trực tiếp', lkSrv: 'qua máy chủ',
    how: ['Chạm một lá bài rồi chạm vào nửa sân dưới để thả quân (hoặc kéo lá bài ra sân). Phép thả ở đâu cũng được.', 'Năng lượng ⚡ tự hồi, phút cuối hồi gấp đôi.', 'Quân tự đi theo làn, qua cầu và đánh kẻ địch gần nhất. Hạ đèn lớn của máy là thắng ngay.', 'Hết 3 phút, bên hạ được nhiều đèn hơn thắng; nếu hòa thì vào hiệp phụ, ai hạ đèn trước là thắng.', 'Chơi đôi: mỗi người có tay bài và năng lượng riêng, quân mỗi người một màu (cam và xanh ngọc). Máy được thêm năng lượng để bù lại.'],
  },
};
const CN = {
  en: { guard: ['Shield Guard', 'Melee and very tough: holds the line for the fighters behind.'], sling: ['Slingers', 'Two slingers who hit from range, flyers too.'], raptors: ['Raptor Pack', 'Five quick, cheap baby dinos. Weak to splash.'], drakes: ['Dragonlings', 'Four little flying dragons that bite anything. Ground melee cannot reach them.'], trike: ['Triceratops', 'Huge and slow, it charges only lanterns and buildings.'], potter: ['Oil Pot Thrower', 'Lobs burning pots that splash whole groups on the ground.'], dragon: ['Fire Dragon', 'Flies and breathes fireballs at ground and air.'], blade: ['Twin Blade', 'Huge, slow double slashes. Cuts down tough fighters.'], hut: ['Watch Hut', 'A crossbow hut that shoots for 35 s. Pulls the Triceratops off course.'], fire: ['Firework Rain', 'Spell: fireworks rain on an area for heavy damage.'], cracker: ['Firecracker', 'Cheap spell: a little damage and a short stun.'], giant: ['Mountain Giant', 'Enormous and slow: each stomp hits everything around his target.'], rider: ['Raptor Rider', 'A knight on a raptor: fast, hits hard.'], ptero: ['Rock Pterosaur', 'Flies over everything to drop boulders on lanterns and buildings.'], nest: ['Raptor Nest', 'A nest that hatches a baby raptor every few seconds, two more when it breaks.'], mage: ['Frost Mage', 'Ranged ice bolts that slow whatever they hit.'], hunter: ['Dragon Hunter', 'A heavy crossbow with the longest reach of any fighter.'], healer: ['Herbal Healer', 'Heals every friend around her each second.'], assassin: ['Shadow Striker', 'Very fast, cuts hard, but cannot take many hits.'], trex: ['Tyrant Rex', 'The biggest dinosaur: huge bites, very tough.'], elder: ['Ancient Dragon', 'A huge flying dragon whose fire splashes groups.'], catapult: ['Catapult', 'A building that hurls boulders across the stream for 40 s.'], freeze: ['Frost Seal', 'Spell: freezes everything in the area for 3 s.'], meteor: ['Meteor', 'Spell: a slow falling rock that crushes a small area.'] },
  vi: { guard: ['Khiên Binh', 'Cận chiến, rất trâu: đứng chắn cho quân phía sau.'], sling: ['Ná Thủ', 'Hai người bắn ná từ xa, bắn được cả quân bay.'], raptors: ['Bầy Khủng Long Con', 'Năm con khủng long nhỏ, nhanh và rẻ. Sợ đòn lan.'], drakes: ['Rồng Nhí', 'Bốn chú rồng nhỏ biết bay, cắn mọi thứ. Quân đất cận chiến không với tới.'], trike: ['Khủng Long Ba Sừng', 'Cực trâu và chậm, chỉ húc đèn và công trình.'], potter: ['Thợ Ném Hũ Dầu', 'Ném hũ dầu cháy, lan trúng cả đám quân đất.'], dragon: ['Rồng Lửa', 'Bay, phun cầu lửa vào cả quân đất lẫn quân bay.'], blade: ['Kiếm Khách Song Đao', 'Chém hai đao cực đau nhưng chậm tay. Khắc quân trâu.'], hut: ['Chòi Gác', 'Chòi có nỏ, bắn trong 35 giây. Kéo Khủng Long Ba Sừng đi lệch.'], fire: ['Mưa Pháo Hoa', 'Phép: pháo hoa trút xuống một vùng, sát thương lớn.'], cracker: ['Pháo Tép', 'Phép rẻ: sát thương nhỏ và làm choáng một chút.'], giant: ['Khổng Lồ Núi', 'To lớn và chậm: mỗi cú dậm đất trúng mọi thứ quanh mục tiêu.'], rider: ['Kỵ Sĩ Khủng Long', 'Hiệp sĩ cưỡi khủng long: chạy nhanh, đánh đau.'], ptero: ['Thằn Lằn Bay Thả Đá', 'Bay qua mọi thứ, thả đá tảng lên đèn và công trình.'], nest: ['Ổ Trứng Khủng Long', 'Cứ vài giây nở ra một con khủng long con, vỡ ổ thì nở thêm hai.'], mage: ['Pháp Sư Băng', 'Bắn băng từ xa, làm chậm mọi thứ trúng đòn.'], hunter: ['Thợ Săn Rồng', 'Nỏ lớn, bắn xa nhất trong các quân.'], healer: ['Thầy Thuốc', 'Mỗi giây hồi máu cho mọi quân mình ở gần.'], assassin: ['Sát Thủ Bóng Đêm', 'Cực nhanh, chém đau nhưng ít máu.'], trex: ['Khủng Long Bạo Chúa', 'Khủng long to nhất: cắn cực đau, cực trâu.'], elder: ['Rồng Cổ Đại', 'Rồng bay khổng lồ, lửa lan trúng cả đám.'], catapult: ['Máy Bắn Đá', 'Công trình ném đá tảng qua suối trong 40 giây.'], freeze: ['Băng Phong', 'Phép: đóng băng mọi thứ trong vùng 3 giây.'], meteor: ['Thiên Thạch', 'Phép: đá rơi chậm, nghiền nát một vùng nhỏ.'] },
};
let LANG = 'vi';
try { LANG = localStorage.getItem('ll-lang') || 'vi'; } catch (e) {}
const fmt = (s, a = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => a[k] != null ? a[k] : '');
const U = (k, a) => fmt(TX[LANG][k] != null ? TX[LANG][k] : TX.en[k], a);
const CNm = k => (CN[LANG][k] || CN.en[k])[0];

/* ------------------------------------------------------------------ the battle (host and solo only) */
let S = null, byId = new Map();
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function mkHand(deck, extra) { const d = shuffle(deck); return Object.assign({ deck: deck.slice(), hand: d.slice(0, 4), q: d.slice(4), e: 5 }, extra); }
function mkTowers() {
  const T = []; let id = 1;
  for (const team of [0, 1]) for (const k of ['L', 'R', 'M']) {
    const d = k === 'M' ? TWD.main : TWD.side, y0 = k === 'M' ? 27.4 : 24.3;
    T.push({ id: id++, tower: true, team, k, x: k === 'L' ? 3.5 : k === 'R' ? 14.5 : 9, y: team === 0 ? y0 : FH - y0, hp: d.hp, mh: d.hp, r: d.r, cd: 0, tgt: 0, dead: false, fl: 0 });
  }
  return T;
}
function aiTune() { const D = DIFF[S.df] || DIFF.normal, duo = S.pl.length > 1; S.ai.mul = D.mul * (duo ? 1.75 : 1); S.ai.max = duo ? 13 : EMAX; }
function newGame(players, df) {
  S = { t: 0, left: MATCH, ot: false, dbl: false, ph: 'play', paused: null, res: null, df: DIFF[df] ? df : 'normal', cr: [0, 0], towers: mkTowers(), units: [], pj: [], casts: [], fxOut: [], nid: 100, pid: 0,
    pl: players.map(p => mkHand(validDeck(p.deck) ? p.deck : DEF_DECK, { name: p.n, g: p.g })), ai: mkHand(AI_DECKS[Math.floor(Math.random() * AI_DECKS.length)], { th: 2.5, lane: 0, pt: -99 }) };
  aiTune(); fxAll = []; parts = []; banners = []; sel = -1; pend = []; fx({ k: 'ban', b: 'go' });
}
const side = t => t.k === 'M' ? TWD.main : TWD.side;
function canPlace(towers, team, k, x, y) {
  const d = CARDS[k]; if (!d) return false;
  if (d.kind === 'spell') return x >= 0 && x <= FW && y >= 0 && y <= FH;
  if (x < .4 || x > FW - .4 || y < .4 || y > FH - .4) return false;
  if (y > RIVER0 - .3 && y < RIVER1 + .3) return false;
  const left = x < 9;
  if (team === 0) { const open = towers[3 + (left ? 0 : 1)].dead; if (y < (open ? 9.5 : RIVER1 + .5)) return false; }
  else { const open = towers[left ? 0 : 1].dead; if (y > (open ? 20.5 : RIVER0 - .5)) return false; }
  if (d.kind === 'bld') for (const t of towers) if (!t.dead && Math.hypot(t.x - x, t.y - y) < t.r + d.r) return false;
  return true;
}
// owner o plays the card in hand slot s at (x, y). Returns why not, or null.
function playCard(o, s, k, x, y, dep) {
  if (S.ph !== 'play') return 'over'; if (S.paused) return 'paused';
  const P = o === 2 ? S.ai : S.pl[o]; if (!P || !CARDS[k]) return 'gone';
  let i = P.hand[s] === k ? s : P.hand.indexOf(k); if (i < 0) return 'gone';
  const d = CARDS[k], team = o === 2 ? 1 : 0;
  if (P.e < d.c) return 'energy';
  if (!canPlace(S.towers, team, k, x, y)) return 'zone';
  P.e -= d.c; P.hand[i] = P.q.shift(); P.q.push(k);
  if (d.kind === 'spell') { S.casts.push({ id: ++S.pid, k, x, y, team, o, t: d.delay }); fx({ k: 'cast', c: k, x: r2(x), y: r2(y), o }); return null; }
  spawn(o, k, x, y, dep == null ? 1 : dep);
  fx({ k: 'dep', x: r2(x), y: r2(y), o });
  return null;
}
function spawn(o, k, x, y, dep, cnt) {
  const d = CARDS[k], team = o === 2 ? 1 : 0, n = cnt || d.n || 1;
  const offs = n === 1 ? [[0, 0]] : n === 2 ? [[-.45, 0], [.45, 0]] : n === 4 ? [[-.42, -.42], [.42, -.42], [-.42, .42], [.42, .42]] : Array.from({ length: n }, (_, i) => [Math.cos(i / n * TAU) * .6, Math.sin(i / n * TAU) * .6]);
  for (const [ox, oy] of offs) S.units.push({ id: S.nid++, k, o, team, x: clamp(x + ox, .3, FW - .3), y: clamp(y + oy, .3, FH - .3), hp: d.hp, mh: d.hp, r: d.r, air: !!d.air, bldg: d.kind === 'bld', cd: 0, tgt: 0, rt: 0, dep, dep0: dep, sp: d.every || 0, stun: 0, a: 0, fl: 0, ang: team === 0 ? -Math.PI / 2 : Math.PI / 2, inR: false });
}
function laneTower(u) { const b = u.team === 0 ? 3 : 0, s = S.towers[b + (u.x < 9 ? 0 : 1)]; return s.dead ? S.towers[b + 2] : s; }
function findTarget(u) {
  const d = CARDS[u.k], sight = u.bldg ? d.rng + u.r : Math.max(5.5, d.rng + 1.5);
  let best = null, bd = Infinity;
  const look = e => { const dd = Math.hypot(e.x - u.x, e.y - u.y) - e.r - u.r; if (dd <= sight && dd < bd) { bd = dd; best = e; } };
  for (const t of S.towers) if (t.team !== u.team && !t.dead) look(t);
  for (const e of S.units) {
    if (e.team === u.team || e.dep > 0 || e.hp <= 0) continue;
    if (d.bt && !e.bldg) continue;
    if (e.air && !d.hitsAir) continue;
    look(e);
  }
  if (!best && !u.bldg) best = laneTower(u);
  return best;
}
// ground critters cross the stream only on a bridge
function waypoint(u, tx, ty) {
  const inRiver = u.y > RIVER0 - .2 && u.y < RIVER1 + .2, uS = u.y >= 15, tS = ty >= 15;
  if (!inRiver && uS === tS) return [tx, ty];
  if (inRiver && Math.abs(ty - u.y) < 1.4 && Math.abs(tx - u.x) < 2.2) return [tx, ty];
  const bx = Math.abs(u.x - BR[0]) <= Math.abs(u.x - BR[1]) ? BR[0] : BR[1], down = ty > u.y;
  const entry = down ? RIVER0 - .5 : RIVER1 + .5, exit = down ? RIVER1 + .7 : RIVER0 - .7;
  if (inRiver) return [bx + clamp(u.x - bx, -.6, .6), exit];
  if (Math.abs(u.x - bx) > .7) return [bx, entry];
  return [bx + clamp(u.x - bx, -.6, .6), exit];
}
function moveUnit(u, tx, ty, s) {
  let gx = tx, gy = ty;
  if (!u.air) [gx, gy] = waypoint(u, tx, ty);
  const dx = gx - u.x, dy = gy - u.y, m = Math.hypot(dx, dy); if (m < 1e-4) return;
  const k = Math.min(s, m) / m; u.x += dx * k; u.y += dy * k; u.ang = Math.atan2(dy, dx);
}
function damage(t, n) {
  if (t.dead || t.hp <= 0) return; t.hp -= n; t.fl = .1;
  if (t.tower && t.hp <= 0) towerDown(t);
}
function splashAt(team, x, y, rad, dmg, air, twMul, stun) {
  for (const e of S.units) if (e.team !== team && e.dep <= 0 && (air || !e.air) && Math.hypot(e.x - x, e.y - y) <= rad + e.r) { damage(e, dmg); if (stun) { e.stun = Math.max(e.stun, stun); e.cd = Math.max(e.cd, .3); } }
  for (const t of S.towers) if (t.team !== team && !t.dead && Math.hypot(t.x - x, t.y - y) <= rad + t.r) damage(t, dmg * twMul);
}
function attack(u, t, d) {
  u.a = .22;
  if (d.proj) S.pj.push({ id: ++S.pid, k: d.proj, x: u.x, y: u.y - (u.air ? .4 : 0), tg: t.id, tx: t.x, ty: t.y, v: d.pv, dmg: d.dmg, sp: d.splash || 0, team: u.team, air: !!d.hitsAir, sl: d.slow || 0 });
  else if (d.splash) { splashAt(u.team, t.x, t.y, d.splash, d.dmg, false, 1); fx({ k: 'boom', x: r2(t.x), y: r2(t.y) }); }    // a stomp or a dropped rock hits everything near the target
  else damage(t, d.dmg);
}
function towerDown(t) {
  t.dead = true; t.hp = 0; S.cr[1 - t.team]++;
  fx({ k: 'tw', x: t.x, y: t.y, team: t.team, m: t.k === 'M' ? 1 : 0 });
  if (t.k === 'M') { for (const o of S.towers) if (o.team === t.team && !o.dead) { o.dead = true; o.hp = 0; S.cr[1 - t.team]++; } endMatch(t.team === 1 ? 'win' : 'lose'); }
}
function endMatch(res) { if (S.ph === 'over') return; S.ph = 'over'; S.res = res; fx({ k: 'end', r: res }); }
function stepUnit(u, dt) {
  if (u.fl > 0) u.fl -= dt; if (u.a > 0) u.a -= dt;
  if (u.dep > 0) { u.dep -= dt; return; }
  const d = CARDS[u.k];
  if (u.bldg) u.hp -= u.mh / d.life * dt;
  if (u.stun > 0) { u.stun -= dt; return; }
  if (d.spawn) { u.sp -= dt; if (u.sp <= 0) { u.sp = d.every; spawn(u.o, d.spawn, u.x, u.y + (u.team === 0 ? -1.1 : 1.1), .3, 1); } return; }
  const sl = u.slow > 0 ? .55 : 1; if (u.slow > 0) u.slow -= dt;
  if (d.heal) { u.ht = (u.ht || 0) - dt; if (u.ht <= 0) { u.ht = 1; let any = false; for (const e of S.units) if (e.team === u.team && !e.bldg && e.dep <= 0 && e.hp < e.mh && Math.hypot(e.x - u.x, e.y - u.y) <= d.hr) { e.hp = Math.min(e.mh, e.hp + d.heal); any = true; } if (any) fx({ k: 'heal', x: r2(u.x), y: r2(u.y) }); } }
  u.cd -= dt * sl; u.rt -= dt;
  let t = u.tgt ? byId.get(u.tgt) : null;
  if (t && (t.hp <= 0 || t.dead)) t = null;
  if (!t || (u.rt <= 0 && !u.inR)) { const n = findTarget(u); if (n !== t) u.inR = false; t = n; u.tgt = t ? t.id : 0; u.rt = .35; }
  if (!t) return;
  const dist = Math.hypot(t.x - u.x, t.y - u.y) - t.r - u.r;
  if (dist <= d.rng + (u.inR ? .3 : 0)) {
    if (!u.inR) { u.inR = true; u.cd = Math.max(u.cd, .35); }
    u.ang = Math.atan2(t.y - u.y, t.x - u.x);
    if (u.cd <= 0) { u.cd = d.hit; attack(u, t, d); }
  } else { u.inR = false; if (!u.bldg) moveUnit(u, t.x, t.y, d.spd * dt * sl); }
}
// bodies push each other apart, and ground critters stay out of the water and the lanterns
function collide() {
  const L = S.units, n = L.length;
  for (let i = 0; i < n; i++) {
    const a = L[i]; if (a.dep > 0) continue;
    for (let j = i + 1; j < n; j++) {
      const b = L[j]; if (b.dep > 0 || a.air !== b.air) continue;
      const dx = b.x - a.x, dy = b.y - a.y, rr = a.r + b.r; if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
      let m = Math.hypot(dx, dy); const ov = rr - m; if (ov <= 0) continue;
      let nx = dx, ny = dy; if (m < 1e-4) { nx = (a.id & 1) ? 1 : -1; ny = 0; m = 1; }
      const ma = a.bldg ? 1e6 : a.r * a.r, mb = b.bldg ? 1e6 : b.r * b.r, ka = mb / (ma + mb), kb = ma / (ma + mb);
      a.x -= nx / m * ov * ka; a.y -= ny / m * ov * ka; b.x += nx / m * ov * kb; b.y += ny / m * ov * kb;
    }
  }
  for (const u of L) {
    if (u.bldg) continue;
    u.x = clamp(u.x, .3, FW - .3); u.y = clamp(u.y, .3, FH - .3);
    if (u.air) continue;
    for (const t of S.towers) {
      if (t.dead) continue; const dx = u.x - t.x, dy = u.y - t.y, rr = t.r + u.r * .8, m = Math.hypot(dx, dy);
      if (m < rr) { const nx = m < 1e-3 ? ((u.id & 1) ? 1 : -1) : dx / m, ny = m < 1e-3 ? 0 : dy / m; u.x = t.x + nx * rr; u.y = t.y + ny * rr; }
    }
    if (u.y > RIVER0 && u.y < RIVER1) {
      const bx = Math.abs(u.x - BR[0]) <= Math.abs(u.x - BR[1]) ? BR[0] : BR[1];
      if (Math.abs(u.x - bx) > BRW - .1) { if (Math.abs(u.x - bx) < BRW + .5) u.x = bx + Math.sign(u.x - bx) * (BRW - .1); else u.y = u.y - RIVER0 < RIVER1 - u.y ? RIVER0 : RIVER1; }
    }
  }
}
function step(dt) {
  if (S.ph !== 'play' || S.paused) return;
  S.t += dt; S.left -= dt;
  if (!S.dbl && (S.ot || S.left <= DOUBLE_AT)) { S.dbl = true; fx({ k: 'ban', b: 'dbl' }); }
  const rate = dt / EREGEN * (S.dbl ? 2 : 1);
  for (const p of S.pl) p.e = Math.min(EMAX, p.e + rate);
  S.ai.e = Math.min(S.ai.max, S.ai.e + rate * S.ai.mul);
  byId.clear(); for (const t of S.towers) byId.set(t.id, t); for (const u of S.units) byId.set(u.id, u);
  for (const c of S.casts) { c.t -= dt; if (c.t <= 0) { const d = CARDS[c.k]; splashAt(c.team, c.x, c.y, d.rad, d.dmg, true, .35, d.stun); fx({ k: 'land', c: c.k, x: r2(c.x), y: r2(c.y) }); c.done = true; } }
  S.casts = S.casts.filter(c => !c.done);
  for (const u of S.units) stepUnit(u, dt);
  collide();
  for (const p of S.pj) {
    const t = byId.get(p.tg); if (t && !t.dead && t.hp > 0) { p.tx = t.x; p.ty = t.y; }
    const dx = p.tx - p.x, dy = p.ty - p.y, m = Math.hypot(dx, dy), s = p.v * dt;
    if (m <= s + .05) { p.done = true; if (p.sp) { splashAt(p.team, p.tx, p.ty, p.sp, p.dmg, !!p.air, 1); fx({ k: 'boom', x: r2(p.tx), y: r2(p.ty) }); } else if (t) { damage(t, p.dmg); if (p.sl && !t.tower) t.slow = Math.max(t.slow || 0, p.sl); } }
    else { p.x += dx / m * s; p.y += dy / m * s; }
  }
  S.pj = S.pj.filter(p => !p.done);
  for (const t of S.towers) {
    if (t.dead) continue; const d = side(t); t.cd -= dt; if (t.fl > 0) t.fl -= dt;
    let e = t.tgt ? byId.get(t.tgt) : null;
    if (!e || e.hp <= 0 || Math.hypot(e.x - t.x, e.y - t.y) - e.r > d.rng) {
      e = null; let bd = Infinity;
      for (const u of S.units) if (u.team !== t.team && u.dep <= 0 && u.hp > 0) { const dd = Math.hypot(u.x - t.x, u.y - t.y) - u.r; if (dd <= d.rng && dd < bd) { bd = dd; e = u; } }
      t.tgt = e ? e.id : 0;
    }
    if (e && t.cd <= 0) { t.cd = d.hit; S.pj.push({ id: ++S.pid, k: 'bolt', x: t.x, y: t.y - (t.k === 'M' ? 1.3 : 1), tg: e.id, tx: e.x, ty: e.y, v: 13, dmg: d.dmg, sp: 0, team: t.team }); }
  }
  for (const u of S.units.slice()) if (u.hp <= 0 && CARDS[u.k].burst) spawn(u.o, CARDS[u.k].spawn, u.x, u.y, .3, CARDS[u.k].burst);
  for (const u of S.units) if (u.hp <= 0) fx({ k: 'die', x: r2(u.x), y: r2(u.y), o: u.o, b: u.mh >= 1000 ? 1 : 0 });
  S.units = S.units.filter(u => u.hp > 0);
  aiStep(dt);
  if (S.ph !== 'play') return;
  if (S.left <= 0 && !S.ot) {
    if (S.cr[0] !== S.cr[1]) endMatch(S.cr[0] > S.cr[1] ? 'win' : 'lose');
    else { S.ot = true; S.left = OT; fx({ k: 'ban', b: 'ot' }); }
  } else if (S.ot) {
    if (S.cr[0] !== S.cr[1]) endMatch(S.cr[0] > S.cr[1] ? 'win' : 'lose');
    else if (S.left <= 0) {
      const low = tm => Math.min(...S.towers.filter(t => t.team === tm && !t.dead).map(t => t.hp / t.mh));
      const a = low(0), b = low(1); S.left = 0; endMatch(Math.abs(a - b) < .005 ? 'draw' : a > b ? 'win' : 'lose');
    }
  }
}

/* ------------------------------------------------------------------ the computer */
const cval = u => { const d = CARDS[u.k]; return d.c / (d.n || 1) * (.4 + .6 * u.hp / u.mh); };
function bestCluster(foes, rad) {
  let best = null;
  for (const f of foes) {
    let v = 0, sx = 0, sy = 0, n = 0;
    for (const g of foes) if (Math.hypot(g.x - f.x, g.y - f.y) <= rad * .85) { const w = cval(g); v += w; sx += g.x * w; sy += g.y * w; n += w; }
    if (!best || v > best.v) best = { v, x: sx / n, y: sy / n };
  }
  return best;
}
function aiPlay(c, x, y) { return playCard(2, c.i, c.k, clamp(x, .6, FW - .6), y, 1); }
function aiStep(dt) {
  const A = S.ai, D = DIFF[S.df] || DIFF.normal;
  A.th -= dt; if (A.th > 0) return;
  A.th = D.think * (.7 + Math.random() * .6);
  const can = A.hand.map((k, i) => ({ k, i, d: CARDS[k] })).filter(c => c.d.c <= A.e);
  if (!can.length) return;
  const foes = S.units.filter(u => u.team === 0 && u.dep <= 0 && u.hp > 0 && !u.bldg);
  // a careless move now and then on the easy levels
  if (D.err && A.e > 6 && Math.random() < D.err * .4) { const c = can[Math.floor(Math.random() * can.length)]; if (c.d.kind !== 'spell') return aiPlay(c, 1 + Math.random() * 16, 2 + Math.random() * 10); }
  // finish a lantern that is nearly out
  for (const c of can) if (c.d.kind === 'spell') for (const t of S.towers) if (t.team === 0 && !t.dead && t.hp <= c.d.dmg * .35) return aiPlay(c, t.x, t.y);
  // a spell on a crowd
  for (const c of can.filter(c => c.d.kind === 'spell').sort((a, b) => b.d.c - a.d.c)) {
    const b = bestCluster(foes, c.d.rad);
    if (b && b.v >= c.d.c + 1.2 && b.y < 22) return aiPlay(c, b.x, b.y - (c.k === 'fire' ? .5 : 0));
  }
  // defend the lane under the most pressure
  const lanes = [0, 1].map(l => { const us = foes.filter(u => (u.x < 9) === (l === 0) && u.y < 19); return { l, us, v: us.reduce((s, u) => s + cval(u), 0), y: us.length ? Math.min(...us.map(u => u.y)) : 99, x: us.length ? us.reduce((s, u) => s + u.x, 0) / us.length : 9 }; }).sort((a, b) => b.v - a.v);
  const th = lanes[0];
  if (th.v >= 1.2) {
    const air = th.us.some(u => u.air), allAir = th.us.every(u => u.air), swarm = th.us.filter(u => (CARDS[u.k].n || 1) >= 4).length >= 3, tank = th.us.some(u => u.mh >= 1000), bt = th.us.some(u => CARDS[u.k].bt);
    let best = null, bs = .5;
    for (const c of can) {
      const d = c.d; if (d.kind === 'spell') continue;
      let s = 2 - d.c * .25;
      if (air) s += d.hitsAir ? 3 : allAir ? -9 : -1;
      if (swarm) s += d.splash ? 3 : (d.n || 1) >= 4 ? 1 : d.hp > 900 ? -1 : 0;
      if (tank) s += d.slow ? 1.5 : c.k === 'assassin' ? 1.5 : c.k === 'blade' ? 3 : c.k === 'raptors' ? 2 : c.k === 'hut' ? 2 : c.k === 'guard' ? 1 : 0;
      if (bt && c.k === 'hut') s += 2;
      if (d.bt) s -= 6;
      if (s > bs) { bs = s; best = c; }
    }
    if (best && (th.y < 16.5 || th.v >= 4)) {
      let x = clamp(th.x, 1, 17), y;
      if (best.d.kind === 'bld') { x = th.l === 0 ? 6.5 : 11.5; y = 9.2; }
      else if (best.d.rng >= 3) y = clamp(th.y - best.d.rng - .3, 2.5, 13);
      else y = clamp(th.y - 1.6, 2.5, 13.2);
      return aiPlay(best, x, y);
    }
    if (th.y < 15) return;    // keep the energy to defend
  }
  // attack
  const pushing = S.t - A.pt < 7, full = A.e >= A.max - .4;
  if (!(A.e >= D.push || full || pushing)) return;
  let lane = A.lane;
  if (!pushing) { const own = S.towers.slice(0, 2).filter(t => !t.dead).sort((a, b) => a.hp - b.hp); lane = own.length && Math.random() < .65 ? (own[0].k === 'L' ? 0 : 1) : Math.random() < .5 ? 0 : 1; }
  const lx = lane === 0 ? 3.5 : 14.5, units = can.filter(c => c.d.kind === 'unit' || c.d.spawn);
  if (!units.length) return;
  const mine = S.units.filter(u => u.team === 1 && !u.bldg && (u.x < 9) === (lane === 0)).sort((a, b) => b.y - a.y), lead = mine[0];
  let c, x = lx + (Math.random() - .5), y;
  if (lead && pushing) {
    c = units.slice().sort((a, b) => ((b.d.rng >= 3 || b.d.air ? 2 : 0) + ((b.d.n || 1) >= 4 ? 1 : 0) - b.d.c * .2) - ((a.d.rng >= 3 || a.d.air ? 2 : 0) + ((a.d.n || 1) >= 4 ? 1 : 0) - a.d.c * .2))[0];
    if (c.d.c > A.e - (full ? 0 : 1)) return;
    y = clamp(lead.y - 1.6, 1, 13.2);
  } else if (!pushing) {
    c = units.find(c => c.d.bt || c.d.hp >= 2500) || units.find(c => c.k === 'guard') || units.sort((a, b) => full ? a.d.c - b.d.c : b.d.hp * (b.d.n || 1) - a.d.hp * (a.d.n || 1))[0];
    y = c.d.bt || c.d.hp >= 2500 ? 2.6 : c.d.kind === 'bld' ? 9 : 12.6;
  } else return;
  if (!aiPlay(c, x, y)) { A.lane = lane; if (!pushing) A.pt = S.t; }
}

/* ------------------------------------------------------------------ colours and drawing */
const PAL = [
  { a: '#ffb547', m: '#e07a26', b: '#a4521a', c: '#ffe2a8', glow: '255,190,90' },    // player 1: amber
  { a: '#3fe0b5', m: '#1fae86', b: '#106e5c', c: '#c0fff0', glow: '63,224,181' },    // player 2: mint
  { a: '#b56cff', m: '#8a44d8', b: '#552a92', c: '#e6ccff', glow: '190,120,255' },   // the computer: violet gloom
];
const cv = $('#cv'), cx = cv.getContext('2d');
const VS = 1.4;    // critters are drawn a little bigger than their bodies, so they read on a phone
let W = 360, H = 780, DPR = 1, TS = 20, OX = 0, OY = 0, bgC = null;
function E(g, x, y, rx, ry, fill, stroke = true, rot = 0) { g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) g.stroke(); }
function ln(g, x0, y0, x1, y1) { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
// a fighter centred on (0, 0), one unit = one tile, seen from the front and facing the way it goes
const SKIN = '#f1c69c', STEEL = '#c9d1de', WOOD = '#8a5a33';
function person(g, P, s, wig, o) {
  o = o || {};
  const sw = wig * .05 * s;
  g.fillStyle = '#2a2233'; rr(g, -.13 * s + sw, .16 * s, .1 * s, .26 * s, .04 * s); g.fill(); rr(g, .03 * s - sw, .16 * s, .1 * s, .26 * s, .04 * s); g.fill();
  rr(g, -.21 * s, -.14 * s, .42 * s, .38 * s, .11 * s); g.fillStyle = o.coat || P.a; g.fill(); g.stroke();
  if (o.apron) { rr(g, -.12 * s, -.04 * s, .26 * s, .28 * s, .06 * s); g.fillStyle = o.apron; g.fill(); }
  g.fillStyle = P.b; g.fillRect(-.21 * s, .1 * s, .42 * s, .06 * s);
  E(g, 0, -.32 * s, .19 * s, .19 * s, o.skin || SKIN);
  E(g, .05 * s, -.31 * s, .024 * s, .036 * s, '#1a1420', false); E(g, .13 * s, -.31 * s, .024 * s, .036 * s, '#1a1420', false);
}
function dino(g, P, s, wig, horn) {
  // a small two-legged dino, side on, facing right
  g.lineWidth = .05;
  g.strokeStyle = '#120e18';
  ln(g, -.04 * s, .08 * s, -.08 * s + wig * .05, .3 * s); ln(g, .08 * s, .08 * s, .1 * s - wig * .05, .3 * s);
  g.fillStyle = P.a; g.beginPath(); g.moveTo(-.16 * s, -.04 * s); g.lineTo(-.52 * s, -.12 * s + wig * .03); g.lineTo(-.16 * s, .1 * s); g.closePath(); g.fill(); g.stroke();
  E(g, 0, 0, .22 * s, .14 * s, P.a);
  E(g, .2 * s, -.12 * s, .07 * s, .1 * s, P.a, false);
  E(g, .3 * s, -.2 * s, .14 * s, .09 * s, P.a);
  E(g, .34 * s, -.23 * s, .025 * s, .025 * s, '#111', false);
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(.3 * s, -.15 * s); g.lineTo(.34 * s, -.12 * s); g.lineTo(.38 * s, -.15 * s); g.fill();
  g.strokeStyle = P.b; g.lineWidth = .04; ln(g, -.08 * s, -.12 * s, -.04 * s, -.02 * s); ln(g, .04 * s, -.13 * s, .08 * s, -.03 * s); g.strokeStyle = '#120e18';
}
function wings(g, P, x, y, w, h, flap) {
  for (const sgn of [-1, 1]) { g.fillStyle = P.b; g.beginPath(); g.moveTo(x, y); g.lineTo(x + sgn * w * .4, y - h * flap); g.lineTo(x + sgn * w, y - h * .6 * flap); g.lineTo(x + sgn * w * .5, y + .02); g.closePath(); g.fill(); g.stroke(); }
}
function drawCritter(g, k, o, T, atk, ang) {
  const P = PAL[o], f = Math.cos(ang) < -.15 ? -1 : 1, wig = Math.sin(T * 10), hitK = atk > 0 ? Math.sin(Math.min(1, atk / .22) * Math.PI) : 0;
  g.save();
  g.lineWidth = .045; g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = '#120e18';
  if (k !== 'hut' && k !== 'nest') g.scale(f, 1);
  g.translate(hitK * .1, 0);
  switch (k) {
    case 'guard': {
      const s = 1.15; g.lineWidth = .07; g.strokeStyle = '#555c6b'; ln(g, -.2, -.05, -.36, -.42 + hitK * .3); g.lineWidth = .045; g.strokeStyle = '#120e18';
      person(g, P, s, wig);
      g.fillStyle = STEEL; g.beginPath(); g.arc(0, -.36 * s, .21 * s, Math.PI, 0); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = P.a; g.beginPath(); g.ellipse(-.02, -.62 * s, .06, .12, -.4, 0, TAU); g.fill();
      E(g, .2, .04, .2, .28, P.b); E(g, .2, .04, .14, .21, P.a, false); E(g, .2, .04, .05, .05, STEEL);
      break; }
    case 'sling': {
      const s = .95; person(g, P, s, wig);
      g.fillStyle = P.b; g.beginPath(); g.arc(0, -.34 * s, .21 * s, Math.PI * .95, Math.PI * 2.05); g.closePath(); g.fill(); g.stroke();
      g.strokeStyle = WOOD; g.lineWidth = .05; ln(g, .16, -.06, .3, -.3);
      if (atk > 0) { g.strokeStyle = 'rgba(255,255,255,.6)'; g.beginPath(); g.arc(.3, -.36, .16, 0, TAU); g.stroke(); }
      E(g, .32, -.33, .05, .05, '#9aa0aa');
      break; }
    case 'raptors': dino(g, P, 1, wig); break;
    case 'drakes': {
      const fl = .5 + .5 * Math.abs(Math.sin(T * 13));
      wings(g, P, 0, -.04, .34, .3, fl);
      g.fillStyle = P.a; g.beginPath(); g.moveTo(-.12, 0); g.quadraticCurveTo(-.3, .12, -.34, -.02); g.lineTo(-.12, .05); g.fill(); g.stroke();
      E(g, 0, 0, .15, .1, P.a); E(g, .17, -.08, .09, .07, P.a); E(g, .2, -.1, .02, .02, '#111', false);
      g.fillStyle = P.c; g.beginPath(); g.moveTo(.13, -.14); g.lineTo(.15, -.22); g.lineTo(.18, -.14); g.fill();
      if (atk > 0) E(g, .32, -.06, .08, .05, '#ffb347', false);
      break; }
    case 'trike': {
      const s = 1.05;
      g.fillStyle = P.b; for (const lx of [-.38, -.18, .12, .3]) { rr(g, lx * s, .12 * s + (lx > 0 ? wig : -wig) * .02, .14 * s, .26 * s, .05); g.fill(); g.stroke(); }
      g.fillStyle = P.a; g.beginPath(); g.moveTo(-.5 * s, 0); g.lineTo(-.78 * s, .1 * s); g.lineTo(-.5 * s, .14 * s); g.fill(); g.stroke();
      E(g, -.08 * s, 0, .5 * s, .3 * s, P.a);
      for (const [x, y] of [[-.3, -.1], [-.05, -.16], [.15, -.05], [-.2, .08]]) E(g, x * s, y * s, .06 * s, .045 * s, P.c, false);
      E(g, .42 * s, -.16 * s, .2 * s, .3 * s, P.b);
      E(g, .55 * s, -.02 * s, .2 * s, .15 * s, P.a);
      E(g, .6 * s, -.08 * s, .03 * s, .03 * s, '#111', false);
      g.fillStyle = '#fff4dc'; for (const [x, y, l] of [[.48, -.16, .36], [.6, -.18, .3]]) { g.beginPath(); g.moveTo(x * s, y * s); g.lineTo((x + l) * s, (y - .12) * s); g.lineTo((x + .04) * s, (y + .06) * s); g.closePath(); g.fill(); g.stroke(); }
      g.beginPath(); g.moveTo(.72 * s, -.02 * s); g.lineTo(.86 * s, -.1 * s); g.lineTo(.74 * s, .04 * s); g.closePath(); g.fill(); g.stroke();
      break; }
    case 'potter': {
      const s = 1.05; person(g, P, s, wig, { apron: P.c });
      g.fillStyle = P.b; rr(g, -.2 * s, -.5 * s, .4 * s, .1 * s, .04); g.fill();
      const py = -.08 - hitK * .25; E(g, .26, py, .13, .12, '#9a5b32'); E(g, .26, py - .1, .07, .03, '#5a3218');
      E(g, .26, py - .18 - .02 * Math.sin(T * 20), .05, .08, '#ffb347', false);
      break; }
    case 'blade': {
      const s = 1.05;
      g.strokeStyle = STEEL; g.lineWidth = .06;
      ln(g, .16, -.02, .5 - hitK * .1, -.38 + hitK * .5); ln(g, -.16, -.02, -.3 + hitK * .6, -.46 + hitK * .3);
      g.strokeStyle = '#120e18'; g.lineWidth = .045;
      person(g, P, s, wig, { coat: P.b });
      g.fillStyle = '#1a1420'; g.beginPath(); g.arc(0, -.36 * s, .2 * s, Math.PI, 0); g.fill(); E(g, -.2 * s, -.34 * s, .06, .1, '#1a1420', false);
      g.fillStyle = P.a; g.fillRect(-.19 * s, -.4 * s, .38 * s, .06 * s); g.beginPath(); g.moveTo(-.19 * s, -.38 * s); g.lineTo(-.36 * s, -.28 * s + wig * .03); g.lineTo(-.3 * s, -.36 * s); g.fill();
      break; }
    case 'giant': {
      const s = 1.7;
      g.strokeStyle = WOOD; g.lineWidth = .16; ln(g, .3, -.1, .55, -.55 + hitK * .55); g.lineWidth = .045; g.strokeStyle = '#120e18';
      E(g, .58, -.6 + hitK * .55, .13, .16, '#6b4426');
      person(g, P, s, wig, { coat: '#7b5a3c', skin: '#d9a77c' });
      g.fillStyle = P.a; g.fillRect(-.36, .06, .72, .1);
      E(g, .1, -.42, .14, .08, '#a06a3c', false);
      break; }
    case 'rider': {
      g.save(); g.translate(0, .1); dino(g, P, 1.35, wig); g.restore();
      g.save(); g.translate(-.02, -.22); g.scale(.7, .7);
      person(g, P, 1, 0, { coat: P.b });
      g.fillStyle = P.a; g.beginPath(); g.arc(0, -.36, .2, Math.PI, 0); g.fill();
      g.strokeStyle = STEEL; g.lineWidth = .07; ln(g, .1, -.05, .6, -.15 + hitK * .2);
      g.restore();
      break; }
    case 'ptero': {
      const fl = .55 + .45 * Math.abs(Math.sin(T * 6));
      wings(g, P, 0, -.08, .62, .3, fl);
      E(g, 0, 0, .2, .11, P.a);
      g.fillStyle = P.a; g.beginPath(); g.moveTo(.16, -.06); g.lineTo(.48, -.08); g.lineTo(.18, .04); g.fill(); g.stroke();
      g.fillStyle = P.b; g.beginPath(); g.moveTo(.1, -.1); g.lineTo(-.12, -.26); g.lineTo(.16, -.12); g.fill();
      E(g, .18, -.06, .025, .025, '#111', false);
      if (!(atk > 0)) E(g, 0, .2, .13, .11, '#8a8f99');
      break; }
    case 'hut': {
      g.strokeStyle = '#120e18'; g.lineWidth = .06;
      g.fillStyle = '#5b3a22'; for (const x of [-.55, .45]) { g.fillRect(x, -.1, .1, .75); }
      rr(g, -.62, -.2, 1.24, .22, .05); g.fillStyle = WOOD; g.fill(); g.stroke();
      rr(g, -.5, -.62, 1, .45, .06); g.fillStyle = '#a77445'; g.fill(); g.stroke();
      E(g, 0, -.42, .13, .13, SKIN); E(g, .04, -.44, .02, .03, '#111', false);
      g.strokeStyle = '#3a2416'; g.lineWidth = .06; ln(g, -.05, -.3, .3, -.38);
      g.fillStyle = P.b; g.strokeStyle = '#120e18'; g.beginPath(); g.moveTo(-.78, -.55); g.lineTo(0, -1.05); g.lineTo(.78, -.55); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = P.a; g.fillRect(-.06, -1.12, .12, .1);
      break; }
    case 'nest': {
      E(g, 0, .15, .85, .45, '#6b4a2b'); E(g, 0, .05, .7, .32, '#4a3220', false);
      g.strokeStyle = '#a07a4a'; g.lineWidth = .05; for (let i = 0; i < 7; i++) { const a = i * .9; ln(g, Math.cos(a) * .75, .15 + Math.sin(a) * .35, Math.cos(a + .6) * .5, .1 + Math.sin(a + .6) * .25); }
      g.strokeStyle = '#120e18'; g.lineWidth = .045;
      for (const [x, y] of [[-.28, -.05], [.05, -.12], [.3, -.02]]) { E(g, x, y - .08 * Math.abs(Math.sin(T * 3 + x * 9)) * .3, .14, .19, P.c); E(g, x - .04, y - .05, .04, .05, P.a, false); }
      break; }
    case 'dragon': bigDragon(g, P, 1, T, atk, hitK, false); break;
    case 'elder': bigDragon(g, P, 1.55, T, atk, hitK, true); break;
    case 'trex': {
      const s = 1.5;
      g.fillStyle = P.b; rr(g, -.16 * s, .12 * s + wig * .03, .14 * s, .3 * s, .05); g.fill(); g.stroke();
      g.fillStyle = P.a; g.beginPath(); g.moveTo(-.2 * s, -.08 * s); g.quadraticCurveTo(-.55 * s, -.05 * s, -.78 * s, .1 * s + wig * .03); g.lineTo(-.2 * s, .14 * s); g.closePath(); g.fill(); g.stroke();
      E(g, 0, 0, .3 * s, .2 * s, P.a); E(g, .06 * s, .06 * s, .18 * s, .1 * s, '#e8c08a', false);
      g.fillStyle = P.a; rr(g, .02 * s, .1 * s - wig * .03, .14 * s, .32 * s, .05); g.fill(); g.stroke();
      g.fillStyle = P.a; g.beginPath(); g.moveTo(.14 * s, -.16 * s); g.lineTo(.3 * s, -.38 * s); g.lineTo(.36 * s, -.2 * s); g.lineTo(.24 * s, -.02 * s); g.fill();
      const jaw = hitK * .08 * s;
      rr(g, .2 * s, -.5 * s, .42 * s, .2 * s, .07); g.fillStyle = P.a; g.fill(); g.stroke();
      rr(g, .24 * s, -.32 * s + jaw, .34 * s, .09 * s, .04); g.fillStyle = P.b; g.fill(); g.stroke();
      g.fillStyle = '#fff'; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo((.3 + i * .07) * s, -.31 * s); g.lineTo((.33 + i * .07) * s, -.26 * s + jaw * .5); g.lineTo((.36 + i * .07) * s, -.31 * s); g.fill(); }
      E(g, .33 * s, -.43 * s, .035 * s, .035 * s, '#ffe07a'); E(g, .34 * s, -.43 * s, .015 * s, .02 * s, '#111', false);
      g.strokeStyle = P.b; g.lineWidth = .05; ln(g, .18 * s, -.02 * s, .26 * s, .04 * s); g.strokeStyle = '#120e18';
      for (const x of [-.15, -.02, .1]) E(g, x * s, -.12 * s, .03 * s, .02 * s, P.b, false);
      break; }
    case 'mage': {
      const s = 1; g.strokeStyle = WOOD; g.lineWidth = .06; ln(g, .22, .25, .3, -.5); g.lineWidth = .045; g.strokeStyle = '#120e18';
      E(g, .3, -.56, .08, .1, '#9ff0ff'); E(g, .29, -.58, .03, .04, '#fff', false);
      if (atk > 0) E(g, .3, -.56, .16, .16, 'rgba(150,230,255,.6)', false);
      person(g, P, s, wig, { coat: '#3a5fb0' });
      g.fillStyle = '#3a5fb0'; rr(g, -.22, .05, .44, .22, .06); g.fill(); g.stroke();
      g.fillStyle = P.a; g.fillRect(-.21, .08, .42, .05);
      g.fillStyle = '#3a5fb0'; g.beginPath(); g.moveTo(-.26, -.42); g.lineTo(.26, -.42); g.lineTo(-.04, -.88); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = P.a; g.fillRect(-.22, -.46, .44, .06);
      E(g, -.02, -.12, .08, .06, '#e8e8f0', false);
      break; }
    case 'hunter': {
      const s = 1; person(g, P, s, wig, { coat: '#3e5a32' });
      g.fillStyle = P.b; g.beginPath(); g.arc(0, -.34, .21, Math.PI * .95, Math.PI * 2.05); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = P.a; g.beginPath(); g.moveTo(-.18, -.42); g.lineTo(-.36, -.3); g.lineTo(-.18, -.32); g.fill();
      g.fillStyle = WOOD; rr(g, .08, -.12, .46, .07, .02); g.fill(); g.stroke();
      g.strokeStyle = '#d9d0c0'; g.lineWidth = .05; g.beginPath(); g.moveTo(.42, -.3); g.quadraticCurveTo(.52, -.08, .42, .14); g.stroke();
      g.strokeStyle = '#3a2416'; g.beginPath(); g.moveTo(.42, -.3); g.lineTo(atk > 0 ? .42 : .2, -.08); g.lineTo(.42, .14); g.stroke();
      break; }
    case 'healer': {
      const s = 1; g.strokeStyle = WOOD; g.lineWidth = .06; ln(g, .24, .28, .28, -.42); g.lineWidth = .045; g.strokeStyle = '#120e18';
      E(g, .28, -.48, .1, .07, '#6fd36a'); E(g, .22, -.5, .06, .04, '#a8f59a', false);
      person(g, P, s, wig, { coat: '#f2ecdc', apron: P.a });
      g.fillStyle = '#f2ecdc'; g.beginPath(); g.arc(0, -.34, .21, Math.PI, 0); g.fill(); g.stroke();
      g.fillStyle = '#e0453a'; g.fillRect(-.04, -.5, .08, .16); g.fillRect(-.08, -.46, .16, .08);
      break; }
    case 'assassin': {
      const s = .95;
      g.strokeStyle = STEEL; g.lineWidth = .05; ln(g, .18, -.02, .38 + hitK * .12, -.12 + hitK * .1); ln(g, -.18, -.02, -.34 + hitK * .5, .06 - hitK * .2); g.strokeStyle = '#120e18'; g.lineWidth = .045;
      person(g, P, s, wig, { coat: '#2b2838', skin: '#d8b08c' });
      g.fillStyle = '#2b2838'; g.beginPath(); g.arc(0, -.31 * s, .2 * s, Math.PI, 0); g.fill(); g.fillRect(-.19 * s, -.3 * s, .38 * s, .1 * s);
      g.fillStyle = P.a; g.fillRect(-.21 * s, -.18 * s, .42 * s, .07 * s); g.beginPath(); g.moveTo(-.2 * s, -.16 * s); g.lineTo(-.42 * s, -.1 * s + wig * .04); g.lineTo(-.2 * s, -.1 * s); g.fill();
      E(g, .06 * s, -.34 * s, .03, .02, '#fff', false); E(g, .14 * s, -.34 * s, .03, .02, '#fff', false);
      break; }
    case 'catapult': {
      g.lineWidth = .06;
      g.fillStyle = WOOD; rr(g, -.75, .05, 1.5, .2, .04); g.fill(); g.stroke();
      for (const x of [-.5, .5]) { E(g, x, .35, .2, .2, '#5b3a22'); E(g, x, .35, .07, .07, '#2a1a10', false); }
      g.fillStyle = '#6b4426'; g.beginPath(); g.moveTo(-.35, .08); g.lineTo(0, -.45); g.lineTo(.35, .08); g.closePath(); g.fill(); g.stroke();
      const a = atk > 0 ? -.2 : -1.0;
      g.save(); g.translate(0, -.4); g.rotate(a); g.fillStyle = '#a77445'; rr(g, -.05, -.9, .1, .95, .03); g.fill(); g.stroke(); E(g, 0, -.92, .17, .1, '#5b3a22'); if (!(atk > 0)) E(g, 0, -1.0, .12, .12, '#8a8f99'); g.restore();
      g.fillStyle = P.a; g.fillRect(-.7, .02, .25, .08); g.fillRect(.45, .02, .25, .08);
      break; }
    case 'freeze': {
      g.strokeStyle = '#bff4ff'; g.lineWidth = .08;
      for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; ln(g, 0, 0, Math.cos(a) * .5, Math.sin(a) * .5); ln(g, Math.cos(a) * .3, Math.sin(a) * .3, Math.cos(a + .5) * .42, Math.sin(a + .5) * .42); }
      E(g, 0, 0, .12, .12, '#fff', false);
      break; }
    case 'meteor': {
      for (let i = 0; i < 4; i++) E(g, -.3 - i * .12, -.3 - i * .12, .2 - i * .04, .14 - i * .03, i % 2 ? '#ffd23f' : '#ff7a2a', false, .8);
      E(g, .05, .05, .32, .3, '#6b4a3a'); E(g, -.04, -.04, .1, .08, '#8a6a58', false); E(g, .14, .12, .07, .06, '#4a3024', false);
      break; }
    case 'fire': {
      for (const [x, y, c] of [[-.25, -.25, '#ff7ad1'], [.25, -.1, '#ffd23f'], [0, .25, '#7ae0ff']]) { g.strokeStyle = c; g.lineWidth = .06; for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; ln(g, x + Math.cos(a) * .08, y + Math.sin(a) * .08, x + Math.cos(a) * .26, y + Math.sin(a) * .26); } E(g, x, y, .05, .05, '#fff', false); }
      break; }
    case 'cracker': {
      g.strokeStyle = '#120e18';
      for (let i = 0; i < 3; i++) { g.save(); g.translate(-.2 + i * .2, .1 - i * .12); g.rotate(-.5); rr(g, -.07, -.18, .14, .36, .04); g.fillStyle = '#e8343a'; g.fill(); g.stroke(); g.fillStyle = '#ffd23f'; g.fillRect(-.07, -.04, .14, .06); g.restore(); }
      g.strokeStyle = '#ffd23f'; g.lineWidth = .04; ln(g, .2, -.24, .36, -.42); E(g, .38, -.45, .07, .07, '#fff36b', false);
      break; }
  }
  g.restore();
}
// a dragon sitting up, side on: spread wings behind, a cream belly in bands, horns, an arrow-tipped tail (old 16-bit style)
function bigDragon(g, P, s, T, atk, hitK, elder) {
  const fl = .75 + .25 * Math.sin(T * 6), M = P.m, BELLY = '#f4e2b8', BAND = '#b98a52', CLAW = '#d4d8e0', DK = '#120e18';
  g.save(); g.scale(s, s); g.lineWidth = .05; g.strokeStyle = DK; g.lineJoin = 'round';
  // wings: a dark membrane with lighter bones and a scalloped edge
  // bat wings spread up and back, away from the head: an arm to a top claw, then fingers with a scalloped skin between
  const wing = (ox, oy, sc, col, bone) => {
    const el = [ox - .04 * sc, oy - .5 * sc * fl], top = [ox - .22 * sc, oy - .98 * sc * fl], tips = [[ox - .5 * sc, oy - .86 * sc * fl], [ox - .7 * sc, oy - .58 * sc * fl], [ox - .64 * sc, oy - .24 * sc * fl]];
    g.fillStyle = col; g.beginPath(); g.moveTo(ox, oy); g.lineTo(...el); g.lineTo(...top);
    let prev = top; for (const q of tips) { g.quadraticCurveTo((prev[0] + q[0]) / 2 + .1 * sc, (prev[1] + q[1]) / 2 + .1 * sc, q[0], q[1]); prev = q; }
    g.quadraticCurveTo(ox - .3 * sc, oy - .06 * sc, ox, oy); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = bone; g.lineWidth = .055; for (const q of tips) ln(g, el[0], el[1], q[0], q[1]); ln(g, ox, oy, el[0], el[1]); ln(g, el[0], el[1], top[0], top[1]); g.strokeStyle = DK; g.lineWidth = .05;
    g.fillStyle = '#d4d8e0'; g.fillRect(top[0] - .03, top[1] - .05, .06, .06);
  };
  wing(.1, -.12, .85, P.b, P.m);
  wing(-.02, -.14, 1, P.m, P.a);
  // tail: curls back and up to an arrow head
  g.fillStyle = M; g.beginPath(); g.moveTo(-.1, .2); g.bezierCurveTo(-.45, .42, -.66, .2, -.58, -.08); g.lineTo(-.5, -.06); g.bezierCurveTo(-.56, .14, -.4, .28, -.08, .08); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = CLAW; g.beginPath(); g.moveTo(-.54, -.06); g.lineTo(-.68, -.04); g.lineTo(-.56, -.28); g.lineTo(-.42, -.08); g.closePath(); g.fill(); g.stroke();
  // body, then the near wing over the shoulder
  E(g, -.02, .04, .25, .3, M);
  E(g, .07, .06, .13, .26, BELLY);
  g.strokeStyle = BAND; g.lineWidth = .04; for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(-.04, .07 + i * .09); g.quadraticCurveTo(.07, .1 + i * .09, .19, .07 + i * .09); g.stroke(); } g.strokeStyle = DK; g.lineWidth = .05;
  // spines down the back
  g.fillStyle = P.a; for (const [x, y] of [[-.2, -.18], [-.25, -.04], [-.26, .1]]) { g.beginPath(); g.moveTo(x, y - .06); g.lineTo(x - .1, y); g.lineTo(x, y + .06); g.closePath(); g.fill(); g.stroke(); }
  // hind leg with claws, a small fore arm
  E(g, -.1, .24, .17, .13, M); E(g, -.03, .35, .15, .05, M);
  g.fillStyle = CLAW; for (const x of [.03, .09, .15]) { g.beginPath(); g.moveTo(x, .33); g.lineTo(x + .04, .4); g.lineTo(x - .02, .4); g.closePath(); g.fill(); }
  g.fillStyle = M; g.beginPath(); g.moveTo(.14, -.04); g.lineTo(.28, .06); g.lineTo(.24, .12); g.lineTo(.1, .04); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = CLAW; g.fillRect(.26, .1, .05, .04);
  // neck
  g.fillStyle = M; g.beginPath(); g.moveTo(-.02, -.2); g.quadraticCurveTo(.02, -.4, .16, -.46); g.lineTo(.26, -.38); g.quadraticCurveTo(.14, -.3, .14, -.12); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = BELLY; g.beginPath(); g.moveTo(.1, -.14); g.quadraticCurveTo(.12, -.3, .22, -.38); g.lineTo(.25, -.36); g.quadraticCurveTo(.16, -.28, .15, -.12); g.closePath(); g.fill();
  // head: brow, snout, open jaw with teeth, horns
  g.save(); g.translate(.2, -.44); g.scale(1.3, 1.3); g.translate(-.2, .44); g.lineWidth = .04;
  const jaw = hitK * .07 + .03;
  g.fillStyle = M; g.beginPath(); g.moveTo(.1, -.5); g.lineTo(.2, -.6); g.lineTo(.36, -.58); g.lineTo(.5, -.52); g.lineTo(.5, -.45); g.lineTo(.24, -.42); g.lineTo(.12, -.4); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = P.b; g.beginPath(); g.moveTo(.22, -.42); g.lineTo(.46, -.42 + jaw); g.lineTo(.44, -.36 + jaw); g.lineTo(.2, -.34); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#5a1020'; g.beginPath(); g.moveTo(.24, -.42); g.lineTo(.48, -.45); g.lineTo(.46, -.42 + jaw); g.closePath(); g.fill();
  g.fillStyle = '#fff'; for (let i = 0; i < 3; i++) { const x = .3 + i * .055; g.beginPath(); g.moveTo(x, -.45); g.lineTo(x + .02, -.41); g.lineTo(x + .04, -.45); g.fill(); }
  g.fillStyle = '#fff'; g.fillRect(.26, -.55, .07, .05); g.fillStyle = DK; g.fillRect(.29, -.54, .035, .04);
  g.fillStyle = DK; g.fillRect(.46, -.54, .025, .02);
  g.fillStyle = BELLY; for (const [x, y, l] of [[.14, -.56, .2], [.2, -.6, .16]]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x - l, y - l * .6); g.lineTo(x + .05, y + .03); g.closePath(); g.fill(); g.stroke(); }
  if (elder) { g.fillStyle = CLAW; g.beginPath(); g.moveTo(.18, -.36); g.lineTo(.2, -.22); g.lineTo(.25, -.35); g.fill(); g.beginPath(); g.moveTo(.26, -.35); g.lineTo(.29, -.25); g.lineTo(.32, -.35); g.fill(); }
  g.restore();
  if (atk > 0) { E(g, .62, -.42, .16, .08, 'rgba(255,140,30,.95)', false); E(g, .58, -.42, .08, .045, '#fff3b0', false); }
  g.restore();
}
/* pixel art: every figure is drawn small, then cut to hard pixels with a dark outline and a light and dark rim, and cached */
const PX = 20;    // sprite pixels per tile
const SPRX = { giant: 1.7, trex: 1.75, elder: 1.75, dragon: 1.15, trike: 1.3, ptero: 1.1, hut: 1.3, catapult: 1.45, nest: 1.1, rider: 1.1, mage: 1.05 };
const SPR = new Map();
function pixelize(g, w, h, outline) {
  const im = g.getImageData(0, 0, w, h), d = im.data, n = w * h, sol = new Uint8Array(n);
  for (let i = 0; i < n; i++) { if (d[i * 4 + 3] >= 110) { sol[i] = 1; const a = d[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) d[i * 4 + c] = Math.min(255, d[i * 4 + c] / a); d[i * 4 + 3] = 255; } else d[i * 4 + 3] = 0; }
  const out = new Uint8ClampedArray(d);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, j = i * 4;
    if (sol[i]) {
      const up = y > 0 && sol[i - w], lf = x > 0 && sol[i - 1], dn = y < h - 1 && sol[i + w], rt = x < w - 1 && sol[i + 1];
      const k = !up ? 1.3 : !lf ? 1.15 : !dn ? .62 : !rt ? .8 : 1;
      if (k !== 1) for (let c = 0; c < 3; c++) out[j + c] = Math.min(255, d[j + c] * k + (k > 1 ? 14 : 0));
      // posterize a little, for flat 16-bit colours
      for (let c = 0; c < 3; c++) out[j + c] = Math.round(out[j + c] / 12) * 12;
    } else if (outline && ((x > 0 && sol[i - 1]) || (x < w - 1 && sol[i + 1]) || (y > 0 && sol[i - w]) || (y < h - 1 && sol[i + w]))) { out[j] = 20; out[j + 1] = 12; out[j + 2] = 28; out[j + 3] = 255; }
  }
  d.set(out); g.putImageData(im, 0, 0);
}
function sprite(k, o, fr, atk, px) {
  px = px || PX;
  const key = k + '|' + o + '|' + fr + '|' + atk + '|' + px; let sp = SPR.get(key); if (sp) return sp;
  const n = Math.ceil((SPRX[k] || .95) * 2 * px) + 2, c = document.createElement('canvas'); c.width = c.height = n;
  // drawn at twice the size and averaged down, so thin lines become dark pixels instead of dropping out
  const big = sprite.big || (sprite.big = document.createElement('canvas')); big.width = big.height = n * 2;
  const b = big.getContext('2d'); b.translate(n, n); b.scale(px * 2, px * 2);
  drawCritter(b, k, o, fr * Math.PI / 20, atk ? .11 : 0, 0);
  const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(big, 0, 0, n, n);
  pixelize(g, n, n, true);
  sp = { c, n, px }; SPR.set(key, sp); return sp;
}
// a sprite at (x, y) in tile units, facing f (1 right, -1 left)
function drawSprite(g, sp, x, y, f, scale) { const k = scale / sp.px; g.save(); g.translate(x, y); g.scale(f * k, k); g.drawImage(sp.c, -sp.n / 2, -sp.n / 2); g.restore(); }
function towerSprite(team, main, dead) {
  const key = 'tw' + team + main + dead; let sp = SPR.get(key); if (sp) return sp;
  const n = Math.ceil(3 * 2 * PX), c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true }); g.translate(n / 2, n / 2 + .6 * PX); g.scale(PX, PX);
  towerBody(g, team, main, dead);
  pixelize(g, n, n, true);
  sp = { c, n, px: PX }; SPR.set(key, sp); return sp;
}
// card pictures, made once per card and colour
const PORT = {};
function portrait(k, o) {
  const key = k + o; if (PORT[key]) return PORT[key];
  const W0 = 48, H0 = 56, c0 = document.createElement('canvas'); c0.width = W0; c0.height = H0;
  const g = c0.getContext('2d'), d = CARDS[k], P = PAL[o];
  const bgG = g.createLinearGradient(0, 0, 0, H0);
  bgG.addColorStop(0, d.kind === 'spell' ? '#4a3478' : d.kind === 'bld' ? '#5e4220' : '#284466'); bgG.addColorStop(1, '#0c111c');
  g.fillStyle = bgG; g.fillRect(0, 0, W0, H0);
  for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) { const r = Math.hypot((x - W0 / 2 + .5) / (W0 * .42), (y - H0 * .55) / (H0 * .4)); if (r < 1) { g.fillStyle = `rgba(${P.glow},${r < .55 ? .26 : r < .8 ? .17 : .09})`; g.fillRect(x, y, 1, 1); } }
  const fit = { giant: 2.6, trike: 2.3, dragon: 1.9, ptero: 1.9, hut: 2.6, rider: 1.7, trex: 2.9, elder: 3, catapult: 2.7, nest: 2.1 }[k] || (d.kind === 'unit' ? Math.max(1.4, d.r * 2.6 + .4) : 2.1);
  const sp = sprite(k, o, 0, 0, Math.max(8, Math.round(W0 * 1.6 / fit)));
  g.imageSmoothingEnabled = false; g.drawImage(sp.c, Math.round(W0 / 2 - sp.n / 2), Math.round(H0 * .55 - sp.n / 2));
  const c = document.createElement('canvas'); c.width = W0 * 3; c.height = H0 * 3; const g2 = c.getContext('2d'); g2.imageSmoothingEnabled = false; g2.drawImage(c0, 0, 0, c.width, c.height);
  return (PORT[key] = c.toDataURL());
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
// the meadow, the stream and the bridges as pixel art, drawn once at PX pixels a tile and scaled up with hard edges
function drawBg() {
  const w = FW * PX, h = FH * PX;
  bgC = bgC || document.createElement('canvas'); bgC.width = w; bgC.height = h;
  const g = bgC.getContext('2d'), im = g.createImageData(w, h), D = im.data;
  let sd = 11; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const hex = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; D[i] = c[0]; D[i + 1] = c[1]; D[i + 2] = c[2]; D[i + 3] = 255; };
  const GR = { us: ['#3b7d45', '#428a4b', '#367340', '#4c9853'].map(hex), them: ['#3d6b4f', '#447759', '#376349', '#4f825e'].map(hex) };
  const DIRT = ['#9a7046', '#a87b4e', '#8a613b', '#b78a5a'].map(hex), WATER = ['#2a62a8', '#3170b8', '#2659a0'].map(hex), BANK = hex('#5d3f24'), BANK2 = hex('#7a5532');
  const P0 = RIVER0 * PX, P1 = RIVER1 * PX;
  const onPath = (tx, ty) => {
    for (const bx of BR) if (Math.abs(tx - bx) < .95 && ty > 3.2 && ty < FH - 3.2) return true;
    for (const y of [2.6, FH - 2.6]) if (Math.abs(ty - y) < 1.9 && Math.abs(tx - 9) < 2.6) return true;    // the square in front of each main lantern
    for (const y of [5.7, FH - 5.7]) if (Math.abs(ty - y) < .7 && tx > 3 && tx < 15) return true;          // the path between the lanterns
    return false;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const tx = x / PX, ty = y / PX, r = rnd();
    if (y >= P0 && y < P1) { put(x, y, WATER[r < .7 ? 0 : r < .9 ? 1 : 2]); continue; }
    if (y >= P0 - 2 && y < P0 || y >= P1 && y < P1 + 2) { put(x, y, r < .5 ? BANK : BANK2); continue; }
    if (onPath(tx, ty)) { put(x, y, DIRT[r < .55 ? 0 : r < .8 ? 1 : r < .95 ? 2 : 3]); continue; }
    const pal = ty < RIVER0 ? GR.them : GR.us, ch = ((x >> 2) + (y >> 2)) & 1;    // big soft checks, and noise on top
    put(x, y, pal[r < .08 ? 2 : r < .14 ? 3 : ch]);
  }
  // grass tufts and flowers
  for (let i = 0; i < 260; i++) {
    const x = Math.floor(rnd() * w), y = Math.floor(rnd() * h), tx = x / PX, ty = y / PX;
    if (ty > RIVER0 - .4 && ty < RIVER1 + .4 || onPath(tx, ty)) continue;
    const top = ty < RIVER0, kind = rnd();
    if (kind < .6) { const c = hex(top ? '#2c5440' : '#2d6638'); put(x, y, c); put(x - 1, y + 1, c); put(x + 1, y + 1, c); }
    else if (kind < .85) { const c = hex(['#ffe27a', '#ff9ec4', '#ffffff', '#b8a0ff'][Math.floor(rnd() * 4)]); put(x, y, c); put(x + 1, y, c); put(x, y + 1, c); put(x + 1, y + 1, c); put(x, y + 2, hex('#2d6638')); }
    else { const s = hex('#8d8f99'), s2 = hex('#b4b7c2'), s3 = hex('#5e606a'); put(x, y, s2); put(x + 1, y, s); put(x, y + 1, s); put(x + 1, y + 1, s3); put(x + 2, y + 1, s3); }
  }
  // pebbles on the paths
  for (let i = 0; i < 90; i++) { const x = Math.floor(rnd() * w), y = Math.floor(rnd() * h); if (onPath(x / PX, y / PX)) { put(x, y, hex('#6e4c2c')); put(x + 1, y, hex('#c9a172')); } }
  // ripples and lily pads in the stream
  for (let i = 0; i < 40; i++) { const x = Math.floor(rnd() * w), y = P0 + 2 + Math.floor(rnd() * (P1 - P0 - 4)); for (let k = 0; k < 4; k++) put(x + k, y, hex('#5a98d8')); }
  for (let i = 0; i < 7; i++) { const cx0 = Math.floor(rnd() * w), cy0 = P0 + 5 + Math.floor(rnd() * (P1 - P0 - 10)); if (BR.some(b => Math.abs(cx0 / PX - b) < BRW + .6)) continue; for (let yy = -2; yy <= 2; yy++) for (let xx = -3; xx <= 3; xx++) if (xx * xx / 9 + yy * yy / 4 <= 1 && !(xx > 0 && yy === 0)) put(cx0 + xx, cy0 + yy, hex(xx * xx + yy * yy < 3 ? '#4fae5a' : '#3a8a46')); }
  // bridges: planks across, rails at the sides
  for (const bx of BR) {
    const x0 = Math.round((bx - BRW) * PX), x1 = Math.round((bx + BRW) * PX), y0 = P0 - 4, y1 = P1 + 4;
    for (let y = y0; y < y1; y++) { const plank = Math.floor((y - y0) / 4), edge = (y - y0) % 4 === 3; for (let x = x0; x < x1; x++) put(x, y, hex(edge ? '#5b3a20' : plank % 2 ? '#a06c3c' : '#93613a')); if (!edge && rnd() < .3) put(x0 + Math.floor(rnd() * (x1 - x0)), y, hex('#b98048')); }
    for (let y = y0 - 2; y < y1 + 2; y++) for (const x of [x0 - 2, x0 - 1, x1, x1 + 1]) put(x, y, hex((x === x0 - 2 || x === x1 + 1) ? '#2e1d10' : '#6b4527'));
    for (const y of [y0 - 3, y1 + 1]) for (const x of [x0 - 3, x0 - 2, x0 - 1, x1, x1 + 1, x1 + 2]) { put(x, y, hex('#4e3220')); put(x, y + 1, hex('#4e3220')); }
  }
  g.putImageData(im, 0, 0);
  // a faint line across each half: the edge of where cards can go
  g.fillStyle = 'rgba(255,255,255,.08)'; for (let x = 0; x < w; x += 4) { g.fillRect(x, Math.round((RIVER1 + .5) * PX), 2, 1); g.fillRect(x, Math.round((RIVER0 - .5) * PX), 2, 1); }
}
// a stone keep with a lantern on top; the pixel sprite is cut once, the glow is drawn live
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
  const main = t.k === 'M', s = main ? 1.3 : 1, P = PAL[t.team === 0 ? 0 : 2];
  if (!t.dead) {
    const fl = 1 + .08 * Math.sin(T * 7 + t.id) + .04 * Math.sin(T * 17 + t.id * 3), ly = t.y - 1.15 * s;
    const halo = g.createRadialGradient(t.x, ly, .1, t.x, ly, 2.8 * s); halo.addColorStop(0, `rgba(${P.glow},${.38 * fl})`); halo.addColorStop(1, `rgba(${P.glow},0)`);
    g.fillStyle = halo; g.beginPath(); g.arc(t.x, ly, 2.8 * s, 0, TAU); g.fill();
  }
  drawSprite(g, towerSprite(t.team, main, t.dead), t.x, t.y - .6, 1, 1);
  if (t.dead) return;
  const ly = t.y - 1.15 * s, z = .18 * s * (1 + .2 * Math.sin(T * 11 + t.id));
  g.fillStyle = 'rgba(255,255,235,.95)'; g.fillRect(t.x - z / 2, ly - z * .65, z, z * 1.3);
  if (t.fl > 0) { g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(t.x - 1.2 * s, t.y - .6 * s, 2.4 * s, 1.7 * s); }
  const bw = 2.2 * s, by = t.y + 1.25 * s;
  g.fillStyle = '#120e18'; g.fillRect(t.x - bw / 2 - .08, by - .08, bw + .16, .36);
  g.fillStyle = '#3a2f3f'; g.fillRect(t.x - bw / 2, by, bw, .2);
  g.fillStyle = t.team === 0 ? '#ffc86b' : '#c98bff'; g.fillRect(t.x - bw / 2, by, bw * Math.max(0, t.hp / t.mh), .2);
  g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(t.x - bw / 2, by, bw * Math.max(0, t.hp / t.mh), .06);
  if (TS >= 14) { g.font = '800 .5px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = .12; g.strokeStyle = 'rgba(0,0,0,.75)'; const tx = String(Math.ceil(t.hp)); g.strokeText(tx, t.x, by + .55); g.fillStyle = '#fff'; g.fillText(tx, t.x, by + .55); }
}

/* ------------------------------------------------------------------ effects (both sides draw them) */
let fxAll = [], parts = [], banners = [], shake = 0;
function fx(e) { addFx(e); if (S && conn && role === 'host') S.fxOut.push(e); }
function addFx(e) {
  const now = performance.now() / 1000;
  if (e.k === 'die') { const P = PAL[e.o] || PAL[2]; for (let i = 0; i < (e.b ? 14 : 6); i++) { const a = Math.random() * TAU, v = .6 + Math.random() * 1.6; parts.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: now, life: .5 + Math.random() * .3, c: i % 2 ? P.a : P.c, r: .07 + Math.random() * .06 }); } if (now - (addFx.pop || 0) > .06) { addFx.pop = now; tone(220 + Math.random() * 80, .08, 'triangle', .04, .5); } }
  else if (e.k === 'tw') { shake = .45; for (let i = 0; i < 40; i++) { const a = Math.random() * TAU, v = 1 + Math.random() * 4; parts.push({ x: e.x, y: e.y - .8, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, t: now, life: .8 + Math.random() * .6, c: i % 3 ? (e.team === 0 ? '#ffc86b' : '#c98bff') : '#fff', r: .1 + Math.random() * .1 }); } fxAll.push({ k: 'ring', x: e.x, y: e.y - .6, t: now, life: .7, r: 3.5, c: '255,240,200' }); noise(.6, .45); tone(90, .6, 'sawtooth', .07, .4); }
  else if (e.k === 'land') { const d = CARDS[e.c]; fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .45, r: d.rad, c: e.c === 'cracker' ? '255,245,120' : e.c === 'freeze' ? '170,240,255' : e.c === 'meteor' ? '255,140,60' : '255,210,90' }); if (e.c === 'cracker') { fxAll.push({ k: 'bolt', x: e.x, y: e.y, t: now, life: .25 }); tone(900, .15, 'square', .05, .3); }
    else if (e.c === 'freeze') { for (let i = 0; i < 26; i++) { const a = Math.random() * TAU, v = Math.random() * 2.5; parts.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, t: now, life: .7, c: i % 2 ? '#bff4ff' : '#ffffff', r: .08 }); } tone(1200, .4, 'sine', .05, .5); }
    else if (e.c === 'meteor') { shake = .5; for (let i = 0; i < 34; i++) { const a = Math.random() * TAU, v = 1 + Math.random() * 3.5; parts.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.5, t: now, life: .8, c: ['#ff7a2a', '#ffd23f', '#6b4a3a'][i % 3], r: .1 }); } noise(.7, .5); tone(70, .6, 'sawtooth', .07, .5); } else { for (let i = 0; i < 22; i++) { const a = Math.random() * TAU, v = Math.random() * 3; parts.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: now, life: .5, c: i % 2 ? '#fff6a8' : '#ffd23f', r: .08 }); } noise(.35, .3); } shake = Math.max(shake, .15); }
  else if (e.k === 'heal') { for (let i = 0; i < 6; i++) parts.push({ x: e.x + (Math.random() - .5) * 2.4, y: e.y + (Math.random() - .5) * 2.4, vx: 0, vy: -1.6, t: now, life: .55, c: i % 2 ? '#8dff8a' : '#e6ffd8', r: .07 }); if (now - (addFx.hl || 0) > .5) { addFx.hl = now; tone(880, .08, 'sine', .02, 1.3); } }
  else if (e.k === 'boom') { fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .3, r: 1.3, c: '255,160,80' }); if (now - (addFx.bm || 0) > .1) { addFx.bm = now; noise(.12, .12); } }
  else if (e.k === 'dep') { fxAll.push({ k: 'ring', x: e.x, y: e.y, t: now, life: .5, r: 1, c: (PAL[e.o] || PAL[2]).glow }); if (e.o !== 2) tone(e.o ? 660 : 520, .12, 'sine', .06, 1.4); }
  else if (e.k === 'cast') { if (e.o !== 2) tone(760, .15, 'triangle', .05, 1.5); }
  else if (e.k === 'ban') { banners.push({ txt: e.b, t: now }); tone(e.b === 'ot' ? 330 : 520, .3, 'triangle', .07, 1.5); tone(e.b === 'ot' ? 440 : 780, .35, 'triangle', .06, 1.2, .15); }
  else if (e.k === 'end') { const w = e.r === 'win'; [0, .15, .3].forEach((d, i) => tone(w ? [523, 659, 784][i] : [392, 330, 262][i], .35, 'triangle', .08, 1, d)); }
  if (parts.length > 260) parts.splice(0, parts.length - 260);
}

/* ------------------------------------------------------------------ sound */
let AC = null, soundOn = true;
try { soundOn = localStorage.getItem('ll-sound') !== 'off'; } catch (e) {}
function audio() { if (!AC && soundOn) try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} if (AC && AC.state === 'suspended') AC.resume().catch(() => {}); }
function tone(f, d, type = 'sine', v = .08, slide = 1, delay = 0) {
  if (!soundOn || !AC) return; try { const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (slide !== 1) o.frequency.exponentialRampToValueAtTime(Math.max(30, f * slide), t + d);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g).connect(AC.destination); o.start(t); o.stop(t + d); } catch (e) {}
}
function noise(d, v = .3) {
  if (!soundOn || !AC) return; try { const b = AC.createBuffer(1, AC.sampleRate * d, AC.sampleRate), c = b.getChannelData(0); for (let i = 0; i < c.length; i++) c[i] = (Math.random() * 2 - 1) * (1 - i / c.length) ** 2;
    const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = b; f.type = 'lowpass'; f.frequency.value = 700; g.gain.value = v; s.connect(f).connect(g).connect(AC.destination); s.start(); } catch (e) {}
}

/* ------------------------------------------------------------------ rendering */
function resize() {
  DPR = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  const top = $('#top').hidden ? 0 : $('#top').offsetHeight, bot = $('#bar').hidden ? 0 : $('#bar').offsetHeight;
  TS = Math.max(4, Math.min(W / FW, (H - top - bot - 4) / FH)); OX = (W - TS * FW) / 2; OY = top + Math.max(0, (H - top - bot - TS * FH) / 2);
  drawBg(); barKey = '';
}
addEventListener('resize', resize);
const flies = Array.from({ length: 14 }, (_, i) => ({ x: (i * 7.3) % FW, y: (i * 11.7) % FH, p: i * 1.7 }));
function render(v, now) {
  const T = now / 1000, g = cx;
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.fillStyle = '#0b1117'; g.fillRect(0, 0, W, H);
  let sx = 0, sy = 0; if (shake > 0) { sx = (Math.random() - .5) * shake * 12; sy = (Math.random() - .5) * shake * 12; }
  g.imageSmoothingEnabled = false;
  g.drawImage(bgC, OX + sx, OY + sy, FW * TS, FH * TS);
  g.save(); g.translate(OX + sx, OY + sy); g.scale(TS, TS);
  // the stream moves
  g.fillStyle = 'rgba(160,210,255,.35)';
  for (let i = 0; i < 9; i++) { const x = Math.round((((T * .6 + i * 2.1) % (FW + 2)) - 1) * 8) / 8, y = RIVER0 + .375 + (i % 3) * .5; if (Math.abs(x - BR[0]) < BRW + .5 || Math.abs(x - BR[1]) < BRW + .5) continue; g.fillRect(x, y, .625, .125); }
  // where a picked card can go
  const myTeam = 0, selK = selKey(v);
  if (selK && CARDS[selK].kind !== 'spell') {
    g.fillStyle = 'rgba(5,6,14,.42)';
    for (const l of [0, 1]) { const open = v.towers[3 + l].dead, x0 = l ? 9 : 0; g.fillRect(x0, 0, 9, open ? 9.5 : RIVER1 + .5); }
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.setLineDash([.3, .25]); g.lineWidth = .06;
    for (const l of [0, 1]) { const open = v.towers[3 + l].dead, x0 = l ? 9 : 0, y = open ? 9.5 : RIVER1 + .5; ln(g, x0, y, x0 + 9, y); }
    g.setLineDash([]);
  }
  // spells on the way
  for (const c of v.casts) {
    const d = CARDS[c.k], k = 1 - c.t / d.delay;
    g.strokeStyle = `rgba(255,230,120,${.25 + .3 * k})`; g.lineWidth = .06; g.setLineDash([.25, .2]); g.beginPath(); g.arc(c.x, c.y, d.rad, 0, TAU); g.stroke(); g.setLineDash([]);
    if (c.k === 'fire') for (let i = 0; i < 16; i++) { const a = i * 2.39996, r = d.rad * Math.sqrt(((i * .618) % 1)), fy = (1 - k) * 4 + (i % 4) * .4; g.fillStyle = ['#fff6a8', '#ff7ad1', '#7ae0ff', '#ffd23f'][i % 4]; g.fillRect(c.x + Math.cos(a) * r - .1, c.y + Math.sin(a) * r - fy - .1, .2, .2); }
    if (c.k === 'meteor') drawSprite(g, sprite('meteor', 2, 0, 0), c.x - (1 - k) * 3, c.y - (1 - k) * 7, 1, 1.8);
  }
  for (const t of v.towers) drawTower(g, t, T);
  // ground first, flyers on top
  g.lineWidth = .05;
  for (const pass of [0, 1]) {
    for (const u of v.units) {
      const air = !!CARDS[u.k].air; if (air !== !!pass) continue;
      const lift = air ? .5 + .06 * Math.sin(T * 3 + u.id) : 0, d = CARDS[u.k];
      g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.ellipse(u.x + .05, u.y + .12, d.r * VS * (air ? .7 : 1), d.r * VS * (air ? .45 : .7), 0, 0, TAU); g.fill();
      const sp = sprite(u.k, u.o, Math.floor(T * 7 + u.id * .7) & 3, u.a > 0 ? 1 : 0), f = d.kind === 'bld' || Math.cos(u.ang) >= -.15 ? 1 : -1;
      if (u.dep > 0) g.globalAlpha = .55;
      drawSprite(g, sp, u.x, u.y - lift, f, VS);
      if (u.fl > 0) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = .5; drawSprite(g, sp, u.x, u.y - lift, f, VS); g.globalCompositeOperation = 'source-over'; }
      if (u.sl) { g.globalAlpha = .9; g.fillStyle = '#9feaff'; for (let i = 0; i < 3; i++) g.fillRect(u.x - .3 + i * .25, u.y - lift + .25 + ((T * 2 + i) % 1) * -.5, .12, .12); }
      g.globalAlpha = 1;
      if (u.dep > 0) { g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = .07; g.beginPath(); g.arc(u.x, u.y - lift, d.r * VS + .15, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - u.dep / (u.dep0 || 1))); g.stroke(); }
      if (u.st) { g.fillStyle = '#fff36b'; for (let i = 0; i < 3; i++) { const a = T * 6 + i * 2.1; g.fillRect(u.x + Math.cos(a) * d.r - .06, u.y - lift - d.r - .16 + Math.sin(a) * .1, .12, .12); } }
      if (u.hp < .995 && u.dep <= 0) { const bw = Math.max(.6, d.r * 1.7), by = u.y - lift - d.r * VS - .3; g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(u.x - bw / 2 - .03, by - .03, bw + .06, .16); g.fillStyle = u.o === 2 ? '#c98bff' : PAL[u.o].a; g.fillRect(u.x - bw / 2, by, bw * Math.max(0, u.hp), .1); }
    }
  }
  // what flies through the air (as little pixel blocks)
  const blk = (x, y, z, c) => { g.fillStyle = c; g.fillRect(x - z / 2, y - z / 2, z, z); };
  for (const p of v.pj) {
    const k = PJK[p.k] || p.k;
    if (k === 'bolt') { blk(p.x, p.y, .36, p.team === 0 ? 'rgba(255,200,110,.5)' : 'rgba(190,130,255,.5)'); blk(p.x, p.y, .16, '#fff'); }
    else if (k === 'stone') blk(p.x, p.y, .16, '#b9bec8');
    else if (k === 'mortar') { blk(p.x, p.y, .28, '#9a5b32'); blk(p.x, p.y - .2, .14, '#ffb347'); }
    else if (k === 'flame') { blk(p.x, p.y, .36, 'rgba(255,140,40,.6)'); blk(p.x, p.y, .18, '#fff0a0'); }
    else if (k === 'ice') { blk(p.x, p.y, .26, 'rgba(140,230,255,.7)'); blk(p.x, p.y, .12, '#fff'); }
    else if (k === 'boulder') { blk(p.x, p.y, .4, '#20161e'); blk(p.x, p.y, .3, '#8a8f99'); blk(p.x - .06, p.y - .06, .1, '#c4c8d0'); }
    else if (k === 'dart') { blk(p.x, p.y, .12, '#e8d8b0'); blk(p.x - .1, p.y + .1, .1, '#8a5a33'); }
    else blk(p.x, p.y, .12, '#ffd84a');
  }
  // the guest's own cards on their way to the host
  for (const q of v.ghosts || []) {
    const d = CARDS[q.k]; g.save(); g.globalAlpha = .45;
    if (d.kind === 'spell') { g.strokeStyle = '#fff'; g.lineWidth = .07; g.setLineDash([.25, .2]); g.beginPath(); g.arc(q.x, q.y, d.rad, 0, TAU); g.stroke(); g.setLineDash([]); }
    else { drawSprite(g, sprite(q.k, myIdx(), 0, 0), q.x, q.y, 1, VS); g.globalAlpha = .9; g.strokeStyle = '#fff'; g.lineWidth = .07; g.beginPath(); g.arc(q.x, q.y, d.r * VS + .15, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, (now - q.t0) / 1000)); g.stroke(); }
    g.restore();
  }
  // aiming a card (mouse hover or a drag)
  if (selK && aim) {
    const d = CARDS[selK], ok = canPlace(v.towers, myTeam, selK, aim.x, aim.y);
    g.save(); g.globalAlpha = .5;
    if (d.kind === 'spell') { g.strokeStyle = '#fff'; g.lineWidth = .07; g.beginPath(); g.arc(aim.x, aim.y, d.rad, 0, TAU); g.stroke(); }
    else { drawSprite(g, sprite(selK, myIdx(), 0, 0), aim.x, aim.y, 1, VS); if (!ok) { g.globalAlpha = .8; g.strokeStyle = '#ff5a5a'; g.lineWidth = .1; ln(g, aim.x - .5, aim.y - .5, aim.x + .5, aim.y + .5); ln(g, aim.x + .5, aim.y - .5, aim.x - .5, aim.y + .5); } }
    g.restore();
  }
  // effects
  const nowS = now / 1000;
  fxAll = fxAll.filter(f => nowS - f.t < f.life);
  for (const f of fxAll) {
    const k = Math.max(0, (nowS - f.t) / f.life);
    if (f.k === 'ring') { g.strokeStyle = `rgba(${f.c},${(1 - k) * .8})`; g.lineWidth = .12 * (1 - k) + .02; g.beginPath(); g.arc(f.x, f.y, f.r * (.3 + .7 * k), 0, TAU); g.stroke(); }
    else if (f.k === 'bolt') { g.strokeStyle = `rgba(255,250,170,${1 - k})`; g.lineWidth = .12; g.beginPath(); let x = f.x + .3, y = f.y - 6; g.moveTo(x, y); for (let i = 0; i < 6; i++) { x = f.x + (Math.random() - .5) * .9; y += 1; g.lineTo(x, y); } g.stroke(); }
  }
  parts = parts.filter(p => nowS - p.t < p.life);
  for (const p of parts) { const a = Math.max(0, nowS - p.t), k = a / p.life; g.globalAlpha = 1 - k; g.fillStyle = p.c; const z = p.r * 2 * (1 - k * .4); g.fillRect(p.x + p.vx * a - z / 2, p.y + p.vy * a + a * a * 1.5 - z / 2, z, z); }
  g.globalAlpha = 1;
  // fireflies over the meadow
  for (const f of flies) { const x = (f.x + Math.sin(T * .3 + f.p) * 1.5 + FW) % FW, y = (f.y + Math.cos(T * .23 + f.p) * 1.2 + FH) % FH, a = .35 + .35 * Math.sin(T * 2 + f.p); g.fillStyle = `rgba(255,250,170,${a})`; g.fillRect(Math.round(x * 8) / 8, Math.round(y * 8) / 8, .125, .125); }
  g.restore();
  if (shake > 0) shake = Math.max(0, shake - (now - (render.last || now)) / 1000 * 1.2);
  render.last = now;
  // a banner across the stream
  banners = banners.filter(b => nowS - b.t < 2.2);
  for (const b of banners) {
    const k = (nowS - b.t) / 2.2, y = OY + 15 * TS, a = k < .15 ? k / .15 : k > .8 ? (1 - k) / .2 : 1;
    g.globalAlpha = a; g.fillStyle = 'rgba(10,8,20,.75)'; g.fillRect(0, y - 22, W, 44);
    g.fillStyle = b.txt === 'ot' ? '#ff8a8a' : b.txt === 'go' ? '#ffd27a' : '#ff9ae0'; g.font = '800 24px "Baloo 2", system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(U(b.txt), W / 2, y + 2); g.globalAlpha = 1;
  }
}

/* ------------------------------------------------------------------ the views both sides draw */
const myIdx = () => role === 'guest' ? 1 : 0;
function hostView() {
  const me = S.pl[0], mate = S.pl[1];
  return { left: S.left, ot: S.ot, dbl: S.dbl, ph: S.ph, pz: S.paused, res: S.res, df: S.df, cr: S.cr,
    towers: S.towers, units: S.units.map(u => ({ id: u.id, k: u.k, x: u.x, y: u.y, hp: u.hp / u.mh, o: u.o, ang: u.ang, a: u.a, dep: u.dep, dep0: u.dep0, st: u.stun > 0, sl: u.slow > 0, fl: u.fl })),
    pj: S.pj, casts: S.casts, me: { e: me.e, hand: me.hand, nx: me.q[0] }, mate: mate ? { n: mate.name, e: mate.e, off: role === 'host' && !(conn && conn.open) } : null };
}
function snap() {
  const Uu = [], PJ = [], C = [];
  for (const u of S.units) Uu.push(u.id, CK.indexOf(u.k), r2(u.x), r2(u.y), Math.ceil(u.hp / u.mh * 100), u.o, Math.round(((u.ang % TAU) + TAU) % TAU / TAU * 32) & 31, (u.a > 0 ? 1 : 0) | (u.stun > 0 ? 2 : 0) | (u.fl > 0 ? 4 : 0) | (u.slow > 0 ? 128 : 0) | (u.dep > 0 ? Math.max(1, Math.round(u.dep / (u.dep0 || 1) * 15)) << 3 : 0), u.dep > 0 ? r2(u.dep0) : 0);
  for (const p of S.pj) PJ.push(p.id, PJK.indexOf(p.k), r2(p.x), r2(p.y), p.team);
  for (const c of S.casts) C.push(CK.indexOf(c.k), r2(c.x), r2(c.y), r2(c.t));
  const g = S.pl[1], h = S.pl[0];
  return { t: 's', ak: hostSeq, hq: lastSeen ? Math.min(99, Math.round((Date.now() - lastSeen) / 100)) : 0, L: r2(S.left), ot: S.ot ? 1 : 0, db: S.dbl ? 1 : 0, ph: S.ph, pz: S.paused, res: S.res, df: S.df, cr: S.cr,
    tw: S.towers.map(t => t.dead ? -1 : Math.ceil(t.hp)), fl: S.towers.map(t => t.fl > 0 ? 1 : 0), U: Uu, PJ, C, FX: S.fxOut.slice(-40),
    me: g ? { e: r2(g.e), h: g.hand.map(k => CK.indexOf(k)), nx: CK.indexOf(g.q[0]) } : null, mate: { n: h.name, e: r2(h.e) } };
}
const TW0 = mkTowers();
function decode(m) {
  const towers = TW0.map((t, i) => Object.assign({}, t, { hp: Math.max(0, m.tw[i]), dead: m.tw[i] < 0, fl: m.fl ? m.fl[i] : 0 }));
  const units = [], pj = [], casts = [];
  for (let i = 0; i < m.U.length; i += 9) { const f = m.U[i + 7], dq = (f >> 3) & 15, d0 = m.U[i + 8] || 1; units.push({ id: m.U[i], k: CK[m.U[i + 1]], x: m.U[i + 2], y: m.U[i + 3], hp: m.U[i + 4] / 100, o: m.U[i + 5], ang: m.U[i + 6] / 32 * TAU, a: f & 1 ? .15 : 0, st: !!(f & 2), sl: !!(f & 128), fl: f & 4 ? .1 : 0, dep: dq ? dq / 15 * d0 : 0, dep0: d0 }); }
  for (let i = 0; i < m.PJ.length; i += 5) pj.push({ id: m.PJ[i], k: PJK[m.PJ[i + 1]], x: m.PJ[i + 2], y: m.PJ[i + 3], team: m.PJ[i + 4] });
  for (let i = 0; i < m.C.length; i += 4) casts.push({ k: CK[m.C[i]], x: m.C[i + 1], y: m.C[i + 2], t: m.C[i + 3] });
  return { left: m.L, ot: !!m.ot, dbl: !!m.db, ph: m.ph, pz: m.pz, res: m.res, df: m.df, cr: m.cr, towers, units, pj, casts,
    meRaw: m.me ? { e: m.me.e, hand: m.me.h.map(i => CK[i]), nx: CK[m.me.nx] } : null, mate: m.mate ? { n: m.mate.n, e: m.mate.e } : null };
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
    const r = cur.meRaw, hand = r.hand.slice(); let nx = r.nx, e = Math.min(EMAX, r.e + el / EREGEN * (cur.dbl ? 2 : 1));
    for (const q of pend) { const i = hand[q.s] === q.k ? q.s : hand.indexOf(q.k); if (i < 0) continue; hand[i] = nx || null; nx = null; e -= CARDS[q.k].c; }
    me = { e: Math.max(0, e), hand, nx };
  }
  return Object.assign({}, cur, { units, pj, left: cur.left - (live ? el : 0), casts: cur.casts.map(c => Object.assign({}, c, { t: Math.max(0, c.t - el) })), me, ghosts: pend });
}

/* ------------------------------------------------------------------ the card bar and the top bar */
let sel = -1, aim = null, V = null;
const selKey = v => sel >= 0 && v && v.me && v.me.hand[sel] || null;
const cardsEl = $('#cards');
const cardEls = [0, 1, 2, 3].map(i => { const b = document.createElement('button'); b.type = 'button'; b.className = 'card'; b.dataset.i = i; b.innerHTML = '<span class="pic"><img alt=""></span><span class="nm"></span><b></b><i></i>'; cardsEl.appendChild(b); return b; });
let barKey = '', lastClock = '', lastCr = '', lastMate = '';
function hud(v) {
  const L = Math.max(0, v.left), m = Math.floor(L / 60), s = Math.floor(L % 60), ct = (v.ot ? '+' : '') + m + ':' + String(s).padStart(2, '0');
  if (ct !== lastClock) { if (!!v.ot !== lastClock.startsWith('+')) lastCr = ''; lastClock = ct; const c = $('#clock'); c.textContent = ct; c.className = v.ot ? 'ot' : v.dbl ? 'dbl' : ''; $('#bar').classList.toggle('x2', !!v.dbl); }
  const cr = v.cr.join() + LANG + v.df; if (cr !== lastCr) { lastCr = cr; $('#crUs').textContent = v.cr[0]; $('#crThem').textContent = v.cr[1]; $('#aiTag').textContent = U('aiTag', { d: U('d_' + (v.df || 'normal')) }); $('#usTag').textContent = U(v.mate ? 'usTag2' : 'usTag'); $('#clockL').textContent = U(v.ot ? 'otL' : 'timeL'); }
  const mt = v.mate ? `${myIdx() ? 'p0' : ''}|${v.mate.off ? 1 : 0}|${v.mate.n} ⚡${Math.floor(v.mate.e)}` : '';
  if (mt !== lastMate) { lastMate = mt; const el = $('#mate'); el.hidden = !v.mate; if (v.mate) { el.textContent = `${v.mate.n} ${v.mate.off ? '· ' + U('mateOff') : '⚡' + Math.floor(v.mate.e)}`; el.className = 'mate' + (myIdx() ? ' p0' : '') + (v.mate.off ? ' off' : ''); } }
  const me = v.me; if (!me) return;
  $('#eFill').style.width = (me.e / EMAX * 100).toFixed(1) + '%';
  const en = String(Math.floor(me.e)); if ($('#eNum').textContent !== en) $('#eNum').textContent = en;
  const o = myIdx(), key = me.hand.join() + '|' + me.nx + '|' + sel + '|' + o + '|' + LANG;
  if (key !== barKey) {
    barKey = key;
    me.hand.forEach((k, i) => { const b = cardEls[i]; b.classList.toggle('unk', !k); b.classList.toggle('sel', i === sel && !!k); b.classList.toggle('p1', o === 1); b.querySelector('img').src = k ? portrait(k, o) : ''; b.querySelector('img').style.visibility = k ? '' : 'hidden'; b.querySelector('b').textContent = k ? CARDS[k].c : ''; b.querySelector('.nm').textContent = k ? CNm(k) : ''; b.title = k ? CNm(k) : ''; b.dataset.kind = k ? CARDS[k].kind : ''; });
    const ni = $('#nextImg'); ni.src = me.nx ? portrait(me.nx, o) : portrait('fire', o); ni.classList.toggle('unk', !me.nx);
  }
  me.hand.forEach((k, i) => { const b = cardEls[i], c = k ? CARDS[k].c : 99, f = c > me.e ? (1 - me.e / c) * 100 : 0, fs = f.toFixed(0) + '%'; if (b._f !== fs) { b._f = fs; b.querySelector('i').style.height = fs; b.classList.toggle('poor', f > 0); } });
  $('#pausePane').hidden = !(v.pz && v.ph === 'play');
  if (v.pz) { const t = U('pausedBy', { p: v.pz }); if ($('#pauseBy').textContent !== t) $('#pauseBy').textContent = t; }
  const over = v.ph === 'over'; $('#endPane').hidden = !over;
  if (over) {
    const k = v.res + LANG + v.cr.join();
    if ($('#endPane')._k !== k) { $('#endPane')._k = k; $('#endTitle').textContent = U(v.res || 'draw'); $('#endTitle').style.color = v.res === 'win' ? '#ffcf7a' : v.res === 'lose' ? '#c98bff' : '#fff'; $('#endSub').textContent = U('endSub', { a: v.cr[0], b: v.cr[1], d: U('d_' + (v.df || 'normal')) }); }
  }
}
let toastT = 0;
function toast(msg, warn) { const el = $('#toast'); el.textContent = msg; el.style.color = warn ? '#ffb3a0' : ''; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 2200); }

/* ------------------------------------------------------------------ input */
function toTile(px, py) { return { x: (px - OX) / TS, y: (py - OY) / TS }; }
const inField = p => p.x >= 0 && p.x <= FW && p.y >= 0 && p.y <= FH;
function pickCard(i) {
  const v = V; if (!v || !v.me) return; const k = v.me.hand[i];
  if (!k) return toast(U('no_wait'));
  sel = sel === i ? -1 : i; audio(); barKey = '';
  if (sel >= 0) tone(CARDS[k].c > v.me.e ? 200 : 440, .06, 'sine', .03);
}
function tryPlay(p) {
  const v = V; if (!v || !v.me || sel < 0 || v.ph !== 'play') return;
  const k = v.me.hand[sel]; if (!k) return;
  if (v.pz) return toast(U('no_paused'), true);
  if (CARDS[k].c > v.me.e + .001) { toast(U('no_energy'), true); tone(160, .1, 'square', .04); return; }
  if (!canPlace(v.towers, 0, k, p.x, p.y)) { toast(U('no_zone'), true); tone(160, .1, 'square', .04); return; }
  act({ t: 'play', s: sel, k, x: r2(p.x), y: r2(p.y) });
  sel = -1; aim = null; barKey = '';
}
let drag = null;
cardsEl.addEventListener('pointerdown', e => {
  const b = e.target.closest('.card'); if (!b) return; e.preventDefault();
  const i = +b.dataset.i, was = sel === i; pickCard(i);
  if (!was && sel === i) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
});
addEventListener('pointermove', e => {
  if (drag && e.pointerId === drag.id) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 14) drag.moved = true; if (drag.moved) { const p = toTile(e.clientX, e.clientY); aim = inField(p) && e.clientY < $('#bar').getBoundingClientRect().top ? p : null; } return; }
  if (e.pointerType === 'mouse' && sel >= 0) { const p = toTile(e.clientX, e.clientY); aim = inField(p) ? p : null; }
});
addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null;
  if (d.moved) { const p = toTile(e.clientX, e.clientY); if (inField(p) && e.clientY < $('#bar').getBoundingClientRect().top) tryPlay(p); aim = null; }
});
addEventListener('pointercancel', () => { drag = null; });
cv.addEventListener('pointerdown', e => {
  if (!playing()) return; audio();
  const p = toTile(e.clientX, e.clientY); if (!inField(p)) return;
  if (sel >= 0) tryPlay(p);
});
addEventListener('keydown', e => {
  if (!playing()) return;
  const n = /^Digit([1-4])$/.exec(e.code); if (n) pickCard(+n[1] - 1);
  if (e.code === 'Escape') { if (sel >= 0) { sel = -1; barKey = ''; } else act({ t: 'pause' }); }
});
$('#pauseBtn').onclick = () => act({ t: 'pause' });
$('#resumeBtn').onclick = () => act({ t: 'pause' });
$('#againBtn').onclick = () => act({ t: 'again' });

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
  else if (a.t === 'again') { if (S.ph === 'over') newGame(S.pl.map(p => ({ n: p.name, deck: p.deck, g: p.g })), S.df); }
}
const playing = () => !$('#bar').hidden;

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
  ['sLobby', 'sWait'].forEach(s => { $('#' + s).hidden = s !== id; });
  const game = id === 'game'; $('#top').hidden = $('#bar').hidden = !game;
  if (!game) { $('#pausePane').hidden = $('#endPane').hidden = true; }
  sel = -1; aim = null; barKey = ''; lastClock = lastCr = lastMate = ''; resize();
}
let lobbyKey = null, lobbyArgs = null, lobbyErr = false;
function lobbyMsg(k, err, a) { lobbyKey = k; lobbyErr = !!err; lobbyArgs = a; const m = $('#lobbyMsg'); m.textContent = k ? U(k, a) : ''; m.classList.toggle('err', lobbyErr); }
function reset() { try { conn && conn.close(); peer && peer.destroy(); } catch (e) {} peer = conn = null; pend = []; actQ = []; RTT = 0; LK = ''; S = null; lastSeen = 0; guestLost = null; G = { prev: null, cur: null, at: 0, iv: 0, sendT: 0 }; }
function deckOk() { if (myDeck.length === 8) return true; lobbyMsg('deckNeed', true, { n: myDeck.length }); return false; }
function startSolo() { if (!deckOk()) return; reset(); role = 'solo'; newGame([{ n: myName, deck: myDeck }], myDiff); show('game'); }
// the room code is kept for 3 hours, so a reload keeps the link you already sent working
function savedCode() { try { const r = JSON.parse(localStorage.getItem('ll-room') || 'null'); if (r && Date.now() - r.t < 3 * 3600e3 && /^[a-z0-9]{4}$/.test(r.c)) return r.c; } catch (e) {} return null; }
function keepCode(c) { try { localStorage.setItem('ll-room', JSON.stringify({ c, t: Date.now() })); } catch (e) {} }
let hostCode = null, holdN = 0, netN = 0, gNet = 0;
const knownCodes = new Set();
function host(want) {
  if (!deckOk()) return;
  const code = want || savedCode() || Array.from({ length: 4 }, () => CODE_AB[Math.floor(Math.random() * CODE_AB.length)]).join('');
  const again = code === hostCode, keep = again && role === 'host' && S ? S : null;    // the link died mid-battle: keep playing while the room comes back
  reset(); role = 'host'; hostCode = code; if (keep) S = keep; if (!again) { holdN = 0; lobbyMsg('connecting'); }
  const id = PREFIX + code, me = peer = new DualPeer(id, PEER_OPTS);
  me.on('open', () => { knownCodes.add(code); holdN = 0; netN = 0; keepCode(code); $('#roomCode').textContent = code.toUpperCase(); $('#invite').value = location.origin + '/play/lanterns/?room=' + code; $('#shareBtn').hidden = !navigator.share; lobbyMsg(null); if (!S) show('sWait'); });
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
      lastSeen = Date.now();
      if (d.t === 'join') {
        hostSeq = typeof d.n0 === 'number' ? d.n0 : -1;
        const deck = validDeck(d.deck) ? d.deck : DEF_DECK, nm = clean(d.name);
        if (S && S.pl[1]) { S.pl[1].name = nm; S.pl[1].g = d.g; }
        else if (S) { S.pl.push(mkHand(deck, { name: nm, g: d.g })); aiTune(); }
        else { newGame([{ n: myName, deck: myDeck }, { n: nm, deck, g: d.g }], myDiff); show('game'); }
        if (mateWas !== nm) toast(U('mateIn', { p: nm })); mateWas = nm;
        try { c.send(snap()); S.fxOut = []; } catch (e) {}
      }
      else if (d.t === 'ping') { if (d.k != null) try { c.send({ t: 'pong', k: d.k }); } catch (e) {} }
      else if (d.t === 'pong') gotPong(d.k);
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
function dropGuest(c) {
  if (c !== conn) return; conn = null; try { c.close(); } catch (e) {}
  if (S && S.pl[1]) toast(U('mateLeft', { p: S.pl[1].name }), true);
}
function hostWatch() {
  if (role !== 'host' || !hostCode || conn && conn.open) return;
  if (!peer || peer.destroyed) { if (knownCodes.has(hostCode)) host(hostCode); }
  else if (peer.disconnected && !peer._rcT) { try { peer.reconnect(); } catch (e) {} }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) hostWatch(); });
addEventListener('pageshow', hostWatch);
setInterval(hostWatch, 5000);
function rejoin(room) { reset(); role = null; show('sLobby'); buildLobby(); join(room); lobbyMsg('rejoining'); }
function join(room) {
  reset(); role = 'guest'; lobbyMsg('connecting');
  const id = PREFIX + room.toLowerCase(), me = peer = new DualPeer(PEER_OPTS), t0 = Date.now(); let joined = false, retry = null, stuckN = 0, busyN = 0;
  const ok = () => peer === me && !me.destroyed;
  const fail = (k, a) => { if (!ok()) return; clearTimeout(retry); reset(); role = null; show('sLobby'); lobbyMsg(k, true, a); buildLobby(); };
  const again = m => { if (!ok() || joined || conn && conn.open) return; if (Date.now() - t0 > 600000) return fail(stuckN ? 'natErr' : 'roomClosed'); lobbyMsg(m || (stuckN >= 2 ? 'natErr' : 'waitHost')); clearTimeout(retry); retry = setTimeout(attempt, 3000); };
  // if the direct link does not open in a while, also try through the relay; whichever opens first is used
  let hub = null, rc = null;
  const useRelay = () => { if (!ok() || joined || rc && !rc._closed) return; hub = hub || relayHub(me, 'll1'); const c = rc = hub.dial(id); bindGuest(c); };
  function attempt() {
    if (!ok() || joined || conn && conn.open) return;
    if (me.disconnected) return again();
    try { conn && !conn.relay && conn.close(); } catch (e) {}
    const c = conn = me.connect(id, { reliable: true });
    setTimeout(() => { if (!c.open) useRelay(); }, 14000);
    const stuck = setTimeout(() => { if (c === conn && !c.open) { stuckN++; again(); } }, 12000);
    const pc = c.peerConnection; if (pc) pc.addEventListener('iceconnectionstatechange', () => { if (pc.iceConnectionState === 'failed' && c === conn && !c.open) { clearTimeout(stuck); stuckN = Math.max(2, stuckN + 1); again('natErr'); } });
    c.on('open', () => clearTimeout(stuck));
    bindGuest(c);
  }
  function bindGuest(c) {
    c.on('open', () => {
      if (conn && conn.open && conn !== c) { c.close(); return; }
      conn = c; lobbyMsg('joinedWait'); c.send({ t: 'join', name: myName, deck: myDeck, g: GID, n0: actQ.length ? actQ[0].n - 1 : actSeq });
    });
    c.on('data', d => {
      if (!d || c !== conn) return;
      lastSeen = Date.now();
      if (d.t === 'no') { toast(U('no_' + d.r), true); return; }
      if (d.t === 'ping') { if (d.k != null) try { c.send({ t: 'pong', k: d.k }); } catch (e) {} return; }
      if (d.t === 'pong') { gotPong(d.k); return; }
      if (d.t === 'busy') { if (busyN++ < 6) { try { c.close(); } catch (e) {} conn = null; return again('rejoining'); } return fail('full'); }
      if (d.t === 's') {
        if (d.ak != null) { actQ = actQ.filter(q => q.n > d.ak); pend = pend.filter(q => q.n > d.ak); }
        // the game arrives but the host has not heard us for 4 s: the link works one way only, so make a new one
        if (joined && d.hq >= 40) { const tn = performance.now(); c._hq0 = c._hq0 || tn; if (tn - c._hq0 > 3000 && !c._oneWay) { c._oneWay = true; try { c.close(); } catch (e) {} return; } } else c._hq0 = 0;
        if (!joined) { joined = true; gNet = 0; clearTimeout(retry); lobbyMsg(null); show('game'); try { localStorage.setItem('ll-last', JSON.stringify({ c: room.toLowerCase(), t: Date.now() })); } catch (e) {} guestLost = () => rejoin(room); }
        const v = decode(d);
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
// heartbeat: both sides ping every second. A phone stops the page while its owner is in another app,
// so wait 45 s of silence before deciding the other player is gone.
setInterval(() => {
  pingHud();
  if (!conn || !conn.open) return;
  try { conn.send({ t: 'ping', k: Math.round(performance.now()) }); } catch (e) {}
  // a hidden host page gets no animation frames: keep the guest's view fed
  if (role === 'host' && S && performance.now() - G.sendT > 1000 && backlog(conn) < 64000) try { conn.send(snap()); S.fxOut = []; } catch (e) {}
  if (!lastSeen || Date.now() - lastSeen < 45000) return;
  if (role === 'host') dropGuest(conn);
  else if (role === 'guest' && guestLost) guestLost();
}, 1000);

/* ------------------------------------------------------------------ main loop */
let last = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = now - (last || now), dt = Math.min(.05, raw / 1000); last = now;
  if (!playing()) return;
  if (role === 'solo' || role === 'host') {
    if (!S) return;
    if (dt > .025) { step(dt / 2); step(dt / 2); } else step(dt);
    if (role === 'host' && conn && conn.open && now - G.sendT > sendMs() && backlog(conn) < 24000) { G.sendT = now; try { conn.send(snap()); } catch (e) {} S.fxOut = []; }
    else if (!conn) S.fxOut = [];
    if (S.fxOut.length > 200) S.fxOut.splice(0, S.fxOut.length - 200);
    V = hostView(); render(V, now); hud(V);
  } else if (role === 'guest' && G.cur) {
    // a play the host has not confirmed for a while: say so, and send it again
    if (conn && conn.open) {
      actQ = actQ.filter(q => now - q.t0 < 5000);
      if (actQ.length && now - actQ[0].t0 > 1500 && !actQ[0].warned) { actQ[0].warned = 1; toast(U('slowNet'), true); }
      for (const q of actQ) if (now - q.at > 500) { q.at = now; try { conn.send({ t: 'act', n: q.n, a: q.a, lo: actQ[0].n - 1 }); } catch (e) {} }
    }
    V = guestView(now); render(V, now); hud(V);
  }
}
requestAnimationFrame(frame);

/* ------------------------------------------------------------------ lobby + language */
const q = new URLSearchParams(location.search);
let myDeck = DEF_DECK.slice(), myDiff = 'normal', infoK = null;
try { const d = JSON.parse(localStorage.getItem('ll-deck') || 'null'); if (Array.isArray(d) && d.every(k => CARDS[k])) myDeck = [...new Set(d)].slice(0, 8); } catch (e) {}
try { const d = localStorage.getItem('ll-diff'); if (DIFF[d]) myDiff = d; } catch (e) {}
try { $('#name').value = localStorage.getItem('mm-name') || ''; } catch (e) {}
function readName() { myName = clean($('#name').value); try { localStorage.setItem('mm-name', myName); } catch (e) {} audio(); }
function buildDiff() {
  const box = $('#diff'); box.innerHTML = DKEYS.map(k => `<button type="button" data-d="${k}" class="${k === myDiff ? 'sel' : ''}">${esc(U('d_' + k))}</button>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => { myDiff = b.dataset.d; try { localStorage.setItem('ll-diff', myDiff); } catch (e) {} buildDiff(); });
}
function buildDeck() {
  const box = $('#deck');
  box.innerHTML = CK.map(k => `<button type="button" class="dc ${CARDS[k].kind} ${myDeck.includes(k) ? 'sel' : ''}" data-k="${k}" title="${esc(CNm(k))}"><img alt="" src="${portrait(k, 0)}"><b>${CARDS[k].c}</b></button>`).join('');
  $('#deckN').textContent = myDeck.length + '/8';
  const k = infoK; $('#cinfo').innerHTML = k ? `<b>${esc(CNm(k))}</b> · ⚡${CARDS[k].c} · ${esc((CN[LANG][k] || CN.en[k])[1])}` : '';
  box.querySelectorAll('.dc').forEach(b => b.onclick = () => {
    const k = b.dataset.k; infoK = k;
    if (myDeck.includes(k)) myDeck = myDeck.filter(x => x !== k);
    else if (myDeck.length < 8) myDeck.push(k);
    else { buildDeck(); $('#cinfo').innerHTML += `<br><span style="color:#ffb3a0">${esc(U('deckFull'))}</span>`; return; }
    try { localStorage.setItem('ll-deck', JSON.stringify(myDeck)); } catch (e) {}
    if (myDeck.length === 8 && lobbyKey === 'deckNeed') lobbyMsg(null);
    buildDeck();
  });
}
function buildLobby() {
  buildDiff(); buildDeck();
  const b = $('#lobbyBtns'); b.innerHTML = '';
  const add = (k, cls, fn, a) => { const x = document.createElement('button'); x.type = 'button'; x.className = 'btn ' + cls; x.textContent = U(k, a); x.onclick = () => { readName(); fn(); }; b.appendChild(x); };
  const room = (q.get('room') || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
  if (room) { add('join', 'big', () => join(room)); if (!$('#lobbyMsg').textContent) lobbyMsg('invited', false, { c: room.toUpperCase() }); }
  let last = null; try { last = JSON.parse(localStorage.getItem('ll-last') || 'null'); } catch (e) {}
  const lastOk = !room && last && Date.now() - last.t < 3 * 86400e3 && /^[a-z0-9]{4}$/.test(last.c);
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
$('#copyBtn').onclick = async () => { const i = $('#invite'); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } $('#copyBtn').textContent = U('copied'); setTimeout(() => $('#copyBtn').textContent = U('copy'), 1500); };
$('#shareBtn').onclick = () => navigator.share({ title: 'Lantern Lanes', url: $('#invite').value }).catch(() => {});
// start alone while the room stays open: the partner takes the second seat when they arrive
$('#soloInstead').onclick = () => { if (role !== 'host' || S) return; newGame([{ n: myName, deck: myDeck }], myDiff); show('game'); };
setSound(); applyLang(); resize();
if (typeof Peer === 'undefined') lobbyMsg('libErr', true);
window.__ll = { get S() { return S; }, get V() { return V; }, get G() { return G; }, act, hostAct, step, snap: () => snap(), get role() { return role; }, get conn() { return conn; }, get pend() { return pend; }, canPlace, CARDS, spawn, sprite, newGame, AI_DECKS };   // for debugging in the console
})();
