// Раздел «Телеграм»: бот из сейфа → один агент → одна группа. Холст замечает новые сообщения группы и ставит агенту задачу;
// читает, отвечает и подтверждает прочитанное сам агент. Три шага сверху вниз, следующий открывается после предыдущего.
import { $, $$, h, esc, ico, api, toast, ask, when } from '/ui.js';
export function telegramView(root, app) {
  const el = h(`<section class="page"><h1>Телеграм</h1><p class="hint lead">Бот принимает сообщения из одной группы и передаёт их одному агенту. Например, сотрудники кидают в группу счета, а Люся вносит их в 1С и отвечает там же. Читает группу и отвечает в ней только этот агент.</p><div class="tg"><p class="hint">Смотрю…</p></div></section>`); root.append(el);
  let v = null, found = null, editing = false, timer;
  // Шаг — карточка: номер и состояние сверху, текст, кнопки внизу за чертой. ok — сделан, todo — делать сейчас, wait — ждёт предыдущего.
  const step = (n, title, st, body, acts = '') => `<article class="step ${st}"><header><span class="num">${st === 'ok' ? ico('check', 15) : n}</span><b>${title}</b><span class="sp"></span>${st === 'ok' ? '<span class="pill s-run"><span class="dot"></span>готово</span>' : st === 'todo' ? '<span class="pill s-ask"><span class="dot"></span>сделать</span>' : ''}</header><div class="sbody">${body}</div>${acts ? `<footer>${acts}</footer>` : ''}</article>`;
  const draw = () => {
    const box = $('.tg', el), keys = v.keys.filter((k) => /tele|tg|bot/i.test(k.key + ' ' + k.name)), other = v.keys.filter((k) => !keys.includes(k)), on1 = v.connected && !editing;
    const s1 = on1
      ? step(1, 'Бот и агент', 'ok', `<p>Бот <b>@${esc(v.bot || '')}</b> подключён к агенту «${esc(v.agentName || '?')}». Агент читает сообщения и файлы и отвечает в группе.</p>`, '<button class="danger ghost" data-off>Отключить бота</button><button data-re>Сменить бота или агента</button>')
      : step(1, 'Бот и агент', 'todo', `<p>Создайте бота у <b>@BotFather</b> в Телеграме (/newbot), его токен положите в <a href="#keys" data-keys>Сейф</a> — в чат не пишите. Затем выберите ключ и агента.</p>
        <form class="two" id="tg-connect" data-c><label>Ключ бота из сейфа<select name="key" required>${keys.concat(other).map((k) => `<option value="${esc(k.key)}">${esc(k.name)} · ${esc(k.key)}</option>`).join('') || '<option value="">сейф пуст</option>'}</select></label><label>Какой агент принимает<select name="agentId" required><option value="">— выберите агента —</option>${v.agents.map((a) => `<option value="${esc(a.id)}" ${a.id === v.agentId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></form>`,
      `${editing ? '<button type="button" data-cancel>Отмена</button>' : ''}<button class="primary" type="submit" form="tg-connect">${ico('send', 16)} Подключить</button>`);
    const s2 = !on1 ? step(2, 'Группа', 'wait', '<p class="hint">Сначала шаг 1.</p>') : v.chatId && !found
      ? step(2, 'Группа', 'ok', `<p>Группа «<b>${esc(v.chatTitle)}</b>». Сообщения из других чатов агент не разбирает.</p>`, '<button data-find>Выбрать другую</button>')
      : step(2, 'Группа', 'todo', `<p>Добавьте бота <b>@${esc(v.bot || '')}</b> в группу <b>администратором</b> (иначе он не видит обычные сообщения) и напишите там что-нибудь. Потом нажмите «Найти группы».</p>${found ? (found.length ? `<ul class="pick">${found.map((c) => `<li><button data-chat="${esc(String(c.id))}" data-title="${esc(c.title)}">${esc(c.title)}</button><small>${c.n} сообщ. · ${esc(when(new Date(c.date * 1000).toISOString()))}</small></li>`).join('')}</ul>` : '<p class="ferr">Бот пока не видел ни одной группы. Проверьте, что он администратор, и напишите в группу ещё раз.</p>') : ''}`, `${found && v.chatId ? '<button type="button" data-nofind>Отмена</button>' : ''}<button class="primary" data-find>Найти группы</button>`);
    const s3 = !on1 || !v.chatId ? step(3, 'Приём сообщений', 'wait', '<p class="hint">Сначала шаги 1 и 2.</p>')
      : step(3, 'Приём сообщений', v.on ? 'ok' : 'todo', `<p>${v.on ? 'Приём включён: новые сообщения группы холст передаёт агенту задачей (проверка раз в 20 секунд, пока агент не занят).' : 'Приём выключен: сообщения копятся в Телеграме до суток, агент их не получает.'}</p>${v.lastKey ? `<p class="hint">Последняя задача из группы: ${esc(v.lastKey)} · ${esc(when(v.lastAt))}</p>` : ''}${v.note ? `<p class="ferr">Последняя проверка: ${esc(v.note)}</p>` : ''}`, `<button class="${v.on ? '' : 'primary'}" data-on="${v.on ? 0 : 1}">${v.on ? 'Выключить приём' : 'Включить приём'}</button>`);
    box.innerHTML = s1 + s2 + s3;
    const c = $('[data-c]', box); if (c) c.onsubmit = (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(c)); act(() => api('POST', '/telegram/connect', d), 'Бот подключён'); };
    const k = $('[data-keys]', box); if (k) k.onclick = (e) => { e.preventDefault(); app.go('keys'); };
    const re = $('[data-re]', box); if (re) re.onclick = () => { editing = true; draw(); };
    const cn = $('[data-cancel]', box); if (cn) cn.onclick = () => { editing = false; draw(); };
    const nf = $('[data-nofind]', box); if (nf) nf.onclick = () => { found = null; draw(); };
    const off = $('[data-off]', box); if (off) off.onclick = async () => { if (await ask('Отключить бота?', 'Агент перестанет получать сообщения из группы и отвечать в ней. Ключ останется в сейфе.', 'Отключить')) act(() => api('POST', '/telegram/disconnect', {}), 'Бот отключён'); };
    $$('[data-find]', box).forEach((b) => { b.onclick = async () => { b.disabled = true; try { found = (await api('POST', '/telegram/chats', {})).items; draw(); } catch (e) { toast(e.message, 'bad'); b.disabled = false; } }; });
    $$('[data-chat]', box).forEach((b) => { b.onclick = () => { found = null; act(() => api('POST', '/telegram/chat', { chatId: b.dataset.chat, title: b.dataset.title }), 'Группа выбрана'); }; });
    const on = $('[data-on]', box); if (on) on.onclick = () => act(() => api('POST', '/telegram/' + (on.dataset.on === '1' ? 'on' : 'off'), {}), on.dataset.on === '1' ? 'Приём включён' : 'Приём выключен');
  };
  const act = async (fn, ok) => { try { await fn(); editing = false; toast(ok); await load(); } catch (e) { toast(e.message, 'bad'); } };
  const load = async () => { try { v = await api('GET', '/telegram'); if (!found) draw(); } catch (e) { $('.tg', el).innerHTML = `<p class="ferr">${esc(e.message)}</p>`; } };
  // Пока вы выбираете (список групп, смена бота) — не перерисовываем, иначе выбор сбросится
  load(); timer = setInterval(() => { if (!found && !editing && !el.querySelector('form:focus-within')) load(); }, 10000);
  return { close: () => clearInterval(timer) };
}
