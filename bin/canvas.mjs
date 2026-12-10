#!/usr/bin/env node
// Команда canvas — руки нейросети-строителя на сервере. Нейросеть ученика (Claude или Codex) заходит на сервер по SSH
// и вызывает её: читает холст, рисует план черновиками, строит агентов, отвечает на пожелания. Ключ строителя читается
// из файла, который доступен только администратору сервера; значения ключей из сейфа эта команда не видит никогда.
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';

const URL_ = (process.env.CANVAS_URL || 'http://127.0.0.1:3200').replace(/\/$/, '');
const TOKEN_FILES = [process.env.CANVAS_TOKEN_FILE, '/var/lib/agents-canvas/builder.token', '/etc/agents-canvas/builder.token'].filter(Boolean);

const HELP = `canvas — работа нейросети-строителя с холстом агентов.

Сначала прочитайте правила: canvas guide

Смотреть
  canvas show [--json]                      весь холст: области, черновики, агенты, связи, пожелания, ключи
  canvas agent show ID                      агент целиком: инструкция, подключения, состояние
  canvas agent instruction ID --print | --append файл.md | --file файл.md   прочитать инструкцию | дописать раздел в конец | заменить целиком (от текущей: --print > файл.md, правишь, --file)
  canvas keys                               имена ключей в сейфе (сами ключи не видны никому)
  canvas task-status КЛЮЧ_ЗАДАЧИ            чем кончилась задача, ответы агента; если агент задал вопрос — вопрос с номерами
  canvas task-wait КЛЮЧ_ЗАДАЧИ [--timeout 540]  дождаться конца задачи (одна команда, ждёт до 9 минут): готово, ждёт приёмки, остановлена. Своих циклов с grep не пиши
  canvas task-answer КЛЮЧ "ответ" ["ответ 2"…]  ответить на вопрос агента — ТОЛЬКО словами ученика, дословно; по одному ответу на вопрос, по порядку; пропустить необязательный — ""
  canvas task-done КЛЮЧ | task-cancel КЛЮЧ  задача ждёт человека: принять или закрыть — только по слову ученика
  canvas handoffs                           последние передачи работы по связям

Команды стройки печатают одну строку с ID; полный JSON — только с --json

Показывать ученику, что делаете (он видит строку на холсте)
  canvas say "Строю отдел продаж" [--target ID]

План черновиками (ученик видит его на холсте до стройки)
  canvas area add "Продажи" [--note "чем занимается"]
  canvas area set ID [--title ...] [--note ...] [--color a|b|c|d|e]
  canvas area status ID on|off|draft        on — область построена и в работе
  canvas area remove ID                     только если в ней нет настоящих агентов
  canvas draft add --area ID --name "РОП" [--title "кем работает"] [--brief "что делает"] [--icon chart] [--template ID]
  canvas draft set ID [--name] [--title] [--brief] [--area ID] [--icon]
  canvas draft remove ID

Стройка (только после «да» ученика в чате)
  canvas build ЧЕРНОВИК --instruction-file файл.md [--effort low|medium|high] [--model имя] [--title ...] [--search] [--ai api]
  canvas build --area ID --name "..." --title "..." --instruction-file файл.md     без черновика
  canvas agent instruction ID --file файл.md
  canvas agent set ID [--name] [--title] [--area ID] [--brief] [--effort low|medium|high]   effort — сколько думать
  canvas agent on|off ID
  canvas agent search ID on|off      поиск в интернете (встроенный поиск Codex); по умолчанию выключен
  canvas agent ai ID api|subscription   на чём думает агент: по ключу API OpenAI (платно, за каждое слово) или по подписке ChatGPT.
                                     По умолчанию — подписка. На ключ (и --ai api при стройке) — только после «да» ученика; ключ кладёт он сам в «Сейф»
  canvas agent connect ID --service "Битрикс24" --url https://… --key bitrix24 --auth path [--methods GET] [--per-minute 60] [--per-hour 1000] [--check "путь"] [--note "для чего"]
                                            ключ из формы сервиса (canvas keys: «подключать: …») — --url и --auth не нужны
        --auth: bearer (токен), basic (логин:пароль, 1С), path (ключ в адресе, вебхук Битрикс24),
                google (файл служебного аккаунта), smtp (почта: ключ «адрес:пароль приложения», --url не нужен у Яндекса,
                Mail.ru и Gmail), header:Имя, query:имя, none.  --methods: по умолчанию только чтение GET (у почты — GET,POST:
                отправку писем включает ученик тумблером «Отправка»);
                запись (POST, PUT, PATCH, DELETE) включает ученик тумблером «Запись»: карточка → «Сейчас» → «Подключения»
        --per-minute / --per-hour: предел запросов агента к сервису (по умолчанию 60 в минуту и 1000 в час; у почты 5 и 30 писем)
  canvas agent check ID --service "Битрикс24" [--path "crm.deal.list"]     пробный запрос от имени агента
  canvas agent disconnect ID --service "Битрикс24"
  canvas task ID "что сделать" [--text "подробности"]        пробная задача; ответ: canvas task-status

Расписание (только после «да» ученика: каждый запуск тратит его подписку)
  canvas schedule add ID --days "по будням" --time 09:00 --title "что сделать" [--text "подробности"]
        --days: «каждый день», «по будням», «по выходным», «пн, ср, пт», «пн-пт», «по понедельникам»; время московское
        Paperclip в это время сам ставит агенту задачу; пропущенное (сервер был выключен) не догоняет, дублей не ставит
  canvas schedule set РАСПИСАНИЕ --days … --time … --title … [--text …]
  canvas schedule on|off|remove РАСПИСАНИЕ

Связи
  canvas link add ОТ КОМУ --text "что передать" [--real]   --real: работа передаётся по-настоящему
  canvas link set ID [--text ...] [--real] [--on|--off]
  canvas link remove ID

«Сервер» (вид рисует холст сам: банки подписок появляются сами, рисовать ничего не нужно)
  canvas server add "Россия · данные" --host 1.2.3.4 [--port 22] [--role "данные"]   другой сервер ученика: печатает
        команду установки датчика — выполнить её на том сервере от root (датчик умеет только отдавать цифры нагрузки)
  canvas server list | canvas server remove ID
  canvas budget 20                          месячный бюджет расхода по API в долларах — только для банки, ничего не
        останавливает; 0 — убрать. Подписка ChatGPT в деньгах не считается, её банка — лимит подписки
  canvas check                              сверка после любой стройки: что подключено и что видно, сбои, код холста

CRM (демо: доска «Новые лиды → проверка → анализ → письмо → согласование → ждём ответ»; см. canvas guide, раздел «CRM (демо)»)
  canvas crm                                доска кратко: агенты колонок, почта, карточки
  canvas crm add --company "Название" [--site https://…] [--city …] [--email …] [--contacts "…"] [--source "…"]   новая карточка (в «Новые лиды»)
  canvas crm agent check|analysis|letter ID   какой агент работает в колонке: check — проверка безопасности, analysis — анализ, letter — письмо
  canvas crm mail ID [--service "Почта"]    чьё подключение почты отправляет письма и читает ответы
  canvas crm show CRM-N [--json]            карточка целиком: итоги проверки, анализ, письмо; почему стоит с пометкой или «Отклонено»
  canvas crm wait [--timeout 540]           дождаться, пока агенты колонок закончат с карточками (и поиск компании); печатает доску
  canvas crm help                           только эта часть справки (про CRM)
  canvas crm find                           только по просьбе ученика: агент-поисковик найдёт 1 новую компанию, и она сама дойдёт до «На согласовании» (как кнопка «Найти 1 компанию»)
  canvas crm start                          запустить новые карточки (перенести в «Проверку безопасности»)
  canvas crm remove CRM-N                   убрать карточку, которую ты добавил по ошибке (дубль, не та компания)
        Письма отправляет только ученик кнопкой на доске, и уходят они только на адрес его почты (демо); почту колонкам не подключай, связей между ними не рисуй; карточки дальше «Новых» не двигай

Доработки холста (папка /opt/agents-canvas-custom; правила — canvas guide dev)
  canvas guide dev                          правила доработок: формы Сейфа, образцы агентов, свои разделы
  canvas custom check [--json]              что подхватилось, что нет и почему; нужен ли перезапуск
  canvas templates [--json]                 образцы агентов
  canvas draft add --template ID [--area ID] [--name …] [--title …] [--brief …] [--icon …]
  canvas records list РАЗДЕЛ [--limit 50] [--json]
  canvas records add РАЗДЕЛ [--data '{"поле":"значение"}'] [--set поле=значение …]
  canvas records set РАЗДЕЛ N [--data …] [--set поле=значение …]   дописать или поменять поля; --set поле= убирает поле
  canvas records remove РАЗДЕЛ N            только свои записи

Пожелания ученика
  canvas wish done ID "что сделано или почему нет"
  canvas note area|agent|link|canvas ID "ваша пометка на холсте"
`;

function token() {
  for (const f of TOKEN_FILES) { try { const t = fs.readFileSync(f, 'utf8').trim(); if (t) return t; } catch { /* следующий */ } }
  fail('Нет доступа к ключу строителя. Запустите от администратора сервера: sudo canvas …');
}
function fail(m) { process.stderr.write('canvas: ' + m + '\n'); process.exit(1); }
async function call(method, p, body, ms = 120000) {
  let r; try { r = await fetch(URL_ + '/api/b' + p, { method, headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(ms) }); }
  catch (e) { fail(e?.name === 'TimeoutError' ? `холст не ответил за ${Math.round(ms / 1000)} с — повтори команду` : 'холст не отвечает на ' + URL_ + ' (служба agents-canvas запущена?)'); }
  const d = await r.json().catch(() => ({})); if (!r.ok) fail(d.error || 'ошибка ' + r.status); return d;
}
function parse(argv) {
  const pos = [], f = {}, flags = new Set(['json', 'real', 'on', 'off', 'search', 'print']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2); if (flags.has(k)) { f[k] = true; continue; }
    const v = argv[++i]; if (v === undefined) fail(`после ${a} нужно значение`);
    if (k === 'add' || k === 'set') (f[k] ||= []).push(v); else f[k] = v;
  }
  return { pos, f };
}
const file = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { fail('не читается файл ' + p); } };
const need = (v, what) => { if (v === undefined || v === '') fail('не хватает: ' + what); return v; };
const out = (d) => process.stdout.write(typeof d === 'string' ? d : JSON.stringify(d, null, 1) + '\n');

const ST = { backlog: 'в очереди', todo: 'в очереди', in_progress: 'в работе', in_review: 'ждёт приёмки', blocked: 'остановлена', done: 'готово', cancelled: 'закрыта' };
const STAGE_RU = { new: 'Новые лиды', check: 'Проверка безопасности', analysis: 'Анализ', letter: 'Подготовка письма', approve: 'На согласовании', wait: 'Ждём ответ', replied: 'Ответили', rejected: 'Отклонено проверкой' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Срок ожидания в секундах: по умолчанию 540, не больше 570. Каждый опрос — не дольше WAIT_CALL_MS: вся команда укладывается
// в 10 минут (предел одной команды у помощника ученика): последний опрос начинается не позже срока и идёт не дольше 25 с
const WAIT_CALL_MS = 25000;
const waitSec = (v) => { const n = v === undefined ? 540 : Number(v); if (!Number.isFinite(n) || n < 1) fail('--timeout: число секунд, например 540'); return Math.min(n, 570); };
const stepMs = () => Math.max(50, Number(process.env.CANVAS_WAIT_STEP_MS) || 20000);
const RU = { run: 'работает', idle: 'ждёт задачу', ask: 'ждёт человека', err: 'сбой', off: 'выключен', prep: 'готовится' };
function show(c) {
  const L = [], name = (id) => c.cards.find((x) => x.id === id)?.name || id, st = { draft: 'черновик', on: 'в работе', off: 'выключена' };
  L.push(`Холст «${c.company || 'без названия'}» · Paperclip ${c.paperclip}`);
  L.push(c.about ? `О компании: ${c.about}` : 'О компании: описания нет — для писем агентов спроси ученика одним вопросом, чем занимается его дело');
  for (const a of [...c.areas, { id: null, title: 'Вне областей', status: '' }]) {
    const cards = c.cards.filter((x) => (x.area_id || null) === a.id); if (!a.id && !cards.length) continue;
    L.push('', `■ ${a.title}${a.id ? ` [${a.id}] · ${st[a.status] || a.status}` : ''}`); if (a.note) L.push('  описание: ' + a.note);
    for (const x of cards) {
      L.push(x.kind === 'draft' ? `  ○ ${x.name} [${x.id}] · ЧЕРНОВИК (${x.by})${x.title ? ' · ' + x.title : ''}${x.template ? ' · образец: ' + x.template : ''}` : `  ● ${x.name} [${x.id}] · ${x.title || ''} · ${RU[x.state] || x.state}${x.reason ? ' · ' + x.reason : ''}`);
      if (x.brief) L.push('     замысел: ' + x.brief.replace(/\n/g, '\n              '));
      if (x.search) L.push('     поиск в интернете: включён');
      if (x.aiWay === 'api') L.push('     думает по ключу API OpenAI — платно, за каждое слово');
      if (x.ai === false) L.push('     ChatGPT: нет входа — попросите ученика нажать «Подключить ChatGPT» в карточке агента');
      for (const r of x.schedules || []) L.push(`     расписание: ${r.when} · «${r.title}» [${r.id}] · ${r.on ? 'включено' : 'на паузе'}`);
      for (const k of x.connections || []) L.push(k.auth === 'smtp' ? `     подключение: ${k.service} · ${k.status || ''}${k.key ? ' · ключ ' + k.key : ''} · почта ${k.url || '(сервер по адресу из ключа)'} · отправка ${k.write && k.write !== 'нет' ? k.write : 'не просили'} · кому: ${k.anyone === true ? 'любые адреса (разрешил ученик)' : 'только адрес ученика'} · ≤${k.perMinute || 5} писем/мин` : `     подключение: ${k.service} · ${k.status || ''}${k.key ? ' · ключ ' + k.key : ''} · ${k.url} · ${k.methods || 'GET'}${k.write && k.write !== 'нет' ? ' · запись ' + k.write : ''} · ≤${k.perMinute || 60}/мин`);
    }
  }
  if (c.links.length) { L.push('', 'Связи:'); for (const l of c.links) L.push(`  ${name(l.from)} → ${name(l.to)} [${l.id}] · ${l.real ? (l.on ? 'работает' : 'выключена') : 'замысел'} · «${l.text}»`); }
  L.push('', c.wishes.length ? 'Открытые пожелания ученика:' : 'Открытых пожеланий нет.');
  for (const w of c.wishes) L.push(`  #${w.id} (${w.target}${w.target_id ? ' ' + (name(w.target_id) || w.target_id) : ''}): ${w.text}`);
  L.push('', 'Ключ API OpenAI в сейфе: ' + ({ есть: 'есть (canvas agent ai ID api — только после «да» ученика)', 'не работает': 'не работает — ученик заменяет его в «Сейфе»', нет: 'нет (кладёт ученик сам: «Сейф» → «Ключ API OpenAI»)' }[c.openaiKey] || c.openaiKey || 'не известно'));
  if (c.custom) { const u = c.custom, P = [u.sections.length ? 'разделы ' + u.sections.map((x) => `«${x.title}» (записей: ${x.records})`).join(', ') : '', u.templates.length ? 'образцы: ' + u.templates.map((x) => x.id).join(', ') : '', u.keys.length ? 'формы Сейфа: ' + u.keys.map((x) => `«${x.title}»`).join(', ') : '', u.bad ? `пропущено ${u.bad} — canvas custom check` : ''].filter(Boolean); L.push('Доработки: ' + (P.join('; ') || 'пока нет (canvas guide dev — как дорабатывать)')); }
  L.push('Ключи в сейфе: ' + (c.keys.length ? c.keys.map((k) => `${k.key} (${k.name})`).join(', ') : 'пока нет'));
  return L.join('\n') + '\n';
}

const { pos, f } = parse(process.argv.slice(2)), [cmd, sub, ...rest] = pos;
// Короткий вывод команд стройки: одна строка с ID; полный JSON — только с --json
const brief = (r, line) => out(f.json ? r : line() + '\n');
const areaName = async (id) => (id ? ((await call('GET', '/canvas')).areas.find((a) => a.id === id)?.title || '') : '');
const AST = { on: 'в работе', off: 'выключена', draft: 'черновик' };
const waitEnd = new Set(['done', 'in_review', 'blocked', 'cancelled']);
switch (cmd) {
  case undefined: case 'help': case '-h': out(HELP); break;
  case 'guide': if (sub && sub !== 'dev') fail('canvas guide | canvas guide dev'); out((await call('GET', sub ? '/guide?topic=dev' : '/guide')).text || 'Правила не найдены'); break;
  case 'show': { const c = await call('GET', '/canvas'); out(f.json ? c : show(c)); break; }
  case 'keys': { const k = await call('GET', '/keys'), st = (x) => (x.ok === true ? 'проверен холстом' : x.ok === false ? 'НЕ РАБОТАЕТ: ' + x.note : 'не проверен'); out(k.items.length ? k.items.map((x) => `${x.key} — ${x.name}${x.description ? ' · ' + x.description : ''}${x.link ? ' · ссылка ' + x.link : ''}${x.info && x.kind === 'google' ? ' · почта аккаунта ' + x.info : ''} · ${st(x)}${x.known ? `\n    подключать: canvas agent connect ID --service "${x.name}" --key ${x.key}${x.kind === 'mail' ? ' --auth smtp' : ''} (адрес и способ холст знает сам${x.url ? ': ' + x.url : ''})` : ''}`).join('\n') + '\n' : 'В сейфе пока нет ключей. Попросите ученика положить ключ на холсте: Сейф → Добавить ключ.\n'); break; }
  case 'say': await call('POST', '/say', { text: need(sub, 'текст'), target: f.target }); break;
  case 'area':
    if (sub === 'add') { const r = await call('PUT', '/areas', { title: need(rest[0], 'название'), note: f.note }); brief(r, () => `Область «${r.title}» [${r.id}] нарисована`); }
    else if (sub === 'set') { const r = await call('PUT', '/areas', { id: need(rest[0], 'ID области'), title: f.title, note: f.note, color: f.color }); brief(r, () => `Область «${r.title}» [${r.id}] изменена`); }
    else if (sub === 'status') { const r = await call('POST', `/areas/${need(rest[0], 'ID области')}/status`, { status: need(rest[1], 'on, off или draft') }); brief(r, () => `Область «${r.title}»: ${AST[r.status] || r.status}`); }
    else if (sub === 'remove') out(await call('DELETE', `/areas/${need(rest[0], 'ID области')}`));
    else fail('area add|set|status|remove'); break;
  case 'draft':
    if (sub === 'add' || sub === 'set') {
      const r = await call('PUT', '/drafts', sub === 'add' ? { area_id: f.area, name: f.template ? f.name : need(f.name, '--name'), title: f.title, brief: f.brief, icon: f.icon, template: f.template } : { id: need(rest[0], 'ID черновика'), area_id: f.area, name: f.name, title: f.title, brief: f.brief, icon: f.icon });
      if (f.json) out(r); else { const an = await areaName(r.area_id); out(`Черновик «${r.name}» [${r.agent_id}]${an ? ' — в «' + an + '»' : ''}${sub === 'set' ? ' изменён' : ''}\n`); }
    }
    else if (sub === 'remove') out(await call('DELETE', `/drafts/${need(rest[0], 'ID черновика')}`));
    else fail('draft add|set|remove'); break;
  case 'build': { const r = await call('POST', '/build', { draft_id: sub, area_id: f.area, name: f.name, title: f.title, brief: f.brief, icon: f.icon, effort: f.effort, model: f.model, search: f.search === true, ai: f.ai === 'api' ? 'api' : undefined, instruction: file(need(f['instruction-file'], '--instruction-file')) }); brief(r, () => `Агент «${r.name}» построен [${r.id}]${r.ai ? ' · думает ' + (r.ai === 'api' ? 'по ключу API' : 'по подписке ChatGPT') : ' · вход в ChatGPT ещё не подключён'}`); break; }
  case 'agent': {
    const id = rest[0];
    if (sub === 'show') { const a = await call('GET', `/agents/${need(id, 'ID агента')}`); out(f.json ? a : `${a.name} [${a.id}] · ${a.title} · ${RU[a.state] || a.state}\nМозг: ${a.engine}${a.model ? ' · ' + a.model : ''}${a.effort ? ' · ' + a.effort : ''}\nЗамысел ученика: ${a.brief || '—'}\nПоиск в интернете: ${a.search ? 'включён' : 'выключен'}${a.aiWay ? `\nДумает: ${a.aiWay === 'api' ? 'по ключу API OpenAI — платно, за каждое слово' : 'по подписке ChatGPT'}` : ''}${a.ai === false ? '\nChatGPT: нет входа — ученик нажимает «Подключить ChatGPT» в карточке' : ''}\nПодключения: ${(a.connections || []).map((k) => `${k.service} (${k.status}, ${k.methods}${k.write && k.write !== 'нет' ? ', запись ' + k.write : ''})`).join(', ') || 'нет'}\nРасписание: ${(a.schedules || []).map((r) => `${r.when} — «${r.title}» [${r.id}]${r.on ? '' : ' (на паузе)'}`).join('; ') || 'нет'}\n\nИнструкция:\n${a.instruction}\n`); }
    else if (sub === 'instruction') {
      need(id, 'ID агента'); const cur = async () => await call('GET', `/agents/${id}`);
      if (f.print) { process.stdout.write(String((await cur()).instruction || '').replace(/\s+$/, '') + '\n'); break; }
      if (f.append === undefined && f.file === undefined) fail('agent instruction ID --print | --append файл | --file файл');
      const a = await cur(), text = f.append !== undefined ? String(a.instruction || '').replace(/\s+$/, '') + '\n\n' + file(f.append) : file(f.file);
      const r = await call('PUT', `/agents/${id}/instruction`, { content: text }); brief(r, () => `Инструкция «${a.name}» обновлена: ${text.replace(/\s+$/, '').split('\n').length} строк`);
    }
    else if (sub === 'set') { const r = await call('PATCH', `/agents/${need(id, 'ID агента')}`, { name: f.name, title: f.title, area_id: f.area, brief: f.brief, effort: f.effort }); if (f.json) out(r); else out(`Агент «${(await call('GET', `/agents/${id}`)).name}» [${id}] изменён\n`); }
    else if (sub === 'on' || sub === 'off') { const r = await call('POST', `/agents/${need(id, 'ID агента')}/${sub}`, {}); if (f.json) out(r); else out(`Агент «${(await call('GET', `/agents/${id}`)).name}» [${id}] ${sub === 'on' ? 'включён' : 'выключен'}\n`); }
    else if (sub === 'ai') { const v = need(rest[1], 'api или subscription'); if (!['api', 'subscription'].includes(v)) fail('canvas agent ai ID api|subscription'); await call('POST', `/agents/${need(id, 'ID агента')}/ai`, { way: v }); out(v === 'api' ? 'Агент думает по ключу API OpenAI. Каждая задача стоит денег со счёта OpenAI — расход видно на «Сервере» → «Расход по API».\n' : 'Агент думает по подписке ChatGPT.\n'); }
    else if (sub === 'search') { const v = need(rest[1], 'on или off'); if (!['on', 'off'].includes(v)) fail('canvas agent search ID on|off'); const r = await call('POST', `/agents/${need(id, 'ID агента')}/search`, { on: v === 'on' }); out(`Поиск в интернете ${r.search ? 'включён' : 'выключен'}.\n`); }
    else if (sub === 'connect') { const r = await call('POST', `/agents/${need(id, 'ID агента')}/connect`, { service: need(f.service, '--service'), url: f.url, key: f.key, auth: f.auth, methods: f.methods, check: f.check, note: f.note, scope: f.scope, perMinute: f['per-minute'], perHour: f['per-hour'] }); const mail = r.auth === 'smtp', wr = r.write === 'ждёт разрешения ученика' ? (mail ? `\nОтправка писем ждёт ученика, до этого агент может только проверить вход (check_mail).\n${r.tell}.\n` : `\nЗапись (${r.methods.split(',').filter((m) => m !== 'GET').join(', ')}) ждёт ученика, до этого агент только читает.\n${r.tell}.\n`) : ''; out((r.status === 'подключено' ? `Подключено: ${r.service} (${mail ? 'почта: GET — проверка входа, POST — отправка' : r.methods}, не чаще ${r.perMinute} ${mail ? 'писем ' : ''}в минуту и ${r.perHour} в час). Проверка: canvas agent check ${id} --service "${r.service}"\n` : `Ждёт ключа: попросите ученика положить ключ «${r.key}» в сейф (Холст → карточка агента → Подключения). Подключится само.\n`) + wr); }
    else if (sub === 'check') { const r = await call('POST', `/agents/${need(id, 'ID агента')}/check`, { service: need(f.service, '--service'), path: f.path }); out((r.ok ? 'Работает. ' : 'Не работает. ') + r.text + '\n'); }
    else if (sub === 'disconnect') out(await call('POST', `/agents/${need(id, 'ID агента')}/disconnect`, { service: need(f.service, '--service') }));
    else fail('agent show|instruction|set|on|off|search|ai|connect|check|disconnect'); break;
  }
  case 'schedule':
    if (sub === 'add') { const r = await call('POST', `/agents/${need(rest[0], 'ID агента')}/schedules`, { days: need(f.days, '--days'), time: need(f.time, '--time'), title: need(f.title, '--title'), text: f.text }); out(`Расписание поставлено: ${r.when} — «${r.title}» [${r.id}]. Ученик видит его во вкладке «Сейчас» и может поставить на паузу.\n`); }
    else if (sub === 'set') out(await call('PUT', `/schedules/${need(rest[0], 'ID расписания')}`, { days: need(f.days, '--days'), time: need(f.time, '--time'), title: need(f.title, '--title'), text: f.text }));
    else if (['on', 'off'].includes(sub)) out(await call('POST', `/schedules/${need(rest[0], 'ID расписания')}/${sub}`, {}));
    else if (sub === 'remove') out(await call('DELETE', `/schedules/${need(rest[0], 'ID расписания')}`));
    else fail('schedule add|set|on|off|remove'); break;
  case 'task': { const r = await call('POST', `/agents/${need(sub, 'ID агента')}/task`, { title: need(rest[0], 'что сделать'), text: f.text }); if (f.json) out(r); else out(`Задача ${r.key} поставлена агенту «${(await call('GET', `/agents/${sub}`)).name}». Дождаться: canvas task-wait ${r.key}\n`); break; }
  case 'task-done': case 'task-cancel': { const r = await call('POST', `/tasks/${encodeURIComponent(need(sub, 'ключ задачи'))}/${cmd === 'task-done' ? 'done' : 'cancelled'}`, {}); out(f.json ? r : `${r.key}: ${r.status === 'done' ? 'принята' : 'закрыта'}\n`); break; }
  case 'task-status': { const t = await call('GET', `/tasks/${need(sub, 'ключ задачи')}`), Q = (t.question?.questions || []).map((q, n) => { const o = (q.options || []).filter((x) => !x.freeText); return `${n + 1}. ${q.prompt}${o.length ? '\n   варианты: ' + o.map((x) => '«' + x.label + '»').join(', ') + (q.allowOther ? ' или свой ответ' : '') : ''}${q.multi ? ' (можно несколько — через запятую)' : ''}${q.required ? '' : ' (можно не отвечать: "")'}`; });
    out(f.json ? t : `${t.key} «${t.title}» · ${t.status} (${ST[t.status] || t.status})\n${t.comments.map((x) => `— ${x.by}: ${x.text}`).join('\n') || 'Ответов пока нет.'}\n${Q.length ? `\nАгент ждёт ответа ученика:\n${Q.join('\n')}\n${t.tell}\n` : ''}`); break; }
  case 'task-wait': {
    const key = need(sub, 'ключ задачи'), limit = waitSec(f.timeout), t0 = Date.now(); let t;
    for (;;) {
      t = await call('GET', `/tasks/${encodeURIComponent(key)}`, undefined, WAIT_CALL_MS);
      if (waitEnd.has(t.status) || t.question) break;
      if (Date.now() - t0 + stepMs() > limit * 1000) { out(`${t.key} · ещё идёт (${ST[t.status] || t.status}), ждал ${Math.max(1, Math.round((Date.now() - t0) / 60000))} мин — повтори canvas task-wait ${t.key}\n`); process.exitCode = 3; t = null; break; }
      await sleep(stepMs());
    }
    if (!t) break;
    if (f.json) { out(t); break; }
    if (t.question) { out(`${t.key} · агент ждёт ответа ученика — canvas task-status ${t.key}\n`); break; }
    const last = [...t.comments].reverse().find((x) => x.by === 'агент');
    out(`${t.key} · ${ST[t.status]} · ответ: ${t.noAnswer || !last ? 'агент не написал ответ' : last.text.replace(/\s+/g, ' ').slice(0, 300)}\n`); break;
  }
  case 'task-answer': { const r = await call('POST', `/tasks/${encodeURIComponent(need(sub, 'ключ задачи'))}/answer`, rest.length > 1 ? { list: rest } : { text: need(rest[0], 'ответ ученика') }); out(f.json ? r : `${r.key}: ответ отправлен, агент продолжит\n`); break; }
  case 'handoffs': out(await call('GET', '/handoffs')); break;
  case 'link':
    if (sub === 'add' || sub === 'set') {
      const r = await call('PUT', '/links', sub === 'add' ? { from: need(rest[0], 'от кого'), to: need(rest[1], 'кому'), text: f.text, real: !!f.real } : { id: need(rest[0], 'ID связи'), text: f.text, real: f.real ? true : undefined, on: f.on ? true : f.off ? false : undefined });
      if (f.json) out(r); else { const c = await call('GET', '/canvas'), nm = (id) => c.cards.find((x) => x.id === id)?.name || id; out(`Связь ${nm(r.from_id)} → ${nm(r.to_id)} [${r.id}] · ${r.real ? (r.enabled ? 'работает' : 'выключена') : 'замысел'}\n`); }
    }
    else if (sub === 'remove') out(await call('DELETE', `/links/${need(rest[0], 'ID связи')}`));
    else fail('link add|set|remove'); break;
  case 'server':
    if (sub === 'add') { const r = await call('POST', '/servers', { name: need(rest[0], 'название сервера'), host: need(f.host, '--host'), port: f.port, role: f.role }); out(`Сервер «${r.name}» [${r.id}] добавлен на «Сервер».\nТеперь на сервере ${r.host} от root выполните (ставит датчик; больше он ничего не умеет):\n\n${r.install}\n\nПроверка через минуту: canvas server list\n`); }
    else if (sub === 'list') { const r = await call('GET', '/servers'); out(r.items.length ? r.items.map((x) => `${x.name} [${x.id}] · ${x.host}:${x.port} · ${x.ok ? `отвечает${x.cpu !== null && x.cpu !== undefined ? ` · процессор ${x.cpu} %` : ''}` : x.error}`).join('\n') + (r.install && r.items.some((x) => !x.ok) ? `\n\nКоманда датчика (для сервера, который не отвечает):\n${r.install}` : '') + '\n' : 'Других серверов нет.\n'); }
    else if (sub === 'remove') out(await call('DELETE', `/servers/${need(rest[0], 'ID сервера')}`));
    else fail('server add|list|remove'); break;
  case 'budget': { const r = await call('PUT', '/budget', { usd: need(sub, 'долларов в месяц (0 — убрать)') }); out(r.usd ? `Бюджет для банки: ${r.usd} $ в месяц\n` : 'Бюджет для банки убран\n'); break; }
  case 'check': {
    const r = await call('GET', '/check'), I = { ok: '✓', warn: '!', bad: '✗' }, bad = r.items.filter((x) => x.level === 'bad').length, warn = r.items.filter((x) => x.level === 'warn').length;
    if (f.json) { out(r); break; }
    out(`Холст ${r.version || '?'} · проверка\n${r.items.map((x) => `${I[x.level]} ${x.what}${x.fix ? `\n    → ${x.fix}` : ''}`).join('\n')}\n\n${bad || warn ? `Итог: ошибок ${bad}, замечаний ${warn}` : 'Итог: всё сходится'}\n`);
    if (bad) process.exitCode = 2; break;
  }
  case 'crm': {
    const board = (b) => { const mail = b.mail, ag = (x) => (x.agent ? `${x.agent.name} [${x.agent.id}] · ${RU[x.agent.state] || x.agent.state}` : 'нет агента');
      return ['CRM (демо)', ...b.agents.map((x) => `  ${x.title} [${x.stage}]: ${ag(x)}`), `  Поиск компаний: ${b.finder ? b.finder.name + ' [' + b.finder.id + ']' : 'нет агента (выбрать в «Настройках» CRM)'}${b.find?.state ? ' · ' + ({ run: 'ищет', ask: 'ждёт ученика', slow: 'ищет слишком долго', done: 'закончил', err: 'ошибка' }[b.find.state] || b.find.state) + (b.find.key ? ' ' + b.find.key : '') + (b.find.note ? ': ' + b.find.note : '') : ''}`, `  Почта: ${mail.service ? `${mail.service} у агента [${mail.agentId}] · ${mail.canSend ? 'отправка разрешена' : mail.canRead ? 'отправка выключена' : 'не готова'}` : 'не подключена'}${mail.why ? ' — ' + mail.why : ''}`, '', b.leads.length ? 'Карточки:' : 'Карточек пока нет.', ...b.leads.map((l) => `  ${l.tag} · ${l.company} · ${STAGE_RU[l.stage] || l.stage}${l.note ? ' · ' + l.note : ''}`)].join('\n') + '\n'; };
    const num = (v) => { const n = String(v ?? '').replace(/^CRM-/i, ''); return /^\d+$/.test(n) ? n : null; };
    if (!sub) { const b = await call('GET', '/crm'); out(f.json ? b : board(b)); }
    else if (sub === 'help') out(HELP.slice(HELP.indexOf('CRM (демо'), HELP.indexOf('Доработки холста')));
    else if (sub === 'wait') {
      const limit = waitSec(f.timeout), t0 = Date.now(); let b;
      for (;;) {
        // ждём, пока карточки ведут агенты колонок (moving: задача идёт или вот-вот будет) и пока идёт поиск компании; пометка «ждёт человека» — конец ожидания
        b = await call('GET', '/crm', undefined, WAIT_CALL_MS); const busy = [...(b.find?.state === 'run' ? ['поиск компании'] : []), ...b.leads.filter((l) => l.moving ?? (['check', 'analysis', 'letter'].includes(l.stage) && !l.note)).map((l) => l.tag)];
        if (!busy.length) break;
        if (Date.now() - t0 + stepMs() > limit * 1000) { out(f.json ? b : board(b) + `\nЕщё работают: ${busy.join(', ')}, ждал ${Math.max(1, Math.round((Date.now() - t0) / 60000))} мин — повтори canvas crm wait\n`); process.exitCode = 3; b = null; break; }
        await sleep(stepMs());
      }
      if (b) out(f.json ? b : board(b));
    }
    else if (sub === 'show') {
      const n = num(rest[0]); if (!n) fail('crm show CRM-N');
      const b = await call('GET', '/crm'), l = b.leads.find((x) => String(x.id) === n); if (!l) fail(`карточки CRM-${n} нет. Список: canvas crm`);
      const d = await call('GET', `/crm/leads/${n}`); if (f.json) { out(d); break; }
      const L = [`${d.tag} «${d.company}» · ${STAGE_RU[d.stage] || d.stage}${d.note ? ' · пометка: ' + d.note : ''}`, `Сайт: ${d.site || '—'} · город: ${d.city || '—'} · почта: ${d.email || '—'} · источник: ${d.source || '—'}`];
      L.push('', '— Проверка:', d.check || 'ещё нет', '', '— Анализ:', d.analysis || 'ещё нет', '', `— Письмо${d.subject ? ': «' + d.subject + '»' : ''}:`, d.letter || 'ещё нет'); out(L.join('\n') + '\n');
    }
    else if (sub === 'add') { const l = await call('POST', '/crm/leads', { company: need(f.company, '--company'), site: f.site, city: f.city, email: f.email, contacts: f.contacts, source: f.source }); out(`Добавлена карточка ${l.tag} «${l.company}» в «Новые лиды».\n`); }
    else if (sub === 'agent') { if (!['check', 'analysis', 'letter'].includes(rest[0])) fail('crm agent check|analysis|letter ID'); await call('PUT', '/crm/agents', { stage: rest[0], agentId: need(rest[1], 'ID агента') }); out('Агент назначен колонке.\n'); }
    else if (sub === 'mail') { await call('PUT', '/crm/mail', { agentId: need(rest[0], 'ID агента'), service: f.service }); const m = (await call('GET', '/crm')).mail; out(m.canSend ? 'Почта для писем и ответов выбрана; отправка уже разрешена.\n' : 'Почта для писем и ответов выбрана. Отправку включает ученик: карточка агента → «Сейчас» → «Подключения» → тумблер «Отправка».\n'); }
    else if (sub === 'find') { const r = await call('POST', '/crm/find', {}); out(`Поиск запущен${r.agent ? ': ' + r.agent : ''}${r.key ? ' (задача ' + r.key + ')' : ''}. Карточка появится сама и пойдёт по колонкам; дождаться — canvas crm wait.\n`); }
    else if (sub === 'start') { const r = await call('POST', '/crm/start', {}); out(r.moved ? `Запущено карточек: ${r.moved}. Дальше работают агенты колонок.\n` : 'Новых карточек нет.\n'); }
    else if (sub === 'remove') { const n = String(need(rest[0], 'CRM-N')).replace(/^CRM-/i, ''); if (!/^\d+$/.test(n)) fail('crm remove CRM-N'); await call('DELETE', `/crm/leads/${n}`); out(`Карточка CRM-${n} убрана.\n`); }
    else fail('crm | crm show | crm wait | crm help | crm add | crm agent | crm mail | crm find | crm start | crm remove'); break;
  }
  case 'templates': {
    const t = (await call('GET', '/templates')).items; if (f.json) { out(t); break; }
    out(t.length ? t.map((x) => `${x.id} — «${x.name}»${x.title ? ' · ' + x.title : ''}${x.area ? ' · область: ' + x.area : ''} · подключения: ${x.connections.length ? x.connections.map((c) => `${c.service}${c.write ? ' (запись)' : ''}`).join(', ') : 'нет'} · поиск: ${x.search ? 'да' : 'нет'}\n    что делает: ${x.brief.replace(/\n/g, ' ')}`).join('\n') + '\n' : 'Образцов пока нет (canvas guide dev — как их добавить).\n'); break;
  }
  case 'custom': {
    if (sub !== 'check') fail('custom check [--json]');
    const r = await call('GET', '/custom'); if (f.json) { out(r); break; }
    if (!r.exists) { out(`Холст ${r.version} · папка доработок ${r.dir || 'не задана'}\nПапки доработок нет — поставьте холст заново (install.sh создаст её)\n`); break; }
    const L = [`Холст ${r.version} · папка доработок ${r.dir}`], by = (file) => r.now.sections.find((x) => x.file === file); let ok = 0, bad = 0;
    for (const x of r.items) {
      if (x.level === 'ok') { ok++; const sc = by(x.file); L.push(`✓ ${x.what} (${x.file})${sc ? ` · записей ${sc.records} из ${sc.max}` : ''}`); }
      else if (x.level === 'bad') { bad++; L.push(`✗ ${x.file ? x.file + ': ' : ''}${x.what}`, ...(x.fix ? [`    → ${x.fix}`] : [])); }
      else L.push(`! ${x.file ? x.file + ': ' : ''}${x.what}`);
    }
    for (const o of r.orphans) L.push(`! sections/${o.section}: записей ${o.records}, а раздела нет — записи сохранены, раздел не показан`);
    if (r.stale) L.push('! Холст работает со старыми файлами — systemctl restart agents-canvas');
    // Не записано в git: CLI работает от root и сам спрашивает git; нет git или репозитория — молчим
    try { if (fs.existsSync(r.dir + '/.git')) { const g = execFileSync('git', ['-C', r.dir, 'status', '--porcelain'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean).length; if (g) L.push(`! Не записано в git: ${g} ${g === 1 ? 'файл' : g < 5 ? 'файла' : 'файлов'} — git -C ${r.dir} add -A && git -C ${r.dir} commit -m "…"`); } } catch { /* нет git — не мешаем */ }
    L.push(`Итог: подхватилось ${ok}, пропущено ${bad}`); out(L.join('\n') + '\n'); if (bad || r.stale) process.exitCode = 2; break;
  }
  case 'records': {
    const sid = need(rest[0], 'раздел'), base = `/custom/sections/${encodeURIComponent(sid)}/records`;
    // --data (объект JSON) и --set поле=значение; «поле=» убирает поле (при добавлении — просто пропускает)
    const body = () => { let d = {}; if (f.data !== undefined) { try { d = JSON.parse(f.data); } catch { d = null; } if (!d || typeof d !== 'object' || Array.isArray(d)) fail('--data: нужен JSON-объект'); } for (const x of f.set || []) { const i = x.indexOf('='); if (i < 1) fail(`--set: нужно поле=значение, а не «${x}»`); d[x.slice(0, i)] = x.slice(i + 1) === '' ? null : x.slice(i + 1); } return d; };
    const row = (x) => `#${x.id} · ${x.by} · ${x.updated || x.at} · ${JSON.stringify(x.data)}`;
    if (sub === 'list') { const r = await call('GET', `${base}?limit=${encodeURIComponent(f.limit || 50)}`); out(f.json ? r : (r.items.length ? r.items.map(row).join('\n') + '\n' : 'Записей нет.\n') + `Всего ${r.total} из ${r.max}\n`); }
    else if (sub === 'add') { const d = body(); for (const k of Object.keys(d)) if (d[k] === null) delete d[k]; const r = await call('POST', base, { data: d }); out(f.json ? r : 'Добавлена ' + row(r) + '\n'); }
    else if (sub === 'set') { const r = await call('PATCH', `${base}/${need(rest[1], 'номер записи')}`, { data: body() }); out(f.json ? r : 'Записана ' + row(r) + '\n'); }
    else if (sub === 'remove') { await call('DELETE', `${base}/${need(rest[1], 'номер записи')}`); out('Запись убрана.\n'); }
    else fail('records list|add|set|remove РАЗДЕЛ'); break;
  }
  case 'wish': if (sub !== 'done') fail('wish done ID "ответ"'); out(await call('POST', `/notes/${need(rest[0], 'ID пожелания')}/done`, { answer: need(rest[1], 'ответ') })); break;
  case 'note': out(await call('POST', '/notes', { target: need(sub, 'area|agent|link|canvas'), target_id: sub === 'canvas' ? '' : need(rest[0], 'ID'), text: need(sub === 'canvas' ? rest[0] : rest[1], 'текст') })); break;
  default: fail(`нет команды «${cmd}». Список: canvas help`);
}
