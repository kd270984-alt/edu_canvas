// Сейф: формы по сервисам. Ученик вставляет то, что дал сервис, — холст сам раскладывает это на ключ и адрес и сразу
// проверяет у сервиса. Не прошло — форма остаётся заполненной, рядом причина и что сделать; можно положить без проверки.
import { $, h, esc, ico, api, toast, modal } from '/ui.js';

const HOW = {
  google: ['<a href="https://console.cloud.google.com/" target="_blank" rel="noopener">console.cloud.google.com</a> → новый проект → включить <b>Google Sheets API</b>.', 'Создать служебный аккаунт (Service account), например ai-agents → вкладка <b>Keys / Ключи</b> → <b>Add key</b> → <b>Create new key</b> → <b>JSON</b> → <b>Create</b>: файл скачается.', 'Создать Google Таблицу → <b>Настройки доступа</b> → вписать почту служебного аккаунта (…@….iam.gserviceaccount.com) → <b>Редактор</b> → <b>Отправить</b>. Почту холст покажет ниже, когда выберете файл.'],
  amo: ['В amoCRM: левое меню <b>amoМаркет</b> → справа вверху <b>⋯</b> → <b>Создать интеграцию</b> → <b>Внешняя интеграция</b> → <b>+ Создать</b>.', '«Ссылка для перенаправления» — https://makeapp.company, галочка «Предоставить доступ: Все», название «Агенты» → <b>Сохранить</b>.', 'В карточке интеграции → <b>Ключи и доступы</b> → <b>Долгосрочный токен</b> на срок не меньше 15 дней → скопировать.'],
  bitrix: ['В Битрикс24 включите пробный период: вебхуки работают в нём.', '<b>Разработчикам</b> → <b>Другое</b> (или «Интеграции») → <b>Входящий вебхук</b> → права <b>CRM</b> → <b>Сохранить</b>.', 'Скопируйте «Вебхук для вызова rest api» целиком — вида https://company.bitrix24.ru/rest/1/abc123…/'],
  onec: ['В 1С: <b>Администрирование</b> → <b>Синхронизация данных</b> → <b>Настройки стандартного интерфейса OData</b>.', 'Отдельный пользователь для агентов, <b>Загрузить метаданные</b>, отметить справочники и документы.', 'Адрес — вставьте адрес базы из браузера как есть (хоть с /ru/ на конце), холст сам допишет нужное. Можно и готовый: https://msk1.1cfresh.com/a/sbm/НОМЕР/odata/standard.odata'],
  mail: ['Нужен пароль приложения, не обычный пароль почты.', '<b>Яндекс</b> — <a href="https://id.yandex.ru/security" target="_blank" rel="noopener">id.yandex.ru/security</a> → «Пароли приложений» → «Почта» → имя «Агенты». В Яндекс Почте: «Настройки» → «Почтовые программы» → включить IMAP и «Пароли приложений». Новый пароль Яндекс включает не сразу, иногда через 2–3 часа.', '<b>Mail.ru</b> — «Настройки» → «Безопасность» → «Пароли для внешних приложений» → «Создать» с доступом «Полный доступ к Почте» (чтение и отправка): CRM читает ответы, пароль «только отправка» не подойдёт. <b>Gmail</b> — двухэтапная аутентификация, потом <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a> → «Создать».'],
};
const LOST = {
  google: ['Старый файл Google второй раз не отдаёт, но новый делается за минуту:', 'Откройте <a href="https://console.cloud.google.com/iam-admin/serviceaccounts" target="_blank" rel="noopener">console.cloud.google.com/iam-admin/serviceaccounts</a> и наверху выберите свой проект.', 'Нажмите на аккаунт <code>ai-agents@…</code>.', 'Вкладка <b>Keys / Ключи</b> → <b>Add key</b> → <b>Create new key</b> → <b>JSON</b> → <b>Create</b>.', 'Файл скачается в «Загрузки» — выберите его здесь кнопкой «Выбрать файл».', 'Таблицу заново открывать не нужно: почта аккаунта та же, доступ сохранился. Старый ключ на вкладке Keys можно удалить.'],
  amo: ['Токен можно скопировать заново: <span data-amolost>amoCRM → amoМаркет → «Установленные»</span> → ваша интеграция «Агенты» → <b>Ключи и доступы</b> → долгосрочный токен.'],
  bitrix: ['Ссылка видна в Битрикс24: <b>Разработчикам</b> → <b>Интеграции</b> (или «Другое») → <b>Входящий вебхук</b> → ваш вебхук в списке → «Вебхук для вызова rest api».'],
  onec: ['Логин и пароль пользователя OData задаёт администратор 1С: <b>Администрирование</b> → <b>Синхронизация данных</b> → <b>Настройки стандартного интерфейса OData</b>. Пароль можно задать новый.'],
  mail: ['Пароль приложения показывается один раз. Потеряли — удалите старый там же, где создавали, и создайте новый.'],
};
export const KINDS = [
  { id: 'google', title: 'Google Таблицы', icon: 'chart', sub: 'файл служебного аккаунта и ссылка на таблицу' },
  { id: 'amo', title: 'amoCRM', icon: 'people', sub: 'адрес аккаунта и долгосрочный токен' },
  { id: 'bitrix', title: 'Битрикс24', icon: 'people', sub: 'ссылка входящего вебхука' },
  { id: 'onec', title: '1С', icon: 'doc', sub: 'адрес OData, логин и пароль' },
  { id: 'mail', title: 'Почта', icon: 'mail', sub: 'адрес и пароль приложения' },
  { id: 'other', title: 'Другой сервис', icon: 'lock', sub: 'любой ключ или токен' },
];
// Свои формы Сейфа из папки доработок (холст отдаёт их в /api/custom)
let CUSTOM = [];
export const setCustomKeys = (list) => { CUSTOM = Array.isArray(list) ? list : []; };
const customOf = (id) => CUSTOM.find((k) => k.id === id) || null;
// Простой текст из файла формы: всё экранируем, потом **жирный** и https://… становятся разметкой
export const rich = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/https:\/\/[^\s<"']+[^\s<"'.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
const steps = (L) => { const lead = /:$/.test(L[0]) ? L[0] : ''; return `${lead ? `<p class="klead">${lead}</p>` : ''}<ol class="ksteps">${L.slice(lead ? 1 : 0).map((x) => `<li>${x}</li>`).join('')}</ol>`; };
const box = (title, L, open = false) => `<details class="khelp"${open ? ' open' : ''}><summary>${title}</summary>${steps(L)}</details>`;
const what = '<label>Для чего <small>необязательно — это прочтёт нейросеть</small><input name="description" maxlength="400" placeholder="что агентам можно делать с этим сервисом"></label>';

function customFields(C, rotate) {
  const lab = (x, d) => esc(x?.label || d), ph = (x) => esc(x?.placeholder || '');
  const site = C.site ? `<label>${lab(C.site, 'Адрес вашего аккаунта')}<input name="site" required autocomplete="off" placeholder="${ph(C.site)}" value="${esc(rotate?.info || '')}"></label>` : '';
  const val = C.auth === 'basic' ? `<label>${lab(C.login, 'Логин')}<input name="login" autocomplete="off" required placeholder="${ph(C.login)}"></label><label>${lab(C.password, 'Пароль')}<input name="password" type="password" autocomplete="off" required placeholder="${ph(C.password)}"></label>` : `<label>${lab(C.token, 'Ключ')}<input name="token" type="password" autocomplete="off" required placeholder="${ph(C.token)}"></label>`;
  return `${site}${val}${what}`;
}
function fields(kind) {
  const C = customOf(kind); if (C) return customFields(C, null);
  if (kind === 'google') return `<label>Файл служебного аккаунта <small>JSON из Google Cloud</small><input type="file" name="file" accept=".json,application/json"></label><details class="khelp"><summary>или вставьте текст файла</summary><textarea name="json" rows="4" spellcheck="false" placeholder='{ "type": "service_account", … }'></textarea></details><div class="howbox" data-sa hidden></div><label>Ссылка на таблицу<input name="link" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…"></label>${what}`;
  if (kind === 'amo') return `<label>Адрес amoCRM<input name="portal" required placeholder="https://company.amocrm.ru"></label><label>Долгосрочный токен<input name="token" type="password" autocomplete="off" required placeholder="eyJ…"></label>${what}`;
  if (kind === 'bitrix') return `<label>Ссылка входящего вебхука <small>целиком</small><input name="webhook" type="password" autocomplete="off" required placeholder="https://company.bitrix24.ru/rest/1/abc123…/"></label>${what}`;
  if (kind === 'onec') return `<label>Адрес OData<input name="url" required placeholder="https://…/odata/standard.odata"></label><label>Логин пользователя OData<input name="login" autocomplete="off" required></label><label>Пароль<input name="password" type="password" autocomplete="off" required></label>${what}`;
  if (kind === 'mail') return `<label>Адрес почты<input name="email" type="email" autocomplete="off" required placeholder="ivan@yandex.ru"></label><label>Пароль приложения <small>не обычный пароль почты</small><input name="password" type="password" autocomplete="off" required placeholder="abcdefghijklmnop"></label>`;
  return `<label>Название сервиса<input name="name" maxlength="120" required placeholder="Название сервиса"></label><label>Имя для нейросети <small>латиница, без пробелов</small><input name="key" maxlength="120" pattern="[a-zA-Z0-9_.\\-]{2,120}" placeholder="например crm"></label><label>Сам ключ<input name="value" type="password" autocomplete="off" required placeholder="Вставьте ключ или токен"></label><label>Ссылка на сервис <small>необязательно — для кнопки «Открыть»</small><input name="link" type="url" placeholder="https://…"></label>${what}`;
}

// Открыть форму сервиса. rotate — заменить ключ того же сервиса; pre — имя и ключ, которые ждёт агент.
export function keyForm(kind, { rotate = null, pre = {}, done = () => {} } = {}) {
  // Форма, которой больше нет (файл убрали), — как «Другой сервис»
  if (!KINDS.some((k) => k.id === kind) && !customOf(kind)) kind = 'other';
  const C = customOf(kind), K = KINDS.find((k) => k.id === kind) || (C ? { title: C.title } : KINDS[5]), hw = C ? (C.how || []).map(rich) : HOW[kind], ls = C ? (C.lost || []).map(rich) : LOST[kind];
  const f = h(`<form class="kform">${rotate && kind === 'other' ? `<label>Новый ключ для «${esc(rotate.name)}»<input name="value" type="password" autocomplete="off" required></label>` : C ? customFields(C, rotate) : fields(kind)}${hw?.length ? box('Где взять', hw) : ''}${ls?.length ? box('Если потеряли', ls) : ''}<div class="howbox warn" data-bad hidden></div><p class="hint">Холст сразу проверит ключ у сервиса. После сохранения ключ не покажется больше никогда — ни вам, ни нейросети.</p><div class="row end"><button type="button" class="ghost" data-force hidden>Положить без проверки</button><button class="primary" type="submit">${ico('lock', 16)} ${rotate ? 'Проверить и заменить' : 'Проверить и положить'}</button></div><p class="ferr" role="alert"></p></form>`);
  const m = modal(rotate ? `Заменить ключ «${rotate.name}»` : K.title, f, { wide: true });
  if (pre.name) { const n = $('[name=name]', f); if (n) n.value = pre.name; } if (pre.key) { const k = $('[name=key]', f); if (k) k.value = pre.key; }
  const err = $('.ferr', f), bad = $('[data-bad]', f), force = $('[data-force]', f), sub = $('[type=submit]', f);
  f.addEventListener('input', () => { err.textContent = ''; });
  // Google: файл читаем здесь же, в браузере, и показываем почту аккаунта — её нужно вписать в таблицу редактором
  const file = $('[name=file]', f), json = $('[name=json]', f), sa = $('[data-sa]', f);
  const showSa = () => { let e = ''; try { e = JSON.parse(json.value).client_email || ''; } catch { /* ещё не файл */ }
    sa.hidden = !e; if (e) { sa.innerHTML = `<p>Почта служебного аккаунта: <code>${esc(e)}</code> <button type="button" class="sm" data-copy>Скопировать</button></p><p>Откройте таблицу → <b>Настройки доступа</b> → вставьте этот адрес → <b>Редактор</b> → <b>Отправить</b>.</p>`; $('[data-copy]', sa).onclick = async () => { try { await navigator.clipboard.writeText(e); toast('Почта скопирована'); } catch { toast('Не вышло — выделите адрес и скопируйте сами', 'bad'); } }; } };
  if (file) file.onchange = async () => { const x = file.files?.[0]; if (!x) return; if (x.size > 20000) { err.textContent = 'Это не тот файл: файл ключа Google весит пару килобайт'; return; } json.value = await x.text(); showSa(); };
  if (json) json.addEventListener('input', showSa);
  const portal = $('[name=portal]', f), lost = $('[data-amolost]', f);
  if (portal && lost) portal.addEventListener('input', () => { const v = portal.value.trim().replace(/^https?:\/\//, '').split('/')[0]; const host = /^[a-z0-9-]+$/i.test(v) ? v + '.amocrm.ru' : /\.(amocrm\.(ru|com)|kommo\.com)$/i.test(v) ? v : ''; lost.innerHTML = host ? `<a href="https://${esc(host)}/amo-market#category-installed" target="_blank" rel="noopener">https://${esc(host)}/amo-market#category-installed</a>` : 'amoCRM → amoМаркет → «Установленные»'; });
  const send = async (yes) => {
    const d = Object.fromEntries([...new FormData(f)].filter(([k, v]) => k !== 'file' && typeof v === 'string')); d.kind = kind; if (yes) d.force = true; if (pre.key && kind !== 'other') d.key = pre.key;
    sub.disabled = force.disabled = true; err.textContent = '';
    try {
      const r = await api('POST', rotate ? `/keys/${rotate.id}/rotate` : '/keys', d); m.close();
      toast(r.check?.ok ? `Ключ проверен: ${r.check.text}` : r.check?.ok === false ? 'Ключ в сейфе без проверки' : 'Ключ в сейфе', r.check?.ok === false ? 'bad' : ''); done(r);
    } catch (e) { if (e.status === 422) { bad.hidden = false; bad.innerHTML = `<b>Проверка не прошла</b><p>${esc(e.message)}</p>`; force.hidden = false; sub.lastChild.textContent = ' Проверить ещё раз'; } else err.textContent = e.message; }
    finally { sub.disabled = force.disabled = false; }
  };
  f.addEventListener('submit', (e) => { e.preventDefault(); if (kind === 'google' && !json.value.trim()) { err.textContent = 'Выберите файл служебного аккаунта (JSON)'; return; } send(false); });
  force.onclick = () => send(true);
  return m;
}
// Выбор сервиса перед формой
export function addKey(done, pre = {}) {
  const all = [...KINDS.filter((k) => k.id !== 'other'), ...CUSTOM.map((c) => ({ id: c.id, title: c.title, icon: c.icon || 'lock', sub: c.sub || '' })), KINDS.find((k) => k.id === 'other')];
  const b = h(`<div class="kpick">${all.map((k) => `<button type="button" data-kind="${k.id}">${ico(k.icon, 22)}<span><b>${esc(k.title)}</b><small>${esc(k.sub)}</small></span></button>`).join('')}</div>`), m = modal('Какой ключ кладём?', b, { wide: true });
  b.querySelectorAll('[data-kind]').forEach((x) => { x.onclick = () => { m.close(); keyForm(x.dataset.kind, { pre, done }); }; });
}
