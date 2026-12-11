/* Meow Mines card art: original cartoon cats drawn as inline SVG (viewBox 0 0 120 110). */
window.MM_ART = (() => {
'use strict';
const OL = '#231a26', SW = 3.2;
const st = `stroke="${OL}" stroke-width="${SW}" stroke-linejoin="round" stroke-linecap="round"`;
const P = (d, f = 'none', x = '') => `<path d="${d}" fill="${f}" ${st} ${x}/>`;
const C = (cx, cy, r, f, x = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${f}" ${st} ${x}/>`;
const E = (cx, cy, rx, ry, f, x = '') => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${f}" ${st} ${x}/>`;
const N = (s) => s.replace(/(\d+\.\d{3,})/g, m => (+m).toFixed(2));   // shorten numbers
const PINK = '#ff9db5';

/* a cat head centred at (x,y), size s. o: {col, inner, eyes, mouth, brow, blush, stripes, earCol} */
function head(x, y, s, o = {}) {
  const col = o.col || '#f6a04d', earCol = o.earCol || col;
  const L = (dx, dy) => `${(x + dx * s).toFixed(1)} ${(y + dy * s).toFixed(1)}`;
  let g = '';
  // ears
  g += P(`M${L(-1.0, -0.15)} L${L(-0.82, -1.18)} L${L(-0.2, -0.86)} Z`, earCol);
  g += P(`M${L(1.0, -0.15)} L${L(0.82, -1.18)} L${L(0.2, -0.86)} Z`, earCol);
  g += `<path d="M${L(-0.84, -0.32)} L${L(-0.76, -0.95)} L${L(-0.38, -0.78)} Z" fill="${o.inner || PINK}"/>`;
  g += `<path d="M${L(0.84, -0.32)} L${L(0.76, -0.95)} L${L(0.38, -0.78)} Z" fill="${o.inner || PINK}"/>`;
  // face
  g += E(x, y, s * 1.12, s * 0.95, col);
  if (o.stripes) g += [-0.28, 0, 0.28].map(dx => `<path d="M${L(dx, -0.93)} L${L(dx * 0.8, -0.62)}" stroke="${o.stripes}" stroke-width="${SW}" stroke-linecap="round"/>`).join('');
  if (o.patch) g += `<path d="M${L(0.1, -0.9)} Q${L(1.05, -0.75)} ${L(1.0, 0.1)} Q${L(0.5, 0.0)} ${L(0.1, -0.9)} Z" fill="${o.patch}"/>`;
  // eyes
  const ex = 0.42, ey = -0.08, er = 0.22;
  const eye = (sx) => {
    const cx = x + sx * ex * s, cy = y + ey * s, r = er * s;
    switch (o.eyes) {
      case 'happy': return `<path d="M${cx - r} ${cy + r * .3} Q${cx} ${cy - r * 1.1} ${cx + r} ${cy + r * .3}" fill="none" ${st}/>`;
      case 'sleep': return `<path d="M${cx - r} ${cy} Q${cx} ${cy + r} ${cx + r} ${cy}" fill="none" ${st}/>`;
      case 'big': return C(cx, cy, r * 1.35, '#fff') + `<circle cx="${cx}" cy="${cy + r * .15}" r="${r * 1.0}" fill="${OL}"/><circle cx="${cx - r * .35}" cy="${cy - r * .3}" r="${r * .38}" fill="#fff"/><circle cx="${cx + r * .35}" cy="${cy + r * .45}" r="${r * .18}" fill="#fff"/>`;
      case 'slit': return E(cx, cy, r * 1.1, r * 1.0, o.eyeCol || '#ffd23f') + `<ellipse cx="${cx}" cy="${cy}" rx="${r * .22}" ry="${r * .85}" fill="${OL}"/>`;
      case 'wide': return C(cx, cy, r * 1.15, '#fff') + `<circle cx="${cx}" cy="${cy}" r="${r * .32}" fill="${OL}"/>`;
      case 'side': return C(cx, cy, r, '#fff') + `<circle cx="${cx + r * .4}" cy="${cy}" r="${r * .55}" fill="${OL}"/>`;
      default: return C(cx, cy, r, '#fff') + `<circle cx="${cx}" cy="${cy + r * .1}" r="${r * .6}" fill="${OL}"/><circle cx="${cx - r * .25}" cy="${cy - r * .2}" r="${r * .22}" fill="#fff"/>`;
    }
  };
  if (o.eyes !== 'none') g += eye(-1) + eye(1);
  if (o.brow === 'angry') g += `<path d="M${L(-0.7, -0.45)} L${L(-0.22, -0.3)} M${L(0.7, -0.45)} L${L(0.22, -0.3)}" ${st}/>`;
  if (o.brow === 'worry') g += `<path d="M${L(-0.66, -0.36)} L${L(-0.24, -0.48)} M${L(0.66, -0.36)} L${L(0.24, -0.48)}" ${st}/>`;
  if (o.blush !== false) g += `<ellipse cx="${x - 0.72 * s}" cy="${y + 0.28 * s}" rx="${0.16 * s}" ry="${0.09 * s}" fill="${PINK}" opacity=".75"/><ellipse cx="${x + 0.72 * s}" cy="${y + 0.28 * s}" rx="${0.16 * s}" ry="${0.09 * s}" fill="${PINK}" opacity=".75"/>`;
  // nose + mouth
  g += `<path d="M${L(-0.09, 0.14)} L${L(0.09, 0.14)} L${L(0, 0.24)} Z" fill="${PINK}" stroke="${OL}" stroke-width="1.6" stroke-linejoin="round"/>`;
  switch (o.mouth) {
    case 'open': g += P(`M${L(-0.2, 0.32)} Q${L(0, 0.72)} ${L(0.2, 0.32)} Z`, '#c2334f'); break;
    case 'grin': g += P(`M${L(-0.42, 0.3)} Q${L(0, 0.75)} ${L(0.42, 0.3)} Z`, '#fff'); break;
    case 'flat': g += P(`M${L(-0.18, 0.4)} L${L(0.18, 0.4)}`); break;
    case 'o': g += E(x, y + 0.45 * s, 0.1 * s, 0.13 * s, '#c2334f'); break;
    default: g += P(`M${L(-0.24, 0.3)} Q${L(-0.12, 0.46)} ${L(0, 0.27)} Q${L(0.12, 0.46)} ${L(0.24, 0.3)}`);
  }
  // whiskers
  if (o.whiskers !== false) g += `<path d="M${L(-0.62, 0.12)} L${L(-1.3, 0.02)} M${L(-0.62, 0.24)} L${L(-1.28, 0.3)} M${L(0.62, 0.12)} L${L(1.3, 0.02)} M${L(0.62, 0.24)} L${L(1.28, 0.3)}" stroke="${OL}" stroke-width="1.6" stroke-linecap="round"/>`;
  return g;
}
const star = (x, y, r, f) => { let d = ''; for (let i = 0; i < 10; i++) { const a = Math.PI / 5 * i - Math.PI / 2, rr = i % 2 ? r * .45 : r; d += (i ? 'L' : 'M') + (x + Math.cos(a) * rr).toFixed(1) + ' ' + (y + Math.sin(a) * rr).toFixed(1); } return P(d + 'Z', f, 'stroke-width="2"'); };
const spark = (x, y, r) => star(x, y, r, '#ffd23f') + `<circle cx="${x}" cy="${y}" r="${r * .3}" fill="#fff"/>`;

const A = {};
A.mine = () => {
  let g = `<circle cx="60" cy="62" r="40" fill="#ff5d3b" opacity=".18"/>`;
  g += P('M80 30 Q92 14 100 18', 'none', 'stroke-width="4"') + `<rect x="74" y="27" width="14" height="10" rx="2" fill="#6b5b6e" ${st} transform="rotate(35 81 32)"/>`;
  g += spark(101, 16, 11);
  g += P('M30 42 L33 16 L50 31 Z', '#2c2333') + P('M90 42 L87 16 L70 31 Z', '#2c2333');
  g += C(60, 64, 36, '#2c2333');
  g += `<path d="M38 52 Q44 36 58 32" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".35"/>`;
  g += E(46, 60, 8, 7, '#ffd23f') + `<ellipse cx="46" cy="60" rx="1.8" ry="6" fill="${OL}"/>` + E(74, 60, 8, 7, '#ffd23f') + `<ellipse cx="74" cy="60" rx="1.8" ry="6" fill="${OL}"/>`;
  g += `<path d="M37 50 L53 55 M83 50 L67 55" ${st} stroke="#ffd23f"/>`;
  g += P('M44 76 Q60 90 76 76 Z', '#fff') + `<path d="M50 79 L52 84 M60 81 L60 87 M70 79 L68 84" stroke="${OL}" stroke-width="2"/>`;
  return g;
};
A.defuse = () => {
  let g = P('M96 80 Q100 60 88 44 Q82 34 90 22', 'none', 'stroke-width="4.5" stroke="#b07a3a"') + spark(91, 19, 9);
  g += C(96, 92, 16, '#2c2333') + `<path d="M88 84 Q91 79 97 78" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".35"/>` + `<rect x="91" y="73" width="10" height="7" rx="2" fill="#6b5b6e" ${st}/>`;
  g += E(26, 94, 22, 14, '#9fd8cb') + head(27, 64, 19, { col: '#9fd8cb', eyes: 'happy', mouth: 'grin', inner: '#ffc6d3' });
  // big open scissors, pivot (72,50); the blades close on the fuse
  g += P('M78 48 L108 34 L110 40 Z', '#e6edf3') + P('M78 48 L106 58 L103 63 Z', '#e6edf3') + C(78, 48, 3.4, '#fff');
  g += P('M78 48 L66 42', 'none', 'stroke-width="6" stroke="#ff5d3b"') + P('M78 48 L67 56', 'none', 'stroke-width="6" stroke="#ff5d3b"');
  g += E(60, 39, 6.5, 5, '#ffd8cf', 'stroke="#ff5d3b" stroke-width="4"') + E(61, 59, 6.5, 5, '#ffd8cf', 'stroke="#ff5d3b" stroke-width="4"');
  g += E(52, 62, 7, 5.5, '#9fd8cb');
  return g;
};
A.attack = () => {
  let g = `<path d="M6 30 L34 38 M2 50 L30 52 M8 70 L32 64" stroke="#ff5d3b" stroke-width="4" stroke-linecap="round" opacity=".8"/>`;
  g += `<g transform="rotate(-12 64 60)">` + P('M36 70 Q34 48 64 50 Q98 52 96 72 Q90 88 64 86 Q38 86 36 70 Z', '#8a8fa3') + P('M30 74 Q14 66 18 52', 'none', 'stroke-width="6" stroke="#8a8fa3"') + P('M30 74 Q14 66 18 52', 'none');
  g += P('M92 74 L110 80 L108 86 L90 82 Z', '#8a8fa3') + P('M92 62 L112 62 L112 68 L92 70 Z', '#8a8fa3');
  g += `<path d="M110 79 L116 77 M111 83 L117 83 M112 61 L118 58 M112 66 L118 66" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>` + `</g>`;
  g += head(76, 40, 22, { col: '#8a8fa3', eyes: 'slit', eyeCol: '#ffd23f', brow: 'angry', mouth: 'open', stripes: '#5d637a' });
  return g;
};
A.skip = () => {
  let g = `<text x="78" y="26" font-family="Luckiest Guy,Impact,sans-serif" font-size="16" fill="#7048e8">z</text><text x="90" y="16" font-family="Luckiest Guy,Impact,sans-serif" font-size="22" fill="#7048e8">Z</text>`;
  g += head(58, 56, 24, { col: '#f6a04d', eyes: 'sleep', mouth: 'w', stripes: '#d9792a' });
  g += P('M18 62 L98 62 L94 104 L22 104 Z', '#d6a46a') + P('M18 62 L6 50 L42 50 L50 62', '#e8bd85') + P('M98 62 L112 50 L76 50 L70 62', '#e8bd85');
  g += E(42, 64, 8, 5, '#f6a04d') + E(74, 64, 8, 5, '#f6a04d');
  g += `<path d="M40 82 L80 82" stroke="#b07a3a" stroke-width="3" stroke-dasharray="6 5" stroke-linecap="round"/>`;
  return g;
};
A.favor = () => {
  let g = E(60, 92, 30, 18, '#ffe3b8') + head(60, 50, 30, { col: '#ffe3b8', eyes: 'big', mouth: 'o', brow: 'worry', inner: '#ffb3c6' });
  g += P('M46 86 Q60 70 74 86 Q60 98 46 86 Z', '#ffe3b8');
  g += P('M60 104 C48 94 44 86 52 82 C56 80 60 84 60 86 C60 84 64 80 68 82 C76 86 72 94 60 104 Z', '#ff5d7a', 'transform="translate(0 -12) scale(1)"');
  g += star(18, 24, 6, '#ffd23f') + star(102, 30, 5, '#ffd23f');
  return g;
};
A.shuffle = () => {
  let g = `<g fill="none" stroke-width="3.2" stroke-linecap="round"><path d="M14 58 A46 30 0 0 1 106 52" stroke="#c98a00"/><path d="M106 66 A46 30 0 0 1 14 72" stroke="#c98a00"/></g>`;
  g += `<path d="M100 44 L107 52 L97 56 M20 80 L13 72 L23 68" fill="none" ${st} stroke="#c98a00"/>`;
  [[16, 30, -20, '#ff5d3b'], [96, 88, 18, '#3346d3'], [100, 20, 12, '#0e9f8e'], [20, 92, -10, '#7048e8']].forEach(([x, y, r, c]) => { g += `<rect x="${x - 8}" y="${y - 11}" width="16" height="22" rx="3" fill="${c}" ${st} transform="rotate(${r} ${x} ${y})"/>`; });
  g += `<g transform="rotate(14 60 60)">` + head(60, 60, 26, { col: '#f7f2e8', eyes: 'wide', mouth: 'open', patch: '#f6a04d', inner: '#ffb3c6' }) + `</g>`;
  return g;
};
A.future = () => {
  let g = `<circle cx="60" cy="86" r="22" fill="#b9a7ff" opacity=".35"/>`;
  g += head(60, 50, 24, { col: '#3b3346', eyes: 'slit', eyeCol: '#7ef0d8', mouth: 'w', inner: '#c9b8ff', blush: false });
  g += P('M34 34 L60 0 L86 34 Q60 42 34 34 Z', '#7048e8') + star(58, 18, 5, '#ffd23f') + star(70, 28, 3.5, '#ffd23f');
  g += C(60, 86, 18, '#c8f1ff') + `<path d="M50 80 Q54 74 60 74" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
  g += P('M44 102 L76 102 L72 96 L48 96 Z', '#c98a00');
  g += E(40, 88, 7, 5, '#3b3346') + E(80, 88, 7, 5, '#3b3346');
  return g;
};
A.nope = () => {
  let g = `<circle cx="60" cy="56" r="44" fill="none" stroke="#e03131" stroke-width="9"/><path d="M29 25 L91 87" stroke="#e03131" stroke-width="9" stroke-linecap="round"/>`;
  g += head(54, 58, 24, { col: '#f5f5f2', eyes: 'side', brow: 'angry', mouth: 'flat', patch: '#3b3346', inner: '#ffb3c6' });
  g += P('M78 70 Q76 44 86 40 Q96 40 96 70 Z', '#f5f5f2') + `<path d="M84 44 L84 52 M90 43 L90 51" stroke="${OL}" stroke-width="2" stroke-linecap="round"/>` + E(90, 48, 5, 4, PINK, 'stroke-width="0"');
  return g;
};
A.c1 = () => { // toast cat
  let g = P('M22 40 Q16 14 36 16 L42 26 Q60 18 78 26 L84 16 Q104 14 98 40 Q104 54 98 98 L22 98 Q16 54 22 40 Z', '#c98a4a');
  g += P('M30 44 Q28 28 40 30 L46 36 Q60 30 74 36 L80 30 Q92 28 90 44 Q94 56 90 90 L30 90 Q26 56 30 44 Z', '#ffe0a8', 'stroke-width="0"');
  g += head(60, 64, 22, { col: 'none', eyes: 'happy', mouth: 'w', whiskers: true, blush: true }).replace(/<path d="M[^"]*Z" fill="none"[^>]*>/g, '');
  g += `<path d="M40 50 Q45 46 50 50 M70 50 Q75 46 80 50" fill="none" stroke="#c98a4a" stroke-width="2" stroke-linecap="round"/>`;
  return g;
};
A.c2 = () => { // loaf cat
  let g = P('M14 100 Q10 58 46 54 L84 54 Q110 56 108 100 Z', '#f6a04d') + `<path d="M40 62 Q44 80 40 98 M60 58 Q64 80 60 98 M80 60 Q84 80 80 98" fill="none" stroke="#d9792a" stroke-width="4" stroke-linecap="round"/>`;
  g += P('M104 92 Q116 86 112 74', 'none', 'stroke-width="7" stroke="#f6a04d"') + P('M104 92 Q116 86 112 74');
  g += head(48, 50, 26, { col: '#f6a04d', eyes: 'happy', mouth: 'w', stripes: '#d9792a' });
  return g;
};
A.c3 = () => { // sushi cat
  let g = E(60, 88, 46, 16, '#fbfaf6');
  g += `<g fill="#e9e4d8">${[[34, 90], [50, 94], [70, 92], [86, 88], [44, 84], [76, 84]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="5" ry="3"/>`).join('')}</g>`;
  g += P('M16 80 Q20 58 52 60 L86 60 Q108 62 104 80 Q60 88 16 80 Z', '#ff8a5c') + `<path d="M36 64 Q40 72 38 80 M60 62 Q64 72 62 82 M84 64 Q88 72 86 80" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity=".85"/>`;
  g += `<rect x="54" y="58" width="16" height="44" fill="#24493a" ${st}/>`;
  g += head(32, 52, 20, { col: '#ff8a5c', eyes: 'open', mouth: 'w', inner: '#ffd0c0' });
  return g;
};
A.c4 = () => { // disco cat
  let g = '';
  ['#ff5d3b', '#ffd23f', '#0e9f8e', '#7048e8'].forEach((c, i) => { g += `<path d="M60 18 L${8 + i * 34} 110 L${24 + i * 34} 110 Z" fill="${c}" opacity=".22"/>`; });
  g += C(60, 16, 12, '#cfd6e0') + `<path d="M48 16 L72 16 M60 4 L60 28 M51 9 L69 23 M51 23 L69 9" stroke="#8a95a6" stroke-width="1.5"/>` + `<path d="M60 0 L60 4" ${st}/>`;
  g += E(60, 94, 28, 15, '#f7f2e8') + head(60, 62, 26, { col: '#f7f2e8', eyes: 'none', mouth: 'grin', inner: '#ff9db5', patch: '#8a8fa3' });
  g += P('M34 52 L86 52 L84 64 Q74 70 66 62 L54 62 Q46 70 36 64 Z', '#ff3d9a') + `<path d="M40 56 L46 56 M72 56 L78 56" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`;
  g += star(16, 46, 5, '#ffd23f') + star(104, 52, 6, '#ffd23f');
  return g;
};
A.c5 = () => { // cactus cat
  let g = P('M36 84 L84 84 L78 106 L42 106 Z', '#e8590c') + `<rect x="32" y="78" width="56" height="10" rx="3" fill="#ff8a4c" ${st}/>`;
  g += P('M24 62 Q14 62 14 50 Q14 40 22 42 Q26 44 26 54', '#3fa66b') + P('M96 56 Q106 56 106 44 Q106 34 98 36 Q94 38 94 48', '#3fa66b');
  g += P('M28 80 Q24 48 30 36 L94 36 Q100 48 92 80 Z', '#3fa66b');
  g += head(60, 48, 28, { col: '#3fa66b', eyes: 'happy', mouth: 'w', inner: '#a8e6b8' });
  g += `<g stroke="${OL}" stroke-width="1.6" stroke-linecap="round">${[[34, 66], [44, 72], [76, 70], [86, 62], [60, 74], [20, 50], [102, 46]].map(([x, y]) => `<path d="M${x} ${y} l3 -3 M${x} ${y} l-3 -3"/>`).join('')}</g>`;
  g += C(84, 22, 6, '#ff5d9a') + C(84, 22, 2.5, '#ffd23f', 'stroke-width="0"');
  return g;
};

const svg = (k, cls = '') => A[k] ? `<svg class="${cls}" viewBox="0 0 120 110" aria-hidden="true">${N(A[k]())}</svg>` : '';
const back = () => `<svg viewBox="0 0 120 110" aria-hidden="true">${N(A.mine())}</svg>`;
return { svg, back, head, OL };
})();
