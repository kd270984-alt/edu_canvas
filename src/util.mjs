// Общее для сервера холста: ошибка с кодом ответа и проверка текста.
export class Bad extends Error { constructor(m, s = 400) { super(m); this.status = s; } }
export const str = (v, n, name) => { const s = String(v ?? '').trim(); if (!s) throw new Bad(`Заполните: ${name}`); if (s.length > n) throw new Bad(`${name}: не длиннее ${n} знаков`); return s; };
export const opt = (v, n) => String(v ?? '').trim().slice(0, n);
export const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const NW = 236, NH = 92;
const COLORS = ['a', 'b', 'c', 'd', 'e'];

// Где поставить новую область: справа от последней, по три в ряд; место занято (области двигали) — под всеми
export const GAP = 24;
export const clash = (r, b, g = GAP) => r.x < b.x + b.w + g && b.x < r.x + r.w + g && r.y < b.y + b.h + g && b.y < r.y + r.h + g;
export function areaSpot(areas, w = 560, h = 320) {
  if (!areas.length) return { x: 0, y: 0, color: 'a', sort: 0 };
  const n = areas.length, row = Math.floor(n / 3), col = n % 3, top = row ? Math.max(...areas.filter((a) => a.sort < row * 3).map((a) => a.y + a.h)) + 60 : 0;
  const left = col ? Math.max(...areas.filter((a) => a.sort >= row * 3 && a.sort < n).map((a) => a.x + a.w), 0) + 60 : 0;
  const free = !areas.some((b) => clash({ x: left, y: top, w, h }, b));
  return { x: free ? left : 0, y: free ? top : Math.max(...areas.map((a) => a.y + a.h)) + 60, color: COLORS[n % 5], sort: n };
}
// Свободное место для карточки внутри области; need — до какой высоты области растянуть
export function nodeSpot(area, nodes) {
  const inA = nodes.filter((n) => n.area_id === area.id), cols = Math.max(1, Math.floor((area.w - 20) / (NW + 24)));
  for (let r = 0; r < 20; r++) for (let c = 0; c < cols; c++) {
    const x = area.x + 22 + c * (NW + 24), y = area.y + 62 + r * (NH + 26);
    if (!inA.some((n) => Math.abs(n.x - x) < NW && Math.abs(n.y - y) < NH)) return { x, y, need: y + NH + 22 - area.y };
  }
  return { x: area.x + 22, y: area.y + 62, need: 0 };
}
