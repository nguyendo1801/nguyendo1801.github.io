/* Meow Mines: a two-player card game played peer to peer (PeerJS / WebRTC).
   The player who opens the room ("host") runs the rules; the other player sends actions and receives their own view.
   Text is in English and Vietnamese; each player picks their own language. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const PREFIX = 'meowmines-v2-';
const NGUYEN = PREFIX + 'nguyendo1801';
const CODE_AB = 'abcdefghjkmnpqrstuvwxyz23456789', newCode = () => Array.from({ length: 4 }, () => CODE_AB[Math.floor(Math.random() * CODE_AB.length)]).join('');
// STUN finds a direct path; a TURN relay is needed when both networks are strict (mobile data).
const TURN = [];
const PEER_OPTS = { debug: 1, config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }, ...TURN] } };             // fixed room used by "Play with me"
const NOPE_WIN = 5000, QUICK_WIN = 1500;            // response window with / without a Nope in hand
const KINDS = ['mine', 'defuse', 'attack', 'skip', 'favor', 'shuffle', 'future', 'nope', 'c1', 'c2', 'c3', 'c4', 'c5'];
const ACTIONS = ['attack', 'skip', 'favor', 'shuffle', 'future'];
const isCat = k => /^c\d$/.test(k);

/* ------------------------------------------------------------------ text */
const CAT_EN = 'A cat with no power of its own. Two of a kind: steal a random card. Three of a kind: name a card and take it. Five different cards: take one from the discard pile.';
const CAT_VI = 'Mèo không có tác dụng riêng. Đôi giống nhau: cướp ngẫu nhiên 1 lá. Bộ ba giống nhau: gọi tên 1 lá để lấy. Năm lá khác nhau: lấy 1 lá trong chồng bài đã đánh.';
const TX = {
  en: {
    card: {
      mine: ['Meow Mine', 'Draw this and you lose, unless you have a Defuse.'],
      defuse: ['Defuse', 'Saves you when you draw the Meow Mine. Then you secretly put the Mine back anywhere in the deck.'],
      attack: ['Attack', 'End your turn without drawing. Your opponent takes 2 turns in a row. If you were attacked, your remaining turns pass on too.'],
      skip: ['Skip', 'End one turn without drawing. If you were attacked, this ends only one of your 2 turns.'],
      favor: ['Favor', 'Your opponent must give you 1 card of their choice.'],
      shuffle: ['Shuffle', 'Shuffle the draw pile. Nobody knows where the Mine is any more.'],
      future: ['See the Future', 'Privately look at the top 3 cards of the draw pile.'],
      nope: ['Nope', 'Stop the card or combo your opponent just played (not a Defuse). A Nope can be Noped back.'],
      c1: ['Toast Cat', CAT_EN], c2: ['Loaf Cat', CAT_EN], c3: ['Sushi Cat', CAT_EN], c4: ['Disco Cat', CAT_EN], c5: ['Cactus Cat', CAT_EN],
    },
    ui: {
      lobbySub: 'A two-player card game of cats and one very unstable mine. Draw, dodge, and let your friend blow up first.',
      yourName: 'Your name', namePh: 'Player', join: 'Join the game', withN: 'Play with Nguyen', online: 'Go online as Nguyen', create: 'Create a room',
      connecting: 'Connecting…', roomCode: 'Room code', codeIn: 'Room code', joinCode: 'Join', joinedWait: 'Connected to the room. Waiting for the game to start…',
      natErr: 'Still cannot connect. If your friend switched to another app, ask them to come back to the game page. If it still fails, one of your networks blocks direct connections (common on mobile data): try both on the same Wi-Fi.',
      roomReady: 'Room ready', roomSub: 'Send the link (or tell them the code) and keep this page open. The game starts as soon as they join.', waitHost: 'The room is not answering yet. Still trying… (on a phone, the host must come back to the game page)',
      cardInfo: 'What does it do?', cardInfoHint: 'Hover over or tap any card to see what it does.', allCards: 'All cards',
      youOnline: 'You are online', onlineSub: 'Visitors who press "Play with me" on your homepage will join this game. Keep this tab open.',
      waitFriend: 'Waiting for your friend', waitVisitor: 'Waiting for a visitor', oppLeftWait: 'Your opponent left. Waiting for someone new',
      copy: 'Copy link', copied: 'Copied!', share: 'Share…', rules: 'Rules',
      nOffline: "Nguyen isn't online right now. Create a room and send the link to a friend instead.",
      roomClosed: 'That room is closed. Ask your friend for a new link, or create your own room.',
      full: 'That game is full right now. Try again later or create your own room.', takenN: 'Another tab is already online as Nguyen.', takenRoom: 'That room code is taken. Try again.', holdRoom: 'Getting room {c} back… (a few seconds)', netRetry: 'Cannot reach the room server right now (it may be busy, or blocking this Wi-Fi for a while). Trying again by itself — or switch to mobile data.',
      netErr: 'Connection problem ({e}). Try again.', libErr: 'Could not load the connection library. Check your internet and reload.',
      leftGame: 'The game ended because the other player left.',
      you: 'you', cards: '{n} cards', yourTurn: 'your turn', theirTurn: 'their turn', turnsX: '×{n}',
      descIdle: 'Tap cards to select them. Tap the deck to draw a card and end your turn.',
      play: 'Play', playK: 'Play {k}', pair: 'Pair: steal', triple: 'Three: name a card', five: 'Five: take from discard', pickMatch: 'Pick a matching card',
      notAlone: 'This card can only be played in a combo, or as a Nope when your opponent plays something.', defuseAuto: 'Defuse is used automatically when you draw the Meow Mine.',
      comboPair: '<b>Two of a kind</b>: take a random card from your opponent.', comboTriple: '<b>Three of a kind</b>: name a card. If your opponent has one, they must give it to you.', comboFive: '<b>Five different cards</b>: take any card from the discard pile.',
      stMyTurn: 'Your move: play cards, or draw to end your turn', stMyTurnN: 'You must take {n} turns: play cards or draw', stTheirTurn: '{p} is thinking…',
      hideTitle: 'Where do you hide the Meow Mine?', hideHelp: 'Your opponent will not see where you put it.', posTop: 'on top', posN: '{n}th from the top', pos2: '2nd from the top', pos3: '3rd from the top', posBottom: 'at the bottom', hideBtn: 'Hide it here', random: 'Random',
      hidingOpp: '{p} is hiding the Meow Mine…',
      favorMe: '{p} asked for a Favor. Pick a card to give them.', favorWait: 'Waiting for {p} to pick a card to give you…',
      pickMe: 'Take any card from the discard pile.', pickWait: '{p} is choosing a card from the discard pile…',
      nameTitle: 'Name a card to take from your opponent:', cancel: 'Cancel',
      pendMe: 'You played {k}.', pendOpp: '{p} played {k}.', pendNoped: 'Noped {n}×', nopeBtn: 'NOPE!', passBtn: 'Let it happen', noNope: 'no Nope in hand', waitResp: 'waiting for {p}',
      peekTitle: 'Top of the deck (the next card drawn is on the left):',
      win: 'You win!', lose: '{p} wins.', again: 'Play again', boomYou: 'You blew up.',
      kPair: 'a pair of {k}', kTriple: 'three {k}', kFive: 'five different cards',
      stampNope: 'NOPE!', stampBoom: 'BOOM!', stampDefused: 'DEFUSED!', stampReady: 'READY?', stampSteal: 'YOINK!', stampMiss: 'MISS!',
      hiddenNote: 'The Mine is back in the deck…', tableTalk: 'Table talk',
      rulesTitle: 'How to play',
      rulesIntro: 'One <b>Meow Mine</b> is hidden in the deck. On your turn, play as many cards as you like (or none), then <b>draw one card</b> to end your turn. Draw the Mine and you lose, unless you have a <b>Defuse</b>: then you survive and secretly put the Mine back anywhere in the deck.',
      rulesSetup: 'Each player starts with 7 cards plus 1 Defuse. Two more Defuses and the Mine are shuffled into the deck.',
      combos: 'Combos', rulesNope: 'Any card or combo except a Defuse can be stopped with a <b>Nope</b>, and a Nope can be Noped back. When a card is played, the other player gets a few seconds to Nope it.',
      letsPlay: "Let's play", howTo: 'How to play', quickH: 'New here? In 10 seconds:', quick1: 'On your turn, play any cards you want, then draw 1 card from the deck.', quick2: 'Draw the Meow Mine without a Defuse and you lose.', quick3: 'Use your cards to skip, attack, peek at the deck and steal, so your friend draws the Mine first.',
    },
    log: {
      start: 'New game! {p} goes first.', drew: '{p} drew a card.', youDrew: 'You drew {k}.',
      played: '{p} played {k}.', noped: '{p}: NOPE!', cancelled: '{k} was stopped.',
      attack: '{o} must take {n} turns.', skip: '{p} skipped a turn.', shuffled: 'The deck was shuffled.', peeked: '{p} looked at the top 3 cards.',
      favorAsk: '{o} must give {p} a card.', gave: '{o} gave {p} a card.', youGave: 'You gave {k} to {p}.', youGot: 'You got {k} from {o}.',
      stole: '{p} took a random card from {o}.', youLost: '{p} took your {k}.', tripleHit: '{o} had to hand over {k}.', tripleMiss: '{o} has no {k}.',
      pickAsk: '{p} may take a card from the discard pile.', tookDiscard: '{p} took {k} from the discard pile.',
      boomSaved: '{p} drew the Meow Mine… and defused it!', hid: '{p} hid the Meow Mine back in the deck.', youHid: 'You hid the Mine {pos}.',
      boom: 'BOOM! {p} drew the Meow Mine. {o} wins!', noCards: '{o} had no cards.',
    },
  },
  vi: {
    card: {
      mine: ['Bom Mèo', 'Rút phải lá này là thua, trừ khi bạn có lá Gỡ Bom.'],
      defuse: ['Gỡ Bom', 'Cứu bạn khi rút phải Bom Mèo. Sau đó bạn bí mật nhét Bom vào bất kỳ vị trí nào trong chồng bài.'],
      attack: ['Tấn Công', 'Kết thúc lượt mà không rút bài. Đối thủ phải đi 2 lượt liên tiếp. Nếu bạn đang bị tấn công, số lượt còn lại cũng dồn sang họ.'],
      skip: ['Bỏ Lượt', 'Kết thúc một lượt mà không rút bài. Nếu đang bị tấn công, lá này chỉ bỏ được 1 trong 2 lượt.'],
      favor: ['Xin Xỏ', 'Đối thủ phải đưa cho bạn 1 lá do họ tự chọn.'],
      shuffle: ['Xáo Bài', 'Xáo lại chồng bài rút. Không ai còn biết Bom nằm ở đâu nữa.'],
      future: ['Tiên Tri', 'Bí mật xem 3 lá trên cùng của chồng bài rút.'],
      nope: ['Chặn!', 'Chặn lá bài hoặc combo đối thủ vừa đánh (trừ Gỡ Bom). Lá Chặn cũng có thể bị Chặn lại.'],
      c1: ['Mèo Bánh Mì', CAT_VI], c2: ['Mèo Ổ Bánh', CAT_VI], c3: ['Mèo Sushi', CAT_VI], c4: ['Mèo Disco', CAT_VI], c5: ['Mèo Xương Rồng', CAT_VI],
    },
    ui: {
      lobbySub: 'Game bài 2 người với một bầy mèo và một quả bom rất dễ nổ. Rút bài, né bom, để bạn mình nổ trước.',
      yourName: 'Tên của bạn', namePh: 'Người chơi', join: 'Vào ván', withN: 'Chơi với Nguyên', online: 'Online với tư cách Nguyên', create: 'Tạo phòng',
      connecting: 'Đang kết nối…', roomCode: 'Mã phòng', codeIn: 'Mã phòng', joinCode: 'Vào', joinedWait: 'Đã nối được với phòng. Đang chờ ván bắt đầu…',
      natErr: 'Vẫn chưa nối được. Nếu bạn kia đang mở app khác, nhờ họ quay lại trang game. Nếu vẫn không được thì mạng của một trong hai người chặn kết nối trực tiếp (hay gặp với 4G): thử cho cả hai dùng chung một wifi.',
      roomReady: 'Phòng đã sẵn sàng', roomSub: 'Gửi link (hoặc đọc mã phòng) cho bạn và giữ nguyên trang này. Họ vào là ván bắt đầu ngay.', waitHost: 'Phòng chưa trả lời. Vẫn đang thử lại… (nếu chủ phòng dùng điện thoại, họ cần quay lại trang game)',
      cardInfo: 'Lá này làm gì?', cardInfoHint: 'Rê chuột hoặc chạm vào lá bài bất kỳ để xem tác dụng.', allCards: 'Tất cả các lá',
      youOnline: 'Bạn đang online', onlineSub: 'Ai bấm "Play with me" trên trang chủ của bạn sẽ vào ván này. Đừng đóng tab.',
      waitFriend: 'Đang chờ bạn vào', waitVisitor: 'Đang chờ khách', oppLeftWait: 'Đối thủ đã rời đi. Đang chờ người mới',
      copy: 'Copy link', copied: 'Đã copy!', share: 'Chia sẻ…', rules: 'Luật chơi',
      nOffline: 'Nguyên đang không online. Hãy tạo phòng rồi gửi link cho bạn bè.',
      roomClosed: 'Phòng này đã đóng. Xin bạn link mới hoặc tự tạo phòng.',
      full: 'Ván này đang đủ người. Thử lại sau hoặc tự tạo phòng.', takenN: 'Đã có một tab khác online với tư cách Nguyên.', takenRoom: 'Mã phòng bị trùng. Thử lại nhé.', holdRoom: 'Đang lấy lại phòng {c}… (vài giây)', netRetry: 'Chưa vào được máy chủ phòng (có thể máy chủ đang bận hoặc tạm chặn Wi-Fi này). Game tự thử lại — hoặc chuyển sang 4G.',
      netErr: 'Lỗi kết nối ({e}). Thử lại nhé.', libErr: 'Không tải được thư viện kết nối. Kiểm tra mạng rồi tải lại trang.',
      leftGame: 'Ván đã kết thúc vì người chơi kia rời đi.',
      you: 'bạn', cards: '{n} lá', yourTurn: 'lượt của bạn', theirTurn: 'lượt đối thủ', turnsX: '×{n}',
      descIdle: 'Chạm vào lá bài để chọn. Chạm vào chồng bài để rút 1 lá và kết thúc lượt.',
      play: 'Đánh', playK: 'Đánh {k}', pair: 'Đôi: cướp bài', triple: 'Bộ ba: gọi tên lá', five: 'Năm lá: lấy từ bài đã đánh', pickMatch: 'Chọn thêm lá giống',
      notAlone: 'Lá này chỉ đánh được trong combo, hoặc dùng để Chặn khi đối thủ đánh bài.', defuseAuto: 'Gỡ Bom tự động được dùng khi bạn rút phải Bom Mèo.',
      comboPair: '<b>Đôi giống nhau</b>: cướp ngẫu nhiên 1 lá của đối thủ.', comboTriple: '<b>Bộ ba giống nhau</b>: gọi tên 1 lá. Nếu đối thủ có, họ phải đưa cho bạn.', comboFive: '<b>Năm lá khác nhau</b>: lấy 1 lá bất kỳ trong chồng bài đã đánh.',
      stMyTurn: 'Lượt của bạn: đánh bài, hoặc rút 1 lá để kết thúc lượt', stMyTurnN: 'Bạn phải đi {n} lượt: đánh bài hoặc rút', stTheirTurn: '{p} đang suy nghĩ…',
      hideTitle: 'Giấu Bom Mèo ở đâu?', hideHelp: 'Đối thủ sẽ không thấy bạn giấu ở đâu.', posTop: 'trên cùng', posN: 'thứ {n} từ trên xuống', pos2: 'thứ 2 từ trên xuống', pos3: 'thứ 3 từ trên xuống', posBottom: 'dưới cùng', hideBtn: 'Giấu ở đây', random: 'Ngẫu nhiên',
      hidingOpp: '{p} đang giấu Bom Mèo…',
      favorMe: '{p} xin bạn 1 lá. Chọn 1 lá để đưa cho họ.', favorWait: 'Đang chờ {p} chọn lá đưa cho bạn…',
      pickMe: 'Lấy 1 lá bất kỳ trong chồng bài đã đánh.', pickWait: '{p} đang chọn 1 lá trong chồng bài đã đánh…',
      nameTitle: 'Gọi tên lá bạn muốn lấy của đối thủ:', cancel: 'Thôi',
      pendMe: 'Bạn đánh {k}.', pendOpp: '{p} đánh {k}.', pendNoped: 'Bị chặn {n} lần', nopeBtn: 'CHẶN!', passBtn: 'Cho qua', noNope: 'không có lá Chặn', waitResp: 'chờ {p}',
      peekTitle: 'Các lá trên cùng (lá bên trái sẽ được rút tiếp theo):',
      win: 'Bạn thắng!', lose: '{p} thắng.', again: 'Chơi ván mới', boomYou: 'Bạn nổ tung rồi.',
      kPair: 'một đôi {k}', kTriple: 'bộ ba {k}', kFive: 'năm lá khác nhau',
      stampNope: 'CHẶN!', stampBoom: 'BÙM!', stampDefused: 'GỠ XONG!', stampReady: 'SẴN SÀNG?', stampSteal: 'CƯỚP!', stampMiss: 'HỤT!',
      hiddenNote: 'Bom đã quay lại chồng bài…', tableTalk: 'Diễn biến',
      rulesTitle: 'Cách chơi',
      rulesIntro: 'Trong chồng bài có giấu 1 lá <b>Bom Mèo</b>. Đến lượt, bạn đánh bao nhiêu lá cũng được (hoặc không đánh), rồi <b>rút 1 lá</b> để kết thúc lượt. Rút phải Bom là thua, trừ khi bạn có <b>Gỡ Bom</b>: khi đó bạn sống sót và bí mật nhét Bom lại vào bất kỳ chỗ nào trong chồng bài.',
      rulesSetup: 'Mỗi người bắt đầu với 7 lá và 1 lá Gỡ Bom. Hai lá Gỡ Bom nữa và quả Bom được xáo vào chồng bài.',
      combos: 'Combo', rulesNope: 'Mọi lá bài hay combo (trừ Gỡ Bom) đều có thể bị <b>Chặn</b>, và lá Chặn cũng có thể bị Chặn lại. Khi một lá được đánh, người kia có vài giây để Chặn.',
      letsPlay: 'Chơi thôi', howTo: 'Cách chơi', quickH: 'Mới chơi? Đọc 10 giây:', quick1: 'Đến lượt, đánh bao nhiêu lá tuỳ thích, rồi rút 1 lá từ chồng bài.', quick2: 'Rút phải Bom Mèo mà không có Gỡ Bom là thua.', quick3: 'Dùng bài để bỏ lượt, tấn công, xem trước và cướp bài, sao cho bạn mình rút trúng Bom trước.',
    },
    log: {
      start: 'Ván mới! {p} đi trước.', drew: '{p} rút 1 lá.', youDrew: 'Bạn rút được {k}.',
      played: '{p} đánh {k}.', noped: '{p}: CHẶN!', cancelled: '{k} đã bị chặn.',
      attack: '{o} phải đi {n} lượt.', skip: '{p} bỏ 1 lượt.', shuffled: 'Chồng bài đã được xáo.', peeked: '{p} xem trộm 3 lá trên cùng.',
      favorAsk: '{o} phải đưa {p} 1 lá.', gave: '{o} đưa {p} 1 lá.', youGave: 'Bạn đưa {k} cho {p}.', youGot: 'Bạn nhận được {k} từ {o}.',
      stole: '{p} cướp ngẫu nhiên 1 lá của {o}.', youLost: '{p} cướp mất lá {k} của bạn.', tripleHit: '{o} phải giao ra {k}.', tripleMiss: '{o} không có {k}.',
      pickAsk: '{p} được lấy 1 lá trong chồng bài đã đánh.', tookDiscard: '{p} lấy {k} từ chồng bài đã đánh.',
      boomSaved: '{p} rút phải Bom Mèo… và đã gỡ được!', hid: '{p} đã giấu Bom Mèo lại vào chồng bài.', youHid: 'Bạn đã giấu Bom {pos}.',
      boom: 'BÙM! {p} rút phải Bom Mèo. {o} thắng!', noCards: '{o} không còn lá nào.',
    },
  },
};
let LANG = 'en';
try { LANG = localStorage.getItem('mm-lang') || ((navigator.language || '').toLowerCase().startsWith('vi') ? 'vi' : 'en'); } catch (e) {}
const fmt = (s, a = {}) => s.replace(/\{(\w+)\}/g, (_, k) => a[k] != null ? a[k] : '');
const U = (k, a) => fmt(TX[LANG].ui[k] || TX.en.ui[k] || k, a);
const CN = k => TX[LANG].card[k][0];
const CD = k => TX[LANG].card[k][1];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const posText = (n) => n === 0 ? U('posTop') : n === 1 ? U('pos2') : n === 2 ? U('pos3') : U('posN', { n: n + 1 });

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clean = s => String(s || '').replace(/[<>&"]/g, '').trim().slice(0, 16) || 'Player';

/* ------------------------------------------------------------------ game engine (host only) */
let S = null, timer = null, EVN = 0;

function newGame(names, first) {
  let id = 0; const mk = k => ({ id: id++, k }); const pool = [];
  const add = (k, n) => { for (let i = 0; i < n; i++) pool.push(mk(k)); };
  add('nope', 5); add('attack', 4); add('skip', 4); add('favor', 4); add('shuffle', 4); add('future', 5);
  ['c1', 'c2', 'c3', 'c4', 'c5'].forEach(k => add(k, 4));
  shuffle(pool);
  const hands = [[], []];
  for (let i = 0; i < 7; i++) { hands[0].push(pool.pop()); hands[1].push(pool.pop()); }
  hands[0].push(mk('defuse')); hands[1].push(mk('defuse'));
  pool.push(mk('defuse'), mk('defuse'), mk('mine')); shuffle(pool);
  clearTimeout(timer);
  S = { deck: pool, discard: [], hands, turn: first, turns: 1, phase: 'play', actor: null, pending: null, winner: null, log: [], peek: null, held: null, names, ev: [] };
  L('start', { p: first }); E('start');
}
function L(m, a = {}, vis = null) { S.log.push({ m, a, vis }); if (S.log.length > 80) S.log.shift(); }
function E(type, d = {}) { S.ev.push(Object.assign({ n: ++EVN, type }, d)); if (S.ev.length > 12) S.ev.shift(); }
function endTurn() { S.turns--; if (S.turns <= 0) { S.turn = 1 - S.turn; S.turns = 1; } }
const hasNope = p => S.hands[p].some(c => c.k === 'nope');
function arm() { clearTimeout(timer); timer = setTimeout(resolve, Math.max(0, S.pending.deadline - Date.now())); }
function give(from, to, c, how) {
  S.hands[to].push(c);
  if (how === 'favor') { L('gave', { p: to, o: from }); L('youGave', { k: c.k, p: to }, from); L('youGot', { k: c.k, o: from }, to); }
  else if (how === 'pair') { L('stole', { p: to, o: from }); L('youGot', { k: c.k, o: from }, to); L('youLost', { p: to, k: c.k }, from); }
  else if (how === 'triple') { L('tripleHit', { o: from, k: c.k }); }
  E('steal', { by: to, from });
}

function act(pid, a) {
  if (!S || !a) return;
  if (a.t === 'again') { if (S.phase === 'over') { newGame(S.names, 1 - S.winner); sync(); } return; }
  if (S.phase === 'over') return;
  const me = S.hands[pid], opp = 1 - pid, P = S.pending;

  if (a.t === 'nope') {
    if (!P || P.responder !== pid) return;
    const i = me.findIndex(c => c.k === 'nope'); if (i < 0) return;
    S.discard.push(me.splice(i, 1)[0]); P.nopes++; P.responder = opp; P.deadline = Date.now() + (hasNope(opp) ? NOPE_WIN : QUICK_WIN);
    L('noped', { p: pid }); E('nope', { by: pid }); arm(); sync(); return;
  }
  if (a.t === 'pass') { if (P && P.responder === pid) { clearTimeout(timer); resolve(); } return; }
  if (a.t === 'give') {
    if (S.phase !== 'favor' || S.actor !== pid) return;
    const i = me.findIndex(c => c.id === a.id); if (i < 0) return;
    give(pid, S.turn, me.splice(i, 1)[0], 'favor'); S.phase = 'play'; S.actor = null; sync(); return;
  }
  if (a.t === 'take') {
    if (S.phase !== 'pick' || S.actor !== pid) return;
    const i = S.discard.findIndex(c => c.id === a.id && c.k !== 'mine'); if (i < 0) return;
    const c = S.discard.splice(i, 1)[0]; me.push(c); L('tookDiscard', { p: pid, k: c.k }); E('take', { by: pid, k: c.k });
    S.phase = 'play'; S.actor = null; sync(); return;
  }
  if (pid !== S.turn) return;

  if (a.t === 'hide') {
    if (S.phase !== 'hide') return;
    const n = S.deck.length;
    const pos = a.pos === 'random' ? Math.floor(Math.random() * (n + 1)) : Math.max(0, Math.min(n, a.pos | 0));   // 0 = top
    S.deck.splice(n - pos, 0, S.held); S.held = null; S.phase = 'play'; S.peek = null;
    L('hid', { p: pid }, opp); L('youHid', { pos: pos >= n ? '@bottom' : '@' + pos }, pid); E('hide', { by: pid });
    endTurn(); sync(); return;
  }
  if (S.phase !== 'play' || P) return;

  if (a.t === 'draw') {
    const c = S.deck.pop();
    if (S.peek) { S.peek.cards.shift(); if (!S.peek.cards.length) S.peek = null; }
    if (c.k === 'mine') {
      const d = me.findIndex(x => x.k === 'defuse');
      if (d < 0) { S.discard.push(c); S.phase = 'over'; S.winner = opp; L('boom', { p: pid, o: opp }); E('boom', { by: pid, saved: false }); clearTimeout(timer); sync(); return; }
      S.discard.push(me.splice(d, 1)[0]); S.held = c; S.phase = 'hide'; S.peek = null;
      L('boomSaved', { p: pid }); E('boom', { by: pid, saved: true }); sync(); return;
    }
    me.push(c); L('drew', { p: pid }, opp); L('youDrew', { k: c.k }, pid); E('draw', { by: pid, id: c.id });
    endTurn(); sync(); return;
  }

  if (a.t === 'play') {
    const ids = Array.isArray(a.ids) ? a.ids : []; const cs = ids.map(id => me.find(c => c.id === id));
    if (!cs.length || cs.some(c => !c) || new Set(ids).size !== ids.length) return;
    const ks = cs.map(c => c.k); let kind = null;
    if (ks.includes('mine')) return;
    if (ks.length === 1 && ACTIONS.includes(ks[0])) kind = ks[0];
    else if (ks.length === 2 && ks[0] === ks[1]) kind = 'pair';
    else if (ks.length === 3 && ks.every(k => k === ks[0]) && KINDS.includes(a.name) && a.name !== 'mine') kind = 'triple';
    else if (ks.length === 5 && new Set(ks).size === 5) kind = 'five';
    if (!kind) return;
    if (['favor', 'pair', 'triple'].includes(kind) && !S.hands[opp].length) return;
    cs.forEach(c => { me.splice(me.indexOf(c), 1); S.discard.push(c); });
    S.pending = { by: pid, kind, cards: ks, name: kind === 'triple' ? a.name : null, nopes: 0, responder: opp, deadline: Date.now() + (hasNope(opp) ? NOPE_WIN : QUICK_WIN) };
    L('played', { p: pid, k: '#' + kind + ':' + ks[0] + (kind === 'triple' ? ':' + a.name : '') }); E('play', { by: pid, kinds: ks });
    arm(); sync();
  }
}

function resolve() {
  const P = S && S.pending; if (!P) return;
  S.pending = null; const pid = P.by, opp = 1 - pid;
  if (P.nopes % 2) { L('cancelled', { k: '#' + P.kind + ':' + P.cards[0] }); E('cancel', { kind: P.kind }); sync(); return; }
  switch (P.kind) {
    case 'attack': { const n = (S.turns > 1 ? S.turns : 0) + 2; S.turn = opp; S.turns = n; L('attack', { o: opp, n }); E('fx', { kind: 'attack', by: pid }); break; }
    case 'skip': L('skip', { p: pid }); E('fx', { kind: 'skip', by: pid }); endTurn(); break;
    case 'favor': if (!S.hands[opp].length) { L('noCards', { o: opp }); break; } S.phase = 'favor'; S.actor = opp; L('favorAsk', { p: pid, o: opp }); E('fx', { kind: 'favor', by: pid }); break;
    case 'shuffle': shuffle(S.deck); S.peek = null; L('shuffled'); E('fx', { kind: 'shuffle', by: pid }); break;
    case 'future': S.peek = { pid, cards: S.deck.slice(-3).reverse().map(c => c.k) }; L('peeked', { p: pid }); E('fx', { kind: 'future', by: pid }); break;
    case 'pair': { const o = S.hands[opp]; if (!o.length) { L('noCards', { o: opp }); break; } give(opp, pid, o.splice(Math.floor(Math.random() * o.length), 1)[0], 'pair'); break; }
    case 'triple': { const o = S.hands[opp], i = o.findIndex(c => c.k === P.name); if (i < 0) { L('tripleMiss', { o: opp, k: P.name }); E('miss', { by: pid }); break; } give(opp, pid, o.splice(i, 1)[0], 'triple'); break; }
    case 'five': if (!S.discard.some(c => c.k !== 'mine')) break; S.phase = 'pick'; S.actor = pid; L('pickAsk', { p: pid }); break;
  }
  sync();
}

function view(pid) {
  const P = S.pending;
  return {
    you: pid, names: S.names, hand: S.hands[pid], opp: S.hands[1 - pid].length, deck: S.deck.length,
    top: S.discard.length ? S.discard[S.discard.length - 1] : null, turn: S.turn, turns: S.turns, phase: S.phase, actor: S.actor, winner: S.winner,
    pending: P && { by: P.by, kind: P.kind, cards: P.cards, name: P.name, nopes: P.nopes, responder: P.responder, ms: P.deadline - Date.now(), total: P.deadline - Date.now() },
    peek: S.peek && S.peek.pid === pid ? S.peek.cards : null,
    pile: S.phase === 'pick' && S.actor === pid ? S.discard.filter(c => c.k !== 'mine') : null,
    log: S.log.filter(l => l.vis == null || l.vis === pid).slice(-40), ev: S.ev,
  };
}
function sync() {
  if (role === 'host') render(view(0));
  if (conn && conn.open) conn.send({ t: 'state', v: view(1) });
}

/* ------------------------------------------------------------------ networking */
let peer = null, conn = null, role = null, myName = 'Player';
const send = a => { if (role === 'host') act(0, a); else if (conn && conn.open) conn.send({ t: 'act', a }); };
function show(id) {
  ['sLobby', 'sWait', 'sGame'].forEach(s => { $('#' + s).hidden = s !== id; });
  if (id === 'sGame') { let seen = false; try { seen = localStorage.getItem('mm-rules') === '1'; localStorage.setItem('mm-rules', '1'); } catch (e) {} if (!seen) setTimeout(openRules, 900); }
}
let lobbyKey = null, lobbyArgs = null, lobbyErr = false;
function lobbyMsg(k, err, a) { lobbyKey = k; lobbyErr = !!err; lobbyArgs = a; const m = $('#lobbyMsg'); m.textContent = k ? U(k, a) : ''; m.classList.toggle('err', lobbyErr); }
function reset() { try { conn && conn.close(); peer && peer.destroy(); } catch (e) {} peer = conn = null; S = null; V = null; clearTimeout(timer); }
let waitKind = 'friend', waitKey = 'waitFriend';
function waitMsg(k) { waitKey = k; $('#waitMsg').textContent = U(k); }

// The room code is kept for 3 hours, so a reload (or the phone killing the tab) keeps the link you already sent working.
function savedCode() { try { const r = JSON.parse(localStorage.getItem('mm-room') || 'null'); if (r && Date.now() - r.t < 3 * 3600e3 && /^[a-z0-9]{4}$/.test(r.c)) return r.c; } catch (e) {} return null; }
function keepCode(c) { try { localStorage.setItem('mm-room', JSON.stringify({ c, t: Date.now() })); } catch (e) {} }
let hostArgs = null, holdN = 0, netN = 0, gNet = 0;
const knownIds = new Set();
function host(id, asNguyen) {
  const again = hostArgs && hostArgs[0] === id;
  reset(); role = 'host'; hostArgs = [id, asNguyen]; waitKind = asNguyen ? 'nguyen' : 'friend'; if (!again) holdN = 0;
  if (!again) lobbyMsg('connecting');
  peer = new DualPeer(id, PEER_OPTS); const me = peer;
  peer.on('open', pid => {
    const code = pid.slice(PREFIX.length); knownIds.add(pid); holdN = 0; netN = 0; if (!asNguyen) keepCode(code); $('#codeBox').hidden = asNguyen; $('#roomCode').textContent = code.toUpperCase();
    $('#invite').value = asNguyen ? location.origin + '/play/?with=nguyen' : location.origin + '/play/?room=' + encodeURIComponent(pid.slice(PREFIX.length));
    $('#shareBtn').hidden = !navigator.share;
    waitMsg(asNguyen ? 'waitVisitor' : 'waitFriend'); applyLang(); show('sWait');
  });
  const onGuest = c => {
    // the same friend may reach us both directly and through the relay: use whichever they talk on
    if (conn && conn.open && conn.peer !== c.peer) { c.on('open', () => { c.send({ t: 'busy' }); setTimeout(() => c.close(), 400); }); return; }
    if (!conn || !conn.open) conn = c;
    c.on('data', d => {
      if (!d) return;
      if (c !== conn) { if (conn && conn.open && conn.peer !== c.peer) return; conn = c; }
      if (d.t === 'join') { lastEv = EVN; newGame([myName, clean(d.name)], Math.random() < .5 ? 0 : 1); show('sGame'); sync(); }
      else if (d.t === 'act') act(1, d.a);
    });
    c.on('close', () => { if (c !== conn) return; conn = null; S = null; V = null; clearTimeout(timer); waitMsg('oppLeftWait'); show('sWait'); });
  };
  peer.on('connection', onGuest);
  relayHub(peer, 'mm1', onGuest);
  calmReconnect(peer);
  peer.on('error', e => {
    // Our own room id is still held by the old connection (after a reload or switching apps): wait for the
    // server to let it go instead of making a new code, which would break the link the friend already has.
    if (e.type === 'unavailable-id' && !asNguyen && (knownIds.has(id) || id === PREFIX + savedCode()) && holdN < 25) { holdN++; lobbyMsg('holdRoom', false, { c: id.slice(PREFIX.length).toUpperCase() }); return setTimeout(() => { if (hostArgs && hostArgs[0] === id && role === 'host') host(id, false); }, 3000); }
    if (e.type === 'unavailable-id' && !asNguyen) return host(PREFIX + newCode(), false);
    if (e.type === 'unavailable-id') { reset(); role = null; show('sLobby'); lobbyMsg(asNguyen ? 'takenN' : 'takenRoom', true); }
    // the signalling server dropped us: reconnect, or start again with the same code if the peer was closed
    else if (['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type) && peer === me) { lobbyMsg('netRetry'); const w = netWait(netN++); setTimeout(() => { if (role !== 'host' || peer !== me || !hostArgs || hostArgs[0] !== id) return; if (me.destroyed) host(id, asNguyen); else if (me.disconnected) try { me.reconnect(); } catch (x) {} }, w); }
    else if (e.type !== 'peer-unavailable') lobbyMsg('netErr', true, { e: e.type });
  });
}
function join(id, failKey) {
  reset(); role = 'guest';
  lobbyMsg('connecting');
  const me = peer = new DualPeer(PEER_OPTS);
  const t0 = Date.now(), LIMIT = 600000; let joined = false, retry = null, stuckN = 0;
  const alive = () => peer === me && !me.destroyed;
  const fail = (k, a) => { if (!alive()) return; clearTimeout(retry); clearTimeout(to); reset(); show('sLobby'); lobbyMsg(k || failKey, true, a); buildLobby(); };
  const to = setTimeout(() => fail(), LIMIT);
  const again = (m) => { if (!alive() || joined || conn && conn.open) return; if (Date.now() - t0 > LIMIT - 3000) return fail(stuckN ? 'natErr' : null); lobbyMsg(m || (stuckN >= 2 ? 'natErr' : 'waitHost')); clearTimeout(retry); retry = setTimeout(attempt, 3000); };
  // If the direct link does not open in a few seconds, also try through the relay; whichever opens first is used.
  let hub = null, rc = null;
  const useRelay = () => {
    if (!alive() || joined || rc && !rc._closed) return;
    hub = hub || relayHub(me, 'mm1'); const c = rc = hub.dial(id); bindGuest(c);
  };
  function bindGuest(c) {
    c.on('open', () => {
      if (conn && conn.open && conn !== c) { c.close(); return; }
      conn = c; lobbyMsg('joinedWait'); c.send({ t: 'join', name: myName });
    });
    c.on('data', d => {
      if (!d || c !== conn) return;
      if (d.t === 'busy') fail('full');
      else if (d.t === 'state') {
        if (!joined) { joined = true; gNet = 0; clearTimeout(to); clearTimeout(retry); show('sGame'); lastEv = Math.max(0, ...d.v.ev.map(e => e.n)) - 1; }
        render(d.v);
      }
    });
    c.on('close', () => { if (c !== conn || !alive()) return; if (joined) { reset(); show('sLobby'); lobbyMsg('leftGame', true); buildLobby(); } else { if (c === rc) rc = null; again(); } });
  }
  function attempt() {
    if (!alive() || joined || conn && conn.open) return;
    if (me.disconnected) return again();
    try { conn && !conn.relay && conn.close(); } catch (e) {}
    const c = conn = me.connect(id, { reliable: true });
    setTimeout(() => { if (!c.open) useRelay(); }, 14000);
    // the room answered but the two browsers cannot reach each other: usually a strict network
    const stuck = setTimeout(() => { if (c === conn && !c.open) { stuckN++; again(); } }, 12000);
    const pc = c.peerConnection; if (pc) pc.addEventListener('iceconnectionstatechange', () => { if (pc.iceConnectionState === 'failed' && c === conn && !c.open) { clearTimeout(stuck); stuckN = Math.max(2, stuckN + 1); again('natErr'); } });
    c.on('open', () => clearTimeout(stuck));
    bindGuest(c);
  }
  me.on('open', attempt);
  calmReconnect(me);
  me.on('error', e => {
    if (peer === me && me.destroyed && !joined && ['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type)) { lobbyMsg('netRetry'); return setTimeout(() => { if (peer === me) join(id, failKey); }, netWait(gNet++)); }
    if (!alive()) return;
    if (e.type === 'peer-unavailable' && !joined) return again();        // host page not online yet (or switched apps): keep trying
    if (['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type) && !joined) return again();
    if (!joined) fail('netErr', { e: e.type });
  });
}
// A phone browser freezes a page in the background, and the room drops off the signalling server.
// When the host comes back, reconnect (or reclaim the same room id) so the friend's retries can get through.
function hostWatch() {
  if (role !== 'host' || !hostArgs || conn && conn.open) return;
  if (!peer || peer.destroyed) { if (knownIds.has(hostArgs[0])) host(...hostArgs); }
  else if (peer.disconnected && !peer._rcT) { try { peer.reconnect(); } catch (e) {} }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) hostWatch(); });
window.addEventListener('pageshow', hostWatch);
setInterval(hostWatch, 5000);

/* ------------------------------------------------------------------ sound (tiny WebAudio synth) */
let AC = null, soundOn = true;
try { soundOn = localStorage.getItem('mm-sound') !== 'off'; } catch (e) {}
function tone(f, d, type = 'sine', v = .12, slide = 0, delay = 0) {
  if (!soundOn) return; try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const t = AC.currentTime + delay;
    const o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * slide), t + d);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g).connect(AC.destination); o.start(t); o.stop(t + d);
  } catch (e) {}
}
function noise(d, v = .5, delay = 0) {
  if (!soundOn) return; try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const t = AC.currentTime + delay;
    const b = AC.createBuffer(1, AC.sampleRate * d, AC.sampleRate), ch = b.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 2);
    const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = b; f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(80, t + d); g.gain.value = v;
    s.connect(f).connect(g).connect(AC.destination); s.start(t);
  } catch (e) {}
}
const SFX = {
  draw: () => tone(520, .08, 'triangle', .08, 1.4),
  play: () => { tone(300, .12, 'triangle', .1, 2); },
  nope: () => { tone(220, .18, 'square', .09, .6); tone(160, .25, 'square', .08, .6, .12); },
  fuse: () => { for (let i = 0; i < 8; i++) tone(1800 + Math.random() * 900, .03, 'square', .025, 1, i * .14); },
  boom: () => { noise(1.6, .9); tone(90, 1.1, 'sine', .5, .3); },
  snip: () => { tone(2400, .05, 'square', .07, .5); tone(2000, .05, 'square', .06, .5, .12); tone(660, .3, 'triangle', .12, 1.5, .3); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, .25, 'triangle', .1, 1, i * .11)),
  steal: () => tone(700, .15, 'sawtooth', .05, .5),
  attack: () => { noise(.25, .4); tone(180, .2, 'sawtooth', .08, .5); },
  shuffle: () => { for (let i = 0; i < 6; i++) tone(300 + i * 40, .05, 'triangle', .05, 1, i * .06); },
  future: () => [880, 1175, 1568].forEach((f, i) => tone(f, .4, 'sine', .05, 1, i * .1)),
};

/* ------------------------------------------------------------------ rendering */
let V = null, sel = [], pendUntil = 0, pendTotal = 1, lastEv = 0, naming = false, hidePos = 0, prevHand = new Set();
const ART = window.MM_ART;
function cardHTML(k, cls = '', extra = '') {
  return `<div class="card k-${k} ${cls}" ${extra}><div class="ct">${esc(CN(k))}</div><div class="ca">${ART.svg(k)}</div><div class="cd">${esc(CD(k))}</div></div>`;
}
const backHTML = (style = '') => `<span class="cardback" style="${style}"></span>`;
function kindText(code) {               // '#pair:c1' -> 'a pair of Toast Cat'
  const [kind, k, name] = String(code).slice(1).split(':');
  if (kind === 'pair') return U('kPair', { k: CN(k) });
  if (kind === 'triple') return U('kTriple', { k: CN(k) }) + (name ? ' → ' + CN(name) : '');
  if (kind === 'five') return U('kFive');
  return CN(kind);
}
function logText(l) {
  const a = {}; const nm = p => V ? V.names[p] : '';
  for (const key in l.a) {
    const v = l.a[key];
    if (key === 'p' || key === 'o') a[key] = nm(v);
    else if (key === 'k') a[key] = typeof v === 'string' && v[0] === '#' ? kindText(v) : CN(v);
    else if (key === 'pos') a[key] = v === '@bottom' ? U('posBottom') : posText(+v.slice(1));
    else a[key] = v;
  }
  return fmt(TX[LANG].log[l.m] || l.m, a);
}
function fanStyle(n, i, spread = 5) {
  const mid = (n - 1) / 2, d = i - mid;
  return `--r:${(d * Math.min(spread, 46 / Math.max(n, 1))).toFixed(2)}deg;--y:${(d * d * Math.min(1.6, 18 / Math.max(n, 1))).toFixed(1)}px`;
}

function render(v) {
  const fresh = v !== V; V = v;
  const me = v.you, opp = 1 - me, mine = v.turn === me, live = v.phase !== 'over';
  if (fresh) { pendUntil = v.pending ? Date.now() + v.pending.ms : 0; pendTotal = v.pending ? Math.max(1, v.pending.total) : 1; }
  if (!$('#meAva').innerHTML) { $('#meAva').innerHTML = ART.svg('c2'); $('#oppAva').innerHTML = ART.svg('c3'); }
  $('#meName').textContent = `${v.names[me]} (${U('you')})`; $('#oppName').textContent = v.names[opp];
  $('#oppCnt').textContent = U('cards', { n: v.opp });
  const busyOpp = live && !mine && v.phase === 'play', busyMe = live && mine;
  $('#meTurn').hidden = !busyMe; $('#oppTurn').hidden = !(live && !mine);
  $('#meTurn').textContent = U('yourTurn') + (v.turns > 1 && mine ? ' ' + U('turnsX', { n: v.turns }) : '');
  $('#oppTurn').textContent = U('theirTurn') + (v.turns > 1 && !mine ? ' ' + U('turnsX', { n: v.turns }) : '');
  $('#oppHand').innerHTML = Array.from({ length: v.opp }, (_, i) => backHTML(fanStyle(v.opp, i, 6))).join('');
  $('#deckN').textContent = v.deck;
  const canDraw = live && mine && v.phase === 'play' && !v.pending;
  $('#deck').disabled = !canDraw; $('#deck').classList.toggle('go', canDraw);
  const dTop = v.top ? v.top.id : null, disc = $('#discard');
  if (disc.dataset.id !== String(dTop)) { disc.dataset.id = dTop; disc.innerHTML = v.top ? cardHTML(v.top.k, 'land mini') : ''; }

  let st = '';
  if (live && !v.pending && v.phase === 'play') st = mine ? (v.turns > 1 ? U('stMyTurnN', { n: v.turns }) : U('stMyTurn')) : U('stTheirTurn', { p: esc(v.names[opp]) });
  $('#status').textContent = st;

  // hand
  const ids = new Set(v.hand.map(c => c.id)); sel = sel.filter(id => ids.has(id));
  const h = $('#hand'), sorted = v.hand.slice().sort((a, b) => KINDS.indexOf(a.k) - KINDS.indexOf(b.k) || a.id - b.id), n = sorted.length;
  const cw = parseFloat(getComputedStyle(h).getPropertyValue('--cw')) || 112, avail = Math.max(200, h.clientWidth - 60);
  const ov = n > 1 ? Math.max(2, (n * cw - avail) / (2 * (n - 1)) + 2) : 0;
  h.style.setProperty('--ov', Math.min(cw * .42, ov) + 'px');
  h.innerHTML = sorted.map((c, i) => cardHTML(c.k, (sel.includes(c.id) ? 'sel ' : '') + (fresh && prevHand.size && !prevHand.has(c.id) ? 'new' : ''), `data-id="${c.id}" tabindex="0" role="button" style="${fanStyle(n, i)}"`)).join('');
  prevHand = ids;
  h.querySelectorAll('.card').forEach(el => {
    const c = v.hand.find(x => x.id === +el.dataset.id);
    el.onclick = () => pick(c); el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(c); } };
  });
  updatePlay();
  drawPrompt();
  const lg = $('#log'); lg.innerHTML = v.log.map(l => `<li class="${l.vis === me ? 'me' : ''}">${esc(logText(l))}</li>`).join(''); lg.scrollTop = lg.scrollHeight;
  if (fresh) runFx(v);
}

function selKinds() { return sel.map(id => V.hand.find(c => c.id === id)).filter(Boolean).map(c => c.k); }
function combo() {
  const ks = selKinds();
  if (!ks.length || ks.includes('mine')) return null;
  if (ks.length === 1 && ACTIONS.includes(ks[0])) return { kind: ks[0], ok: ks[0] !== 'favor' || V.opp > 0 };
  if (ks.length === 2 && ks[0] === ks[1]) return { kind: 'pair', ok: V.opp > 0 };
  if (ks.length === 3 && ks.every(k => k === ks[0])) return { kind: 'triple', ok: V.opp > 0 };
  if (ks.length === 5 && new Set(ks).size === 5) return { kind: 'five', ok: true };
  return null;
}
function myMove() { return V && V.phase === 'play' && !V.pending && V.turn === V.you; }
function pick(c) {
  if (!c) return;
  if (V.phase === 'favor' && V.actor === V.you) { send({ t: 'give', id: c.id }); return; }
  if (sel.includes(c.id)) sel = sel.filter(x => x !== c.id); else sel.push(c.id);
  setInfo(c.k);
  if (sel.length > 5) sel = [c.id];
  naming = false; render(V);
}
function updatePlay() {
  const b = $('#playBtn'), cb = combo(), ks = selKinds();
  b.disabled = !(myMove() && cb && cb.ok);
  b.textContent = !cb ? (ks.length === 1 && !ACTIONS.includes(ks[0]) && ks[0] !== 'nope' && ks[0] !== 'defuse' ? U('pickMatch') : U('play'))
    : cb.kind === 'pair' ? U('pair') : cb.kind === 'triple' ? U('triple') : cb.kind === 'five' ? U('five') : U('playK', { k: CN(cb.kind) });
  let d = U('descIdle');
  if (ks.length === 1) { const k = ks[0]; d = `<b>${esc(CN(k))}</b>: ${esc(CD(k))}`; if (k === 'nope') d += ' ' + U('notAlone'); if (k === 'defuse') d += ' ' + U('defuseAuto'); }
  else if (cb && cb.kind === 'pair') d = U('comboPair'); else if (cb && cb.kind === 'triple') d = U('comboTriple'); else if (cb && cb.kind === 'five') d = U('comboFive');
  else if (ks.length) d = ks.map(k => esc(CN(k))).join(' + ');
  $('#desc').innerHTML = d;
}
function playSelected() {
  const cb = combo(); if (!myMove() || !cb || !cb.ok) return;
  if (cb.kind === 'triple') { naming = true; drawPrompt(); return; }
  send({ t: 'play', ids: sel.slice() }); sel = [];
}

function drawPrompt() {
  const box = $('#prompt'), v = V; if (!v) return;
  const me = v.you, opp = 1 - me, nm = p => esc(v.names[p]);
  let html = '';
  if (v.phase === 'over') {
    html = `<h2 class="status">${v.winner === me ? '🎉 ' + U('win') : '💥 ' + U('boomYou') + ' ' + esc(U('lose', { p: v.names[opp] }))}</h2><div class="btns"><button class="btn big" id="againBtn">${U('again')}</button></div>`;
  } else if (v.phase === 'hide') {
    if (v.turn === me) {
      hidePos = Math.min(hidePos, v.deck);
      html = `<p><b>${U('hideTitle')}</b> ${U('hideHelp')}</p><div class="slider"><span>${U('posTop')}</span><input type="range" id="hideRange" min="0" max="${v.deck}" value="${hidePos}"><span>${U('posBottom')}</span></div><p><b id="hideLbl"></b></p>
        <div class="btns"><button class="btn big" id="hideGo">${U('hideBtn')}</button><button class="btn ghost" id="hideRnd">${U('random')}</button></div>`;
    } else html = `<p>${U('hidingOpp', { p: nm(opp) })}</p>`;
  } else if (v.phase === 'favor') {
    html = v.actor === me ? `<p><b>${U('favorMe', { p: nm(opp) })}</b></p><div class="row" id="giveRow">${v.hand.map(c => cardHTML(c.k, '', `data-id="${c.id}"`)).join('')}</div>` : `<p>${U('favorWait', { p: nm(opp) })}</p>`;
  } else if (v.phase === 'pick') {
    html = v.actor === me && v.pile ? `<p><b>${U('pickMe')}</b></p><div class="row" id="pickRow">${v.pile.map(c => cardHTML(c.k, '', `data-id="${c.id}"`)).join('')}</div>` : `<p>${U('pickWait', { p: nm(opp) })}</p>`;
  } else if (v.pending) {
    const P = v.pending, what = kindText('#' + P.kind + ':' + P.cards[0] + (P.name ? ':' + P.name : ''));
    const head = P.by === me ? U('pendMe', { k: esc(what) }) : U('pendOpp', { p: nm(P.by), k: esc(what) });
    let r = '';
    if (P.responder === me) {
      const has = v.hand.some(c => c.k === 'nope');
      r = has ? `<button class="btn big" id="nopeBtn">✋ ${U('nopeBtn')}</button><button class="btn ghost" id="passBtn">${U('passBtn')}</button>` : `<span class="hint">${U('noNope')}</span>`;
    } else r = `<span class="hint">${U('waitResp', { p: nm(P.responder) })}</span>`;
    html = `<p><b>${head}</b>${P.nopes ? ' · ' + U('pendNoped', { n: P.nopes }) : ''}</p><div class="btns">${r}</div><div class="timer"><i id="tbar"></i></div>`;
  } else if (naming && myMove()) {
    html = `<p><b>${U('nameTitle')}</b></p><div class="row" id="nameRow">${KINDS.filter(k => k !== 'mine').map(k => cardHTML(k, 'mini', `data-k="${k}"`)).join('')}</div><div class="btns"><button class="btn ghost" id="nameCancel">${U('cancel')}</button></div>`;
  } else if (v.peek) {
    html = `<p>${U('peekTitle')}</p><div class="row">${v.peek.map(k => cardHTML(k, 'mini')).join('')}</div>`;
  }
  box.hidden = !html; box.innerHTML = html;
  const on = (id, f) => { const el = box.querySelector(id); if (el) el.onclick = f; };
  on('#againBtn', () => send({ t: 'again' }));
  on('#nopeBtn', e => { e.currentTarget.disabled = true; send({ t: 'nope' }); });
  on('#passBtn', e => { e.currentTarget.disabled = true; send({ t: 'pass' }); });
  on('#hideGo', () => send({ t: 'hide', pos: hidePos }));
  on('#hideRnd', () => send({ t: 'hide', pos: 'random' }));
  on('#nameCancel', () => { naming = false; drawPrompt(); });
  const rg = box.querySelector('#hideRange');
  if (rg) { const upd = () => { hidePos = +rg.value; $('#hideLbl').textContent = hidePos >= v.deck ? U('posBottom') : posText(hidePos); }; rg.oninput = upd; upd(); }
  box.querySelectorAll('#giveRow .card').forEach(el => el.onclick = () => send({ t: 'give', id: +el.dataset.id }));
  box.querySelectorAll('#pickRow .card').forEach(el => el.onclick = () => send({ t: 'take', id: +el.dataset.id }));
  box.querySelectorAll('#nameRow .card').forEach(el => el.onclick = () => { naming = false; send({ t: 'play', ids: sel.slice(), name: el.dataset.k }); sel = []; });
}
setInterval(() => {
  const b = document.getElementById('tbar'); if (!b || !V || !V.pending) return;
  b.style.transform = `scaleX(${Math.max(0, (pendUntil - Date.now()) / pendTotal)})`;
}, 50);

/* ------------------------------------------------------------------ card info panel */
let infoK = null;
const COUNT = { mine: 1, defuse: 6, attack: 4, skip: 4, favor: 4, shuffle: 4, future: 5, nope: 5, c1: 4, c2: 4, c3: 4, c4: 4, c5: 4 };
function drawInfo() {
  const box = $('#info'); if (!box) return;
  let html = `<h2>${U('cardInfo')}</h2>`;
  if (infoK) {
    let extra = infoK === 'nope' ? U('notAlone') : infoK === 'defuse' ? U('defuseAuto') : '';
    html += `<div class="info-focus">${cardHTML(infoK, 'mini')}<div><h3>${esc(CN(infoK))}</h3><p>${esc(CD(infoK))}</p>${extra ? `<p class="hint">${esc(extra)}</p>` : ''}</div></div>`;
  } else html += `<p class="hint">${U('cardInfoHint')}</p>`;
  html += `<h3 class="gl-h">${U('allCards')}</h3><ul class="guide">${KINDS.map(k => `<li class="${k === infoK ? 'on' : ''}" data-k="${k}"><span class="gi k-${k}">${ART.svg(k)}</span><span><b>${esc(CN(k))}</b> <i>×${COUNT[k]}</i><br>${esc(CD(k))}</span></li>`).join('')}</ul>`;
  box.innerHTML = html;
}
function setInfo(k) { if (k && k !== infoK && KINDS.includes(k)) { infoK = k; drawInfo(); } }
document.addEventListener('mouseover', e => {
  const c = e.target.closest && e.target.closest('#sGame .card, #info .guide li'); if (!c) return;
  const m = c.dataset.k || (c.className.match(/\bk-(\w+)/) || [])[1]; setInfo(m);
});
document.addEventListener('focusin', e => { const c = e.target.closest && e.target.closest('#sGame .card'); if (c) setInfo((c.className.match(/\bk-(\w+)/) || [])[1]); });

/* ------------------------------------------------------------------ effects */
const fx = $('#fx');
function stamp(text, cls = '', sub = '') {
  const s = document.createElement('div'); s.className = 'stamp ' + cls; s.textContent = text; fx.appendChild(s); setTimeout(() => s.remove(), 1200);
  if (sub) { const t = document.createElement('div'); t.className = 'sub-stamp'; t.textContent = sub; fx.appendChild(t); setTimeout(() => t.remove(), 1700); }
}
function seatEl(p) { return p === V.you ? $('#hand') : $('#oppHand'); }
function flyCard(fromEl, toEl, html, delay = 0) {
  if (!fromEl || !toEl) return;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
  const d = document.createElement('div'); d.className = 'fly'; d.innerHTML = html; d.style.left = (a.left + a.width / 2 - 45) + 'px'; d.style.top = (a.top + a.height / 2 - 63) + 'px'; d.style.setProperty('--cw', '90px');
  document.body.appendChild(d);
  setTimeout(() => { d.style.transform = `translate(${b.left + b.width / 2 - a.left - a.width / 2}px,${b.top + b.height / 2 - a.top - a.height / 2}px) rotate(${Math.random() * 30 - 15}deg)`; d.style.opacity = '.2'; }, 30 + delay);
  setTimeout(() => d.remove(), 650 + delay);
}
function shake() { document.body.classList.remove('shake'); void document.body.offsetWidth; document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 600); }
function debris() {
  const c = document.createElement('canvas'); c.className = 'debris'; c.width = innerWidth; c.height = innerHeight; fx.appendChild(c);
  const g = c.getContext('2d'), cx = innerWidth / 2, cy = innerHeight * .44, ps = [];
  const cols = ['#ff5d3b', '#ffd23f', '#fff', '#2c2333', '#ff8a3d', '#a23dff'];
  for (let i = 0; i < 140; i++) { const a = Math.random() * Math.PI * 2, s = 4 + Math.random() * 14; ps.push({ x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 4, r: 3 + Math.random() * 9, c: cols[i % cols.length], rot: Math.random() * 6, vr: Math.random() * .4 - .2, sq: Math.random() < .5 }); }
  let t = 0; (function step() {
    g.clearRect(0, 0, c.width, c.height); t++;
    ps.forEach(p => { p.x += p.vx; p.y += p.vy; p.vy += .35; p.vx *= .985; p.rot += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.globalAlpha = Math.max(0, 1 - t / 110); g.fillStyle = p.c; if (p.sq) g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); else { g.beginPath(); g.arc(0, 0, p.r / 1.4, 0, 7); g.fill(); } g.restore(); });
    if (t < 110) requestAnimationFrame(step); else c.remove();
  })();
}
function confetti() { const keep = ['#ff5d3b', '#ffd23f']; debris(); }
function boomFx(saved, mineFlag) {
  const dim = document.createElement('div'); dim.className = 'dim'; fx.appendChild(dim);
  const b = document.createElement('div'); b.className = 'bigbomb'; b.innerHTML = ART.svg('mine'); fx.appendChild(b);
  SFX.fuse();
  setTimeout(() => {
    if (saved) {
      b.classList.add('calm'); const s = document.createElement('div'); s.className = 'snip'; s.textContent = '✂️'; fx.appendChild(s); SFX.snip();
      setTimeout(() => { s.remove(); stamp(U('stampDefused'), 'teal'); }, 1100);
      setTimeout(() => { b.remove(); dim.remove(); }, 2300);
    } else {
      b.remove(); const f = document.createElement('div'); f.className = 'flash'; fx.appendChild(f); SFX.boom(); shake(); debris(); stamp(U('stampBoom'), 'red');
      setTimeout(() => { f.remove(); dim.remove(); }, 1300);
    }
  }, 1300);
}
function claws(el) {
  const r = el.getBoundingClientRect();
  [-24, -18, -12].forEach((a, i) => { const c = document.createElement('div'); c.className = 'claw'; c.style.setProperty('--a', a + 'deg'); c.style.left = (r.left + r.width * .2) + 'px'; c.style.top = (r.top + r.height * .55 + i * 22) + 'px'; c.style.width = (r.width * .6) + 'px'; c.style.animationDelay = (i * 70) + 'ms'; fx.appendChild(c); setTimeout(() => c.remove(), 800); });
}
function zz(el) { const r = el.getBoundingClientRect(); ['z', 'Z', 'Z'].forEach((t, i) => { const z = document.createElement('div'); z.className = 'zz'; z.textContent = t; z.style.left = (r.left + r.width / 2 + i * 18) + 'px'; z.style.top = (r.top + r.height / 2) + 'px'; z.style.animationDelay = i * 150 + 'ms'; fx.appendChild(z); setTimeout(() => z.remove(), 1800); }); }

function runFx(v) {
  const evs = v.ev.filter(e => e.n > lastEv); if (!evs.length) return;
  lastEv = Math.max(...evs.map(e => e.n));
  let t = 0;
  evs.forEach(e => {
    setTimeout(() => playEv(e, v), t);
    t += e.type === 'boom' ? 2400 : e.type === 'play' ? 200 : 350;
  });
}
function playEv(e, v) {
  const me = v.you;
  switch (e.type) {
    case 'start': stamp(U('stampReady'), 'gold'); SFX.future(); break;
    case 'draw': SFX.draw(); if (e.by !== me) flyCard($('#deck'), $('#oppHand'), backHTML('--cw:90px')); break;
    case 'play': SFX.play(); if (e.by !== me) { flyCard($('#oppHand'), $('#discard'), cardHTML(e.kinds[0])); } break;
    case 'nope': SFX.nope(); stamp(U('stampNope'), 'red'); break;
    case 'cancel': break;
    case 'boom': boomFx(e.saved); break;
    case 'hide': stamp('🤫', 'purple', U('hiddenNote')); break;
    case 'steal': SFX.steal(); flyCard(seatEl(e.from), seatEl(e.by), backHTML('--cw:90px')); stamp(U('stampSteal'), 'orange'); break;
    case 'miss': stamp(U('stampMiss'), 'purple'); break;
    case 'take': SFX.steal(); flyCard($('#discard'), seatEl(e.by), cardHTML(e.k)); break;
    case 'fx':
      if (e.kind === 'attack') { SFX.attack(); stamp(CN('attack').toUpperCase() + '!', 'orange'); claws(seatEl(1 - e.by)); }
      if (e.kind === 'skip') { SFX.draw(); stamp(CN('skip').toUpperCase(), 'purple'); zz(seatEl(e.by)); }
      if (e.kind === 'shuffle') { SFX.shuffle(); stamp(CN('shuffle').toUpperCase() + '!', 'gold'); const d = $('#deck'); d.classList.remove('shuffling'); void d.offsetWidth; d.classList.add('shuffling'); }
      if (e.kind === 'future') { SFX.future(); const o = document.createElement('div'); o.className = 'orb'; fx.appendChild(o); setTimeout(() => o.remove(), 1300); stamp('🔮', 'purple'); }
      if (e.kind === 'favor') { SFX.steal(); stamp('🥺', 'orange', CN('favor')); }
      break;
  }
  if (e.type === 'boom' && !e.saved) setTimeout(() => { if (V && V.winner === me) { SFX.win(); } }, 1800);
}

/* ------------------------------------------------------------------ static text + language */
function applyLang() {
  document.documentElement.lang = LANG;
  $('#langBtn').innerHTML = LANG === 'en' ? '<b>EN</b> · VI' : 'EN · <b>VI</b>';
  $('#rulesBtn').textContent = U('rules');
  $('#sLobby .sub').textContent = U('lobbySub');
  $('label[for=name]').textContent = U('yourName'); $('#name').placeholder = U('namePh');
  const asN = waitKind === 'nguyen';
  $('#waitTitle').textContent = U(asN ? 'youOnline' : 'roomReady'); $('#waitSub').textContent = U(asN ? 'onlineSub' : 'roomSub');
  $('#roomCodeLbl').textContent = U('roomCode');
  $('#copyBtn').textContent = U('copy'); $('#shareBtn').textContent = U('share'); $('#waitMsg').textContent = U(waitKey);
  $('.side .tt').textContent = U('tableTalk'); drawInfo();
  if (lobbyKey) lobbyMsg(lobbyKey, lobbyErr, lobbyArgs);
  buildLobby(); buildRules();
  $('#heroArt').innerHTML = ['nope', 'mine', 'defuse'].map((k, i) => cardHTML(k, 'mini', `style="--r:${(i - 1) * 12}deg;--y:${i === 1 ? -10 : 6}px"`)).join('');
  $('#waitArt').innerHTML = ['c1', 'mine', 'c4'].map((k, i) => cardHTML(k, 'mini', `style="--r:${(i - 1) * 12}deg;--y:${i === 1 ? -8 : 4}px"`)).join('');
  $('#discard').dataset.id = '';
  if (V) render(V);
}
const RULES = {
  en: {
    title: 'How to play', tabs: ['Basics', 'The cards', 'Combos & Nope', 'Tips'],
    goal: '<b>Goal:</b> be the last player who has not blown up. One <b>Meow Mine</b> is hidden in the deck. Whoever draws it without a <b>Defuse</b> loses.',
    setupH: 'Setup (done for you)',
    setup: ['Each player gets 7 random cards plus 1 Defuse.', 'Two more Defuses and the Meow Mine are shuffled into the deck.', 'A random player goes first.'],
    turnH: 'Your turn, step by step',
    turn: ['<b>Play cards</b> (optional). Play as many as you like, one after another, or none at all. Tap a card to select it, then press <b>Play</b>.', '<b>Draw one card</b> from the deck to end your turn. Tap the deck.', 'That card goes into your hand. If it is the <b>Meow Mine</b>, see below.'],
    mineH: 'If you draw the Meow Mine',
    mine: ['If you have a <b>Defuse</b>, it is used automatically. You survive, then you choose where to hide the Mine in the deck: on top, at the bottom, anywhere in between, or at random. Your opponent does not see where.', 'If you have no Defuse: <b>BOOM</b>, you lose the game.'],
    rememberH: 'Remember',
    remember: ['Cards you play never end your turn, except <b>Attack</b> and <b>Skip</b>. Drawing a card is what ends a normal turn.', 'Your opponent cannot see your cards, and you cannot see theirs. The number next to their name is how many cards they hold.', 'The number on the deck is how many cards are left in it.'],
    cardsIntro: 'There are 53 cards. Here is what each one does. During a game, hover over or tap any card to read it in the panel on the right.',
    comboIntro: 'Cat cards do nothing alone. Play them in a set to steal. Any matching cards work for pairs and threes, even action cards, but cats are what they are for.',
    combo: [['Two of a kind', 'Take a random card from your opponent. You cannot see what you get until it arrives.'], ['Three of a kind', 'Name any card. If your opponent has one, they must give it to you. If not, you get nothing.'], ['Five different cards', 'Look through the discard pile and take any card you like.']],
    howCombo: 'To play a combo, tap all the cards of the set so they are lifted, then press <b>Play</b>.',
    nopeH: 'Nope',
    nope: ['When a card or combo is played, the other player has a few seconds to answer. A yellow bar shows the time left.', 'If they have a <b>Nope</b>, they can press <b>NOPE!</b> to cancel it. The cancelled card stays in the discard pile.', 'A Nope can be Noped back, and so on. If the number of Nopes is even, the card happens after all.', 'A Nope cannot stop a Defuse or the Meow Mine.'],
    attackH: 'Attack, in detail',
    attack: 'Attack ends your turn without drawing, and your opponent must take <b>2 turns</b> in a row. If you were attacked and you Attack back, your remaining turns are added on: they must take 2 more.',
    tips: ['Keep your Defuse safe. Without it, the Mine ends your game.', 'After you defuse, hide the Mine near the top. Your opponent is likely to draw it next.', 'Use <b>See the Future</b> before drawing. If the Mine is on top, play Skip, Attack or Shuffle instead of drawing.', 'Save a <b>Nope</b> for an Attack or a steal that would hurt.', 'When few cards are left in the deck, the Mine is close. Play carefully.', 'Steal with a pair when your opponent may be holding a Defuse.'],
    play: "Got it, let's play",
  },
  vi: {
    title: 'Cách chơi', tabs: ['Cơ bản', 'Các lá bài', 'Combo & Chặn', 'Mẹo'],
    goal: '<b>Mục tiêu:</b> là người cuối cùng chưa bị nổ. Trong chồng bài có giấu 1 lá <b>Bom Mèo</b>. Ai rút phải mà không có <b>Gỡ Bom</b> thì thua.',
    setupH: 'Chuẩn bị (máy tự làm)',
    setup: ['Mỗi người được chia ngẫu nhiên 7 lá và 1 lá Gỡ Bom.', 'Hai lá Gỡ Bom nữa và quả Bom Mèo được xáo vào chồng bài.', 'Chọn ngẫu nhiên người đi trước.'],
    turnH: 'Một lượt chơi, từng bước',
    turn: ['<b>Đánh bài</b> (không bắt buộc). Đánh bao nhiêu lá cũng được, lần lượt từng lá, hoặc không đánh lá nào. Chạm vào lá để chọn, rồi bấm <b>Đánh</b>.', '<b>Rút 1 lá</b> từ chồng bài để kết thúc lượt. Chạm vào chồng bài.', 'Lá vừa rút vào tay bạn. Nếu đó là <b>Bom Mèo</b>, xem bên dưới.'],
    mineH: 'Nếu rút phải Bom Mèo',
    mine: ['Nếu có <b>Gỡ Bom</b>, lá này được dùng tự động. Bạn sống sót, rồi chọn chỗ giấu Bom lại vào chồng bài: trên cùng, dưới cùng, ở giữa bất kỳ chỗ nào, hoặc ngẫu nhiên. Đối thủ không thấy bạn giấu ở đâu.', 'Nếu không có Gỡ Bom: <b>BÙM</b>, bạn thua.'],
    rememberH: 'Nhớ rằng',
    remember: ['Đánh bài không làm hết lượt, trừ <b>Tấn Công</b> và <b>Bỏ Lượt</b>. Bình thường phải rút 1 lá mới hết lượt.', 'Đối thủ không thấy bài của bạn, bạn cũng không thấy bài của họ. Con số cạnh tên họ là số lá họ đang cầm.', 'Con số trên chồng bài là số lá còn lại.'],
    cardsIntro: 'Bộ bài có 53 lá. Dưới đây là tác dụng của từng lá. Trong ván, rê chuột hoặc chạm vào lá bất kỳ để đọc tác dụng ở ô bên phải.',
    comboIntro: 'Lá mèo đánh một mình thì không có tác dụng. Đánh theo bộ để cướp bài. Đôi và bộ ba chỉ cần các lá giống nhau, kể cả lá hành động, nhưng lá mèo sinh ra là để dùng cho việc này.',
    combo: [['Đôi giống nhau', 'Cướp ngẫu nhiên 1 lá của đối thủ. Bạn chỉ biết đó là lá gì khi nó về tay.'], ['Bộ ba giống nhau', 'Gọi tên 1 lá bất kỳ. Nếu đối thủ có, họ phải đưa cho bạn. Nếu không có, bạn không được gì.'], ['Năm lá khác nhau', 'Xem chồng bài đã đánh và lấy 1 lá tuỳ ý.']],
    howCombo: 'Muốn đánh combo, chạm vào tất cả các lá trong bộ cho chúng nhô lên, rồi bấm <b>Đánh</b>.',
    nopeH: 'Chặn',
    nope: ['Khi một lá hay combo được đánh, người kia có vài giây để phản ứng. Thanh màu vàng cho biết thời gian còn lại.', 'Nếu có lá <b>Chặn!</b>, họ bấm <b>CHẶN!</b> để huỷ lá đó. Lá bị huỷ vẫn nằm trong chồng bài đã đánh.', 'Lá Chặn cũng có thể bị Chặn lại, cứ thế tiếp. Nếu tổng số lần Chặn là số chẵn thì lá bài ban đầu vẫn có tác dụng.', 'Không thể Chặn lá Gỡ Bom hay Bom Mèo.'],
    attackH: 'Tấn Công, chi tiết',
    attack: 'Tấn Công kết thúc lượt của bạn mà không phải rút bài, và đối thủ phải đi <b>2 lượt</b> liên tiếp. Nếu bạn đang bị tấn công mà Tấn Công lại, số lượt còn lại của bạn cộng dồn sang: họ phải đi thêm 2 lượt nữa.',
    tips: ['Giữ kỹ lá Gỡ Bom. Mất nó là Bom có thể kết thúc ván của bạn.', 'Gỡ bom xong, hãy giấu Bom gần trên cùng. Khả năng cao đối thủ sẽ rút trúng.', 'Dùng <b>Tiên Tri</b> trước khi rút. Nếu Bom nằm trên cùng, đánh Bỏ Lượt, Tấn Công hoặc Xáo Bài thay vì rút.', 'Để dành lá <b>Chặn!</b> cho một đòn Tấn Công hay cú cướp bài nguy hiểm.', 'Khi chồng bài còn ít lá, Bom đang ở rất gần. Chơi cẩn thận.', 'Cướp bài bằng một đôi khi đối thủ có thể đang giữ Gỡ Bom.'],
    play: 'Hiểu rồi, chơi thôi',
  },
};
let ruleTab = 0;
function buildRules() {
  const R = RULES[LANG], li = a => a.map(x => `<li>${x}</li>`).join('');
  const body = [
    `<p class="goal">${R.goal}</p><h3>${R.setupH}</h3><ul>${li(R.setup)}</ul><h3>${R.turnH}</h3><ol class="steps">${li(R.turn)}</ol>
     <h3>${R.mineH}</h3><div class="mine-row">${cardHTML('mine', 'mini')}<ul>${li(R.mine)}</ul></div><h3>${R.rememberH}</h3><ul>${li(R.remember)}</ul>`,
    `<p>${R.cardsIntro}</p><div class="rule-cards">${KINDS.map(k => `<figure>${cardHTML(k)}<figcaption>×${COUNT[k]}</figcaption></figure>`).join('')}</div>`,
    `<p>${R.comboIntro}</p><div class="combos">${R.combo.map(([h, t], i) => `<div class="combo"><div class="mini-fan">${(i === 0 ? ['c1', 'c1'] : i === 1 ? ['c3', 'c3', 'c3'] : ['c1', 'c2', 'c3', 'c4', 'c5']).map(k => cardHTML(k, 'mini')).join('')}</div><b>${h}</b><p>${t}</p></div>`).join('')}</div>
     <p>${R.howCombo}</p><h3>${R.nopeH}</h3><div class="mine-row">${cardHTML('nope', 'mini')}<ul>${li(R.nope)}</ul></div><h3>${R.attackH}</h3><div class="mine-row">${cardHTML('attack', 'mini')}<p>${R.attack}</p></div>`,
    `<ul class="tips">${li(R.tips)}</ul>`,
  ];
  $('#rules').innerHTML = `<button class="x" type="button" aria-label="Close" onclick="this.closest('dialog').close()">✕</button><h2>${R.title}</h2>
    <div class="rtabs" role="tablist">${R.tabs.map((t, i) => `<button type="button" role="tab" aria-selected="${i === ruleTab}" data-i="${i}">${t}</button>`).join('')}</div>
    <div class="rbody">${body[ruleTab]}</div>
    <div class="rnav">${ruleTab < 3 ? `<button class="btn ghost" type="button" id="rNext">${R.tabs[ruleTab + 1]} →</button>` : ''}<form method="dialog"><button class="btn big">${R.play}</button></form></div>`;
  $('#rules').querySelectorAll('.rtabs button').forEach(b => b.onclick = () => { ruleTab = +b.dataset.i; buildRules(); $('#rules .rbody').scrollTop = 0; });
  const n = $('#rNext'); if (n) n.onclick = () => { ruleTab++; buildRules(); };
}
function openRules() { ruleTab = 0; buildRules(); if (!$('#rules').open) $('#rules').showModal(); }
$('#langBtn').onclick = () => { LANG = LANG === 'en' ? 'vi' : 'en'; try { localStorage.setItem('mm-lang', LANG); } catch (e) {} applyLang(); };
$('#rulesBtn').onclick = openRules;
const setSound = () => { $('#soundBtn').textContent = soundOn ? '🔊' : '🔇'; $('#soundBtn').setAttribute('aria-pressed', soundOn); };
$('#soundBtn').onclick = () => { soundOn = !soundOn; try { localStorage.setItem('mm-sound', soundOn ? 'on' : 'off'); } catch (e) {} setSound(); };
$('#playBtn').onclick = playSelected;
$('#deck').onclick = () => { sel = []; send({ t: 'draw' }); };
$('#copyBtn').onclick = async () => { const i = $('#invite'); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } $('#copyBtn').textContent = U('copied'); setTimeout(() => $('#copyBtn').textContent = U('copy'), 1500); };
$('#shareBtn').onclick = () => navigator.share({ title: 'Meow Mines', url: $('#invite').value }).catch(() => {});
addEventListener('resize', () => { if (V) render(V); });

/* ------------------------------------------------------------------ lobby */
const q = new URLSearchParams(location.search);
try { $('#name').value = localStorage.getItem('mm-name') || ''; } catch (e) {}
function readName() { myName = clean($('#name').value || U('namePh')); try { localStorage.setItem('mm-name', myName); } catch (e) {} }
function buildLobby() {
  const b = $('#lobbyBtns'); b.innerHTML = '';
  const add = (k, cls, fn) => { const x = document.createElement('button'); x.className = 'btn ' + cls; x.type = 'button'; x.textContent = U(k); x.onclick = () => { readName(); fn(); }; b.appendChild(x); };
  const room = (q.get('room') || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
  if (room) add('join', 'big', () => join(PREFIX + room.toLowerCase(), 'roomClosed'));
  if (q.get('with') === 'nguyen') add('withN', 'big', () => join(NGUYEN, 'nOffline'));
  if (q.get('host') === 'nguyen') add('online', 'big', () => host(NGUYEN, true));
  add('create', room || q.get('with') || q.get('host') ? 'ghost' : 'big', () => host(PREFIX + (savedCode() || newCode()), false));
  if (!room) { const f = document.createElement('form'); f.className = 'codejoin'; f.innerHTML = `<input maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${U('codeIn')}" aria-label="${U('codeIn')}"><button class="btn" type="submit">${U('joinCode')}</button>`;
    f.onsubmit = e => { e.preventDefault(); const c = f.querySelector('input').value.replace(/[^a-z0-9]/gi, '').toLowerCase(); if (c.length >= 4) { readName(); join(PREFIX + c, 'roomClosed'); } }; b.appendChild(f); }
  const h = document.createElement('button'); h.className = 'btn ghost'; h.type = 'button'; h.textContent = U('howTo'); h.onclick = openRules; b.appendChild(h);
  $('#quick').innerHTML = `<b>${U('quickH')}</b><ol>${[1, 2, 3].map(i => `<li>${U('quick' + i)}</li>`).join('')}</ol>`;
}
setSound(); applyLang();
if (typeof Peer === 'undefined') lobbyMsg('libErr', true);
window.__mm = { get V() { return V; }, get peer() { return peer; }, fx: e => playEv(e, V) };      // for debugging in the console
})();
