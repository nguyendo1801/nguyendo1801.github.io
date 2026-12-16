/* Swarm Duo: a co-op survival shooter for one or two players, peer to peer (PeerJS / WebRTC).
   The host runs the whole simulation and sends snapshots about 20 times a second. The guest moves its own hero locally
   (so steering feels instant), sends its position, and draws everything else from the snapshots. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const PREFIX = 'swarmduo-v1-', CODE_AB = 'abcdefghjkmnpqrstuvwxyz23456789';
// STUN finds a direct path; a TURN relay is needed when both networks are strict (mobile data).
const TURN = [];
const PEER_OPTS = { debug: 1, config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }, ...TURN] } };
const TAU = Math.PI * 2, SEND_MS = 50;
// the swarm keeps growing: more enemies at once every wave (capped so phones keep up)
const maxE = () => Math.min(330, 180 + 6.5 * (S ? S.D : 0));     // fewer at once: easier to read, lighter on phones
const DASH_CD = 5, DASH_T = .14, DASH_V = 1100, WAVE_CD = 16, WALL_R = 210;
// bytes still waiting to leave on the link to the guest. On a slow phone network snapshots pile up there,
// and everything the guest sees (and so the answer to each tap) arrives seconds late: skip a snapshot instead.
const backlog = c => { try { const x = c && (c.cur || c), dc = x && (x.dc || x.dataChannel); return (dc && dc.bufferedAmount || 0) + (x && x.bufferSize ? x.bufferSize * 4000 : 0); } catch (e) { return 0; } };
const sendMs = () => conn && conn.relay ? 110 : SEND_MS;   // the relay goes through a shared server: send less often
// between waves there is a build break with no new enemies
// endless waves; bosses on every 3rd wave, a surround event on every 4th
const BOSS_CYCLE = [['king'], ['queen'], ['golem'], ['twinA', 'twinB'], ['titan']];
const waveDur = n => Math.min(70, 45 + 3 * n);
const waveBoss = n => n % 3 === 2 ? BOSS_CYCLE[((n - 2) / 3) % BOSS_CYCLE.length] : null;
// Charms that weaken the swarm for a few waves. cut = how many levels weaker, w = for how many waves.
// While any charm works the difficulty level does not rise; afterwards it picks up where it was.
const CHARMS = { calm: { cut: 3, w: 2, c0: 30, cD: 12 }, calm2: { cut: 6, w: 3, c0: 90, cD: 28 }, calm3: { cut: 12, w: 1, c0: 70, cD: 22 } };
const CALM_MAX = 8;
const calmCost = (D, k = 'calm') => Math.round(CHARMS[k].c0 + CHARMS[k].cD * D);
const BREAK_T = 25, PREP_T = 15;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const r1 = v => Math.round(v);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clean = s => String(s || '').replace(/[<>&"]/g, '').trim().slice(0, 14) || 'Player';
function segD2(px, py, x1, y1, x2, y2) { const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy; const k = l ? clamp(((px - x1) * dx + (py - y1) * dy) / l, 0, 1) : 0; const qx = x1 + dx * k - px, qy = y1 + dy * k - py; return qx * qx + qy * qy; }

/* ------------------------------------------------------------------ text */
const TX = {
  en: {
    tagline: 'Pick a hero and see how many waves of the swarm you can hold off, alone or with a friend. Your hero shoots by itself; between waves you build a base.',
    yourName: 'Your name', resumeRun: '▶ Continue wave {n}', resumeSolo: '▶ Continue solo game (wave {n})', clearLeft: 'Clear the rest: {n} left', newVer: '🔄 New version: reload in a break', layN: 'Style: {s}', baseAdd: 'New base', baseDel: 'Drop base {n}', baseTip: 'Your workers build every base on the map. Stand where you want one and tap 🏰; stand inside a base and tap 📐 to change its style.', lkLan: 'same Wi-Fi', lkP2p: 'direct', lkSrv: 'via a server', pingT: 'Delay between the two players (there and back). Under 80 ms feels instant.', savesBtn: '📂 Saved games ({n})', savesT: 'Saved games', svBack: 'Back', svLatest: 'latest', svMark: 'checkpoint', svHand: 'saved by you', svLost: 'lost: retry from here', svWon: 'won', svWith: 'with {p}', svSolo: 'solo', svDel: 'Delete?', svNone: 'No saved games yet.', pSave: '💾 Save a copy', svDone: '💾 Saved a copy of wave {n} (from the last build break).', svNo: 'Nothing to save yet: the game saves in build breaks.', svTip: 'Every build break is saved, and every 10th wave also keeps a checkpoint. Playing on from a checkpoint or a copy starts a new branch, so the original stays.', svWave: 'Wave {n}', wAutoT: 'Workers build on their own', wAutoTip: 'In build breaks your workers spend your spare gold: gold mines first (while they pay back within ~8 breaks), then towers next to them, in neat rings around your base: gold mines in the middle, then a ring of walls, a ring of towers, walls in front of each tower, and traps outside. They keep a reserve and spend at most half of what you had. In fights they pick up coins near you.', on: 'On', off: 'Off', helperLeft: 'a helper left (unpaid)', autoPick: 'picked for you in {s} s', resumeDuo: '▶ Continue wave {n} with {p}', waitMate: 'Waiting for {p} to come back (room {c}). The break clock waits too; tap Ready to go on alone.', rejoinRoom: '▶ Rejoin room {c}', rejoining: 'Connection lost. Getting back into the game…', solo: 'Play solo', create: 'Play with a friend', join: 'Join the game', connecting: 'Connecting…', guideBtn: '📖 How to play',
    roomReady: 'Room ready', roomSub: 'Send the link (or tell them the code) and keep this page open. The game starts when they join.', copy: 'Copy link', copied: 'Copied!', share: 'Share…', waiting: 'Waiting for your friend', soloInstead: 'Play solo instead',
    full: 'That game already has two players.', roomClosed: 'That room is closed. Ask your friend for a new link.', holdRoom: 'Getting room {c} back… (a few seconds)', netRetry: 'Cannot reach the room server right now (it may be busy, or blocking this Wi-Fi for a while). Trying again by itself — or switch to mobile data.', waitHost: 'The room is not answering yet. The friend who made it must have the game page open (after a reload they need to tap Continue). Still trying…', netErr: 'Connection problem ({e}). Try again.', libErr: 'Could not load the connection library. Check your internet and reload.', hostLeft: 'The host left the game.',
    quick: ['<b>Move</b> by dragging anywhere on the screen, or with WASD / arrow keys. Your hero <b>shoots by itself</b>.', 'Pick a <b>hero</b>. Grab <b>green gems</b>, level up, pick 1 of 3 skills. Waves never end and get <b>slowly</b> harder; a boss comes every 3rd wave.', 'Between waves you get a <b>build break</b>: spend <b>🪙 gold</b> on walls, towers and traps, and stand on one and press its button again to <b>upgrade</b> it.'],
    pickTitle: 'Level up! Choose a skill', endless: 'Endless', xNow: '(total {a})', pickSub: 'Level {n}', waitMate: 'Waiting for {p} to choose…', reroll: 'Reroll ({n}/2)', select: 'Pick', newSkill: 'NEW', maxLv: 'max {n}',
    mateHas: '{p} has:', comboTip: 'Tip: take a different element (❄ 🔥 ⚡) than your partner. When two players\' elements meet on one enemy, it is a Team Combo: ×1.6 damage.',
    paused: 'Paused', pausedBy: 'Paused by {p}', resume: 'Resume', quit: 'Leave', again: 'Play again', close: 'Got it',
    win: 'You survived!', lose: 'The swarm got you', endSub: 'Wave {w} (best {b}) · level {l} · {k} enemies · {c} combos ({tc} team)', boss: 'BOSS', ring: 'SURROUNDED!',
    down: '{p} is down! Stand next to them to revive.', mateLeft: '{p} left. You are on your own now.', youDown: 'You are down. Wait for {p} to revive you.',
    rx: ['SHATTER', 'FREEZE', 'OVERLOAD'], team: 'TEAM ',
    tags: { bullet: 'Bullet', deploy: 'Deployable', weapon: 'Weapon', passive: 'Passive', chill: '❄ Chill', burn: '🔥 Burn', shock: '⚡ Shock', coop: '🤝 Co-op only' },
    gTitle: 'How to play', gTabs: ['Basics', 'Heroes', 'Build', 'Skills', 'Combos', 'Co-op', 'Enemies'],
    gBasics: ['<b>Move</b>: drag anywhere on the screen (a joystick appears under your finger), or use WASD / arrow keys. That is the only control.', 'Your hero <b>aims and shoots by itself</b> at the nearest enemy. Your job is to stay out of the crowd.', '<b>Green gems</b> are XP. On each level up, choose <b>1 of 3 skills</b>. Every skill can level up several times (the dots on the card). You get 2 rerolls a game.', '<b>Pink hearts</b> heal 30 HP. Enemies with a <b>gold glow</b> are elite: tough, but they drop a lot of XP.', 'Waves <b>never end</b>: each one is a little harder than the last. See how far you get (your best wave is saved).', 'Between waves there is a <b>25-second build break</b>: no enemies, your buildings are repaired, downed partners get up, and everyone gets bonus gold. Press <b>Ready</b> to start the next wave early.', 'Every <b>3rd wave</b> brings a boss; that wave only ends once the boss is down. Every 4th wave the swarm <b>surrounds</b> you.', 'Enemies grow stronger <b>without limit</b>, a bit faster the longer you last. In a build break you can buy <b>charms</b> to weaken them for a while: 😌 Calm (as weak as 3 waves earlier, for 2 waves), 🌙 Moon (6 waves earlier, for 3 waves), 🕊️ Dove (12 waves earlier, for 1 wave). While a charm works the difficulty does not rise; afterwards the swarm picks up where it was. Charms stack; prices grow with the difficulty.', 'Pause with the ❚❚ button, or P / Esc.', '<b>Stop and continue later</b>: the game saves itself at every build break (kept for 2 weeks). Next time the host opens the game and taps <b>Continue</b>; the friend opens the same link or taps <b>Rejoin room</b>. The break waits until both are back.'],
    gGroups: { bullet: 'Your gun', elem: 'Elements', deploy: 'Helpers', passive: 'Body', coop: 'Co-op only (2 players)' },
    gCombo1: 'Some skills put an <b>element</b> on enemies for 3 seconds:', gEls: ['<b>❄ Chill</b> slows the enemy. From: Frost Nova.', '<b>🔥 Burn</b> hurts over time. From: Cluck Bomb, Fire Trail.', '<b>⚡ Shock</b>. From: Storm Drone, Lightning Tether.'],
    gCombo2: 'If an enemy that has one element is hit by a <b>different</b> one, the two react:', gRx: ['<b>❄ + 🔥 Shatter</b>: a big hit on that enemy.', '<b>❄ + ⚡ Freeze</b>: the enemy cannot move for 1.6 s, plus damage.', '<b>🔥 + ⚡ Overload</b>: an explosion that hits every enemy around.'],
    gCombo3: '<b>Team Combo</b>: if the two elements came from <b>different players</b>, the reaction does <b>×1.6</b> damage. Reaction damage also grows as the game goes on, so combos matter most against late bosses.',
    gCoop: ['Send the invite link; both of you play the same map in real time.', '<b>XP and level are shared</b>: a gem picked by either of you levels up both. Each player picks their own skill.', 'Split the elements: one takes Frost, the other Fire or Shock, and every reaction becomes a Team Combo.', '<b>Co-op skills</b> only show up in a 2-player game: Lightning Tether, Guardian Aura, Battle Link, Hunter\'s Mark, Field Medic. They are stronger the closer you play together.', 'If your partner falls, stand inside the dashed ring around them for 3 s to revive them. If both fall, the game is over.', 'An arrow at the edge of the screen points to your partner. With two players, enemies and bosses are tougher.'],
    gFoesH: 'Enemies', gBossH: 'Bosses',
    no_gold: 'Not enough gold.', no_cap: 'No free building slot.', no_max: 'Already at max.', no_down: 'You are down: wait for your partner to revive you.', no_paused: 'The game is paused.', no_busy: 'Not now: finish the level-up pick first.', no_shut: 'The shop only opens in the build break between waves.', no_late: 'Too late: this pick was already made for you.', slowNet: 'Slow connection: sending your tap…', jsErr: 'Error (send a screenshot to Nguyen): {e}',
    pickHero: 'Choose your hero', capTip: 'Your buildings / how many you may have. You get 2 more slots every wave; Land Deeds in the shop add 4.', sell: 'Sell +{n} 🪙', tapBuild: 'Tap again to build · 🪙 {c}', tapUp: 'Tap again to upgrade to level {l} · 🪙 {c}', needGold: 'Not enough gold (🪙 {c})', noSlot: 'No free slot ({n}/{m}). Sell one, or wait for the next wave.', lvlN: 'level {l}', ofP: '{p}’s', standUp: 'Stand on it and tap its button to upgrade.', joinedWait: 'Connected to the room. Waiting for the host to come back to the game page…', mateAway: '{p} left the game page for a moment. Waiting…', roomCode: 'Room code', codeIn: 'Room code', joinCode: 'Join', invited: 'You are invited to room {c}. Pick a hero, then press Join the game.',
    natErr: 'Still cannot connect. If your friend switched to another app, ask them to come back to the game page. If it still fails, one of your networks blocks direct connections (common on mobile data): try both on the same Wi-Fi.',
    shopBtn: '🛒 Shop', shopT: 'Shop', team: 'team', owned: 'owned {n}/{m}', swarmLv: 'swarm level {n}', buy: 'Buy', soldOut: 'Max', shopNote: 'Team items help both players; whoever buys pays.',
    siegeBan: 'Siege! Wall-breakers rush your base', gShopH: 'Shop (build breaks)', waveLbl: 'Wave {n}', calmBtn: 'Calm Charm', calmLeft: '{n} waves left', calmOn: 'Charm: enemies as weak as {c} waves earlier ({n} waves incl. this one)', calmBan: 'THE SWARM CALMS DOWN', bossLeft: 'Beat the boss!', buildLbl: '🔨 Build', ready: 'Ready', readyN: 'Ready ({a}/{b})', buildTip: 'Build break: the swarm pulled back. Build and upgrade, then press Ready.', waveBan: 'WAVE {n}', buildBan: 'BUILD TIME  +{n} 🪙', maxed: 'MAX',
    upAll: '⬆ Upgrade all ({n}) · 🪙 {c}', upAllTip: 'Raises each of your buildings by one level. Short on gold? The cheapest ones go first.',
    gLvl: 'A building’s level shows in its color: <b style="color:#3fbf5a">green 2</b>, <b style="color:#2f8fe8">blue 3</b>, <b style="color:#a35cf0">purple 4</b>, <b style="color:#ef4a3a">red 5</b>, and at level 6 it is <b style="color:#ffd23f">plated in gold</b>. Past that come <b>star levels</b> ★1 to ★6 (up to level 12), each twice the price of the last: a home for late-game gold (gold mines stop at 6). In the build break, <b>⬆ Upgrade all</b> raises every building you own by one level (cheapest first if gold runs short).',
    quakeBan: 'EARTHQUAKE!', champ: ['RAGING DREAD', 'SPORE DREAD', 'BROOD DREAD'], dashT: 'Dash (Space): a quick dodge, nothing can hurt you for a moment. Every 5 s.', waveT: 'Shockwave (E): throws enemies back, stuns them and wipes enemy shots around you. Every 16 s.', fxAuto: '✨ Effects: auto', fxLow: '✨ Effects: low',
    quick4: '<b>💨 Dash</b> (Space) and <b>💥 Shockwave</b> (E, or the round buttons) save you when the swarm closes in.',
    gDash: '<b>💨 Dash</b> (Space, or the round button on the right): a quick dodge the way you move (backwards if you stand still). For a moment <b>nothing can hurt you</b>, so dash through a charge, a slam, a crack or a ring of shots. Ready again after 5 s.',
    gWave: '<b>💥 Shockwave</b> (E): throws enemies around you back, stuns them for a moment and wipes out the enemy shots near you. Save it for when you are surrounded. Ready again after 16 s.',
    gQuake: '<b>⚠ Earthquakes</b> strike at random from wave 3. Cracks glow on the ground (one right under each hero), then burst: they hurt heroes, enemies and buildings. Step out, or dash. Lure the swarm into them: a crack takes almost half the HP of a normal enemy. Buildings only get shaken: usually 8–25% of their HP, rarely up to half, and a quake never knocks one down.',
    gDread: '<b>☠ Dreads</b> show up at random from wave 4 (two at a time later on): huge enemies with a red ring and a very long HP bar. A red arrow at the edge of the screen shows where they are. Raging Dreads are fast, Spore Dreads fire rings of spores, Brood Dreads keep calling bats. They tear through walls but drop lots of gold and XP, and every third volley of your gun goes to a Dread nearby.',
    gWallAggro: 'Enemies <b>go for buildings</b>: any enemy that comes near a building with no wall in the way wrecks it first, and otherwise attacks the nearest wall instead of you (bosses, Wisps and Menders do not care). Put walls in front of your towers as bait, and the swarm stands still in the line of fire.',
    gHeroes: 'Pick a hero in the lobby. Each one plays differently; in a 2-player game each of you picks your own.',
    gBuild: ['Enemies drop <b>🪙 gold</b>, whoever picks it up keeps it, and every build break gives everyone a bonus.', 'Tap a building on the <b>build bar</b> (or the number keys) to place it where you stand. Stand <b>on</b> one of your own buildings and press the same button to <b>upgrade</b> it (up to level 12; each level costs more, and past 6 each one doubles: more HP, more damage, more range). The button shows ⬆ and the price.', 'Buildings are tough and grow stronger every wave. <b>Spiked walls</b> hurt whatever chews on them, so a wall line in front of towers is a killing zone. Walls also <b>block enemy shots</b>, so hide behind them from spitters and bosses. Leave a gap and make the swarm come through it.', 'Stand on one of your buildings and press <b>♻️ Sell</b> (or X) to tear it down and get <b>60%</b> of what you paid back, so you can rebuild your base somewhere else.', 'Every build break <b>repairs all buildings</b> and refills traps. The Engineer also repairs buildings near them during a wave.', 'Put <b>element buildings</b> together for combo traps: a Frost Totem beside a Fire Pit shatters what walks by. If you and your partner build different elements, the reactions are <b>Team Combos</b>. Bosses hit buildings hard, and slams wreck them. Each player starts with room for 8 buildings and gets 2 more every wave; Land Deeds in the shop add 4 more.'],
  },
  vi: {
    tagline: 'Chọn nhân vật và xem bạn trụ được bao nhiêu đợt quái, một mình hoặc cùng bạn. Nhân vật tự bắn; giữa các đợt thì xây căn cứ.',
    yourName: 'Tên của bạn', resumeRun: '▶ Chơi tiếp đợt {n}', resumeSolo: '▶ Chơi tiếp ván một mình (đợt {n})', clearLeft: 'Diệt nốt {n} con!', newVer: '🔄 Có bản mới: tải lại lúc nghỉ', layN: 'Kiểu: {s}', baseAdd: 'Base mới ở đây', baseDel: 'Bỏ base {n}', baseTip: 'Thợ xây lo hết mọi base trên bản đồ. Đứng chỗ muốn đặt base rồi bấm 🏰; đứng trong một base rồi bấm 📐 để đổi kiểu của base đó.', lkLan: 'cùng Wi-Fi', lkP2p: 'nối thẳng', lkSrv: 'qua máy chủ', pingT: 'Độ trễ giữa hai người chơi (đi và về). Dưới 80 ms là gần như tức thì.', savesBtn: '📂 Ván đã lưu ({n})', savesT: 'Ván đã lưu', svBack: 'Quay lại', svLatest: 'mới nhất', svMark: 'mốc', svHand: 'bạn tự lưu', svLost: 'đã thua: chơi lại từ đây', svWon: 'đã thắng', svWith: 'cùng {p}', svSolo: 'một mình', svDel: 'Xoá?', svNone: 'Chưa có ván nào được lưu.', pSave: '💾 Lưu bản sao', svDone: '💾 Đã lưu bản sao đợt {n} (từ giờ nghỉ gần nhất).', svNo: 'Chưa có gì để lưu: game tự lưu vào giờ nghỉ xây.', svTip: 'Mỗi giờ nghỉ xây đều được lưu, cứ 10 đợt giữ thêm một mốc. Chơi tiếp từ mốc hoặc bản sao sẽ mở nhánh mới, bản gốc vẫn còn nguyên.', svWave: 'Đợt {n}', wAutoT: 'Thợ tự xây', wAutoTip: 'Giờ nghỉ, thợ tự dùng vàng dư của bạn: xây và nâng mỏ vàng trước (khi mỏ hoàn vốn trong khoảng 8 giờ nghỉ), rồi xây tháp cạnh mỏ, thành các vòng tròn gọn gàng quanh căn cứ: mỏ vàng ở giữa, rồi một vòng tường, một vòng tháp, tường chắn trước mỗi tháp, và bẫy ở ngoài cùng. Luôn chừa lại một ít và tiêu tối đa một nửa số vàng bạn có. Lúc đánh nhau thì đi nhặt vàng quanh bạn.', on: 'Bật', off: 'Tắt', helperLeft: 'một người bỏ đi (không đủ lương)', autoPick: 'tự chọn sau {s} giây', resumeDuo: '▶ Chơi tiếp đợt {n} với {p}', waitMate: 'Đang chờ {p} vào lại (phòng {c}). Giờ nghỉ cũng dừng chờ; bấm Sẵn sàng nếu muốn chơi tiếp một mình.', rejoinRoom: '▶ Vào lại phòng {c}', rejoining: 'Mất kết nối. Đang vào lại ván…', solo: 'Chơi một mình', create: 'Chơi cùng bạn', join: 'Vào ván', connecting: 'Đang kết nối…', guideBtn: '📖 Hướng dẫn',
    roomReady: 'Phòng đã sẵn sàng', roomSub: 'Gửi link (hoặc đọc mã phòng) cho bạn và giữ nguyên trang này. Họ vào là ván bắt đầu.', copy: 'Copy link', copied: 'Đã copy!', share: 'Chia sẻ…', waiting: 'Đang chờ bạn vào', soloInstead: 'Chơi một mình thôi',
    full: 'Ván này đã đủ 2 người.', roomClosed: 'Phòng này đã đóng. Xin bạn link mới nhé.', holdRoom: 'Đang lấy lại phòng {c}… (vài giây)', netRetry: 'Chưa vào được máy chủ phòng (có thể máy chủ đang bận hoặc tạm chặn Wi-Fi này). Game tự thử lại — hoặc chuyển sang 4G.', waitHost: 'Phòng chưa trả lời. Người tạo phòng phải đang mở trang game (nếu họ vừa tải lại trang thì họ cần bấm Chơi tiếp). Vẫn đang thử lại…', netErr: 'Lỗi kết nối ({e}). Thử lại nhé.', libErr: 'Không tải được thư viện kết nối. Kiểm tra mạng rồi tải lại trang.', hostLeft: 'Chủ phòng đã rời ván.',
    quick: ['<b>Di chuyển</b> bằng cách kéo ngón tay ở bất kỳ đâu, hoặc WASD / phím mũi tên. Nhân vật <b>tự bắn</b>.', 'Chọn <b>nhân vật</b>. Nhặt <b>ngọc xanh</b>, lên cấp, chọn 1 trong 3 kỹ năng. Đợt quái vô tận và khó lên <b>từ từ</b>; cứ 3 đợt có một boss.', 'Giữa các đợt có <b>giờ nghỉ để xây</b>: tiêu <b>🪙 vàng</b> xây tường, tháp, bẫy; đứng đè lên công trình và bấm lại nút cùng loại để <b>nâng cấp</b>.'],
    pickTitle: 'Lên cấp! Chọn kỹ năng', endless: 'Vô hạn', xNow: '(tổng {a})', pickSub: 'Cấp {n}', waitMate: 'Đang chờ {p} chọn…', reroll: 'Đổi lựa chọn ({n}/2)', select: 'Chọn', newSkill: 'MỚI', maxLv: 'tối đa {n}',
    mateHas: '{p} đang có:', comboTip: 'Mẹo: chọn nguyên tố (❄ 🔥 ⚡) khác đồng đội. Khi nguyên tố của hai người gặp nhau trên một con quái là Combo Đồng Đội: sát thương ×1,6.',
    paused: 'Tạm dừng', pausedBy: '{p} đã tạm dừng', resume: 'Chơi tiếp', quit: 'Thoát', again: 'Chơi lại', close: 'Đã hiểu',
    win: 'Sống sót thành công!', lose: 'Bầy quái đã thắng', endSub: 'Đợt {w} (kỷ lục {b}) · cấp {l} · {k} quái · {c} combo ({tc} đồng đội)', boss: 'BOSS', ring: 'BỊ BAO VÂY!',
    down: '{p} bị hạ! Đứng cạnh để hồi sinh.', mateLeft: '{p} đã rời đi. Giờ bạn chiến một mình.', youDown: 'Bạn bị hạ. Chờ {p} tới hồi sinh.',
    rx: ['VỠ BĂNG', 'ĐÓNG BĂNG', 'QUÁ TẢI'], team: 'ĐỒNG ĐỘI · ',
    tags: { bullet: 'Đạn', deploy: 'Triển khai', weapon: 'Vũ khí', passive: 'Bị động', chill: '❄ Lạnh', burn: '🔥 Cháy', shock: '⚡ Điện', coop: '🤝 Chỉ khi chơi đôi' },
    gTitle: 'Hướng dẫn', gTabs: ['Cơ bản', 'Nhân vật', 'Xây dựng', 'Kỹ năng', 'Combo', 'Chơi đôi', 'Quái & Boss'],
    gBasics: ['<b>Di chuyển</b>: kéo ngón tay ở bất kỳ đâu trên màn hình (cần điều khiển hiện ra dưới ngón tay), hoặc WASD / phím mũi tên. Chỉ cần vậy thôi.', 'Nhân vật <b>tự ngắm và tự bắn</b> quái gần nhất. Việc của bạn là né khỏi đám đông.', '<b>Ngọc xanh</b> là kinh nghiệm. Mỗi lần lên cấp, chọn <b>1 trong 3 kỹ năng</b>. Mỗi kỹ năng nâng được nhiều cấp (các chấm trên thẻ). Mỗi ván có 2 lần đổi lựa chọn.', '<b>Trái tim hồng</b> hồi 30 máu. Quái có <b>viền vàng</b> là quái tinh anh: trâu hơn nhưng rơi nhiều kinh nghiệm.', 'Đợt quái <b>vô tận</b>: đợt sau khó hơn đợt trước một chút. Xem bạn đi được bao xa (đợt cao nhất được lưu lại).', 'Giữa các đợt có <b>25 giây nghỉ để xây</b>: không có quái, công trình được sửa đầy, đồng đội bị hạ tự đứng dậy, mỗi người được thưởng vàng. Bấm <b>Sẵn sàng</b> để vào đợt sau sớm hơn.', 'Cứ <b>3 đợt</b> có một boss; đợt đó chỉ kết thúc khi boss bị hạ. Cứ 4 đợt bầy quái sẽ <b>bao vây</b> bạn.', 'Quái mạnh lên <b>không giới hạn</b>, càng về sau càng tăng nhanh. Trong giờ nghỉ có thể mua <b>bùa</b> để làm quái yếu đi một thời gian: 😌 Xoa Dịu (yếu như 3 đợt trước, trong 2 đợt), 🌙 Trăng (6 đợt trước, trong 3 đợt), 🕊️ Bồ Câu (12 đợt trước, trong 1 đợt). Khi bùa còn tác dụng thì độ khó không tăng; hết bùa thì quái tính tiếp từ mức cũ. Các bùa cộng dồn; giá tăng theo độ khó.', 'Tạm dừng bằng nút ❚❚, hoặc phím P / Esc.', '<b>Nghỉ rồi chơi tiếp</b>: game tự lưu ở mỗi giờ nghỉ (giữ 2 tuần). Lần sau, chủ phòng mở game và bấm <b>Chơi tiếp</b>; bạn kia mở lại link cũ hoặc bấm <b>Vào lại phòng</b>. Giờ nghỉ sẽ chờ tới khi cả hai vào lại.'],
    gGroups: { bullet: 'Súng của bạn', elem: 'Nguyên tố', deploy: 'Trợ thủ', passive: 'Cơ thể', coop: 'Chỉ khi chơi đôi' },
    gCombo1: 'Một số kỹ năng gắn <b>nguyên tố</b> lên quái trong 3 giây:', gEls: ['<b>❄ Lạnh</b> làm quái chậm lại. Từ: Vụ Nổ Băng.', '<b>🔥 Cháy</b> gây sát thương theo thời gian. Từ: Bom Gà, Vệt Lửa.', '<b>⚡ Điện</b>. Từ: Drone Sấm Sét, Dây Sét Nối.'],
    gCombo2: 'Nếu quái đang dính một nguyên tố mà bị trúng nguyên tố <b>khác</b>, hai cái sẽ phản ứng:', gRx: ['<b>❄ + 🔥 Vỡ Băng</b>: một đòn cực mạnh lên con quái đó.', '<b>❄ + ⚡ Đóng Băng</b>: quái đứng yên 1,6 giây, kèm sát thương.', '<b>🔥 + ⚡ Quá Tải</b>: nổ tung, trúng mọi con quái xung quanh.'],
    gCombo3: '<b>Combo Đồng Đội</b>: nếu hai nguyên tố đến từ <b>hai người khác nhau</b>, phản ứng gây sát thương <b>×1,6</b>. Sát thương phản ứng còn tăng dần theo thời gian, nên combo rất quan trọng khi đánh boss cuối.',
    gCoop: ['Gửi link mời; cả hai chơi cùng một bản đồ, thời gian thực.', '<b>Kinh nghiệm và cấp là chung</b>: ai nhặt ngọc thì cả hai cùng lên cấp. Mỗi người tự chọn kỹ năng của mình.', 'Chia nguyên tố: một người lấy Băng, người kia lấy Lửa hoặc Điện, thì mọi phản ứng đều là Combo Đồng Đội.', '<b>Kỹ năng phối hợp</b> chỉ xuất hiện khi chơi đôi: Dây Sét Nối, Hào Quang Hộ Vệ, Liên Kết Chiến Đấu, Dấu Săn, Cứu Thương. Đứng càng gần nhau càng mạnh.', 'Nếu đồng đội bị hạ, đứng trong vòng nét đứt quanh họ 3 giây để hồi sinh. Cả hai cùng bị hạ là thua.', 'Mũi tên ở mép màn hình chỉ vị trí đồng đội. Chơi đôi thì quái và boss trâu hơn.'],
    gFoesH: 'Quái', gBossH: 'Boss',
    no_gold: 'Không đủ vàng.', no_cap: 'Hết chỗ xây.', no_max: 'Đã ở cấp tối đa.', no_down: 'Bạn đang gục: chờ đồng đội cứu.', no_paused: 'Game đang tạm dừng.', no_busy: 'Chưa được: chọn kỹ năng lên cấp trước đã.', no_shut: 'Cửa hàng chỉ mở trong giờ nghỉ giữa các đợt.', no_late: 'Muộn rồi: lượt chọn này đã được tự chọn cho bạn.', slowNet: 'Mạng chậm: đang gửi thao tác của bạn…', jsErr: 'Lỗi (chụp màn hình gửi Nguyên): {e}',
    pickHero: 'Chọn nhân vật', capTip: 'Số công trình của bạn / số tối đa. Mỗi đợt được thêm 2 chỗ; Giấy Phép Đất trong cửa hàng cho thêm 4.', sell: 'Phá bỏ +{n} 🪙', tapBuild: 'Chạm lần nữa để xây · 🪙 {c}', tapUp: 'Chạm lần nữa để nâng lên cấp {l} · 🪙 {c}', needGold: 'Chưa đủ vàng (🪙 {c})', noSlot: 'Hết chỗ xây ({n}/{m}). Phá bớt, hoặc chờ đợt sau.', lvlN: 'cấp {l}', ofP: 'của {p}', standUp: 'Đứng lên nó và bấm nút cùng loại để nâng cấp.', joinedWait: 'Đã nối được với phòng. Đang chờ chủ phòng quay lại trang game…', mateAway: '{p} vừa rời trang game một lúc. Đang chờ…', roomCode: 'Mã phòng', codeIn: 'Mã phòng', joinCode: 'Vào', invited: 'Bạn được mời vào phòng {c}. Chọn nhân vật rồi bấm Vào ván.',
    natErr: 'Vẫn chưa nối được. Nếu bạn kia đang mở app khác, nhờ họ quay lại trang game. Nếu vẫn không được thì mạng của một trong hai người chặn kết nối trực tiếp (hay gặp với 4G): thử cho cả hai dùng chung một wifi.',
    shopBtn: '🛒 Cửa hàng', shopT: 'Cửa hàng', team: 'cả đội', owned: 'đã có {n}/{m}', swarmLv: 'mức quái {n}', buy: 'Mua', soldOut: 'Tối đa', shopNote: 'Món của cả đội có tác dụng cho cả hai người; ai mua người đó trả.',
    siegeBan: 'Công thành! Boss phá thành lao vào căn cứ', gShopH: 'Cửa hàng (giờ nghỉ)', waveLbl: 'Đợt {n}', calmBtn: 'Bùa Xoa Dịu', calmLeft: 'còn {n} đợt', calmOn: 'Bùa: quái yếu như {c} đợt trước (còn {n} đợt, tính cả đợt này)', calmBan: 'BẦY QUÁI DỊU XUỐNG', bossLeft: 'Hạ boss đi!', buildLbl: '🔨 Xây', ready: 'Sẵn sàng', readyN: 'Sẵn sàng ({a}/{b})', buildTip: 'Giờ nghỉ để xây: bầy quái đã rút. Xây và nâng cấp, rồi bấm Sẵn sàng.', waveBan: 'ĐỢT {n}', buildBan: 'GIỜ XÂY DỰNG  +{n} 🪙', maxed: 'TỐI ĐA',
    upAll: '⬆ Nâng hết ({n}) · 🪙 {c}', upAllTip: 'Nâng mỗi công trình của bạn lên 1 cấp. Thiếu vàng thì nâng cái rẻ trước.',
    gLvl: 'Cấp của công trình hiện bằng màu: <b style="color:#3fbf5a">xanh lá cấp 2</b>, <b style="color:#2f8fe8">xanh dương cấp 3</b>, <b style="color:#a35cf0">tím cấp 4</b>, <b style="color:#ef4a3a">đỏ cấp 5</b>, và cấp 6 thì <b style="color:#ffd23f">dát vàng</b>. Sau đó là <b>cấp sao</b> ★1 tới ★6 (tới cấp 12), mỗi cấp đắt gấp đôi cấp trước: chỗ tiêu vàng cuối ván (mỏ vàng dừng ở cấp 6). Trong giờ nghỉ, nút <b>⬆ Nâng cấp tất cả</b> nâng mọi công trình của bạn lên 1 cấp (thiếu vàng thì nâng cái rẻ trước).',
    quakeBan: 'ĐỘNG ĐẤT!', champ: ['HUNG THẦN CUỒNG NỘ', 'HUNG THẦN BÀO TỬ', 'HUNG THẦN ĐẺ QUÂN'], dashT: 'Lướt (Space): né nhanh, không mất máu trong chốc lát. Hồi 5 giây.', waveT: 'Sóng Chấn (E): hất quái ra xa, làm choáng và xoá đạn quái quanh bạn. Hồi 16 giây.', fxAuto: '✨ Hiệu ứng: tự động', fxLow: '✨ Hiệu ứng: ít',
    quick4: '<b>💨 Lướt</b> (Space) và <b>💥 Sóng Chấn</b> (E, hoặc hai nút tròn) cứu bạn khi bị quái vây.',
    gDash: '<b>💨 Lướt</b> (Space, hoặc nút tròn bên phải): lướt nhanh theo hướng đang đi (đứng yên thì lùi lại). Trong chốc lát <b>không gì làm bạn mất máu</b>, nên lướt xuyên qua cú húc, cú đập đất, vết nứt hay vòng đạn. Hồi lại sau 5 giây.',
    gWave: '<b>💥 Sóng Chấn</b> (E): hất quái quanh bạn ra xa, làm chúng choáng một lúc và xoá sạch đạn quái ở gần. Để dành lúc bị vây. Hồi lại sau 16 giây.',
    gQuake: '<b>⚠ Động đất</b> xảy ra ngẫu nhiên từ đợt 3. Vết nứt sáng lên trên mặt đất (luôn có một vết ngay dưới chân mỗi người), rồi phun lên: trúng cả người, quái và công trình. Chạy ra hoặc lướt đi. Dụ bầy quái vào đó: mỗi vết nứt lấy gần nửa máu một con quái thường. Công trình chỉ bị rung: thường mất 8–25% máu, hiếm lắm mới mất tới một nửa, và động đất không bao giờ làm sập công trình.',
    gDread: '<b>☠ Hung Thần</b> xuất hiện ngẫu nhiên từ đợt 4 (về sau có thể 2 con cùng lúc): quái khổng lồ có vòng đỏ và thanh máu rất dài. Mũi tên đỏ ở mép màn hình chỉ chỗ của chúng. Hung Thần Cuồng Nộ chạy rất nhanh, Hung Thần Bào Tử bắn vòng bào tử, Hung Thần Đẻ Quân liên tục gọi dơi. Chúng phá tường rất nhanh nhưng rơi nhiều vàng và kinh nghiệm, và cứ 3 loạt đạn thì súng của bạn bắn 1 loạt vào Hung Thần ở gần.',
    gWallAggro: 'Quái <b>nhắm vào công trình</b>: con nào đi tới gần một công trình mà không có tường chắn sẽ phá nó trước, còn nếu có tường chắn thì lao vào đập tường thay vì đuổi bạn (trừ boss, Ma Trơi và Thầy Lang). Đặt tường trước tháp làm mồi, bầy quái sẽ đứng yên ngay trong tầm bắn.',
    gHeroes: 'Chọn nhân vật ở sảnh. Mỗi nhân vật chơi một kiểu; chơi đôi thì mỗi người tự chọn.',
    gBuild: ['Quái rơi <b>🪙 vàng</b>, ai nhặt thì của người đó, và mỗi giờ nghỉ ai cũng được thưởng thêm.', 'Bấm vào công trình trên <b>thanh xây</b> (hoặc phím số) để đặt ngay chỗ bạn đứng. Đứng <b>đè lên</b> công trình của mình rồi bấm lại nút cùng loại để <b>nâng cấp</b> (tối đa cấp 12, cấp càng cao càng đắt, từ cấp 6 trở đi mỗi cấp gấp đôi: nhiều máu hơn, mạnh hơn, tầm rộng hơn). Nút sẽ hiện ⬆ và giá.', 'Công trình rất trâu và mạnh dần theo từng đợt. <b>Tường gai</b> đâm con quái nào đang gặm nó, nên một hàng tường trước tháp canh là vùng tử địa. Tường còn <b>chặn đạn của quái</b>, nên nấp sau tường để tránh quái phun độc và boss. Chừa một khe hở để bầy quái phải chen qua đó.', 'Đứng lên công trình của mình và bấm <b>♻️ Phá bỏ</b> (hoặc phím X) để dỡ nó và lấy lại <b>60%</b> số vàng đã bỏ ra, để dời căn cứ sang chỗ khác.', 'Mỗi giờ nghỉ <b>sửa đầy mọi công trình</b> và nạp lại bẫy. Kỹ Sư còn sửa công trình gần mình ngay trong trận.', 'Đặt các <b>công trình nguyên tố</b> cạnh nhau làm bẫy combo: Cột Băng cạnh Hố Lửa sẽ làm vỡ băng mọi con đi qua. Nếu bạn và đồng đội xây nguyên tố khác nhau thì phản ứng là <b>Combo Đồng Đội</b>. Boss đánh công trình rất đau, cú đập đất phá nát chúng. Mỗi người lúc đầu được xây 8 công trình, mỗi đợt thêm 2 chỗ; Giấy Phép Đất trong cửa hàng cho thêm 4 chỗ.'],
  },
};
let LANG = 'en';
try { LANG = localStorage.getItem('sd-lang') || ((navigator.language || '').toLowerCase().startsWith('vi') ? 'vi' : 'en'); } catch (e) {}
const fmt = (s, a = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => a[k] != null ? a[k] : '');
const U = (k, a) => fmt(TX[LANG][k] != null ? TX[LANG][k] : TX.en[k], a);
const UL = k => TX[LANG][k] || TX.en[k];

/* ------------------------------------------------------------------ skills */
const SK = {
  multi:  { ic: '🔱', g: 'bullet', tags: ['bullet'], max: 4 },
  rapid:  { ic: '⏩', g: 'bullet', tags: ['bullet'], max: 5 },
  heavy:  { ic: '🔩', g: 'bullet', tags: ['bullet'], max: 5 },
  pierce: { ic: '🗡️', g: 'bullet', tags: ['bullet'], max: 3 },
  crit:   { ic: '🎯', g: 'bullet', tags: ['bullet'], max: 5 },
  bounce: { ic: '🪃', g: 'bullet', tags: ['bullet'], max: 3 },
  leech:  { ic: '🩸', g: 'bullet', tags: ['bullet'], max: 4 },
  blast:  { ic: '💥', g: 'bullet', tags: ['bullet'], max: 4 },
  icy:    { ic: '🧊', g: 'bullet', tags: ['bullet', 'chill'], max: 4 },
  exec:   { ic: '💀', g: 'bullet', tags: ['bullet'], max: 4 },
  nova:   { ic: '❄️', g: 'elem', tags: ['weapon', 'chill'], max: 5 },
  bomb:   { ic: '💣', g: 'elem', tags: ['weapon', 'burn'], max: 5 },
  trail:  { ic: '🔥', g: 'elem', tags: ['weapon', 'burn'], max: 5 },
  drone:  { ic: '🛸', g: 'elem', tags: ['deploy', 'shock'], max: 5 },
  chain:  { ic: '🌩️', g: 'elem', tags: ['weapon', 'shock'], max: 5 },
  meteor: { ic: '☄️', g: 'elem', tags: ['weapon', 'burn'], max: 5 },
  frosty: { ic: '🌨️', g: 'elem', tags: ['weapon', 'chill'], max: 5 },
  laser:  { ic: '🔆', g: 'deploy', tags: ['weapon'], max: 5 },
  orbit:  { ic: '🌀', g: 'deploy', tags: ['deploy'], max: 5 },
  turret: { ic: '🗼', g: 'deploy', tags: ['deploy'], max: 5 },
  magnet: { ic: '🧲', g: 'passive', tags: ['passive'], max: 3 },
  boots:  { ic: '👟', g: 'passive', tags: ['passive'], max: 4 },
  vital:  { ic: '❤️', g: 'passive', tags: ['passive'], max: 5 },
  regen:  { ic: '💚', g: 'passive', tags: ['passive'], max: 5 },
  shield: { ic: '🔰', g: 'passive', tags: ['passive'], max: 4 },
  thorns: { ic: '🌵', g: 'passive', tags: ['passive'], max: 5 },
  greed:  { ic: '💰', g: 'passive', tags: ['passive'], max: 4 },
  tether: { ic: '⛓️', g: 'coop', co: 1, tags: ['coop', 'shock'], max: 5 },
  guard:  { ic: '🛡️', g: 'coop', co: 1, tags: ['coop'], max: 5 },
  link:   { ic: '🔗', g: 'coop', co: 1, tags: ['coop'], max: 5 },
  mark:   { ic: '🏹', g: 'coop', co: 1, tags: ['coop'], max: 5 },
  medic:  { ic: '⛑️', g: 'coop', co: 1, tags: ['coop'], max: 4 },
  avenge: { ic: '😤', g: 'coop', co: 1, tags: ['coop'], max: 4 },
  share:  { ic: '🤝', g: 'coop', co: 1, tags: ['coop'], max: 4 },
};
const KEYS = Object.keys(SK);
// endless cards: once your skills are maxed they fill the empty slots of a level-up, with no cap.
// Kept in p.xs (not p.sk) so pages from before them never meet a skill they do not know.
// v: the guest page version (cv) that first knows the card; an older guest is never offered it
const XK = { xdmg: { ic: '🔥' }, xhp: { ic: '💖' }, xrate: { ic: '⚡' }, xarm: { ic: '🛡️', v: 33 }, xspd: { ic: '👟', v: 33 }, xbld: { ic: '🏰', v: 33 }, xreg: { ic: '🌿', v: 33 } };
const XNAME = {
  en: { xdmg: ['Fury Beyond', 'All your damage (bullets and skills) +{a}.'], xhp: ['Diamond Body', '+{a} max HP, and heal that much now.'], xrate: ['Storm Hands', 'Fire rate +{a}.'], xarm: ['Unbreakable', 'Take {a} less damage (stacks, never reaches 100%).'], xspd: ['Gale Feet', 'Move speed +{a} (up to +60%).'], xbld: ['Fortress Lord', 'Your buildings deal +{a} damage.'], xreg: ['Wellspring', 'Heal {a} HP per second.'] },
  vi: { xdmg: ['Cuồng Nộ Vô Hạn', 'Mọi sát thương của bạn (đạn và kỹ năng) +{a}.'], xhp: ['Thân Kim Cương', '+{a} máu tối đa, và hồi ngay chừng đó máu.'], xrate: ['Tay Bão Tố', 'Tốc độ bắn +{a}.'], xarm: ['Giáp Bất Hoại', 'Chịu ít hơn {a} sát thương (cộng dồn, không bao giờ tới 100%).'], xspd: ['Chân Gió', 'Tốc độ chạy +{a} (tối đa +60%).'], xbld: ['Chúa Thành Trì', 'Công trình của bạn gây thêm +{a} sát thương.'], xreg: ['Suối Sinh Lực', 'Hồi {a} máu mỗi giây.'] },
};
const xAmt = (k, n) => k === 'xdmg' || k === 'xbld' ? 10 * n + '%' : k === 'xhp' ? 40 * n : k === 'xarm' ? Math.round((1 - .94 ** n) * 100) + '%' : k === 'xspd' ? 5 * Math.min(n, 12) + '%' : k === 'xreg' ? 1.5 * n : 8 * n + '%';
const droneOf = n => ({ cd: Math.max(.35, 1.15 - .17 * n), dmg: 20 + 9 * n, chain: n >= 5 ? 2 : n >= 3 ? 1 : 0 });
const orbitOf = n => ({ n: Math.min(n + 1, 5), dmg: 9 + 5 * n });
const novaOf = n => ({ cd: Math.max(2, 5.2 - .6 * n), r: 95 + 15 * n, dmg: 14 + 9 * n });
const bombOf = n => ({ cd: Math.max(1.1, 3 - .38 * n), r: 58 + 9 * n, dmg: 26 + 13 * n, burn: 4 + 3 * n });
const trailOf = n => ({ life: 1.5 + .3 * n, burn: 6 + 4 * n });
const laserOf = n => ({ cd: Math.max(1.1, 3.2 - .4 * n), dmg: 22 + 14 * n, w: 12 + 3 * n });
const turretOf = n => ({ cd: Math.max(4, 9 - .9 * n), max: Math.min(3, 1 + (n >> 1)), fire: Math.max(.25, .8 - .1 * n), dmg: 8 + 5 * n, life: 10 });
const tetherOf = n => ({ dmg: 6 + 5 * n, len: 380 + 30 * n });
const guardOf = n => ({ r: 170, regen: 1.2 * n, dr: .08 * n });
const linkOf = n => ({ r: 240, buff: .1 * n });
const markOf = n => ({ amp: .15 * n });
const blastOf = n => ({ r: 34 + 8 * n, pct: .25 + .1 * n });
const icyOf = n => ({ ch: .12 * n });
const execOf = n => ({ amp: .35 * n });
const chainOf = n => ({ cd: Math.max(1.4, 3.4 - .4 * n), dmg: 18 + 10 * n, hops: 2 + n });
const meteorOf = n => ({ cd: Math.max(2.5, 6.5 - .8 * n), r: 70 + 10 * n, dmg: 45 + 25 * n, burn: 6 + 4 * n });
const frostyOf = n => ({ r: 80 + 12 * n, dps: 6 + 5 * n });
const regenOf = n => ({ hps: .6 * n });
const shieldOf = n => ({ cd: Math.max(5, 14 - 2.2 * n) });
const thornsOf = n => ({ dps: 10 + 10 * n });
const greedOf = n => ({ gold: .3 * n, xp: .08 * n });
const avengeOf = n => ({ dmg: .3 * n, spd: .1 * n });
const shareOf = n => ({ pct: .15 * n });
const medicOf = n => ({ speed: 1 + .4 * n, hp: .5 + .1 * n, pulse: 40 + 25 * n });
const NAMES = {
  en: { multi: 'Split Shot', rapid: 'Rapid Fire', heavy: 'Heavy Rounds', pierce: 'Piercing Rounds', crit: 'Weak Spot', bounce: 'Ricochet', leech: 'Vampire Rounds', blast: 'Explosive Rounds', icy: 'Frost Rounds', exec: 'Finisher', chain: 'Chain Lightning', meteor: 'Meteor', frosty: 'Blizzard Aura', regen: 'Regeneration', shield: 'Energy Shield', thorns: 'Thorn Armor', greed: 'Gold Fever', avenge: 'Vengeance', share: 'Shared Spoils', drone: 'Storm Drone', orbit: 'Orbit Saws', nova: 'Frost Nova', bomb: 'Cluck Bomb', trail: 'Fire Trail', laser: 'Laser Lance', turret: 'Sentry Turret', magnet: 'Gem Magnet', boots: 'Swift Boots', vital: 'Thick Skin', tether: 'Lightning Tether', guard: 'Guardian Aura', link: 'Battle Link', mark: "Hunter's Mark", medic: 'Field Medic' },
  vi: { multi: 'Đạn Chùm', rapid: 'Bắn Nhanh', heavy: 'Đạn Nặng', pierce: 'Đạn Xuyên', crit: 'Điểm Yếu', bounce: 'Đạn Nảy', leech: 'Đạn Hút Máu', blast: 'Đạn Nổ', icy: 'Đạn Băng', exec: 'Kết Liễu', chain: 'Sét Lan', meteor: 'Thiên Thạch', frosty: 'Hào Quang Bão Tuyết', regen: 'Tự Hồi Phục', shield: 'Khiên Năng Lượng', thorns: 'Giáp Gai', greed: 'Cơn Sốt Vàng', avenge: 'Báo Thù', share: 'Chia Phần', drone: 'Drone Sấm Sét', orbit: 'Lưỡi Cưa Xoay', nova: 'Vụ Nổ Băng', bomb: 'Bom Gà', trail: 'Vệt Lửa', laser: 'Tia Laze', turret: 'Tháp Pháo', magnet: 'Nam Châm Ngọc', boots: 'Giày Gió', vital: 'Da Dày', tether: 'Dây Sét Nối', guard: 'Hào Quang Hộ Vệ', link: 'Liên Kết Chiến Đấu', mark: 'Dấu Săn', medic: 'Cứu Thương' },
};
const skillName = k => NAMES[LANG][k];
function skillDesc(k, n) {      // n = the level this pick gives
  const e = v => `<em>${v}</em>`, vi = LANG === 'vi', s = (x, d = 1) => (+x).toFixed(d).replace('.', vi ? ',' : '.');
  switch (k) {
    case 'multi': return vi ? `Bắn ${e(n + 1)} viên đạn cùng lúc, toả hình quạt.` : `Fire ${e(n + 1)} bullets at once in a fan.`;
    case 'rapid': return vi ? `Tốc độ bắn +${e(20 * n + '%')}.` : `Fire rate +${e(20 * n + '%')}.`;
    case 'heavy': return vi ? `Sát thương đạn +${e(25 * n + '%')}.` : `Bullet damage +${e(25 * n + '%')}.`;
    case 'pierce': return vi ? `Mỗi viên đạn xuyên qua thêm ${e(n)} quái.` : `Each bullet passes through ${e(n)} more enem${n > 1 ? 'ies' : 'y'}.`;
    case 'crit': return vi ? `${e(10 * n + '%')} cơ hội chí mạng, gây ${e('200%')} sát thương đạn.` : `${e(10 * n + '%')} chance to crit for ${e('200%')} bullet damage.`;
    case 'bounce': return vi ? `Đạn trúng quái sẽ nảy sang quái khác, tối đa ${e(n)} lần.` : `Bullets bounce to another enemy after a hit, up to ${e(n)} time${n > 1 ? 's' : ''}.`;
    case 'leech': return vi ? `Mỗi con quái bạn hạ hồi ${e(s(.6 * n))} máu.` : `Each enemy you kill heals you ${e(s(.6 * n))} HP.`;
    case 'drone': { const d = droneOf(n); return vi ? `Một drone đánh sét vào quái gần đó mỗi ${e(s(d.cd, 2) + 's')}, gây ${e(d.dmg)} sát thương và gắn ${e('⚡ Điện')}${d.chain ? `, lan sang ${e(d.chain)} quái nữa` : ''}.` : `A drone zaps a nearby enemy every ${e(s(d.cd, 2) + 's')} for ${e(d.dmg)} damage and ${e('⚡ Shock')}${d.chain ? `, chaining to ${e(d.chain)} more` : ''}.`; }
    case 'orbit': { const o = orbitOf(n); return vi ? `${e(o.n)} lưỡi cưa xoay quanh bạn, mỗi lần chạm gây ${e(o.dmg)} sát thương.` : `${e(o.n)} saw${o.n > 1 ? 's' : ''} circle you, dealing ${e(o.dmg)} damage on contact.`; }
    case 'nova': { const v = novaOf(n); return vi ? `Mỗi ${e(s(v.cd) + 's')} phát vòng băng bán kính ${e(v.r)}: ${e(v.dmg)} sát thương và gắn ${e('❄ Lạnh')}.` : `Every ${e(s(v.cd) + 's')}, a frost ring of radius ${e(v.r)} deals ${e(v.dmg)} damage and ${e('❄ Chills')}.`; }
    case 'bomb': { const b = bombOf(n); return vi ? `Ném bom mỗi ${e(s(b.cd) + 's')}: nổ bán kính ${e(b.r)}, ${e(b.dmg)} sát thương, gắn ${e('🔥 Cháy')}.` : `Lob a bomb every ${e(s(b.cd) + 's')}: radius ${e(b.r)} blast for ${e(b.dmg)} damage that sets enemies on ${e('🔥 Burn')}.`; }
    case 'trail': { const t = trailOf(n); return vi ? `Khi chạy, bạn để lại vệt lửa trong ${e(s(t.life) + 's')}. Quái giẫm lên bị ${e('🔥 Cháy')} (${e(t.burn)}/giây).` : `While you move you leave fire behind for ${e(s(t.life) + 's')}. Enemies on it ${e('🔥 Burn')} for ${e(t.burn)}/s.`; }
    case 'laser': { const l = laserOf(n); return vi ? `Mỗi ${e(s(l.cd) + 's')} bắn một tia laze xuyên thấu, gây ${e(l.dmg)} sát thương cho mọi quái trên đường.` : `Every ${e(s(l.cd) + 's')}, fire a laser through everything in a line for ${e(l.dmg)} damage.`; }
    case 'turret': { const t = turretOf(n); return vi ? `Mỗi ${e(s(t.cd) + 's')} đặt một tháp pháo tại chỗ (tối đa ${e(t.max)}), tự bắn ${e(t.dmg)} sát thương trong ${e(t.life + 's')}.` : `Every ${e(s(t.cd) + 's')}, drop a turret where you stand (up to ${e(t.max)}). It shoots for ${e(t.dmg)} damage for ${e(t.life + 's')}.`; }
    case 'magnet': return vi ? `Tầm hút ngọc +${e(40 * n + '%')}.` : `Gem pickup range +${e(40 * n + '%')}.`;
    case 'boots': return vi ? `Tốc độ chạy +${e(10 * n + '%')}.` : `Move speed +${e(10 * n + '%')}.`;
    case 'vital': return vi ? `Máu tối đa +${e(25 * n)} và hồi ${e(25)} máu ngay.` : `Max HP +${e(25 * n)}, and heal ${e(25)} now.`;
    case 'tether': { const t = tetherOf(n); return vi ? `Một dây sét nối bạn với đồng đội (tới khoảng cách ${e(t.len)}). Quái chạm dây nhận ${e(t.dmg)} sát thương mỗi 0,2 giây và bị ${e('⚡ Điện')}.` : `A lightning line joins you and your partner (up to ${e(t.len)} apart). Enemies touching it take ${e(t.dmg)} damage every 0.2 s and get ${e('⚡ Shock')}.`; }
    case 'guard': { const g = guardOf(n); return vi ? `Đồng đội đứng trong hào quang của bạn hồi ${e(s(g.regen) + '/giây')} và chịu ít hơn ${e(r1(g.dr * 100) + '%')} sát thương.` : `Your partner inside your aura heals ${e(s(g.regen) + '/s')} and takes ${e(r1(g.dr * 100) + '%')} less damage.`; }
    case 'link': { const l = linkOf(n); return vi ? `Khi hai người đứng gần nhau, ${e('cả hai')} được +${e(r1(l.buff * 100) + '%')} sát thương và tốc độ bắn.` : `While you two stay close, ${e('both')} get +${e(r1(l.buff * 100) + '%')} damage and fire rate.`; }
    case 'mark': { const m = markOf(n); return vi ? `Đạn của bạn đánh dấu quái 4 giây. Quái bị đánh dấu nhận thêm ${e(r1(m.amp * 100) + '%')} sát thương từ ${e('đồng đội')}.` : `Your bullets mark enemies for 4 s. Marked enemies take +${e(r1(m.amp * 100) + '%')} damage from ${e('your partner')}.`; }
    case 'blast': { const b = blastOf(n); return vi ? `Đạn nổ khi trúng, gây ${e(r1(b.pct * 100) + '%')} sát thương đạn cho quái trong bán kính ${e(b.r)}.` : `Bullets explode on hit for ${e(r1(b.pct * 100) + '%')} of their damage to enemies within ${e(b.r)}.`; }
    case 'icy': return vi ? `Mỗi viên đạn có ${e(r1(icyOf(n).ch * 100) + '%')} cơ hội gắn ${e('❄ Lạnh')}.` : `Each bullet has a ${e(r1(icyOf(n).ch * 100) + '%')} chance to ${e('❄ Chill')}.`;
    case 'exec': return vi ? `Đạn gây thêm ${e(r1(execOf(n).amp * 100) + '%')} sát thương lên quái còn dưới ${e('30%')} máu.` : `Bullets deal +${e(r1(execOf(n).amp * 100) + '%')} damage to enemies below ${e('30%')} HP.`;
    case 'chain': { const c = chainOf(n); return vi ? `Mỗi ${e(s(c.cd) + 's')} phóng tia sét từ người bạn, lan qua ${e(c.hops)} quái, mỗi con ${e(c.dmg)} sát thương và ${e('⚡ Điện')}.` : `Every ${e(s(c.cd) + 's')}, lightning leaps from you through ${e(c.hops)} enemies for ${e(c.dmg)} damage each and ${e('⚡ Shock')}.`; }
    case 'meteor': { const m = meteorOf(n); return vi ? `Mỗi ${e(s(m.cd) + 's')} gọi một thiên thạch rơi vào đám quái: nổ bán kính ${e(m.r)}, ${e(m.dmg)} sát thương, gắn ${e('🔥 Cháy')}.` : `Every ${e(s(m.cd) + 's')}, call a meteor onto the swarm: radius ${e(m.r)} blast for ${e(m.dmg)} damage and ${e('🔥 Burn')}.`; }
    case 'frosty': { const f = frostyOf(n); return vi ? `Quái trong bán kính ${e(f.r)} quanh bạn mất ${e(f.dps)} máu/giây và bị ${e('❄ Lạnh')}.` : `Enemies within ${e(f.r)} of you take ${e(f.dps)} damage per second and are ${e('❄ Chilled')}.`; }
    case 'regen': return vi ? `Hồi ${e(s(regenOf(n).hps))} máu mỗi giây.` : `Heal ${e(s(regenOf(n).hps))} HP per second.`;
    case 'shield': return vi ? `Một tấm khiên chặn trọn một đòn đánh, hồi lại sau ${e(s(shieldOf(n).cd) + 's')}.` : `A shield blocks one hit completely, then recharges in ${e(s(shieldOf(n).cd) + 's')}.`;
    case 'thorns': return vi ? `Quái chạm vào bạn mất ${e(thornsOf(n).dps)} máu/giây.` : `Enemies touching you take ${e(thornsOf(n).dps)} damage per second.`;
    case 'greed': { const g = greedOf(n); return vi ? `Nhặt vàng được thêm ${e(r1(g.gold * 100) + '%')} và ngọc cho thêm ${e(r1(g.xp * 100) + '%')} kinh nghiệm.` : `+${e(r1(g.gold * 100) + '%')} gold from coins and +${e(r1(g.xp * 100) + '%')} XP from gems.`; }
    case 'avenge': { const a = avengeOf(n); return vi ? `Khi đồng đội bị hạ, bạn được +${e(r1(a.dmg * 100) + '%')} sát thương và +${e(r1(a.spd * 100) + '%')} tốc độ chạy tới khi họ dậy.` : `While your partner is down you get +${e(r1(a.dmg * 100) + '%')} damage and +${e(r1(a.spd * 100) + '%')} speed until they are back up.`; }
    case 'share': return vi ? `Mỗi lần bạn hồi máu, ${e('đồng đội')} cũng được hồi ${e(r1(shareOf(n).pct * 100) + '%')} lượng đó; vàng bạn nhặt cho họ thêm ${e(r1(shareOf(n).pct * 100) + '%')}.` : `Whenever you heal, your ${e('partner')} heals ${e(r1(shareOf(n).pct * 100) + '%')} as much; coins you pick up give them ${e(r1(shareOf(n).pct * 100) + '%')} extra.`;
    case 'medic': { const m = medicOf(n); return vi ? `Hồi sinh đồng đội nhanh hơn ${e(r1((m.speed - 1) * 100) + '%')}, họ dậy với ${e(r1(m.hp * 100) + '%')} máu và một vòng hồi phục đẩy lùi quái (${e(m.pulse)} sát thương).` : `Revive your partner ${e(r1((m.speed - 1) * 100) + '%')} faster. They get up with ${e(r1(m.hp * 100) + '%')} HP and a pulse that knocks enemies back (${e(m.pulse)} damage).`; }
  }
  return '';
}
/* ------------------------------------------------------------------ heroes */
const HERO = {
  ranger:   { ic: '🏹', c: ['#7ac74f', '#3f7a26'], start: { multi: 1 }, rate: 1.15 },
  engineer: { ic: '🔧', c: ['#ffc23d', '#a8770f'], start: {}, dmg: .9, gold: 70, bCost: .75, bHp: 1.5, bDmg: 1.35, repair: 1 },
  frost:    { ic: '❄️', c: ['#7fd3ff', '#2f7fb0'], start: { nova: 1 }, mh: 85, chill: 5 },
  pyro:     { ic: '🔥', c: ['#ff6a3d', '#a82a10'], start: { trail: 1 }, burn: 1.6 },
  knight:   { ic: '🛡️', c: ['#b8bec8', '#6b717c'], start: { orbit: 1 }, mh: 150, dr: .82, spd: .92 },
  storm:    { ic: '⚡', c: ['#b28cff', '#5c3aa8'], start: { drone: 1 }, rx: 1.35 },
  medic:    { ic: '⛑️', c: ['#f4f4f4', '#c43a3a'], start: {}, regen: 1.5, aura: 2.5, revive: 1.8 },
};
const HKEYS = Object.keys(HERO);
const HNAME = {
  en: { ranger: ['Ranger', 'Shoots 15% faster. Starts with Split Shot.'], engineer: ['Engineer', 'Buildings cost 25% less, have 50% more HP and hit 35% harder. Repairs buildings nearby. Starts with 70 gold.'], frost: ['Frost Mage', 'Chill lasts 5 s instead of 3. Starts with Frost Nova. Less HP.'], pyro: ['Pyro', 'Burn does 60% more damage. Starts with Fire Trail.'], knight: ['Knight', '150 HP and takes 18% less damage, but a bit slower. Starts with Orbit Saws.'], storm: ['Stormcaller', 'Element combos you set off hit 35% harder. Starts with Storm Drone.'], medic: ['Medic', 'Heals 1.5 HP/s, heals a partner nearby 2.5 HP/s, and revives 80% faster.'] },
  vi: { ranger: ['Xạ Thủ', 'Bắn nhanh hơn 15%. Khởi đầu với Đạn Chùm.'], engineer: ['Kỹ Sư', 'Công trình rẻ hơn 25%, máu nhiều hơn 50%, đánh mạnh hơn 35%. Tự sửa công trình gần đó. Khởi đầu với 70 vàng.'], frost: ['Pháp Sư Băng', 'Hiệu ứng Lạnh kéo dài 5 giây thay vì 3. Khởi đầu với Vụ Nổ Băng. Ít máu hơn.'], pyro: ['Hoả Sư', 'Cháy gây thêm 60% sát thương. Khởi đầu với Vệt Lửa.'], knight: ['Hiệp Sĩ', '150 máu, chịu ít hơn 18% sát thương, nhưng chậm hơn chút. Khởi đầu với Lưỡi Cưa Xoay.'], storm: ['Pháp Sư Sấm', 'Combo nguyên tố bạn kích hoạt mạnh hơn 35%. Khởi đầu với Drone Sấm Sét.'], medic: ['Y Sĩ', 'Tự hồi 1,5 máu/giây, hồi 2,5 máu/giây cho đồng đội đứng gần, hồi sinh nhanh hơn 80%.'] },
};
/* ------------------------------------------------------------------ shop items (bought in build breaks) */
const ITEMS = {
  calm:  { ic: '😌', team: 1 },
  calm2: { ic: '🌙', team: 1 },
  calm3: { ic: '🕊️', team: 1 },
  time:  { ic: '⏳', team: 1 },
  book:  { ic: '📖', team: 1 },
  hard:  { ic: '😈', team: 1 },
  easy:  { ic: '😇', team: 1 },
  land:  { ic: '📜', max: 999 },     // no real limit; past 10 each deed costs 15% more than the last
  power: { ic: '💪', max: 20, soft: 10 },
  heart: { ic: '❤️', max: 20, soft: 10 },
  armor: { ic: '🦺', max: 6 },
  fort:  { ic: '🏰', max: 16, soft: 8 },
  rate:  { ic: '⚙️', max: 16, soft: 8 },
  die:   { ic: '🎲', max: 9 },
  merc:  { ic: '💂', max: 3 },
  work:  { ic: '👷', max: 3 },
};
const IKEYS = Object.keys(ITEMS);
// price and whether it can still be bought; c = { D, lv, xt, bk, cm, it, rr } (same on host and guest)
function itemInfo(k, c) {
  const n = (c.it && c.it[k]) || 0;
  switch (k) {
    case 'calm': case 'calm2': case 'calm3': return { cost: calmCost(c.D, k), n: k === 'calm' ? c.cm : 0, max: CALM_MAX, ok: c.cm + CHARMS[k].w <= CALM_MAX };
    case 'time': return { cost: 15, n: c.xt, max: 2, ok: c.xt < 2 };
    case 'book': return { cost: 30 + 5 * c.lv, n: c.bk, max: 1, ok: !c.bk };
    case 'die': return { cost: 20, n: c.rr, max: 9, ok: c.rr < 9 };
    case 'hard': return { cost: (c.dm || 0) < 10 ? 10 : Math.round(10 * 1.12 ** ((c.dm || 0) - 9)), n: c.dm || 0, max: 999, ok: true };
    case 'easy': return { cost: 30 + 6 * c.D + 20 * Math.max(0, -(c.dm || 0)), n: c.dm || 0, max: 10, ok: (c.dm || 0) > -5 };
    case 'land': return { cost: 40 * (n + 1) * (n >= 10 ? 1.15 ** (n - 9) : 1) | 0, n, max: 999, ok: true };
    default: return { cost: { power: 50, heart: 40, armor: 55, fort: 60, land: 40, rate: 70, merc: 70, work: 50 }[k] * (n + 1) * (ITEMS[k].soft && n >= ITEMS[k].soft ? 1.5 ** (n - ITEMS[k].soft + 1) : 1) | 0, n, max: ITEMS[k].max, ok: n < ITEMS[k].max };
  }
}
const INAME = {
  en: { hard: ['Rile the Swarm', 'Enemies get 12% more HP and 8% more damage for the rest of the run, and drop 10% more XP and gold. The number shows the swarm level you set (0 is normal; at least −5, no top limit). Past +10 each level costs a bit more and the swarm grows faster.'], easy: ['Soothe the Swarm', 'Enemies get 12% less HP and 8% less damage for the rest of the run (down to −5). Costs more each time you go below 0.'], calm: ['Calm Charm', 'The next 2 waves: enemies as weak as 3 waves earlier, and the difficulty pauses. Afterwards it picks up where it was.'], calm2: ['Moon Charm', 'The next 3 waves: enemies as weak as 6 waves earlier. Charms stack: their waves add up, the strongest one sets the level.'], calm3: ['Dove Charm', 'Only the next wave: enemies as weak as 12 waves earlier. Good before a boss.'], time: ['Hourglass', '+15 s to this build break (twice per break).'], book: ['Tome of Lessons', 'The team levels up right away: everyone picks a skill. Once per break.'], land: ['Land Deed', '+4 building slots for you, for the rest of the game. No limit; after the 10th each costs a bit more.'], rate: ['Turret Oil', 'All your buildings attack 12% faster (stacks).'], power: ['Strength Tonic', 'You deal 15% more damage, for the rest of the game.'], heart: ['Iron Heart', '+30 max HP for the rest of the game. No single hit takes more than 45% of your max HP, so more HP means more hits you can take.'], armor: ['Armor Vest', 'Take 10% less damage from everything, for the rest of the game. Pieces stack (6 pieces: about 47% less).'], fort: ['Fortify', 'All your buildings get 25% more HP, now and later.'], die: ['Lucky Die', '+1 reroll for skill picks.'], merc: ['Mercenary', 'A soldier who follows you and shoots enemies (stronger every wave). Wage: 4 + the wave level in gold every build break; if you cannot pay, one leaves. Every helper anyone hires makes enemies 5% tougher.'], work: ['Worker', 'Repairs your buildings and rebuilds the ones that fall, picks up coins near you in fights, and in build breaks invests your spare gold in gold mines and towers (you can switch that off in the shop). Never spends your last 20. Wage: 2 + half the wave level every build break. Every helper anyone hires makes enemies 5% tougher.'] },
  vi: { hard: ['Chọc Giận Bầy Quái', 'Quái thêm 12% máu và 8% sát thương tới hết ván, đổi lại rơi thêm 10% XP và vàng. Con số là mức sức quái bạn đã chỉnh (0 là bình thường; thấp nhất −5, cao thì không giới hạn). Quá +10 thì mỗi mức đắt hơn chút và quái mạnh lên nhanh hơn.'], easy: ['Xoa Dịu Bầy Quái', 'Quái bớt 12% máu và 8% sát thương tới hết ván (thấp nhất −5). Mỗi lần xuống dưới 0 thì đắt hơn.'], calm: ['Bùa Xoa Dịu', '2 đợt tới: quái yếu như 3 đợt trước, độ khó đứng yên. Hết bùa thì quái tính tiếp từ mức cũ.'], calm2: ['Bùa Trăng', '3 đợt tới: quái yếu như 6 đợt trước. Các bùa cộng dồn: số đợt cộng lại, bùa mạnh nhất quyết định mức yếu.'], calm3: ['Bùa Bồ Câu', 'Chỉ đợt kế tiếp: quái yếu như 12 đợt trước. Hợp để dùng trước đợt boss.'], time: ['Đồng Hồ Cát', '+15 giây cho giờ nghỉ này (2 lần mỗi giờ nghỉ).'], book: ['Sách Kinh Nghiệm', 'Cả đội lên cấp ngay: mỗi người chọn một kỹ năng. Một lần mỗi giờ nghỉ.'], land: ['Giấy Phép Đất', '+4 chỗ xây cho bạn, tới hết ván. Mua bao nhiêu cũng được; từ tờ thứ 11 mỗi tờ đắt hơn chút.'], rate: ['Dầu Máy', 'Mọi công trình của bạn đánh nhanh hơn 12% (cộng dồn).'], power: ['Thuốc Sức Mạnh', 'Bạn gây thêm 15% sát thương, tới hết ván.'], heart: ['Tim Sắt', '+30 máu tối đa, tới hết ván. Không phát nào lấy quá 45% máu tối đa, nên càng nhiều máu càng chịu được nhiều phát.'], armor: ['Áo Giáp', 'Nhận ít hơn 10% sát thương từ mọi thứ, tới hết ván. Mua nhiều thì cộng dồn (6 cái: giảm khoảng 47%).'], fort: ['Gia Cố', 'Mọi công trình của bạn thêm 25% máu, cả cái xây sau.'], die: ['Xúc Xắc May Mắn', '+1 lượt đổi lựa chọn kỹ năng.'], merc: ['Lính Đánh Thuê', 'Một người lính đi theo bạn và bắn quái (mạnh dần theo đợt). Lương: 4 + mức đợt vàng mỗi giờ nghỉ; không đủ tiền trả thì một người bỏ đi. Mỗi người được thuê (của ai cũng vậy) làm quái trâu hơn 5%.'], work: ['Thợ Xây', 'Sửa công trình, xây lại cái bị phá, lúc đánh nhau đi nhặt vàng quanh bạn, giờ nghỉ tự dùng vàng dư để xây mỏ vàng và tháp (tắt được trong cửa hàng). Luôn chừa lại 20 vàng. Lương: 2 + nửa mức đợt mỗi giờ nghỉ. Mỗi người được thuê (của ai cũng vậy) làm quái trâu hơn 5%.'] },
};
const heroOf = p => HERO[p && p.hero] || HERO.ranger;
function statsOf(sk, hk, it, xs) {
  const L = k => sk[k] || 0, H = HERO[hk] || HERO.ranger, I = k => (it && it[k]) || 0, X = k => (xs && xs[k]) || 0;
  return { dmg: 10 * (1 + .25 * L('heavy')) * (H.dmg || 1) * (1 + .15 * I('power')), rate: 2.3 * (1 + .2 * L('rapid')) * (H.rate || 1) * (1 + .08 * X('xrate')), shots: 1 + L('multi'), pierce: L('pierce'), bounce: L('bounce'), crit: .1 * L('crit'),
    spd: 155 * (1 + .1 * L('boots')) * (H.spd || 1) * (1 + .05 * Math.min(12, X('xspd'))), mag: 85 * (1 + .4 * L('magnet')), mh: (H.mh || 100) + 25 * L('vital') + 30 * I('heart') + 40 * X('xhp'), ar: I('armor') };
}

/* ------------------------------------------------------------------ enemies */
const ET = {
  walker:  { hp: 16, spd: 56, r: 13, dmg: 12, xp: 1 },
  runner:  { hp: 9, spd: 98, r: 10, dmg: 9, xp: 1 },
  slime:   { hp: 30, spd: 46, r: 16, dmg: 12, xp: 2 },
  mini:    { hp: 6, spd: 90, r: 8, dmg: 6, xp: 1 },
  spitter: { hp: 24, spd: 48, r: 13, dmg: 10, xp: 2 },
  bomber:  { hp: 14, spd: 88, r: 12, dmg: 4, xp: 2 },
  charger: { hp: 60, spd: 50, r: 18, dmg: 20, xp: 3 },
  brute:   { hp: 85, spd: 40, r: 22, dmg: 22, xp: 4 },
  healer:  { hp: 40, spd: 45, r: 14, dmg: 8, xp: 3 },
  ghost:   { hp: 22, spd: 62, r: 13, dmg: 12, xp: 2 },
  king:    { hp: 1500, spd: 50, r: 38, dmg: 30, xp: 30, boss: 1 },
  queen:   { hp: 3200, spd: 34, r: 40, dmg: 28, xp: 40, boss: 1 },
  golem:   { hp: 5600, spd: 36, r: 46, dmg: 40, xp: 50, boss: 1 },
  twinA:   { hp: 3800, spd: 70, r: 30, dmg: 30, xp: 35, boss: 1 },
  twinB:   { hp: 3800, spd: 70, r: 30, dmg: 30, xp: 35, boss: 1 },
  titan:   { hp: 12000, spd: 42, r: 56, dmg: 45, xp: 80, boss: 1 },
  shield:  { hp: 110, spd: 42, r: 18, dmg: 14, xp: 4 },
  sapper:  { hp: 90, spd: 50, r: 16, dmg: 10, xp: 4 },
  sniper:  { hp: 18, spd: 55, r: 12, dmg: 6, xp: 3 },
  mortar:  { hp: 26, spd: 40, r: 14, dmg: 6, xp: 3 },
  leaper:  { hp: 55, spd: 74, r: 13, dmg: 12, xp: 3 },
  demo:    { hp: 40, spd: 82, r: 13, dmg: 6, xp: 3 },
  hornet:  { hp: 10, spd: 125, r: 9, dmg: 7, xp: 1 },
  shaman:  { hp: 60, spd: 44, r: 15, dmg: 8, xp: 4 },
  tank:    { hp: 160, spd: 34, r: 21, dmg: 18, xp: 6 },
  assassin: { hp: 30, spd: 110, r: 11, dmg: 30, xp: 3 },
  raptor:  { hp: 42, spd: 150, r: 12, dmg: 18, xp: 3 },
};
// guests from before these four draw them as a kind they know
const OLD_AS = { demo: 'bomber', hornet: 'runner', shaman: 'healer', tank: 'brute', assassin: 'runner', raptor: 'charger' }, ETV = { demo: 34, hornet: 34, shaman: 34, tank: 34, assassin: 35, raptor: 35 };
const ETN = Object.keys(ET);
const LOOK = {
  walker:  { b: '#e98b3a', d: '#a9561b', legs: 1 },
  runner:  { b: '#e0503c', d: '#962a1d', wings: 1 },
  slime:   { b: '#4fa3ff', d: '#2a64b8', blob: 1 },
  mini:    { b: '#86c8ff', d: '#3a7cc8', blob: 1 },
  spitter: { b: '#5fbf3c', d: '#2f7d22', legs: 1, mouth: 1 },
  bomber:  { b: '#ffcf3a', d: '#b8861a', legs: 1, fuse: 1 },
  charger: { b: '#9aa0a8', d: '#5d636b', legs: 1, horn: 1, brow: 1 },
  brute:   { b: '#8e5bd6', d: '#5a3399', horns: 1, brow: 1 },
  healer:  { b: '#3cc6b0', d: '#1f7d70', legs: 1, halo: 1 },
  ghost:   { b: '#d8e2f0', d: '#8b97ab', ghost: 1 },
  king:    { b: '#ff8f2e', d: '#a9561b', legs: 1, crown: 1, brow: 1 },
  queen:   { b: '#e05fb0', d: '#8f2a6c', petals: 1, crown: 1 },
  golem:   { b: '#8a8072', d: '#4f473d', rocks: 1, brow: 1 },
  twinA:   { b: '#ff5a3d', d: '#9a1f14', ghost: 1, brow: 1, flame: 1 },
  twinB:   { b: '#3d8bff', d: '#143e9a', ghost: 1, brow: 1, flame: 1 },
  titan:   { b: '#6a32a0', d: '#2d1047', horns: 1, crown: 1, brow: 1, spikes: 1 },
  shield:  { b: '#5b7c99', d: '#34506a', legs: 1, brow: 1, shield: 1 },
  sapper:  { b: '#c9783a', d: '#7d4519', legs: 1, helm: 1, hammer: 1 },
  sniper:  { b: '#8b6bb8', d: '#4f3a75', legs: 1, gun: 1 },
  mortar:  { b: '#7d8a4a', d: '#4a5428', legs: 1, tube: 1 },
  leaper:  { b: '#6fd66a', d: '#2f8a2c', legs: 1, brow: 1, hop: 1 },
  demo:    { b: '#ff7a2e', d: '#a83a10', legs: 1, fuse: 1, helm: 1 },
  hornet:  { b: '#ffd23f', d: '#6b4e00', wings: 1, brow: 1 },
  shaman:  { b: '#b05fe0', d: '#5e2a85', legs: 1, halo: 1, brow: 1 },
  tank:    { b: '#6f7f8f', d: '#3a4652', legs: 1, rocks: 1, brow: 1 },
  assassin: { b: '#3d3552', d: '#16112a', legs: 1, brow: 1, horn: 1 },
  raptor:  { b: '#9bd13a', d: '#4f7a12', legs: 1, horns: 1, brow: 1 },
};
const FOES = {
  en: { demo: ['Wall Bomb', 'From wave 10. Runs to your nearest wall and blows up: the wall loses 95% of its HP (other buildings 30%). Counter: kill it before it gets there; towers and traps in front of the walls.'], hornet: ['Hornet', 'Comes in swarms of 4, very fast, zig-zags.'], shaman: ['Swarm Shaman', 'Stays back and makes the enemies around it 35% faster for a while. Hunt it first.'], tank: ['Iron Beetle', 'Slow and armoured: takes only half damage.'], assassin: ['Shadow Assassin', 'From wave 10. Fragile but hits hard, and blinks right next to you every few seconds. Counter: 💨 dash away, keep moving.'], raptor: ['Raptor', 'Very fast; crouches for a moment, then pounces at you. Counter: step aside when it crouches.'], walker: ['Grub', 'Slow, and there are many of them.'], runner: ['Dart Bat', 'Fast and fragile.'], slime: ['Jelly', 'Splits into 3 small jellies when it dies.'], mini: ['Jellylet', 'Tiny and quick.'], spitter: ['Spitter', 'Keeps its distance and spits purple balls.'], bomber: ['Boomer', 'Runs at you, flashes, then explodes. It hurts other enemies too.'], charger: ['Rammer', 'Stops, glows red, then charges in a straight line. Step aside.'], brute: ['Brute', 'Slow and very tough.'], healer: ['Mender', 'Heals the enemies around it. Kill it first.'], ghost: ['Wisp', 'Teleports next to you every few seconds.'],
    shield: ['Shieldbearer', 'Very tough and slow. Its shield blocks 80% of bullet damage from the front. Counter: hit it from the side or behind (towers at an angle, your partner), use blasts, elements and combos, or stun it (💥 Shockwave, Freeze) so it drops the shield.'],
    sapper: ['Wrecker', 'Tough, and walks straight to your buildings, breaking them 8 times faster than others. Counter: kill it on the way with mines, traps and towers, or meet it yourself.'],
    sniper: ['Sniper', 'Stays far behind the swarm. A red line shows where it aims; a second later a heavy shot flies along it. Counter: step off the line or 💨 dash; walls block the shot. Very fragile: run at it and it backs away.'],
    mortar: ['Mortar', 'Stays back and lobs heavy shells at your buildings (or at you); a red circle shows where one lands. Counter: leave the circle, and hunt it down, it is fragile, even when it hides behind Shieldbearers.'], leaper: ['Wall Hopper', 'From wave 10. Runs at your towers and mines and, when a wall is in the way, crouches for a moment and leaps over it once, then wrecks buildings 5 times faster than others. Counter: towers and traps inside your walls, and shoot it while it crouches; it can only leap once.'],
    king: ['Grub King', '1:30. Calls Grubs around itself and dashes.'], queen: ['Spore Queen', '3:00. Fires rings of spores and spawns Jellies.'], golem: ['Stone Golem', '4:30. Slams the ground where you stand: leave the red circle.'], twins: ['Twin Wisps', '6:00. Two bosses: one circles and shoots, one dashes. Kill one and the other gets angry.'], titan: ['Swarm Titan', '7:15. Everything at once: spore rings, slams, summons and dashes.'] },
  vi: { demo: ['Bom Phá Tường', 'Từ đợt 10. Lao thẳng vào bức tường gần nhất rồi nổ: tường mất 95% máu (công trình khác mất 30%). Khắc chế: hạ nó trước khi tới nơi; đặt tháp và bẫy trước tường.'], hornet: ['Ong Bắp Cày', 'Tới thành đàn 4 con, rất nhanh, bay zíc zắc.'], shaman: ['Pháp Sư Bầy', 'Đứng phía sau, làm quái quanh nó nhanh hơn 35% một lúc. Diệt nó trước.'], tank: ['Bọ Thép', 'Chậm và có giáp: chỉ chịu một nửa sát thương.'], assassin: ['Sát Thủ Bóng Đêm', 'Từ đợt 10. Yếu nhưng đánh rất đau, cứ vài giây lại dịch chuyển ngay sát bên bạn. Khắc chế: 💨 lướt tránh, đừng đứng yên.'], raptor: ['Thằn Lằn Vồ', 'Rất nhanh; khựng lại một chút rồi vồ tới bạn. Khắc chế: né sang bên khi nó khựng.'], walker: ['Ấu Trùng', 'Chậm nhưng rất đông.'], runner: ['Dơi Lao', 'Nhanh và yếu.'], slime: ['Thạch', 'Chết thì tách ra 3 con thạch nhỏ.'], mini: ['Thạch Con', 'Nhỏ và nhanh.'], spitter: ['Kẻ Phun', 'Đứng xa và phun cầu tím.'], bomber: ['Bom Chạy', 'Lao tới, nhấp nháy, rồi nổ. Nổ trúng cả quái khác.'], charger: ['Tê Giác', 'Đứng lại, đỏ lên, rồi húc thẳng một đường. Né sang bên.'], brute: ['Đô Vật', 'Chậm và rất trâu.'], healer: ['Thầy Lang', 'Hồi máu cho quái xung quanh. Hạ nó trước.'], ghost: ['Ma Trơi', 'Cứ vài giây lại dịch chuyển tới cạnh bạn.'],
    shield: ['Khiên Thủ', 'Rất trâu, chậm. Khiên chặn 80% sát thương đạn bắn từ phía trước. Khắc chế: đánh từ bên hông hay phía sau (tháp đặt lệch góc, đồng đội), dùng vụ nổ, nguyên tố, combo, hoặc làm choáng (💥 Sóng Chấn, Đóng Băng) để nó hạ khiên.'],
    sapper: ['Kẻ Phá Thành', 'Trâu, đi thẳng tới công trình và phá nhanh gấp 8 lần quái khác. Khắc chế: hạ nó trên đường tới bằng mìn, bẫy, tháp, hoặc tự ra chặn.'],
    sniper: ['Xạ Thủ Quái', 'Đứng tít phía sau bầy quái. Tia đỏ cho thấy nó đang ngắm; một giây sau một phát đạn nặng bay dọc tia đó. Khắc chế: bước khỏi tia hoặc 💨 lướt; tường chặn được đạn. Rất yếu máu: lao tới là nó lùi.'],
    mortar: ['Pháo Quái', 'Đứng xa và bắn đạn pháo nặng vào công trình (hoặc vào bạn); vòng đỏ cho thấy chỗ đạn rơi. Khắc chế: chạy khỏi vòng, và săn nó, nó yếu máu, kể cả khi núp sau Khiên Thủ.'], leaper: ['Ếch Nhảy Tường', 'Từ đợt 10. Lao tới tháp và mỏ vàng, gặp tường chắn thì ngồi thụp một chút rồi nhảy qua (chỉ nhảy được 1 lần), sau đó phá công trình nhanh gấp 5 lần quái thường. Khắc chế: đặt tháp và bẫy bên trong tường, và bắn nó lúc nó đang ngồi lấy đà.'],
    king: ['Vua Ấu Trùng', '1:30. Gọi Ấu Trùng quanh mình và lao tới.'], queen: ['Nữ Hoàng Bào Tử', '3:00. Bắn vòng bào tử và đẻ ra Thạch.'], golem: ['Người Đá', '4:30. Đập đất chỗ bạn đứng: chạy khỏi vòng đỏ.'], twins: ['Song Hồn', '6:00. Hai boss: một con bay vòng và bắn, một con lao tới. Hạ một con thì con kia nổi điên.'], titan: ['Chúa Bầy', '7:15. Đủ mọi chiêu: vòng bào tử, đập đất, gọi quân và lao tới.'] },
};
const bossKey = ty => ty === 'twinA' || ty === 'twinB' ? 'twins' : ty;

/* ------------------------------------------------------------------ buildings (bought with gold, placed where you stand) */
const BLD = {
  wall:   { ic: '🧱', cost: 10, hp: 520, r: 20, solid: 1 },
  tower:  { ic: '🗼', cost: 30, hp: 300, r: 16, solid: 1 },
  cannon: { ic: '💣', cost: 45, hp: 300, r: 17, solid: 1 },
  zap:    { ic: '🌩️', cost: 40, hp: 260, r: 15, solid: 1 },
  trap:   { ic: '⚡', cost: 15, r: 34, uses: 30 },
  mine:   { ic: '💥', cost: 14, r: 16 },
  frost:  { ic: '❄️', cost: 25, hp: 260, r: 15, solid: 1 },
  pit:    { ic: '🔥', cost: 15, r: 38 },
  banner: { ic: '🚩', cost: 30, hp: 220, r: 12, solid: 1 },
  heal:   { ic: '💚', cost: 35, hp: 220, r: 15, solid: 1 },
  gold:   { ic: '⛏️', cost: 50, hp: 260, r: 17, solid: 1 },
};
const BKEYS = Object.keys(BLD), MAX_LV = 6, LVLM = [1, 1, 1.7, 2.5, 3.4, 4.4, 5.6, 7, 8.6, 10.4, 12.4, 14.6, 17];
// past level 6 (gold) come star levels up to 12, each costing twice the one before: somewhere for late-game gold to go.
// Gold mines stop at 6 so they do not pay for themselves.
const maxLv = k => k === 'gold' ? MAX_LV : 12;
const upCost = (k, hk, lv) => bCost(k, hk) * lv * (lv >= MAX_LV ? 2 ** (lv - 5) : 1);
// how many buildings each player may have: grows every wave, and Land Deeds add more
const bldCap = (wave, it) => 8 + 2 * Math.max(0, wave + 1) + 4 * ((it && it.land) || 0);
const bCost = (k, hk) => Math.max(1, Math.round(BLD[k].cost * (HERO[hk] && HERO[hk].bCost || 1)));
const BNAME = {
  en: { cannon: ['Cannon', 'Slow, long-range shells that blow up a whole group (range 380).'], zap: ['Lightning Rod', 'Zaps a chain of 3 enemies (+1 per level) and gives them ⚡ Shock.'], mine: ['Land Mine', 'Explodes once when an enemy steps on it, hurting everything nearby. Place them in the gap of your walls.'], banner: ['War Banner', 'Heroes near it deal 15% more damage and shoot 15% faster (+10% per level).'], gold: ['Gold Mine', 'Gives both of you gold at every build break (more per level and later on). Pays for itself in about 4 waves.'], wall: ['Spiked Wall', 'Very tough. Enemies nearby attack it before you, and its spikes hurt them. Use walls as bait in front of your towers.'], tower: ['Watchtower', 'Shoots piercing bolts at enemies within 330. The main damage of a base.'], trap: ['Shock Trap', 'Zaps up to 4 enemies standing on it and gives them ⚡ Shock. 30 uses, refilled every break.'], frost: ['Frost Totem', 'Every 2 s, hurts and ❄ Chills all enemies around it.'], pit: ['Fire Pit', 'Sets enemies walking through it on 🔥 Burn.'], heal: ['Healing Totem', 'Heals heroes standing near it.'] },
  vi: { cannon: ['Pháo', 'Bắn đạn pháo chậm, tầm xa (380), nổ trúng cả đám quái.'], zap: ['Cột Thu Lôi', 'Phóng sét lan qua 3 con quái (+1 mỗi cấp) và gắn ⚡ Điện.'], mine: ['Mìn', 'Nổ một lần khi quái giẫm lên, gây sát thương lớn xung quanh. Đặt ở khe hở giữa các bức tường.'], banner: ['Cờ Chiến', 'Người chơi đứng gần được +15% sát thương và tốc độ bắn (+10% mỗi cấp).'], gold: ['Mỏ Vàng', 'Mỗi giờ nghỉ cho cả hai người thêm vàng (cấp càng cao, càng về sau càng nhiều). Khoảng 4 đợt là hoàn vốn.'], wall: ['Tường Gai', 'Rất trâu. Quái ở gần sẽ lao vào đánh tường trước bạn, và gai đâm lại chúng. Đặt trước tháp làm mồi nhử.'], tower: ['Tháp Canh', 'Bắn tên xuyên thấu vào quái trong tầm 330. Nguồn sát thương chính của căn cứ.'], trap: ['Bẫy Điện', 'Giật tối đa 4 quái đứng trên bẫy và gắn ⚡ Điện. 30 lần dùng, nạp lại mỗi lần nghỉ.'], frost: ['Cột Băng', 'Mỗi 2 giây, gây sát thương và gắn ❄ Lạnh lên mọi quái xung quanh.'], pit: ['Hố Lửa', 'Quái đi qua bị 🔥 Cháy.'], heal: ['Cột Hồi Máu', 'Hồi máu cho người đứng gần.'] },
};

/* ------------------------------------------------------------------ simulation (host / solo only) */
let S = null, EID = 1, SID = 1;
function newPlayer(i, name, hero) {
  const p = { i, name, x: i ? 40 : -40, y: 0, a: 0, sk: {}, hp: 100, down: false, rv: 0, fcd: .4, dcd: 1, ncd: 3, bcd: 2, lcd: 2, tcd: 1, trT: 0, teT: 0, offers: null, picked: true, rerolls: 2, hurtT: 0, moving: false, dc: 0, wc: 0, ivT: 0, dT: 0, dr: 1, gold: 20, hero: HERO[hero] ? hero : 'ranger', rgT: 0, it: {} };
  Object.assign(p.sk, heroOf(p).start); p.gold = heroOf(p).gold || 40;
  p.st = statsOf(p.sk, p.hero, p.it, p.xs); p.hp = p.st.mh; return p;
}
function newGame(list) {   // list of { n: name, h: hero }
  S = { t: 0, ct: 0, phase: 'play', paused: null, lvl: 1, xp: 0, need: need(1), pending: 0, kills: 0, combos: 0, tc: 0, spawnAcc: 0, wave: -1, wp: 'build', wt: PREP_T, ready: [], ringDone: false, D: 0, calm: 0, cut: 0, calmOn: false, bossMul: 1, best: 0, xt: 0, bk: 0,
    players: list.map((o, i) => newPlayer(i, o.n, o.h)), enemies: [], bullets: [], gems: [], eb: [], bombs: [], slams: [], turrets: [], patches: [], structs: [], spawnQ: [], ptk: 0, linkOn: false, fxOut: [], units: [], ruins: [] };
  EID = 1; SID = 1; fxAll = []; nums = []; banners = [];
  S.rid = newRid();     // a new run gets its own save slot: older runs stay in the list
}
const need = l => Math.round(4 + l * 4 + l * l * .5);
function fx(o) { S.fxOut.push(o); addFx(o); }
const alive = () => S.players.filter(p => !p.down);
const coop = () => S.players.length > 1;

// hired helpers (shop): mercenaries shoot, workers repair and rebuild with their owner's gold
const hiredN = () => S.players.reduce((a, p) => a + ((p.it && p.it.merc) || 0) + ((p.it && p.it.work) || 0), 0);
function syncUnits(p) {
  S.units = S.units || [];
  for (const k of ['merc', 'work']) {
    const want = (p.it && p.it[k]) || 0, mine = S.units.filter(u => u.o === p.i && u.k === k);
    for (let j = mine.length; j < want; j++) S.units.push({ id: SID++, k, o: p.i, x: p.x + rnd(-30, 30), y: p.y + rnd(-30, 30), hp: 1, mh: 1, cd: .5, a: 0, dn: 0, slot: S.units.filter(u => u.o === p.i).length });
    for (let j = want; j < mine.length; j++) S.units.splice(S.units.indexOf(mine[j]), 1);
  }
  for (const u of S.units) if (u.o === p.i) { const f = u.mh > 1 ? u.hp / u.mh : 1; u.mh = (u.k === 'merc' ? 90 : 60) * (1 + .25 * S.D); u.hp = u.mh * f; }
}
// no building (of anyone) within 44 of this spot
const freeAt = (x, y) => !S.structs.some(q => (q.x - x) ** 2 + (q.y - y) ** 2 < 44 * 44);
// What a worker does with its owner's spare gold in a build break, building to a round plan. Gold mines first, while they pay for
// themselves within about 8 breaks; then defences next to the mines. It keeps a reserve for you, spends at
// most half of what you had at the start of the break, and two workers never pick the same job.
// Where each base style puts things, around a centre: G gold mines, T towers, IW inner walls, OW outer walls,
// TR traps. Each list is in build order, so a base grows evenly on all sides.
const LAYN = {
  en: [null, ['Round fort', 'Rings: mines, inner walls, towers, a wall out from each tower, traps.'], ['Square fort', 'Square walls inside and out, towers on the corners first.'], ['Star fort', 'A five-pointed star of walls; towers in the points and the inner corners.'], ['Castle', 'Two full rings of walls with towers between them. Uses many walls.'], ['Hex fort', 'Six-sided walls, towers on the corners first.']],
  vi: [null, ['Pháo đài tròn', 'Các vòng: mỏ vàng, tường trong, tháp, mỗi tháp có tường chắn ngoài, bẫy.'], ['Pháo đài vuông', 'Tường vuông trong và ngoài, tháp ở các góc trước.'], ['Pháo đài sao', 'Tường hình ngôi sao năm cánh; tháp ở mũi sao và các góc trong.'], ['Thành hai lớp', 'Hai vòng tường kín, tháp ở giữa. Tốn nhiều tường.'], ['Pháo đài lục giác', 'Tường sáu cạnh, tháp ở các góc trước.']],
};
const LAYS = { en: [null, 'Round', 'Square', 'Star', 'Castle', 'Hex'], vi: [null, 'Tròn', 'Vuông', 'Sao', 'Thành', 'Lục giác'] };     // short names for phone buttons
const phoneUI = () => innerWidth < 600, kfm = n => n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : '' + Math.round(n);
const LAY_N = 5, shapeMemo = new Map();
function spreadOrder(n) { const out = [0], d = k => Math.min(...out.map(o => Math.min(Math.abs(k - o), n - Math.abs(k - o)))); while (out.length < n) { let best = -1, bd = -1; for (let k = 0; k < n; k++) if (!out.includes(k) && d(k) > bd) { bd = d(k); best = k; } out.push(best); } return out; }
function shapeSpots(lay, cx, cy) {
  const key = lay + ':' + Math.round(cx) + ':' + Math.round(cy); if (shapeMemo.has(key)) return shapeMemo.get(key);
  const P = (r, g) => [cx + Math.cos(g) * r, cy + Math.sin(g) * r];
  const ring = (r, n, off = 0) => spreadOrder(n).map(k => P(r, off + k * TAU / n));
  const poly = (n, r, rot = 0) => Array.from({ length: n }, (_, j) => P(r, rot + j * TAU / n));
  // points every ~gap along a closed outline, each side filling from its middle outwards, the sides taking turns
  const outline = (vs, gap) => { const sides = vs.map((a, j) => { const b = vs[(j + 1) % vs.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / gap)); return Array.from({ length: n }, (_, k) => k / n).sort((p, q) => Math.abs(p - .5) - Math.abs(q - .5)).map(t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }); const out = []; for (let k = 0; sides.some(sd => k < sd.length); k++) for (const sd of sides) if (k < sd.length) out.push(sd[k]); return out; };
  const uniq = pts => { const out = []; for (const q of pts) if (!out.some(o => (o[0] - q[0]) ** 2 + (o[1] - q[1]) ** 2 < 30 * 30)) out.push(q); return out; };
  const core = ring(62, 6, TAU / 12);
  let L;
  if (lay === 2 || lay === 5) {     // square or hexagon
    const n = lay === 2 ? 4 : 6, rot = lay === 2 ? TAU / 8 : 0, k = 1 / Math.cos(Math.PI / n), mid = (r) => poly(n, r * Math.cos(Math.PI / n), rot + Math.PI / n);
    const vr = r => r * (lay === 2 ? k : 1);     // a square is sized by its half side, a hexagon by its corner
    L = { G: lay === 2 ? uniq([[cx - 31, cy - 31], [cx + 31, cy + 31], [cx + 31, cy - 31], [cx - 31, cy + 31], [cx, cy - 66], [cx, cy + 66], [cx - 66, cy], [cx + 66, cy]]) : core,
      IW: outline(poly(n, vr(lay === 2 ? 102 : 114), rot), 46), T: uniq(poly(n, vr(lay === 2 ? 160 : 170), rot).concat(mid(vr(lay === 2 ? 160 : 170)), outline(poly(n, vr(lay === 2 ? 160 : 170), rot), 80))),
      OW: outline(poly(n, vr(lay === 2 ? 215 : 230), rot), 46), TR: uniq(poly(n, vr(lay === 2 ? 268 : 288), rot).concat(mid(vr(lay === 2 ? 268 : 288)), outline(poly(n, vr(lay === 2 ? 268 : 288), rot), 92))) };
  } else if (lay === 3) {     // five-pointed star
    const o = -Math.PI / 2, star = []; for (let j = 0; j < 5; j++) { star.push(P(280, o + j * TAU / 5)); star.push(P(165, o + j * TAU / 5 + TAU / 10)); }
    L = { G: core, IW: outline(poly(5, 112, o + TAU / 10), 46), T: uniq(poly(5, 110, o + TAU / 10).concat(poly(5, 180, o), ring(150, 10, o + TAU / 20))), OW: outline(star, 46), TR: uniq(poly(5, 330, o).concat(poly(5, 228, o + TAU / 10))) };
  } else if (lay === 4) {     // castle: two closed rings of walls
    L = { G: core, IW: ring(112, 15), T: ring(168, 12), OW: ring(228, 31), TR: ring(285, 12, TAU / 24) };
  } else L = { G: ring(62, 6, TAU / 12), T: [0, 6, 3, 9, 2, 8, 5, 11, 1, 7, 4, 10].map(k => P(168, k * TAU / 12)), IW: [], OW: [], TR: [] };
  shapeMemo.set(key, L); return L;
}
const baseList = () => S.bases ? S.bases.map(b => [r1(b.x), r1(b.y), b.lay || 1]) : null;
// the base you stand in (within 300), as its index
const baseAt = (bs, x, y) => { let bi = -1, bd = 300 * 300; (bs || []).forEach((b, j) => { const q = (b[0] - x) ** 2 + (b[1] - y) ** 2; if (q < bd) { bd = q; bi = j; } }); return bi; };
function planWork(own, u) {
  // both players' workers share one plan: one base centre, and every worker sees what the others are about to build
  const i = own.i, hk = own.hero, mine = S.structs.filter(q => q.o === i), all = S.structs, pay = 8 + 2 * S.D;
  const others = S.units.filter(w => w !== u && w.job && w.job.plan), myJobs = others.filter(w => w.o === i);
  const avail = Math.min(own.wb || 0, own.gold - (25 + 6 * S.D)) - myJobs.reduce((t, w) => t + w.job.cost, 0);
  if (avail <= 0) return null;
  const DEF = ['tower', 'cannon', 'zap', 'frost'], planned = myJobs.filter(w => !w.job.up).map(w => w.job.k), tPlanned = others.filter(w => !w.job.up).map(w => w.job.k);
  const golds = mine.filter(q => q.k === 'gold'), allGolds = all.filter(q => q.k === 'gold'), nG = golds.length + planned.filter(k => k === 'gold').length, nD = mine.filter(q => DEF.includes(q.k)).length + planned.filter(k => DEF.includes(k)).length;
  // Bases: each is a centre and a style. The first one grows around the gold mines; players can add more anywhere
  // (🏰 in a build break). Every worker sees every base, and the newest one is built first.
  if (!S.bases) { if (S.bx == null) { const ref = allGolds.length ? allGolds : all.length ? all : [own]; S.bx = ref.reduce((t, q) => t + q.x, 0) / ref.length; S.by = ref.reduce((t, q) => t + q.y, 0) / ref.length; } S.bases = [{ x: S.bx, y: S.by, lay: S.lay || 1 }]; }
  const used = mine.length + planned.length, cap = bldCap(S.wave, own.it);
  const opts = [], room = used < cap - 1;     // workers always leave one free slot for you
  const taken = (x, y) => !freeAt(x, y) || others.some(w => !w.job.up && (w.job.x - x) ** 2 + (w.job.y - y) ** 2 < 44 * 44);
  const towers = all.filter(q => DEF.includes(q.k)), walls = all.filter(q => q.k === 'wall'), TR = ['trap', 'pit'], nP = Math.max(1, S.players.length);
  const ff = pts => { for (const [x, y] of pts) if (!taken(x, y)) return [x, y]; return null; };
  const jobsAt = (bi, f) => others.filter(w => !w.job.up && w.job.bi === bi && f(w.job)).length;
  S.bases.forEach((B, bi) => {
    const cx = B.x, cy = B.y, lay = B.lay || 1, w8 = bi === S.bases.length - 1 ? 1.15 : 1, SP = shapeSpots(lay, cx, cy);
    const inB = (q, r) => (q.x - cx) ** 2 + (q.y - cy) ** 2 < r * r, add = o => opts.push(Object.assign(o, { sc: o.sc * w8, bi }));
    const bT = towers.filter(q => inB(q, 300)), bW = walls.filter(q => inB(q, 340)), bG = allGolds.filter(q => inB(q, 130));
    const nGb = bG.length + jobsAt(bi, j => j.k === 'gold'), nDb = bT.length + jobsAt(bi, j => DEF.includes(j.k));
    const angOf = q => Math.atan2(q.y - cy, q.x - cx), onRing = (q, r) => Math.abs(Math.hypot(q.x - cx, q.y - cy) - r) < 26, at = (r, g) => [cx + Math.cos(g) * r, cy + Math.sin(g) * r];
    const firstFree = (r, angs) => ff(angs.map(g => at(r, g))), isOn = (q, pts) => pts.some(([x, y]) => (x - q.x) ** 2 + (y - q.y) ** 2 < 22 * 22);
    const trapAt = sp => { const nTrap = all.filter(q => q.k === 'trap').length, nPit = all.filter(q => q.k === 'pit').length, k = nTrap <= nPit ? 'trap' : 'pit'; add({ k, cost: bCost(k, hk), sc: .1, x: sp[0], y: sp[1] }); };
    if (room && lay === 1) {
      // the round fort: gold mines in the core, a ring of inner walls, a ring of towers, outer walls facing out from each tower, traps outside
      const R_IW = 112, R_T = 168, R_OW = 224, R_TR = 276, ORD12 = [0, 6, 3, 9, 2, 8, 5, 11, 1, 7, 4, 10];
      for (const t of bT) { const a0 = angOf(t), sp = firstFree(R_OW, [a0, a0 + .27, a0 - .27]); if (sp) { add({ k: 'wall', cost: bCost('wall', hk), sc: .12, x: sp[0], y: sp[1] }); break; } }
      const nIn = bW.filter(q => onRing(q, R_IW)).length + jobsAt(bi, j => j.k === 'wall' && j.inr);
      if (bG.length && nIn < bG.length + 3) { const sp = firstFree(R_IW, bG.flatMap(g => { const a0 = angOf(g); return [a0, a0 + .45, a0 - .45]; }).concat(ORD12.map(k => k * TAU / 12 + TAU / 24))); if (sp) add({ k: 'wall', cost: bCost('wall', hk), sc: .11, x: sp[0], y: sp[1], inr: 1 }); }
      const outer = bW.filter(q => !onRing(q, R_IW) && Math.hypot(q.x - cx, q.y - cy) > R_T), nT = all.filter(q => TR.includes(q.k) && inB(q, 330)).length + jobsAt(bi, j => TR.includes(j.k));
      if (nT < outer.length) { const sp = firstFree(R_TR, outer.map(angOf)); if (sp) trapAt(sp); }
    } else if (room) {
      // the other styles: walls along an outline (square, star, hexagon, or two full circles), towers on their own outline
      const nOW = bW.filter(q => isOn(q, SP.OW)).length + jobsAt(bi, j => j.k === 'wall' && j.ow);
      if (nOW < 3 * bT.length + 3) { const sp = ff(SP.OW); if (sp) add({ k: 'wall', cost: bCost('wall', hk), sc: .12, x: sp[0], y: sp[1], ow: 1 }); }
      const nIW = bW.filter(q => isOn(q, SP.IW)).length + jobsAt(bi, j => j.k === 'wall' && j.inr);
      if ((bG.length || bT.length) && nIW < (lay === 4 ? SP.IW.length : 2 * bG.length + 3)) { const sp = ff(SP.IW); if (sp) add({ k: 'wall', cost: bCost('wall', hk), sc: .11, x: sp[0], y: sp[1], inr: 1 }); }
      const nT = all.filter(q => TR.includes(q.k) && inB(q, 380)).length + jobsAt(bi, j => TR.includes(j.k));
      if (nT < nOW) { const sp = ff(SP.TR); if (sp) trapAt(sp); }
    }
    // gold mines in the core (both players' together), then defences: one more than the mines (newer bases get three extra)
    const gSpot = ff(SP.G), tSpot = ff(SP.T);
    if (room && gSpot && nGb < (bi === 0 ? 2 + (S.D >> 2) : 2) * nP) { const c = bCost('gold', hk); add({ k: 'gold', cost: c, sc: 3 * pay / c, x: gSpot[0], y: gSpot[1] }); }
    if (room && tSpot && nDb < nGb + nP + (bi ? 3 : 0)) { const k = S.D >= 4 && nGb > 1 ? 'cannon' : 'tower'; add({ k, cost: bCost(k, hk), sc: .13, x: tSpot[0], y: tSpot[1] }); }
  });
  // and keep those walls about as strong as the towers behind them (whoever's they are)
  for (const w of walls) if (w.lv < maxLv('wall') && !others.some(o => o.job.up === w)) { let t = null, td = 90 * 90; for (const q of towers) { const d = (q.x - w.x) ** 2 + (q.y - w.y) ** 2; if (d < td) { td = d; t = q; } } if (t && w.lv < t.lv) opts.push({ up: w, cost: upCost('wall', hk, w.lv), sc: .07 }); }
  for (const q of mine) if (q.lv < maxLv(q.k) && !others.some(w => w.job.up === q)) {
    const c = upCost(q.k, hk, q.lv);
    if (q.k === 'gold') { if (c / pay <= 8) opts.push({ up: q, cost: c, sc: 2.5 * pay / c }); }
    else if (DEF.includes(q.k) || q.k === 'heal' || q.k === 'banner') opts.push({ up: q, cost: c, sc: .05 / q.lv });
  }
  const ok = opts.filter(o => o.cost <= avail).sort((a, b) => b.sc - a.sc)[0]; if (!ok) return null;
  if (ok.up) return { plan: 1, up: ok.up, cost: ok.cost, x: ok.up.x, y: ok.up.y };
  if (ok.x != null) return { plan: 1, k: ok.k, cost: ok.cost, x: ok.x, y: ok.y, inr: ok.inr, ow: ok.ow, bi: ok.bi };
  return null;
}
function stepUnits(dt) {
  if (!S.units || !S.units.length) return; S.ruins = S.ruins || [];
  for (const u of S.units) {
    const own = S.players[u.o]; if (!own || u.dn) continue;
    u.fl = Math.max(0, (u.fl || 0) - dt);
    if (u.hp <= 0) { u.dn = 1; fx({ k: 'bx', x: r1(u.x), y: r1(u.y) }); continue; }
    u.hp = Math.min(u.mh, u.hp + u.mh * .01 * dt);
    let gx = own.x + Math.cos(u.slot * 2.1 + 1) * 60, gy = own.y + Math.sin(u.slot * 2.1 + 1) * 45; u.wk = 0;
    if (u.k === 'merc') {
      u.cd -= dt;
      if (u.cd <= 0) { const tg = nearest(u.x, u.y, 320); if (tg) { u.cd = .55; u.a = Math.atan2(tg.y - u.y + 8, tg.x - u.x); S.bullets.push({ x: u.x, y: u.y - 8, vx: Math.cos(u.a) * 540, vy: Math.sin(u.a) * 540, dmg: 9 + 3 * S.D, crit: false, pierce: 0, bounce: 0, life: .65, hit: new Set(), o: u.o, mk: 0, sm: 1 }); } else u.cd = .2; }
    } else {
      // a worker, in this order: repair, rebuild what fell, pick up coins (fights), invest the owner's spare gold (build breaks)
      const fight = S.wp === 'fight';
      if (!fight && own.wbW !== S.wave) { own.wbW = S.wave; own.wb = Math.floor(own.gold * .5); }     // each break they may spend at most half of what you had
      u.jT = (u.jT || 0) - dt;
      if (u.jT <= 0) { u.jT = .5; u.job = null; let bd = 1e12;
        if (own.gold > 20) {
          // in a build break rebuilding comes first (everything standing is whole again then); any player's ruins
          if (!fight) for (const r of S.ruins) if (own.gold - ruinCost(r, own.hero, own.gold)[0] >= 20 && !S.units.some(w => w !== u && w.job === r)) { const d = (r.x - u.x) ** 2 + (r.y - u.y) ** 2; if (d < bd) { bd = d; u.job = r; } }
          if (!u.job) for (const s of S.structs) if (BLD[s.k].hp && s.hp < s.mh * .9 && (s.o === u.o || (s.x - own.x) ** 2 + (s.y - own.y) ** 2 < 600 * 600) && !S.units.some(w => w !== u && w.job === s)) { const d = (s.x - u.x) ** 2 + (s.y - u.y) ** 2; if (d < bd) { bd = d; u.job = s; } }
          if (!u.job) for (const r of S.ruins) if (own.gold - ruinCost(r, own.hero, own.gold)[0] >= 20 && !S.units.some(w => w !== u && w.job === r)) { const d = (r.x - u.x) ** 2 + (r.y - u.y) ** 2; if (d < bd) { bd = d; u.job = r; } }
        }
        if (!u.job && fight) {     // coins lying around near you, that no other worker is already fetching
          let best = null, cd = 700 * 700;
          for (const g of S.gems) if (g.coin && !g.got && (g.x - own.x) ** 2 + (g.y - own.y) ** 2 < 520 * 520 && !S.units.some(w => w !== u && w.job && w.job.g === g)) { const d = (g.x - u.x) ** 2 + (g.y - u.y) ** 2; if (d < cd) { cd = d; best = g; } }
          if (best) u.job = { g: best };
        }
        if (!u.job && !fight && own.wa !== false) u.job = planWork(own, u);
      }
      const jb = u.job;
      if (jb && jb.g) {
        const g = jb.g; if (g.got) u.job = null; else { gx = g.x; gy = g.y;
          if (Math.hypot(u.x - g.x, u.y - g.y) < 20) { g.got = 1; own.gold += Math.round(g.v * (1 + (own.sk.greed ? greedOf(own.sk.greed).gold : 0))); fx({ k: 'cn', i: own.i }); u.job = null; } }
      } else if (jb && jb.plan) { gx = jb.x; gy = jb.y + 16;
        if (Math.hypot(u.x - gx, u.y - gy) < 26) { u.wk = 1; u.bt = (u.bt || 0) + dt;
          if (u.bt >= 1.2) { u.bt = 0; u.job = null; u.jT = 0;
            if (own.gold - jb.cost >= 0 && (own.wb || 0) >= jb.cost && S.phase === 'play') {
              if (jb.up) { const t = jb.up; if (S.structs.includes(t) && t.lv < maxLv(t.k) && upCost(t.k, own.hero, t.lv) === jb.cost) { own.gold -= jb.cost; own.wb -= jb.cost; t.lv++; scaleBld(t); t.hp = t.mh; if (t.k === 'trap') t.uses = BLD.trap.uses * t.lv; fx({ k: 'up', x: r1(t.x), y: r1(t.y), i: u.o }); } }
              else if (S.structs.filter(q => q.o === u.o).length < bldCap(S.wave, own.it) - 1 && freeAt(jb.x, jb.y)) { own.gold -= jb.cost; own.wb -= jb.cost; const nb = { id: SID++, k: jb.k, lv: 1, x: jb.x, y: jb.y, o: u.o, hp: 1, mh: 1, r: BLD[jb.k].r, cd: .3, uses: BLD[jb.k].uses || 0, a: 0, fl: 0 }; if (jb.inr) nb.inr = jb.inr; scaleBld(nb); nb.hp = nb.mh; S.structs.push(nb); fx({ k: 'bd', x: r1(nb.x), y: r1(nb.y), i: u.o }); }
            } } }
      } else if (jb && (jb.ruin || jb.hp > 0)) { gx = jb.x; gy = jb.y + 16;
        if (Math.hypot(u.x - gx, u.y - gy) < 26) {
          u.wk = 1;
          if (jb.ruin) { u.bt = (u.bt || 0) + dt; if (u.bt >= 2) { u.bt = 0; u.job = null; const [c, lv] = ruinCost(jb, own.hero, own.gold), i = S.ruins.indexOf(jb), o = S.players[jb.o] ? jb.o : u.o, ow = S.players[o];
            if (i >= 0 && !freeAt(jb.x, jb.y)) S.ruins.splice(i, 1);     // something else stands there now
            else if (i >= 0 && own.gold - c >= 20 && S.structs.filter(q => q.o === o).length < bldCap(S.wave, ow.it)) { own.gold -= c; S.ruins.splice(i, 1); const b = { id: SID++, k: jb.k, lv, x: jb.x, y: jb.y, o, hp: 1, mh: 1, r: BLD[jb.k].r, cd: .3, uses: BLD[jb.k].uses || 0, a: 0, fl: 0 }; scaleBld(b); b.hp = b.mh; S.structs.push(b); fx({ k: 'bd', x: r1(b.x), y: r1(b.y), i: u.o }); } } }
          else { const heal = Math.min(jb.mh - jb.hp, jb.mh * .1 * dt), cost = heal / (jb.mh * .04); if (own.gold - cost >= 20) { own.gold -= cost; jb.hp += heal; } else u.job = null; }
        }
      }
    }
    const dx = gx - u.x, dy = gy - u.y, d = Math.hypot(dx, dy);
    // (a worker on its way to a far base walks there)
    if (d > 900 && !(u.job && u.job.plan)) { u.x = own.x; u.y = own.y; } else if (d > 4) { const m = Math.min(d, (d > 250 ? 320 : 150) * dt); u.x += dx / d * m; u.y += dy / d * m; }
  }
}
function make(ty, x, y, elite) {
  const T = ET[ty];
  const dmK = S.dm || 0, hire = (1 + .05 * hiredN()) * rileHp(dmK), hp = hire * (T.boss ? T.hp * 1.1 * (coop() ? 1.45 : 1) * S.bossMul : T.hp * 1.1 * (1 + S.ct / 85) * (1 + (S.ct / 30) ** 2 / 300) * (coop() ? 1.5 : 1) * (elite ? 4 : 1));
  return { id: EID++, ty, x, y, hp, mh: hp, spd: T.spd * rnd(.9, 1.1) * (elite ? .9 : 1), r: T.r * (elite ? 1.35 : 1), dmg: T.dmg * (elite ? 1.3 : 1) * rileDmg(dmK), xp: T.xp * (elite ? 6 : 1) * 1.25 * (1 + .1 * Math.max(0, dmK)), el: elite ? 1 : 0,
    boss: T.boss ? 1 : 0, fl: 0, sawT: 0, a1: rnd(1.5, 3), a2: 4, mode: 0, mt: 0, ang: rnd(0, TAU), rot: 0, lx: 0, ly: 0, st: { c: 0, b: 0, s: 0 }, so: { c: -1, b: -1, s: -1 }, bd: 0, btk: 0, stun: 0, mk: 0, mko: -1, mkp: 0 };
}
// Rile the Swarm has no top: up to +10 it adds 12% HP and 8% damage a level, past that it compounds
const rileHp = n => n <= 10 ? 1 + .12 * n : 2.2 * 1.08 ** (n - 10), rileDmg = n => n <= 10 ? 1 + .08 * n : 1.8 * 1.05 ** (n - 10);
function spawn(ty, dist) {
  const ps = alive(); if (!ps.length) return null;
  const p = ps[Math.floor(Math.random() * ps.length)], a = rnd(0, TAU), d = dist || rnd(520, 640);
  const elite = !ET[ty].boss && S.ct > 110 && Math.random() < Math.min(.35, .02 + .0005 * S.ct);
  const e = make(ty, p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, elite);
  S.enemies.push(e); return e;
}
function squad(ty) {
  if (ty === 'hornet') { const e = spawn(ty); if (e) for (let j = 0; j < 3; j++) S.enemies.push(make('hornet', e.x + rnd(-30, 30), e.y + rnd(-30, 30))); return; }
  const e = spawn(ty); if (!e || ty !== 'shield' || S.ct < 200 || Math.random() > .5) return;
  let p = null, bd = 1e12; for (const q of alive()) { const d = (q.x - e.x) ** 2 + (q.y - e.y) ** 2; if (d < bd) { bd = d; p = q; } }
  const d = Math.sqrt(bd) || 1; S.enemies.push(make(Math.random() < .5 ? 'sniper' : 'mortar', e.x + (e.x - p.x) / d * 150, e.y + (e.y - p.y) / d * 150));
}
function pickType() {
  const t = S.ct, w = { walker: 10, runner: t > 40 ? 4 + t / 60 : 0, slime: t > 70 ? 2.5 + t / 140 : 0, spitter: t > 110 ? 2 + t / 150 : 0, bomber: t > 140 ? 2 + t / 160 : 0,
    charger: t > 180 ? 1.5 + t / 200 : 0, brute: t > 200 ? 1.5 + t / 140 : 0, healer: t > 230 ? 1 + t / 300 : 0, ghost: t > 260 ? 1.5 + t / 200 : 0,
    shield: t > 150 ? 1.5 + t / 220 : 0, sapper: t > 170 ? 1 + t / 260 : 0, sniper: t > 200 ? 1 + t / 260 : 0, mortar: t > 230 ? .8 + t / 300 : 0,
    leaper: S.wave >= 9 ? 2 + (S.wave - 9) * .8 : 0,
    demo: S.wave >= 9 ? Math.min(9, 2.5 + (S.wave - 9) * .35) : 0, hornet: t > 120 ? 1.5 + t / 250 : 0, shaman: t > 220 ? .8 + t / 400 : 0, tank: t > 260 ? 1 + t / 300 : 0,
    assassin: S.wave >= 9 ? Math.min(5, 1.5 + (S.wave - 9) * .15) : 0, raptor: t > 150 ? 2 + t / 200 : 0 };     // from wave 10, more every wave
  let sum = 0; for (const k in w) sum += w[k]; let r = Math.random() * sum;
  for (const k in w) { r -= w[k]; if (r <= 0) return k; } return 'walker';
}
// spatial hash for enemy lookups
let SG = new Map(); const SC = 96;     // solid buildings by cell, rebuilt every frame
function buildSG(solids) { SG = new Map(); for (const b of solids) { const k = key(Math.floor(b.x / SC), Math.floor(b.y / SC)); let a = SG.get(k); if (!a) SG.set(k, a = []); a.push(b); } }
// is a wall standing on the straight line from (x, y) to building b?
function wallBetween(x, y, b) { const dx = b.x - x, dy = b.y - y, L2 = dx * dx + dy * dy || 1; let hit = false; nearS((x + b.x) / 2, (y + b.y) / 2, Math.sqrt(L2) / 2 + 30, w => { if (hit || w.k !== 'wall') return; const k = Math.max(0, Math.min(1, ((w.x - x) * dx + (w.y - y) * dy) / L2)), px = x + dx * k - w.x, py = y + dy * k - w.y; if (px * px + py * py < (w.r + 8) ** 2) hit = true; }); return hit; }
function nearS(x, y, r, f) { const x0 = Math.floor((x - r) / SC), x1 = Math.floor((x + r) / SC), y0 = Math.floor((y - r) / SC), y1 = Math.floor((y + r) / SC); for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) { const a = SG.get(key(cx, cy)); if (a) for (const b of a) if (b.hp > 0) f(b); } }
let GRID = new Map(); const CELL = 64;
const key = (cx, cy) => cx * 73856093 ^ cy * 19349663;
function buildGrid() { GRID = new Map(); for (const e of S.enemies) { const k = key(Math.floor(e.x / CELL), Math.floor(e.y / CELL)); let a = GRID.get(k); if (!a) GRID.set(k, a = []); a.push(e); } }
function near(x, y, r, f) {
  const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL), y0 = Math.floor((y - r) / CELL), y1 = Math.floor((y + r) / CELL);
  for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) { const a = GRID.get(key(cx, cy)); if (a) for (const e of a) if (e.hp > 0 && f(e) === false) return; }
}
function nearest(x, y, r, skip) {
  let best = null, bd = r * r;
  near(x, y, r, e => { if (skip && skip.has(e.id)) return; const d = (e.x - x) ** 2 + (e.y - y) ** 2; if (d < bd) { bd = d; best = e; } });
  return best;
}
function inSeg(x1, y1, x2, y2, w, f) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, R = Math.hypot(x2 - x1, y2 - y1) / 2 + w + 60;
  near(mx, my, R, e => { const rr = w + e.r; if (segD2(e.x, e.y, x1, y1, x2, y2) < rr * rr) f(e); });
}
function hurt(e, dmg, crit, src) {
  if (e.hp <= 0) return;
  if (src != null && src >= 0 && e.mk > S.t && e.mko !== src) dmg *= 1 + e.mkp;
  if (e.ty === 'tank') dmg *= .5;
  e.hp -= dmg; e.fl = .1;
  if ((crit || Math.random() < .4) && S.nn++ < 8) fx({ k: 'n', x: r1(e.x), y: r1(e.y - e.r), d: r1(dmg), c: crit ? 1 : 0 });
  if (e.hp <= 0) kill(e, src);
}
function kill(e, src) {
  S.kills++; fx({ k: 'd', x: r1(e.x), y: r1(e.y), t: tyI(e), b: e.boss || e.ch ? 1 : 0 });
  if (e.boss) { for (let i = 0; i < 16; i++) S.gems.push({ x: e.x + rnd(-50, 50), y: e.y + rnd(-50, 50), v: Math.ceil(e.xp / 8), big: 1 }); S.gems.push({ x: e.x, y: e.y + 20, v: 0, heal: 1 }, { x: e.x + 20, y: e.y, v: 0, heal: 1 }); }
  else if (e.ch) { for (let i = 0; i < 6; i++) S.gems.push({ x: e.x + rnd(-30, 30), y: e.y + rnd(-30, 30), v: Math.ceil(e.xp / 6), big: 1 }); S.gems.push({ x: e.x, y: e.y + 16, v: 0, heal: 1 }, { x: e.x + 14, y: e.y - 8, v: 25 + 5 * S.D, coin: 1 }); }
  else S.gems.push({ x: e.x, y: e.y, v: e.xp, big: e.el ? 1 : 0 });
  if (Math.random() < (e.el ? .4 : .012)) S.gems.push({ x: e.x + 8, y: e.y, v: 0, heal: 1 });
  if (Math.random() < (e.boss || e.el ? 1 : .38)) S.gems.push({ x: e.x - 8, y: e.y + 4, v: Math.round((e.boss ? 30 : e.el ? 8 : 1) * (1 + .1 * Math.max(0, S.dm || 0))), coin: 1 });
  if (e.ty === 'slime') for (let i = 0; i < 3; i++) S.spawnQ.push(make('mini', e.x + rnd(-14, 14), e.y + rnd(-14, 14)));
  const p = src != null && S.players[src];
  if (p && !p.down && p.sk.leech) healP(p, .6 * p.sk.leech);
}
// elements: c = chill, b = burn, s = shock
function applyEl(e, k, o, pow) {
  if (e.hp <= 0) return;
  for (const j of ['c', 'b', 's']) if (j !== k && e.st[j] > S.t) { react(e, k, j, o, e.so[j]); e.st[j] = 0; e.st[k] = 0; return; }
  const H = heroOf(S.players[o]); e.st[k] = S.t + (k === 'c' && H.chill ? H.chill : 3); e.so[k] = o; if (k === 'b') e.bd = Math.max(e.bd, (pow || 6) * (H.burn || 1));
}
function react(e, k1, k2, o1, o2) {
  const pair = [k1, k2].sort().join(''), kind = pair === 'bc' ? 0 : pair === 'cs' ? 1 : 2;
  const team = coop() && o1 >= 0 && o2 >= 0 && o1 !== o2, R = (28 + S.ct / 3.2) * (team ? 1.6 : 1) * (heroOf(S.players[o1]).rx || 1);
  S.combos++; if (team) S.tc++;
  fx({ k: 'rx', x: r1(e.x), y: r1(e.y), r: kind, tm: team ? 1 : 0 });
  if (kind === 0) hurt(e, R * 2.2, false, o1);
  else if (kind === 1) { e.stun = S.t + 1.6; hurt(e, R, false, o1); }
  else { const x = e.x, y = e.y; near(x, y, 120, q => { const d = Math.hypot(q.x - x, q.y - y); if (d < 85 + q.r) { if (!q.boss && d > 0) { q.x += (q.x - x) / d * 30; q.y += (q.y - y) / d * 30; } hurt(q, R * .9, false, o1); } }); }
}
function healP(p, amt) {
  if (p.down || amt <= 0) return; p.hp = Math.min(p.st.mh, p.hp + amt);
  const mate = S.players.find(q => q !== p && !q.down); if (mate && p.sk.share) mate.hp = Math.min(mate.st.mh, mate.hp + amt * shareOf(p.sk.share).pct);
}
function hitP(p, amt) {
  if (p.down || p.ivT > S.t) return;     // dashing: nothing hurts
  if (p.i === 1 && role === 'host' && lastSeen && Date.now() - lastSeen > 2500) return;     // we cannot hear the friend: they cannot move or dodge either
  if (p.shOn && amt >= 4) { p.shOn = false; p.shT = shieldOf(p.sk.shield).cd; fx({ k: 'v', x: r1(p.x), y: r1(p.y), r: 40 }); return; }
  // no single hit (an explosion, a slam, a sniper shot) takes more than 45% of max HP, however late in the game;
  // so bought HP and armor always help, and a hit you did not dodge never kills you from full HP
  amt = Math.min(amt, p.st.mh * .45);
  p.hp -= amt * p.dr * (heroOf(p).dr || 1) * (p.st.ar ? .9 ** p.st.ar : 1) * (p.xs && p.xs.xarm ? .94 ** p.xs.xarm : 1);     // shop armor: -10% per piece, multiplied
  if (p.hurtT <= 0) { p.hurtT = .35; fx({ k: 'h', i: p.i }); }
}
function orb(x, y, a, sp, dmg, c = 1, r = 7) { S.eb.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 4.5, dmg, c, r }); }
function slam(x, y, r, dmg) { S.slams.push({ x, y, r, t: 1.1, dmg }); fx({ k: 'w', x: r1(x), y: r1(y), r, d: 1.1 }); }
function ring(e, n, sp, dmg, c) { e.rot += .27; for (let i = 0; i < n; i++) orb(e.x, e.y, e.rot + i * TAU / n, sp, dmg, c); }
function dash(i, dx, dy) {
  const p = S.players[i]; if (!p || p.down || S.phase !== 'play' || S.paused || p.dc > 0) return;
  p.dc = DASH_CD; p.ivT = S.t + .4;
  if (i === 0) { let m = Math.hypot(dx, dy); if (m < .1) { dx = -Math.cos(p.a); dy = -Math.sin(p.a); m = 1; } p.dvx = dx / m * DASH_V; p.dvy = dy / m * DASH_V; p.dT = DASH_T; }
  else p.dashT = S.t + .5;     // the guest moves itself; the host follows its position quickly
  fx({ k: 'dash', i, x: r1(p.x), y: r1(p.y) });
}
function pulse(i) {
  const p = S.players[i]; if (!p || p.down || S.phase !== 'play' || S.paused || p.wc > 0) return;
  p.wc = WAVE_CD; const R = 175, T = S.t;
  fx({ k: 'v', x: r1(p.x), y: r1(p.y), r: R, g: 2 });
  near(p.x, p.y, R + 60, e => { const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy) || 1; if (d > R + e.r) return; if (!e.boss) { const push = e.ch ? 50 : 130; e.x += dx / d * push; e.y += dy / d * push; e.stun = Math.max(e.stun, T + (e.ch ? .6 : 1.3)); } hurt(e, 15 + 4 * S.D, false, i); });
  S.eb = S.eb.filter(b => (b.x - p.x) ** 2 + (b.y - p.y) ** 2 > R * R);
}
// earthquake: glowing cracks around each hero (one right underneath), then they burst and hurt everything on them
function crack(x, y, r, t) { S.slams.push({ x, y, r, t, dmg: 24, q: S.qn || 1 }); fx({ k: 'w', x: r1(x), y: r1(y), r: r1(r), d: t, q: 1 }); }
// a quake takes 8-25% of a building's max HP, rarely (1 in 10) 30-50%; never more, and never knocks it down
const quakeHit = () => Math.random() < .1 ? rnd(.3, .5) : rnd(.08, .25);
function quake() {
  S.qn = (S.qn || 1) + 1;     // which quake: a building is shaken once per quake
  fx({ k: 'ban', s: 'quake' }); fx({ k: 'qk', d: 3.6 });
  for (const p of alive()) {
    crack(p.x, p.y, 85, 1.7);
    for (let j = 0, n = 4 + Math.min(4, S.D >> 2); j < n; j++) { const a = rnd(0, TAU), d = rnd(100, 320); crack(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, rnd(70, 105), 1.3 + j * .3); }
  }
}
// Dread: a rare, huge champion (1 rage: fast, 2 spore: shoots rings, 3 brood: calls bats)
function champ() {
  const ps = alive(); if (!ps.length) return;
  let ty = pickType(); if (!['walker', 'runner', 'slime', 'charger', 'brute'].includes(ty)) ty = 'brute';
  const p = ps[Math.floor(Math.random() * ps.length)], a = rnd(0, TAU), e = make(ty, p.x + Math.cos(a) * 560, p.y + Math.sin(a) * 560);
  e.ch = 1 + Math.floor(Math.random() * 3);
  e.hp = e.mh = e.mh * 22; e.r *= 1.8; e.dmg *= 1.8; e.xp *= 30; e.spd *= e.ch === 1 ? 1.45 : .8; e.cT = 2;
  S.enemies.push(e); fx({ k: 'ban', s: 'champ', n: e.ch });
}
// 2 to 5 siege bosses come at the base from one side: 1 Ram (charges, a hit takes 22% of a building), 2 Burner (scorches
// all buildings near it), 3 Stomper (shakes every building around it). They ignore the heroes and break buildings 3x faster.
function siege() {
  if (!S.structs.length) return; const cx = S.bx != null ? S.bx : S.structs.reduce((t, b) => t + b.x, 0) / S.structs.length, cy = S.by != null ? S.by : S.structs.reduce((t, b) => t + b.y, 0) / S.structs.length;
  const n = Math.min(5, 2 + Math.floor(S.D / 15)), a0 = rnd(0, TAU);
  for (let j = 0; j < n; j++) { const a = a0 + (j - (n - 1) / 2) * .35, e = make(j % 3 === 2 ? 'charger' : 'brute', cx + Math.cos(a) * 680, cy + Math.sin(a) * 680);
    e.sg = e.ch = 1 + j % 3; e.hp = e.mh = e.mh * 14; e.r *= 1.7; e.dmg *= 1.6; e.xp *= 20; e.spd *= e.sg === 1 ? 1.1 : .85; e.cT = 2 + j * .4; S.enemies.push(e); }
  fx({ k: 'ban', s: 'siege', n });
}
function summon(e, ty, n, rad) { for (let i = 0; i < n; i++) { const a = i * TAU / n; S.spawnQ.push(make(ty, e.x + Math.cos(a) * rad, e.y + Math.sin(a) * rad)); } }

function step(dt) {
  if (!S || S.phase !== 'play' || S.paused) return;
  S.t += dt; S.nn = 0;
  const T = S.t, CT = S.ct, dsc = (1.05 + CT / 260) * (1 + (CT / 30) ** 2 / 600), fight = S.wp === 'fight';
  // from wave 40 the swarm gets faster every wave (up to 2.2x), goes for buildings from further and chews harder
  // from wave 10 the swarm is a little faster and more of it comes, a bit more each wave (up to +35% / +50%)
  const AGG = S.wave >= 9 ? Math.min(1.35, 1 + .015 * (S.wave - 8)) : 1;
  const LATE = Math.min(2.4, AGG * (S.wave >= 39 ? Math.min(2.2, 1 + .04 * (S.wave - 38)) : 1));
  if (!(S.wp === 'build' && S.parked)) S.wt -= dt;     // the build break waits for a player who dropped (or went to bed)
  if (fight) {
    // difficulty: level of the wave (lowered while the Calm Charm works) plus a slow ramp inside the wave
    S.ct = 30 * (S.calmOn ? Math.max(0, S.D - S.cut) : S.D) + .25 * Math.min(waveDur(S.wave), waveDur(S.wave) - S.wt);
    const bossUp = S.enemies.some(e => e.boss);
    // spawning (slower once the clock is out and only the boss is left)
    // once the clock is out no more come (only a boss's escort): the wave ends when the field is clear
    S.spawnAcc += dt * .78 * Math.min(13 + .5 * S.D, 1.4 + CT / 24) * (S.wt > 0 ? 1 : bossUp ? .35 : 0) * (S.wave >= 9 ? Math.min(1.5, 1 + .025 * (S.wave - 8)) : 1);
    while (S.spawnAcc >= 1) { S.spawnAcc--; if (S.enemies.length < maxE()) squad(pickType()); }
    if (S.wave % 4 === 3 && !S.ringDone && S.wt < waveDur(S.wave) / 2) { S.ringDone = true; fx({ k: 'ban', s: 'ring' }); const rn = Math.min(38, 20 + S.D); for (const p of alive()) for (let j = 0; j < rn; j++) { const a = j * TAU / rn; S.spawnQ.push(make(S.wave < 4 ? 'walker' : 'runner', p.x + Math.cos(a) * 360, p.y + Math.sin(a) * 360)); } }
    S.qT -= dt; if (S.qT <= 0) { S.qT = Math.random() < .3 ? rnd(25, 40) : 1e9; quake(); }
    S.sgT = (S.sgT || 1e9) - dt; if (S.sgT <= 0) { S.sgT = 1e9; siege(); }
    S.chT -= dt; if (S.chT <= 0) { S.chT = Math.random() < Math.min(.6, .1 + .03 * S.D) ? rnd(20, 35) : 1e9; for (let j = S.D >= 14 ? 2 : 1; j > 0; j--) champ(); }
    if (S.wt < -100 && bossUp) S.enemies = S.enemies.filter(e => !e.boss);   // a boss nobody fights leaves eventually
    if (S.wt <= 0 && !S.enemies.some(e => e.boss) && (!S.enemies.length && !S.spawnQ.length || S.wt < -150)) startBreak();
  } else if (S.wt <= 0 || (S.players.every((p, i) => S.ready[i] || p.down) && S.ready.some(Boolean))) startWave(S.wave + 1);
  buildGrid();
  const ps = S.players, live = alive();
  // co-op bonds: guard aura, battle link
  ps.forEach(p => { p.dr = 1; });
  S.linkOn = false; let linkMul = 1, linkBase = 1;
  for (const p of ps) { p.bnMul = 1; for (const s of S.structs) if (s.k === 'banner' && (s.x - p.x) ** 2 + (s.y - p.y) ** 2 < 170 * 170) p.bnMul = Math.max(p.bnMul, 1.05 + .1 * Math.min(s.lv, 6) + .03 * Math.max(0, s.lv - 6)); }
  if (live.length === 2) {
    const [a, b] = live, d = Math.hypot(a.x - b.x, a.y - b.y);
    for (const [o, q] of [[a, b], [b, a]]) { const g = o.sk.guard || 0; if (g && d < guardOf(g).r) { const G = guardOf(g); q.dr = 1 - G.dr; q.hp = Math.min(q.st.mh, q.hp + G.regen * dt); } }
    const L = Math.max(a.sk.link || 0, b.sk.link || 0);
    if (L && d < linkOf(L).r) { S.linkOn = true; linkMul = 1 + linkOf(L).buff; }
  }
  linkBase = linkMul;
  {
  }
  // players
  for (const p of ps) {
    p.hurtT = Math.max(0, p.hurtT - dt); p.dc = Math.max(0, (p.dc || 0) - dt); p.wc = Math.max(0, (p.wc || 0) - dt);
    if (p.down) continue;
    linkMul = linkBase * (p.bnMul || 1) * (1 + .1 * ((p.xs && p.xs.xdmg) || 0));
    { const mate = ps.find(q => q !== p); p.avOn = !!(p.sk.avenge && mate && mate.down); }
    if (p.i === 0) { const v = input(), sp = p.st.spd * (p.avOn ? 1 + avengeOf(p.sk.avenge).spd : 1); p.moving = !!(v.x || v.y); p.x += v.x * sp * dt; p.y += v.y * sp * dt; if (p.dT > 0) { const s = Math.min(dt, p.dT); p.x += p.dvx * s; p.y += p.dvy * s; p.dT -= s; } }
    else if (p.net) { const dx = p.net.x - p.x, dy = p.net.y - p.y, d = Math.hypot(dx, dy), m = p.st.spd * dt * 1.6 + 8 + (p.dashT > S.t ? DASH_V * 1.3 * dt : 0); if (d > 600) { p.x = p.net.x; p.y = p.net.y; } else if (d > 0) { const k = Math.min(1, m / d); p.x += dx * k; p.y += dy * k; } }
    // gun
    const lv0 = k => p.sk[k] || 0, avg = p.avOn ? 1 + avengeOf(lv0('avenge')).dmg : 1;
    p.fcd -= dt;
    if (p.fcd <= 0) {
      let tg = nearest(p.x, p.y, 470);
      // every third volley goes to a boss in range
      p.vc = (p.vc || 0) + 1;
      if (tg && !tg.boss && p.vc % 3 === 0) for (const e of S.enemies) if ((e.boss || e.ch) && e.hp > 0 && (e.x - p.x) ** 2 + (e.y - p.y) ** 2 < 420 * 420) { tg = e; break; }
      if (tg) {
        p.fcd = 1 / (p.st.rate * linkMul); p.a = Math.atan2(tg.y - p.y, tg.x - p.x);
        const n = p.st.shots;
        for (let i = 0; i < n; i++) {
          const a = p.a + (i - (n - 1) / 2) * .13, crit = Math.random() < p.st.crit;
          S.bullets.push({ x: p.x + Math.cos(a) * 16, y: p.y + Math.sin(a) * 16, vx: Math.cos(a) * 560, vy: Math.sin(a) * 560, dmg: p.st.dmg * linkMul * avg * (crit ? 2 : 1), crit, pierce: p.st.pierce, bounce: p.st.bounce, life: .95, hit: new Set(), o: p.i, ex: lv0('blast'), fz: lv0('icy'), xe: lv0('exec'), mk: p.sk.mark || 0 });
        }
      } else p.fcd = .1;
    }
    const lv = k => p.sk[k] || 0;
    // storm drone (shock)
    if (lv('drone')) {
      p.dcd -= dt;
      if (p.dcd <= 0) {
        const d = droneOf(lv('drone')), ox = p.x + Math.cos(T * 2 + p.i) * 26, oy = p.y - 30 + Math.sin(T * 3) * 4;
        const cands = []; near(p.x, p.y, 320, e => { cands.push(e); });
        if (cands.length) {
          let tg = cands[Math.floor(Math.random() * cands.length)], fxx = ox, fy = oy; const hitSet = new Set();
          for (let c = 0; c <= d.chain && tg; c++) {
            fx({ k: 'z', x1: r1(fxx), y1: r1(fy), x2: r1(tg.x), y2: r1(tg.y) }); hurt(tg, d.dmg * linkMul, false, p.i); applyEl(tg, 's', p.i); hitSet.add(tg.id);
            fxx = tg.x; fy = tg.y; tg = nearest(fxx, fy, 160, hitSet);
          }
          p.dcd = d.cd;
        } else p.dcd = .2;
      }
    }
    // orbit saws
    if (lv('orbit')) {
      const o = orbitOf(lv('orbit'));
      for (let i = 0; i < o.n; i++) {
        const a = T * 3.2 + i * TAU / o.n, bx = p.x + Math.cos(a) * 74, by = p.y + Math.sin(a) * 74;
        near(bx, by, 40, e => { if (e.sawT > T) return; const rr = e.r + 13; if ((e.x - bx) ** 2 + (e.y - by) ** 2 < rr * rr) { hurt(e, o.dmg * linkMul, false, p.i); e.sawT = T + .4; } });
      }
    }
    // frost nova (chill)
    if (lv('nova')) {
      p.ncd -= dt;
      if (p.ncd <= 0) {
        const v = novaOf(lv('nova')); p.ncd = v.cd; fx({ k: 'v', x: r1(p.x), y: r1(p.y), r: v.r });
        near(p.x, p.y, v.r, e => { if ((e.x - p.x) ** 2 + (e.y - p.y) ** 2 < (v.r + e.r) ** 2) { hurt(e, v.dmg * linkMul, false, p.i); applyEl(e, 'c', p.i); } });
      }
    }
    // bombs (burn)
    if (lv('bomb')) {
      p.bcd -= dt;
      if (p.bcd <= 0) {
        const b = bombOf(lv('bomb')), cands = []; near(p.x, p.y, 330, e => { cands.push(e); });
        if (cands.length) { const tg = cands[Math.floor(Math.random() * cands.length)]; S.bombs.push({ x0: p.x, y0: p.y, x1: tg.x, y1: tg.y, t: 0, dur: .55, r: b.r, dmg: b.dmg * linkMul, burn: b.burn, o: p.i }); p.bcd = b.cd; }
        else p.bcd = .3;
      }
    }
    // fire trail
    if (lv('trail') && p.moving) {
      p.trT -= dt;
      if (p.trT <= 0) { p.trT = .14; const t = trailOf(lv('trail')); S.patches.push({ x: p.x, y: p.y + 8, until: T + t.life, burn: t.burn, o: p.i }); }
    }
    // laser lance
    if (lv('laser')) {
      p.lcd -= dt;
      if (p.lcd <= 0) {
        const l = laserOf(lv('laser')), tg = nearest(p.x, p.y, 460);
        if (tg) { const a = Math.atan2(tg.y - p.y, tg.x - p.x), x2 = p.x + Math.cos(a) * 520, y2 = p.y + Math.sin(a) * 520; fx({ k: 'l', x1: r1(p.x), y1: r1(p.y), x2: r1(x2), y2: r1(y2), w: l.w, i: p.i }); inSeg(p.x, p.y, x2, y2, l.w / 2, e => hurt(e, l.dmg * linkMul, false, p.i)); p.lcd = l.cd; }
        else p.lcd = .3;
      }
    }
    // chain lightning (shock)
    if (lv('chain')) {
      p.chT = (p.chT || 0) - dt;
      if (p.chT <= 0) {
        const c = chainOf(lv('chain')); let tg = nearest(p.x, p.y, 300);
        if (tg) { p.chT = c.cd; let fx0 = p.x, fy0 = p.y - 10; const hs = new Set(); for (let h = 0; h < c.hops && tg; h++) { fx({ k: 'z', x1: r1(fx0), y1: r1(fy0), x2: r1(tg.x), y2: r1(tg.y) }); hurt(tg, c.dmg * linkMul * avg, false, p.i); applyEl(tg, 's', p.i); hs.add(tg.id); fx0 = tg.x; fy0 = tg.y; tg = nearest(fx0, fy0, 170, hs); } }
        else p.chT = .3;
      }
    }
    // meteor (burn): falls from the sky after a warning ring
    if (lv('meteor')) {
      p.meT = (p.meT || 0) - dt;
      if (p.meT <= 0) {
        const m = meteorOf(lv('meteor')), cands = []; near(p.x, p.y, 420, e => { cands.push(e); });
        if (cands.length) { const tg = cands[Math.floor(Math.random() * cands.length)]; p.meT = m.cd; fx({ k: 'w', x: r1(tg.x), y: r1(tg.y), r: m.r, d: .8 }); S.bombs.push({ x0: tg.x + 40, y0: tg.y - 420, x1: tg.x, y1: tg.y, t: 0, dur: .8, r: m.r, dmg: m.dmg * linkMul * avg, burn: m.burn, o: p.i }); }
        else p.meT = .4;
      }
    }
    // blizzard aura (chill)
    if (lv('frosty')) {
      const f = frostyOf(lv('frosty')); p.fzT = (p.fzT || 0) - dt;
      if (p.fzT <= 0) { p.fzT = .5; near(p.x, p.y, f.r + 30, e => { if ((e.x - p.x) ** 2 + (e.y - p.y) ** 2 < (f.r + e.r) ** 2) { hurt(e, f.dps * .5 * linkMul * avg, false, p.i); applyEl(e, 'c', p.i); } }); }
    }
    // regeneration, energy shield
    if (lv('regen')) healP(p, regenOf(lv('regen')).hps * dt);
    if (p.xs && p.xs.xreg) healP(p, 1.5 * p.xs.xreg * dt);
    if (lv('shield') && !p.shOn) { p.shT = (p.shT || 0) - dt; if (p.shT <= 0) p.shOn = true; }
    // sentry turret
    if (lv('turret')) {
      p.tcd -= dt;
      if (p.tcd <= 0) {
        const t = turretOf(lv('turret')); p.tcd = t.cd;
        const mine = S.turrets.filter(u => u.o === p.i); if (mine.length >= t.max) S.turrets.splice(S.turrets.indexOf(mine[0]), 1);
        S.turrets.push({ x: p.x, y: p.y, o: p.i, until: T + t.life, cd: .3, a: 0 }); fx({ k: 'tu', x: r1(p.x), y: r1(p.y) });
      }
    }
  }
  linkMul = linkBase;
  // lightning tether (between the two heroes)
  if (live.length === 2) {
    const [a, b] = live, d = Math.hypot(a.x - b.x, a.y - b.y);
    for (const o of [a, b]) {
      const n = o.sk.tether || 0; if (!n) continue; const t = tetherOf(n);
      o.teT -= dt; if (d > t.len || o.teT > 0) continue; o.teT = .2;
      inSeg(a.x, a.y, b.x, b.y, 9, e => { hurt(e, t.dmg * linkMul, false, o.i); applyEl(e, 's', o.i); });
    }
  }
  // turrets
  for (const u of S.turrets) {
    const p = S.players[u.o]; u.cd -= dt; if (!p || u.cd > 0) continue;
    const t = turretOf(p.sk.turret || 1), tg = nearest(u.x, u.y, 330);
    if (tg) { u.cd = t.fire; u.a = Math.atan2(tg.y - u.y, tg.x - u.x); S.bullets.push({ x: u.x + Math.cos(u.a) * 14, y: u.y - 10 + Math.sin(u.a) * 14, vx: Math.cos(u.a) * 520, vy: Math.sin(u.a) * 520, dmg: t.dmg * linkMul * (1 + .1 * (((S.players[u.o] || {}).xs || {}).xdmg || 0)), crit: false, pierce: 0, bounce: 0, life: .8, hit: new Set(), o: u.o, mk: 0, sm: 1 }); }
    else u.cd = .2;
  }
  S.turrets = S.turrets.filter(u => u.until > T && S.players[u.o]);
  stepUnits(dt);
  // fire patches
  S.ptk -= dt;
  if (S.ptk <= 0) { S.ptk = .25; for (const f of S.patches) near(f.x, f.y, 50, e => { const rr = 22 + e.r; if ((e.x - f.x) ** 2 + (e.y - f.y) ** 2 < rr * rr) applyEl(e, 'b', f.o, f.burn); }); }
  S.patches = S.patches.filter(f => f.until > T); if (S.patches.length > 120) S.patches.splice(0, S.patches.length - 120);
  // bombs in flight
  for (const b of S.bombs) {
    b.t += dt;
    if (b.t >= b.dur && !b.done) {
      b.done = true; fx({ k: 'b', x: r1(b.x1), y: r1(b.y1), r: b.r });
      near(b.x1, b.y1, b.r + 30, e => { if ((e.x - b.x1) ** 2 + (e.y - b.y1) ** 2 < (b.r + e.r) ** 2) { hurt(e, b.dmg, false, b.o); if (!b.nb) applyEl(e, 'b', b.o, b.burn); } });
    }
  }
  S.bombs = S.bombs.filter(b => !b.done);
  // buildings (strength grows with the wave, the building's level and the Engineer bonus)
  const wv = S.D * .8;
  for (const s of S.structs) {
    const own = S.players[s.o];
    s.cd -= dt * (1 + .12 * (own && own.it.rate || 0)); s.fl = Math.max(0, s.fl - dt);
    const bd = LVLM[s.lv] * (own && HERO[own.hero].bDmg || 1) * (1 + .1 * (own && own.xs && own.xs.xbld || 0));
    if (!fight && s.k !== 'heal') continue;
    if (s.k === 'tower' && s.cd <= 0) { const tg = nearest(s.x, s.y, 330); if (tg) { s.cd = .5 / (1 + .25 * (s.lv - 1)); s.a = Math.atan2(tg.y - s.y + 26, tg.x - s.x); S.bullets.push({ x: s.x, y: s.y - 26, vx: Math.cos(s.a) * 560, vy: Math.sin(s.a) * 560, dmg: (12 + 3 * wv) * bd, crit: false, pierce: s.lv, bounce: 0, life: .7, hit: new Set(), o: s.o, mk: 0, sm: 1 }); } else s.cd = .2; }
    else if (s.k === 'trap' && s.cd <= 0) { let n = 0; near(s.x, s.y, s.r + 30, e => { if ((e.x - s.x) ** 2 + (e.y - s.y) ** 2 < (s.r + e.r) ** 2) { if (n++ < 4) { fx({ k: 'z', x1: r1(s.x), y1: r1(s.y), x2: r1(e.x), y2: r1(e.y) }); hurt(e, bd * (20 + 6 * wv), false, s.o); applyEl(e, 's', s.o); } } }); if (n) { s.cd = .7; s.uses = Math.max(0, s.uses - 1); } else s.cd = .1; if (!s.uses) s.cd = 1e9; }
    else if (s.k === 'frost' && s.cd <= 0) { const R = 120 + 20 * (Math.min(s.lv, 8) - 1); s.cd = 2; fx({ k: 'v', x: r1(s.x), y: r1(s.y), r: R }); near(s.x, s.y, R + 10, e => { if ((e.x - s.x) ** 2 + (e.y - s.y) ** 2 < (R + e.r) ** 2) { hurt(e, bd * (6 + 2 * wv), false, s.o); applyEl(e, 'c', s.o); } }); }
    else if (s.k === 'pit' && s.cd <= 0) { const R = 38 + 6 * (s.lv - 1); s.cd = .3; near(s.x, s.y, R + 30, e => { if ((e.x - s.x) ** 2 + (e.y - s.y) ** 2 < (R + e.r) ** 2) applyEl(e, 'b', s.o, bd * (8 + 3 * wv)); }); }
    else if (s.k === 'cannon' && s.cd <= 0) { const tg = nearest(s.x, s.y, 380); if (tg) { s.cd = 1.8 / (1 + .25 * (s.lv - 1)); s.a = Math.atan2(tg.y - s.y, tg.x - s.x); S.bombs.push({ x0: s.x, y0: s.y - 20, x1: tg.x, y1: tg.y, t: 0, dur: .6, r: 60 + 8 * (s.lv - 1), dmg: bd * (30 + 9 * wv), burn: 0, o: s.o, nb: 1 }); tone(110, .12, 'square', .04, .5); } else s.cd = .3; }
    else if (s.k === 'zap' && s.cd <= 0) { let tg = nearest(s.x, s.y, 280); if (tg) { s.cd = 1.2; const hit = new Set(); let fx0 = s.x, fy0 = s.y - 28; for (let n = 0; n < 2 + s.lv && tg; n++) { hit.add(tg); fx({ k: 'z', x1: r1(fx0), y1: r1(fy0), x2: r1(tg.x), y2: r1(tg.y) }); hurt(tg, bd * (16 + 5 * wv), false, s.o); applyEl(tg, 's', s.o); fx0 = tg.x; fy0 = tg.y; let nb = null, nd = 160 * 160; near(tg.x, tg.y, 160, e => { if (hit.has(e) || e.hp <= 0) return; const d = (e.x - fx0) ** 2 + (e.y - fy0) ** 2; if (d < nd) { nd = d; nb = e; } }); tg = nb; } } else s.cd = .2; }
    else if (s.k === 'mine' && s.cd <= 0) { let trig = false; near(s.x, s.y, 50, e => { if ((e.x - s.x) ** 2 + (e.y - s.y) ** 2 < (s.r + e.r) ** 2) trig = true; }); if (trig) { s.hp = 0; fx({ k: 'b', x: r1(s.x), y: r1(s.y), r: 95, big: 1 }); near(s.x, s.y, 130, e => { if ((e.x - s.x) ** 2 + (e.y - s.y) ** 2 < (95 + e.r) ** 2) hurt(e, bd * (70 + 22 * wv), false, s.o); }); } else s.cd = .1; }
    else if (s.k === 'heal') for (const p of live) if ((p.x - s.x) ** 2 + (p.y - s.y) ** 2 < 130 * 130) p.hp = Math.min(p.st.mh, p.hp + 4 * s.lv * dt);
  }
  // Engineer: repairs buildings nearby
  for (const p of live) if (heroOf(p).repair) for (const s of S.structs) if (s.hp < s.mh && (s.x - p.x) ** 2 + (s.y - p.y) ** 2 < 150 * 150) s.hp = Math.min(s.mh, s.hp + s.mh * .04 * dt);
  for (const s of S.structs) if (s.hp <= 0) { fx({ k: 'bx', x: r1(s.x), y: r1(s.y), k2: s.k }); S.ruins = S.ruins || []; S.ruins.push({ ruin: 1, k: s.k, x: s.x, y: s.y, o: s.o, lv: s.lv || 1 }); if (S.ruins.length > 150) S.ruins.shift(); }
  S.structs = S.structs.filter(s => s.hp > 0);
  const solids = S.structs.filter(s => BLD[s.k].solid); buildSG(solids);
  // boss ground slams
  for (const s of S.slams) { s.t -= dt; if (s.t <= 0 && !s.done) { s.done = true; fx({ k: 'b', x: r1(s.x), y: r1(s.y), r: s.r, big: 1, q: s.q ? 1 : 0 }); for (const p of live) if ((p.x - s.x) ** 2 + (p.y - s.y) ** 2 < s.r * s.r) hitP(p, s.dmg * dsc); nearS(s.x, s.y, s.r + 24, b => { if ((b.x - s.x) ** 2 + (b.y - s.y) ** 2 < s.r * s.r) { if (s.q) { if (b.qn !== s.q) { b.qn = s.q; b.hp = Math.max(1, b.hp - b.mh * quakeHit()); b.fl = .1; } } else { b.hp -= s.bd || s.dmg * 4; b.fl = .1; } } });
      if (s.q) near(s.x, s.y, s.r + 60, e => { if ((e.x - s.x) ** 2 + (e.y - s.y) ** 2 < (s.r + e.r) ** 2) { hurt(e, e.mh * (e.boss ? .03 : e.ch ? .1 : .45) + 20, false, -1); if (!e.boss) e.stun = Math.max(e.stun, T + .8); } }); } }
  S.slams = S.slams.filter(s => !s.done);
  // bullets
  for (const b of S.bullets) {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0) continue;
    near(b.x, b.y, 30 + 40, e => {
      if (b.life <= 0 || b.hit.has(e.id)) return;
      const rr = e.r + 4; if ((e.x - b.x) ** 2 + (e.y - b.y) ** 2 > rr * rr) return;
      const fin = b.xe && e.hp < e.mh * .3 ? 1 + execOf(b.xe).amp : 1;
      let dm = b.dmg * fin; if (e.ty === 'shield' && e.stun <= T && b.vx * (e.fx || 0) + b.vy * (e.fy || 0) < 0) { dm *= .2; if (Math.random() < .25) fx({ k: 'clk', x: r1(b.x), y: r1(b.y) }); }
      hurt(e, dm, b.crit, b.o); b.hit.add(e.id);
      if (b.fz && Math.random() < icyOf(b.fz).ch) applyEl(e, 'c', b.o);
      if (b.ex) { const X = blastOf(b.ex), bx = e.x, by = e.y; fx({ k: 'b', x: r1(bx), y: r1(by), r: X.r }); near(bx, by, X.r + 30, o => { if (o !== e && (o.x - bx) ** 2 + (o.y - by) ** 2 < (X.r + o.r) ** 2) hurt(o, b.dmg * X.pct, false, b.o); }); }
      if (b.mk) { e.mk = T + 4; e.mko = b.o; e.mkp = markOf(b.mk).amp; }
      if (b.pierce > 0) { b.pierce--; return; }
      if (b.bounce > 0) { const nx = nearest(b.x, b.y, 260, b.hit); if (nx) { b.bounce--; const a = Math.atan2(nx.y - b.y, nx.x - b.x); b.vx = Math.cos(a) * 560; b.vy = Math.sin(a) * 560; b.life = .6; return false; } }
      b.life = 0; return false;
    });
  }
  S.bullets = S.bullets.filter(b => b.life > 0);
  // enemies
  const twinsUp = { twinA: S.enemies.some(o => o.ty === 'twinA' && o.hp > 0), twinB: S.enemies.some(o => o.ty === 'twinB' && o.hp > 0) };
  for (const e of S.enemies) {
    if (e.hp <= 0) continue;
    e.fl = Math.max(0, e.fl - dt);
    // burning
    if (e.st.b > T) { e.btk -= dt; if (e.btk <= 0) { e.btk = .5; hurt(e, e.bd * .5, false, e.so.b); if (e.hp <= 0) continue; } } else e.bd = 0;
    let tg = null, bd = 1e12; for (const p of live) { const d = (p.x - e.x) ** 2 + (p.y - e.y) ** 2; if (d < bd) { bd = d; tg = p; } }
    if (!tg) continue;
    const dP = Math.sqrt(bd);
    // Spiked Walls draw the swarm: an enemy near one attacks it before the heroes (not bosses, wisps or menders)
    let wl = null;
    if (e.sg) {     // siege boss: always the nearest building of any kind
      e.wlT = (e.wlT || 0) - dt; if (e.wlT <= 0) { e.wlT = .5; e.wl = null; let bd = 1400 * 1400; nearS(e.x, e.y, 1400, b => { const q = (b.x - e.x) ** 2 + (b.y - e.y) ** 2; if (q < bd) { bd = q; e.wl = b; } }); }
      if (e.wl && e.wl.hp > 0) wl = e.wl;
    } else if (!e.boss && e.ty !== 'ghost' && e.ty !== 'healer' && e.ty !== 'sniper' && e.ty !== 'mortar' && e.ty !== 'leaper' && e.ty !== 'hornet' && e.ty !== 'shaman' && e.ty !== 'assassin' && e.ty !== 'raptor') {
      e.wlT = (e.wlT || 0) - dt;
      if (e.wlT <= 0) { e.wlT = .3 + Math.random() * .2; e.wl = null; const dem = e.ty === 'demo', sap = e.ty === 'sapper' || dem, wr = dem ? 1000 : sap ? 600 : WALL_R * Math.min(2, LATE); let wd = wr * wr; nearS(e.x, e.y, wr, b => { if ((!sap || dem) && b.k !== 'wall') return; const q = (b.x - e.x) ** 2 + (b.y - e.y) ** 2; if (q < wd) { wd = q; e.wl = b; } });
        if (dem && !e.wl) nearS(e.x, e.y, wr, b => { const q = (b.x - e.x) ** 2 + (b.y - e.y) ** 2; if (q < wd) { wd = q; e.wl = b; } });     // no walls: any building
        // a building with no wall in the way comes first
        if (!sap) { let bd = wr * wr, bb = null; nearS(e.x, e.y, wr, b => { if (b.k === 'wall') return; const q = (b.x - e.x) ** 2 + (b.y - e.y) ** 2; if (q < bd && !wallBetween(e.x, e.y, b)) { bd = q; bb = b; } }); if (bb) e.wl = bb; } }
      if (e.wl && e.wl.hp > 0) wl = e.wl;
    }
    const gx = wl ? wl.x : tg.x, gy = wl ? wl.y : tg.y, d = wl ? Math.hypot(gx - e.x, gy - e.y) : dP;
    let ux = (gx - e.x) / (d || 1), uy = (gy - e.y) / (d || 1);
    let sp = e.spd * (e.st.c > T ? .55 : 1) * LATE * (e.hs > T ? 1.35 : 1), mx = ux, my = uy;
    e.alert = 0;
    if (e.stun > T) sp = 0;
    else switch (e.ty) {
      case 'spitter': if (d < 230) sp = 0; e.a1 -= dt; if (e.a1 <= 0 && d < 420) { e.a1 = 2.6; orb(e.x, e.y, Math.atan2(uy, ux), 190, 10 * dsc, 0, 6); } break;
      case 'bomber':
        if (e.mode === 1) { sp = 0; e.alert = 1; e.mt -= dt; if (e.mt <= 0) { e.hp = 0; S.kills++; fx({ k: 'b', x: r1(e.x), y: r1(e.y), r: 70 }); for (const p of live) if ((p.x - e.x) ** 2 + (p.y - e.y) ** 2 < 70 * 70) hitP(p, 26 * dsc); nearS(e.x, e.y, 90, b => { if ((b.x - e.x) ** 2 + (b.y - e.y) ** 2 < 90 * 90) { b.hp -= 80 * dsc; b.fl = .1; } }); near(e.x, e.y, 110, q => { if (q !== e && (q.x - e.x) ** 2 + (q.y - e.y) ** 2 < (70 + q.r) ** 2) hurt(q, 60, false, -1); }); S.gems.push({ x: e.x, y: e.y, v: e.xp }); continue; } }
        else if (d < 46) { e.mode = 1; e.mt = .7; }
        break;
      case 'demo':
        if (e.mode === 1) { sp = 0; e.alert = 1; e.mt -= dt; if (e.mt <= 0) { e.hp = 0; S.kills++; fx({ k: 'b', x: r1(e.x), y: r1(e.y), r: 85, big: 1 }); for (const p of live) if ((p.x - e.x) ** 2 + (p.y - e.y) ** 2 < 75 * 75) hitP(p, 22 * dsc); nearS(e.x, e.y, 110, b => { if ((b.x - e.x) ** 2 + (b.y - e.y) ** 2 < (60 + b.r) ** 2) { b.hp -= b.mh * (b.k === 'wall' ? .95 : .3); b.fl = .3; } }); S.gems.push({ x: e.x, y: e.y, v: e.xp }); continue; } }
        else if (d < e.r + (wl ? wl.r : 13) + 10) { e.mode = 1; e.mt = .45; }
        break;
      case 'assassin':     // blinks to just past the hero, then strikes
        e.a1 -= dt; if (e.a1 <= 0 && !wl && d < 360 && d > 70) { e.a1 = rnd(3.5, 5); fx({ k: 'b', x: r1(e.x), y: r1(e.y), r: 26 }); e.x = tg.x + ux * 34; e.y = tg.y + uy * 34; fx({ k: 'b', x: r1(e.x), y: r1(e.y), r: 26 }); }
        break;
      case 'raptor':     // crouches, then pounces in a straight line
        if (e.mode === 0) { e.a2 -= dt; if (e.a2 <= 0 && d < 240) { e.mode = 1; e.mt = .3; } }
        else if (e.mode === 1) { sp = 0; e.alert = 1; e.mt -= dt; e.lx = ux; e.ly = uy; if (e.mt <= 0) { e.mode = 2; e.mt = .38; } }
        else { sp = 560; mx = e.lx; my = e.ly; e.mt -= dt; if (e.mt <= 0) { e.mode = 0; e.a2 = rnd(1.6, 2.6); } }
        break;
      case 'hornet': { const w = Math.sin(T * 7 + e.id) * .7; mx = ux - uy * w; my = uy + ux * w; break; }
      case 'shaman':
        if (d < 220) { mx = -ux * .5; my = -uy * .5; }
        e.a1 -= dt; if (e.a1 <= 0) { e.a1 = 4; fx({ k: 'hp', x: r1(e.x), y: r1(e.y) }); near(e.x, e.y, 200, q => { if (q !== e && !q.boss) q.hs = T + 4; }); }
        break;
      case 'charger':
        if (e.mode === 0) { e.a1 -= dt; if (e.a1 <= 0 && d < 330) { e.mode = 1; e.mt = .75; } }
        else if (e.mode === 1) { sp = 0; e.alert = 1; e.mt -= dt; e.lx = ux; e.ly = uy; if (e.mt <= 0) { e.mode = 2; e.mt = .9; } }
        else { sp = 330; mx = e.lx; my = e.ly; e.mt -= dt; if (e.mt <= 0) { e.mode = 0; e.a1 = rnd(3.5, 5); } }
        break;
      case 'healer':
        if (d < 190) { mx = -ux * .6; my = -uy * .6; }
        e.a1 -= dt; if (e.a1 <= 0) { e.a1 = 3; fx({ k: 'hp', x: r1(e.x), y: r1(e.y) }); near(e.x, e.y, 170, q => { if (q !== e) q.hp = Math.min(q.mh, q.hp + q.mh * (q.boss ? .004 : .3)); }); }
        break;
      case 'ghost':
        e.a1 -= dt; if (e.a1 <= 0 && d < 600) { e.a1 = rnd(4, 5.5); const a = rnd(0, TAU); fx({ k: 'pf', x: r1(e.x), y: r1(e.y) }); e.x = tg.x + Math.cos(a) * 140; e.y = tg.y + Math.sin(a) * 140; fx({ k: 'pf', x: r1(e.x), y: r1(e.y) }); }
        break;
      case 'leaper':
        if (e.mode === 2) {     // in the air: nothing blocks it
          sp = 0; e.mt -= dt; const k = 1 - Math.max(0, e.mt) / e.jd; e.x = e.jx0 + (e.jx1 - e.jx0) * k; e.y = e.jy0 + (e.jy1 - e.jy0) * k;
          if (e.mt <= 0) { e.mode = 0; fx({ k: 'b', x: r1(e.x), y: r1(e.y), r: 36 }); }
        } else if (e.mode === 1) {     // crouching before the leap
          sp = 0; e.alert = 1; e.mt -= dt;
          if (e.mt <= 0) { const b = e.bt; if (b && b.hp > 0) { const dx = b.x - e.x, dy = b.y - e.y, dd = Math.hypot(dx, dy) || 1, m = b.r + e.r + 4; e.jx0 = e.x; e.jy0 = e.y; e.jx1 = b.x - dx / dd * m; e.jy1 = b.y - dy / dd * m; e.mode = 2; e.jd = e.mt = .7; e.jp = 1; } else e.mode = 0; }
        } else {
          e.bT = (e.bT || 0) - dt;
          if (e.bT <= 0) { e.bT = .5; e.bt = null; let bb = 650 * 650; nearS(e.x, e.y, 650, b => { if (b.k === 'wall') return; const q = (b.x - e.x) ** 2 + (b.y - e.y) ** 2; if (q < bb) { bb = q; e.bt = b; } }); }
          const b = e.bt;
          if (b && b.hp > 0) { const dx = b.x - e.x, dy = b.y - e.y, dd = Math.hypot(dx, dy) || 1; mx = dx / dd; my = dy / dd;
            if (!e.jp && dd < 300) { let wall = false; const ax = e.x + mx * 40, ay = e.y + my * 40; nearS(ax, ay, 60, q => { if (q.k === 'wall' && q.hp > 0 && (q.x - ax) ** 2 + (q.y - ay) ** 2 < (q.r + 30) ** 2) wall = true; }); if (wall) { e.mode = 1; e.mt = .45; } } }
        }
        break;
      case 'shield': e.fx = ux; e.fy = uy; break;     // the shield faces its target
      case 'sniper':
        if (e.mode === 1) { sp = 0; e.alert = 1; e.mt -= dt; if (e.mt <= 0) { e.mode = 0; e.a1 = rnd(3.5, 5); orb(e.x, e.y, e.ang, 640, 38 * dsc, 2, 6); } }
        else { if (d < 300) { mx = -ux; my = -uy; } else if (d < 430) sp = 0; e.a1 -= dt; if (e.a1 <= 0 && d < 560) { e.mode = 1; e.mt = 1.1; e.ang = Math.atan2(uy, ux); fx({ k: 'aim', x: r1(e.x), y: r1(e.y), a: +e.ang.toFixed(3), d: 1.1 }); } }
        break;
      case 'mortar':
        if (d < 320) { mx = -ux; my = -uy; } else if (d < 460) sp = 0;
        e.a1 -= dt; if (e.a1 <= 0 && d < 600) { e.a1 = rnd(3.8, 5); let tx = tg.x, ty2 = tg.y, best = 450 * 450; nearS(e.x, e.y, 450, b => { const q = (b.x - e.x) ** 2 + (b.y - e.y) ** 2; if (q < best) { best = q; tx = b.x; ty2 = b.y; } }); S.slams.push({ x: tx, y: ty2, r: 70, t: 1.5, dmg: 30, bd: 110 * (.5 + .5 * dsc) }); fx({ k: 'w', x: r1(tx), y: r1(ty2), r: 70, d: 1.5 }); }
        break;
      case 'king':
        e.a1 -= dt; if (e.a1 <= 0) { e.a1 = 5; summon(e, 'walker', 6, 70); }
        e.a2 -= dt; if (e.a2 <= 0) { e.a2 = 6; e.mt = .7; } if (e.mt > 0) { e.mt -= dt; sp *= 3.4; e.alert = 1; }
        break;
      case 'queen':
        if (d < 240) { mx = -ux * .5; my = -uy * .5; }
        e.a1 -= dt; if (e.a1 <= 0) { e.a1 = 2.2; ring(e, 14, 150, 12 * dsc, 1); }
        e.a2 -= dt; if (e.a2 <= 0) { e.a2 = 8; summon(e, 'slime', 3, 60); }
        break;
      case 'golem':
        e.a1 -= dt; if (e.a1 <= 0) { e.a1 = e.hp < e.mh / 2 ? 2.8 : 4; for (const p of live) slam(p.x, p.y, 130, 26); }
        break;
      case 'twinA': {
        const enr = !twinsUp.twinB; e.ang += dt * (enr ? 1.5 : .9);
        const gx = tg.x + Math.cos(e.ang) * 210, gy = tg.y + Math.sin(e.ang) * 210, gd = Math.hypot(gx - e.x, gy - e.y) || 1; mx = (gx - e.x) / gd; my = (gy - e.y) / gd; sp *= 1.8;
        e.a1 -= dt; if (e.a1 <= 0) { e.a1 = enr ? .9 : 1.6; const a = Math.atan2(uy, ux); for (const s of [-.2, 0, .2]) orb(e.x, e.y, a + s, 220, 12 * dsc, 2); }
        break; }
      case 'twinB': {
        const enr = !twinsUp.twinA; if (enr) sp *= 1.4;
        e.a2 -= dt; if (e.a2 <= 0) { e.a2 = enr ? 1.8 : 3; e.mt = .6; } if (e.mt > 0) { e.mt -= dt; sp *= 3.6; e.alert = 1; }
        break; }
      case 'titan': {
        e.a1 -= dt;
        if (e.a1 <= 0) {
          e.a1 = e.hp < e.mh / 2 ? 1.8 : 2.6; e.mode = (e.mode + 1) % 4;
          if (e.mode === 0) ring(e, 20, 160, 14 * dsc, 1);
          else if (e.mode === 1) for (const p of live) slam(p.x, p.y, 120, 26);
          else if (e.mode === 2) summon(e, 'runner', 8, 80);
          else e.mt = .9;
        }
        if (e.mt > 0) { e.mt -= dt; sp *= 3.5; e.alert = 1; }
        break; }
    }
    if (e.sg && e.stun <= T) { e.cT -= dt; if (e.cT <= 0) {
      if (e.sg === 1) { e.cT = 3.5; e.rT = T + .8; e.hitR = 0; e.alert = 1; }     // Ram: charges
      else if (e.sg === 2) { e.cT = 2; nearS(e.x, e.y, 130, b => { b.hp -= b.mh * .07; b.fl = .2; }); fx({ k: 'b', x: r1(e.x), y: r1(e.y), r: 130 }); }     // Burner: scorches everything near
      else { e.cT = 4; nearS(e.x, e.y, 170, b => { b.hp -= b.mh * .14; b.fl = .2; }); fx({ k: 'b', x: r1(e.x), y: r1(e.y), r: 170 }); }     // Stomper: shakes the ground
    } if (e.rT > T) sp *= 3.2; }
    if (e.ch && !e.sg && e.stun <= T) { e.cT -= dt; if (e.cT <= 0) { if (e.ch === 2) { e.cT = 3; ring(e, 12, 150, 10 * dsc, 0); } else if (e.ch === 3) { e.cT = 4.5; summon(e, 'runner', 4, e.r + 20); } else e.cT = 9; } }
    e.x += mx * sp * dt; e.y += my * sp * dt; if (Math.abs(mx) > .05) e.dir = mx < 0 ? -1 : 1;
    // keep a little apart from neighbours
    near(e.x, e.y, e.r * 2, o => { if (o === e) return; const dx = e.x - o.x, dy = e.y - o.y, dd = dx * dx + dy * dy, m = e.r + o.r; if (dd > 0 && dd < m * m) { const k = (m - Math.sqrt(dd)) / Math.sqrt(dd) * (e.boss ? .05 : .25); e.x += dx * k; e.y += dy * k; } });
    // solid buildings block the way; enemies chew through them
    const air = e.ty === 'leaper' && e.mode === 2;
    if (!air) nearS(e.x, e.y, e.r + 24, b => { const dx = e.x - b.x, dy = e.y - b.y, m = e.r + b.r; if (dx * dx + dy * dy < m * m) { const dd = Math.sqrt(dx * dx + dy * dy) || 1; e.x = b.x + dx / dd * m; e.y = b.y + dy / dd * m; if (e.sg === 1 && e.rT > T && !e.hitR) { e.hitR = 1; b.hp -= b.mh * .22; b.fl = .3; fx({ k: 'b', x: r1(b.x), y: r1(b.y), r: 60 }); } if (e.stun <= T) { b.hp -= e.dmg * dt * (.5 + .5 * dsc) * (e.boss ? 2.5 : e.ch ? 2 : e.ty === 'sapper' ? 5 : e.ty === 'leaper' ? 3 : .6) * LATE * (e.sg ? 3 : 1); b.fl = .1; } if (b.k === 'wall') { e.thT = (e.thT || 0) - dt; if (e.thT <= 0) { e.thT = .5; const own = S.players[b.o]; hurt(e, .5 * (6 + 3 * wv) * LVLM[b.lv] * (own && HERO[own.hero].bDmg || 1), false, b.o); } } } });
    // touching a hero hurts
    if (e.stun <= T && !air) for (const p of live) { const m = e.r + 13; if ((p.x - e.x) ** 2 + (p.y - e.y) ** 2 < m * m) { hitP(p, e.dmg * dsc * dt); if (p.sk.thorns) hurt(e, thornsOf(p.sk.thorns).dps * dt, false, p.i); } }
    if (e.stun <= T && S.units && S.units.length) for (const u of S.units) { if (u.dn || !S.players[u.o]) continue; const m = e.r + 11; if ((u.x - e.x) ** 2 + (u.y - e.y) ** 2 < m * m) { u.hp -= e.dmg * dsc * dt; u.fl = .1; } }
    // drop far stragglers; new ones spawn nearer
    if (dP > 1100 && !e.boss && !e.sg) e.hp = -1;
    // a boss left far behind catches up
    if (e.boss && dP > 760) { fx({ k: 'pf', x: r1(e.x), y: r1(e.y) }); const a = Math.atan2(e.y - tg.y, e.x - tg.x); e.x = tg.x + Math.cos(a) * 380; e.y = tg.y + Math.sin(a) * 380; fx({ k: 'pf', x: r1(e.x), y: r1(e.y) }); }
  }
  S.enemies = S.enemies.filter(e => e.hp > 0);
  for (const e of S.spawnQ) if (S.enemies.length < maxE() + 40) S.enemies.push(e);
  S.spawnQ = [];
  // enemy shots
  for (const b of S.eb) {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    nearS(b.x, b.y, b.r + 24, w => { if (b.life > 0 && (w.x - b.x) ** 2 + (w.y - b.y) ** 2 < (w.r + b.r) ** 2) { w.hp -= b.dmg; w.fl = .1; b.life = 0; } });
    if (b.life <= 0) continue;
    for (const p of live) if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 < (12 + b.r) ** 2) { hitP(p, b.dmg); b.life = 0; }
  }
  S.eb = S.eb.filter(b => b.life > 0);
  // gems
  for (const g of S.gems) {
    let tg = null, bd = 1e12;
    for (const p of live) { const d = (p.x - g.x) ** 2 + (p.y - g.y) ** 2; if (d < bd) { bd = d; tg = p; } }
    if (!tg) continue;
    const d = Math.sqrt(bd);
    if (g.pull || d < tg.st.mag) { g.pull = 1; const s = 420 + (g.sp = (g.sp || 0) + dt * 600); g.x += (tg.x - g.x) / (d || 1) * s * dt; g.y += (tg.y - g.y) / (d || 1) * s * dt; }
    else { const s = 50 + Math.min(260, d * .3); g.x += (tg.x - g.x) / (d || 1) * s * dt; g.y += (tg.y - g.y) / (d || 1) * s * dt; }   // slow drift so gems left behind still come back
    if (d < 16) {
      g.got = 1;
      if (g.heal) { healP(tg, 30); fx({ k: 'hl', i: tg.i }); }
      else if (g.coin) { tg.gold += Math.round(g.v * (1 + (tg.sk.greed ? greedOf(tg.sk.greed).gold : 0))); if (tg.sk.share) { const m = S.players.find(q => q !== tg); if (m) m.gold += Math.max(1, Math.round(g.v * shareOf(tg.sk.share).pct)); } fx({ k: 'cn', i: tg.i }); }
      else { S.xp += g.v * (1 + (tg.sk.greed ? greedOf(tg.sk.greed).xp : 0)); while (S.xp >= S.need) { S.xp -= S.need; S.lvl++; S.need = need(S.lvl); S.pending++; } }
    }
  }
  S.gems = S.gems.filter(g => !g.got);
  if (S.gems.length > 180) { const g = S.gems.filter(x => !x.heal && !x.coin).slice(0, 40); if (g.length > 1) { const v = g.reduce((s, x) => s + x.v, 0), set = new Set(g); S.gems = S.gems.filter(x => !set.has(x)); S.gems.push({ x: g[0].x, y: g[0].y, v, big: 1 }); } }
  // hero passives: Medic regeneration and aura
  for (const p of live) { const H = heroOf(p); if (H.regen) p.hp = Math.min(p.st.mh, p.hp + H.regen * dt); if (H.aura) for (const q of live) if (q !== p && (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < 220 * 220) q.hp = Math.min(q.st.mh, q.hp + H.aura * dt); }
  // downs and revives
  for (const p of ps) {
    if (!p.down && p.hp <= 0) { p.hp = 0; p.down = true; p.rv = 0; fx({ k: 'dn', i: p.i }); }
    if (p.down && coop()) {
      const mate = ps.find(q => q !== p && !q.down);
      if (mate && (mate.x - p.x) ** 2 + (mate.y - p.y) ** 2 < 60 * 60) {
        const M = mate.sk.medic ? medicOf(mate.sk.medic) : null;
        p.rv += dt / 3 * (M ? M.speed : 1) * (heroOf(mate).revive || 1);
        if (p.rv >= 1) {
          p.down = false; p.hp = p.st.mh * Math.max(M ? M.hp : .5, heroOf(mate).revive ? .7 : 0); p.rv = 0; fx({ k: 'rv', i: p.i });
          if (M) { fx({ k: 'v', x: r1(p.x), y: r1(p.y), r: 170, g: 1 }); mate.hp = Math.min(mate.st.mh, mate.hp + 20); near(p.x, p.y, 180, e => { const dd = Math.hypot(e.x - p.x, e.y - p.y) || 1; if (dd < 170 + e.r) { if (!e.boss) { e.x += (e.x - p.x) / dd * 90; e.y += (e.y - p.y) / dd * 90; } hurt(e, M.pulse, false, mate.i); } }); }
        }
      } else p.rv = Math.max(0, p.rv - dt / 6);
    }
  }
  if (!alive().length) return endGame('lose');
  if (S.pending > 0) startPick();
}
function endGame(res) {
  S.phase = 'over'; S.res = res; if (role === 'host' || role === 'solo') slotMark(S.rid, res);
  try { const b = +localStorage.getItem('sd-best') || 0; S.best = Math.max(b, S.wave + 1); localStorage.setItem('sd-best', S.best); } catch (e) {}
  if (res === 'win') { S.enemies.forEach(e => fx({ k: 'd', x: r1(e.x), y: r1(e.y), t: tyI(e) })); S.enemies = []; S.eb = []; }
  fx({ k: 'end' });
}
function startWave(n) {
  // the level only rises on waves without the Calm Charm, so after it wears off the swarm picks up where it was
  if (S.calm > 0) { S.calm--; S.calmOn = true; } else { S.calmOn = false; S.cut = 0; if (n > 0) S.D++; }
  S.wave = n; S.wp = 'fight'; S.wt = waveDur(n); S.ready = []; S.ringDone = false;
  S.qT = n >= 2 && Math.random() < Math.min(.75, .35 + .03 * S.D) ? rnd(12, waveDur(n) - 10) : 1e9;    // earthquake this wave?
  // siege: a few wall-breaker bosses rush the base (sometimes from wave 15, every 5th wave from wave 40)
  S.sgT = n >= 14 && ((n + 1) % 5 === 0 && n >= 39 || Math.random() < Math.min(.45, .1 + .008 * S.D)) ? rnd(15, waveDur(n) - 15) : 1e9;
  S.chT = n >= 3 && Math.random() < Math.min(.85, .4 + .03 * S.D) ? rnd(15, waveDur(n) - 8) : 1e9;    // a Dread this wave?
  S.ct = 30 * (S.calmOn ? Math.max(0, S.D - S.cut) : S.D);
  fx({ k: 'ban', s: 'wave', n: n + 1 });
  const B = waveBoss(n); if (B) { S.bossMul = (1 + Math.floor((n - 2) / 15) * .6) * (1 + .06 * (S.ct / 30)); B.forEach(ty => spawn(ty, 480)); fx({ k: 'ban', s: 'boss', n: bossKey(B[0]) }); }
}
function startBreak() {
  S.wp = 'build'; S.wt = BREAK_T; S.ready = []; S.xt = 0; S.bk = 0;
  for (const s of S.structs) if (s.k === 'gold' && S.players[s.o]) { const g = Math.round((8 + 2 * S.D) * s.lv); for (const q of S.players) q.gold += g; fx({ k: 'gm', x: r1(s.x), y: r1(s.y), n: g }); }
  // the swarm pulls back: leftover enemies leave (no XP), shots vanish
  S.enemies.forEach(e => { if (!e.boss) fx({ k: 'd', x: r1(e.x), y: r1(e.y), t: tyI(e) }); }); S.enemies = []; S.eb = []; S.slams = []; S.spawnQ = [];
  const bonus = 25 + 6 * (S.wave + 1);
  for (const p of S.players) {
    const it = p.it || (p.it = {}); let wage = (it.merc || 0) * (4 + S.D) + (it.work || 0) * (2 + (S.D >> 1)), left = 0;
    while (wage > p.gold + bonus && (it.merc || it.work)) { if (it.merc) { it.merc--; wage -= 4 + S.D; } else { it.work--; wage -= 2 + (S.D >> 1); } left++; }
    if (wage > 0 || left) { p.gold -= wage; fx({ k: 'wage', i: p.i, n: wage, l: left }); }
    syncUnits(p); for (const u of S.units) if (u.o === p.i) { u.dn = 0; u.hp = u.mh; u.x = p.x + rnd(-40, 40); u.y = p.y + rnd(-40, 40); }
  }
  for (const p of S.players) { p.gold += bonus; if (p.down) { p.down = false; p.rv = 0; p.hp = p.st.mh * .4; fx({ k: 'rv', i: p.i }); } else p.hp = Math.min(p.st.mh, p.hp + p.st.mh * .3); }
  for (const s of S.structs) { scaleBld(s); s.hp = s.mh; if (s.k === 'trap') { s.uses = BLD.trap.uses * s.lv; s.cd = 0; } }
  fx({ k: 'ban', s: 'build', n: bonus });
}
const shopCtx = (p) => ({ D: S.D, lv: S.lvl, xt: S.xt, bk: S.bk, cm: S.calm, dm: S.dm || 0, it: p.it, rr: p.rerolls });
function buy(i, k) {
  const p = S.players[i]; if (!p || !ITEMS[k] || p.down || S.phase !== 'play' || S.wp !== 'build') return;
  const inf = itemInfo(k, shopCtx(p)); if (!inf.ok || p.gold < inf.cost) return;
  if (CHARMS[k]) return buyCalm(i, k);
  p.gold -= inf.cost;
  if (k === 'time') { S.wt += 15; S.xt++; }
  else if (k === 'book') { S.bk = 1; S.pending++; }
  else if (k === 'die') p.rerolls++;
  else if (k === 'hard') S.dm = (S.dm || 0) + 1;
  else if (k === 'easy') S.dm = (S.dm || 0) - 1;
  else { p.it[k] = (p.it[k] || 0) + 1; p.st = statsOf(p.sk, p.hero, p.it, p.xs); if (k === 'heart') p.hp += 30; if (k === 'fort') S.structs.forEach(s => { if (s.o === i) scaleBld(s); }); if (k === 'merc' || k === 'work') syncUnits(p); }
  fx({ k: 'buy', i, n: k });
}
function buyCalm(i, k = 'calm') {
  const p = S.players[i], C = CHARMS[k], c = calmCost(S.D, k); if (!p || !C || S.phase !== 'play' || S.wp !== 'build' || S.calm + C.w > CALM_MAX || p.gold < c) return;
  p.gold -= c; S.calm += C.w; S.cut = Math.max(S.cut, C.cut); fx({ k: 'calm', i });
}
function scaleBld(s) { const own = S.players[s.o], f = s.hp / (s.mh || 1); s.mh = (BLD[s.k].hp || 1) * (1 + .25 * S.D) * LVLM[s.lv] * (own && HERO[own.hero].bHp || 1) * (1 + .25 * (own && own.it.fort || 0)); s.hp = s.mh * f; }
// the building of this kind that you would upgrade by pressing its button
// the building of yours you stand on (any kind), for selling
const ownAt = (structs, i, x, y) => { let best = null, bd = 30 * 30; for (const s of structs) if (s.o === i) { const d = (s.x - x) ** 2 + (s.y - y + 6) ** 2; if (d < bd) { bd = d; best = s; } } return best; };
// gold back for a building: 60% of what was paid (placing it plus its upgrades)
// putting a fallen building back: at its old level for half of what that level cost, or at level 1 if that is too much now
function ruinCost(r, hk, g) { const lv = Math.min(r.lv || 1, maxLv(r.k)); let t = bCost(r.k, hk); for (let l = 1; l < lv; l++) t += upCost(r.k, hk, l); t = Math.round(t * .5); return lv > 1 && g - t >= 20 ? [t, lv] : [bCost(r.k, hk), 1]; }
const refundOf = (s, hk) => { let t = bCost(s.k, hk); for (let l = 1; l < s.lv; l++) t += upCost(s.k, hk, l); return Math.floor(.6 * t); };   // 60% of placing + every upgrade
function sell(i) {
  const p = S.players[i]; if (!p || p.down || S.phase !== 'play' || S.paused) return;
  const s = ownAt(S.structs, i, p.x, p.y); if (!s) return;
  p.gold += refundOf(s, p.hero); S.structs.splice(S.structs.indexOf(s), 1);
  fx({ k: 'bx', x: r1(s.x), y: r1(s.y), k2: s.k }); fx({ k: 'gm', x: r1(s.x), y: r1(s.y), n: refundOf(s, p.hero) });
}
// the building of this kind you stand on: yours first, else your partner's (you may upgrade theirs with your gold)
const upTarget = (structs, i, x, y, k) => { let best = null, bd = 30 * 30, bo = 0; for (const s of structs) if (s.k === k) { const d = (s.x - x) ** 2 + (s.y - y) ** 2, o = s.o === i ? 1 : 0; if (d < 30 * 30 && (o > bo || o === bo && d < bd)) { bd = d; bo = o; best = s; } } return best; };
// every building of yours below max, cheapest upgrade first
const upList = (structs, i, hk) => structs.filter(s => s.o === i && s.lv < maxLv(s.k)).map(s => ({ s, c: upCost(s.k, hk, s.lv) })).sort((a, b) => a.c - b.c);
function upAll(i) {
  const p = S.players[i]; if (!p || p.down || S.phase !== 'play' || S.paused) return; let n = 0;
  for (const { s, c } of upList(S.structs, i, p.hero)) { if (p.gold < c) break; p.gold -= c; s.lv++; scaleBld(s); s.hp = s.mh; if (s.k === 'trap') s.uses = BLD.trap.uses * s.lv; fx({ k: 'up', x: r1(s.x), y: r1(s.y), i, q: n++ ? 1 : 0 }); }
}
function build(i, k) {
  const p = S.players[i], B = BLD[k]; if (!p || !B || p.down || S.phase !== 'play' || S.paused) return;
  const up = upTarget(S.structs, i, p.x, p.y, k), cost = up ? upCost(k, p.hero, up.lv) : bCost(k, p.hero);
  if (up && up.lv >= maxLv(k)) return;
  if (!up && S.structs.filter(s => s.o === i).length >= bldCap(S.wave, p.it)) return;
  if (p.gold < cost) return;
  p.gold -= cost;
  if (up) { up.lv++; up.hp = up.mh; scaleBld(up); up.hp = up.mh; if (k === 'trap') up.uses = B.uses * up.lv; fx({ k: 'up', x: r1(up.x), y: r1(up.y), i }); return; }
  const s = { id: SID++, k, lv: 1, x: p.x, y: p.y + 6, o: i, hp: 1, mh: 1, r: B.r, cd: .3, uses: B.uses || 0, a: 0, fl: 0 };
  scaleBld(s); s.hp = s.mh; S.structs.push(s);
  fx({ k: 'bd', x: r1(p.x), y: r1(p.y + 6), i });
}
// The two players never see the same card in one level-up, and skills the partner already has come up
// less often, so the two of you grow in different directions.
function rollOffers(p) {
  const mate = S.players.find(q => q !== p), taken = new Set(mate && !mate.picked && mate.offers || []);
  const pool = KEYS.filter(k => (p.sk[k] || 0) < SK[k].max && (!SK[k].co || coop()) && !taken.has(k));
  const w = k => (p.sk[k] ? 1.3 : 1) * (mate && mate.sk[k] && !p.sk[k] ? .35 : 1);
  const out = [];
  while (out.length < 3 && pool.length) {
    let r = Math.random() * pool.reduce((a, k) => a + w(k), 0), j = 0;
    while (j < pool.length - 1 && (r -= w(pool[j])) > 0) j++;
    out.push(pool.splice(j, 1)[0]);
  }
  // skills running out: fill the empty slots with endless cards (only for pages that know them)
  if (out.length < 3 && (p.i === 0 || p.cv >= 32)) for (const k of Object.keys(XK).filter(k => p.i === 0 || p.cv >= (XK[k].v || 32)).sort(() => Math.random() - .5)) if (out.length < 3) out.push(k);     // both players may get these
  return out;
}
const PICK_T = 10;     // a level-up choice nobody makes is made for them after this many seconds
function startPick() { S.pkT = PICK_T; S.phase = 'pick'; S.players.forEach(p => { p.offers = null; }); S.players.forEach(p => { p.picked = false; p.offers = rollOffers(p); p.picked = !p.offers.length; }); fx({ k: 'lv' }); }
function choose(i, k) {
  const p = S.players[i]; if (!p || S.phase !== 'pick' || p.picked || !p.offers || !p.offers.includes(k)) return;
  if (XK[k]) { p.xs = p.xs || {}; p.xs[k] = (p.xs[k] || 0) + 1; p.st = statsOf(p.sk, p.hero, p.it, p.xs); if (k === 'xhp') p.hp = Math.min(p.st.mh, p.hp + 40); }
  else { p.sk[k] = (p.sk[k] || 0) + 1; p.st = statsOf(p.sk, p.hero, p.it, p.xs); if (k === 'vital') p.hp = Math.min(p.st.mh, p.hp + 25); }
  p.picked = true; p.offers = null;
  if (S.players.every(q => q.picked)) { S.pending--; if (S.pending > 0) startPick(); else S.phase = 'play'; }
}
function reroll(i) { const p = S.players[i]; if (!p || p.picked || p.rerolls <= 0) return; p.rerolls--; p.offers = rollOffers(p); }

/* ------------------------------------------------------------------ snapshots */
// enemy status bits: 1 chill, 2 burn, 4 shock, 8 stunned, 16 marked, 32 elite, 64 winding up, 128-384 Dread kind
const bitsOf = e => ((e.ch || 0) << 7) | (e.st.c > S.t ? 1 : 0) | (e.st.b > S.t ? 2 : 0) | (e.st.s > S.t ? 4 : 0) | (e.stun > S.t ? 8 : 0) | (e.mk > S.t ? 16 : 0) | (e.el ? 32 : 0) | (e.alert ? 64 : 0) | (e.ty === 'leaper' && e.mode === 2 ? 512 : 0) | (e.sg ? 1024 : 0);
function bossInfo() {
  let hp = 0, mh = 0, n = null;
  for (const e of S.enemies) if (e.boss) { hp += Math.max(0, e.hp); mh += e.mh; n = n || bossKey(e.ty); }
  // the twins share one bar, so count a dead twin's full HP as spent
  if (n === 'twins' && S.enemies.filter(e => e.boss).length === 1) mh *= 2;
  return n ? { bh: +(hp / mh).toFixed(3), bn: n } : { bh: -1, bn: null };
}
// the guest only sees a few damage numbers at a time anyway: do not send dozens
const tyI = e => { const v = ETV[e.ty]; return v && !(S.players[1] && S.players[1].cv >= v) ? ETN.indexOf(OLD_AS[e.ty]) : ETN.indexOf(e.ty); };
function thinFx(a) { let n = 0; return a.length > 6 ? a.filter(f => f.k !== 'n' || n++ < 6) : a; }
function snap(forI) {
  const E = [], B = [], G = [], EB = [], BM = [], TU = [], PT = [], ST = [], UN = [];
  for (const u of S.units || []) if (S.players[u.o]) UN.push(u.k === 'merc' ? 0 : 1, r1(u.x), r1(u.y), u.o, r1(Math.max(0, u.hp) / u.mh * 20), +(u.a || 0).toFixed(2), u.dn ? 1 : 0, u.fl > 0 ? 1 : 0);
  // only what is near the guest's screen goes over the wire
  const me = S.players[forI], far = (x, y) => me && (Math.abs(x - me.x) > netView.w || Math.abs(y - me.y) > netView.h);
  // compact form for new guests: sorted by id and sent as the gap to the previous id, positions relative to the guest,
  // flash and facing folded into the status bits. About a third smaller, and the swarm is most of every snapshot.
  let E2 = null, eo = null;
  if (netView.v2 && forI === 1 && me) {
    E2 = []; eo = [r1(me.x), r1(me.y)]; let last = 0;
    const list = S.enemies.filter(e => e.boss || e.ch || !far(e.x, e.y)).sort((a, b) => a.id - b.id);
    for (const e of list) { E2.push(e.id - last, tyI(e), r1(e.x) - eo[0], r1(e.y) - eo[1], 20 - r1(e.hp / e.mh * 20), bitsOf(e) * 4 + (e.fl > 0 ? 2 : 0) + ((e.dir || 1) < 0 ? 1 : 0)); last = e.id; }
  } else for (const e of S.enemies) if (e.boss || e.ch || !far(e.x, e.y)) E.push(e.id, tyI(e), r1(e.x), r1(e.y), r1(e.hp / e.mh * 20), e.fl > 0 ? 1 : 0, bitsOf(e), e.dir || 1);
  for (const b of S.bullets) if (!far(b.x, b.y)) B.push(r1(b.x), r1(b.y), r1(b.vx), r1(b.vy), b.sm ? 1 : 0);
  for (const g of S.gems) if (!far(g.x, g.y)) G.push(r1(g.x), r1(g.y), g.coin ? 3 : g.heal ? 2 : g.big ? 1 : 0);
  for (const b of S.eb) if (!far(b.x, b.y)) EB.push(r1(b.x), r1(b.y), b.c, b.r);
  for (const b of S.bombs) { const k = b.t / b.dur; BM.push(r1(b.x0 + (b.x1 - b.x0) * k), r1(b.y0 + (b.y1 - b.y0) * k), r1(Math.sin(k * Math.PI) * 60)); }
  for (const u of S.turrets) TU.push(r1(u.x), r1(u.y), u.o, +u.a.toFixed(2));
  for (const f of S.patches) PT.push(r1(f.x), r1(f.y));
  for (const s of S.structs) ST.push(s.id, BKEYS.indexOf(s.k), r1(s.x), r1(s.y), r1(s.hp / s.mh * 20), s.o, +s.a.toFixed(2), s.fl > 0 ? 1 : 0, s.lv, s.k === 'trap' ? s.uses : 0);
  return Object.assign({ t: 's', ak: hostSeq, hq: lastSeen ? Math.min(99, Math.round((Date.now() - lastSeen) / 100)) : 0, T: +S.t.toFixed(2), pt: S.phase === 'pick' ? Math.ceil(S.pkT || 0) : 0, ph: S.phase, pz: S.paused, lv: S.lvl, xp: S.xp, nd: S.need, k: S.kills, cb: S.combos, tc: S.tc, res: S.res || null, ln: S.linkOn ? 1 : 0, wv: S.wave, wp: S.wp, wt: +S.wt.toFixed(1), el: S.wp === 'fight' && S.wt <= 0 ? S.enemies.length : null, ly: S.lay || 1, bs: baseList(), cm: S.calm, dm: S.dm || 0, cut: S.cut, co: S.calmOn ? 1 : 0, cc: calmCost(S.D), bst: S.best, D: S.D, xt: S.xt, bk: S.bk, rd: S.players.map((q, i) => S.ready[i] ? 1 : 0),
    P: S.players.map(p => ({ x: r1(p.x), y: r1(p.y), hp: r1(p.hp), mh: p.st.mh, dn: p.down ? 1 : 0, rv: +p.rv.toFixed(2), a: +p.a.toFixed(2), sk: p.sk, xs: p.xs || {}, n: p.name, spd: p.st.spd, sh: p.shOn ? 1 : 0, dc: +(p.dc || 0).toFixed(1), wc: +(p.wc || 0).toFixed(1), iv: p.ivT > S.t ? 1 : 0, pk: p.picked ? 1 : 0, of: p.i === forI ? p.offers : null, rr: p.rerolls, mv: p.moving ? 1 : 0, gd: p.gold, h: p.hero, it: p.it, wa: p.wa === false ? 0 : 1 })),
    E, B, G, EB, BM, TU, PT, ST, UN, FX: thinFx(S.fxOut) }, E2 ? { E2, eo } : {}, bossInfo(), (snapN = E2 ? E2.length / 6 : E.length / 8, {}));
}
function decode(m) {
  const v = { T: m.T, pt: m.pt, ph: m.ph, pz: m.pz, lv: m.lv, xp: m.xp, nd: m.nd, k: m.k, cb: m.cb, tc: m.tc, res: m.res, bh: m.bh, bn: m.bn, ln: m.ln, wv: m.wv, wp: m.wp, wt: m.wt, el: m.el, ly: m.ly, bs: m.bs, cm: m.cm, dm: m.dm || 0, cut: m.cut, co: m.co, cc: m.cc, bst: m.bst, D: m.D, xt: m.xt, bk: m.bk, rd: m.rd, P: m.P.map(p => Object.assign(p, { moving: !!p.mv })), enemies: [], bullets: [], gems: [], eb: [], bombs: [], turrets: [], patches: [], structs: [], units: [] };
  const UN = m.UN || []; for (let i = 0; i < UN.length; i += 8) v.units.push({ k: UN[i] ? 'work' : 'merc', x: UN[i + 1], y: UN[i + 2], o: UN[i + 3], hp: UN[i + 4], mh: 20, a: UN[i + 5], dn: UN[i + 6], fl: UN[i + 7] });
  if (m.E2) { const o = m.eo || [0, 0]; let id = 0; for (let i = 0; i < m.E2.length; i += 6) { id += m.E2[i]; const raw = m.E2[i + 5], bits = raw >> 2, ty = ETN[m.E2[i + 1]]; v.enemies.push({ id, ty, x: m.E2[i + 2] + o[0], y: m.E2[i + 3] + o[1], hp: 20 - m.E2[i + 4], mh: 20, fl: raw & 2 ? 1 : 0, bits, dir: raw & 1 ? -1 : 1, r: ET[ty].r * (bits & 384 ? 1.8 : bits & 32 ? 1.35 : 1), boss: ET[ty].boss, ch: (bits >> 7) & 3 }); } }
  else for (let i = 0; i < m.E.length; i += 8) { const ty = ETN[m.E[i + 1]], bits = m.E[i + 6]; v.enemies.push({ id: m.E[i], ty, x: m.E[i + 2], y: m.E[i + 3], hp: m.E[i + 4], mh: 20, fl: m.E[i + 5], bits, dir: m.E[i + 7], r: ET[ty].r * (bits & 384 ? 1.8 : bits & 32 ? 1.35 : 1), boss: ET[ty].boss, ch: (bits >> 7) & 3 }); }
  for (let i = 0; i < m.B.length; i += 5) v.bullets.push({ x: m.B[i], y: m.B[i + 1], vx: m.B[i + 2], vy: m.B[i + 3], sm: m.B[i + 4] });
  for (let i = 0; i < m.G.length; i += 3) v.gems.push({ x: m.G[i], y: m.G[i + 1], heal: m.G[i + 2] === 2, big: m.G[i + 2] === 1, coin: m.G[i + 2] === 3 });
  for (let i = 0; i < m.EB.length; i += 4) v.eb.push({ x: m.EB[i], y: m.EB[i + 1], c: m.EB[i + 2], r: m.EB[i + 3] });
  for (let i = 0; i < m.BM.length; i += 3) v.bombs.push({ x: m.BM[i], y: m.BM[i + 1], h: m.BM[i + 2] });
  for (let i = 0; i < m.TU.length; i += 4) v.turrets.push({ x: m.TU[i], y: m.TU[i + 1], o: m.TU[i + 2], a: m.TU[i + 3] });
  for (let i = 0; i < m.PT.length; i += 2) v.patches.push({ x: m.PT[i], y: m.PT[i + 1] });
  for (let i = 0; i < m.ST.length; i += 10) v.structs.push({ id: m.ST[i], k: BKEYS[m.ST[i + 1]], x: m.ST[i + 2], y: m.ST[i + 3], hp: m.ST[i + 4], mh: 20, o: m.ST[i + 5], a: m.ST[i + 6], fl: m.ST[i + 7], lv: m.ST[i + 8], uses: m.ST[i + 9] });
  return v;
}
function hostView() {
  return Object.assign({ T: S.t, pt: S.phase === 'pick' ? Math.ceil(S.pkT || 0) : 0, ph: S.phase, pz: S.paused, lv: S.lvl, xp: S.xp, nd: S.need, k: S.kills, cb: S.combos, tc: S.tc, res: S.res, ln: S.linkOn ? 1 : 0, wv: S.wave, wp: S.wp, wt: S.wt, el: S.wp === 'fight' && S.wt <= 0 ? S.enemies.length : null, ly: S.lay || 1, bs: baseList(), cm: S.calm, dm: S.dm || 0, cut: S.cut, co: S.calmOn ? 1 : 0, cc: calmCost(S.D), bst: S.best, D: S.D, xt: S.xt, bk: S.bk, rd: S.players.map((q, i) => S.ready[i] ? 1 : 0),
    P: S.players.map(p => ({ x: p.x, y: p.y, hp: p.hp, mh: p.st.mh, dn: p.down ? 1 : 0, rv: p.rv, a: p.a, sk: p.sk, xs: p.xs || {}, n: p.name, spd: p.st.spd, sh: p.shOn ? 1 : 0, dc: p.dc || 0, wc: p.wc || 0, iv: p.ivT > S.t ? 1 : 0, pk: p.picked ? 1 : 0, of: p.offers, rr: p.rerolls, moving: p.moving, gd: p.gold, h: p.hero, it: p.it, wa: p.wa === false ? 0 : 1 })),
    enemies: S.enemies, bullets: S.bullets, gems: S.gems, eb: S.eb, turrets: S.turrets, patches: S.patches, structs: S.structs, units: (S.units || []).filter(u => S.players[u.o]),
    bombs: S.bombs.map(b => { const k = b.t / b.dur; return { x: b.x0 + (b.x1 - b.x0) * k, y: b.y0 + (b.y1 - b.y0) * k, h: Math.sin(k * Math.PI) * 60 }; }) }, bossInfo());
}

/* ------------------------------------------------------------------ input: keys + floating joystick */
const keys = new Set(); let stick = null, BOT = false;
addEventListener('keydown', e => { if (!$('#guide').hidden) { if (e.code === 'Escape') closeGuide(); return; } if (/^(Arrow|Key[WASD])/.test(e.code)) { keys.add(e.code); e.preventDefault(); } if (e.code === 'Escape' || e.code === 'KeyP') togglePause(); const n = /^Digit(\d)$/.exec(e.code), bi = n ? (+n[1] + 9) % 10 : e.code === 'Minus' ? 10 : -1; if (bi >= 0 && BKEYS[bi] && playing()) act({ t: 'build', k: BKEYS[bi] }); if (e.code === 'KeyX' && playing()) act({ t: 'sell' }); if (!e.repeat && playing() && (e.code === 'Space' || /^Shift/.test(e.code))) { useDash(); e.preventDefault(); } if (!e.repeat && playing() && (e.code === 'KeyE' || e.code === 'KeyQ')) usePulse(); });
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const cv = $('#cv'), stickEl = $('#stick'), knob = $('#stick i');
// dash: the guest moves its own hero at once and tells the host (who makes it untouchable for a moment)
function useDash() {
  if (!playing()) return; const v = input();
  if (role !== 'guest') return hostAct(0, { t: 'dash', x: v.x, y: v.y });
  const cur = G.cur, mine = cur && cur.P[1], nowMs = performance.now();
  if (!mine || mine.dn || cur.ph !== 'play' || cur.pz || mine.dc > 0 || nowMs < (G.dashLock || 0)) return;
  G.dashLock = nowMs + DASH_CD * 1000 - 400;
  let dx = v.x, dy = v.y, m = Math.hypot(dx, dy); if (m < .1) { dx = -Math.cos(mine.a); dy = -Math.sin(mine.a); m = 1; }
  G.dv = { x: dx / m * DASH_V, y: dy / m * DASH_V, t: DASH_T };
  if (conn && conn.open) conn.send({ t: 'act', a: { t: 'dash' } });
}
function usePulse() { if (playing()) act({ t: 'pulse' }); }
$('#dashBtn').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); audio(); useDash(); });
$('#waveBtn').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); audio(); usePulse(); });
cv.addEventListener('pointerdown', e => { if (!playing()) return; stick = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; cv.setPointerCapture(e.pointerId); stickEl.hidden = false; stickEl.style.left = e.clientX + 'px'; stickEl.style.top = e.clientY + 'px'; knob.style.transform = ''; audio(); });
cv.addEventListener('pointermove', e => { if (!stick || e.pointerId !== stick.id) return; let dx = e.clientX - stick.x, dy = e.clientY - stick.y; const d = Math.hypot(dx, dy), m = 46; if (d > m) { dx *= m / d; dy *= m / d; } stick.dx = dx / m; stick.dy = dy / m; knob.style.transform = `translate(${dx}px,${dy}px)`; });
const endStick = e => { if (stick && e.pointerId === stick.id) { stick = null; stickEl.hidden = true; } };
cv.addEventListener('pointerup', endStick); cv.addEventListener('pointercancel', endStick);
function input() {
  if (BOT && S) return botMove();
  let x = 0, y = 0;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) x--; if (keys.has('ArrowRight') || keys.has('KeyD')) x++;
  if (keys.has('ArrowUp') || keys.has('KeyW')) y--; if (keys.has('ArrowDown') || keys.has('KeyS')) y++;
  if (stick) { x += stick.dx; y += stick.dy; }
  const d = Math.hypot(x, y); if (d > 1) { x /= d; y /= d; } else if (d < .12) { x = 0; y = 0; }
  return { x, y };
}
// test helper only (window.__sd.bot = true): steer away from crowds and circle around
function botMove() {
  const p = S.players[0]; let x = 0, y = 0;
  for (const e of S.enemies) { const dx = p.x - e.x, dy = p.y - e.y, d2 = dx * dx + dy * dy; if (d2 < 220 * 220 && d2 > 1) { const w = (e.boss ? 6 : 1) / d2; x += dx * w; y += dy * w; } }
  for (const b of S.eb) { const dx = p.x - b.x, dy = p.y - b.y, d2 = dx * dx + dy * dy; if (d2 < 120 * 120 && d2 > 1) { x += dx * 2 / d2; y += dy * 2 / d2; } }
  for (const s of S.slams) { const dx = p.x - s.x, dy = p.y - s.y, d2 = dx * dx + dy * dy; if (d2 < (s.r + 30) ** 2) { x += dx * 20 / (d2 + 1); y += dy * 20 / (d2 + 1); } }
  const m = Math.hypot(x, y), danger = m > 1 / 90; if (m > 0) { x /= m; y /= m; }
  { let g = null, gd = 400 * 400; for (const q of S.gems) { const d2 = (q.x - p.x) ** 2 + (q.y - p.y) ** 2; if (d2 < gd) { gd = d2; g = q; } } if (g) { const d = Math.sqrt(gd) || 1; const w = danger ? .6 : 1.4; x += (g.x - p.x) / d * w; y += (g.y - p.y) / d * w; } }
  const a = S.t * .4; x += Math.cos(a) * .25; y += Math.sin(a) * .25;
  if (S.players[1] && !S.players[1].down) { const q = S.players[1], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy); if (d > 150) { x += dx / d * .5; y += dy / d * .5; } }
  else if (S.players[1] && S.players[1].down) { const q = S.players[1], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1; x = dx / d; y = dy / d; }
  const n = Math.hypot(x, y) || 1; return { x: x / n, y: y / n };
}

/* ------------------------------------------------------------------ sound */
let AC = null, soundOn = true, lastPop = 0;
try { soundOn = localStorage.getItem('sd-sound') !== 'off'; } catch (e) {}
function audio() { if (!AC && soundOn) try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
function tone(f, d, type = 'sine', v = .08, slide = 1, delay = 0) {
  if (!soundOn || !AC) return; try { const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (slide !== 1) o.frequency.exponentialRampToValueAtTime(Math.max(30, f * slide), t + d);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g).connect(AC.destination); o.start(t); o.stop(t + d); } catch (e) {}
}
function noise(d, v = .3) {
  if (!soundOn || !AC) return; try { const b = AC.createBuffer(1, AC.sampleRate * d, AC.sampleRate), c = b.getChannelData(0); for (let i = 0; i < c.length; i++) c[i] = (Math.random() * 2 - 1) * (1 - i / c.length) ** 2;
    const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = b; f.type = 'lowpass'; f.frequency.value = 700; g.gain.value = v; s.connect(f).connect(g).connect(AC.destination); s.start(); } catch (e) {}
}

/* ------------------------------------------------------------------ effects (client side) */
let fxAll = [], nums = [], banners = [], shake = 0, hurtFlash = -9, lastZap = 0, lastCoin = 0, quakeUntil = 0;
// effect quality: 2 full, 1 lighter, 0 low. 'auto' steps down when frames get slow and back up when they are quick again
let fxMode = 'auto', FXQ = 2, ftAvg = 16, qAt = 0, LOWRES = false;
try { fxMode = localStorage.getItem('sd-fx') === 'low' ? 'low' : 'auto'; } catch (e) {}
function tuneFx(raw, now) {
  if (raw > 0 && raw < 120) ftAvg = ftAvg * .95 + raw * .05;
  if (fxMode === 'low') FXQ = 0;
  else if (ftAvg > 24 && FXQ > 0 && now - qAt > 2000) { FXQ--; qAt = now; }
  else if (ftAvg < 18.5 && FXQ < 2 && !LOWRES && now - qAt > 8000) { FXQ++; qAt = now; }
  // effects already at the lowest and still slow: draw fewer pixels (a sharp-screen phone pays for every one)
  if (!LOWRES && FXQ === 0 && ftAvg > 27 && now - qAt > 2500) { LOWRES = true; qAt = now; resize(); }
  else if (LOWRES && fxMode !== 'low' && ftAvg < 16.5 && now - qAt > 12000) { LOWRES = false; qAt = now; resize(); }
}
const RXC = ['#bfe9ff', '#7ff0ff', '#ffb347'];
function burst(x, y, n, cols, smin, smax, life, rmax = 4) { if (fxAll.length > [220, 480, 900][FXQ]) return; n = Math.ceil(n * [.3, .6, 1][FXQ]); const now = performance.now() / 1000; for (let i = 0; i < n; i++) { const a = rnd(0, TAU), s = rnd(smin, smax); fxAll.push({ k: 'p', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, c: cols[i % cols.length], t0: now, life: rnd(life * .6, life), r: rnd(2, rmax) }); } }
function addFx(o) {
  const now = performance.now() / 1000;
  switch (o.k) {
    case 'n': if (nums.length < [12, 35, 70][FXQ] && (o.c || FXQ > 0)) nums.push({ x: o.x + rnd(-6, 6), y: o.y, d: o.d, c: o.c, t0: now }); break;
    case 'd': { const L = LOOK[ETN[o.t]] || LOOK.walker; burst(o.x, o.y, o.b ? 50 : 7, [L.b, L.d], 40, o.b ? 300 : 140, o.b ? 1 : .6, o.b ? 6 : 4);
      if (now - lastPop > .05) { lastPop = now; tone(rnd(300, 420), .06, 'triangle', .035, .5); } if (o.b) { shake = 16; noise(.9, .5); [392, 523, 659].forEach((f, i) => tone(f, .25, 'triangle', .06, 1, i * .1)); } break; }
    case 'z': fxAll.push({ k: 'z', ...o, t0: now, life: .16, seed: Math.random() * 1e4 }); if (now - lastZap > .08) { lastZap = now; tone(1300, .05, 'square', .02, .4); } break;
    case 'v': fxAll.push({ k: 'v', ...o, t0: now, life: .45 }); if (o.g === 2) { shake = Math.max(shake, 6); noise(.3, .3); tone(160, .3, 'square', .05, .5); } else tone(o.g ? 600 : 900, .25, 'sine', .04, o.g ? 1.5 : .5); break;
    case 'b': if (o.q) burst(o.x, o.y, 16, ['#6b4a2a', '#8a6a44', '#3a2a18'], 80, 280, .8, 7); fxAll.push({ k: 'b', ...o, t0: now, life: o.big ? .5 : .35 }); burst(o.x, o.y, o.big ? 18 : 10, ['#ffd23f', '#ff6a1a'], 60, o.big ? 280 : 200, .45, 3); shake = Math.max(shake, o.big ? 10 : 5); noise(o.big ? .6 : .35, .35); break;
    case 'w': fxAll.push({ k: 'w', ...o, t0: now, life: o.d, seed: Math.random() * 1e4 }); if (!o.q) tone(180, .3, 'sawtooth', .03, .8); break;
    case 'qk': quakeUntil = now + o.d; noise(o.d, .45); tone(50, o.d, 'sawtooth', .07, .6); break;
    case 'aim': fxAll.push({ k: 'aim', ...o, t0: now, life: o.d }); tone(1200, .5, 'sine', .015, 1.6); break;
    case 'clk': if (now - lastZap > .06) { lastZap = now; tone(2200, .03, 'square', .02, 1); } burst(o.x, o.y, 3, ['#e8eef5', '#fff'], 60, 160, .25, 2); break;
    case 'wage': if (V && o.i === V.me) fxAll.push({ k: 'txt', i: o.i, s: '-' + Math.round(o.n) + ' 🪙' + (o.l ? ' · ' + U('helperLeft') : ''), c: '#ffb347', t0: now, life: 2.2 }); break;
    case 'dash': burst(o.x, o.y, 12, ['#bfe9ff', '#ffffff'], 40, 160, .4, 4); if (V && o.i === V.me) tone(700, .12, 'sine', .05, .4); break;
    case 'l': fxAll.push({ k: 'l', ...o, t0: now, life: .22 }); tone(500, .18, 'sawtooth', .03, 2.2); break;
    case 'rx': { const team = !!o.tm, s = (team ? UL('team') : '') + UL('rx')[o.r] + '!';
      fxAll.push({ k: 'lab', x: o.x, y: o.y - 14, s, c: team ? '#ffe27a' : RXC[o.r], big: team, t0: now, life: 1.1 }, { k: 'rxr', x: o.x, y: o.y, c: RXC[o.r], r: o.r === 2 ? 85 : 40, t0: now, life: .35 });
      burst(o.x, o.y, team ? 16 : 9, [RXC[o.r], '#fff'], 60, 220, .5, 3);
      [660, 880, 1320].slice(0, team ? 3 : 2).forEach((f, i) => tone(f * (o.r === 0 ? 1 : o.r === 1 ? 1.12 : .9), .12, 'triangle', .05, 1, i * .05)); if (o.r === 2) noise(.3, .3); break; }
    case 'bd': burst(o.x, o.y, 10, ['#d9c9a3', '#fff'], 30, 110, .45, 4); tone(260, .08, 'square', .04, 1.4); tone(390, .1, 'square', .03, 1.3, .06); break;
    case 'bx': burst(o.x, o.y, 14, ['#8a7a5c', '#5b4f3a', '#d9c9a3'], 40, 160, .6, 5); noise(.25, .25); break;
    case 'cn': if (V && o.i === V.me && now - lastCoin > .04) { lastCoin = now; tone(1400, .05, 'triangle', .03, 1.2); } break;
    case 'hp': fxAll.push({ k: 'hpr', x: o.x, y: o.y, t0: now, life: .6 }); break;
    case 'pf': burst(o.x, o.y, 8, ['#d8e2f0', '#9aa6ba'], 20, 90, .5, 4); break;
    case 'tu': burst(o.x, o.y, 6, ['#ffd23f', '#fff'], 30, 90, .4, 3); tone(330, .1, 'square', .03, 1.5); break;
    case 'h': if (V && o.i === V.me) { hurtFlash = now; tone(140, .12, 'sawtooth', .05, .6); } break;
    case 'hl': fxAll.push({ k: 'txt', i: o.i, s: '+30', c: '#7dff9a', t0: now, life: .9 }); tone(700, .15, 'triangle', .05, 1.6); break;
    case 'lv': [523, 659, 784].forEach((f, i) => tone(f, .18, 'triangle', .06, 1, i * .08)); break;
    case 'dn': tone(220, .5, 'sawtooth', .06, .4); break;
    case 'rv': [440, 660, 880].forEach((f, i) => tone(f, .14, 'sine', .06, 1, i * .07)); break;
    case 'calm': [784, 659, 523, 392].forEach((f, j) => tone(f, .22, 'sine', .05, 1, j * .09)); banners.push({ s: '😌 ' + U('calmBan'), c: '#9fd8ff', t0: now }); break;
    case 'buy': [523, 659, 880].forEach((f, j) => tone(f, .1, 'triangle', .045, 1, j * .06)); break;
    case 'gm': nums.push({ x: o.x, y: o.y - 30, d: '+' + o.n + ' 🪙', c: 1, t0: now }); tone(988, .08, 'square', .03, 1); break;
    case 'up': burst(o.x, o.y - 10, 16, ['#ffd23f', '#fff', '#7dff9a'], 40, 160, .6, 4); if (!o.q) [523, 784, 1047].forEach((f, j) => tone(f, .1, 'square', .035, 1, j * .05)); break;
    case 'ban': if (o.s === 'siege') { banners.push({ s: '🔨 ' + U('siegeBan') + ' 🔨', c: '#ff7a2e', t0: now }); noise(.8, .35); tone(70, 1, 'sawtooth', .08, .5); break; }
      if (o.s === 'quake' || o.s === 'champ') { banners.push({ s: o.s === 'quake' ? '⚠ ' + U('quakeBan') + ' ⚠' : '☠ ' + UL('champ')[(o.n || 1) - 1] + ' ☠', c: o.s === 'quake' ? '#ffb347' : '#ff3b6b', t0: now }); if (o.s === 'champ') { noise(.8, .35); tone(90, .9, 'sawtooth', .07, .6); } break; }
      banners.push({ s: o.s === 'boss' ? '⚠ ' + FOES[LANG][o.n][0].toUpperCase() + ' ⚠' : o.s === 'wave' ? U('waveBan', { n: o.n }) : o.s === 'build' ? U('buildBan', { n: o.n }) : '⚠ ' + U('ring') + ' ⚠', c: o.s === 'build' ? '#7dff9a' : o.s === 'wave' ? '#ffd23f' : '#ff4d4d', t0: now }); if (o.s === 'wave') [392, 523].forEach((f, j) => tone(f, .2, 'square', .05, 1, j * .12)); if (o.s === 'build') [659, 523, 784].forEach((f, j) => tone(f, .15, 'triangle', .05, 1, j * .1)); if (o.s === 'boss') { noise(1.2, .4); tone(70, 1.2, 'sawtooth', .08, .7); } else tone(220, .6, 'square', .04, 1.5); break;
  }
}

/* ------------------------------------------------------------------ rendering */
let ctx = cv.getContext('2d');     // swapped for a moment while enemy sprites are drawn
let W = 0, H = 0, DPR = 1, ZOOM = 1;
function resize() { DPR = Math.min(devicePixelRatio || 1, LOWRES ? 1 : fxMode === 'low' ? 1.5 : 2); W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; ZOOM = clamp(Math.min(W, H) / 560, .62, 1.3); }
addEventListener('resize', resize); resize();

// ground tile, drawn again if the phone throws its picture away (low memory makes the browser drop canvases; the field then went black)
const tile = document.createElement('canvas'); tile.width = tile.height = 512;
function paintTile() {
  const g = tile.getContext('2d'); g.fillStyle = '#2f3323'; g.fillRect(0, 0, 512, 512);
  const blot = (n, cols, rmin, rmax, al) => { for (let i = 0; i < n; i++) { const x = Math.random() * 512, y = Math.random() * 512, r = rnd(rmin, rmax); g.fillStyle = cols[i % cols.length]; g.globalAlpha = al; for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) { g.beginPath(); g.ellipse(x + ox, y + oy, r, r * rnd(.6, 1), rnd(0, 3), 0, TAU); g.fill(); } } };
  blot(26, ['#3d4a26', '#4b5a2c', '#3a3a25'], 30, 80, .55); blot(40, ['#59692f', '#6b7a35'], 8, 24, .35); blot(30, ['#5d5a52', '#6e6a60'], 3, 9, .5); blot(60, ['#252819'], 2, 6, .5);
  g.globalAlpha = .5; g.strokeStyle = '#7d8c3e'; g.lineWidth = 1.4;
  for (let i = 0; i < 160; i++) { const x = Math.random() * 512, y = Math.random() * 512; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-3, 3), y - rnd(4, 8)); g.stroke(); }
  g.globalAlpha = 1;
}
paintTile();
let pat = ctx.createPattern(tile, 'repeat');
// everything drawn ahead of time is made again: ground, enemy pictures, gold buildings
function regainGfx() { try { paintTile(); pat = ctx.createPattern(tile, 'repeat'); } catch (e) {} SPR.clear(); for (const g of GOLD.values()) g.c.width = 0; GOLD.clear(); }
cv.addEventListener('contextrestored', regainGfx); tile.addEventListener('contextrestored', regainGfx);
let gfxChk = 0;
function checkGfx(now) {     // the events do not always come, so look every 2 s: a lost ground tile reads back as empty
  if (now - gfxChk < 2) return; gfxChk = now;
  try { const g = tile.getContext('2d'); if ((g.isContextLost && g.isContextLost()) || g.getImageData(0, 0, 1, 1).data[3] === 0) regainGfx(); } catch (e) {}
  for (const [id, g] of GOLD) if (now - g.u > 3) { g.c.width = 0; GOLD.delete(id); }     // gold pictures of buildings off screen are let go
}
const PCOL = [['#ff8a3d', '#c25411'], ['#4dabf7', '#1c6bb0']];

let V = null;     // { me }: which hero is ours, for hurt flashes
const ell = (x, y, rx, ry) => { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); };
function drawEnemy(e, t, now, raw) {
  const L = LOOK[e.ty], R = e.r, dir = e.dir || 1, bits = e.bits != null ? e.bits : bitsOf(e);
  const stun = bits & 8, bob = stun ? 0 : Math.sin(t * 10 + e.id) * (L.blob ? 0 : 1.6);
  ctx.save(); ctx.translate(e.x, e.y);
  ctx.fillStyle = 'rgba(0,0,0,.28)'; ell(0, R * .85, R * .9, R * .32); ctx.fill();
  if (L.ghost) ctx.translate(0, -6 + Math.sin(t * 3 + e.id) * 3); else ctx.translate(0, bob);
  if (bits & 32) { ctx.fillStyle = 'rgba(255,210,63,.28)'; ell(0, 0, R + 9, R * .92 + 9); ctx.fill(); }
  if (bits & 384) { const pu = .5 + .5 * Math.sin(now * 6 + e.id); ctx.fillStyle = `rgba(255,40,80,${.16 + .14 * pu})`; ell(0, 0, R + 16, R * .92 + 16); ctx.fill(); ctx.strokeStyle = 'rgba(255,60,90,.9)'; ctx.lineWidth = 3; ctx.setLineDash([9, 7]); ctx.lineDashOffset = -now * 40; ell(0, 0, R + 11, R * .92 + 11); ctx.stroke(); ctx.setLineDash([]); }
  if (bits & 1024) { ctx.font = Math.round(R * .9) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('🔨', 0, -R * 1.45); }     // siege boss
  if (L.halo) { ctx.strokeStyle = '#a8ffe9'; ctx.lineWidth = 2.5; ell(0, -R * 1.25, R * .55, R * .18); ctx.stroke(); }
  if (L.petals) { ctx.fillStyle = '#ff9ad5'; ctx.strokeStyle = '#1b130c'; ctx.lineWidth = 2; for (let i = 0; i < 8; i++) { const a = i * TAU / 8 + t * .6; ctx.beginPath(); ctx.ellipse(Math.cos(a) * R * 1.05, Math.sin(a) * R * .95, R * .38, R * .2, a, 0, TAU); ctx.fill(); ctx.stroke(); } }
  ctx.lineWidth = 2.5; ctx.strokeStyle = '#1b130c';
  if (L.wings) { const f = Math.sin(t * 22 + e.id) * .6; ctx.fillStyle = L.d; for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * R * .4, -2); ctx.lineTo(s * R * 1.7, -R * (.6 + f)); ctx.lineTo(s * R * 1.2, R * .3); ctx.closePath(); ctx.fill(); ctx.stroke(); } }
  if (L.legs) { ctx.strokeStyle = L.d; ctx.lineWidth = Math.max(3, R * .2); const l = stun ? 0 : Math.sin(t * 12 + e.id) * R * .3; ctx.beginPath(); ctx.moveTo(-R * .4, R * .5); ctx.lineTo(-R * .5 + l, R * 1.05); ctx.moveTo(R * .4, R * .5); ctx.lineTo(R * .5 - l, R * 1.05); ctx.stroke(); ctx.strokeStyle = '#1b130c'; ctx.lineWidth = 2.5; }
  if (L.horns) { ctx.fillStyle = '#f3e6c8'; for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * R * .45, -R * .7); ctx.lineTo(s * R * .8, -R * 1.35); ctx.lineTo(s * R * .8, -R * .55); ctx.closePath(); ctx.fill(); ctx.stroke(); } }
  if (L.spikes) { ctx.fillStyle = L.d; for (let i = 0; i < 9; i++) { const a = Math.PI + i * Math.PI / 8; ctx.beginPath(); ctx.moveTo(Math.cos(a - .15) * R * .95, Math.sin(a - .15) * R * .9); ctx.lineTo(Math.cos(a) * R * 1.35, Math.sin(a) * R * 1.3); ctx.lineTo(Math.cos(a + .15) * R * .95, Math.sin(a + .15) * R * .9); ctx.fill(); } }
  if (L.hop) { ctx.fillStyle = L.d; for (const sd of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sd * R * .85, R * .45, R * .5, R * .32, sd * .5, 0, TAU); ctx.fill(); ctx.stroke(); } }     // big folded back legs
  if (L.tube) { ctx.fillStyle = '#3a3f48'; ctx.save(); ctx.rotate(-dir * .5); ctx.fillRect(-R * .3, -R * 1.9, R * .6, R * 1.2); ctx.strokeRect(-R * .3, -R * 1.9, R * .6, R * 1.2); ctx.restore(); }
  // body
  ctx.fillStyle = (bits & 64) && Math.sin(now * 30) > 0 ? '#fff0f0' : L.b;
  if (L.blob) { const w = Math.sin(t * 6 + e.id) * .08; ctx.beginPath(); ctx.ellipse(0, R * .15, R * (1.08 + w), R * (.82 - w), 0, 0, TAU); ctx.fill(); ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,.45)'; ell(-R * .35, -R * .2, R * .22, R * .14); ctx.fill(); }
  else if (L.ghost) { ctx.beginPath(); ctx.arc(0, 0, R, Math.PI, 0); for (let i = 0; i <= 6; i++) ctx.lineTo(R - i * R / 3, R * .9 + (i % 2 ? -R * .25 : 0) + Math.sin(t * 8 + i) * 2); ctx.closePath(); ctx.globalAlpha = .9; ctx.fill(); ctx.stroke(); ctx.globalAlpha = 1; }
  else { ell(0, 0, R, R * .92); ctx.fill(); ctx.stroke(); ctx.fillStyle = L.d; ctx.globalAlpha = .45; ell(0, R * .35, R * .7, R * .4); ctx.fill(); ctx.globalAlpha = 1; }
  if (L.rocks) { ctx.fillStyle = L.d; for (const [x, y, s] of [[-.5, -.4, .3], [.45, -.3, .25], [.1, .45, .32], [-.35, .35, .2]]) { ctx.beginPath(); ctx.moveTo(x * R - s * R, y * R); ctx.lineTo(x * R, y * R - s * R); ctx.lineTo(x * R + s * R, y * R); ctx.lineTo(x * R, y * R + s * R * .8); ctx.closePath(); ctx.fill(); } }
  if (L.flame) { ctx.fillStyle = L.b; ctx.globalAlpha = .6; for (let i = 0; i < 3; i++) { const fx_ = (i - 1) * R * .45; ctx.beginPath(); ctx.moveTo(fx_ - R * .25, -R * .7); ctx.quadraticCurveTo(fx_, -R * (1.6 + .3 * Math.sin(t * 9 + i)), fx_ + R * .25, -R * .7); ctx.fill(); } ctx.globalAlpha = 1; }
  if (L.horn) { ctx.fillStyle = '#f3e6c8'; ctx.beginPath(); ctx.moveTo(dir * R * .7, -R * .15); ctx.lineTo(dir * R * 1.45, -R * .55); ctx.lineTo(dir * R * .85, R * .2); ctx.closePath(); ctx.fill(); ctx.stroke(); }
  if (L.fuse) { ctx.strokeStyle = '#3a2a10'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -R * .9); ctx.quadraticCurveTo(R * .3, -R * 1.4, R * .1, -R * 1.6); ctx.stroke(); ctx.fillStyle = (bits & 64) ? '#ff3b3b' : '#ffd23f'; ctx.beginPath(); ctx.arc(R * .1, -R * 1.6, (bits & 64) ? 4 + Math.sin(now * 40) * 2 : 3, 0, TAU); ctx.fill(); ctx.strokeStyle = '#1b130c'; ctx.lineWidth = 2.5; }
  if (L.crown) { ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.moveTo(-R * .5, -R * .8); for (let i = 0; i <= 4; i++) ctx.lineTo(-R * .5 + i * R * .25, -R * (i % 2 ? 1.05 : 1.35)); ctx.lineTo(R * .5, -R * .8); ctx.closePath(); ctx.fill(); ctx.stroke(); }
  if (L.helm) { ctx.fillStyle = '#ffc23d'; ctx.beginPath(); ctx.arc(0, -R * .5, R * .62, Math.PI, 0); ctx.fill(); ctx.stroke(); ctx.fillRect(-R * .8, -R * .56, R * 1.6, R * .16); }
  if (L.hammer) { ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(dir * R * .6, R * .3); ctx.lineTo(dir * R * 1.2, -R * .9); ctx.stroke(); ctx.fillStyle = '#5a5f6b'; ctx.strokeStyle = '#1b130c'; ctx.lineWidth = 2; ctx.fillRect(dir * R * 1.2 - R * .35, -R * 1.15, R * .7, R * .4); ctx.strokeRect(dir * R * 1.2 - R * .35, -R * 1.15, R * .7, R * .4); ctx.lineWidth = 2.5; }
  if (L.gun) { ctx.strokeStyle = '#2a2f38'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(dir * R * .2, R * .05); ctx.lineTo(dir * R * 2, -R * .1); ctx.stroke(); ctx.fillStyle = '#ff3b3b'; ctx.beginPath(); ctx.arc(dir * R * 2, -R * .1, 2.5, 0, TAU); ctx.fill(); ctx.strokeStyle = '#1b130c'; ctx.lineWidth = 2.5; }
  // eyes look the way it walks
  const big = e.boss || L.horns, ex = dir * R * .18, ey = -R * .18, es = R * (big ? .2 : .27);
  if (stun) { ctx.strokeStyle = '#16100a'; ctx.lineWidth = 2; for (const s of [-1, 1]) { const cx = ex + s * R * .33; ctx.beginPath(); ctx.moveTo(cx - es * .6, ey - es * .6); ctx.lineTo(cx + es * .6, ey + es * .6); ctx.moveTo(cx + es * .6, ey - es * .6); ctx.lineTo(cx - es * .6, ey + es * .6); ctx.stroke(); } }
  else for (const s of [-1, 1]) { ctx.fillStyle = L.ghost ? '#16100a' : '#fff'; ctx.beginPath(); ctx.arc(ex + s * R * .33, ey, es, 0, TAU); ctx.fill(); if (!L.ghost) { ctx.fillStyle = '#16100a'; ctx.beginPath(); ctx.arc(ex + s * R * .33 + dir * es * .35, ey + 1, es * .5, 0, TAU); ctx.fill(); } }
  if (L.brow) { ctx.strokeStyle = '#16100a'; ctx.lineWidth = Math.max(2.5, R * .09); ctx.beginPath(); ctx.moveTo(ex - R * .55, ey - es * 1.6); ctx.lineTo(ex - R * .12, ey - es * .8); ctx.moveTo(ex + R * .55, ey - es * 1.6); ctx.lineTo(ex + R * .12, ey - es * .8); ctx.stroke(); }
  if (L.mouth) { ctx.fillStyle = '#16100a'; ell(ex, R * .3, R * .28, R * .22); ctx.fill(); }
  if (L.shield && !stun) { ctx.fillStyle = '#c9ccd2'; ctx.strokeStyle = '#1b130c'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(dir * R * .75 - R * .32, -R * 1.05, R * .64, R * 2, 6); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#7a3a2a'; ctx.beginPath(); ctx.arc(dir * R * .75, -R * .05, R * .18, 0, TAU); ctx.fill(); }
  if (!raw) statusFx(e, R, bits, now, stun);
  ctx.restore();
}
// statuses, flash and HP bar, drawn over the body (ctx is at the enemy's middle)
function statusFx(e, R, bits, now, stun) {
  if (bits & 1) { ctx.globalAlpha = .38; ctx.fillStyle = '#9fe4ff'; ell(0, 0, R + 2, R * .92 + 2); ctx.fill(); ctx.globalAlpha = 1; }
  if ((bits & 2) && FXQ < 2) { ctx.globalAlpha = .35; ctx.fillStyle = '#ff8a2a'; ell(0, 0, R + 1, R * .92 + 1); ctx.fill(); ctx.globalAlpha = 1; }
  else if (bits & 2) { for (let i = 0; i < 3; i++) { const fx_ = (i - 1) * R * .5, h = R * (.5 + .25 * Math.sin(now * 14 + i * 2 + e.id)); ctx.fillStyle = i === 1 ? '#ffd23f' : '#ff6a1a'; ctx.beginPath(); ctx.moveTo(fx_ - 4, -R * .55); ctx.quadraticCurveTo(fx_, -R * .55 - h * 2, fx_ + 4, -R * .55); ctx.fill(); } }
  if ((bits & 4) && FXQ > 1) { ctx.strokeStyle = '#7ff0ff'; ctx.lineWidth = 2; const a = now * 20 + e.id; ctx.beginPath(); ctx.moveTo(Math.cos(a) * R, Math.sin(a) * R); ctx.lineTo(Math.cos(a + .6) * R * .5, Math.sin(a + .6) * R * .5); ctx.lineTo(Math.cos(a + 1.1) * R * 1.1, Math.sin(a + 1.1) * R * 1.1); ctx.stroke(); }
  if (stun && FXQ > 1) { ctx.fillStyle = '#ffe27a'; for (let i = 0; i < 3; i++) { const a = now * 5 + i * TAU / 3; ctx.font = '10px sans-serif'; ctx.fillText('★', Math.cos(a) * R * .7 - 4, -R * 1.1 + Math.sin(a) * 4); } }
  if (bits & 16) { ctx.strokeStyle = 'rgba(255,80,80,.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, R + 6, 0, TAU); ctx.stroke(); if (FXQ > 1) for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + now; ctx.beginPath(); ctx.moveTo(Math.cos(a) * (R + 2), Math.sin(a) * (R + 2)); ctx.lineTo(Math.cos(a) * (R + 11), Math.sin(a) * (R + 11)); ctx.stroke(); } }
  if (e.fl) { ctx.globalAlpha = .65; ctx.fillStyle = '#fff'; ell(0, 0, R, R * .92); ctx.fill(); ctx.globalAlpha = 1; }
  if (bits & 384) { const w = R * 2.4; ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(-w / 2, -R * 1.6, w, 6); ctx.fillStyle = '#ff3b6b'; ctx.fillRect(-w / 2, -R * 1.6, w * clamp(e.hp / e.mh, 0, 1), 6); ctx.font = '16px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(['😡', '🍄', '🥚'][((bits >> 7) & 3) - 1] + '☠', 0, -R * 1.6 - 6); }
  else if (!e.boss && (bits & 32 || e.ty === 'brute' || e.ty === 'charger') && e.hp < e.mh) { ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(-R, -R * 1.5, R * 2, 4); ctx.fillStyle = bits & 32 ? '#ffd23f' : '#ff5d5d'; ctx.fillRect(-R, -R * 1.5, R * 2 * clamp(e.hp / e.mh, 0, 1), 4); }
}
// ordinary enemies are drawn once per kind, size and facing into small pictures (6 walk frames) and then stamped
const SPR = new Map(); let sprS = 0;
function sprite(ty, el, dir, f) {
  const sc = clamp(Math.round(ZOOM * DPR * 2) / 2, 1, 3); if (sc !== sprS) { SPR.clear(); sprS = sc; }
  const k = ty + (el ? 'e' : '') + (dir < 0 ? 'l' : 'r') + f; let s = SPR.get(k);
  if (!s) {
    const R = ET[ty].r * (el ? 1.35 : 1), half = Math.ceil(R * 2.1 + 12), c = document.createElement('canvas'); c.width = c.height = Math.ceil(half * 2 * sc);
    const keep = ctx; ctx = c.getContext('2d'); ctx.setTransform(sc, 0, 0, sc, half * sc, half * sc);
    try { drawEnemy({ ty, x: 0, y: 0, r: R, dir, bits: el ? 32 : 0, id: 0, fl: 0, hp: 1, mh: 1 }, f * .09, 0, true); } finally { ctx = keep; }
    s = { c, half }; SPR.set(k, s);
  }
  return s;
}
function drawFast(e, t, now) {
  let bits = e.bits != null ? e.bits : bitsOf(e); const L = LOOK[e.ty], stun = bits & 8, R = e.r;
  if (stun && L.shield) return drawEnemy(e, t, now);     // show the shield dropped
  const ph = stun ? 0 : Math.floor((t * 7 + e.id * .37) % 10), s = sprite(e.ty, bits & 32, e.dir || 1, ph < 6 ? ph : 10 - ph);
  if (bits & 512) { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(e.x, e.y + R * .8, R * .8, R * .3); ctx.fill(); ctx.drawImage(s.c, e.x - s.half * 1.15, e.y - 34 - s.half * 1.15, s.half * 2.3, s.half * 2.3); return; }
  ctx.drawImage(s.c, e.x - s.half, e.y - s.half, s.half * 2, s.half * 2);
  if (FXQ === 0) bits &= ~(1 | 2 | 4 | 16);     // low effects: no status marks on ordinary enemies (the biggest cost late on)
  if (!(bits & 95) && !e.fl && !(e.hp < e.mh && (e.ty === 'brute' || e.ty === 'charger'))) return;
  ctx.save(); ctx.translate(e.x, e.y + (L.ghost ? -6 : 0));
  if ((bits & 64) && Math.sin(now * 30) > 0) { ctx.globalAlpha = .55; ctx.fillStyle = '#fff0f0'; ell(0, 0, R, R * .92); ctx.fill(); ctx.globalAlpha = 1; }
  statusFx(e, R, bits, now, stun); ctx.restore();
}
function drawHero(p, i, t, isMe) {
  const H = HERO[p.h] || HERO.ranger, [c1, c2] = H.c;
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 14, 15, 5); ctx.fill();
  if (!p.dn) { ctx.strokeStyle = PCOL[i][0]; ctx.lineWidth = 2.5; ell(0, 14, 17, 6); ctx.stroke(); }
  if (p.sk && p.sk.frosty && !p.dn) { ctx.fillStyle = 'rgba(160,220,255,.08)'; ctx.strokeStyle = 'rgba(160,220,255,.3)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 4, frostyOf(p.sk.frosty).r, 0, TAU); ctx.fill(); ctx.stroke(); }
  if (p.sh && !p.dn) { ctx.strokeStyle = 'rgba(120,220,255,.75)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, -2, 24, 0, TAU); ctx.stroke(); }
  if (p.iv && !p.dn) { ctx.strokeStyle = 'rgba(190,240,255,.9)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, -2, 26, 0, TAU); ctx.stroke(); ctx.globalAlpha = .55; }
  if (p.dn) { ctx.rotate(Math.PI / 2); ctx.globalAlpha = .6; }
  const st = p.dn ? 0 : Math.sin(t * 14) * (p.moving ? 2.5 : 0);
  ctx.lineWidth = 2.5; ctx.strokeStyle = '#141008';
  ctx.fillStyle = c2; ctx.fillRect(-8, 8 + st, 6, 7); ctx.fillRect(2, 8 - st, 6, 7);
  ctx.fillStyle = c1; ctx.beginPath(); ctx.roundRect(-13, -14, 26, 25, 8); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#20242c'; ctx.beginPath(); ctx.roundRect(-9, -9, 18, 9, 4); ctx.fill();
  ctx.fillStyle = '#7ff0ff'; ctx.fillRect(-6, -7, 5, 3);
  drawHat(p.h, t);
  ctx.save(); ctx.rotate(p.a); ctx.fillStyle = '#3a3f4a'; ctx.fillRect(8, -3, 16, 6); ctx.strokeRect(8, -3, 16, 6); ctx.restore();
  ctx.globalAlpha = 1; ctx.restore();
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.font = '700 11px "Baloo 2",sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = PCOL[i][0]; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.lineWidth = 3;
  ctx.strokeText(p.n, 0, -40); ctx.fillText(p.n, 0, -40);
  ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(-16, 19, 32, 4); ctx.fillStyle = '#ff5d5d'; ctx.fillRect(-16, 19, 32 * clamp(p.hp / p.mh, 0, 1), 4);
  if (p.dn) { ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(0, 0, 30, 0, TAU); ctx.stroke(); ctx.strokeStyle = '#7dff9a'; ctx.beginPath(); ctx.arc(0, 0, 30, -Math.PI / 2, -Math.PI / 2 + TAU * p.rv); ctx.stroke(); ctx.setLineDash([4, 6]); ctx.strokeStyle = 'rgba(125,255,154,.5)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 60, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
  ctx.restore();
  const ol = p.sk.orbit || 0;
  if (ol && !p.dn) { const n = orbitOf(ol).n; for (let k = 0; k < n; k++) { const a = t * 3.2 + k * TAU / n, x = p.x + Math.cos(a) * 74, y = p.y + Math.sin(a) * 74; ctx.save(); ctx.translate(x, y); ctx.rotate(t * 14); ctx.fillStyle = '#d9dde3'; ctx.strokeStyle = '#3a3f4a'; ctx.lineWidth = 2; ctx.beginPath(); for (let j = 0; j < 16; j++) { const rr = j % 2 ? 9 : 13; ctx.lineTo(Math.cos(j * TAU / 16) * rr, Math.sin(j * TAU / 16) * rr); } ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#3a3f4a'; ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.fill(); ctx.restore(); } }
  if ((p.sk.drone || 0) && !p.dn) { const x = p.x + Math.cos(t * 2 + i) * 26, y = p.y - 30 + Math.sin(t * 3) * 4; ctx.fillStyle = '#5b6270'; ctx.strokeStyle = '#141008'; ctx.lineWidth = 2; ell(x, y, 9, 5); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#7ff0ff'; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, TAU); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x - 11, y - 6); ctx.lineTo(x + 11, y - 6); ctx.stroke(); }
}
// level colors: 2 green, 3 blue, 4 purple, 5 red, 6 gold plated
const LVC = ['#141008', '#141008', '#3fbf5a', '#2f8fe8', '#a35cf0', '#ef4a3a', '#e8b820'];
const GOLD = new Map();
function drawBld(b, now, raw) {
  if (b.gh && !raw) { ctx.save(); ctx.globalAlpha = .5; drawBld(b, now, true); ctx.restore(); return; }     // a guest's tap the host has not answered yet
  if (!raw && b.lv >= MAX_LV) return goldBld(b, now);
  const oc = PCOL[b.o] ? PCOL[b.o][0] : '#ccc', lc = LVC[Math.min(b.lv, MAX_LV)] || LVC[1];
  ctx.save(); ctx.translate(b.x, b.y);
  if (b.lv > 1) { ctx.fillStyle = lc + '70'; ell(0, 6, 25, 11); ctx.fill(); ctx.strokeStyle = lc; ctx.lineWidth = 3; ctx.stroke(); }
  ctx.lineWidth = b.lv > 1 ? 3 : 2.5; ctx.strokeStyle = b.lv > 1 ? lc : '#141008';
  if (b.k === 'wall') { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 12, 20, 6); ctx.fill(); ctx.fillStyle = '#a8916a'; ctx.beginPath(); ctx.roundRect(-18, -20, 36, 32, 5); ctx.fill(); ctx.stroke(); ctx.strokeStyle = '#6e5b3c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-18, -9); ctx.lineTo(18, -9); ctx.moveTo(-18, 2); ctx.lineTo(18, 2); ctx.moveTo(0, -20); ctx.lineTo(0, -9); ctx.moveTo(-9, -9); ctx.lineTo(-9, 2); ctx.moveTo(9, -9); ctx.lineTo(9, 2); ctx.moveTo(0, 2); ctx.lineTo(0, 12); ctx.stroke(); ctx.fillStyle = oc; ctx.fillRect(-18, -23, 36, 4); }
  else if (b.k === 'tower') { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 10, 18, 6); ctx.fill(); ctx.fillStyle = '#8b6b45'; ctx.beginPath(); ctx.moveTo(-14, 10); ctx.lineTo(-9, -22); ctx.lineTo(9, -22); ctx.lineTo(14, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = oc; ctx.beginPath(); ctx.roundRect(-12, -32, 24, 12, 3); ctx.fill(); ctx.stroke(); ctx.save(); ctx.translate(0, -26); ctx.rotate(b.a); ctx.fillStyle = '#3a3f4a'; ctx.fillRect(4, -2.5, 14, 5); ctx.restore(); }
  else if (b.k === 'trap') { ctx.fillStyle = 'rgba(40,50,60,.75)'; ell(0, 0, b.r || 34, (b.r || 34) * .55); ctx.fill(); ctx.strokeStyle = oc; ctx.lineWidth = 2; ctx.stroke(); ctx.strokeStyle = `rgba(127,240,255,${.5 + .5 * Math.sin(now * 8 + b.id)})`; ctx.lineWidth = 2; bolt(-20, 0, 20, 0, Math.floor(now * 10) + b.id, 10, 5); ctx.stroke(); }
  else if (b.k === 'pit') { const f = .6 + .3 * Math.sin(now * 10 + b.id); ctx.fillStyle = '#2a1a10'; ell(0, 0, 38, 21); ctx.fill(); ctx.strokeStyle = oc; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = `rgba(255,100,20,${f})`; ell(0, 0, 30, 16); ctx.fill(); ctx.fillStyle = `rgba(255,220,80,${f})`; for (let i = 0; i < 4; i++) { const x = -18 + i * 12, h = 10 + 8 * Math.sin(now * 12 + i * 1.7 + b.id); ctx.beginPath(); ctx.moveTo(x - 4, 2); ctx.quadraticCurveTo(x, -h, x + 4, 2); ctx.fill(); } }
  else if (b.k === 'cannon') { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 10, 19, 6); ctx.fill(); ctx.fillStyle = '#6d5a3c'; ctx.beginPath(); ctx.roundRect(-16, -6, 32, 16, 4); ctx.fill(); ctx.stroke(); ctx.save(); ctx.translate(0, -8); ctx.rotate(b.a || 0); ctx.fillStyle = '#3a3f48'; ctx.beginPath(); ctx.roundRect(-4, -7, 26, 14, 5); ctx.fill(); ctx.stroke(); ctx.restore(); ctx.fillStyle = '#4a505a'; ctx.beginPath(); ctx.arc(0, -8, 10, 0, TAU); ctx.fill(); ctx.stroke(); ctx.fillStyle = oc; ctx.fillRect(-16, 6, 32, 3); }
  else if (b.k === 'zap') { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 10, 14, 5); ctx.fill(); ctx.fillStyle = '#5a5f6b'; ctx.beginPath(); ctx.moveTo(-9, 10); ctx.lineTo(-3, -24); ctx.lineTo(3, -24); ctx.lineTo(9, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); const g = .6 + .4 * Math.sin(now * 9 + b.id); ctx.fillStyle = `rgba(190,150,255,${g})`; ctx.beginPath(); ctx.arc(0, -30, 8, 0, TAU); ctx.fill(); ctx.stroke(); ctx.strokeStyle = `rgba(255,240,140,${g})`; ctx.lineWidth = 2; bolt(-6, -34, 7, -40, (now * 20 | 0) + b.id, 6, 3); ctx.stroke(); ctx.fillStyle = oc; ctx.fillRect(-8, 4, 16, 3); }
  else if (b.k === 'mine') { ctx.fillStyle = '#2e2a22'; ell(0, 0, 14, 8); ctx.fill(); ctx.strokeStyle = oc; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = Math.sin(now * 8 + b.id) > 0 ? '#ff3b3b' : '#5a1010'; ctx.beginPath(); ctx.arc(0, -2, 3, 0, TAU); ctx.fill(); }
  else if (b.k === 'banner') { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 10, 12, 4); ctx.fill(); ctx.fillStyle = '#6b4a2a'; ctx.fillRect(-2, -40, 4, 50); ctx.strokeRect(-2, -40, 4, 50); const w = Math.sin(now * 6 + b.id) * 3; ctx.fillStyle = oc; ctx.beginPath(); ctx.moveTo(2, -40); ctx.quadraticCurveTo(14, -38 + w, 26, -36); ctx.lineTo(24, -26 + w); ctx.quadraticCurveTo(13, -24 - w, 2, -24); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.globalAlpha = .12; ctx.fillStyle = oc; ell(0, 6, 170, 95); ctx.fill(); ctx.globalAlpha = 1; }
  else if (b.k === 'gold') { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 10, 20, 6); ctx.fill(); ctx.fillStyle = '#7a5b3a'; ctx.beginPath(); ctx.moveTo(-19, 10); ctx.quadraticCurveTo(0, -26, 19, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#2a1d10'; ctx.beginPath(); ctx.arc(0, 4, 7, Math.PI, 0); ctx.fill(); ctx.fillStyle = '#ffd23f'; for (const [x, y] of [[-9, -2], [8, -6], [3, -12]]) { ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill(); } ctx.fillStyle = oc; ctx.fillRect(-18, 8, 36, 3); }
  else { const col = b.k === 'frost' ? '#9fe4ff' : '#7dff9a'; ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 10, 14, 5); ctx.fill(); ctx.fillStyle = '#6b5a45'; ctx.beginPath(); ctx.roundRect(-7, -20, 14, 30, 3); ctx.fill(); ctx.stroke(); ctx.fillStyle = col; ctx.globalAlpha = .3; ctx.beginPath(); ctx.arc(0, -27, 15, 0, TAU); ctx.fill(); ctx.globalAlpha = 1; ctx.beginPath(); if (b.k === 'frost') { ctx.moveTo(0, -38); ctx.lineTo(9, -26); ctx.lineTo(0, -16); ctx.lineTo(-9, -26); } else { ctx.arc(-4, -30, 6, 0, TAU); ctx.arc(4, -30, 6, 0, TAU); ctx.moveTo(-10, -28); ctx.lineTo(0, -16); ctx.lineTo(10, -28); } ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0; ctx.stroke(); ctx.fillStyle = oc; ctx.fillRect(-7, 4, 14, 3); if (b.k === 'heal') { ctx.strokeStyle = `rgba(125,255,154,${.15 + .1 * Math.sin(now * 3)})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 120, 0, TAU); ctx.stroke(); } }
  if (b.k === 'trap' && b.uses === 0) { ctx.globalAlpha = .6; ctx.fillStyle = '#000'; ell(0, 0, 34, 19); ctx.fill(); ctx.globalAlpha = 1; }
  if (!raw) bldTop(b);
  ctx.restore();
}
function bldTop(b) {     // hit flash and HP bar (ctx at the building)
  if (b.fl) { ctx.globalAlpha = .5; ctx.fillStyle = '#fff'; ctx.fillRect(-18, -30, 36, 40); ctx.globalAlpha = 1; }
  if (BLD[b.k].hp && b.hp < b.mh) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(-16, 14, 32, 4); ctx.fillStyle = '#ffd23f'; ctx.fillRect(-16, 14, 32 * clamp(b.hp / b.mh, 0, 1), 4); }
}
// a max-level building: drawn into its own small picture, covered in gold with a moving shine (redrawn a few times a second)
function goldBld(b, now) {
  const sc = Math.min(1.5, ZOOM * DPR), still = b.k === 'wall' || b.k === 'gold' || b.k === 'mine';
  let g = GOLD.get(b.id);
  if (!g || g.sc !== sc || g.k !== b.k || now - g.t > (still ? .25 : .08)) {
    if (!g || g.sc !== sc) { const c = document.createElement('canvas'); c.width = c.height = Math.ceil(110 * sc); g = { c, sc }; GOLD.set(b.id, g); }
    g.t = now; g.k = b.k; const x = g.c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, g.c.width, g.c.height); x.setTransform(sc, 0, 0, sc, 55 * sc, 70 * sc);
    const keep = ctx; ctx = x; try { drawBld(Object.assign({}, b, { x: 0, y: 0, fl: 0 }), now, true); } finally { ctx = keep; }
    x.globalCompositeOperation = 'source-atop'; const gr = x.createLinearGradient(-40, -60, 40, 30); gr.addColorStop(0, 'rgba(255,240,150,.78)'); gr.addColorStop(.5, 'rgba(232,170,30,.62)'); gr.addColorStop(1, 'rgba(150,95,10,.68)'); x.fillStyle = gr; x.fillRect(-55, -70, 110, 110);
    const sh = ((now * .5 + b.id * .37) % 1.8) * 130 - 80; x.fillStyle = 'rgba(255,255,230,.6)'; x.beginPath(); x.moveTo(sh - 30, -70); x.lineTo(sh - 14, -70); x.lineTo(sh + 30, 40); x.lineTo(sh + 14, 40); x.closePath(); x.fill();
    x.globalCompositeOperation = 'source-over';
  }
  g.u = now; ctx.drawImage(g.c, b.x - 55, b.y - 70, 110, 110);
  if (Math.sin(now * 2.3 + b.id * 1.7) > .9) { ctx.fillStyle = '#fffbe0'; ctx.font = '13px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦', b.x + 13 * Math.sin(b.id * 2.1), b.y - 26 + 6 * Math.cos(b.id)); }
  ctx.save(); ctx.translate(b.x, b.y); bldTop(b); ctx.restore();
  if (b.lv > MAX_LV) { ctx.font = '800 12px "Baloo 2",sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.8)'; const t = '★' + (b.lv - MAX_LV); ctx.strokeText(t, b.x, b.y + 30); ctx.fillStyle = '#ffe27a'; ctx.fillText(t, b.x, b.y + 30); }
  if (GOLD.size > 300) { for (const g of GOLD.values()) g.c.width = 0; GOLD.clear(); }
}
function drawUnit(u, t) {
  const c = PCOL[u.o] || PCOL[0]; ctx.save(); ctx.translate(u.x, u.y);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(0, 10, 10, 4); ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = '#141008'; ctx.fillStyle = c[0]; ctx.beginPath(); ctx.roundRect(-8, -7, 16, 16, 5); ctx.fill(); ctx.stroke();
  if (u.k === 'merc') { ctx.fillStyle = '#5a6248'; ctx.beginPath(); ctx.arc(0, -8, 8, Math.PI, 0); ctx.fill(); ctx.stroke(); ctx.save(); ctx.rotate(u.a || 0); ctx.fillStyle = '#2a2f38'; ctx.fillRect(4, -2, 13, 4); ctx.restore(); }
  else { ctx.fillStyle = '#ffc23d'; ctx.beginPath(); ctx.arc(0, -8, 8, Math.PI, 0); ctx.fill(); ctx.stroke(); ctx.fillRect(-10, -9, 20, 2.5); ctx.strokeStyle = '#9aa0a8'; ctx.lineWidth = 3; const sw = Math.sin(t * 12) * .7; ctx.beginPath(); ctx.moveTo(8, 2); ctx.lineTo(8 + Math.cos(sw - .8) * 10, 2 + Math.sin(sw - .8) * 10); ctx.stroke(); }
  if (u.fl) { ctx.globalAlpha = .6; ctx.fillStyle = '#fff'; ctx.fillRect(-9, -16, 18, 26); ctx.globalAlpha = 1; }
  if (u.hp < u.mh) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(-10, 13, 20, 3); ctx.fillStyle = '#7dff9a'; ctx.fillRect(-10, 13, 20 * clamp(u.hp / u.mh, 0, 1), 3); }
  ctx.restore();
}
function drawHat(h, t) {
  ctx.lineWidth = 2; ctx.strokeStyle = '#141008';
  switch (h) {
    case 'ranger': ctx.fillStyle = '#2f5e1c'; ctx.beginPath(); ctx.moveTo(-14, -10); ctx.quadraticCurveTo(0, -26, 14, -10); ctx.lineTo(10, -13); ctx.quadraticCurveTo(0, -20, -10, -13); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#c94'; ctx.fillRect(10, -24, 3, 12); break;
    case 'engineer': ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(0, -13, 12, Math.PI, 0); ctx.fill(); ctx.stroke(); ctx.fillRect(-15, -14, 30, 3); ctx.strokeRect(-15, -14, 30, 3); ctx.fillStyle = '#a8770f'; ctx.fillRect(-1.5, -24, 3, 10); break;
    case 'frost': ctx.fillStyle = '#2f7fb0'; ctx.beginPath(); ctx.moveTo(-13, -12); ctx.lineTo(3, -36); ctx.lineTo(13, -12); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#e8f8ff'; ctx.beginPath(); ctx.arc(3, -36, 3, 0, TAU); ctx.fill(); break;
    case 'pyro': for (let k = 0; k < 3; k++) { ctx.fillStyle = k === 1 ? '#ffd23f' : '#ff6a1a'; const x = (k - 1) * 7, hh = 12 + 4 * Math.sin(t * 12 + k * 2); ctx.beginPath(); ctx.moveTo(x - 5, -12); ctx.quadraticCurveTo(x, -12 - hh * 1.6, x + 5, -12); ctx.fill(); } break;
    case 'knight': ctx.fillStyle = '#8b929c'; ctx.beginPath(); ctx.arc(0, -12, 13, Math.PI, 0); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#d33'; ctx.beginPath(); ctx.moveTo(0, -25); ctx.quadraticCurveTo(10, -34, 14, -22); ctx.quadraticCurveTo(6, -26, 0, -22); ctx.fill(); break;
    case 'storm': ctx.fillStyle = '#5c3aa8'; ctx.beginPath(); ctx.moveTo(-15, -11); ctx.lineTo(15, -11); ctx.lineTo(6, -16); ctx.lineTo(-2, -32); ctx.lineTo(-6, -16); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#ffe27a'; ctx.beginPath(); ctx.moveTo(0, -27); ctx.lineTo(-3, -20); ctx.lineTo(1, -20); ctx.lineTo(-2, -14); ctx.lineTo(4, -22); ctx.lineTo(0, -22); ctx.closePath(); ctx.fill(); break;
    case 'medic': ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(-11, -22, 22, 10, 4); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#d33'; ctx.fillRect(-1.5, -21, 3, 8); ctx.fillRect(-4, -18.5, 8, 3); break;
  }
}
function bolt(x1, y1, x2, y2, seed, jag = 18, n = 7) {
  let s = seed; const rnd2 = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  ctx.beginPath(); ctx.moveTo(x1, y1);
  for (let i = 1; i < n; i++) { const k = i / n; ctx.lineTo(x1 + (x2 - x1) * k + (rnd2() - .5) * jag, y1 + (y2 - y1) * k + (rnd2() - .5) * jag); }
  ctx.lineTo(x2, y2);
}
function render(view, meIdx) {
  const now = performance.now() / 1000, t = view.T;
  const me = view.P[meIdx] || view.P[0];
  if (now < quakeUntil) shake = Math.max(shake, 6); const shk = fxMode === 'low' ? .35 : 1;
  let sx = 0, sy = 0; if (shake > 0) { sx = rnd(-shake, shake) * shk; sy = rnd(-shake, shake) * shk; shake *= .86; if (shake < .4) shake = 0; }
  const cx = me.x, cy = me.y, Z = ZOOM; lastCam.x = cx; lastCam.y = cy;
  ctx.setTransform(DPR * Z, 0, 0, DPR * Z, DPR * (W / 2 - cx * Z + sx), DPR * (H / 2 - cy * Z + sy));
  const vw = W / Z, vh = H / Z, L = cx - vw / 2 - 40, T = cy - vh / 2 - 40;
  checkGfx(now); ctx.fillStyle = pat; ctx.fillRect(L, T, vw + 80, vh + 80);
  const inView = (x, y, m = 60) => x > L - m && x < L + vw + 80 + m && y > T - m && y < T + vh + 80 + m;
  const P = view.P, duo = P.length === 2 && !P[0].dn && !P[1].dn, pd = duo ? Math.hypot(P[0].x - P[1].x, P[0].y - P[1].y) : 0;
  // fire patches and auras on the ground
  for (const f of view.patches) { if (!inView(f.x, f.y)) continue; if (!FXQ) { ctx.fillStyle = 'rgba(255,120,30,.35)'; ell(f.x, f.y, 22, 13); ctx.fill(); continue; } const fl = .5 + .2 * Math.sin(now * 12 + f.x); ctx.fillStyle = `rgba(255,110,30,${.32 * fl + .1})`; ell(f.x, f.y, 24, 14); ctx.fill(); ctx.fillStyle = `rgba(255,210,63,${.35 * fl})`; ell(f.x, f.y, 11, 6); ctx.fill(); }
  P.forEach(p => { const g = p.sk.guard || 0; if (!g || p.dn || P.length < 2) return; const r = guardOf(g).r; ctx.fillStyle = 'rgba(125,255,154,.07)'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill(); ctx.strokeStyle = `rgba(125,255,154,${.25 + .1 * Math.sin(now * 3)})`; ctx.lineWidth = 2; ctx.stroke(); });
  // gems
  for (const g of view.gems) { if (!inView(g.x, g.y)) continue; if (g.coin) { ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#8a5a00'; ctx.lineWidth = 1.5; ell(g.x, g.y, 5, 5); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#fff3b0'; ctx.fillRect(g.x - 1, g.y - 3, 2, 5); continue; } const s = g.big ? 8 : 5; ctx.fillStyle = g.heal ? '#ff5d7a' : g.big ? '#5fd0ff' : '#5ee07a'; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 1.5; ctx.beginPath(); if (g.heal) { ctx.arc(g.x - 3, g.y - 2, 4, 0, TAU); ctx.arc(g.x + 3, g.y - 2, 4, 0, TAU); ctx.moveTo(g.x - 7, g.y); ctx.lineTo(g.x, g.y + 7); ctx.lineTo(g.x + 7, g.y); } else { ctx.moveTo(g.x, g.y - s); ctx.lineTo(g.x + s * .75, g.y); ctx.lineTo(g.x, g.y + s); ctx.lineTo(g.x - s * .75, g.y); ctx.closePath(); } ctx.fill(); ctx.stroke(); }
  // telegraphs, frost rings, blasts under the bodies
  for (const f of fxAll) {
    const k = (now - f.t0) / f.life; if (k > 1) continue;
    if (f.k === 'aim') { ctx.strokeStyle = `rgba(255,40,40,${.25 + .6 * k})`; ctx.lineWidth = 1.5 + 3 * k; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + Math.cos(f.a) * 900, f.y + Math.sin(f.a) * 900); ctx.stroke(); continue; }
    if (f.k === 'w' && f.q) { ctx.fillStyle = `rgba(90,50,20,${.25 + .25 * k})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, TAU); ctx.fill(); ctx.strokeStyle = `rgba(255,150,50,${.5 + .5 * k})`; ctx.lineWidth = 2.5; ctx.stroke(); ctx.lineWidth = 3 + 2 * k; for (let j = 0; j < 5; j++) { const a = j * TAU / 5 + f.seed; bolt(f.x, f.y, f.x + Math.cos(a) * f.r, f.y + Math.sin(a) * f.r, f.seed + j, 12, 4); ctx.stroke(); } ctx.fillStyle = `rgba(255,120,30,${.3 * k})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * k, 0, TAU); ctx.fill(); continue; }
    if (f.k === 'w') { ctx.fillStyle = `rgba(255,40,40,${.12 + .2 * k})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, TAU); ctx.fill(); ctx.strokeStyle = 'rgba(255,60,60,.85)'; ctx.lineWidth = 3; ctx.stroke(); ctx.fillStyle = 'rgba(255,60,60,.35)'; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * k, 0, TAU); ctx.fill(); }
    if (f.k === 'v') { const c = f.g ? '125,255,154' : '160,230,255'; ctx.strokeStyle = `rgba(${c},${1 - k})`; ctx.lineWidth = 6 * (1 - k) + 1; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (.3 + .7 * k), 0, TAU); ctx.stroke(); ctx.fillStyle = `rgba(${c},${.18 * (1 - k)})`; ctx.fill(); }
    if (f.k === 'b') { ctx.fillStyle = `rgba(255,${180 - 120 * k | 0},40,${.75 * (1 - k)})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (.5 + .5 * k), 0, TAU); ctx.fill(); ctx.fillStyle = `rgba(255,255,220,${Math.max(0, 1 - k * 2)})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * .35 * (1 - k), 0, TAU); ctx.fill(); }
    if (f.k === 'hpr') { ctx.strokeStyle = `rgba(80,255,180,${1 - k})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(f.x, f.y, 170 * k, 0, TAU); ctx.stroke(); }
    if (f.k === 'rxr') { ctx.strokeStyle = f.c; ctx.globalAlpha = 1 - k; ctx.lineWidth = 5 * (1 - k) + 1; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (.4 + .6 * k), 0, TAU); ctx.stroke(); ctx.globalAlpha = 1; }
  }
  // the bases' plans, while you build
  if (view.wp === 'build' && view.bs) { ctx.save(); ctx.setLineDash([10, 12]); ctx.lineWidth = 2; ctx.font = '700 14px system-ui, sans-serif'; ctx.textAlign = 'center';
    view.bs.forEach((b, j) => { if (!inView(b[0], b[1], 360)) return; ctx.strokeStyle = 'rgba(255,230,140,.35)'; ctx.beginPath(); ctx.arc(b[0], b[1], 300, 0, TAU); ctx.stroke(); ctx.fillStyle = 'rgba(255,230,140,.7)'; ctx.fillText(`🏰 ${j + 1} · ${LAYN[LANG][b[2]] ? LAYN[LANG][b[2]][0] : ''}`, b[0], b[1] - 305); });
    ctx.restore(); }
  // ground buildings
  for (const b of view.structs) { if (!inView(b.x, b.y) || BLD[b.k].solid) continue; drawBld(b, now); }
  // turrets
  for (const u of view.turrets) { if (!inView(u.x, u.y)) continue; ctx.strokeStyle = '#141008'; ctx.lineWidth = 2; ctx.fillStyle = '#4a4f5a'; ctx.beginPath(); ctx.moveTo(u.x - 10, u.y + 8); ctx.lineTo(u.x, u.y - 4); ctx.lineTo(u.x + 10, u.y + 8); ctx.stroke(); ctx.fillStyle = PCOL[u.o] ? PCOL[u.o][0] : '#ccc'; ctx.beginPath(); ctx.arc(u.x, u.y - 8, 8, 0, TAU); ctx.fill(); ctx.stroke(); ctx.save(); ctx.translate(u.x, u.y - 8); ctx.rotate(u.a); ctx.fillStyle = '#3a3f4a'; ctx.fillRect(4, -2.5, 12, 5); ctx.restore(); }
  // link line and lightning tether between the heroes
  // a friend is down: a green line from the one standing to them, so you can find them and revive them
  if (P.length === 2 && P[0].dn !== P[1].dn) { const up = P[0].dn ? P[1] : P[0], dn = P[0].dn ? P[0] : P[1]; ctx.setLineDash([10, 9]); ctx.lineDashOffset = now * 40; ctx.strokeStyle = 'rgba(125,255,154,.75)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(up.x, up.y); ctx.lineTo(dn.x, dn.y); ctx.stroke(); ctx.setLineDash([]);
    const pr = 26 + 8 * Math.sin(now * 6); ctx.strokeStyle = 'rgba(125,255,154,.9)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(dn.x, dn.y, pr, 0, TAU); ctx.stroke(); }
  else if (duo && view.ln) { ctx.setLineDash([6, 8]); ctx.lineDashOffset = -now * 30; ctx.strokeStyle = 'rgba(255,214,90,.7)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.stroke(); ctx.setLineDash([]); }
  if (duo) { const n = Math.max(P[0].sk.tether || 0, P[1].sk.tether || 0); if (n && pd <= tetherOf(n).len) { const sd = Math.floor(now * 20); ctx.strokeStyle = 'rgba(120,240,255,.55)'; ctx.lineWidth = 9; bolt(P[0].x, P[0].y, P[1].x, P[1].y, sd, 16, 12); ctx.stroke(); ctx.strokeStyle = '#eaffff'; ctx.lineWidth = 2.5; ctx.stroke(); } }
  // bodies sorted by y
  const ents = view.enemies.filter(e => inView(e.x, e.y, e.r + 40));
  P.forEach((p, i) => ents.push({ hero: 1, i, p, y: p.y }));
  for (const u of view.units || []) if (!u.dn && inView(u.x, u.y)) ents.push({ unit: 1, u, y: u.y });
  for (const b of view.structs) if (BLD[b.k].solid && inView(b.x, b.y)) ents.push({ bld: 1, b, y: b.y });
  ents.sort((a, b) => a.y - b.y);
  for (const e of ents) { if (e.hero) drawHero(e.p, e.i, t, e.i === meIdx); else if (e.bld) drawBld(e.b, now); else if (e.unit) drawUnit(e.u, t); else if (e.boss || e.ch) drawEnemy(e, t, now); else drawFast(e, t, now); }
  // bullets, enemy shots, bombs
  ctx.lineCap = 'round';
  ctx.beginPath(); for (const b of view.bullets) { if (!inView(b.x, b.y)) continue; ctx.moveTo(b.x - b.vx * .025, b.y - b.vy * .025); ctx.lineTo(b.x, b.y); }
  if (FXQ > 0) { ctx.strokeStyle = 'rgba(255,220,90,.35)'; ctx.lineWidth = 7; ctx.stroke(); } ctx.strokeStyle = '#fff6c2'; ctx.lineWidth = 3; ctx.stroke();
  const EBC = [['#b06cff', '#f0dcff'], ['#ff5fb8', '#ffe0f2'], ['#ff6a3d', '#ffe3c2']];
  for (let c = 0; c < EBC.length; c++) for (let pass = 0; pass < 2; pass++) { let any = false; ctx.beginPath(); for (const b of view.eb) { if ((b.c || 0) !== c || !inView(b.x, b.y)) continue; any = true; const r = pass ? b.r * .38 : b.r, x = pass ? b.x - b.r * .25 : b.x, y = pass ? b.y - b.r * .25 : b.y; ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); } if (any) { ctx.fillStyle = EBC[c][pass]; ctx.fill(); } }
  for (const b of view.bombs) { ctx.fillStyle = 'rgba(0,0,0,.3)'; ell(b.x, b.y + 6, 7, 3); ctx.fill(); ctx.fillStyle = '#2b2b2b'; ctx.strokeStyle = '#141008'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(b.x, b.y - b.h, 7, 0, TAU); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#ff9a3d'; ctx.beginPath(); ctx.arc(b.x + 3, b.y - b.h - 7, 2.5, 0, TAU); ctx.fill(); }
  // particles, bolts, lasers, labels
  for (const f of fxAll) {
    const age = now - f.t0, k = age / f.life; if (k > 1) continue;
    if (f.k === 'p') { ctx.globalAlpha = 1 - k; ctx.fillStyle = f.c; ctx.fillRect(f.x + f.vx * age - f.r / 2, f.y + f.vy * age + 120 * age * age - f.r / 2, f.r, f.r); ctx.globalAlpha = 1; }
    if (f.k === 'z') { ctx.strokeStyle = `rgba(120,240,255,${1 - k})`; ctx.lineWidth = 5; bolt(f.x1, f.y1, f.x2, f.y2, f.seed); ctx.stroke(); ctx.strokeStyle = `rgba(255,255,255,${1 - k})`; ctx.lineWidth = 2; ctx.stroke(); }
    if (f.k === 'l') { const c = PCOL[f.i] ? PCOL[f.i][0] : '#fff'; ctx.globalAlpha = 1 - k; ctx.strokeStyle = c; ctx.lineWidth = f.w * (1.4 - k * .6); ctx.beginPath(); ctx.moveTo(f.x1, f.y1); ctx.lineTo(f.x2, f.y2); ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = f.w * .4; ctx.stroke(); ctx.globalAlpha = 1; }
    if (f.k === 'txt') { const p = P[f.i]; if (p) { ctx.font = '800 14px "Baloo 2",sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = f.c; ctx.globalAlpha = 1 - k; ctx.fillText(f.s, p.x, p.y - 34 - 20 * k); ctx.globalAlpha = 1; } }
    if (f.k === 'lab') { ctx.font = `800 ${f.big ? 17 : 13}px "Baloo 2",sans-serif`; ctx.textAlign = 'center'; ctx.globalAlpha = Math.min(1, (1 - k) * 2); const y = f.y - 26 * Math.min(1, k * 3); ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText(f.s, f.x, y); ctx.fillStyle = f.c; ctx.fillText(f.s, f.x, y); ctx.globalAlpha = 1; }
  }
  fxAll = fxAll.filter(f => now - f.t0 < f.life);
  ctx.textAlign = 'center';
  for (const n of nums) { const k = (now - n.t0) / .7; if (k > 1) continue; ctx.globalAlpha = 1 - k * k; ctx.font = `800 ${n.c ? 17 : 12}px "Baloo 2",sans-serif`; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.75)'; const y = n.y - 8 - 22 * k; ctx.strokeText(n.d, n.x, y); ctx.fillStyle = n.c ? '#ffd23f' : '#fff'; ctx.fillText(n.d, n.x, y); }
  ctx.globalAlpha = 1; nums = nums.filter(n => now - n.t0 < .7);
  // screen space: partner arrow, hurt vignette, banners
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  P.forEach((p, i) => {
    if (i === meIdx) return; const dx = (p.x - cx) * Z, dy = (p.y - cy) * Z;
    if (Math.abs(dx) < W / 2 - 20 && Math.abs(dy) < H / 2 - 20) return;
    const a = Math.atan2(dy, dx), m = Math.min((W / 2 - 30) / Math.abs(Math.cos(a) || 1e-6), (H / 2 - 30) / Math.abs(Math.sin(a) || 1e-6));
    ctx.save(); ctx.translate(W / 2 + Math.cos(a) * m, H / 2 + Math.sin(a) * m); ctx.rotate(a); ctx.fillStyle = p.dn ? '#7dff9a' : PCOL[i][0]; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -10); ctx.lineTo(-4, 0); ctx.lineTo(-8, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    if (p.dn) { const me = P[meIdx], tx = W / 2 + Math.cos(a) * (m - 30), ty = H / 2 + Math.sin(a) * (m - 30); ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#000'; const t = '✚ ' + Math.round(Math.hypot(p.x - me.x, p.y - me.y) / 10) + ' m'; ctx.strokeText(t, tx, ty + 4); ctx.fillStyle = '#7dff9a'; ctx.fillText(t, tx, ty + 4); }
  });
  for (const e of view.enemies) { if (!(e.ch || (e.bits & 384))) continue; const dx = (e.x - cx) * Z, dy = (e.y - cy) * Z; if (Math.abs(dx) < W / 2 - 20 && Math.abs(dy) < H / 2 - 20) continue;
    const a = Math.atan2(dy, dx), m = Math.min((W / 2 - 34) / Math.abs(Math.cos(a) || 1e-6), (H / 2 - 34) / Math.abs(Math.sin(a) || 1e-6));
    ctx.save(); ctx.translate(W / 2 + Math.cos(a) * m, H / 2 + Math.sin(a) * m); ctx.font = '18px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('☠', -Math.cos(a) * 20, -Math.sin(a) * 20 + 6); ctx.rotate(a); ctx.fillStyle = '#ff3b6b'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -10); ctx.lineTo(-4, 0); ctx.lineTo(-8, 10); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore(); }
  const hk = now - hurtFlash; if (hk < .3) { const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .3, W / 2, H / 2, Math.max(W, H) * .7); g.addColorStop(0, 'rgba(255,0,0,0)'); g.addColorStop(1, `rgba(255,0,0,${.35 * (1 - hk / .3)})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
  const small = W < 600, bLife = small ? 1.8 : 2.6;     // on phones: smaller, shorter, at most two, never wider than the screen
  banners = banners.filter((b, j) => now - b.t0 < bLife && banners.findIndex(c => c.s === b.s) === j); if (small && banners.length > 2) banners = banners.slice(-2);
  banners.forEach((b, j) => { const bk = now - b.t0; ctx.globalAlpha = Math.min(1, (bLife - bk) * 2) * (.65 + .35 * Math.sin(bk * 12)); let fs = small ? Math.min(24, W / 14) : Math.min(46, W / 11); ctx.font = `800 ${fs}px "Baloo 2",sans-serif`; const tw = ctx.measureText(b.s).width; if (tw > W * .92) { fs *= W * .92 / tw; ctx.font = `800 ${fs}px "Baloo 2",sans-serif`; } ctx.textAlign = 'center'; ctx.lineWidth = small ? 4 : 6; ctx.strokeStyle = '#000'; const y = H * (small ? .22 : .33) + j * fs * 1.25; ctx.strokeText(b.s, W / 2, y); ctx.fillStyle = b.c || '#ff4d4d'; ctx.fillText(b.s, W / 2, y); ctx.globalAlpha = 1; });
}

/* ------------------------------------------------------------------ HUD + overlays */
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
let lastOffers = '', lastEnd = '', lastBar = '';
$('#bar').innerHTML = '<i id="bldCnt"></i>' + BKEYS.map((k, i) => `<button type="button" data-k="${k}"><span>${BLD[k].ic}</span><b>${BLD[k].cost}</b><kbd>${i < 9 ? i + 1 : i === 9 ? 0 : '-'}</kbd></button>`).join('');
onTap($('#readyBtn'), null, () => act({ t: 'ready' }));
onTap($('#sellBtn'), null, () => act({ t: 'sell' }));
let shopOpen = false, lastShop = '';
onTap($('#shopBtn'), null, () => { shopOpen = !shopOpen; lastShop = ''; });
onTap($('#shopX'), null, () => { shopOpen = false; });
onTap($('#shopList'), 'button', b => { if (b.dataset.wa != null) return act({ t: 'wauto' }); if (b.dataset.i && !b.disabled) act({ t: 'buy', k: b.dataset.i }); });
$('#shop').onpointerdown = e => e.stopPropagation();
// Phones have no hover, so the first tap on a building button explains it and the second tap builds.
const TOUCH = matchMedia('(hover: none)').matches;
let armK = null, armT = 0, infoUntil = 0, infoSrc = null, hudCtx = null, lastCam = { x: 0, y: 0 };
function bldLine(k, lv, owner) {
  const N = BNAME[LANG][k];
  return `<span class="bi">${BLD[k].ic}</span><b>${esc(N[0])}${lv ? ' · ' + esc(U('lvlN', { l: lv })) : ''}${owner ? ' · ' + esc(U('ofP', { p: owner })) : ''}</b> ${esc(N[1])}`;
}
function showInfo(html) { const el = $('#bldInfo'); el.innerHTML = html; el.hidden = false; infoUntil = performance.now() + 5000; document.body.classList.add('binfo'); }
function barTip(k, hint) {
  const h = hudCtx; if (!h) return showInfo(bldLine(k));
  const j = BKEYS.indexOf(k), u = h.ups[j], c = u ? upCost(k, h.p.h, u.lv) : bCost(k, h.p.h);
  let note = '';
  if (u && u.lv >= maxLv(k)) note = U('maxed');
  else if (!u && h.nMine >= h.cap) note = U('noSlot', { n: h.nMine, m: h.cap });
  else if ((h.p.gd | 0) < c) note = U('needGold', { c });
  else if (hint) note = u ? U('tapUp', { l: u.lv + 1, c }) : U('tapBuild', { c });
  showInfo(bldLine(k, u ? u.lv : 0) + (note ? `<i>${esc(note)}</i>` : ''));
}
// A tap counts on finger-up over the same control, read from a parent that is never redrawn: a click needs
// down and up on the very same element, so a redraw in between, or a second finger on the stick, used to eat taps.
function onTap(el, sel, fn) {
  // Touch: a finger that lifts within 18 px and 0.9 s of where it went down is a tap, even if the browser already
  // took the drift as the start of a scroll (the build bar, the shop and the skill cards all scroll on small
  // phones, and a scroll cancels the click). The control is looked up under the finger, so a redraw is fine too.
  let t = 0, tc = null;
  const find = (n) => { const m = n && n.closest ? (sel ? n.closest(sel) : (el.contains(n) ? el : null)) : null; return m && el.contains(m) ? m : null; };
  el.addEventListener('pointerdown', e => e.stopPropagation());
  el.addEventListener('touchstart', e => { const q = e.changedTouches[0]; tc = { id: q.identifier, x: q.clientX, y: q.clientY, t: e.timeStamp || performance.now(), tg: e.target }; }, { passive: true });
  el.addEventListener('touchcancel', () => { tc = null; });
  el.addEventListener('touchend', e => {
    if (!tc) return; const st = tc;
    for (const q of e.changedTouches) if (q.identifier === st.id) {
      tc = null; if (Math.hypot(q.clientX - st.x, q.clientY - st.y) > 18 || (e.timeStamp || performance.now()) - st.t > 1500) return;
      const m = find(document.elementFromPoint(q.clientX, q.clientY)) || find(st.tg); if (!m) return;
      t = performance.now(); if (e.cancelable) e.preventDefault(); fn(m, e); return;
    }
  });
  el.addEventListener('click', e => { if (performance.now() - t < 800) return; const m = find(e.target); if (m) fn(m, e); });
}
$('#bar').querySelectorAll('button').forEach(b => {
  const k = b.dataset.k;
  if (!TOUCH) b.onmouseenter = () => barTip(k, false);
  onTap(b, null, () => {
    if (b.classList.contains('off')) { armK = null; return barTip(k, false); }
    if (TOUCH && (armK !== k || performance.now() - armT > 4000)) { armK = k; armT = performance.now(); return barTip(k, true); }
    armK = null; infoUntil = 0; infoSrc = null; act({ t: 'build', k });   // then the strip shows the building you stand on
  });
});
// tap (not drag) on a building in the field shows what it is
let tap0 = null;
cv.addEventListener('pointerdown', e => { tap0 = { x: e.clientX, y: e.clientY, t: performance.now() }; });
cv.addEventListener('pointerup', e => {
  if (!tap0 || performance.now() - tap0.t > 350 || Math.hypot(e.clientX - tap0.x, e.clientY - tap0.y) > 12 || !hudCtx) return;
  const wx = lastCam.x + (e.clientX - W / 2) / ZOOM, wy = lastCam.y + (e.clientY - H / 2) / ZOOM;
  let best = null, bd = 1e9;
  for (const st of hudCtx.view.structs) { const dx = st.x - wx, dy = st.y - 18 - wy, d = dx * dx + dy * dy; if (Math.abs(dx) < 30 && dy > -24 && dy < 44 && d < bd) { bd = d; best = st; } }
  if (best) { const P = hudCtx.view.P[best.o]; showInfo(bldLine(best.k, best.lv, best.o !== hudCtx.meIdx && P ? P.n : '') + `<i>${esc(U('standUp'))}</i>`); infoSrc = best.id; }
});
const tagHTML = k => SK[k].tags.map(g => `<span class="tg-${g}">${UL('tags')[g]}</span>`).join('');
function xCardHTML(k, n) {
  const N = XNAME[LANG][k];
  return `<button type="button" class="card x" data-k="${k}"><span class="ic">${XK[k].ic}</span><span><span class="tags"><span>∞ ${esc(U('endless'))}</span></span><h3>${esc(N[0])} · ${n}</h3><p>${N[1].replace('{a}', `<em>${xAmt(k, 1)}</em>`)} ${esc(U('xNow', { a: xAmt(k, n) }))}</p></span><span class="sel">${U('select')}</span></button>`;
}
function cardHTML(k, lv, button) {
  const mx = SK[k].max;
  return `<${button ? 'button type="button"' : 'div'} class="card ${lv === 1 ? 'new' : ''} ${SK[k].co ? 'co' : ''}" data-k="${k}"><span class="ic">${SK[k].ic}</span><span><span class="tags">${button && lv === 1 ? `<span>★ ${U('newSkill')}</span>` : ''}${tagHTML(k)}${button ? '' : `<span>${U('maxLv', { n: mx })}</span>`}</span><h3>${esc(skillName(k))}</h3><p>${skillDesc(k, lv)}</p>${button ? `<span class="pips">${Array.from({ length: mx }, (_, i) => `<i class="${i < lv - 1 ? 'on' : i === lv - 1 ? 'new' : ''}"></i>`).join('')}</span>` : ''}</span>${button ? `<span class="sel">${U('select')}</span>` : ''}</${button ? 'button' : 'div'}>`;
}
function abBtn(b, c, max, off) { const s = c > 0 ? String(Math.ceil(c)) : '', sig = s + (off ? 'x' : ''); if (b._s !== sig) { b._s = sig; b.querySelector('b').textContent = s; b.classList.toggle('cd', c > 0 || !!off); } const h = (100 * c / max).toFixed(0) + '%'; if (b._h !== h) { b._h = h; b.querySelector('i').style.height = h; } }
function hud(view, meIdx) {
  const p = view.P[meIdx]; pingHud();
  $('#xpFill').style.width = (100 * view.xp / view.nd).toFixed(1) + '%'; $('#lvl').textContent = view.lv;
  $('#hpFill').style.width = (100 * clamp(p.hp / p.mh, 0, 1)).toFixed(1) + '%'; $('#hpTxt').textContent = `${Math.max(0, Math.ceil(p.hp))}/${p.mh}`;
  const fightP = view.wp === 'fight';
  $('#clock').textContent = fightP ? U('waveLbl', { n: view.wv + 1 }) + ' · ' + (view.wt > 0 ? mmss(view.wt) : view.el != null && !(view.bh >= 0) ? U('clearLeft', { n: view.el }) : U('bossLeft')) : U('buildLbl') + ' ' + mmss(Math.max(0, view.wt));
  $('#clock').classList.toggle('build', !fightP);
  $('#kills').textContent = view.k; $('#gold').textContent = p.gd | 0;
  document.body.classList.toggle('bphase', !fightP);
  abBtn($('#dashBtn'), p.dc || 0, DASH_CD, p.dn || view.ph !== 'play'); abBtn($('#waveBtn'), p.wc || 0, WAVE_CD, p.dn || view.ph !== 'play');
  const rb = $('#readyBtn'), tip = $('#phaseTip'), cb = $('#shopBtn'); rb.hidden = cb.hidden = fightP || view.ph !== 'play';
  tip.hidden = view.ph !== 'play' || (fightP && !view.co);
  if (fightP && view.co) tip.textContent = '😌 ' + U('calmOn', { c: view.cut, n: view.cm + 1 });
  if (fightP || view.ph !== 'play') shopOpen = false;
  { const t = phoneUI() ? '🛒' : U('shopBtn'); if (cb.textContent !== t) { cb.textContent = t; cb.title = U('shopBtn'); } } cb.classList.toggle('on', shopOpen); $('#shop').hidden = !shopOpen;
  if (shopOpen) {
    const c = { D: view.D || 0, lv: view.lv, xt: view.xt || 0, bk: view.bk || 0, cm: view.cm || 0, dm: view.dm || 0, it: p.it || {}, rr: p.rr || 0 };
    const rows = IKEYS.map(k => [k, itemInfo(k, c)]), sig = LANG + JSON.stringify(rows) + (p.wa ? 'a' : 'm');
    if (sig !== lastShop) { lastShop = sig;
      $('#shopList').innerHTML = rows.map(([k, f]) => { const nm = INAME[LANG][k];
        return `<div class="item"><span class="ic">${ITEMS[k].ic}</span><span class="tx"><b>${esc(nm[0])}</b>${ITEMS[k].team ? ` <i class="tm">${esc(U('team'))}</i>` : ''}${k === 'hard' || k === 'easy' ? ` <i>${esc(U('swarmLv', { n: (f.n > 0 ? '+' : '') + f.n }))}</i>` : f.n ? ` <i>${esc((f.max >= 999 ? U('owned', { n: f.n, m: '∞' }) : U('owned', { n: f.n, m: f.max })))}</i>` : ''}<small>${esc(nm[1])}</small></span><button type="button" class="btn" data-i="${k}">${f.ok ? '🪙' + f.cost : esc(U('soldOut'))}</button></div>`; }).join('')
        + ((p.it || {}).work ? `<div class="item"><span class="ic">🤖</span><span class="tx"><b>${esc(U('wAutoT'))}</b><small>${esc(U('wAutoTip'))}</small></span><button type="button" class="btn" data-wa="1">${esc(U(p.wa ? 'on' : 'off'))}</button></div>` : ''); }
    const byK = Object.fromEntries(rows);
    for (const b of $('#shopList').querySelectorAll('button[data-i]')) { const f = byK[b.dataset.i], off = !f || !f.ok || !!p.dn || (p.gd | 0) < f.cost; if (b.disabled !== off) b.disabled = off; }
  }
  if (!fightP) { const n = (view.rd || []).filter(Boolean).length; rb.textContent = (view.rd && view.rd[meIdx] ? '✔ ' : '▶ ') + (view.P.length > 1 ? U('readyN', { a: n, b: view.P.length }) : U('ready')); rb.classList.toggle('on', !!(view.rd && view.rd[meIdx])); tip.textContent = U('buildTip'); }
  // base buttons (for players with workers, on hosts that know bases)
  { const lb = $('#layBtn'), bb = $('#baseBtn'), on = !fightP && view.ph === 'play' && !!view.bs && !!(p.it || {}).work && !p.dn;
    lb.hidden = bb.hidden = !on;
    if (on) { const bi = baseAt(view.bs, p.x, p.y), cur = bi >= 0 ? view.bs[bi][2] : view.ly || 1;
      const ph = phoneUI(), t1 = '📐 ' + (ph ? LAYS[LANG][cur] : U('layN', { n: cur, s: LAYN[LANG][cur][0] })), t2 = bi >= 0 ? '✖ ' + (ph ? 'Base ' + (bi + 1) : U('baseDel', { n: bi + 1 })) : '🏰 ' + (ph ? '+ Base' : U('baseAdd'));
      lb.title = U('layN', { n: cur, s: LAYN[LANG][cur][0] }); bb.title = bi >= 0 ? U('baseDel', { n: bi + 1 }) : U('baseAdd');
      if (lb.textContent !== t1) lb.textContent = t1; if (bb.textContent !== t2) bb.textContent = t2; lb.dataset.n = cur % LAY_N + 1; } }
  // build bar: price, or upgrade price when standing next to your own building of that kind
  const ups = BKEYS.map(k => upTarget(view.structs, meIdx, p.x, p.y, k));
  const sb = $('#sellBtn'), own = view.ph === 'play' && !p.dn ? ownAt(view.structs, meIdx, p.x, p.y) : null; sb.hidden = !own;
  if (own) { const t = '♻️ ' + U('sell', { n: refundOf(own, p.h) }); if (sb.textContent !== t) sb.textContent = t; }
  const nMine = view.structs.filter(s => s.o === meIdx).length, cap = bldCap(view.wv, p.it);
  hudCtx = { view, meIdx, p, ups, nMine, cap };
  { const el = $('#bldInfo'), nowMs = performance.now();
    if (nowMs > infoUntil) {
      if (own) { const h = bldLine(own.k, own.lv); if (infoSrc !== 'own' + own.id + ':' + own.lv + LANG) { el.innerHTML = h; infoSrc = 'own' + own.id + ':' + own.lv + LANG; } el.hidden = false; document.body.classList.add('binfo'); }
      else if (!el.hidden) { el.hidden = true; infoSrc = null; document.body.classList.remove('binfo'); }
    } }
  const bsig = (p.gd | 0) + LANG + (p.dn ? 'd' : '') + nMine + '/' + cap + ups.map(u => u ? u.id + ':' + u.lv : '-').join();
  if (bsig !== lastBar) { lastBar = bsig; const bc = $('#bldCnt'); bc.textContent = `🏗️ ${nMine}/${cap}`; bc.classList.toggle('full', nMine >= cap); bc.title = U('capTip'); $('#bar').querySelectorAll('button').forEach((b, j) => { const k = b.dataset.k, u = ups[j], c = u ? upCost(k, p.h, u.lv) : bCost(k, p.h), mx = u && u.lv >= maxLv(k), full = !u && nMine >= cap;
    b.querySelector('b').textContent = mx ? U('maxed') : (u ? '⬆' : '') + c; b.classList.toggle('up', !!u); b.classList.toggle('off', !!(p.dn || mx || full || (p.gd | 0) < c)); b.title = BNAME[LANG][k][0] + ' · ' + BNAME[LANG][k][1]; }); }
  { const ub = $('#upAllBtn'), ul = !fightP && view.ph === 'play' && !p.dn ? upList(view.structs, meIdx, p.h) : []; ub.hidden = !ul.length;
    if (ul.length) { const c = ul.reduce((a, u) => a + u.c, 0), t = phoneUI() ? `⬆ ${ul.length} · 🪙 ${kfm(c)}` : U('upAll', { n: ul.length, c }); if (ub.textContent !== t) { ub.textContent = t; ub.title = U('upAllTip'); } ub.classList.toggle('off', (p.gd | 0) < ul[0].c); } }
  $('#boss').hidden = view.bh < 0; if (view.bh >= 0) { $('#bossFill').style.width = (100 * view.bh).toFixed(1) + '%'; $('#bossName').textContent = FOES[LANG][view.bn] ? FOES[LANG][view.bn][0] : U('boss'); }
  const mate = view.P.find((q, i) => i !== meIdx), mt = $('#mate');
  let ms = ''; if (role === 'host' && S && S.parked) ms = U('waitMate', { p: S.parked.name, c: (hostCode || '').toUpperCase() }); else if (mate && conn && lastSeen && Date.now() - lastSeen > 4000) ms = U('mateAway', { p: mate.n }); else if (p.dn && mate) ms = U('youDown', { p: mate.n }); else if (mate && mate.dn) ms = U('down', { p: mate.n }); else if (mateLeft) ms = U('mateLeft', { p: mateLeft });
  mt.hidden = !ms; mt.textContent = ms;
  // level-up choice
  const pickOn = view.ph === 'pick';
  $('#pick').hidden = !pickOn;
  if (pickOn) {
    { const t = U('pickSub', { n: view.lv }) + (view.pt > 0 && !p.pk ? ' · ' + U('autoPick', { s: view.pt }) : ''); const el = $('#pickSub'); if (el.textContent !== t) el.textContent = t; }
    // rebuilding the cards under a finger loses the tap, so only rebuild when our own offer changes
    const msig = JSON.stringify([LANG, mate && mate.sk]), pm = $('#pickMate');
    if (msig !== pm._s) { pm._s = msig;
      if (mate) { const ks = Object.keys(mate.sk); pm.hidden = false; pm.innerHTML = `<b>${esc(U('mateHas', { p: mate.n }))}</b> ${ks.length ? ks.map(k => `<span title="${esc(skillName(k))}">${SK[k].ic}<sub>${mate.sk[k]}</sub></span>`).join(' ') : '–'}<br><small>${esc(U('comboTip'))}</small>`; }
      else pm.hidden = true; }
    const sig = JSON.stringify([p.of, p.pk, LANG, view.lv, p.pk ? view.P.map(q => q.pk) : 0]);
    { const rb = $('#rerollBtn'), t = '🎲 ' + U('reroll', { n: p.rr }); if (rb.textContent !== t) rb.textContent = t; rb.disabled = p.rr <= 0; }
    if (sig !== lastOffers) {
      lastOffers = sig;
      const box = $('#cards');
      if (p.pk || !p.of) { const w = view.P.find(q => !q.pk); box.innerHTML = `<p class="pick-sub">${w ? esc(U('waitMate', { p: w.n })) : ''}</p>`; $('#rerollBtn').hidden = true; }
      else {
        box.innerHTML = p.of.map(k => XK[k] ? xCardHTML(k, ((p.xs || {})[k] || 0) + 1) : cardHTML(k, (p.sk[k] || 0) + 1, true)).join('');
        $('#rerollBtn').hidden = false;
      }
    }
  } else lastOffers = '';
  // pause
  $('#pausePane').hidden = !view.pz || view.ph !== 'play';
  if (view.pz) { $('#pauseBy').textContent = view.P.length > 1 ? U('pausedBy', { p: view.pz }) : ''; $('#build').innerHTML = buildHTML(p.sk); }
  // end
  const over = view.ph === 'over'; $('#endPane').hidden = !over;
  if (over) {
    const sig = JSON.stringify([view.res, view.k, LANG]);
    if (sig !== lastEnd) { lastEnd = sig; $('#endTitle').textContent = view.res === 'win' ? '🏆 ' + U('win') : '💀 ' + U('lose'); $('#endSub').textContent = U('endSub', { b: view.bst || 0, w: Math.max(0, view.wv + 1), l: view.lv, k: view.k, c: view.cb || 0, tc: view.tc || 0 }); $('#endBuild').innerHTML = buildHTML(p.sk); if (view.res === 'win') [523, 659, 784, 1047].forEach((f, i) => tone(f, .25, 'triangle', .07, 1, i * .12)); }
  } else lastEnd = '';
}
const buildHTML = sk => Object.keys(sk).map(k => `<span>${SK[k].ic} ${esc(skillName(k))} <b>${sk[k]}</b></span>`).join('');

/* ------------------------------------------------------------------ guide */
let gTab = 0;
function foeRow(k, boss) { const L = LOOK[k === 'twins' ? 'twinA' : k], f = FOES[LANG][k]; return `<li><i class="dot" style="background:${L.b};border-color:${L.d}${boss ? ';width:22px;height:22px' : ''}"></i><span><b>${esc(f[0])}</b> ${esc(f[1])}</span></li>`; }
const heroCard = (k, sel) => `<${sel ? 'button type="button"' : 'div'} class="card hero ${sel && k === myHero ? 'sel' : ''}" data-h="${k}" style="--hc:${HERO[k].c[0]};--hd:${HERO[k].c[1]}"><span class="ic">${HERO[k].ic}</span><span><h3>${esc(HNAME[LANG][k][0])}</h3><p>${esc(HNAME[LANG][k][1])}</p></span></${sel ? 'button' : 'div'}>`;
function buildGuide() {
  $('#gTitle').textContent = U('gTitle');
  $('#gTabs').innerHTML = UL('gTabs').map((s, i) => `<button type="button" class="${i === gTab ? 'on' : ''}" data-i="${i}">${s}</button>`).join('');
  $('#gTabs').querySelectorAll('button').forEach(b => b.onclick = () => { gTab = +b.dataset.i; buildGuide(); });
  let h = '';
  if (gTab === 0) h = `<ul>${UL('gBasics').concat([U('gDash'), U('gWave')]).map(s => `<li>${s}</li>`).join('')}</ul>`;
  else if (gTab === 1) h = `<p>${U('gHeroes')}</p><div class="gcards">${HKEYS.map(k => heroCard(k)).join('')}</div>`;
  else if (gTab === 2) h = `<ul>${UL('gBuild').concat([U('gLvl'), U('gWallAggro')]).map(s => `<li>${s}</li>`).join('')}</ul><div class="gcards">${BKEYS.map(k => `<div class="card bld"><span class="ic">${BLD[k].ic}</span><span><span class="tags"><span>🪙 ${BLD[k].cost} · ⬆ ${BLD[k].cost}, ${BLD[k].cost * 2}, ${BLD[k].cost * 3}…</span></span><h3>${esc(BNAME[LANG][k][0])}</h3><p>${esc(BNAME[LANG][k][1])}</p></span></div>`).join('')}</div>`
    + `<h4>${U('gShopH')}</h4><p>${U('shopNote')}</p><div class="gcards">${IKEYS.map(k => `<div class="card bld"><span class="ic">${ITEMS[k].ic}</span><span>${ITEMS[k].team ? `<span class="tags"><span class="tg-coop">${U('team')}</span></span>` : ''}<h3>${esc(INAME[LANG][k][0])}</h3><p>${esc(INAME[LANG][k][1])}</p></span></div>`).join('')}</div>`;
  else if (gTab === 3) { const G = UL('gGroups'); h = Object.keys(G).map(g => `<h4>${G[g]}</h4><div class="gcards">${KEYS.filter(k => SK[k].g === g).map(k => cardHTML(k, 1, false)).join('')}</div>`).join(''); }
  else if (gTab === 4) h = `<p>${U('gCombo1')}</p><ul>${UL('gEls').map(s => `<li>${s}</li>`).join('')}</ul><p>${U('gCombo2')}</p><ul class="rx">${UL('gRx').map(s => `<li>${s}</li>`).join('')}</ul><p class="team">${U('gCombo3')}</p>`;
  else if (gTab === 5) h = `<ul>${UL('gCoop').map(s => `<li>${s}</li>`).join('')}</ul><div class="gcards">${KEYS.filter(k => SK[k].co).map(k => cardHTML(k, 1, false)).join('')}</div>`;
  else h = `<h4>${U('gFoesH')}</h4><ul class="foes">${['walker', 'runner', 'slime', 'spitter', 'bomber', 'charger', 'brute', 'healer', 'ghost', 'shield', 'sapper', 'sniper', 'mortar', 'leaper', 'demo', 'hornet', 'shaman', 'tank', 'assassin', 'raptor'].map(k => foeRow(k)).join('')}</ul><h4>${U('gBossH')}</h4><ul class="foes">${['king', 'queen', 'golem', 'twins', 'titan'].map(k => foeRow(k, 1)).join('')}</ul><h4>☠ ⚠</h4><ul><li>${U('gDread')}</li><li>${U('gQuake')}</li></ul>`;
  $('#gBody').innerHTML = h; $('#gClose').textContent = U('close');
}
function openGuide(tab) { if (tab != null) gTab = tab; buildGuide(); $('#guide').hidden = false; $('#gBody').scrollTop = 0; }
function closeGuide() { $('#guide').hidden = true; try { localStorage.setItem('sd-guide', '1'); } catch (e) {} }
$('#gClose').onclick = closeGuide;
$('#guide').addEventListener('click', e => { if (e.target.id === 'guide') closeGuide(); });
$('#pGuide').onclick = () => openGuide();

onTap($('#cards'), '.card[data-k]', c => { if (c.tagName === 'BUTTON') act({ t: 'pick', k: c.dataset.k }); });
onTap($('#rerollBtn'), null, b => { if (!b.disabled) act({ t: 'reroll' }); });
onTap($('#upAllBtn'), null, b => { if (!b.disabled) act({ t: 'upall' }); });
onTap($('#layBtn'), null, b => { const n = +b.dataset.n || 1; act({ t: 'lay', n }); showInfo(`<b>📐 ${esc(U('layN', { n, s: LAYN[LANG][n][0] }))}</b> ${esc(LAYN[LANG][n][1])}<i>${esc(U('baseTip'))}</i>`); });
onTap($('#baseBtn'), null, () => { act({ t: 'base' }); showInfo(`<i>${esc(U('baseTip'))}</i>`); });
$('#resumeBtn').onclick = () => togglePause();
$('#pauseBtn').onclick = () => togglePause();
$('#againBtn').onclick = () => act({ t: 'again' });
function togglePause() { if (!playing()) return; act({ t: 'pause' }); }

/* ------------------------------------------------------------------ actions (local or over the wire) */
function act(a) {
  if (role === 'guest') { const q = { n: ++actSeq, a, at: performance.now(), t0: performance.now() }; actQ.push(q); try { predict(a, q.n); } catch (e) {} if (actQ.length > 30) actQ.shift(); if (conn && conn.open) try { conn.send({ t: 'act', n: q.n, a, lo: actQ[0].n - 1 }); } catch (e) {} return; }
  hostAct(0, a);
}
// why the host would ignore this action (shown to whoever tapped, so a tap never fails without a word)
function whyNot(i, a) {
  const p = S.players[i]; if (!p || !a) return null;
  if (a.t === 'build' && BLD[a.k]) {
    if (p.down) return 'down'; if (S.paused) return 'paused'; if (S.phase !== 'play') return 'busy';
    const up = upTarget(S.structs, i, p.x, p.y, a.k), cost = up ? upCost(a.k, p.hero, up.lv) : bCost(a.k, p.hero);
    if (up && up.lv >= maxLv(a.k)) return 'max'; if (!up && S.structs.filter(s => s.o === i).length >= bldCap(S.wave, p.it)) return 'cap'; if (p.gold < cost) return 'gold';
  } else if (a.t === 'buy' && ITEMS[a.k]) {
    if (p.down) return 'down'; if (S.phase !== 'play' || S.wp !== 'build') return 'shut';
    const inf = itemInfo(a.k, shopCtx(p)); if (!inf.ok) return 'max'; if (p.gold < inf.cost) return 'gold';
  } else if (a.t === 'pick') { if (S.phase !== 'pick' || !p.offers || !p.offers.includes(a.k)) return 'late'; }
  return null;
}
// The guest shows its own taps at once: a see-through building (or the upgrade), the gold spent, the cards
// put away. Each guess is dropped when the host's snapshot says it took that action (then the real thing is
// there) or after 4 s; a refused tap just disappears, with the host's reason shown.
let pend = [];
function predStructs(structs) {
  let out = structs;
  for (const q of pend) { if (q.b) out = out.concat(q.b); else if (q.up) out = out.map(s => s.id === q.up ? Object.assign({}, s, { lv: s.lv + 1 }) : s); }
  return out;
}
function predict(a, n) {
  const v = G.cur, p = v && v.P[1]; if (!p || p.dn || v.pz) return;
  const t0 = performance.now(), gold = (p.gd | 0) - pend.reduce((t, q) => t + (q.c || 0), 0);
  if (a.t === 'build' && BLD[a.k] && v.ph === 'play') {
    const structs = predStructs(v.structs), u = upTarget(structs, 1, G.me.x, G.me.y, a.k), c = u ? upCost(a.k, p.h, u.lv) : bCost(a.k, p.h);
    if (u && u.lv >= maxLv(a.k) || !u && structs.filter(s => s.o === 1).length >= bldCap(v.wv, p.it) || gold < c) return;
    pend.push(u ? { n, c, up: u.id, t0 } : { n, c, t0, b: { id: -n, k: a.k, lv: 1, x: G.me.x, y: G.me.y + 6, o: 1, hp: 1, mh: 1, a: 0, fl: 0, uses: BLD[a.k].uses || 0, gh: 1 } });
  } else if (a.t === 'buy' && ITEMS[a.k] && v.ph === 'play' && v.wp === 'build') {
    const f = itemInfo(a.k, { D: v.D || 0, lv: v.lv, xt: v.xt || 0, bk: v.bk || 0, cm: v.cm || 0, dm: v.dm || 0, it: p.it || {}, rr: p.rr || 0 });
    if (f.ok && gold >= f.cost) pend.push({ n, c: f.cost, t0 });
  } else if (a.t === 'pick' && v.ph === 'pick' && !p.pk && p.of && p.of.includes(a.k)) pend.push({ n, pk: 1, t0 });
}
function withPend(view) {
  const now = performance.now(); pend = pend.filter(q => now - q.t0 < 4000); if (!pend.length) return view;
  const p = view.P[1], c = pend.reduce((t, q) => t + (q.c || 0), 0), P = view.P.slice();
  P[1] = Object.assign({}, p, { gd: Math.max(0, (p.gd | 0) - c) }); if (pend.some(q => q.pk) && view.ph === 'pick') P[1].pk = 1;
  return Object.assign(view, { P, structs: predStructs(view.structs) });
}
// ping both ways, and what kind of link it is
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
let lastPing = '';
const BUILD = 41;
let newVer = false, verChk = 0;
function checkVersion() {     // every 3 minutes: is a newer game on the site? then a small note says to reload in a break
  const n = performance.now(); if (newVer || n - verChk < 180000) return; verChk = n;
  fetch('./?v=' + Date.now(), { cache: 'no-store' }).then(r => r.text()).then(t => { const m = /swarm\.js\?v=(\d+)/.exec(t); if (m && +m[1] > BUILD) { newVer = true; const el = $('#newVer'); el.hidden = false; el.textContent = U('newVer'); } }).catch(() => {});
}
$('#newVer').addEventListener('click', () => { if (!S || G_inBreak()) location.reload(); });
function G_inBreak() { return S && S.wp !== 'fight'; }
function pingHud() {
  checkVersion();
  const el = $('#ping'), on = !!(conn && conn.open && RTT && role !== 'solo');
  const t = on ? `📶 ${Math.round(RTT)} ms${LK && innerWidth >= 600 ? ' · ' + U({ lan: 'lkLan', p2p: 'lkP2p', srv: 'lkSrv' }[LK]) : ''}` : '';
  if (t === lastPing) return; lastPing = t; el.hidden = !on; el.textContent = t; el.title = U('pingT');
  el.className = 'ping ' + (RTT < 80 ? 'ok' : RTT < 200 ? 'mid' : 'bad');
}
function tellNo(r) { if (r) showInfo(`<i style="color:#ffb3a0">⚠ ${esc(U('no_' + r))}</i>`); }
function hostAct(i, a) {
  if (!S) return;
  { const r = whyNot(i, a); if (r) { if (i === 0 && role !== 'guest') tellNo(r); else if (conn && conn.open) try { conn.send({ t: 'no', r }); } catch (e) {} } }
  if (a.t === 'pick') choose(i, a.k);
  else if (a.t === 'reroll') reroll(i);
  else if (a.t === 'build') build(i, a.k);
  else if (a.t === 'calm') buyCalm(i, a.k || 'calm');
  else if (a.t === 'buy') buy(i, a.k);
  else if (a.t === 'wauto') { const p = S.players[i]; if (p) p.wa = p.wa === false; }
  else if (a.t === 'sell') sell(i);
  else if (a.t === 'dash') dash(i, +a.x || 0, +a.y || 0);
  else if (a.t === 'pulse') pulse(i);
  else if (a.t === 'upall') upAll(i);
  else if (a.t === 'lay') { const n = a.n | 0, p = S.players[i]; if (n >= 1 && n <= LAY_N && p) { S.lay = n; const bi = baseAt(baseList(), p.x, p.y); if (bi >= 0) S.bases[bi].lay = n; } }
  else if (a.t === 'base') { const p = S.players[i]; if (p && S.bases && S.phase === 'play') { const bi = baseAt(baseList(), p.x, p.y); if (bi >= 0) S.bases.splice(bi, 1); else if (S.bases.length < 6) S.bases.push({ x: p.x, y: p.y, lay: S.lay || 1 }); } }
  else if (a.t === 'ready') { if (S.wp === 'build') S.ready[i] = !S.ready[i]; }
  else if (a.t === 'pause') { if (S.phase === 'play') S.paused = S.paused ? null : S.players[i].name; }
  else if (a.t === 'again') { if (S.phase === 'over') { newGame(S.players.map(p => ({ n: p.name, h: p.hero }))); lastEnd = ''; } }
}
const playing = () => !$('#hud').hidden;

/* ------------------------------------------------------------------ networking */
let myHero = 'ranger';
try { myHero = HERO[localStorage.getItem('sd-hero')] ? localStorage.getItem('sd-hero') : 'ranger'; } catch (e) {}
// guest actions are numbered and sent again until the host's snapshot says it got them (ak)
let actQ = [], actSeq = 0, hostSeq = -1, snapN = 0;
const netView = { w: 1300, h: 1000 };     // how far from the guest's hero to send things (set from the size of their screen)
const seenErr = new Set();
addEventListener('error', e => { const m = String(e.message || e).slice(0, 90) + (e.lineno ? ' @' + e.lineno : ''); if (seenErr.has(m) || seenErr.size > 5) return; seenErr.add(m); try { showInfo(`<i style="color:#ffb3a0">${esc(U('jsErr', { e: m }))}</i>`); } catch (x) {} });
// a steady id for this browser, so the host knows it is the same partner coming back
const GID = (() => { try { let g = localStorage.getItem('sd-gid'); if (!g) { g = Math.random().toString(36).slice(2, 10); localStorage.setItem('sd-gid', g); } return g; } catch (e) { return Math.random().toString(36).slice(2, 10); } })();
let peer = null, conn = null, role = null, myName = 'Player', mateLeft = '', lastSeen = 0, guestLost = null;
let G = { prev: null, cur: null, at: 0, me: null, sendT: 0 };
function show(id) { ['sLobby', 'sWait'].forEach(s => { $('#' + s).hidden = s !== id; }); const game = id === 'game'; $('#hud').hidden = !game; document.body.classList.toggle('ingame', game); $('#pSave').hidden = role === 'guest'; if (!game) { $('#pick').hidden = $('#pausePane').hidden = $('#endPane').hidden = true; } }
let lobbyKey = null, lobbyArgs = null, lobbyErr = false;
function lobbyMsg(k, err, a) { lobbyKey = k; lobbyErr = !!err; lobbyArgs = a; const m = $('#lobbyMsg'); m.textContent = k ? U(k, a) : ''; m.classList.toggle('err', lobbyErr); }
function reset() { try { conn && conn.close(); peer && peer.destroy(); } catch (e) {} peer = conn = null; pend = []; RTT = 0; LK = ''; S = null; lastSeen = 0; guestLost = null; G = { prev: null, cur: null, at: 0, me: null, sendT: 0 }; mateLeft = ''; }

function startSolo() { reset(); role = 'solo'; newGame([{ n: myName, h: myHero }]); show('game'); }
// Saves: every run has its own slot (sd-slot-<id>, listed in sd-slots), so starting a new game never wipes an older one.
// A run is saved at every build break; every 10th wave also keeps a checkpoint, and the pause menu can keep a copy.
const TRANSIENT = { enemies: [], bullets: [], gems: [], eb: [], bombs: [], slams: [], turrets: [], patches: [], spawnQ: [], fxOut: [], ready: [] };
function newRid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
const SLOT_MAX = 30;
function slotList() { try { const a = JSON.parse(localStorage.getItem('sd-slots') || '[]'); return Array.isArray(a) ? a.filter(m => m && m.id) : []; } catch (e) { return []; } }
function slotPut(list) { try { localStorage.setItem('sd-slots', JSON.stringify(list)); } catch (e) {} }
function slotGet(id) { try { const r = JSON.parse(localStorage.getItem('sd-slot-' + id) || 'null'); if (r && r.S) return r; } catch (e) {} return null; }
function slotDel(id) { try { localStorage.removeItem('sd-slot-' + id); } catch (e) {} slotPut(slotList().filter(m => m.id !== id)); }
function slotMark(run, res) { if (run) slotPut(slotList().map(m => m.run === run && m.kind === 'a' ? Object.assign(m, { res }) : m)); }
// the save to give up when room runs out: the oldest one of another run (the run being played keeps its own)
const slotSpare = (list, run, keep) => list.filter(m => m.id !== keep && (m.run !== run || m.kind !== 'a')).sort((a, b) => (a.run === run) - (b.run === run) || a.t - b.t)[0];
function slotWrite(meta, txt) {
  if (typeof txt !== 'string') txt = JSON.stringify(txt);
  for (let n = 0; n < 40; n++) {
    try {
      localStorage.setItem('sd-slot-' + meta.id, txt);
      const list = slotList().filter(m => m.id !== meta.id); list.unshift(meta);
      while (list.length > SLOT_MAX) { const o = slotSpare(list, meta.run, meta.id); if (!o) break; list.splice(list.indexOf(o), 1); try { localStorage.removeItem('sd-slot-' + o.id); } catch (e) {} }
      slotPut(list); return true;
    } catch (e) { const o = slotSpare(slotList(), meta.run, meta.id); if (!o) return false; slotDel(o.id); }
  }
  return false;
}
// saves from before slots (one duo save, one solo save) join the list
for (const k of ['sd-save', 'sd-solo']) {
  let r = null; try { r = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) {}
  if (r && r.S) { const rid = r.S.rid || 'old' + (r.duo ? 'd' + (r.code || '') : 's'), P = r.S.players || []; r.S.rid = rid;
    slotWrite({ id: rid, run: rid, kind: 'a', t: r.t || Date.now(), duo: !!r.duo, code: r.code, mate: r.mate || '', wave: r.wave || 1, hs: P.map(p => p.hero), ns: P.map(p => p.name) }, r); }
  try { if (r) localStorage.removeItem(k); } catch (e) {}
}
function saveRun() {
  if (!S || S.phase !== 'play' || S.wp !== 'build' || role !== 'host' && role !== 'solo') return;
  const players = S.players.slice(); if (S.parked) players.splice(1, 0, S.parked);
  if (!S.rid) S.rid = newRid();
  const duo = role === 'host', wave = Math.max(1, S.wave + 1), t = Date.now();
  const txt = JSON.stringify({ t, duo, code: hostCode, mate: players[1] ? players[1].name : '', wave, EID, SID, S: Object.assign({}, S, TRANSIENT, { players, parked: null, paused: null }) });
  const meta = { id: S.rid, run: S.rid, kind: 'a', t, duo, code: hostCode, mate: players[1] ? players[1].name : '', wave, hs: players.map(p => p.hero), ns: players.map(p => p.name) };
  slotWrite(meta, txt);
  if (wave % 10 === 0 && !slotList().some(m => m.run === S.rid && m.kind === 'm' && m.wave === wave)) slotWrite(Object.assign({}, meta, { id: S.rid + '-w' + wave, kind: 'm' }), txt);
}
setInterval(saveRun, 3000);
// 💾 in the pause menu: a copy of the last build break that later play never overwrites
function saveCopy() {
  if (!S || role === 'guest') return;
  const m = S.rid && slotList().find(x => x.id === S.rid); let txt = null; try { txt = localStorage.getItem('sd-slot-' + S.rid); } catch (e) {}
  if (!m || !txt) return showInfo(`<i>${esc(U('svNo'))}</i>`);
  const ok = slotWrite(Object.assign({}, m, { id: S.rid + '-h' + Date.now().toString(36), kind: 'h', t: Date.now(), res: undefined }), txt);
  showInfo(ok ? `<i style="color:#c8ff7a">${esc(U('svDone', { n: m.wave }))}</i>` : `<i style="color:#ffb3a0">${esc(U('svNo'))}</i>`);
}
const latestSlot = () => slotList().filter(m => m.kind === 'a' && !m.res).sort((a, b) => b.t - a.t)[0] || null;
let resumeData = null;
function installRun(r) {
  S = Object.assign(r.S, JSON.parse(JSON.stringify(TRANSIENT))); EID = r.EID; SID = r.SID; fxAll = []; nums = []; banners = [];
  S.paused = null; S.wp = 'build'; S.wt = Math.max(S.wt, BREAK_T);
  S.players.forEach((p, i) => { p.i = i; p.net = null; p.st = statsOf(p.sk, p.hero, p.it, p.xs); });
  S.units = S.units || []; S.ruins = S.ruins || [];
  S.parked = r.duo && S.players.length > 1 ? S.players.splice(1, 1)[0] : null;
  if (!r.duo) S.players.length = 1;
  mateLeft = '';
}
function resumeSlot(id) {
  const m = slotList().find(x => x.id === id), r = slotGet(id); if (!m || !r) return buildLobby();
  // a checkpoint or a copy goes on as a new branch, so the save itself stays as it is
  r.S.rid = m.kind === 'a' ? m.run : newRid();
  $('#saves').hidden = true;
  if (r.duo) { resumeData = r; host(r.code || undefined); }
  else { reset(); role = 'solo'; installRun(r); show('game'); }
}
function openSaves() {
  const list = slotList(), runs = new Map();
  for (const m of list.slice().sort((a, b) => b.t - a.t)) { if (!runs.has(m.run)) runs.set(m.run, []); runs.get(m.run).push(m); }
  const when = t => new Date(t).toLocaleString(LANG === 'vi' ? 'vi-VN' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const row = m => {
    const tag = m.kind === 'm' ? U('svMark') : m.kind === 'h' ? U('svHand') : m.res === 'lose' ? U('svLost') : m.res ? U('svWon') : U('svLatest');
    const who = (m.hs || []).map(h => (HERO[h] || HERO.ranger).ic).join('') + ' ' + (m.duo && m.mate ? U('svWith', { p: m.mate }) : m.duo ? '' : U('svSolo'));
    return `<div class="svrow ${m.kind}"><div class="svinfo"><b>${esc(U('svWave', { n: m.wave }))}</b> <span>${esc(who)}</span><small>${esc(when(m.t))} · ${esc(tag)}</small></div><button type="button" class="btn" data-go="${esc(m.id)}">▶</button><button type="button" class="btn ghost" data-del="${esc(m.id)}">🗑</button></div>`;
  };
  $('#svList').innerHTML = `<p class="svtip">${esc(U('svTip'))}</p>` + (runs.size ? [...runs.values()].map(g => `<div class="svrun">${g.map(row).join('')}</div>`).join('') : `<p>${esc(U('svNone'))}</p>`);
  $('#saves').hidden = false;
}
$('#svList').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.go) { readName(); resumeSlot(b.dataset.go); }
  else if (b.dataset.del) { if (b.dataset.sure) { slotDel(b.dataset.del); openSaves(); buildLobby(); } else { b.dataset.sure = '1'; b.textContent = U('svDel'); b.classList.add('warn'); } }
});
$('#svClose').onclick = () => { $('#saves').hidden = true; };
$('#saves').addEventListener('click', e => { if (e.target.id === 'saves') $('#saves').hidden = true; });
$('#pSave').onclick = saveCopy;
// The room code is kept for 3 hours, so a reload (or the phone killing the tab) keeps the link you already sent working.
function savedCode() { try { const r = JSON.parse(localStorage.getItem('sd-room') || 'null'); if (r && Date.now() - r.t < 3 * 3600e3 && /^[a-z0-9]{4}$/.test(r.c)) return r.c; } catch (e) {} return null; }
function keepCode(c) { try { localStorage.setItem('sd-room', JSON.stringify({ c, t: Date.now() })); } catch (e) {} }
let hostCode = null, holdN = 0, netN = 0, gNet = 0;
const knownCodes = new Set();
function host(want) {
  const code = want || savedCode() || Array.from({ length: 4 }, () => CODE_AB[Math.floor(Math.random() * CODE_AB.length)]).join('');
  const again = code === hostCode;
  const keep = again && role === 'host' && S ? { S, EID, SID } : null;     // the connection died mid-game: keep playing while the room comes back
  reset(); role = 'host'; hostCode = code; if (keep) { S = keep.S; EID = keep.EID; SID = keep.SID; } if (!again) { holdN = 0; lobbyMsg('connecting'); }
  const id = PREFIX + code, me = peer = new DualPeer(id, PEER_OPTS);
  me.on('open', pid => { knownCodes.add(code); holdN = 0; netN = 0; keepCode(code); if (resumeData) { const r = resumeData; resumeData = null; installRun(r); $('#roomCode').textContent = code.toUpperCase(); $('#invite').value = location.origin + '/play/swarm/?room=' + code; lobbyMsg(null); show('game'); return; } if (S) { lobbyMsg(null); return; } $('#roomCode').textContent = code.toUpperCase(); $('#invite').value = location.origin + '/play/swarm/?room=' + code; $('#shareBtn').hidden = !navigator.share; lobbyMsg(null); show('sWait'); });
  const onGuest = c => {
    // the same friend may reach us both directly and through the relay: use whichever they talk on
    // A new link is let in on its 'join': the same phone coming back (its old link may still look open for a
    // while after it died), or anyone when nobody live is connected. Otherwise the room is busy.
    const admit = d => {
      const live = conn && conn.open && Date.now() - lastSeen < 4000, seat = S && (S.players[1] || S.parked);
      if (d.g && seat && seat.g === d.g) return true;
      if (d.g && conn && conn.g === d.g) return true;
      return !live;
    };
    c.on('data', d => {
      if (!d) return;
      if (c !== conn) {
        if (conn && conn.peer === c.peer) conn = c;
        else if (d.t === 'join' && admit(d)) { const old = conn; conn = c; c.g = d.g; if (old) { try { old.close(); } catch (e) {} } }
        else { if (d.t === 'join') { try { c.send({ t: 'busy' }); } catch (e) {} setTimeout(() => { try { c.close(); } catch (e) {} }, 400); } return; }
      }
      lastSeen = Date.now();
      if (d.t === 'join') hostSeq = typeof d.n0 === 'number' ? d.n0 : -1;     // actions are taken in order from here
      if (d.t === 'join' && S && S.players.length === 1) {      // back into the running game: the seat they left (or a fresh hero)
        const host0 = S.players[0], q = S.parked || newPlayer(1, clean(d.name), HERO[d.hero] ? d.hero : 'ranger');
        S.parked = null; mateLeft = ''; q.i = 1; q.name = clean(d.name); q.g = d.g; q.x = host0.x + 40; q.y = host0.y; q.net = null; q.cv = 0; q.picked = true; q.offers = null;
        if (q.down) { q.down = false; q.rv = 0; q.hp = q.st.mh * .5; }
        S.players.push(q); S.ready = []; fx({ k: 'rv', i: 1 });
        try { c.send(snap(1)); S.fxOut = []; } catch (e) {}
      } else if (d.t === 'join' && S && S.players.length > 1) {      // the same partner on a fresh link: carry on
        const q = S.players[1]; mateLeft = ''; q.name = clean(d.name); q.g = d.g; q.net = null;
        try { c.send(snap(1)); S.fxOut = []; } catch (e) {}
      } else if (d.t === 'join') { mateLeft = ''; newGame([{ n: myName, h: myHero }, { n: clean(d.name), h: HERO[d.hero] ? d.hero : 'ranger' }]); S.players[1].g = d.g; show('game'); try { c.send(snap(1)); S.fxOut = []; } catch (e) {} }
      else if (d.t === 'ping') { if (d.k != null) try { c.send({ t: 'pong', k: d.k }); } catch (e) {} }
      else if (d.t === 'pong') gotPong(d.k);
      else if (d.t === 'pos' && S && S.players[1]) { S.players[1].net = { x: +d.x || 0, y: +d.y || 0 }; S.players[1].moving = !!d.m; S.players[1].cv = +d.cv || 0; if (d.vw > 0) { netView.v2 = true; netView.w = Math.min(1300, +d.vw + 220); netView.h = Math.min(1000, +d.vh + 220); } }
      else if (d.t === 'act') { if (typeof d.lo === 'number' && hostSeq >= 0 && d.lo > hostSeq) hostSeq = d.lo;     // the guest gave up on those: do not wait for them
        if (d.n == null) hostAct(1, d.a || {}); else if (hostSeq < 0 || d.n === hostSeq + 1) { hostSeq = d.n; hostAct(1, d.a || {}); } else if (d.n > hostSeq + 1) { /* an earlier one went missing: it comes again first */ } }
    });
    c.on('close', () => dropGuest(c));
  };
  me.on('connection', onGuest);
  relayHub(me, 'sd1', onGuest);
  calmReconnect(me);
  me.on('error', e => {
    if (e.type === 'unavailable-id' && peer === me) {
      try { me.destroy(); } catch (x) {}
      // our own room is still held by the old connection: wait for it instead of making a new code
      if ((knownCodes.has(code) || code === savedCode()) && holdN < 25) { holdN++; lobbyMsg('holdRoom', false, { c: code.toUpperCase() }); return setTimeout(() => { if (role === 'host' && hostCode === code) host(code); }, 3000); }
      try { localStorage.removeItem('sd-room'); } catch (x) {} hostCode = null; return host();
    }
    // the signalling server dropped us (weak mobile data, the phone napping…): try again with the same code
    if (['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type) && peer === me) { lobbyMsg('netRetry'); const w = netWait(netN++); return setTimeout(() => { if (role !== 'host' || hostCode !== code || peer !== me) return; if (me.destroyed) host(code); else if (me.disconnected) try { me.reconnect(); } catch (x) {} }, w); }
    if (e.type !== 'peer-unavailable') lobbyMsg('netErr', true, { e: e.type }); });
}
function dropGuest(c) {
  if (c !== conn) return; conn = null; try { c.close(); } catch (e) {}
  if (S && S.players[1]) { mateLeft = S.players[1].name; S.parked = S.players.splice(1, 1)[0]; if (S.phase === 'pick' && S.players.every(q => q.picked)) { S.pending--; S.phase = S.pending > 0 ? (startPick(), 'pick') : 'play'; } }
}
function hostWatch() {
  if (role !== 'host' || !hostCode || conn && conn.open) return;
  if (!peer || peer.destroyed) { if (knownCodes.has(hostCode)) host(hostCode); }
  else if (peer.disconnected && !peer._rcT) { try { peer.reconnect(); } catch (e) {} }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) hostWatch(); });
window.addEventListener('pageshow', hostWatch);
setInterval(hostWatch, 5000);
function rejoin(room) { reset(); role = null; show('sLobby'); buildLobby(); join(room); lobbyMsg('rejoining'); }
function join(room) {
  reset(); role = 'guest'; lobbyMsg('connecting');
  const id = PREFIX + room.toLowerCase(), me = peer = new DualPeer(PEER_OPTS), t0 = Date.now(); let joined = false, retry = null, stuckN = 0, busyN = 0;
  const ok = () => peer === me && !me.destroyed;
  const fail = (k, a) => { if (!ok()) return; clearTimeout(retry); reset(); role = null; show('sLobby'); lobbyMsg(k, true, a); buildLobby(); };
  const again = (m) => { if (!ok() || joined || conn && conn.open) return; if (Date.now() - t0 > 600000) return fail(stuckN ? 'natErr' : 'roomClosed'); lobbyMsg(m || (stuckN >= 2 ? 'natErr' : 'waitHost')); clearTimeout(retry); retry = setTimeout(attempt, 3000); };
  // If the direct link does not open in a few seconds, also try through the relay; whichever opens first is used.
  let hub = null, rc = null;
  const useRelay = () => {
    if (!ok() || joined || rc && !rc._closed) return;
    hub = hub || relayHub(me, 'sd1'); const c = rc = hub.dial(id); bindGuest(c);
  };
  function attempt() {
    if (!ok() || joined || conn && conn.open) return;
    if (me.disconnected) return again();     // off the server for now: calmReconnect brings it back
    try { conn && !conn.relay && conn.close(); } catch (e) {}
    const c = conn = me.connect(id, { reliable: true });
    setTimeout(() => { if (!c.open) useRelay(); }, 14000);     // last resort: the PeerJS server (it limits traffic); mqnet's own relay comes first
    // the room answered but the two browsers cannot reach each other: usually a strict network
    const stuck = setTimeout(() => { if (c === conn && !c.open) { stuckN++; again(); } }, 12000);
    const pc = c.peerConnection; if (pc) pc.addEventListener('iceconnectionstatechange', () => { if (pc.iceConnectionState === 'failed' && c === conn && !c.open) { clearTimeout(stuck); stuckN = Math.max(2, stuckN + 1); again('natErr'); } });
    c.on('open', () => clearTimeout(stuck));
    bindGuest(c);
  }
  function bindGuest(c) {
    c.on('open', () => {
      if (conn && conn.open && conn !== c) { c.close(); return; }
      conn = c; lobbyMsg('joinedWait'); c.send({ t: 'join', name: myName, hero: myHero, g: GID, n0: actQ.length ? actQ[0].n - 1 : actSeq });
    });
    c.on('data', d => {
      if (!d || c !== conn) return;
      lastSeen = Date.now();
      if (d.t === 'no') { tellNo(d.r); return; }
      if (d.t === 'ping') { if (d.k != null) try { c.send({ t: 'pong', k: d.k }); } catch (e) {} return; }
      if (d.t === 'pong') { gotPong(d.k); return; }
      if (d.t === 'busy') { if (busyN++ < 6) { try { c.close(); } catch (e) {} conn = null; return again('rejoining'); } return fail('full'); }
      if (d.t === 's') {
        if (d.ak != null) { actQ = actQ.filter(q => q.n > d.ak); pend = pend.filter(q => q.n > d.ak); }
        // we get the game but the host has not heard us for 4 s: the link works one way only, so make a new one
        // (after coming back from the background the host hears us again within a moment, so wait 3 s more first)
        if (joined && d.hq >= 40) { const tn = performance.now(); c._hq0 = c._hq0 || tn; if (tn - c._hq0 > 3000 && !c._oneWay) { c._oneWay = true; console.warn('one-way link, reconnecting'); try { c.close(); } catch (e) {} return; } } else c._hq0 = 0;
        if (!joined) { joined = true; gNet = 0; clearTimeout(retry); lobbyMsg(null); show('game'); try { localStorage.setItem('sd-last', JSON.stringify({ c: room.toLowerCase(), t: Date.now() })); } catch (e) {} guestLost = () => rejoin(room); }
        const v = decode(d);
        const mine = v.P[1];
        if (!G.me || (G.cur && G.cur.P[1] && G.cur.P[1].dn && mine && !mine.dn) || (G.cur && G.cur.T > v.T + 1)) G.me = mine ? { x: mine.x, y: mine.y } : { x: 0, y: 0 };   // first frame, revived, or a new game
        { const tn = performance.now(), gap = tn - (G.at || tn); if (gap > 20 && gap < 400) G.iv = (G.iv || gap) * .8 + gap * .2; G.prev = G.cur || v; G.cur = v; G.at = tn; }
        (d.FX || []).forEach(addFx);
      }
    });
    c.on('close', () => { if (c !== conn || !ok()) return; if (joined) rejoin(room); else { if (c === rc) rc = null; again(); } });
  }
  me.on('open', attempt);
  calmReconnect(me);
  me.on('error', e => {
    // never reached the server (the peer is closed): start over after a growing pause
    if (peer === me && me.destroyed && !joined && ['network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type)) { lobbyMsg('netRetry'); return setTimeout(() => { if (peer === me) join(room); }, netWait(gNet++)); }
    if (!ok()) return; if (!joined && ['peer-unavailable', 'network', 'socket-error', 'socket-closed', 'server-error'].includes(e.type)) return again(); if (!joined) fail('netErr', { e: e.type }); });
}

// heartbeat: both sides ping every second. A phone stops the page while its owner is in another app,
// so wait 45 s of silence before deciding the other player is gone.
setInterval(() => {
  if (!conn || !conn.open) return;
  try { conn.send({ t: 'ping', k: Math.round(performance.now()) }); } catch (e) {}
  // a hidden host page gets no animation frames: keep the guest's view fed (the game itself waits)
  if (role === 'host' && S && performance.now() - G.sendT > 1000 && backlog(conn) < 64000) try { conn.send(snap(1)); S.fxOut = []; } catch (e) {}
  if (!lastSeen || Date.now() - lastSeen < 45000) return;
  if (role === 'host' && S && S.players[1]) dropGuest(conn);
  else if (role === 'guest' && guestLost) guestLost();
}, 1000);

/* ------------------------------------------------------------------ main loop */
let last = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = now - (last || now), dt = Math.min(.05, raw / 1000); last = now; tuneFx(raw, now);
  if (!playing()) return;
  if (role === 'solo' || role === 'host') {
    if (!S) return;
    step(dt);
    if (S.phase === 'pick') { S.pkT = (S.pkT == null ? PICK_T : S.pkT) - dt; if (S.pkT <= 0) S.players.forEach((p, i) => { if (!p.picked && p.offers && p.offers.length) choose(i, p.offers[Math.floor(Math.random() * p.offers.length)]); }); }
    if (role === 'host' && conn && conn.open && now - G.sendT > sendMs() * (snapN > 220 ? 1.6 : snapN > 150 ? 1.4 : 1) && backlog(conn) < 24000) { G.sendT = now; try { conn.send(snap(1)); } catch (e) {} S.fxOut = []; }
    else if (!conn) S.fxOut = [];
    if (S.fxOut.length > 300) S.fxOut.splice(0, S.fxOut.length - 300);     // held back by a slow link: keep the newest
    const v = hostView(); V = { me: 0 }; render(v, 0); hud(v, 0);
  } else if (role === 'guest' && G.cur) {
    const cur = G.cur, prev = G.prev, mine = cur.P[1]; if (!mine) return;
    // move my own hero right away
    const iv = input(), canMove = cur.ph === 'play' && !cur.pz && !mine.dn;
    if (canMove) { G.me.x += iv.x * mine.spd * dt; G.me.y += iv.y * mine.spd * dt; }
    if (G.dv && G.dv.t > 0) { const s = Math.min(dt, G.dv.t); G.me.x += G.dv.x * s; G.me.y += G.dv.y * s; G.dv.t -= s; if (G.dv.t <= 0) G.sendT = 0; }
    if (now - G.sendT > sendMs() && conn && conn.open) { G.sendT = now; if (backlog(conn) < 6000) conn.send({ t: 'pos', cv: 35, x: r1(G.me.x), y: r1(G.me.y), m: iv.x || iv.y ? 1 : 0, vw: r1(W / ZOOM / 2), vh: r1(H / ZOOM / 2) });
      actQ = actQ.filter(q => now - q.t0 < 5000);     // too old to still mean it
      if (actQ.length && now - actQ[0].t0 > 1500 && !actQ[0].warned) { actQ[0].warned = 1; showInfo(`<i style="color:#ffd23f">${esc(U('slowNet'))}</i>`); }
      for (const q of actQ) if (now - q.at > 500) { q.at = now; conn.send({ t: 'act', n: q.n, a: q.a, lo: actQ[0].n - 1 }); } }
    // blend other things between the last two snapshots
    const k = clamp((now - G.at) / Math.max(sendMs(), G.iv || 0), 0, 1.5), pm = new Map(prev.enemies.map(e => [e.id, e]));
    const lerp = (a, b) => a + (b - a) * Math.min(k, 1);
    const view = Object.assign({}, cur, {
      enemies: cur.enemies.map(e => { const o = pm.get(e.id); return o ? Object.assign({}, e, { x: lerp(o.x, e.x), y: lerp(o.y, e.y), dir: e.x < o.x ? -1 : 1 }) : e; }),
      bullets: cur.bullets.map(b => ({ x: b.x + b.vx * (now - G.at) / 1000, y: b.y + b.vy * (now - G.at) / 1000, vx: b.vx, vy: b.vy, sm: b.sm })),
      P: cur.P.map((p, i) => i === 1 ? Object.assign({}, p, { x: G.me.x, y: G.me.y, moving: !!(iv.x || iv.y) }) : (prev.P[i] ? Object.assign({}, p, { x: lerp(prev.P[i].x, p.x), y: lerp(prev.P[i].y, p.y), moving: Math.hypot(p.x - prev.P[i].x, p.y - prev.P[i].y) > .5 }) : p)),
      T: cur.T + (cur.ph === 'play' && !cur.pz ? (now - G.at) / 1000 : 0),
    });
    withPend(view); V = { me: 1 }; render(view, 1); hud(view, 1);
  }
}
requestAnimationFrame(frame);

/* ------------------------------------------------------------------ lobby + language */
const q = new URLSearchParams(location.search);
try { $('#name').value = localStorage.getItem('mm-name') || ''; } catch (e) {}
function readName() { myName = clean($('#name').value); try { localStorage.setItem('mm-name', myName); } catch (e) {} audio(); }
function buildHeroes() {
  const box = $('#heroes'); box.innerHTML = `<label>${esc(U('pickHero'))}</label><div class="hgrid">${HKEYS.map(k => `<button type="button" class="hbtn ${k === myHero ? 'sel' : ''}" data-h="${k}" style="--hc:${HERO[k].c[0]}"><span>${HERO[k].ic}</span><b>${esc(HNAME[LANG][k][0])}</b></button>`).join('')}</div><p class="hdesc">${esc(HNAME[LANG][myHero][1])}</p>`;
  box.querySelectorAll('.hbtn').forEach(b => b.onclick = () => { myHero = b.dataset.h; try { localStorage.setItem('sd-hero', myHero); } catch (e) {} buildHeroes(); });
}
function buildLobby() {
  buildHeroes();
  const b = $('#lobbyBtns'); b.innerHTML = '';
  const add = (k, cls, fn, a) => { const x = document.createElement('button'); x.type = 'button'; x.className = 'btn ' + cls; x.textContent = U(k, a); x.onclick = () => { readName(); fn(); }; b.appendChild(x); };
  const room = (q.get('room') || '').replace(/[^a-z0-9]/gi, '').slice(0, 12);
  if (room) { add('join', 'big', () => join(room)); if (!$('#lobbyMsg').textContent) lobbyMsg('invited', false, { c: room.toUpperCase() }); }
  const sv = !room && latestSlot(), nSv = room ? 0 : slotList().length;
  if (sv) add(!sv.duo ? 'resumeSolo' : sv.mate ? 'resumeDuo' : 'resumeRun', 'big', () => resumeSlot(sv.id), { n: sv.wave, p: sv.mate });
  if (nSv) add('savesBtn', 'ghost', openSaves, { n: nSv });
  let last = null; try { last = JSON.parse(localStorage.getItem('sd-last') || 'null'); } catch (e) {}
  const lastOk = !room && last && Date.now() - last.t < 14 * 86400e3 && /^[a-z0-9]{4}$/.test(last.c) && !(sv && sv.duo && sv.code === last.c);
  if (lastOk) add('rejoinRoom', sv ? 'ghost' : 'big', () => join(last.c), { c: last.c.toUpperCase() });
  add('solo', room || sv || lastOk ? 'ghost' : 'big', startSolo);
  if (!room) add('create', 'ghost', () => host());
  if (!room) { const f = document.createElement('form'); f.className = 'codejoin'; f.innerHTML = `<input id="codeIn" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${esc(U('codeIn'))}" aria-label="${esc(U('codeIn'))}"><button class="btn" type="submit">${esc(U('joinCode'))}</button>`;
    f.onsubmit = e => { e.preventDefault(); const c = f.querySelector('input').value.replace(/[^a-z0-9]/gi, '').toLowerCase(); if (c.length >= 4) { readName(); join(c); } }; b.appendChild(f); }
  const g = document.createElement('button'); g.type = 'button'; g.className = 'btn ghost'; g.textContent = U('guideBtn'); g.onclick = () => openGuide(0); b.appendChild(g);
}
function applyLang() {
  document.documentElement.lang = LANG;
  $('#langBtn').innerHTML = LANG === 'en' ? '<b>EN</b> · VI' : 'EN · <b>VI</b>';
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = U(el.dataset.t); });
  $('#how').innerHTML = `<ul>${UL('quick').concat([U('quick4')]).map(s => `<li>${s}</li>`).join('')}</ul>`;
  $('#pFx').textContent = U(fxMode === 'low' ? 'fxLow' : 'fxAuto'); $('#dashBtn').title = U('dashT'); $('#waveBtn').title = U('waveT');
  $('#pLang').innerHTML = $('#langBtn').innerHTML; $('#pGuide').textContent = U('guideBtn');
  if (!$('#guide').hidden) buildGuide(); lastBar = '';
  if (lobbyKey) lobbyMsg(lobbyKey, lobbyErr, lobbyArgs);
  buildLobby(); lastOffers = ''; lastEnd = '';
}
$('#pLang').onclick = () => $('#langBtn').click();
$('#pFx').onclick = () => { fxMode = fxMode === 'low' ? 'auto' : 'low'; FXQ = fxMode === 'low' ? 0 : 2; LOWRES = false; resize(); try { localStorage.setItem('sd-fx', fxMode); } catch (e) {} $('#pFx').textContent = U(fxMode === 'low' ? 'fxLow' : 'fxAuto'); };
$('#langBtn').onclick = () => { LANG = LANG === 'en' ? 'vi' : 'en'; try { localStorage.setItem('sd-lang', LANG); } catch (e) {} applyLang(); };
const setSound = () => { $('#soundBtn').textContent = soundOn ? '🔊' : '🔇'; };
$('#soundBtn').onclick = () => { soundOn = !soundOn; try { localStorage.setItem('sd-sound', soundOn ? 'on' : 'off'); } catch (e) {} setSound(); audio(); };
$('#copyBtn').onclick = async () => { const i = $('#invite'); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } $('#copyBtn').textContent = U('copied'); setTimeout(() => $('#copyBtn').textContent = U('copy'), 1500); };
$('#shareBtn').onclick = () => navigator.share({ title: 'Swarm Duo', url: $('#invite').value }).catch(() => {});
$('#soloInstead').onclick = () => startSolo();
setSound(); applyLang();
try { if (!localStorage.getItem('sd-guide')) openGuide(0); } catch (e) {}
if (typeof Peer === 'undefined') lobbyMsg('libErr', true);
window.__sd = { get S() { return S; }, gfx: { tile, GOLD }, get G() { return G; }, act, hostAct, step, snap: i => snap(i), newGame: n => { newGame(n); role = role || 'solo'; show('game'); }, set bot(v) { BOT = !!v; }, quake: () => quake(), champ: () => champ(), get FXQ() { return FXQ; }, get peer() { return peer; }, make: (t, x, y) => make(t, x, y), get conn() { return conn; }, netView, get actQ() { return actQ; }, get hostSeq() { return hostSeq; } };   // for debugging in the console
})();
