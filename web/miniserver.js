// Два компактных датчика в шапке «CRM»: процессор и память этого сервера, чтобы было видно, как работа грузит сервер.
// Данные лёгкие (/server/now, без опроса других серверов). Клик — раздел «Сервер». Ошибка запроса — «—», без всплывающих окон.
import { $, h, api } from '/ui.js';
import { gauge, LV, LVN, cpuInfo, ramInfo, aim } from '/gauges.js';
const ONE = (k, t) => `<span class="mm meter" data-mm="${k}"><span class="mv">${gauge()}</span><span class="mt"><b>${t} <i class="val">—</i></b><small class="sub"></small></span></span>`;
export const miniHtml = () => `<button type="button" class="mini-srv" title="Нагрузка сервера — открыть раздел «Сервер»">${ONE('cpu', 'Процессор')}${ONE('ram', 'Память')}</button>`;
// Показать данные x ({cpu, cores, mem}) в группе el; x = null — прочерки
export function paintMini(el, x) {
  const P = { cpu: x ? cpuInfo(x) : null, ram: x ? ramInfo(x.mem) : null }, T = [];
  for (const k of ['cpu', 'ram']) {
    const e = $(`[data-mm="${k}"]`, el), i = P[k]; if (!e) continue;
    e.className = 'mm meter' + (i ? ' lv-' + LVN[i.lv] : ''); $('.val', e).textContent = i ? i.val : '—'; $('.sub', e).textContent = i ? (k === 'ram' ? i.sub.replace(/^[^·]*· /, '').replace(' ГБ из', ' из') : i.sub) : ''; aim(e, i ? i.p : 0);
    T.push(i ? `${k === 'cpu' ? 'Процессор' : 'Память'} ${i.val} · ${i.sub}` : '');
  }
  const t = T.filter(Boolean); el.title = (t.length ? t.join('\n') + '\n' : 'Нагрузка сервера\n') + 'Нажмите — раздел «Сервер»'; el.setAttribute('aria-label', (t.join('; ') || 'Нагрузка сервера') + ' — открыть раздел «Сервер»');
}
// Живая группа: обновление раз в 5 с, один таймер; close() останавливает. go() — переход в «Сервер».
export function miniServer(box, go) {
  const el = h(miniHtml()); box.append(el); let timer = null, closed = false, busy = false;
  // вкладка браузера скрыта — сервер не спрашиваем
  const tick = async () => { if (closed || busy || document.hidden) return; busy = true; try { const x = await api('GET', '/server/now'); if (!closed) paintMini(el, x); } catch { if (!closed) paintMini(el, null); } finally { busy = false; } };
  el.onclick = () => go(); paintMini(el, null); tick(); timer = setInterval(tick, 5000);
  return { close: () => { closed = true; clearInterval(timer); timer = null; } };
}
