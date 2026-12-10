// Холст: области, агенты и связи. Ученик рисует замысел (черновики) и пишет пожелания, строит нейросеть.
// Движение на экране — только от настоящих событий: состояние агентов из Paperclip и изменения холста.
import { $, $$, h, esc, ico, api, toast, modal, form, ask, STATE, stateText, AGENT_ICONS } from '/ui.js';
export const NW = 236, NH = 92;
const GAP = 24; // столько свободного места держим между областями (как на сервере)
const COLORS = ['a', 'b', 'c', 'd', 'e'];
const plural = (n, a, b, c) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 > 20) ? b : c}`;
export class Canvas {
  constructor(root, app) {
    this.app = app; this.v = { x: 40, y: 30, k: 1 }; this.areas = []; this.nodes = []; this.links = []; this.agents = []; this.notes = []; this.events = []; this.born = new Map();
    this.follow = localStorage.getItem('canvas-follow') !== '0';
    this.el = h(`<section class="board" aria-label="Холст агентов" tabindex="0"><div class="world"><div class="areas"></div><svg class="links" overflow="visible"><defs><marker id="arw" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M1.5 1.5L8 5l-6.5 3.5" fill="none" stroke="context-stroke" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker></defs><g></g></svg><div class="nodes"></div><svg class="drawing" overflow="visible"><path/></svg></div>
      <div class="tools"><button class="primary" data-area>${ico('plus', 18)} Область</button><button data-agent>${ico('robot', 18)} Агент</button><button data-how>${ico('chat', 18)} Как строить</button></div>
      <div class="say" role="status" aria-live="polite" hidden></div>
      <div class="zoom"><button class="icon" data-out aria-label="Мельче">${ico('minus', 18)}</button><span data-k>100 %</span><button class="icon" data-in aria-label="Крупнее">${ico('plus', 18)}</button><button class="icon" data-fit aria-label="Показать всё" title="Показать всё">${ico('fit', 18)}</button><button class="icon" data-follow aria-pressed="${this.follow}" title="Камера следит за стройкой">${ico('eye', 18)}</button></div>
      <div class="tray" hidden></div><div class="empty" hidden></div></section>`);
    root.append(this.el); this.world = $('.world', this.el);
    $('[data-area]', this.el).onclick = () => this.newArea(); $('[data-agent]', this.el).onclick = () => this.app.createDraft(null); $('[data-how]', this.el).onclick = () => this.app.howTo();
    $('[data-in]', this.el).onclick = () => this.zoom(1.2); $('[data-out]', this.el).onclick = () => this.zoom(1 / 1.2); $('[data-fit]', this.el).onclick = () => this.fit();
    $('[data-follow]', this.el).onclick = (e) => { this.follow = !this.follow; localStorage.setItem('canvas-follow', this.follow ? '1' : '0'); e.currentTarget.setAttribute('aria-pressed', this.follow); toast(this.follow ? 'Камера следит за стройкой' : 'Камера стоит на месте'); };
    this.el.addEventListener('wheel', (e) => { e.preventDefault(); const b = this.el.getBoundingClientRect(); if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * 0.01), e.clientX - b.left, e.clientY - b.top); else { this.v.x -= e.deltaX; this.v.y -= e.deltaY; this.move(); } }, { passive: false });
    this.el.addEventListener('pointerdown', (e) => { if (e.button === 0 && (e.target === this.el || e.target === this.world || e.target.closest('.areas') && !e.target.closest('button,input,.ahead,.rsz'))) this.pan(e); });
    this.el.addEventListener('keydown', (e) => { if (e.target !== this.el) return; const s = 60, d = { ArrowLeft: [s, 0], ArrowRight: [-s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key]; if (d) { this.v.x += d[0]; this.v.y += d[1]; this.move(); e.preventDefault(); } if (e.key === '+' || e.key === '=') this.zoom(1.2); if (e.key === '-') this.zoom(1 / 1.2); if (e.key === '0') this.fit(); });
    try { Object.assign(this.v, JSON.parse(localStorage.getItem('canvas-view') || '{}')); this.seen = !!localStorage.getItem('canvas-view'); } catch { /* первый раз */ }
    this.move();
    document.addEventListener('pointerdown', (e) => { if (this.tipId && !e.target.closest?.('.ltip') && e.target.closest?.('g.link')?.dataset.id !== this.tipId) this.tipClose(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.tipId && !document.querySelector('#layer .veil')) this.tipClose(); });
  }
  pt(e) { const b = this.el.getBoundingClientRect(); return { x: (e.clientX - b.left - this.v.x) / this.v.k, y: (e.clientY - b.top - this.v.y) / this.v.k }; }
  move() { this.world.style.transform = `translate(${this.v.x}px,${this.v.y}px) scale(${this.v.k})`; this.el.style.setProperty('--gx', this.v.x + 'px'); this.el.style.setProperty('--gy', this.v.y + 'px'); this.el.style.setProperty('--gk', 24 * this.v.k + 'px'); this.el.style.setProperty('--tk', Math.max(1, 1 / this.v.k)); $('[data-k]', this.el).textContent = Math.round(this.v.k * 100) + ' %'; clearTimeout(this.st); this.st = setTimeout(() => localStorage.setItem('canvas-view', JSON.stringify(this.v)), 300); }
  zoom(f, x = this.el.clientWidth / 2, y = this.el.clientHeight / 2) { const k = Math.min(2, Math.max(0.25, this.v.k * f)), r = k / this.v.k; this.v.x = x - (x - this.v.x) * r; this.v.y = y - (y - this.v.y) * r; this.v.k = k; this.move(); }
  box() { return [...this.areas.map((a) => [a.x, a.y, a.x + a.w, a.y + a.h]), ...this.nodes.map((n) => [n.x, n.y, n.x + NW, n.y + NH])]; }
  fit() { const b = this.box(); if (!b.length) { this.v = { x: 40, y: 30, k: 1 }; return this.move(); } const x0 = Math.min(...b.map((q) => q[0])), y0 = Math.min(...b.map((q) => q[1])), x1 = Math.max(...b.map((q) => q[2])), y1 = Math.max(...b.map((q) => q[3])), W = this.el.clientWidth, H = this.el.clientHeight, k = Math.min(1.1, Math.max(0.25, Math.min((W - 80) / (x1 - x0), (H - 130) / (y1 - y0)))); this.v = { k, x: (W - (x1 - x0) * k) / 2 - x0 * k, y: 70 + Math.max(0, (H - 130 - (y1 - y0) * k) / 2) - y0 * k }; this.move(); }
  // Плавно подвести камеру к месту (x0..x1, y0..y1), если его не видно
  glide(x0, y0, x1, y1) {
    const W = this.el.clientWidth, H = this.el.clientHeight, k = this.v.k, sx = x0 * k + this.v.x, sy = y0 * k + this.v.y, ex = x1 * k + this.v.x, ey = y1 * k + this.v.y;
    if (sx > 40 && sy > 70 && ex < W - 40 && ey < H - 40) return;
    const from = { ...this.v }, to = { k, x: W / 2 - ((x0 + x1) / 2) * k, y: H / 2 - ((y0 + y1) / 2) * k }, t0 = performance.now(), dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 650;
    const step = (t) => { const p = dur ? Math.min(1, (t - t0) / dur) : 1, e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; this.v.x = from.x + (to.x - from.x) * e; this.v.y = from.y + (to.y - from.y) * e; this.move(); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  drag(e, onMove, onEnd) { e.preventDefault(); const s = this.pt(e), id = e.pointerId, t = this.el; t.setPointerCapture(id); let moved = false; const mv = (m) => { const p = this.pt(m); if (!moved && Math.hypot(p.x - s.x, p.y - s.y) * this.v.k < 4) return; moved = true; onMove(p, p.x - s.x, p.y - s.y, m); }, up = (m) => { t.removeEventListener('pointermove', mv); t.removeEventListener('pointerup', up); t.removeEventListener('pointercancel', up); try { t.releasePointerCapture(id); } catch { /* уже */ } onEnd(moved, this.pt(m), m); }; t.addEventListener('pointermove', mv); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up); }
  pan(e) { const x = e.clientX, y = e.clientY, vx = this.v.x, vy = this.v.y; this.el.classList.add('pan'); this.drag(e, (p, dx, dy, m) => { this.v.x = vx + m.clientX - x; this.v.y = vy + m.clientY - y; this.move(); }, (moved) => { this.el.classList.remove('pan'); if (!moved) this.app.select(null); }); }

  // Новое состояние холста. hints — что изменилось: новое подсвечиваем, к построенному нейросетью подводим камеру.
  set(c, hints = null) {
    const before = { a: new Set(this.areas.map((x) => x.id)), n: new Set(this.nodes.map((x) => x.agent_id)), l: new Set(this.links.map((x) => x.id)), e: this.events.at(-1)?.id || 0 };
    this.areas = c.areas; this.nodes = c.nodes; this.links = c.links; this.avatars = c.avatars || {}; this.notes = c.notes || []; this.events = c.events || [];
    if (hints) {
      const fresh = [...this.areas.filter((x) => !before.a.has(x.id)).map((x) => ['a', x.id]), ...this.nodes.filter((x) => !before.n.has(x.agent_id)).map((x) => ['n', x.agent_id]), ...this.links.filter((x) => !before.l.has(x.id)).map((x) => ['l', x.id])];
      for (const [, id] of fresh) this.born.set(id, Date.now()); setTimeout(() => this.draw(), 1700);
      const ev = this.events.filter((x) => x.id > before.e); if (ev.length) this.saying(ev.at(-1));
      const last = fresh.at(-1); if (last && this.follow && !this.dragging) { const [k, id] = last, o = k === 'a' ? this.areas.find((x) => x.id === id) : k === 'n' ? this.nodes.find((x) => x.agent_id === id) : null; if (o) setTimeout(() => (k === 'a' ? this.glide(o.x, o.y, o.x + o.w, o.y + o.h) : this.glide(o.x, o.y, o.x + NW, o.y + NH)), 60); }
    }
    this.draw(); if (!this.seen) { this.seen = true; this.fit(); }
  }
  live(agents) { this.agents = agents; this.draw(); }
  // Строка «что делает нейросеть»: видна, пока свежая
  saying(e) { const s = $('.say', this.el); s.className = `say k-${e.kind}`; s.innerHTML = `${ico(e.kind === 'warn' ? 'bell' : 'robot', 18)}<span>${esc(e.text)}</span>`; s.hidden = false; clearTimeout(this.sayT); this.sayT = setTimeout(() => { s.hidden = true; }, e.kind === 'warn' ? 30000 : 12000); }
  born_(id) { const t = this.born.get(id); if (!t) return ''; if (Date.now() - t > 1600) { this.born.delete(id); return ''; } return ' born'; }
  areaAt(x, y) { return [...this.areas].reverse().find((a) => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) || null; }
  freeSpot(a, skip = null) { const inA = this.nodes.filter((n) => n.area_id === a.id && n.agent_id !== skip); for (let r = 0; r < 12; r++) for (let c = 0; c < Math.max(1, Math.floor((a.w - 20) / (NW + 24))); c++) { const x = a.x + 22 + c * (NW + 24), y = a.y + 62 + r * (NH + 26); if (!inA.some((n) => Math.abs(n.x - x) < NW && Math.abs(n.y - y) < NH)) return { x, y, need: y + NH + 22 - a.y }; } return { x: a.x + 22, y: a.y + 62, need: 0 }; }
  center() { return { x: (this.el.clientWidth / 2 - this.v.x) / this.v.k, y: (this.el.clientHeight / 2 - this.v.y) / this.v.k }; }
  // Карточка холста: черновик (только у холста) или настоящий агент (из Paperclip)
  item(id) { const n = this.nodes.find((x) => x.agent_id === id); if (n?.kind === 'draft') return { id, draft: true, name: n.name, title: n.title, state: 'draft', node: n }; const a = this.agents.find((x) => x.id === id); return a ? { ...a, draft: false, node: n } : null; }
  wishes(target, id) { return this.notes.filter((x) => x.target === target && x.target_id === id && x.status === 'open'); }

  draw() { if (this.dragging) { this.later = true; return; } this.drawAreas(); this.drawNodes(); this.drawLinks(); this.drawTray(); const e = $('.empty', this.el), no = !this.areas.length && !this.nodes.length; e.hidden = !no; if (no && !e.firstChild) { e.append(h(`<div><h2>Холст пуст</h2><p>Напишите своей нейросети, какая команда нужна, — она нарисует план здесь. Или нарисуйте его сами: область, агенты и связи, потом скажите нейросети «построй».</p><div class="row"><button class="primary" data-a>${ico('plus', 18)} Нарисовать область</button><button data-h>Как строить</button></div></div>`)); $('[data-a]', e).onclick = () => this.newArea(); $('[data-h]', e).onclick = () => this.app.howTo(); } }
  drawAreas() {
    const box = $('.areas', this.el); box.replaceChildren(...this.areas.map((a) => {
      const n = this.nodes.filter((x) => x.area_id === a.id && this.item(x.agent_id)), built = n.filter((x) => x.kind !== 'draft').length, run = n.filter((x) => this.agents.find((g) => g.id === x.agent_id)?.state === 'run').length, wl = this.wishes('area', a.id).length;
      const sw = a.status === 'draft' ? '<span class="tag-draft">черновик</span>' : `<button class="sw ${a.status === 'on' ? 'on' : ''}" data-sw role="switch" aria-checked="${a.status === 'on'}" title="${a.status === 'on' ? 'Выключить всю область' : 'Включить всю область'}"><i></i></button>`;
      const e = h(`<div class="area c-${a.color} st-${a.status}${this.born_(a.id)}" data-area="${esc(a.id)}" style="left:${a.x}px;top:${a.y}px;width:${a.w}px;height:${a.h}px"><div class="ahead" title="Тащите за шапку">${sw}<b>${esc(a.title)}</b><span>${n.length ? plural(n.length, 'агент', 'агента', 'агентов') + (n.length > built ? ` · черновиков ${n.length - built}` : '') + (run ? ` · работает ${run}` : '') : 'пока пусто'}</span>${wl ? `<em class="wish" title="Открытые пожелания">${ico('chat', 14)} ${wl}</em>` : ''}<button class="icon" data-add title="Нарисовать агента здесь" aria-label="Нарисовать агента в «${esc(a.title)}»">${ico('plus', 18)}</button><button class="icon" data-set title="Область" aria-label="Открыть «${esc(a.title)}»">${ico('pen', 16)}</button></div>${a.note ? `<p class="anote">${esc(a.note)}</p>` : ''}<div class="rsz" title="Размер"></div></div>`);
      $('[data-add]', e).onclick = () => this.app.createDraft(a); $('[data-set]', e).onclick = () => this.editArea(a);
      const s = $('[data-sw]', e); if (s) s.onclick = (ev) => { ev.stopPropagation(); this.areaSwitch(a); };
      // Перетаскивание области: на чужую — та светится; отпустили на занятом — область отъезжает на ближайшее свободное место
      $('.ahead', e).addEventListener('pointerdown', (p) => {
        if (p.button || p.target.closest('button')) return; p.stopPropagation(); const x = a.x, y = a.y, mine = this.nodes.filter((q) => q.area_id === a.id).map((q) => ({ q, x: q.x, y: q.y, e: $(`.node[data-id="${q.agent_id}"]`, this.el) })); this.dragging = true;
        this.drag(p, (_, dx, dy) => { a.x = Math.round(x + dx); a.y = Math.round(y + dy); e.style.left = a.x + 'px'; e.style.top = a.y + 'px'; e.classList.add('lift'); for (const m of mine) { m.q.x = Math.round(m.x + dx); m.q.y = Math.round(m.y + dy); if (m.e) { m.e.style.left = m.q.x + 'px'; m.e.style.top = m.q.y + 'px'; } } this.drawLinks(); const hit = this.hits(a); this.clashMark(hit); e.classList.toggle('clashing', hit.length > 0); }, async (moved) => {
          e.classList.remove('lift', 'clashing'); this.clashMark([]);
          if (moved && this.hits(a).length) { const s = this.freeArea(a, x, y), dx = s.x - a.x, dy = s.y - a.y; await this.anim([{ o: a, e, tx: s.x, ty: s.y }, ...mine.map((m) => ({ o: m.q, e: m.e, tx: m.q.x + dx, ty: m.q.y + dy }))]); }
          this.end(); if (moved) await this.save(() => Promise.all([api('PUT', '/areas', { id: a.id, x: a.x, y: a.y }), ...mine.map((m) => api('PUT', '/nodes', { agent_id: m.q.agent_id, x: m.q.x, y: m.q.y }))]));
        });
      });
      $('.ahead', e).addEventListener('dblclick', (p) => { if (!p.target.closest('button')) this.editArea(a); });
      // Размер: не меньше своих агентов — область не оставляет их снаружи
      $('.rsz', e).addEventListener('pointerdown', (p) => {
        if (p.button) return; p.stopPropagation(); const w = a.w, hh = a.h, mine = this.nodes.filter((q) => q.area_id === a.id), mw = Math.max(260, ...mine.map((q) => q.x + NW + 22 - a.x)), mh = Math.max(170, ...mine.map((q) => q.y + NH + 22 - a.y));
        const old = new Set([a.id, ...this.hits(a).map((b) => b.id)]), fits = (W, H) => !this.hits({ x: a.x, y: a.y, w: W, h: H }, old).length; // уже налезшие (старая раскладка) не держат
        const most = (lo, hi, f) => { if (f(hi)) return hi; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (f(m)) lo = m; else hi = m; } return lo; };
        this.dragging = true;
        this.drag(p, (_, dx, dy) => {
          const W = Math.max(mw, Math.round(w + dx)), H = Math.max(mh, Math.round(hh + dy)); let nw = W, nh = H, wall = [];
          if (!fits(W, H)) { wall = this.hits({ x: a.x, y: a.y, w: W, h: H }, old); const w1 = W > a.w ? most(a.w, W, (v) => fits(v, a.h)) : W, h1 = H > a.h ? most(a.h, H, (v) => fits(w1, v)) : H, h2 = H > a.h ? most(a.h, H, (v) => fits(a.w, v)) : H, w2 = W > a.w ? most(a.w, W, (v) => fits(v, h2)) : W; [nw, nh] = w1 * h1 >= w2 * h2 ? [w1, h1] : [w2, h2]; }
          a.w = nw; a.h = nh; e.style.width = a.w + 'px'; e.style.height = a.h + 'px'; this.clashMark(wall);
          const small = (Math.round(w + dx) < mw && mw > 260) || (Math.round(hh + dy) < mh && mh > 170); e.dataset.lim = wall.length ? 'Дальше — другая область' : small ? 'Меньше нельзя: внутри агенты' : ''; e.classList.toggle('limit', !!e.dataset.lim);
        }, async (moved) => { e.classList.remove('limit'); this.clashMark([]); this.end(); if (moved) await this.save(() => api('PUT', '/areas', { id: a.id, w: a.w, h: a.h })); });
      });
      return e;
    }));
  }
  async areaSwitch(a) {
    const on = a.status !== 'on'; if (!on && !(await ask('Выключить область?', `Все агенты «${a.title}» встанут на паузу и не возьмут новых задач. Включить обратно — тем же переключателем.`, 'Выключить'))) return;
    try { const r = await api('POST', `/areas/${a.id}/switch`, { on }); toast(r.ok ? (on ? 'Область включена' : 'Область выключена') : 'Не все агенты переключились: ' + r.errors[0], r.ok ? '' : 'bad'); } catch (e) { toast(e.message, 'bad'); }
  }
  end() { this.dragging = false; if (this.later) { this.later = false; } this.draw(); }
  async save(fn) { try { await fn(); } catch (e) { toast(e.message, 'bad'); this.app.reload(); } }
  drawNodes() {
    const box = $('.nodes', this.el), keep = new Map($$('.node', box).map((e) => [e.dataset.id, e])), seen = new Set();
    for (const n of this.nodes) {
      const a = this.item(n.agent_id); if (!a) continue; seen.add(a.id); const wl = this.wishes('agent', a.id).length;
      const ask = (n.connections || []).filter((c) => String(c.methods || 'GET').split(',').some((m) => m && m !== 'GET') && c.allowWrite === false), wr = ask.length ? ask.map((c) => (c.auth === 'smtp' ? 'отправку писем' : `запись в «${c.service}»`)).join(', ') : '';
      const line = a.draft ? 'черновик · ждёт нейросеть' : a.state === 'run' && a.continuing ? a.reason : a.state === 'run' && a.task ? a.task.title : (a.state === 'err' || a.state === 'prep') && a.reason ? a.reason : stateText(a);
      const sw = a.draft ? '<span class="sw dis" title="Черновик: включит нейросеть, когда построит"><i></i></span>' : a.unready ? '' : `<button class="sw ${a.state !== 'off' ? 'on' : ''}" data-sw role="switch" aria-checked="${a.state !== 'off'}" aria-label="${a.state !== 'off' ? 'Выключить' : 'Включить'} «${esc(a.name)}»"><i></i></button>`;
      let e = keep.get(a.id); const inner = `<span class="face">${this.face(a.id, 24)}</span><span class="txt"><b>${esc(a.name)}</b><i>${esc(a.title || a.engine || '')}</i></span>${sw}<span class="st"><span class="dot"></span><em>${esc(line)}</em>${a.queue ? `<span class="qn" title="Задач в очереди">в очереди ${a.queue}</span>` : ''}${a.draft ? '' : `<span class="cnt" title="Выполнено задач${a.tokens ? ' / потрачено токенов (прочитано и написано) за всё время' : ''}"><span class="cd">${a.done || 0}</span>${a.tokens ? ` / <span class="ct">${esc(a.tokens)}</span>` : ''}</span>`}${wl ? `<span class="wish" title="Открытые пожелания">${ico('chat', 13)} ${wl}</span>` : ''}${wr ? `<span class="wish wlock" title="Нейросеть просит ${esc(wr)}. Включает ученик: карточка агента → «Сейчас» → «Подключения»">${ico('lock', 13)} ${ask.every((c) => c.auth === 'smtp') ? 'отправка' : 'запись'} выкл.</span>` : ''}</span>`;
      if (!e) { e = h(`<div class="node" tabindex="0" role="button" data-id="${esc(a.id)}"><div class="in"></div><button class="port" title="Протяните связь к другому агенту" aria-label="Связь от «${esc(a.name)}»"></button></div>`); box.append(e); this.bindNode(e); }
      if (e._in !== inner) { $('.in', e).innerHTML = inner; e._in = inner; const s = $('[data-sw]', e); if (s) { s.onpointerdown = (p) => p.stopPropagation(); s.onclick = (ev) => { ev.stopPropagation(); this.agentSwitch(a.id); }; } }
      e.className = `node s-${a.state}${a.draft ? ' draft' : ''}${this.app.sel === a.id ? ' sel' : ''}${this.born_(a.id)}${['lift', 'out', 'cross', 'land'].filter((c) => e.classList.contains(c)).map((c) => ' ' + c).join('')}`; e.style.left = n.x + 'px'; e.style.top = n.y + 'px'; e.setAttribute('aria-label', `${a.name}, ${a.draft ? 'черновик' : stateText(a)}`);
    }
    for (const [id, e] of keep) if (!seen.has(id)) e.remove();
  }
  // Стоп-кран: выключить агента сразу, без нейросети; включить обратно тем же переключателем
  async agentSwitch(id) { const a = this.item(id); if (!a || a.draft) return; const off = a.state !== 'off'; try { await api('POST', `/agents/${id}/${off ? 'pause' : 'resume'}`, {}); toast(off ? `«${a.name}» выключен: новых задач не возьмёт` : `«${a.name}» включается`); } catch (e) { toast(e.message, 'bad'); } }
  bindNode(e) {
    const id = e.dataset.id, node = () => this.nodes.find((n) => n.agent_id === id);
    e.addEventListener('keydown', (k) => { if (k.target === e && (k.key === 'Enter' || k.key === ' ')) { k.preventDefault(); this.app.select(id); } });
    e.addEventListener('pointerdown', (p) => {
      if (p.button || p.target.closest('.port,[data-sw]')) return; p.stopPropagation(); const n = node(); if (!n) return;
      const x = n.x, y = n.y, from = n.area_id || null; let over = from; this.dragging = true;
      this.drag(p, (_, dx, dy) => { n.x = Math.round(x + dx); n.y = Math.round(y + dy); e.style.left = n.x + 'px'; e.style.top = n.y + 'px'; e.classList.add('lift'); this.drawLinks(); const t = this.areaAt(n.x + NW / 2, n.y + NH / 2)?.id || null; if (t !== over) { over = t; this.crossing(e, n, from, t); } }, async (moved) => {
        e.classList.remove('lift', 'cross'); if (!moved) { this.end(); return this.app.select(id); }
        const to = this.areaAt(n.x + NW / 2, n.y + NH / 2), ta = to?.id || null, home = this.areas.find((q) => q.id === from), nm = this.item(id)?.name || 'Агент';
        if (ta !== from && !(await ask(ta ? 'Перенести агента?' : 'Вынести из области?', ta ? `«${nm}» перейдёт ${home ? `из «${home.title}» ` : ''}в «${to.title}». Выключатель «${to.title}» будет включать и выключать и его.` : `«${nm}» окажется вне областей: выключатель «${home?.title || 'области'}» его больше не коснётся.`, ta ? 'Перенести' : 'Вынести', 'primary'))) {
          this.marks(null); e.classList.remove('out'); const c = node() || n; c.x = n.x; c.y = n.y; await this.fly(e, c, x, y); this.end(); return this.landed(e);
        }
        this.marks(null); e.classList.remove('out'); const c = node() || n; c.x = n.x; c.y = n.y; let grow = 0;
        if (to) { const s = this.inside(to, c, id, ta !== from); if (s.need > to.h) { grow = to.h = s.need; const ae = $(`.area[data-area="${to.id}"]`, this.el); if (ae) ae.style.height = grow + 'px'; } await this.fly(e, c, s.x, s.y); }
        c.area_id = ta; this.end(); this.landed(e);
        await this.save(() => Promise.all([grow ? api('PUT', '/areas', { id: to.id, h: grow }) : null, api('PUT', '/nodes', { agent_id: id, x: c.x, y: c.y, area_id: ta })]));
      });
    });
    $('.port', e).addEventListener('pointerdown', (p) => { if (p.button) return; p.stopPropagation(); const n = node(), d = $('.drawing path', this.el); if (!n) return; this.dragging = true; this.drag(p, (q, _x, _y, m) => { d.setAttribute('d', `M${n.x + NW} ${n.y + NH / 2}L${q.x} ${q.y}`); $$('.node', this.el).forEach((w) => w.classList.toggle('target', w.dataset.id !== id && w === document.elementFromPoint(m.clientX, m.clientY)?.closest('.node'))); }, (moved, q, m) => { d.setAttribute('d', ''); const to = document.elementsFromPoint(m.clientX, m.clientY).map((w) => w.closest?.('.node')).find((w) => w && w.dataset.id !== id)?.dataset.id; $$('.target', this.el).forEach((w) => w.classList.remove('target')); this.end(); if (!moved) return toast('Потяните кружок к другому агенту'); if (to) this.newLink({ from_id: id, to_id: to }); }); });
    $('.port', e).addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); k.stopPropagation(); this.pickLink(id); } });
  }
  // Связь выходит из ближайшей стороны карточки и входит в ближайшую сторону другой: так линии не делают петель
  path(a, b) {
    const s = document.documentElement.dataset.link || 'curve', dx = b.x - a.x, dy = b.y - a.y, side = Math.abs(dx) > NW + 8 || Math.abs(dy) < NH + 8, k = side ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
    const p = side ? [a.x + (k > 0 ? NW : 0), a.y + NH / 2, b.x + (k > 0 ? -3 : NW + 3), b.y + NH / 2] : [a.x + NW / 2, a.y + (k > 0 ? NH : 0), b.x + NW / 2, b.y + (k > 0 ? -3 : NH + 3)], [x1, y1, x2, y2] = p;
    if (s === 'line') return `M${x1} ${y1}L${x2} ${y2}`;
    if (s === 'step') return side ? `M${x1} ${y1}H${(x1 + x2) / 2}V${y2}H${x2}` : `M${x1} ${y1}V${(y1 + y2) / 2}H${x2}V${y2}`;
    const d = Math.max(24, Math.abs(side ? x2 - x1 : y2 - y1) / 2) * k;
    return side ? `M${x1} ${y1}C${x1 + d} ${y1} ${x2 - d} ${y2} ${x2} ${y2}` : `M${x1} ${y1}C${x1} ${y1 + d} ${x2} ${y2 - d} ${x2} ${y2}`;
  }
  drawLinks() {
    const g = $('.links g', this.el); g.replaceChildren(); let tip = null;
    for (const l of this.links) {
      const a = this.nodes.find((n) => n.agent_id === l.from_id), b = this.nodes.find((n) => n.agent_id === l.to_id); if (!a || !b || !this.item(l.from_id) || !this.item(l.to_id)) continue;
      const st = !l.real ? 'plan' : l.enabled ? 'real' : 'stop', d = this.path(a, b), k = h(`<svg><g class="link ${st}${this.born_(l.id)}${this.tipId === l.id ? ' open' : ''}" data-id="${esc(l.id)}" tabindex="0" role="button" aria-label="Связь (${{ plan: 'замысел', real: 'работает', stop: 'выключена' }[st]}): ${esc(l.text || 'без описания')}"><path class="hit" d="${d}"/><path class="ln" d="${d}" marker-end="url(#arw)"/></g></svg>`).firstChild;
      k.addEventListener('mousedown', (e) => e.preventDefault()); k.addEventListener('click', (e) => { e.stopPropagation(); this.tipToggle(l.id); }); k.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.tipToggle(l.id, true); } }); g.append(k);
      if (st === 'real' && !matchMedia('(prefers-reduced-motion: reduce)').matches && document.documentElement.dataset.motion !== 'none') k.append(h(`<svg><circle class="runner" r="4"><animateMotion dur="2.4s" repeatCount="indefinite" path="${d}"/></circle></svg>`).firstChild);
      const p = $('.ln', k), q = p.getPointAtLength(p.getTotalLength() / 2), m = { x: q.x, y: q.y };
      if (l.text) { const s = l.text.length > 26 ? l.text.slice(0, 25) + '…' : l.text, w = s.length * 6.9 + 18; if (Math.abs(a.y - b.y) < NH && Math.abs(b.x - a.x) - NW < w + 8) m.y = Math.max(a.y, b.y) + NH + 15; k.append(h(`<svg><g class="tag" transform="translate(${m.x} ${m.y})"><rect x="${-w / 2}" y="-12" width="${w}" height="24" rx="12"/><text text-anchor="middle" y="4.3">${esc(s)}</text></g></svg>`).firstChild); }
      if (this.tipId === l.id) tip = { l, m };
    }
    if (this.tipId) (tip ? this.tipShow(tip.l, tip.m) : this.tipClose());
  }
  // Подсказка связи: плашка раскрывается на месте — что за связь и что она делает. Закрывается щелчком мимо, крестиком, Esc.
  tipToggle(id, kb = false) { if (this.tipId === id) return this.tipClose(); this.tipClose(true); this.tipId = id; this.drawLinks(); if (kb) $('.ltip:not(.bye) [data-x]', this.el)?.focus(); }
  tipShow(l, m) {
    const nm = (id) => this.item(id)?.name || '—', st = !l.real ? 'plan' : l.enabled ? 'real' : 'stop';
    const about = { plan: 'Замысел: работу пока не передаёт. Включит нейросеть, когда построит.', real: 'Работает: когда первый агент закончит задачу, второй получит новую с этим текстом и результатом.', stop: 'Выключена: работа не передаётся, пока не включите.' }[st];
    const sw = st === 'plan' ? '' : `<div class="lt-sw"><span>${st === 'real' ? 'Передаёт работу' : 'Не передаёт'}</span><button class="sw ${st === 'real' ? 'on' : ''}" data-lsw role="switch" aria-checked="${st === 'real'}" aria-label="${st === 'real' ? 'Выключить связь' : 'Включить связь'}"><i></i></button></div>`;
    const html = `<div class="lt-h"><b>Связь</b><button class="icon" data-x aria-label="Закрыть">${ico('x', 16)}</button></div><p class="pair"><b>${esc(nm(l.from_id))}</b> ${ico('link', 16)} <b>${esc(nm(l.to_id))}</b></p>${l.text ? `<p class="lt-t">«${esc(l.text)}»</p>` : ''}<p class="hint">${about}</p>${sw}`;
    let t = $('.ltip:not(.bye)', this.el); if (!t) { t = h(`<div class="ltip" role="dialog" aria-label="Связь"></div>`); t.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) this.tipClose(); else if (e.target.closest('[data-lsw]')) this.linkSwitch(this.tipId); }); this.world.append(t); }
    if (t._h !== html) { t.innerHTML = html; t._h = html; } t.className = `ltip st-${st}`; t.style.left = m.x + 'px'; t.style.top = m.y + 'px';
  }
  // Стоп-кран связи: выключить или включить передачу работы сразу, без нейросети
  async linkSwitch(id) { const l = this.links.find((x) => x.id === id); if (!l?.real) return; const on = !l.enabled; try { await api('POST', `/links/${id}/switch`, { on }); toast(on ? 'Связь включена: работа снова передаётся' : 'Связь выключена: работа не передаётся'); } catch (e) { toast(e.message, 'bad'); } }
  tipClose(now = false) { this.tipId = null; $$('g.link.open', this.el).forEach((x) => x.classList.remove('open')); for (const t of $$('.ltip', this.el)) { if (now) { t.remove(); continue; } t.classList.add('bye'); setTimeout(() => t.remove(), 130); } }
  // Перетаскивание агента: пересёк границу — всплеск и отметка, область-приёмник подсвечена
  crossing(e, n, from, t) {
    this.marks(t === from ? null : { from, t }); e.classList.toggle('out', t !== from); e.dataset.hint = t === from ? '' : t ? `в «${this.areas.find((a) => a.id === t)?.title || 'область'}»` : 'вне области';
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = h(`<i class="ripple" style="left:${n.x + NW / 2}px;top:${n.y + NH / 2}px"></i>`); $('.areas', this.el).append(r); setTimeout(() => r.remove(), 700);
    e.classList.remove('cross'); void e.offsetWidth; e.classList.add('cross');
  }
  marks(m) { $$('.area.drop,.area.losing', this.el).forEach((x) => x.classList.remove('drop', 'losing')); if (!m) return; if (m.from) $(`.area[data-area="${m.from}"]`, this.el)?.classList.add('losing'); if (m.t) $(`.area[data-area="${m.t}"]`, this.el)?.classList.add('drop'); }
  // Место внутри области: целиком в её границах; при переносе в чужую — не поверх другого агента
  inside(a, n, id, avoid) {
    const x = Math.round(Math.min(Math.max(n.x, a.x + 14), a.x + a.w - NW - 14)), y = Math.round(Math.min(Math.max(n.y, a.y + 58), a.y + a.h - NH - 14));
    if (avoid && this.nodes.some((q) => q.agent_id !== id && q.area_id === a.id && Math.abs(q.x - x) < NW - 30 && Math.abs(q.y - y) < NH - 20)) return this.freeSpot(a, id);
    return { x, y, need: 0 };
  }
  // Плавный перелёт карточек и областей (связи едут вместе с ними), с лёгкой пружиной в конце
  anim(items) {
    return new Promise((done) => { const L = items.map((i) => ({ ...i, fx: i.o.x, fy: i.o.y })), t0 = performance.now(), dur = matchMedia('(prefers-reduced-motion: reduce)').matches || L.every((i) => i.fx === i.tx && i.fy === i.ty) ? 0 : 340;
      const step = (t) => { const p = dur ? Math.min(1, (t - t0) / dur) : 1, k = 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2; for (const i of L) { i.o.x = p < 1 ? Math.round(i.fx + (i.tx - i.fx) * k) : i.tx; i.o.y = p < 1 ? Math.round(i.fy + (i.ty - i.fy) * k) : i.ty; if (i.e) { i.e.style.left = i.o.x + 'px'; i.e.style.top = i.o.y + 'px'; } } this.drawLinks(); if (p < 1) requestAnimationFrame(step); else done(); }; requestAnimationFrame(step); });
  }
  fly(e, n, tx, ty) { return this.anim([{ o: n, e, tx, ty }]); }
  // Какие области мешают прямоугольнику r (с зазором); skip — кого не считать
  hits(r, skip = new Set([r.id])) { return this.areas.filter((b) => !skip.has(b.id) && r.x < b.x + b.w + GAP && b.x < r.x + r.w + GAP && r.y < b.y + b.h + GAP && b.y < r.y + r.h + GAP); }
  clashMark(list) { const ids = new Set(list.map((b) => b.id)); $$('.area', this.el).forEach((x) => x.classList.toggle('clash', ids.has(x.dataset.area))); }
  // Ближайшее к месту отпускания свободное место для области: вплотную к соседям слева, справа, сверху, снизу
  freeArea(a, ox, oy) {
    const o = this.areas.filter((b) => b.id !== a.id), G = 40, xs = new Set([a.x, ox, ...o.flatMap((b) => [b.x - a.w - G, b.x + b.w + G, b.x])]), ys = new Set([a.y, oy, ...o.flatMap((b) => [b.y - a.h - G, b.y + b.h + G, b.y])]);
    let best = null, bd = Infinity; for (const x of xs) for (const y of ys) { const d = Math.hypot(x - a.x, y - a.y); if (d < bd && !this.hits({ id: a.id, x, y, w: a.w, h: a.h }).length) { best = { x, y }; bd = d; } }
    return best || { x: ox, y: Math.max(...o.map((b) => b.y + b.h)) + G };
  }
  landed(e) { e.dataset.hint = ''; e.classList.remove('out', 'cross'); e.classList.add('land'); setTimeout(() => e.classList.remove('land'), 420); }
  drawTray() {
    const t = $('.tray', this.el), free = this.agents.filter((a) => !this.nodes.some((n) => n.agent_id === a.id)); t.hidden = !free.length; if (!free.length) return t.replaceChildren();
    const sig = free.map((a) => a.id + a.name).join(); if (t._s === sig) return; t._s = sig;
    t.replaceChildren(h(`<p>Агенты Paperclip, которых нет на холсте: ${free.length}</p>`), ...free.slice(0, 12).map((a) => { const b = h(`<button>${ico('robot', 18)} ${esc(a.name)}</button>`); b.onclick = () => this.place(a.id); return b; }));
  }
  async place(id, areaId) { const a = this.areas.find((x) => x.id === areaId) || this.areas[0] || null, c = this.center(), s = a ? this.freeSpot(a) : { x: Math.round(c.x - NW / 2), y: Math.round(c.y - NH / 2), need: 0 }; await this.save(async () => { if (a && s.need > a.h) await api('PUT', '/areas', { id: a.id, h: s.need }); await api('PUT', '/nodes', { agent_id: id, area_id: a?.id || null, x: s.x, y: s.y }); }); }

  async newArea() {
    const f = h(`<form><label>Как называется область<input name="title" maxlength="60" placeholder="Продажи" required autocomplete="off"></label><label>Что в ней должно происходить <small>своими словами</small><textarea name="note" rows="4" maxlength="2000" placeholder="Принимаем заявки с сайта, отвечаем в течение часа, раз в неделю отчёт директору"></textarea></label><p class="hint">Это черновик. Построит область ваша нейросеть, когда вы скажете ей «построй».</p><div class="row end"><button type="submit" class="primary">Нарисовать</button></div></form>`), m = modal('Новая область', f);
    form(f, async (d) => { await api('PUT', '/areas', d); m.close(); toast('Область нарисована. Добавьте в неё агентов кнопкой «+» в шапке'); });
  }
  editArea(a) {
    const draft = a.status === 'draft', wl = this.notes.filter((x) => x.target === 'area' && x.target_id === a.id);
    const f = h(`<form>${draft ? `<label>Название<input name="title" maxlength="60" value="${esc(a.title)}" required></label><label>Что в ней должно происходить<textarea name="note" rows="4" maxlength="2000">${esc(a.note)}</textarea></label>` : `<p class="hint">Область построена${a.by === 'нейросеть' ? ' нейросетью' : ''}. Менять её — через пожелание: нейросеть прочтёт и поправит.</p>${a.note ? `<p>${esc(a.note)}</p>` : ''}`}<fieldset><legend>Цвет</legend><div class="swatches">${COLORS.map((c) => `<label class="sw-c c-${c}"><input type="radio" name="color" value="${c}" ${a.color === c ? 'checked' : ''}><span></span></label>`).join('')}</div></fieldset>${notesBlock(wl)}<label>Пожелание нейросети <small>необязательно</small><textarea name="wish" rows="2" maxlength="2000" placeholder="Добавь в продажи агента, который напоминает клиентам об оплате"></textarea></label><div class="row">${draft ? `<button type="button" class="danger ghost" data-del>${ico('trash', 18)} Убрать область</button>` : ''}<span class="sp"></span><button type="submit" class="primary">Сохранить</button></div></form>`), m = modal(a.title, f, { wide: true });
    const del = $('[data-del]', f); if (del) del.onclick = async () => { m.close(); if (await ask('Убрать область?', `«${a.title}» и её черновики исчезнут с холста.`, 'Убрать')) await this.save(() => api('DELETE', '/areas/' + a.id)); };
    bindNotes(f);
    form(f, async (d) => { const p = { id: a.id, color: d.color }; if (draft) Object.assign(p, { title: d.title, note: d.note }); await api('PUT', '/areas', p); if (d.wish?.trim()) await api('POST', '/notes', { target: 'area', target_id: a.id, text: d.wish }); m.close(); if (d.wish?.trim()) toast('Пожелание записано. Скажите нейросети: «посмотри пожелания на холсте»'); });
  }
  pickLink(from) { const o = this.nodes.filter((n) => n.agent_id !== from).map((n) => this.item(n.agent_id)).filter(Boolean); if (!o.length) return toast('Связывать пока не с кем: нужен второй агент'); const f = h(`<form><label>Кому передаёт<select name="to">${o.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label><div class="row end"><button type="submit" class="primary">Дальше</button></div></form>`), m = modal('Новая связь', f); form(f, async (d) => { m.close(); this.newLink({ from_id: from, to_id: d.to }); }); }
  // Новая связь: ученик описывает замысел. Готовую связь меняет и включает нейросеть (canvas link set).
  newLink(l) {
    const nm = (id) => this.item(id)?.name || '—';
    const f = h(`<form><p class="pair"><b>${esc(nm(l.from_id))}</b> ${ico('link', 18)} <b>${esc(nm(l.to_id))}</b></p><p class="hint">Опишите, что должно происходить. Это замысел: по-настоящему связь включит нейросеть, когда построит агентов.</p><label>Что должно происходить<textarea name="text" rows="4" maxlength="600" placeholder="Темы готовы — написать пост по первой теме"></textarea></label><div class="row end"><button type="submit" class="primary">Сохранить</button></div></form>`), m = modal('Новая связь', f);
    form(f, async (d) => { await api('PUT', '/links', { from_id: l.from_id, to_id: l.to_id, text: d.text }); m.close(); });
  }
  // Лицо агента: своя картинка, если загружена, иначе значок. Всегда круглое.
  face(id, s = 24) { const v = this.avatars?.[id]; return v ? `<img src="/api/avatars/${encodeURIComponent(id)}?v=${encodeURIComponent(v)}" alt="" width="${Math.round(s * 1.7)}" height="${Math.round(s * 1.7)}" draggable="false">` : ico(this.iconFor(id), s); }
  async setAvatar(id, data) { await api('PUT', '/avatars/' + encodeURIComponent(id), { data }); }
  async dropAvatar(id) { await api('DELETE', '/avatars/' + encodeURIComponent(id)); }
  iconFor(id) { return this.nodes.find((n) => n.agent_id === id)?.icon || 'robot'; }
  async setIcon(id, icon) { if (!AGENT_ICONS.includes(icon)) return; await this.save(async () => { await api('PUT', '/nodes', { agent_id: id, icon }); if (this.avatars?.[id]) await this.dropAvatar(id); }); }
}

// Пожелания под областью, связью или агентом: открытые и с ответами нейросети
export function notesBlock(list) {
  if (!list.length) return '';
  return `<div class="notes">${list.map((n) => `<div class="note ${n.status}"><p><b>${esc(n.by === 'нейросеть' ? 'Нейросеть' : 'Вы')}:</b> ${esc(n.text)}</p>${n.status === 'done' ? `<p class="ans"><b>Нейросеть:</b> ${esc(n.answer)}</p>` : n.status === 'open' && n.by !== 'нейросеть' ? `<p class="hint">ждёт нейросеть · <button type="button" class="link-btn" data-cancel="${n.id}">отменить</button></p>` : ''}</div>`).join('')}</div>`;
}
export function bindNotes(root) { $$('[data-cancel]', root).forEach((b) => { b.onclick = async () => { try { await api('POST', `/notes/${b.dataset.cancel}/cancel`, {}); b.closest('.note').remove(); } catch (e) { toast(e.message, 'bad'); } }; }); }
