#!/usr/bin/env node
// Команда canvas — руки нейросети-строителя на сервере. Нейросеть ученика (Claude или Codex) заходит на сервер по SSH
// и вызывает её: читает холст, рисует план черновиками, строит агентов, отвечает на пожелания. Ключ строителя читается
// из файла, который доступен только администратору сервера; значения ключей из сейфа эта команда не видит никогда.
import fs from 'node:fs';

const URL_ = (process.env.CANVAS_URL || 'http://127.0.0.1:3200').replace(/\/$/, '');
const TOKEN_FILES = [process.env.CANVAS_TOKEN_FILE, '/var/lib/agents-canvas/builder.token', '/etc/agents-canvas/builder.token'].filter(Boolean);

const HELP = `canvas — работа нейросети-строителя с холстом агентов.

Сначала прочитайте правила: canvas guide

Смотреть
  canvas show [--json]                      весь холст: области, черновики, агенты, связи, пожелания, ключи
  canvas agent show ID                      агент целиком: инструкция, подключения, состояние
  canvas keys                               имена ключей в сейфе (сами ключи не видны никому)
  canvas task-status КЛЮЧ_ЗАДАЧИ            чем кончилась задача, ответы агента
  canvas task-done КЛЮЧ | task-cancel КЛЮЧ  задача ждёт человека: принять или закрыть — только по слову ученика
  canvas handoffs                           последние передачи работы по связям

Показывать ученику, что делаете (он видит строку на холсте)
  canvas say "Строю отдел продаж" [--target ID]

План черновиками (ученик видит его на холсте до стройки)
  canvas area add "Продажи" [--note "чем занимается"]
  canvas area set ID [--title ...] [--note ...] [--color a|b|c|d|e]
  canvas area status ID on|off|draft        on — область построена и в работе
  canvas area remove ID                     только если в ней нет настоящих агентов
  canvas draft add --area ID --name "РОП" [--title "кем работает"] [--brief "что делает"] [--icon chart]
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
  canvas crm start                          запустить новые карточки (перенести в «Проверку безопасности»)
  canvas crm remove CRM-N                   убрать карточку, которую ты добавил по ошибке (дубль, не та компания)
        Письма отправляет только ученик кнопкой на доске, и уходят они только на адрес его почты (демо); почту колонкам не подключай, связей между ними не рисуй; карточки дальше «Новых» не двигай

Пожелания ученика
  canvas wish done ID "что сделано или почему нет"
  canvas note area|agent|link|canvas ID "ваша пометка на холсте"
`;

function token() {
  for (const f of TOKEN_FILES) { try { const t = fs.readFileSync(f, 'utf8').trim(); if (t) return t; } catch { /* следующий */ } }
  fail('Нет доступа к ключу строителя. Запустите от администратора сервера: sudo canvas …');
}
function fail(m) { process.stderr.write('canvas: ' + m + '\n'); process.exit(1); }
async function call(method, p, body) {
  let r; try { r = await fetch(URL_ + '/api/b' + p, { method, headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120000) }); }
  catch { fail('холст не отвечает на ' + URL_ + ' (служба agents-canvas запущена?)'); }
  const d = await r.json().catch(() => ({})); if (!r.ok) fail(d.error || 'ошибка ' + r.status); return d;
}
function parse(argv) {
  const pos = [], f = {}, flags = new Set(['json', 'real', 'on', 'off', 'search']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2); if (flags.has(k)) { f[k] = true; continue; }
    const v = argv[++i]; if (v === undefined) fail(`после ${a} нужно значение`);
    if (k === 'add') (f.add ||= []).push(v); else f[k] = v;
  }
  return { pos, f };
}
const file = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { fail('не читается файл ' + p); } };
const need = (v, what) => { if (v === undefined || v === '') fail('не хватает: ' + what); return v; };
const out = (d) => process.stdout.write(typeof d === 'string' ? d : JSON.stringify(d, null, 1) + '\n');

const RU = { run: 'работает', idle: 'ждёт задачу', ask: 'ждёт человека', err: 'сбой', off: 'выключен', prep: 'готовится' };
function show(c) {
  const L = [], name = (id) => c.cards.find((x) => x.id === id)?.name || id, st = { draft: 'черновик', on: 'в работе', off: 'выключена' };
  L.push(`Холст «${c.company || 'без названия'}» · Paperclip ${c.paperclip}`);
  L.push(c.about ? `О компании: ${c.about}` : 'О компании: описания нет — для писем агентов спроси ученика одним вопросом, чем занимается его дело');
  for (const a of [...c.areas, { id: null, title: 'Вне областей', status: '' }]) {
    const cards = c.cards.filter((x) => (x.area_id || null) === a.id); if (!a.id && !cards.length) continue;
    L.push('', `■ ${a.title}${a.id ? ` [${a.id}] · ${st[a.status] || a.status}` : ''}`); if (a.note) L.push('  описание: ' + a.note);
    for (const x of cards) {
      L.push(x.kind === 'draft' ? `  ○ ${x.name} [${x.id}] · ЧЕРНОВИК (${x.by})${x.title ? ' · ' + x.title : ''}` : `  ● ${x.name} [${x.id}] · ${x.title || ''} · ${RU[x.state] || x.state}${x.reason ? ' · ' + x.reason : ''}`);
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
  L.push('Ключи в сейфе: ' + (c.keys.length ? c.keys.map((k) => `${k.key} (${k.name})`).join(', ') : 'пока нет'));
  return L.join('\n') + '\n';
}

const { pos, f } = parse(process.argv.slice(2)), [cmd, sub, ...rest] = pos;
switch (cmd) {
  case undefined: case 'help': case '-h': out(HELP); break;
  case 'guide': out((await call('GET', '/guide')).text || 'Правила не найдены'); break;
  case 'show': { const c = await call('GET', '/canvas'); out(f.json ? c : show(c)); break; }
  case 'keys': { const k = await call('GET', '/keys'), st = (x) => (x.ok === true ? 'проверен холстом' : x.ok === false ? 'НЕ РАБОТАЕТ: ' + x.note : 'не проверен'); out(k.items.length ? k.items.map((x) => `${x.key} — ${x.name}${x.description ? ' · ' + x.description : ''}${x.link ? ' · ссылка ' + x.link : ''}${x.info && x.kind === 'google' ? ' · почта аккаунта ' + x.info : ''} · ${st(x)}${x.kind && x.kind !== 'other' ? `\n    подключать: canvas agent connect ID --service "${x.name}" --key ${x.key}${x.kind === 'mail' ? ' --auth smtp' : ''} (адрес и способ холст знает сам${x.url ? ': ' + x.url : ''})` : ''}`).join('\n') + '\n' : 'В сейфе пока нет ключей. Попросите ученика положить ключ на холсте: Сейф → Добавить ключ.\n'); break; }
  case 'say': await call('POST', '/say', { text: need(sub, 'текст'), target: f.target }); break;
  case 'area':
    if (sub === 'add') out(await call('PUT', '/areas', { title: need(rest[0], 'название'), note: f.note }));
    else if (sub === 'set') out(await call('PUT', '/areas', { id: need(rest[0], 'ID области'), title: f.title, note: f.note, color: f.color }));
    else if (sub === 'status') out(await call('POST', `/areas/${need(rest[0], 'ID области')}/status`, { status: need(rest[1], 'on, off или draft') }));
    else if (sub === 'remove') out(await call('DELETE', `/areas/${need(rest[0], 'ID области')}`));
    else fail('area add|set|status|remove'); break;
  case 'draft':
    if (sub === 'add') out(await call('PUT', '/drafts', { area_id: f.area, name: need(f.name, '--name'), title: f.title, brief: f.brief, icon: f.icon }));
    else if (sub === 'set') out(await call('PUT', '/drafts', { id: need(rest[0], 'ID черновика'), area_id: f.area, name: f.name, title: f.title, brief: f.brief, icon: f.icon }));
    else if (sub === 'remove') out(await call('DELETE', `/drafts/${need(rest[0], 'ID черновика')}`));
    else fail('draft add|set|remove'); break;
  case 'build': out(await call('POST', '/build', { draft_id: sub, area_id: f.area, name: f.name, title: f.title, brief: f.brief, icon: f.icon, effort: f.effort, model: f.model, search: f.search === true, ai: f.ai === 'api' ? 'api' : undefined, instruction: file(need(f['instruction-file'], '--instruction-file')) })); break;
  case 'agent': {
    const id = rest[0];
    if (sub === 'show') { const a = await call('GET', `/agents/${need(id, 'ID агента')}`); out(f.json ? a : `${a.name} [${a.id}] · ${a.title} · ${RU[a.state] || a.state}\nМозг: ${a.engine}${a.model ? ' · ' + a.model : ''}${a.effort ? ' · ' + a.effort : ''}\nЗамысел ученика: ${a.brief || '—'}\nПоиск в интернете: ${a.search ? 'включён' : 'выключен'}${a.aiWay ? `\nДумает: ${a.aiWay === 'api' ? 'по ключу API OpenAI — платно, за каждое слово' : 'по подписке ChatGPT'}` : ''}${a.ai === false ? '\nChatGPT: нет входа — ученик нажимает «Подключить ChatGPT» в карточке' : ''}\nПодключения: ${(a.connections || []).map((k) => `${k.service} (${k.status}, ${k.methods}${k.write && k.write !== 'нет' ? ', запись ' + k.write : ''})`).join(', ') || 'нет'}\nРасписание: ${(a.schedules || []).map((r) => `${r.when} — «${r.title}» [${r.id}]${r.on ? '' : ' (на паузе)'}`).join('; ') || 'нет'}\n\nИнструкция:\n${a.instruction}\n`); }
    else if (sub === 'instruction') out(await call('PUT', `/agents/${need(id, 'ID агента')}/instruction`, { content: file(need(f.file, '--file')) }));
    else if (sub === 'set') out(await call('PATCH', `/agents/${need(id, 'ID агента')}`, { name: f.name, title: f.title, area_id: f.area, brief: f.brief, effort: f.effort }));
    else if (sub === 'on' || sub === 'off') out(await call('POST', `/agents/${need(id, 'ID агента')}/${sub}`, {}));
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
  case 'task': out(await call('POST', `/agents/${need(sub, 'ID агента')}/task`, { title: need(rest[0], 'что сделать'), text: f.text })); break;
  case 'task-done': case 'task-cancel': { const r = await call('POST', `/tasks/${encodeURIComponent(need(sub, 'ключ задачи'))}/${cmd === 'task-done' ? 'done' : 'cancelled'}`, {}); out(f.json ? r : `${r.key}: ${r.status === 'done' ? 'принята' : 'закрыта'}\n`); break; }
  case 'task-status': { const t = await call('GET', `/tasks/${need(sub, 'ключ задачи')}`); out(f.json ? t : `${t.key} «${t.title}» · ${t.status}\n${t.comments.map((x) => `— ${x.by}: ${x.text}`).join('\n') || 'Ответов пока нет.'}\n`); break; }
  case 'handoffs': out(await call('GET', '/handoffs')); break;
  case 'link':
    if (sub === 'add') out(await call('PUT', '/links', { from: need(rest[0], 'от кого'), to: need(rest[1], 'кому'), text: f.text, real: !!f.real }));
    else if (sub === 'set') out(await call('PUT', '/links', { id: need(rest[0], 'ID связи'), text: f.text, real: f.real ? true : undefined, on: f.on ? true : f.off ? false : undefined }));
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
    if (!sub) { const b = await call('GET', '/crm'), mail = b.mail, ag = (x) => (x.agent ? `${x.agent.name} [${x.agent.id}] · ${RU[x.agent.state] || x.agent.state}` : 'нет агента');
      out(f.json ? b : ['CRM (демо)', ...b.agents.map((x) => `  ${x.title} [${x.stage}]: ${ag(x)}`), `  Почта: ${mail.service ? `${mail.service} у агента [${mail.agentId}] · ${mail.canSend ? 'отправка разрешена' : mail.canRead ? 'отправка выключена' : 'не готова'}` : 'не подключена'}${mail.why ? ' — ' + mail.why : ''}`, '', b.leads.length ? 'Карточки:' : 'Карточек пока нет.', ...b.leads.map((l) => `  ${l.tag} · ${l.company} · ${l.stage}${l.note ? ' · ' + l.note : ''}`)].join('\n') + '\n'); }
    else if (sub === 'add') { const l = await call('POST', '/crm/leads', { company: need(f.company, '--company'), site: f.site, city: f.city, email: f.email, contacts: f.contacts, source: f.source }); out(`Добавлена карточка ${l.tag} «${l.company}» в «Новые лиды».\n`); }
    else if (sub === 'agent') { if (!['check', 'analysis', 'letter'].includes(rest[0])) fail('crm agent check|analysis|letter ID'); await call('PUT', '/crm/agents', { stage: rest[0], agentId: need(rest[1], 'ID агента') }); out('Агент назначен колонке.\n'); }
    else if (sub === 'mail') { await call('PUT', '/crm/mail', { agentId: need(rest[0], 'ID агента'), service: f.service }); out('Почта для писем и ответов выбрана. Отправку включает ученик: карточка агента → «Сейчас» → «Подключения» → тумблер «Отправка».\n'); }
    else if (sub === 'start') { const r = await call('POST', '/crm/start', {}); out(r.moved ? `Запущено карточек: ${r.moved}. Дальше работают агенты колонок.\n` : 'Новых карточек нет.\n'); }
    else if (sub === 'remove') { const n = String(need(rest[0], 'CRM-N')).replace(/^CRM-/i, ''); if (!/^\d+$/.test(n)) fail('crm remove CRM-N'); await call('DELETE', `/crm/leads/${n}`); out(`Карточка CRM-${n} убрана.\n`); }
    else fail('crm | crm add | crm agent | crm mail | crm start | crm remove'); break;
  }
  case 'wish': if (sub !== 'done') fail('wish done ID "ответ"'); out(await call('POST', `/notes/${need(rest[0], 'ID пожелания')}/done`, { answer: need(rest[1], 'ответ') })); break;
  case 'note': out(await call('POST', '/notes', { target: need(sub, 'area|agent|link|canvas'), target_id: sub === 'canvas' ? '' : need(rest[0], 'ID'), text: need(sub === 'canvas' ? rest[0] : rest[1], 'текст') })); break;
  default: fail(`нет команды «${cmd}». Список: canvas help`);
}
