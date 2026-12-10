// Раздел «CRM»: доска с колонками. Лиды (компании) идут по колонкам слева направо: агенты проверяют, анализируют и пишут письмо,
// человек читает и жмёт «Отправить», ответ клиента холст находит в почте сам. Письмо в демо-режиме уходит на адрес ученика.
// Всё, что пришло от агентов и из писем, показываем только как текст (esc), никогда как разметку.
import { miniServer } from '/miniserver.js'; import { $, $$, h, esc, ico, api, toast, modal, form, ask, when, ago } from '/ui.js';

const AGENT_STAGES = ['check', 'analysis', 'letter'];
const SUB = { new: 'добавляете вы или нейросеть', approve: 'читаете и отправляете вы', wait: 'холст сам смотрит почту', replied: 'клиент написал в ответ', rejected: 'проверка остановила' };
const FIELDS = [['company', 'Компания', 120], ['site', 'Сайт', 200], ['city', 'Город', 80], ['contacts', 'Контакты', 500], ['email', 'Почта компании', 200], ['source', 'Источник', 200]];
const BLOCKS = [['check', 'Итоги проверки'], ['analysis', 'Анализ']];
const fixSite = (s) => { s = String(s || '').trim(); return s && !/^https?:\/\//i.test(s) ? 'https://' + s : s; };

export function crmView(root, app) {
  const el = h(`<section class="page crm"><div class="phead"><h1>CRM</h1><span class="mini-box"></span><span class="sp"></span><button data-add>${ico('plus', 18)} Лид</button><button data-find aria-label="Найти 1 компанию">${ico('search', 18)} Найти 1 компанию</button><button class="primary" data-start>${ico('play', 16)} Запустить новые</button><button data-replies>${ico('mail', 18)} Проверить ответы</button><button data-cfg>${ico('gear', 18)} Настройки</button></div><p class="crm-find crm-st" hidden></p><div class="crm-top"></div><div class="crm-board"><p class="hint">Открываю доску…</p></div></section>`); root.append(el); const mini = miniServer($('.mini-box', el), () => app.go('server'));
  let d = null, sig = '', last = 0, timer = null, loading = false, again = false, closed = false, cur = null;
  const lead = (id) => d?.leads.find((x) => x.id === id);
  const addr = () => d?.mail?.address || '';
  const stageTitle = (id) => d?.stages.find((s) => s.id === id)?.title || id;

  // ---- загрузка: не чаще раза в 700 мс, ответ без изменений ничего не перерисовывает
  const load = async () => {
    if (closed) return; if (loading) { again = true; return; } loading = true; last = Date.now();
    try { set(await api('GET', '/crm')); } catch (e) { if (!d) $('.crm-board', el).innerHTML = `<p class="ferr">${esc(e.message)}</p>`; } finally { loading = false; if (again) { again = false; load(); } }
  };
  const kick = () => { if (closed) return; const w = 700 - (Date.now() - last); if (w <= 0) load(); else if (!timer) timer = setTimeout(() => { timer = null; load(); }, w); };
  const set = (nd) => { const s = JSON.stringify(nd); if (s === sig) return; sig = s; d = nd; draw(); sync(); };
  // ответ сервера на правку одной карточки применяем сразу, не дожидаясь обновления
  const patch = (r) => { if (!d || !r?.id) return; d.leads = d.leads.some((x) => x.id === r.id) ? d.leads.map((x) => (x.id === r.id ? r : x)) : [...d.leads, r]; sig = ''; draw(); kick(); };
  const fail = (e) => toast(e.message, 'bad');

  // ---- шапка: пояснение, подсказка по почте, ошибка почты
  const top = () => {
    const m = d.mail || {}, a = addr(), n = d.leads.filter((l) => l.stage === 'new').length;
    $('.crm-top', el).innerHTML = `<p class="hint lead">${a ? `Демо: письма уходят на ваш адрес <b>${esc(a)}</b>, а не компаниям. Ответьте на такое письмо из своей почты — карточка перейдёт в «Ответили».` : 'Демо: письма уходят не компаниям, а на ваш адрес. Положите почту в Сейф кнопкой «Подключить почту».'}</p>${m.why ? `<div class="howbox warn"><p>${esc(m.why)}</p></div>` : ''}${m.lastError && d.leads.some((l) => l.stage === 'wait') ? `<div class="crm-warn"><b>Не получилось с почтой.</b> ${esc(m.lastError)}</div>` : ''}${d.leads.length ? '' : '<div class="howbox"><p><b>Пока ни одной карточки.</b> Нажмите «+ Лид» или скажите своей нейросети: «Добавь в CRM пять настоящих компаний». Потом — «Запустить новые».</p><p class="hint">Карточка идёт слева направо: агенты проверяют компанию, разбирают её и пишут письмо; вы читаете и отправляете; холст ждёт ответ.</p></div>'}`;
    const s = $('[data-start]', el), r = $('[data-replies]', el);
    const F = d.find || {}, fb = $('[data-find]', el), going = F.state === 'run' || F.state === 'ask';
    fb.disabled = going || !d.finder || !!fb.dataset.busy; fb.title = going ? 'Поиск уже идёт' : d.finder ? 'Агент найдёт в интернете одну новую компанию, и она сама пройдёт до «На согласовании»' : 'Выберите агента поиска в «Настройках»: нужен агент с поиском в интернете';
    const fl = $('.crm-find', el); fl.hidden = !(F.state || F.note); fl.className = 'crm-find crm-st ' + ((F.state === 'run' && !F.note) || F.ok ? 'run' : 'warn');
    fl.innerHTML = F.state === 'run' && !F.note ? `<span class="crm-dot"></span>${esc(F.agent || 'Поисковик')} ищет компанию…${F.key ? ' (задача ' + esc(F.key) + ')' : ''}` : F.note ? esc((F.agent ? F.agent + ': ' : '') + F.note) + (F.key && !/задач/.test(F.note) ? ' (' + esc(F.key) + ')' : '') : '';
    s.disabled = !n || !!s.dataset.busy; s.title = n ? `Перенести новые лиды (${n}) на проверку` : 'Новых лидов нет'; s.lastChild.textContent = n ? ` Запустить новые · ${n}` : ' Запустить новые';
    r.disabled = !m.canRead || !!r.dataset.busy; r.title = m.canRead ? 'Заглянуть в почту: нет ли ответов' : m.why || 'Почта не подключена';
  };

  // ---- доска
  const order = (id) => d.leads.filter((l) => l.stage === id).sort((a, b) => { const x = Date.parse(a.movedAt || a.at) || 0, y = Date.parse(b.movedAt || b.at) || 0; return id === 'replied' || id === 'rejected' ? y - x : x - y; });
  const status = (l) => {
    const p = [];
    if (l.busy) p.push('<p class="crm-st run"><span class="crm-dot"></span>агент работает</p>');
    if (l.stage === 'wait') p.push(`<p class="crm-st">отправлено ${esc(when(l.sentAt))}</p>`);
    if (l.stage === 'approve' && !l.note) p.push('<p class="crm-st ask">ждёт вашего решения</p>');
    if (l.stage === 'replied') p.push(`<p class="crm-st run">ответили ${esc(when(l.replyAt))}</p>`);
    if (l.note && !(l.busy && /работает/.test(l.note))) p.push(`<p class="crm-st warn">${esc(l.note)}</p>`);
    return p.join('');
  };
  const card = (l) => { const sub = [l.city, l.source].filter(Boolean).join(' · '); return `<div class="crm-card${l.busy ? ' busy' : ''}" role="button" tabindex="0" data-lead="${esc(String(l.id))}"><b>${esc(l.company)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}<span class="crm-tag">${esc(l.tag)}</span>${status(l)}</div>`; };
  const col = (s) => {
    const L = order(s.id), a = s.agent;
    const sub = s.kind === 'agent' ? (a ? `<span class="crm-who"><span class="dot s-${esc(a.state || 'idle')}"></span>${esc(a.name)}</span>` : '<button class="link-btn crm-noag" data-cfg>нет агента</button>')
      : s.kind === 'canvas' && d.mail?.checkedAt ? `<span class="crm-who">${esc(SUB[s.id] || 'холст')} · проверено ${esc(ago(d.mail.checkedAt))}</span>` : `<span class="crm-who">${esc(SUB[s.id] || (s.kind === 'canvas' ? 'делает холст' : 'делает человек'))}</span>`;
    return `<section class="crm-col k-${esc(s.kind)}" data-stage="${esc(s.id)}"><header><div class="crm-ct"><b>${esc(s.title)}</b><span class="crm-n">${L.length}</span></div><div class="crm-cs">${sub}</div></header><div class="crm-list" data-s="${esc(s.id)}">${L.map(card).join('') || '<p class="crm-empty">пусто</p>'}</div></section>`;
  };
  const draw = () => {
    top(); const box = $('.crm-board', el), keep = {}, sl = box.scrollLeft; $$('.crm-list', box).forEach((x) => { keep[x.dataset.s] = x.scrollTop; });
    box.innerHTML = d.stages.map(col).join(''); $$('.crm-list', box).forEach((x) => { x.scrollTop = keep[x.dataset.s] || 0; }); box.scrollLeft = sl;
  };
  $('.crm-board', el).addEventListener('click', (e) => { if (e.target.closest('[data-cfg]')) return settings(); const c = e.target.closest('[data-lead]'); if (c) openLead(Number(c.dataset.lead)); });
  $('.crm-board', el).addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== ' ') return; const c = e.target.closest('[data-lead]'); if (c) { e.preventDefault(); openLead(Number(c.dataset.lead)); } });

  // ---- окно карточки
  const openLead = (id) => {
    if (!lead(id)) return; cur?.m.close();
    const m = modal('Карточка ' + lead(id).tag, '<div></div>', { wide: true, onClose: () => { if (cur?.m === m) cur = null; } }); cur = { id, m, edit: false, sig: '', stage: '' }; paint();
  };
  const paint = () => { if (!cur) return; const l = lead(cur.id); if (!l) { cur.m.close(); return; } if (l.stage !== 'approve') cur.draft = null; // ушла из «На согласовании» (другая вкладка) — черновик устарел
    cur.sig = JSON.stringify(l); cur.stage = l.stage; $('.mb', cur.m.el).replaceChildren(leadBody(l)); };
  // данные обновились: открытую карточку перерисовываем, если человек её сейчас не правит
  const sync = () => {
    if (!cur) return; const l = lead(cur.id); if (!l) { cur.m.close(); toast('Эту карточку убрали'); return; }
    if (cur.edit || JSON.stringify(l) === cur.sig || (l.stage === 'approve' && cur.stage === 'approve')) return; paint();
  };
  // Черновик письма (cur.draft) — то, что ученик набрал до «Изменить»: показываем его, а копию с сервера не трогаем
  const leadBody = (l0) => {
    const l = cur.draft ? { ...l0, ...cur.draft } : l0;
    const ed = cur.edit, appr = l.stage === 'approve', wr = ed || appr, m = d.mail || {}, a = addr();
    const fld = ([k, t, max]) => ed ? (k === 'contacts' ? `<label class="wide">${t}<textarea name="${k}" rows="2" maxlength="${max}">${esc(l[k])}</textarea></label>` : `<label>${t}<input name="${k}" maxlength="${max}" value="${esc(l[k])}" ${k === 'company' ? 'required' : ''}></label>`)
      : `<div class="crm-f${k === 'contacts' ? ' wide' : ''}"><small>${t}</small><p>${l[k] ? esc(l[k]) : '<span class="hint">не указано</span>'}</p></div>`;
    const blk = ([k, t]) => ed && l[k] ? `<label>${t}<textarea name="${k}" rows="6" maxlength="8000">${esc(l[k])}</textarea></label>` : !ed && l[k] ? `<section class="crm-sec"><h3>${t}</h3><div class="crm-txt">${esc(l[k])}</div></section>` : '';
    const letter = appr || (ed && (l.subject || l.letter))
      ? `<section class="crm-sec"><h3>Письмо</h3>${appr ? `<p class="hint">Прочитайте, поправьте как хотите и нажмите «Отправить». Демо: письмо уйдёт на ваш адрес${a ? ' <b>' + esc(a) + '</b>' : ''}, не компании.</p>` : ''}<label>Тема<input name="subject" maxlength="200" value="${esc(l.subject)}"></label><label>Текст письма<textarea name="letter" rows="12" maxlength="8000">${esc(l.letter)}</textarea></label>${appr && !m.canSend ? `<p class="hint">Отправка пока недоступна. ${esc(m.why || '')}</p>` : ''}</section>`
      : l.subject || l.letter ? `<section class="crm-sec"><h3>Письмо</h3>${l.subject ? `<p><b>Тема:</b> ${esc(l.subject)}</p>` : ''}${l.letter ? `<div class="crm-txt">${esc(l.letter)}</div>` : ''}</section>` : '';
    const reply = ed && l.reply ? `<label>Ответ клиента<textarea name="reply" rows="6" maxlength="8000">${esc(l.reply)}</textarea></label>` : !ed && l.reply ? `<section class="crm-sec"><h3>Ответ клиента <small>${esc(when(l.replyAt))}</small></h3><div class="crm-txt">${esc(l.reply)}</div></section>` : '';
    const sent = l.sentAt ? `<p class="hint">Демо-письмо отправлено ${esc(when(l.sentAt))}${l.sentTo ? ' на ' + esc(l.sentTo) : ''}.</p>` : '';
    const retry = AGENT_STAGES.includes(l.stage) && (l.busy ? !!l.stuck : !!l.note); // stuck: задача ждёт человека или выключенного агента — сервер решает
    const acts = `<div class="crm-act"><button type="button" class="danger ghost" data-del>Удалить</button><select data-mv aria-label="Перенести в…"><option value="">Перенести в…</option>${d.stages.filter((s) => s.id !== l.stage).map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join('')}</select>${retry ? '<button type="button" data-retry>Повторить</button>' : ''}<span class="sp"></span>${ed ? '<button type="button" data-cancel>Отмена</button><button type="submit" class="primary">Сохранить</button>' : `<button type="button" data-edit>Изменить</button>${appr ? `<button type="submit">Сохранить</button><button type="button" class="primary" data-send ${m.canSend ? '' : 'disabled'} title="${esc(m.canSend ? '' : m.why || 'Почта не готова')}">${ico('send', 16)} Отправить</button>` : ''}`}</div>`;
    const head = `<div class="crm-head"><span class="crm-tag">${esc(l.tag)}</span><span class="pill s-idle"><span class="dot"></span>${esc(stageTitle(l.stage))}</span>${l.busy ? '<span class="crm-st run"><span class="crm-dot"></span>агент работает</span>' : ''}${l.note ? `<span class="crm-st warn">${esc(l.note)}</span>` : ''}</div>`;
    const el2 = h(`<${wr ? 'form' : 'div'} class="crm-lead">${head}<div class="crm-fs">${FIELDS.map(fld).join('')}</div>${BLOCKS.map(blk).join('')}${letter}${reply}${sent}<p class="hint">Добавлена ${esc(when(l.at))}${l.by ? ' · ' + esc(l.by) : ''}</p>${acts}</${wr ? 'form' : 'div'}>`);
    if (wr) form(el2, async (v) => { patch(await api('PUT', '/crm/leads/' + l.id, ed ? { ...v, site: fixSite(v.site) } : v)); cur.edit = false; cur.draft = null; toast('Сохранено'); paint(); });
    const on = (s, fn) => { const b = $(s, el2); if (b) b.onclick = fn; };
    on('[data-edit]', () => { if (appr) { const v = Object.fromEntries(new FormData(el2)); cur.draft = { subject: String(v.subject ?? l.subject ?? ''), letter: String(v.letter ?? l.letter ?? '') }; } cur.edit = true; paint(); }); on('[data-cancel]', () => { cur.edit = false; paint(); });
    on('[data-send]', () => send(l, wr ? el2 : null));
    on('[data-retry]', async () => { try { patch(await api('POST', `/crm/leads/${l.id}/retry`, {})); toast('Агент возьмётся за карточку снова'); paint(); } catch (e) { fail(e); } });
    on('[data-del]', async () => { if (!(await ask('Удалить карточку?', `«${l.company}» (${l.tag}) пропадёт без возврата.`, 'Удалить'))) return; try { await api('DELETE', '/crm/leads/' + l.id); d.leads = d.leads.filter((x) => x.id !== l.id); sig = ''; draw(); cur?.m.close(); toast('Карточка удалена'); kick(); } catch (e) { fail(e); } });
    const mv = $('[data-mv]', el2); mv.onchange = async () => { const to = mv.value; if (!to) return; mv.disabled = true; try { patch(await api('POST', `/crm/leads/${l.id}/move`, { stage: to })); cur.edit = false; cur.draft = null; toast('Перенесено: «' + stageTitle(to) + '»'); paint(); } catch (e) { mv.value = ''; mv.disabled = false; fail(e); } };
    return el2;
  };
  // Отправка: сначала сохраняем правки письма, потом подтверждение и отправка. Письмо уходит на адрес ученика, не компании.
  const send = async (l, f) => {
    const m = d.mail || {}, a = addr();
    if (!m.canSend) return toast(m.why || 'Отправка пока недоступна', 'bad');
    if (!a) return toast('Положите почту в Сейф кнопкой «Подключить почту»: холст не знает её адрес', 'bad');
    const v = f ? Object.fromEntries(new FormData(f)) : {}, subject = String(v.subject ?? l.subject ?? ''), text = String(v.letter ?? l.letter ?? '');
    if (!subject.trim() || !text.trim()) return toast('Заполните тему и текст письма', 'bad');
    if (!(await ask('Отправить письмо?', `Демо: письмо уйдёт на ваш адрес ${a}, не компании «${l.company}».`, 'Отправить', 'primary'))) return;
    const b = f ? $('[data-send]', f) : null; if (b?.disabled) return; if (b) b.disabled = true;
    try {
      const s0 = lead(l.id) || l; // сверяем с копией сервера, а не с черновиком: иначе ушло бы письмо агента, а не ваше
      if (subject !== (s0.subject || '') || text !== (s0.letter || '')) await api('PUT', '/crm/leads/' + l.id, { subject, letter: text });
      patch(await api('POST', `/crm/leads/${l.id}/send`, {})); cur?.m.close(); toast('Письмо отправлено на ' + a + '. Карточка ждёт ответа');
    } catch (e) { fail(e); load(); } finally { if (b?.isConnected) b.disabled = false; }
  };

  // ---- «+ Лид»
  const addLead = () => {
    const f = h(`<form><label>Компания <small>обязательно</small><input name="company" maxlength="120" required autocomplete="off" placeholder="Название компании"></label><div class="two"><label>Сайт<input name="site" maxlength="200" autocomplete="off" placeholder="example.ru"></label><label>Город<input name="city" maxlength="80" autocomplete="off" placeholder="Москва"></label></div><label>Контакты <small>кто, телефон, должность</small><textarea name="contacts" rows="2" maxlength="500"></textarea></label><div class="two"><label>Почта компании<input name="email" maxlength="200" autocomplete="off" placeholder="info@example.ru"></label><label>Откуда взяли<input name="source" maxlength="200" autocomplete="off" placeholder="например, 2ГИС"></label></div><p class="hint">Поля можно оставить пустыми — агенты разберутся по названию. Письмо в демо-режиме всё равно уйдёт вам.</p><div class="row end"><button type="submit" class="primary">Добавить</button></div></form>`), m = modal('Новый лид', f, { wide: true });
    form(f, async (v) => { patch(await api('POST', '/crm/leads', { ...v, site: fixSite(v.site) })); m.close(); toast('Лид в колонке «' + stageTitle('new') + '»'); });
  };

  // ---- «Настройки»
  const settings = () => {
    if (!d) return; const S = d.settings || {}, C = app.canvas, A = (C.agents || []).filter((a) => !C.item(a.id)?.draft);
    const M = A.flatMap((a) => (C.item(a.id)?.node?.connections || []).filter((c) => c.auth === 'smtp').map((c) => ({ agentId: a.id, service: c.service || '', label: `${a.name} · ${c.service || 'почта'}` })));
    let mi = S.mail ? M.findIndex((x) => x.agentId === S.mail.agentId && x.service === (S.mail.service || '')) : -1; if (S.mail && mi < 0) mi = M.findIndex((x) => x.agentId === S.mail.agentId);
    const pick = (k, t, hint) => `<label>${t}${hint ? ` <small>${hint}</small>` : ''}<select name="ag_${k}"><option value="">— нет —</option>${A.map((a) => `<option value="${esc(a.id)}" ${S.agents?.[k] === a.id ? 'selected' : ''}>${esc(a.name)}${a.title ? ' · ' + esc(a.title) : ''}${a.state === 'off' ? ' (выключен)' : ''}</option>`).join('')}</select></label>`;
    const f = h(`<form><p class="hint">Каждой «рабочей» колонке нужен свой агент: холст сам ставит ему задачу, когда карточка приходит в колонку. ${A.length ? '' : 'На холсте пока нет настоящих агентов — попросите нейросеть построить их.'}</p>${pick('check', stageTitle('check'), 'проверяет, что это не подделка')}${pick('analysis', stageTitle('analysis'), 'разбирает компанию')}${pick('letter', stageTitle('letter'), 'пишет первое письмо')}<label>Поиск компаний — агент <small>кнопка «Найти 1 компанию»; нужен поиск в интернете</small><select name="finder"><option value="">автоматически${d.finder && !S.finder ? ' (' + esc(d.finder.name) + ')' : ''}</option>${A.map((a) => `<option value="${esc(a.id)}" ${S.finder === a.id ? 'selected' : ''}>${esc(a.name)}${a.title ? ' · ' + esc(a.title) : ''}${a.search ? '' : ' (без поиска)'}${a.state === 'off' ? ' (выключен)' : ''}</option>`).join('')}</select></label><label>Почта для писем и ответов <small>чьё подключение отправляет и читает</small><select name="mail"><option value="">автоматически</option>${S.mail && mi < 0 ? '<option value="keep" selected>как сейчас выбрано</option>' : ''}${M.map((x, i) => `<option value="${i}" ${i === mi ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label><p class="hint">${d.mail?.address ? `Демо-письма приходят на вашу почту: <b>${esc(d.mail.address)}</b>.` : 'Адрес почты пока неизвестен: положите почту в Сейф кнопкой «Подключить почту».'} Компаниям в демо-режиме ничего не уходит.</p><div class="row end"><button type="submit" class="primary">Сохранить</button></div></form>`), m = modal('Настройки CRM', f, { wide: true });
    form(f, async (v) => {
      const body = { agents: { check: v.ag_check || null, analysis: v.ag_analysis || null, letter: v.ag_letter || null }, finder: v.finder || null };
      if (v.mail !== 'keep') body.mail = v.mail === '' ? null : { agentId: M[Number(v.mail)].agentId, service: M[Number(v.mail)].service };
      set(await api('PUT', '/crm/settings', body)); m.close(); toast('Настройки сохранены');
    });
  };

  // ---- кнопки шапки
  const run = (b, fn) => async () => { b.disabled = true; b.dataset.busy = '1'; try { await fn(); } catch (e) { fail(e); } finally { delete b.dataset.busy; b.disabled = false; if (d) top(); } };
  $('[data-add]', el).onclick = addLead; $('[data-cfg]', el).onclick = settings;
  const bf = $('[data-find]', el); bf.onclick = run(bf, async () => { const r = await api('POST', '/crm/find', {}); if (d) d.find = r; toast('Агент ищет компанию'); load(); }); // d.find сразу: кнопка не мигнёт доступной до загрузки
  const bs = $('[data-start]', el), br = $('[data-replies]', el);
  bs.onclick = run(bs, async () => { const r = await api('POST', '/crm/start', {}); toast(r.moved ? `Запущено лидов: ${r.moved}` : 'Новых лидов нет'); load(); });
  br.onclick = run(br, async () => { const r = await api('POST', '/crm/replies', {}); toast(r.found ? `Новых ответов: ${r.found}` : 'Новых ответов пока нет'); load(); });
  load(); const poll = setInterval(() => { if (!document.hidden) kick(); }, 6000);
  return { update: kick, close: () => { closed = true; clearInterval(poll); clearTimeout(timer); cur?.m.close(); mini.close(); } };
}
