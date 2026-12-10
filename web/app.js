import { $, $$, h, esc, ico, api, toast, modal, form } from '/ui.js';
import { Canvas } from '/canvas.js'; import { Card } from '/card.js'; import { agentsView, journalView, serverView, themeView, keysView, applyTheme } from '/views.js'; import { crmView } from '/crm.js'; import { customView } from '/custom.js'; import { setCustomKeys } from '/keys.js';
const root = $('#app');
const EMPTY = { agents: [], quota: [], waiting: [], counts: { agents: 0, running: 0, queue: 0 }, error: null };
class App {
  constructor() { this.live = EMPTY; this.sel = null; this.view = null; this.custom = { keys: [], templates: [], sections: [] }; document.addEventListener('logout', () => this.login()); }
  async start() { let m; try { m = await api('GET', '/me'); } catch (e) { root.replaceChildren(h(`<main class="gate"><div class="gcard"><h1>Холст агентов</h1><p class="ferr">${esc(e.message)}</p></div></main>`)); return; } this.theme = m.theme; if (m.theme) applyTheme(m.theme); if (m.setup) return this.setup(); if (!m.user) return this.login(); this.user = m.user; await this.shell(); }
  async loadTheme() { try { this.theme = (await api('GET', '/me')).theme; applyTheme(this.theme); } catch { toast('Не вышло загрузить тему', 'bad'); } }
  gate(t, inner) { this.es?.close(); this.es = null; this.view?.close?.(); this.view = null; /* вышли — таймеры раздела (CRM, «Сервер») гасим */ document.title = 'Холст агентов'; root.replaceChildren(h(`<main class="gate"><div class="gcard"><img src="/icon.svg" width="44" height="44" alt=""><h1>${t}</h1>${inner}</div></main>`)); return $('form', root); }
  login() { if ($('.gate form')) return; const f = this.gate('Холст агентов', '<form><label>Логин<input name="login" autocomplete="username" required autofocus></label><label>Пароль<input name="password" type="password" autocomplete="current-password" required></label><button type="submit" class="primary">Войти</button></form>'); form(f, async (d) => { await api('POST', '/login', d); this.start(); }); }
  setup() { const f = this.gate('Создайте вход владельца', '<p class="hint">Код установки лежит на сервере в файле setup-code.txt. Его покажет нейросеть, которая ставила холст.</p><form><label>Код установки<input name="code" autocomplete="off" required></label><label>Как вас зовут<input name="name" maxlength="60" required></label><label>Логин<input name="login" autocomplete="username" required></label><label>Пароль <small>не короче 10 знаков</small><input name="password" type="password" autocomplete="new-password" minlength="10" required></label><button type="submit" class="primary">Создать</button></form>'); form(f, async (d) => { await api('POST', '/setup', d); this.start(); }); }
  async shell() {
    // Папка доработок: свои формы Сейфа, образцы агентов и разделы. Не ответила — холст как без неё
    try { const c = await api('GET', '/custom'); this.custom = { keys: c.keys || [], templates: c.templates || [], sections: c.sections || [] }; } catch { /* без доработок */ }
    setCustomKeys(this.custom.keys);
    const mine = [...this.custom.sections].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || String(a.title).localeCompare(String(b.title), 'ru')).map((x) => ['x-' + x.id, x.title, x.icon || 'board']);
    const N = [['canvas', 'Холст', 'canvas'], ['crm', 'CRM', 'board'], ...mine, ['agents', 'Агенты', 'list'], ['keys', 'Сейф', 'lock'], ['journal', 'Журнал', 'log'], ['server', 'Сервер', 'server'], ['theme', 'Оформление', 'theme']];
    root.replaceChildren(h(`<div class="shell"><nav class="side" aria-label="Разделы"><img src="/icon.svg" width="34" height="34" alt="Холст агентов">${N.map(([k, t, i]) => `<button data-v="${esc(k)}" title="${esc(t)}">${ico(i, 22)}<span>${esc(t)}</span></button>`).join('')}<span class="sp"></span><button data-out title="Выйти">${ico('exit', 22)}<span>Выйти</span></button></nav><header class="top"><button class="ttl" title="Переименовать"></button><span class="sp"></span><div class="pills"></div></header><main class="main"></main></div>`));
    this.main = $('.main', root); this.canvasBox = h('<div class="stage"></div>'); this.main.append(this.canvasBox); this.canvas = new Canvas(this.canvasBox, this); this.card = new Card(this.canvasBox, this);
    $$('[data-v]', root).forEach((b) => { b.onclick = () => this.go(b.dataset.v); }); $('[data-out]', root).onclick = async () => { await api('POST', '/logout', {}); this.login(); };
    $('.ttl', root).onclick = () => { const f = h(`<form><label>Название<input name="title" maxlength="60" value="${esc(this.title || '')}" placeholder="Моя компания"></label><div class="row end"><button type="submit" class="primary">Сохранить</button></div></form>`), m = modal('Как называется компания', f); form(f, async (d) => { await api('PUT', '/title', d); this.title = d.title; this.top(); m.close(); }); };
    await this.reload(); this.go(location.hash.slice(1) || 'canvas'); this.listen();
    // Адрес с #разделом (закладка, ссылка, «назад») открывает этот раздел
    window.onhashchange = () => { const v = location.hash.slice(1); if (v && v !== this.cur) this.go(v); };
  }
  async reload() { const s = await api('GET', '/state'); this.title = s.company; this.live = s.live; this.canvas.agents = s.live.agents; this.canvas.set(s.canvas); this.onLive(s.live); }
  listen() {
    this.es?.close(); const es = new EventSource('/api/stream'); this.es = es;
    es.addEventListener('live', (e) => { this.lost = false; this.onLive(JSON.parse(e.data)); });
    // Холст изменился (нейросеть строит или вы в другой вкладке) — рисуем сразу; черновик стал агентом — карточка идёт за ним
    es.addEventListener('canvas', (e) => { const d = JSON.parse(e.data); this.title = d.company; this.canvas.set(d.canvas, d.hints || []); const moved = (d.hints || []).find((x) => x.from && x.from === this.sel); if (moved) { this.card.dirty = false; this.sel = null; this.select(moved.node); } else this.card.update(); this.view?.update?.(d.hints || []); this.top(); });
    es.onerror = () => { this.lost = true; this.top(); };
  }
  onLive(v) { this.live = v; this.canvas.live(v.agents); this.card.update(); this.view?.update?.(); this.top(); }
  top() {
    const c = this.live.counts, w = this.live.waiting.length, p = $('.pills', root); if (!p) return; $('.ttl', root).textContent = this.title || 'Моя компания';
    const drafts = this.canvas.nodes.filter((n) => n.kind === 'draft').length, wishes = this.canvas.notes.filter((n) => n.status === 'open' && n.by !== 'нейросеть').length;
    const bad = this.lost ? 'Связь с холстом потеряна' : this.live.error; document.title = (w ? `(${w}) ` : '') + (this.title || 'Холст агентов');
    p.innerHTML = bad ? `<span class="pill s-err"><span class="dot"></span>${esc(bad)}</span>` : `<span class="pill s-run"><span class="dot"></span>работают: ${c.running}</span><span class="pill s-idle"><span class="dot"></span>в очереди: ${c.queue}</span>${drafts ? `<span class="pill s-draft"><span class="dot"></span>черновиков: ${drafts}</span>` : ''}${wishes ? `<span class="pill s-ask"><span class="dot"></span>пожеланий: ${wishes}</span>` : ''}${w ? `<span class="pill s-ask"><span class="dot"></span>ждут вас: ${w}</span>` : ''}${this.live.quota.filter((q) => q.percent >= 80).map((q) => `<span class="pill s-err"><span class="dot"></span>лимит подписки ${q.percent} %</span>`).join('')}`;
  }
  async go(v) { const V = { crm: crmView, agents: agentsView, keys: keysView, journal: journalView, server: serverView, theme: themeView }; const X = v.startsWith('x-') ? this.custom.sections.find((x) => 'x-' + x.id === v) : null; if (v !== 'canvas' && !V[v] && !X) v = 'canvas'; if (v !== 'canvas' && this.sel && !(await this.select(null))) return; this.view?.close?.(); this.view = null; $$('.page', this.main).forEach((e) => e.remove()); this.canvasBox.hidden = v !== 'canvas'; if (X) this.view = customView(this.main, this, X); else if (V[v]) this.view = V[v](this.main, this); $$('[data-v]', root).forEach((b) => b.toggleAttribute('aria-current', b.dataset.v === v)); this.cur = v; history.replaceState(null, '', '#' + v); if (v === 'canvas') this.canvas.draw(); }
  async select(id) { if (id === this.sel) return true; if (!(await this.card.open(id))) return false; this.sel = id; this.canvas.drawNodes(); return true; }
  // Черновик агента: имя, роль и замысел своими словами. Строит нейросеть.
  createDraft(area) {
    const A = this.canvas.areas; if (!A.length) { toast('Сначала нарисуйте область: агент живёт в ней'); return this.canvas.newArea(); }
    const T = this.custom.templates, f = h(`<form>${T.length ? `<label>Образец <small>готовый агент — поля заполнятся сами</small><select name="template"><option value="">— свой агент —</option>${T.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}${t.title ? ' · ' + esc(t.title) : ''}</option>`).join('')}</select></label><div class="howbox" data-tnote hidden></div>` : ''}<label>Область<select name="area_id">${A.map((a) => `<option value="${esc(a.id)}" ${area?.id === a.id ? 'selected' : ''}>${esc(a.title)}</option>`).join('')}</select></label><div class="two"><label>Имя<input name="name" maxlength="60" required placeholder="имя" autocomplete="off"></label><label>Кем работает<input name="title" maxlength="80" placeholder="Руководитель отдела продаж" autocomplete="off"></label></div><label>Что должен делать <small>своими словами</small><textarea name="brief" rows="7" maxlength="4000" placeholder="Каждый понедельник собирает продажи из Битрикс24 и 1С, сводит в Google Таблицу и пишет мне три главных вывода."></textarea></label><p class="hint">Это черновик. Когда опишете всех, скажите своей нейросети: «Зайди на холст и построй».</p><div class="row end"><button type="submit" class="primary">Нарисовать</button></div></form>`), m = modal('Новый агент', f, { wide: true });
    const sel = $('[name=template]', f), note = $('[data-tnote]', f);
    if (sel) sel.onchange = () => {
      const t = T.find((x) => x.id === sel.value); note.hidden = !t; if (!t) return;
      const set = (k, v) => { const e = $(`[name=${k}]`, f); if (e && v !== undefined) e.value = v; }; set('name', t.name); set('title', t.title || ''); set('brief', t.brief || '');
      const ar = A.find((a) => a.title === t.area); if (ar) set('area_id', ar.id);
      const cn = (t.connections || []).map((c) => `${esc(c.service)}${c.write ? ' (с записью)' : ''}`);
      note.innerHTML = `${t.note ? `<p>${esc(t.note)}</p>` : ''}${cn.length ? `<p>Нейросеть подключит: ${cn.join(', ')} — после вашего «да».</p>` : ''}${t.search ? '<p>Рекомендуется поиск в интернете.</p>' : ''}` || '<p>Образец подставил имя и описание. Поправьте под себя.</p>'; note.hidden = false;
    };
    form(f, async (d) => { if (!d.template) delete d.template; const r = await api('POST', '/drafts', d); m.close(); this.select(r.agent_id); });
  }
  // Как строить: два пути и правила, по которым работает нейросеть
  async howTo() {
    let g = '', dv = ''; try { g = (await api('GET', '/guide')).text; } catch { /* без правил */ } try { dv = (await api('GET', '/guide?topic=dev')).text; } catch { /* без правил доработок */ }
    const b = h(`<div class="how"><ol><li><b>Словами.</b> Напишите своей нейросети (Claude или Codex), какая команда нужна. Она нарисует план здесь серыми черновиками и спросит «строю?».</li><li><b>Сами.</b> Нарисуйте области и агентов, опишите своими словами, протяните связи. Потом скажите нейросети: «Зайди на холст и построй».</li><li><b>Дальше.</b> Пишите пожелания прямо на карточках. Скажите нейросети «посмотри пожелания» — она поправит и ответит здесь же.</li></ol><p class="hint">Первое сообщение нейросети, если она ещё не работала с холстом: «Зайди на мой сервер и выполни canvas guide, работай по этим правилам».</p><p class="hint">Доработать сам холст (свой раздел, форму Сейфа, образцы агентов) — скажите нейросети: «выполни canvas guide dev».</p><p class="hint">Ключи от сервисов не пишите в чат: кладите их в Сейф или в карточку агента, вкладка «Подключения».</p>${g ? `<details><summary>Правила нейросети целиком</summary><pre class="old">${esc(g)}</pre></details>` : ''}${dv ? `<details><summary>Правила доработок</summary><pre class="old">${esc(dv)}</pre></details>` : ''}</div>`);
    modal('Как строить команду', b, { wide: true });
  }
}
new App().start();
