// Общее для «Сервера» и шапки «CRM»: уровни по загрузке, подписи, стрелочная шкала, расчёт процента и поворот стрелки.
// Уровни: до 70 % — зелёный, до 90 % — жёлтый, дальше — красный.
import { gb } from '/ui.js';
let gid = 0; export const nextId = () => ++gid;
export const pct = (u, all) => (all ? Math.round((100 * u) / all) : 0);
export const clamp = (p) => Math.max(0, Math.min(100, Math.round(p || 0)));
// Стрелка и приглушённые секции шкалы внутри элемента e
export function aim(e, p) { const n = e.querySelector('.needle'); if (n) { n.style.transform = `rotate(${(180 * p) / 100}deg)`; e.querySelectorAll('.seg').forEach((s) => s.classList.toggle('dim', p / 100 <= +s.dataset.from)); } }
// Что показать про процессор и память: число, уровень, подпись под ним
export const cpuInfo = (x) => { const n = x?.cpu; return n === null || n === undefined ? { p: 0, val: '—', sub: 'меряю…', lv: 0 } : { p: clamp(n), val: n + ' %', sub: `${SAY.cpu[LV(n)]}${x.cores ? ' · ядер: ' + x.cores : ''}`, lv: LV(n) }; };
export const ramInfo = (m) => { if (!m) return null; const r = pct(m.used, m.total); return { p: clamp(r), val: r + ' %', sub: `${SAY.ram[LV(r)]} · ${gb(m.used)} из ${gb(m.total)}`, lv: LV(r) }; };
export const LV = (p) => (p >= 90 ? 2 : p >= 70 ? 1 : 0), LVN = ['ok', 'warn', 'bad'];
export const SAY = { cpu: ['спокойно', 'нагружен', 'на пределе'], ram: ['свободно', 'занята сильно', 'на пределе'], disk: ['места хватает', 'место кончается', 'места почти нет'], quota: ['в норме', 'тратится быстро', 'почти исчерпан'] };
export function gauge() {
  const id = 'g' + nextId(), R = 84, r = 58, pt = (a, d) => `${(100 + d * Math.cos(a)).toFixed(2)} ${(100 - d * Math.sin(a)).toFixed(2)}`;
  // Секции по тем же порогам, что и подпись: до 70 % зелёные, 70–90 % жёлтая и оранжевая, дальше красная
  const B = [0, 0.35, 0.7, 0.8, 0.9, 1], seg = (i) => { const a0 = Math.PI * (1 - B[i]) - 0.022, a1 = Math.PI * (1 - B[i + 1]) + 0.022; return `M${pt(a0, R)}A${R} ${R} 0 0 1 ${pt(a1, R)}L${pt(a1, r)}A${r} ${r} 0 0 0 ${pt(a0, r)}Z`; };
  return `<svg class="gauge" viewBox="0 0 200 116" aria-hidden="true"><defs><linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3f4f6"/><stop offset=".55" stop-color="#b8bdc3"/><stop offset="1" stop-color="#7b8188"/></linearGradient><radialGradient id="${id}h" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#b9bec4"/><stop offset="1" stop-color="#666c73"/></radialGradient><linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`
    + `<path d="M${pt(Math.PI, R + 8)}A${R + 8} ${R + 8} 0 0 1 ${pt(0, R + 8)}" fill="none" stroke="url(#${id}m)" stroke-width="7" stroke-linecap="round"/>`
    + ['#31b843', '#8fd12f', '#f2c81d', '#f58a1a', '#dc2a26'].map((c, i) => `<path class="seg" data-from="${B[i]}" d="${seg(i)}" fill="${c}"/>`).join('')
    + `<path d="M${pt(Math.PI, R)}A${R} ${R} 0 0 1 ${pt(0, R)}L${pt(0, r)}A${r} ${r} 0 0 0 ${pt(Math.PI, r)}Z" fill="url(#${id}s)" pointer-events="none"/>`
    + `<g class="needle"><path d="M100 95.5L20 100l80 4.5z" fill="#3b4047"/></g><circle cx="100" cy="100" r="11" fill="url(#${id}h)" stroke="#5f656c"/><circle class="tip" cx="100" cy="100" r="4"/></svg>`;
}
