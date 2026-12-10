// Карточка справа. Черновик: замысел ученика своими словами. Настоящий агент: что делает сейчас, как устроен
// (инструкцию пишет нейросеть, здесь только чтение), подключения с ключами, журнал, расход и пожелания.
import { $, $$, h, esc, ico, api, toast, modal, form, ask, STATE, stateText, AGENT_ICONS, when, ago, num, money } from '/ui.js';
import { notesBlock, bindNotes } from '/canvas.js'; import { aiLogin, verbs } from '/ai.js';
const WR = (c) => String(c.methods || 'GET').split(',').filter((m) => m && m !== 'GET'), WON = (c) => WR(c).length > 0 && c.allowWrite !== false;
const TABS = [['now', 'Сейчас'], ['how', 'Как устроен'], ['conn', 'Подключения'], ['wish', 'Пожелания'], ['log', 'Журнал'], ['cost', 'Расход']];
export class Card {
  constructor(root, app) { this.app = app; this.tab = 'now'; this.el = h('<aside class="card" hidden aria-label="Карточка агента"></aside>'); root.append(this.el); this.grip(); }
  // Ширину карточки тянут за левый край: от 360 px до половины экрана; запоминается в браузере
  grip() {
    const W = 'canvas.cardWidth', set = (w) => { const v = Math.round(Math.max(360, Math.min(w, window.innerWidth * 0.5))); this.el.style.width = v + 'px'; return v; };
    const saved = +localStorage.getItem(W); if (saved) set(saved);
    this.gripEl = h('<div class="grip" role="separator" aria-orientation="vertical" aria-label="Ширина карточки: тяните или стрелки" tabindex="0"></div>');
    this.gripEl.onpointerdown = (e) => { e.preventDefault(); this.gripEl.setPointerCapture(e.pointerId); document.body.classList.add('resizing');
      const move = (m) => set(window.innerWidth - m.clientX), up = () => { this.gripEl.onpointermove = null; this.gripEl.onpointerup = null; document.body.classList.remove('resizing'); localStorage.setItem(W, parseInt(this.el.style.width, 10)); };
      this.gripEl.onpointermove = move; this.gripEl.onpointerup = up; };
    this.gripEl.onkeydown = (e) => { const d = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0; if (!d) return; e.preventDefault(); localStorage.setItem(W, set(this.el.getBoundingClientRect().width + d)); };
    this.gripEl.ondblclick = () => { localStorage.removeItem(W); this.el.style.width = ''; };
    window.addEventListener('resize', () => { const w = +localStorage.getItem(W); if (w) set(w); });
  }
  async open(id) { if (this.dirty && this.id !== id && !(await ask('Есть несохранённое', 'Закрыть карточку и потерять написанное?', 'Закрыть'))) return false; this.dirty = false; this.id = id; this.tab = 'now'; this.sig = ''; if (!id) { this.el.hidden = true; this.el.replaceChildren(); return true; } this.el.hidden = false; this.render(); return true; }
  item() { return this.app.canvas.item(this.id); }
  update() { if (!this.id) return; const a = this.item(); if (!a) return this.open(null); if (a.draft !== this.isDraft) return this.render(); const s = JSON.stringify([a, this.app.canvas.wishes('agent', a.id).length, this.app.canvas.avatars?.[a.id]]); if (s === this.sig) return; this.sig = s; this.head(a); if (!a.draft && ['now', 'cost', 'wish', 'conn'].includes(this.tab) && !this.dirty) this.show(); }
  render() {
    const a = this.item(); if (!a) return; this.sig = ''; this.isDraft = a.draft;
    if (a.draft) { this.el.replaceChildren(this.gripEl, h('<div class="chead"></div>'), h('<div class="cbody"></div>')); this.head(a); return this.draftBody(a); }
    const wl = this.app.canvas.wishes('agent', a.id).length;
    this.el.replaceChildren(this.gripEl, h('<div class="chead"></div>'), h(`<nav class="tabs" role="tablist">${TABS.map(([k, t]) => `<button role="tab" data-t="${k}">${t}${k === 'wish' && wl ? ` <span class="cnt">${wl}</span>` : ''}</button>`).join('')}</nav>`), h('<div class="cbody"></div>'));
    $$('[data-t]', this.el).forEach((b) => { b.onclick = async () => { if (this.dirty && !(await ask('Есть несохранённое', 'Уйти и потерять написанное?', 'Уйти'))) return; this.dirty = false; this.tab = b.dataset.t; this.show(); }; }); this.head(a); this.show();
  }
  show() { $$('[data-t]', this.el).forEach((b) => b.setAttribute('aria-selected', b.dataset.t === this.tab)); const a = this.item(); if (!a || a.draft) return; ({ now: () => this.now(a), how: () => this.how(a), conn: () => this.conn(a), wish: () => this.wish(a), log: () => this.log(a), cost: () => this.cost(a) })[this.tab](); }
  head(a) {
    const e = $('.chead', this.el); e.className = `chead s-${a.state}`;
    const sw = a.draft || a.unready ? '' : `<button class="sw big ${a.state !== 'off' ? 'on' : ''}" data-sw role="switch" aria-checked="${a.state !== 'off'}" title="${a.state !== 'off' ? 'Выключить агента' : 'Включить агента'}"><i></i></button>`;
    e.innerHTML = `<button class="face" data-icon title="Сменить картинку" aria-label="Сменить картинку агента">${this.app.canvas.face(a.id, 26)}</button><div><h2>${esc(a.name)}</h2><p>${esc(a.title || (a.draft ? 'черновик' : 'роль не указана'))}</p></div>${sw}<button class="icon" data-x aria-label="Закрыть карточку">${ico('x')}</button><div class="sline"><span class="dot"></span>${a.draft ? 'Черновик — нейросеть ещё не строила' : esc(stateText(a)) + (a.reason && (a.state !== 'run' || a.continuing) ? ' · ' + esc(a.reason) : '')}</div>`;
    $('[data-x]', e).onclick = () => this.app.select(null); $('[data-icon]', e).onclick = () => this.picture(a);
    const s = $('[data-sw]', e); if (s) s.onclick = () => this.app.canvas.agentSwitch(a.id);
  }
  // Черновик: ученик пишет замысел своими словами; строит нейросеть
  draftBody(a) {
    const n = a.node, b = $('.cbody', this.el);
    const f = h(`<form class="dform"><label>Имя<input name="name" maxlength="60" required value="${esc(n.name)}"></label><label>Кем работает<input name="title" maxlength="80" value="${esc(n.title)}" placeholder="Руководитель отдела продаж"></label><label>Что должен делать <small>своими словами</small><textarea name="brief" rows="9" maxlength="4000" placeholder="Каждый понедельник собирает из Битрикс24 и 1С продажи за неделю, сводит в Google Таблицу и пишет мне на почту три главных вывода. Если клиент не платит больше 10 дней — отдельный список.">${esc(n.brief)}</textarea></label><div class="row"><button type="button" class="danger ghost" data-del>${ico('trash', 18)} Убрать черновик</button><span class="sp"></span><span class="hint" data-st></span><button type="submit" class="primary">Сохранить</button></div></form>`);
    b.replaceChildren(...(n.template ? [h(`<p class="hint">Образец: «${esc((this.app.custom?.templates || []).find((t) => t.id === n.template)?.name || n.template)}»</p>`)] : []), f, h(`<div class="howbox"><b>Как это станет настоящим агентом</b><p>Когда замысел готов, напишите своей нейросети: «Зайди на холст и построй». Она прочтёт описание, спросит, что неясно, предложит, как проще, и построит. Вы увидите это здесь вживую.</p></div>`));
    f.addEventListener('input', () => { this.dirty = true; $('[data-st]', f).textContent = 'не сохранено'; });
    $('[data-del]', f).onclick = async () => { if (!(await ask('Убрать черновик?', `«${n.name}» исчезнет с холста вместе со своими связями.`, 'Убрать'))) return; this.dirty = false; try { await api('DELETE', '/drafts/' + a.id); this.app.select(null); } catch (e) { toast(e.message, 'bad'); } };
    form(f, async (d) => { await api('PUT', '/nodes', { agent_id: a.id, ...d }); this.dirty = false; $('[data-st]', f).textContent = 'сохранено'; });
  }
  picture(a) {
    const C = this.app.canvas, own = !!C.avatars?.[a.id];
    const b = h(`<div><p class="hint">Своя картинка: фото, логотип или рисунок. Холст обрежет её в круг и сожмёт.</p><div class="row"><button class="primary" data-up>${ico('save', 18)} Загрузить свою</button>${own ? '<button class="danger ghost" data-own>Убрать свою</button>' : ''}</div><p class="hint">Или значок:</p><div class="icons">${AGENT_ICONS.map((i) => `<button data-i="${i}" aria-label="${i}">${ico(i, 26)}</button>`).join('')}</div></div>`), m = modal('Картинка агента', b);
    $$('[data-i]', b).forEach((x) => { x.onclick = () => { m.close(); C.setIcon(a.id, x.dataset.i); }; });
    const o = $('[data-own]', b); if (o) o.onclick = async () => { m.close(); try { await C.dropAvatar(a.id); } catch (e) { toast(e.message, 'bad'); } };
    $('[data-up]', b).onclick = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg,image/webp'; i.onchange = async () => { const f = i.files[0]; if (!f) return; try { await C.setAvatar(a.id, await squareImage(f)); m.close(); toast('Картинка агента сохранена'); } catch (e) { toast(e.message || 'Не вышло прочитать картинку', 'bad'); } }; i.click(); };
  }
  now(a) {
    const w = this.app.live.waiting.filter((x) => x.agent === a.id), b = $('.cbody', this.el);
    // Вход в ChatGPT: без него агент Codex не возьмёт ни одной задачи
    const relog = a.ai === true && /войти в ChatGPT/.test(a.reason || ''), chat = a.ai === false ? `<div class="howbox warn"><b>Нет входа в ChatGPT</b><p>Агент думает на Codex — ему нужен ваш ChatGPT по подписке. Без входа он не возьмёт ни одной задачи.</p><div class="row end"><button class="primary" data-ai>Подключить ChatGPT</button></div></div>` : relog ? `<div class="howbox warn"><b>Вход в ChatGPT не работает</b><p>Подписка закончилась или вход устарел. Войдите заново — агенты на этом входе заработают снова.</p><div class="row end"><button class="primary" data-ai="again">Войти заново</button></div></div>` : '';
    b.innerHTML = `<div class="acts"><button class="primary" data-task>${ico('task', 18)} Дать задачу</button>${a.unready ? '<button data-retry>Проверить ещё раз</button>' : ''}</div>${chat}
      <dl><dt>Сейчас</dt><dd>${a.task ? `${esc(a.task.title)} <small>${esc(a.task.key)}</small>` : a.continuing ? esc(a.reason) : a.state === 'run' ? 'запущен, задача ещё не видна' : 'без задачи'}</dd><dt>В очереди</dt><dd>${a.queue || 'пусто'}</dd><dt>Последний раз</dt><dd>${a.state === 'run' ? 'работает сейчас' : esc(ago(a.last))}</dd><dt>Мозг</dt><dd>${esc(a.engine)}${a.model ? ' · ' + esc(a.model) : ''}${a.effort ? ' · ' + esc({ low: 'думает быстро', medium: 'думает средне', high: 'думает долго' }[a.effort] || a.effort) : ''}</dd>${a.ai === true || a.ai === false ? `<dt>Думает</dt><dd class="chatrow">${a.ai ? (a.aiWay === 'api' ? 'по ключу API OpenAI' : 'по подписке ChatGPT') : '<b>нет входа</b>'}</dd>` : ''}${w.length ? `<dt>Ждёт вашей приёмки</dt><dd>${w.map((x) => `${esc(x.title)} <small>${esc(x.key)}</small>`).join('<br>')}</dd>` : ''}</dl>
      ${this.connBox(a)}
      ${this.schedBox(a)}
      <div class="lasttask" hidden></div>
      <p class="hint">Выключатель вверху — стоп-кран: выключенный агент не берёт новых задач. Менять самого агента — через пожелание нейросети.</p>`;
    this.lastTask(a, b); this.chatRow(a, b); this.connBind(a, b); this.schedBind(a, b);
    $('[data-task]', b).onclick = () => this.task(a);
    const ai = $('[data-ai]', b); if (ai) ai.onclick = () => this.chat(a, ai.dataset.ai === 'again', ai);
    const rt = $('[data-retry]', b); if (rt) rt.onclick = async () => { rt.disabled = true; try { await api('POST', `/agents/${a.id}/retry`, {}); toast('Paperclip проверяет агента ещё раз'); } catch (x) { toast(x.message, 'bad'); rt.disabled = false; } };
  }
  // Разрешить или запретить запись (у почты — отправку): только ученик, с подтверждением. Из «Сейчас» и «Подключений».
  async writeSwitch(a, c, x) {
    const W = WR, on = WON, yes = !on(c), mail = c.auth === 'smtp';
    if (!(await ask(mail ? (yes ? `Разрешить «${a.name}» отправлять письма?` : `Запретить «${a.name}» отправлять письма?`) : yes ? `Разрешить запись в «${c.service}»?` : `Запретить запись в «${c.service}»?`, mail ? (yes ? `Письма пойдут с вашего адреса — получатели увидят вас отправителем. Холст пускает не больше ${c.perMinute || 5} писем в минуту и ${c.perHour || 30} в час и не больше 10 адресатов в письме, а кому и что писать — решает инструкция агента. Запретить можно здесь же в любой момент.` : `«${a.name}» останется подключён к почте, но письма отправлять не сможет.`) : yes ? `«${a.name}» сможет ${verbs(W(c))} данные в «${c.service}». Холст ограничивает адрес сервиса и частоту запросов, а что именно менять — решает инструкция агента. Запретить можно здесь же в любой момент.` : `«${a.name}» останется подключён к «${c.service}», но сможет только читать.`, yes ? 'Разрешить' : 'Запретить'))) return;
    x.disabled = true; try { await api('POST', `/agents/${a.id}/write`, { service: c.service, on: yes }); toast(mail ? (yes ? `«${a.name}» может отправлять письма` : `Отправка писем запрещена`) : yes ? `Запись в «${c.service}» разрешена` : `Запись в «${c.service}» запрещена`); } catch (e) { toast(e.message, 'bad'); x.disabled = false; }
  }
  // «Писать другим» (только почта): по умолчанию письма идут лишь на адрес ученика. Включает только ученик, с подтверждением.
  async anyoneSwitch(a, c, x) {
    const yes = c.anyone !== true;
    if (yes && !(await ask(`Разрешить «${a.name}» писать любым адресам?`, 'Агент сможет писать с вашей почты на любые адреса — и тем, чьи адреса нашёл в интернете. Включайте, когда проверили, что и кому он пишет.', 'Разрешить'))) return;
    x.disabled = true; try { await api('POST', `/agents/${a.id}/anyone`, { service: c.service, on: yes }); toast(yes ? 'Агент может писать на любые адреса' : 'Письма — только на ваш адрес'); } catch (e) { toast(e.message, 'bad'); x.disabled = false; }
  }
  // «Сейчас» → «Подключения»: сервис строкой и тумблер «Запись» («Отправка» у почты). Подробности — во вкладке «Подключения».
  connBox(a) {
    const L = a.node?.connections || []; if (!L.length && !a.search) return '';
    const bad = (c) => c.status !== 'подключено' ? (c.key ? '<small class="cbad">нужен ключ</small>' : '') : c.lastCheck && !c.lastCheck.ok ? '<small class="cbad">проверка не прошла</small>' : '';
    const row = (c, n) => { const w = WR(c), mail = c.auth === 'smtp', on = WON(c), what = mail ? 'Отправка' : 'Запись';
      return `<li><div><b>${esc(c.service)}</b> ${bad(c)}<br><small>${!w.length ? (mail ? 'только проверка входа' : 'только чтение') : on ? (mail ? 'отправляет письма — разрешили вы' : 'читает и пишет — разрешили вы') : `<span class="cask">${mail ? 'нейросеть просит отправку писем' : 'нейросеть просит запись'}</span>`}</small></div><span class="sp"></span>${w.length ? `<label class="swl">${what}<button type="button" class="sw ${on ? 'on' : ''}" data-cw="${n}" role="switch" aria-checked="${on}" aria-label="${what} в «${esc(c.service)}»"><i></i></button></label>` : ''}${mail && w.length ? `<label class="swl" title="${on ? '' : 'Сначала включите «Отправка»'}">Писать другим<button type="button" class="sw ${c.anyone === true ? 'on' : ''}" data-ca="${n}" role="switch" aria-checked="${c.anyone === true}" aria-label="Писать другим с почты «${esc(c.service)}» (выключено — только на ваш адрес)" ${on ? '' : 'disabled'}><i></i></button></label>` : ''}</li>`; };
    return `<div class="howbox conbox"><div class="row"><b>Подключения</b><span class="sp"></span><button type="button" class="link-btn" data-tconn>подробнее</button></div><ul class="slist">${L.map(row).join('')}${a.search ? '<li><div><b>Поиск в интернете</b><br><small>встроенный поиск Codex: находит страницы и выдержки</small></div></li>' : ''}</ul>${L.some((c) => WR(c).length && !WON(c)) ? '<p class="hint">Пока тумблер выключен, агент только читает. Включите, когда прочтёте его инструкцию во вкладке «Как устроен».</p>' : ''}</div>`;
  }
  connBind(a, b) {
    const L = a.node?.connections || [];
    $$('[data-cw]', b).forEach((x) => { x.onclick = () => this.writeSwitch(a, L[+x.dataset.cw], x); });
    $$('[data-ca]', b).forEach((x) => { x.onclick = () => this.anyoneSwitch(a, L[+x.dataset.ca], x); });
    const t = $('[data-tconn]', b); if (t) t.onclick = () => $('[data-t="conn"]', this.el)?.click();
  }
  // Расписание: Paperclip сам ставит агенту задачу в нужные дни и время. Ученик ставит, меняет, ставит на паузу, убирает.
  schedBox(a) {
    const L = a.schedules || [];
    return `<div class="howbox sched"><div class="row"><b>Расписание</b><span class="sp"></span>${L.length < 5 ? '<button type="button" class="link-btn" data-sadd>добавить</button>' : ''}</div>${L.length ? `<ul class="slist">${L.map((s, n) => `<li><button type="button" class="sw ${s.on ? 'on' : ''}" data-son="${n}" role="switch" aria-checked="${s.on}" title="${s.on ? 'Поставить на паузу' : 'Включить'}"><i></i></button><div><b>${esc(s.when)}</b> — ${esc(s.title)}<br><small>${s.on ? (s.next ? 'следующий запуск: ' + esc(when(s.next)) : 'ждёт времени') : 'на паузе'}${s.last ? ' · прошлый: ' + esc(when(s.last)) : ''}</small></div><span class="sp"></span><button type="button" class="link-btn" data-sedit="${n}">изменить</button><button type="button" class="link-btn" data-sdel="${n}">убрать</button></li>`).join('')}</ul>` : '<p class="hint">Нет. Агент работает, когда ему дают задачу. Расписание — чтобы задача приходила сама: «по будням в 9:00».</p>'}${L.length && a.state === 'off' ? '<p class="hint">Агент выключен: задачи по расписанию подождут, пока вы его не включите.</p>' : ''}</div>`;
  }
  schedBind(a, b) {
    const L = a.schedules || [], add = $('[data-sadd]', b); if (add) add.onclick = () => this.schedForm(a);
    $$('[data-sedit]', b).forEach((x) => { x.onclick = () => this.schedForm(a, L[+x.dataset.sedit]); });
    $$('[data-son]', b).forEach((x) => { x.onclick = async () => { const s = L[+x.dataset.son]; x.disabled = true; try { await api('POST', `/schedules/${s.id}/${s.on ? 'off' : 'on'}`, {}); toast(s.on ? 'Расписание на паузе' : 'Расписание включено'); } catch (e) { toast(e.message, 'bad'); x.disabled = false; } }; });
    $$('[data-sdel]', b).forEach((x) => { x.onclick = async () => { const s = L[+x.dataset.sdel]; if (!(await ask('Убрать расписание?', `«${s.title}» ${s.when} больше не будет приходить «${a.name}». Задачи, которые уже поставлены, останутся.`, 'Убрать'))) return; try { await api('DELETE', `/schedules/${s.id}`); toast('Расписание убрано'); } catch (e) { toast(e.message, 'bad'); } }; });
  }
  schedForm(a, s = null) {
    const D = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'], on = new Set(s?.days || [1, 2, 3, 4, 5]);
    const f = h(`<form class="schedform"><label>Что сделать<input name="title" maxlength="200" required autocomplete="off" value="${esc(s?.title || '')}" placeholder="Найди 10 новых клиентов"></label><label>Подробности<textarea name="text" rows="4" placeholder="Каким должен быть результат и чего не делать">${esc(s?.text || '')}</textarea></label><fieldset class="days"><legend>Дни</legend><div class="row">${D.map((d, i) => `<label class="day"><input type="checkbox" value="${i + 1}" ${on.has(i + 1) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div><div class="row"><button type="button" class="link-btn" data-p="1,2,3,4,5,6,7">каждый день</button><button type="button" class="link-btn" data-p="1,2,3,4,5">по будням</button></div></fieldset><label>Время <small>московское</small><input name="time" type="time" required value="${esc(s?.time || '09:00')}"></label><p class="hint">В это время Paperclip сам поставит «${esc(a.name)}» задачу. Каждый запуск тратит лимит вашей подписки ChatGPT. Если сервер был выключен, пропущенное не догоняется; пока прошлая задача идёт, новая не дублируется.</p><div class="row end"><button type="submit" class="primary">${s ? 'Сохранить' : 'Поставить расписание'}</button></div></form>`), m = modal(s ? 'Расписание «' + a.name + '»' : 'Новое расписание для «' + a.name + '»', f);
    $$('[data-p]', f).forEach((x) => { x.onclick = () => { const p = x.dataset.p.split(','); $$('.day input', f).forEach((c) => { c.checked = p.includes(c.value); }); }; });
    form(f, async (d) => { const days = $$('.day input', f).filter((c) => c.checked).map((c) => +c.value); if (!days.length) throw new Error('Отметьте хотя бы один день'); const r = await api(s ? 'PUT' : 'POST', s ? `/schedules/${s.id}` : `/agents/${a.id}/schedules`, { title: d.title, text: d.text, time: d.time, days }); m.close(); toast(s ? 'Расписание изменено' : `Расписание поставлено: ${r.when}`); });
  }
  // Строка «ChatGPT» во вкладке «Сейчас»: какой аккаунт, и войти заново / подключить прямо отсюда
  async chatRow(a, b) {
    const el = $('.chatrow', b); if (!el) return;
    if (!this.aiv || Date.now() - this.aiv.at > 30000) { try { this.aiv = { at: Date.now(), v: await api('GET', '/ai') }; } catch { return; } }
    if (!el.isConnected || this.id !== a.id) return; const v = this.aiv.v, key = !!v.api?.connected, sw = (way, t) => ` · <button type="button" class="link-btn" data-way="${way}">${t}</button>`;
    el.innerHTML = a.aiWay === 'api'
      ? (a.ai ? 'по ключу API OpenAI · платно, за каждое слово' : '<b>ключ API не работает</b> · замените его в «Сейфе»') + (v.connected ? sw('subscription', 'на подписку') : '')
      : (a.ai ? `по подписке ChatGPT${v.account ? ' · ' + esc(v.account) : ''} · <button type="button" class="link-btn" data-relog>войти заново</button>` : `<b>нет входа</b> · <button type="button" class="link-btn" data-relog>подключить</button>`) + (key ? sw('api', 'на ключ API') : '');
    const x = $('[data-relog]', el); if (x) x.onclick = () => (a.ai ? aiLogin(true, () => { this.aiv = null; }) : this.chat(a, false, x));
    const w = $('[data-way]', el); if (w) w.onclick = () => this.way(a, w.dataset.way, w);
  }
  // Подписка ↔ ключ API. На ключ — с предупреждением о деньгах; вернуть можно здесь же
  async way(a, to, btn) {
    if (to === 'api' && !(await ask('Перевести на ключ API?', `«${a.name}» будет думать по ключу API OpenAI и платить со счёта OpenAI за каждое слово. Лимит подписки ChatGPT он тратить перестанет. Расход — на «Сервере» → «Расход по API». Вернуть на подписку можно здесь же.`, 'Перевести', 'primary'))) return;
    btn.disabled = true;
    try { await api('POST', `/agents/${a.id}/ai`, { way: to }); this.aiv = null; toast(to === 'api' ? `«${a.name}» думает по ключу API OpenAI` : `«${a.name}» думает по подписке ChatGPT`); } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  }
  // Есть вход — подключить к нему агента одним нажатием; нет (или «войти заново») — окно входа по коду OpenAI
  async chat(a, again, btn) {
    btn.disabled = true; let v; try { v = await api('GET', '/ai'); } catch (e) { btn.disabled = false; return toast(e.message, 'bad'); }
    if (v.connected && !again) { try { await api('POST', `/agents/${a.id}/ai`, {}); this.aiv = null; toast(`«${a.name}» подключён к ChatGPT. Paperclip проверяет агента`); } catch (e) { toast(e.message, 'bad'); btn.disabled = false; } return; }
    btn.disabled = false; aiLogin(again);
  }
  // Последняя задача и итог агента: видно, что он сделал, даже когда он уже «без задачи»
  async lastTask(a, b) {
    const el = $('.lasttask', b); if (!el) return; let r; try { r = await api('GET', `/agents/${a.id}/last`); } catch { return; }
    if (!r.task || this.id !== a.id || this.tab !== 'now' || !el.isConnected) return; const t = r.task;
    const st = { todo: 'в очереди', in_progress: 'в работе', in_review: 'ждёт вашей приёмки', done: 'готово', blocked: 'остановлена — нужна помощь', backlog: 'отложена' }[t.status] || t.status;
    const txt = t.result ? esc(t.result.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#+\s*/gm, '')) : '';
    const wait = ['in_review', 'blocked'].includes(t.status); // ждёт человека: принять результат или закрыть задачу
    el.innerHTML = `<div class="howbox"><div class="row"><b>Последняя задача</b><span class="sp"></span><small>${esc(t.key)} · ${esc(st)}${t.at ? ' · ' + esc(ago(t.at)) : ''}</small></div><p>${esc(t.title)}</p>${txt ? `<div class="result">${txt}</div>` : t.noAnswer ? '<p class="hint">Агент не написал ответ — что он сделал, не видно. Попросите свою нейросеть посмотреть задачу.</p>' : '<p class="hint">Итога от агента пока нет.</p>'}${wait ? '<div class="row end"><button data-close="cancelled">Закрыть</button><button class="primary" data-close="done">Принять</button></div>' : ''}</div>`; el.hidden = false;
    $$('.askbox', b).forEach((x) => x.remove()); if (t.question) this.question(a, b, el, t); // вопрос — наверху вкладки, чтобы его не пропустить
    $$('[data-close]', el).forEach((x) => { x.onclick = async () => {
      const done = x.dataset.close === 'done'; if (!done && !(await ask('Закрыть задачу?', `«${t.title}» закроется без приёмки. Агент её больше не тронет.`, 'Закрыть'))) return;
      x.disabled = true; try { await api('POST', `/agents/${a.id}/task-close`, { key: t.key, status: x.dataset.close }); toast(done ? 'Задача принята' : 'Задача закрыта'); this.lastTask(a, b); } catch (e) { x.disabled = false; toast(e.message, 'bad'); }
    }; });
  }
  // Вопрос агента человеку: текст, варианты кнопками, поле для своего ответа; ответ уходит агенту, и он продолжает работу
  question(a, b, el, t) {
    const q = t.question, Q = q.questions, box = h(`<div class="howbox askbox warn"><b>Агент спрашивает вас</b>${Q.map((x, n) => `<div class="aq" data-q="${n}"><p>${esc(x.prompt)}${x.multi ? ' <small class="hint">можно несколько</small>' : ''}</p>${x.helpText ? `<p class="hint">${esc(x.helpText)}</p>` : ''}${x.options ? `<div class="aopts">${x.options.filter((o) => !o.freeText).map((o) => `<button type="button" data-o="${esc(o.id)}" aria-pressed="false" title="${esc(o.description || '')}">${esc(o.label)}</button>`).join('')}</div>` : ''}${x.allowOther ? `<textarea rows="2" maxlength="2000" placeholder="${x.options ? 'Или напишите свой ответ' : 'Ваш ответ'}" aria-label="Ваш ответ"></textarea>` : ''}</div>`).join('')}<div class="row end"><button class="primary" data-send>Ответить</button></div></div>`);
    b.prepend(box); const pick = Q.map(() => new Set());
    // начали отвечать — вкладку не перерисовываем по живым обновлениям, иначе выбранное и написанное пропадёт
    box.addEventListener('input', () => { this.dirty = true; }); box.addEventListener('click', (e) => { if (e.target.closest('[data-o]')) this.dirty = true; });
    $$('.aq', box).forEach((row, n) => { const x = Q[n], ta = $('textarea', row); $$('[data-o]', row).forEach((btn) => { btn.onclick = () => { const on = !pick[n].has(btn.dataset.o); if (!x.multi) { pick[n].clear(); $$('[data-o]', row).forEach((y) => y.setAttribute('aria-pressed', 'false')); } on ? pick[n].add(btn.dataset.o) : pick[n].delete(btn.dataset.o); btn.setAttribute('aria-pressed', String(on)); if (on && ta && !x.multi) ta.value = ''; }; }); if (ta) ta.oninput = () => { if (!x.multi && ta.value) { pick[n].clear(); $$('[data-o]', row).forEach((y) => y.setAttribute('aria-pressed', 'false')); } }; });
    const go = $('[data-send]', box); go.onclick = async () => {
      const answers = {}; for (let n = 0; n < Q.length; n++) { const ta = $('textarea', $$('.aq', box)[n]), own = ta?.value.trim(), v = [...pick[n]].concat(own ? [own] : []); if (v.length) answers[Q[n].id] = Q[n].multi ? v : v[0]; else if (Q[n].required) return toast('Выберите вариант или напишите ответ', 'bad'); }
      go.disabled = true; try { await api('POST', `/agents/${a.id}/answer`, { key: t.key, interactionId: q.interactionId, answers }); this.dirty = false; box.remove(); toast('Ответ отправлен — агент продолжит'); this.lastTask(a, b); } catch (e) { go.disabled = false; toast(e.message, 'bad'); if (e.status === 409 || e.status === 404) { this.dirty = false; this.lastTask(a, b); } }
    };
  }
  task(a) { const f = h(`<form><label>Что сделать<input name="title" maxlength="200" required placeholder="Отчёт по продажам за прошлую неделю" autocomplete="off"></label><label>Подробности<textarea name="text" rows="6" placeholder="Каким должен быть результат и чего не делать"></textarea></label>${a.state === 'off' ? '<p class="hint">Агент выключен: задача подождёт, пока вы его не включите.</p>' : ''}<div class="row end"><button type="submit" class="primary">Поручить</button></div></form>`), m = modal('Задача для «' + a.name + '»', f); form(f, async (d) => { const r = await api('POST', `/agents/${a.id}/task`, d); m.close(); toast(`Задача ${r.key} поставлена`); }); }
  // Как устроен: замысел ученика и инструкция, которую написала нейросеть. Только чтение, с историей правок.
  async how(a) {
    const b = $('.cbody', this.el), id = this.id; b.innerHTML = '<p class="hint">Читаю инструкцию…</p>'; let i;
    try { i = await api('GET', `/agents/${a.id}/instruction`); } catch (e) { b.innerHTML = `<p class="ferr">${esc(e.message)}</p>`; return; }
    if (id !== this.id || this.tab !== 'how') return; const brief = a.node?.brief;
    b.innerHTML = `${brief ? `<div class="howbox"><b>Ваш замысел</b><p>${esc(brief)}</p></div>` : ''}<div><b>Инструкция агента</b> <small>пишет нейросеть по вашему замыслу и пожеланиям</small></div><pre class="ins-ro">${esc(i.content) || '<span class="hint">Инструкции нет</span>'}</pre><details class="vers"><summary>Кто и когда менял: ${i.revisions.length}</summary>${i.revisions.map((r) => `<button data-r="${r.id}">${esc(when(r.at))} · ${esc(r.who)} · ${num(r.size)} знаков</button>`).join('') || '<p class="hint">Правок ещё не было.</p>'}</details>`;
    $$('[data-r]', b).forEach((x) => { x.onclick = async () => { const r = await api('GET', '/revisions/' + x.dataset.r); modal('Версия от ' + when(r.at) + ' · ' + r.who, h(`<pre class="old">${esc(r.content)}</pre>`), { wide: true }); }; });
  }
  // Подключения: сервисы агента и ключи к ним. Ключ кладётся прямо здесь и уходит в сейф; увидеть его потом нельзя.
  async conn(a) {
    const b = $('.cbody', this.el), id = this.id, list = a.node?.connections || []; b.innerHTML = '<p class="hint">Смотрю сейф…</p>'; let keys = [];
    try { keys = (await api('GET', '/keys')).items; } catch (e) { b.innerHTML = `<p class="ferr">${esc(e.message)}</p>`; return; }
    if (id !== this.id || this.tab !== 'conn') return; const have = new Map(keys.map((k) => [k.key, k]));
    const W = WR, on = WON;
    const pill = (c, k) => c.status === 'подключено' ? (c.lastCheck ? (c.lastCheck.ok ? '<span class="pill s-run"><span class="dot"></span>работает</span>' : '<span class="pill s-err"><span class="dot"></span>проверка не прошла</span>') : '<span class="pill s-run"><span class="dot"></span>подключено</span>') : !c.key ? '<span class="pill s-idle"><span class="dot"></span>без ключа</span>' : k ? '<span class="pill s-idle"><span class="dot"></span>ключ есть, подключаю</span>' : '<span class="pill s-ask"><span class="dot"></span>нужен ключ</span>';
    const web = `<div class="howbox"><div class="row"><b>Поиск в интернете</b><span class="sp"></span>${a.search ? '<span class="pill s-run"><span class="dot"></span>включён</span>' : '<span class="pill s-idle"><span class="dot"></span>выключен</span>'}</div><p class="hint">${a.search ? 'Агент ищет встроенным поиском Codex (по кэшу поиска OpenAI): находит страницы и выдержки из них. Открывать сайты и что-то делать на них он не может.' : 'Включает нейросеть, если работа агента этого требует, — попросите её в пожеланиях.'}</p></div>`;
    b.innerHTML = web + (list.length ? `<ul class="conns">${list.map((c, n) => { const k = c.key && have.get(c.key); return `<li><div class="row"><b>${esc(c.service)}</b><span class="sp"></span>${pill(c, k)}</div><p class="hint">${c.auth === 'smtp' ? `${esc(c.url || 'почта Яндекс, Mail.ru или Gmail')} · ${!W(c).length ? 'только проверка входа' : on(c) ? 'отправка писем — разрешили вы' : 'пока без отправки, только проверка входа'} · не чаще ${esc(c.perMinute || 5)} писем в минуту` : `${esc(c.url || '')} · ${!W(c).length ? 'только чтение' : on(c) ? 'чтение и запись (' + esc(W(c).join(', ')) + ') — разрешили вы' : 'пока только чтение'} · не чаще ${esc(c.perMinute || 60)} в минуту`}</p>${W(c).length ? (on(c) ? `<div class="row end"><button type="button" class="ghost" data-write="${n}">${c.auth === 'smtp' ? 'Запретить отправку' : 'Запретить запись'}</button></div>` : `${c.auth === 'smtp' ? `<div class="howbox warn"><b>Нейросеть просит отправку писем</b><p>Агент сможет отправлять письма с вашей почты: не больше ${esc(c.perMinute || 5)} в минуту и ${esc(c.perHour || 30)} в час. Кому и что писать — в его инструкции, вкладка «Как устроен». Пока вы не разрешите, письма не уходят.</p><div class="row end"><button type="button" class="primary" data-write="${n}">Разрешить отправку</button></div></div>` : `<div class="howbox warn"><b>Нейросеть просит запись</b><p>Агент сможет ${esc(verbs(W(c)))} данные в «${esc(c.service)}» (${esc(W(c).join(', '))}). Что именно ему можно — в инструкции, вкладка «Как устроен». Пока вы не разрешите, он только читает.</p><div class="row end"><button type="button" class="primary" data-write="${n}">Разрешить запись</button></div></div>`}`) : ''}${c.note ? `<p>${esc(c.note)}</p>` : ''}${c.lastCheck ? `<p class="hint">Проверка ${esc(when(c.lastCheck.at))}: ${esc(c.lastCheck.text.split('\n')[0])}</p>` : ''}${c.status === 'подключено' ? `<div class="row end"><button type="button" data-check="${n}">Проверить</button></div>` : ''}${c.key && !k ? `<form class="keyform" data-n="${n}"><label>Ключ для «${esc(c.service)}» <small>имя в сейфе: ${esc(c.key)}</small>${c.auth === 'google' ? `<textarea name="value" rows="4" required placeholder="Вставьте файл служебного аккаунта Google целиком (JSON)"></textarea>` : `<input name="value" type="password" autocomplete="off" required placeholder="${c.auth === 'basic' ? 'логин:пароль' : c.auth === 'smtp' ? 'адрес:пароль приложения, например ivan@yandex.ru:abcdefghijklmnop' : 'Вставьте ключ или токен'}">`}</label><div class="row end"><button class="primary" type="submit">${ico('lock', 16)} Положить в сейф</button></div></form>` : ''}</li>`; }).join('')}</ul>` : '<p class="hint">Подключений пока нет. Их делает нейросеть, когда строит агента: какой сервис, какой ключ, что можно.</p>');
    $$('[data-write]', b).forEach((x) => { x.onclick = () => this.writeSwitch(a, list[+x.dataset.write], x); });
    $$('[data-check]', b).forEach((x) => { x.onclick = async () => { const c = list[+x.dataset.check]; x.disabled = true; x.textContent = 'Проверяю…'; try { const r = await api('POST', `/agents/${a.id}/check`, { service: c.service }); toast(r.ok ? `«${c.service}» отвечает` : `«${c.service}»: ${r.text.split('\n')[0]}`, r.ok ? '' : 'bad'); } catch (e) { toast(e.message, 'bad'); } x.disabled = false; x.textContent = 'Проверить'; }; });
    b.append(h('<p class="hint">Ключ уходит в зашифрованный сейф на вашем сервере. Обратно его не покажет ни холст, ни нейросеть — она подключает агента только по имени ключа. Поэтому ключи никогда не нужно писать в чат.</p>'));
    $$('.keyform', b).forEach((f) => { const c = list[+f.dataset.n]; form(f, async (d) => { const r = await api('POST', '/keys', { name: c.service, key: c.key, value: d.value, description: `для «${a.name}»` }); toast(r.connected?.length ? `Ключ в сейфе, «${c.service}» подключён` : `Ключ «${c.service}» в сейфе`); }); });
  }
  wish(a) {
    const b = $('.cbody', this.el), list = this.app.canvas.notes.filter((x) => x.target === 'agent' && x.target_id === a.id);
    const f = h(`<form><label>Новое пожелание нейросети<textarea name="text" rows="4" maxlength="2000" required placeholder="Пусть отчёт будет короче: три пункта и цифры"></textarea></label><div class="row end"><button type="submit" class="primary">Записать</button></div></form>`);
    b.replaceChildren(f, h(notesBlock(list) || '<p class="hint">Пожеланий ещё не было.</p>'), h('<p class="hint">Пожелания читает ваша нейросеть, когда вы её позовёте: «посмотри пожелания на холсте». Она ответит здесь же.</p>'));
    bindNotes(b); f.addEventListener('input', () => { this.dirty = !!f.elements.text.value.trim(); });
    form(f, async (d) => { await api('POST', '/notes', { target: 'agent', target_id: a.id, text: d.text }); this.dirty = false; toast('Пожелание записано'); });
  }
  async log(a) { const b = $('.cbody', this.el); b.innerHTML = '<p class="hint">Читаю журнал…</p>'; try { const j = await api('GET', '/journal'); if (this.tab !== 'log') return; const it = j.items.filter((x) => x.agent === a.id || x.ref === a.name); b.innerHTML = it.length ? `<ul class="jl">${it.map((x) => `<li class="k-${x.kind}"><time>${esc(when(x.at))}</time><span>${esc(x.who === 'нейросеть' ? 'нейросеть: ' : '')}${esc(x.what)}${x.ref && x.ref !== a.name ? ' · ' + esc(x.ref) : ''}</span></li>`).join('')}</ul>` : '<p class="hint">Пока ни одного события.</p>'; } catch (e) { b.innerHTML = `<p class="ferr">${esc(e.message)}</p>`; } }
  cost(a) { const c = a.cost, b = $('.cbody', this.el); b.innerHTML = !a.editable ? '<p class="hint">Агент со своей программой расход в Paperclip не передаёт.</p>' : !c ? '<p class="hint">Расход появится после первого запуска.</p>' : `<dl><dt>Запусков по подписке</dt><dd>${num(c.sub)}</dd><dt>Запусков по ключу API</dt><dd>${num(c.api)}</dd><dt>По ключу потрачено</dt><dd>${c.api ? money(c.cents) : '0 — ключ не использовался'}</dd><dt>Прочитано токенов</dt><dd>${num(c.input)} <small>из них повторно ${num(c.cached)}</small></dd><dt>Написано токенов</dt><dd>${num(c.output)}</dd></dl>${this.app.live.quota.map((q) => `<div class="bar"><span>Лимит подписки ${esc({ openai: 'ChatGPT', anthropic: 'Claude' }[q.provider] || q.provider)}: ${q.percent} %${q.resets ? ', обновится ' + esc(when(q.resets)) : ''}</span><i><b style="width:${Math.min(100, q.percent)}%"></b></i></div>`).join('')}<p class="hint">По подписке отдельной цены у агента нет: он тратит общий лимит.</p>`; }
}

// Квадрат 256 × 256 по центру, без лишних данных из файла (место съёмки и прочее). Отдаёт base64 для сервера.
export async function squareImage(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Файл больше 20 МБ');
  let bm; try { bm = await createImageBitmap(file); } catch { throw new Error('Это не картинка или её формат не поддерживается'); }
  const S = 256, c = document.createElement('canvas'); c.width = S; c.height = S;
  const k = Math.max(S / bm.width, S / bm.height), w = bm.width * k, hh = bm.height * k;
  c.getContext('2d').drawImage(bm, (S - w) / 2, (S - hh) / 2, w, hh); bm.close?.();
  for (const [t, q] of [['image/webp', 0.86], ['image/jpeg', 0.88]]) {
    const blob = await new Promise((ok) => c.toBlob(ok, t, q));
    if (blob && blob.type === t && blob.size <= 150000) { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }
  }
  throw new Error('Картинка получилась слишком большой');
}
