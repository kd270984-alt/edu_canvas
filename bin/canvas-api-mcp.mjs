#!/usr/bin/env node
// Модуль «API по ключу» для агентов: маленький MCP-сервер (stdio, без зависимостей). Paperclip запускает его рядом с собой
// и передаёт ключ из сейфа в переменной API_KEY; агент вызывает инструмент request и ключа не видит.
// Защита: только https и только адреса внутри API_BASE_URL; методы — из API_METHODS (по умолчанию только чтение GET);
// без переходов на другие адреса; ключ вычищается из ответа и ошибок; ответ обрезается.
// Ограничитель: не чаще --per-minute запросов в минуту и --per-hour в час на подключение (общий для всех запусков модуля),
// на «429 — слишком часто» модуль сам делает паузу. Так агент не может сжечь лимиты сервиса и не доведёт до блокировки.
import readline from 'node:readline'; import fs from 'node:fs'; import os from 'node:os'; import nodePath from 'node:path'; import crypto from 'node:crypto'; import { spawn } from 'node:child_process';

// Настройки без секретов приходят аргументами (их задаёт холст в одобренном шаблоне), ключ — только переменной API_KEY
const ARG = Object.fromEntries(process.argv.slice(2).map((a, i, L) => (a.startsWith('--') ? [a.slice(2), L[i + 1]] : null)).filter(Boolean));
const E = { ...process.env, ...(ARG.base ? { API_BASE_URL: ARG.base } : {}), ...(ARG.auth ? { API_AUTH: ARG.auth } : {}), ...(ARG.methods ? { API_METHODS: ARG.methods } : {}), ...(ARG.name ? { API_NAME: ARG.name } : {}) };
const NAME = E.API_NAME || 'сервис', KEY = E.API_KEY || '', AUTH = E.API_AUTH || 'bearer';
const METHODS = new Set(String(E.API_METHODS || 'GET').toUpperCase().split(/[,\s]+/).filter(Boolean));
const LIMIT = 60000;
let BASE = null; try { BASE = new URL(String(E.API_BASE_URL || '')); if (BASE.protocol !== 'https:') BASE = null; } catch { BASE = null; }
export const RATE = { minute: [60, 1, 600], hour: [1000, 1, 5000] }; // по умолчанию, меньше, больше
export const rate = (v, [d, lo, hi]) => { const n = Math.floor(Number(v)); return v !== undefined && v !== '' && Number.isFinite(n) && n >= lo ? Math.min(n, hi) : d; };
const PER_MIN = rate(ARG['per-minute'] ?? E.API_PER_MINUTE, RATE.minute), PER_HOUR = rate(ARG['per-hour'] ?? E.API_PER_HOUR, RATE.hour);

// Описание инструмента: его же холст кладёт в одобренный шаблон Paperclip, поэтому оно зависит только от имени, методов и пределов
export function toolDef(name = NAME, methods = [...METHODS], perMin = PER_MIN, perHour = PER_HOUR, auth = AUTH, base = BASE?.href || '') {
  return {
    name: 'request', title: `Запрос к ${name}`,
    description: `Запрос к API «${name}» по ключу из сейфа (ключ подставляется сам, его не нужно знать). Можно: ${methods.join(', ')}.${auth === 'path' || String(auth).startsWith('path:') ? ` Что делает вызов, решает имя метода: ${auth === 'path:bot' ? 'get… — чтение' : '….list, ….get, ….fields — чтение; ….add — создание; ….update — изменение; ….delete — удаление'}; ${methods.some((m) => m !== 'GET') ? 'запись — только та, что разрешил ученик' : 'разрешено только чтение'}.${auth === 'path:bot' ? ' Файл из сообщения (document или самое большое photo): путь "getFileContent" с параметром file_id — модуль сам скачает и отдаст PDF текстом, фото картинкой.' : ''}` : ''}${/\/odata\//i.test(base) ? ' 1С: поля объекта — путь "$metadata" с параметром entity=Document_СчетНаОплату (по части имени: entity=Контраг; все объекты: entity=*); данные — с $format=json.' : ''} Путь — относительно базового адреса сервиса, например "crm.deal.list" или "Catalog_Номенклатура?$top=10". Предел: не чаще ${perMin} запросов в минуту и ${perHour} в час — берите только нужное (фильтры, нужные поля, страницы целиком), одно и то же повторно не запрашивайте.`,
    inputSchema: { type: 'object', properties: { method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], default: 'GET' }, path: { type: 'string', description: 'путь относительно базового адреса' }, query: { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean'] } }, body: { description: 'тело запроса для POST, PUT, PATCH' } }, required: ['path'], additionalProperties: false },
    annotations: { readOnlyHint: methods.every((m) => m === 'GET') },
  };
}
const TOOL = toolDef();
let TOKEN = null; // доступ Google на час: в ответах его тоже прячем
const forms = (k) => new Set([k, encodeURIComponent(k), encodeURIComponent(k).replace(/%2F/gi, '/').replace(/%3A/gi, ':')]);
const clean = (s) => { let t = String(s); for (const k of [KEY, TOKEN?.value]) if (k && k.length >= 6) for (const f of forms(k)) t = t.split(f).join('***'); return t; };

export function buildUrl(base, path, query, auth = AUTH, key = KEY) {
  if (!base) throw new Error('Не задан адрес сервиса (только https)');
  const rel = String(path || '').replace(/^\/+/, '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith('//')) throw new Error('Путь должен быть относительным, без адреса другого сайта');
  const root = base.href.endsWith('/') ? base.href : base.href + '/';
  // path — ключ внутри адреса (вебхук Битрикс24), path:bot — с приставкой (Телеграм: /bot<токен>/)
  const inPath = auth === 'path' || auth.startsWith('path:'), pre = auth.startsWith('path:') ? auth.slice(5) : '';
  // Google: действия над самой таблицей пишутся без косой черты — …/<id>:batchUpdate, …/<id>?fields=…
  const bare = root.slice(0, -1), glued = auth === 'google' && (rel === '' || rel.startsWith(':') || rel.startsWith('?'));
  const u = new URL(inPath ? `${root}${pre}${encodeURIComponent(key).replace(/%2F/gi, '/').replace(/%3A/gi, ':')}/${rel}` : (glued ? bare : root) + rel);
  const bp = new URL(bare).pathname, inside = glued ? u.pathname === bp || u.pathname.startsWith(bp + ':') : u.pathname.startsWith(new URL(root).pathname);
  if (u.origin !== base.origin || !inside) throw new Error('Выход за пределы адреса сервиса запрещён');
  for (const [k, v] of Object.entries(query || {})) u.searchParams.set(k, String(v));
  if (auth.startsWith('query:')) u.searchParams.set(auth.slice(6), key);
  // Пробел — %20, а не «+»: 1С (OData, $filter=Description eq '…') на «+» отвечает 500. Настоящий «+» остаётся %2B.
  u.search = u.search.replace(/\+/g, '%20');
  return u;
}
// Что делает вызов. У сервисов «ключ в адресе» (Битрикс24, Телеграм) любой метод работает и запросом GET — значит,
// чтение и запись различаем по имени метода, а не по GET/POST: crm.deal.list — чтение, crm.deal.add — создание.
// Телеграм: методы, которые ломают бота или раздают доступ к группе. Письмо в группе может попросить агента их вызвать — нельзя.
const BOT_ADMIN = /^(logout|close|leavechat|setwebhook|deletewebhook|\w*invitelink|setmy\w*|deletemy\w*|setchat\w*|deletechat\w*|promotechatmember|banchat\w*|restrictchatmember|approvechatjoinrequest|declinechatjoinrequest)$/;
const B24_READ = new Set(['profile', 'scope', 'methods', 'method.get', 'server.time', 'user.current', 'app.info', 'feature.get']);
export function action(auth, name) {
  const n = String(name || '').toLowerCase().replace(/\.(json|xml)$/, '');
  if (auth === 'path:bot' && BOT_ADMIN.test(n)) return 'admin';
  if (auth === 'path:bot') return /^get/.test(n) ? 'read' : /^delete/.test(n) ? 'delete' : /^(edit|set|pin|unpin|ban|unban|restrict|promote|approve|decline|revoke)/.test(n) ? 'update' : 'create';
  if (n === 'batch') return 'batch';
  const last = n.split('.').pop();
  if (B24_READ.has(n) || /^(list|get|fields|search|find|items|types|current|info|count)/.test(last)) return 'read';
  if (/^(delete|remove|clear)/.test(last)) return 'delete';
  if (/^(update|set|bind|unbind|move|edit|change|rename|mark|reset|configure)/.test(last)) return 'update';
  return 'create';
}
const NEED = { create: ['POST'], update: ['PATCH', 'PUT'], delete: ['DELETE'] }, RU = { create: 'создаёт', update: 'меняет', delete: 'удаляет' };
// Проверка до запроса: метод разрешён, у «ключа в адресе» — имя метода по разрешению ученика, у Google — без очистки и
// перестройки таблицы. Ошибка — понятным текстом агенту.
// Google: «перестройку» таблицы (batchUpdate листов) не пускаем, кроме добавления новой вкладки (addSheet) — агенту
// нужно куда-то класть свой отчёт, а удалить или очистить чужое так нельзя.
export function onlyAddSheet(body) {
  let b = body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { return false; } }
  const r = b?.requests; return Array.isArray(r) && r.length > 0 && r.every((x) => x && typeof x === 'object' && Object.keys(x).length === 1 && x.addSheet && typeof x.addSheet === 'object');
}
// У «ключа в адресе» право на запись — по имени метода, а уходит запрос всегда GET или POST: Битрикс24 тело PATCH/PUT не
// читает («ID is not defined»), Телеграм тоже ждёт POST.
export const wire = (auth, method) => ((auth === 'path' || auth.startsWith('path:')) && method !== 'GET' ? 'POST' : method);
export function gate(auth, methods, method, path, name = NAME, body) {
  if (!methods.has(method)) throw new Error(`Метод ${method} для «${name}» не разрешён. Разрешено: ${[...methods].join(', ')}`);
  const p = String(path || '').split('?')[0].replace(/^\/+/, '');
  if (auth === 'path' || auth.startsWith('path:')) {
    if (!/^[A-Za-z0-9_.]+$/.test(p)) throw new Error(`Путь для «${name}» — одно имя метода, например crm.deal.list`);
    const act = action(auth, p);
    if (act === 'batch') throw new Error(`batch для «${name}» не разрешён: вызывайте методы по одному`);
    if (act === 'admin') throw new Error(`«${name}»: ${p} — служебный метод бота (вход, вебхук, права, приглашения). Агенту он не нужен и запрещён`);
    if (act !== 'read' && !NEED[act].some((m) => methods.has(m))) throw new Error(`«${name}»: ${p} ${RU[act]} данные, а ученик разрешил ${[...methods].some((m) => m !== 'GET') ? 'другое' : 'только чтение'}. Можно: ${[...methods].map((m) => ({ GET: 'читать', POST: 'создавать', PUT: 'менять', PATCH: 'менять', DELETE: 'удалять' })[m]).filter((v, i, a) => a.indexOf(v) === i).join(', ')}`);
  }
  if (auth === 'google' && method !== 'GET' && (/:(clear|batchclear\w*)$/i.test(p) || (/:batchupdate$/i.test(p) && !/(^|\/)values:batchupdate$/i.test(p) && !onlyAddSheet(body))))
    throw new Error(`«${name}»: очищать таблицу и менять её устройство (удалять и переименовывать листы, форматировать) агенту нельзя — только читать, добавлять строки, править значения и добавлять новую вкладку (batchUpdate с одним addSheet)`);
}
// 1С (OData): описание базы ($metadata) — мегабайты XML, агенту нужен один объект. Отдаём его поля коротко: имя — тип,
// у ссылок — на какой объект (Контрагент_Key → Catalog_Контрагенты), табличные части — тоже. Нет такого — похожие имена.
const attrs = (s) => Object.fromEntries([...s.matchAll(/([A-Za-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const short = (t) => t.replace(/StandardODATA\./g, '').replace(/Edm\./g, '');
export function entity(xml, want) {
  const w = String(want || '').trim(), types = [...xml.matchAll(/<(EntityType|ComplexType)\s+([^>]*?)\/?>([\s\S]*?)<\/\1>/g)].map((m) => ({ name: attrs(m[2]).Name, body: m[3] })).filter((x) => x.name);
  const ends = new Map(); for (const m of xml.matchAll(/<Association\s+([^>]*)>([\s\S]*?)<\/Association>/g)) { const e = [...m[2].matchAll(/<End\s+([^>]*?)\/?>/g)].map((x) => attrs(x[1])).find((x) => x.Role === 'End'); if (e) ends.set(attrs(m[1]).Name, short(e.Type || '')); }
  const top = (n) => !/_(RowType|RecordType)$/.test(n);
  const hit = types.filter((x) => x.name === w || (x.name.startsWith(w + '_') && /_(RowType|RecordType)$/.test(x.name)));
  if (!w || w === '*' || !hit.length) {
    const L = types.map((x) => x.name).filter((n) => top(n) && (!w || w === '*' || n.toLowerCase().includes(w.toLowerCase())));
    return !w || w === '*' ? `Объекты базы (${L.length}):\n${L.join(', ')}` : L.length ? `Объекта «${w}» нет. Похожие (${L.length}): ${L.slice(0, 80).join(', ')}` : `Объекта «${w}» нет и похожих тоже. Список всех: entity=*`;
  }
  return hit.map((x) => {
    const nav = new Map([...x.body.matchAll(/<NavigationProperty\s+([^>]*?)\/?>/g)].map((m) => attrs(m[1])).map((a) => [a.Name, ends.get(String(a.Relationship || '').replace(/^StandardODATA\./, ''))]));
    const props = [...x.body.matchAll(/<Property\s+([^>]*?)\/?>/g)].map((m) => attrs(m[1])).map((a) => { const ref = /_Key$/.test(a.Name) ? nav.get(a.Name.slice(0, -4)) : null; return `  ${a.Name} — ${short(a.Type || '')}${ref ? ' → ' + ref : ''}`; });
    return `${x.name}:\n${props.join('\n')}`;
  }).join('\n\n');
}
export function authHeaders(auth = AUTH, key = KEY) {
  if (!key || auth === 'none' || auth === 'path' || auth.startsWith('path:') || auth.startsWith('query:') || auth === 'google') return {};
  if (auth === 'bearer') return { Authorization: 'Bearer ' + key };
  if (auth === 'basic') return { Authorization: 'Basic ' + Buffer.from(key).toString('base64') };
  if (auth.startsWith('header:')) return { [auth.slice(7)]: key };
  return {};
}
// Google: ключ — файл служебного аккаунта (JSON). Подписываем пропуск и меняем его на доступ на час.
async function googleToken() {
  if (TOKEN && TOKEN.until > Date.now()) return TOKEN.value;
  let sa; try { sa = JSON.parse(KEY); } catch { throw new Error('Для Google в сейф кладётся файл служебного аккаунта целиком (JSON)'); }
  const { createSign } = await import('node:crypto'), b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT' }), claim = b64({ iss: sa.client_email, scope: ARG.scope || 'https://www.googleapis.com/auth/spreadsheets', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(sa.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }), signal: AbortSignal.timeout(20000) });
  const d = await r.json().catch(() => ({})); if (!r.ok || !d.access_token) throw new Error('Google не выдал доступ: ' + (d.error_description || d.error || r.status));
  TOKEN = { value: d.access_token, until: Date.now() + (d.expires_in - 120) * 1000 }; return TOKEN.value;
}

// --- ограничитель скорости ---
// Очередь на запрос: через сколько можно идти, или отказ (исчерпан час; сервис просил паузу надолго). Без побочных действий.
// Не чаще perMin за любые 60 секунд и не чаще 5 в секунду (у amoCRM предел 7/с): несколько запросов сразу идут почти без
// ожидания. Раньше запросы шли строго через 60/perMin секунд, и пятый из одновременных ждал дольше 10 секунд — Paperclip
// обрывает вызов инструмента на 10-й секунде (03.12: ответ Люси в группу оборвался). Ждать дольше WAIT_MAX не будем —
// сразу ответ «повторите через N с».
export const GAP = 200, WAIT_MAX = 7000;
export function reserve(st, now, perMin, perHour, name = NAME) {
  const s = { last: 0, pause: 0, ...st }; s.hour = (Array.isArray(st?.hour) ? st.hour : []).filter((t) => t > now - 3600000);
  if (s.pause > now + 30000) return { error: `«${name}» просил реже: следующий запрос можно через ${Math.ceil((s.pause - now) / 1000)} с`, state: s };
  if (s.hour.length >= perHour) return { error: `Предел: ${perHour} запросов к «${name}» в час. Следующий — через ${Math.ceil((s.hour[0] + 3600000 - now) / 60000)} мин. Похоже на перебор лишнего: сузьте запрос (фильтр, нужные поля).`, state: s };
  const minute = s.hour.filter((t) => t > now - 60000), full = minute.length >= perMin ? minute[minute.length - perMin] + 60000 : 0;
  const at = Math.max(now, s.last + GAP, s.pause, full);
  if (at - now > WAIT_MAX) return { error: `Слишком часто: не больше ${perMin} запросов к «${name}» в минуту. Повторите этот запрос через ${Math.ceil((at - now) / 1000)} с`, state: s };
  s.last = at; s.hour.push(at);
  return { wait: at - now, state: s };
}
// Состояние — файл на подключение, общий для всех запусков модуля; запись под замком (папка-замок, зависший снимается через 10 с)
const STATE_DIR = E.CANVAS_MCP_STATE || nodePath.join(os.tmpdir(), `canvas-api-limits-${process.getuid?.() ?? 'u'}`);
let stateOk = false;
function stateDir() {
  if (stateOk) return; fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 }); const st = fs.lstatSync(STATE_DIR);
  if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid()) || (st.mode & 0o077)) throw new Error(`Папка ограничителя ${STATE_DIR} чужая или открыта другим — запросы остановлены. Пусть нейросеть-строитель её удалит`);
  stateOk = true;
}
const STATE = nodePath.join(STATE_DIR, crypto.createHash('sha256').update(`${BASE?.href}|${NAME}`).digest('hex').slice(0, 16) + '.json');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function locked(fn) {
  stateDir(); const lock = STATE + '.lock';
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) { fs.rmdirSync(lock); continue; } } catch { continue; }
      if (i > 200) throw new Error('Ограничитель занят — повторите запрос'); await sleep(50);
    }
  }
  try { let st = {}; try { st = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { /* первый запрос */ } const r = fn(st); const tmp = `${STATE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(r.state), { mode: 0o600 }); fs.renameSync(tmp, STATE); return r; }
  finally { try { fs.rmdirSync(lock); } catch { /* уже снят */ } }
}
async function pace() { const r = await locked((st) => reserve(st, Date.now(), PER_MIN, PER_HOUR)); if (r.error) throw new Error(r.error); if (r.wait > 0) await sleep(r.wait); }
const hold = (ms) => locked((st) => ({ state: { ...st, pause: Math.max(st.pause || 0, Date.now() + ms) } }));

// Телеграм: файл из сообщения. Ссылка на файл содержит токен бота — агенту её не отдаём, скачиваем сами и отдаём
// содержимое: PDF — текстом (pdftotext из poppler-utils), фото — картинкой, текстовые файлы — текстом.
export const FILE_MAX = 10 * 1024 * 1024;
export function fileKind(b, name = '') {
  if (b.length > 4 && b.toString('latin1', 0, 4) === '%PDF') return { kind: 'pdf' };
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return { kind: 'image', mime: 'image/png' };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp' };
  if (/\.(txt|csv|json|xml|md|html?)$/i.test(name) && !b.subarray(0, 4096).includes(0)) return { kind: 'text' };
  return { kind: 'other' };
}
export function pdfText(buf) {
  return new Promise((ok, no) => {
    const p = spawn('pdftotext', ['-layout', '-enc', 'UTF-8', '-', '-'], { stdio: ['pipe', 'pipe', 'pipe'] }), out = [], t = setTimeout(() => p.kill('SIGKILL'), 20000);
    p.on('error', (e) => { clearTimeout(t); no(new Error(e.code === 'ENOENT' ? 'На сервере нет программы pdftotext (пакет poppler-utils) — PDF прочитать нечем' : e.message)); });
    p.stdout.on('data', (x) => out.push(x)); p.stdin.on('error', () => {}); p.stdin.end(buf);
    p.on('close', (code) => { clearTimeout(t); code === 0 ? ok(Buffer.concat(out).toString('utf8')) : no(new Error('PDF не читается (повреждён или защищён паролем)')); });
  });
}
export async function describeFile(buf, name, pdf = pdfText) {
  const f = fileKind(buf, name), head = `Файл ${nodePath.basename(name)} · ${Math.max(1, Math.round(buf.length / 1024))} КБ`;
  if (f.kind === 'pdf') { const t = (await pdf(buf)).replace(/[ \t]+\n/g, '\n').trim(); return { content: [{ type: 'text', text: t ? `${head} · PDF, текст:\n${t.slice(0, LIMIT)}` : `${head} · PDF без текста (скан). Попросите прислать фото счёта или PDF с текстом.` }] }; }
  if (f.kind === 'image') return buf.length > 5 * 1024 * 1024 ? { content: [{ type: 'text', text: `${head} · картинка больше 5 МБ — попросите прислать фото поменьше` }] } : { content: [{ type: 'text', text: `${head} · картинка ниже` }, { type: 'image', data: buf.toString('base64'), mimeType: f.mime }] };
  if (f.kind === 'text') return { content: [{ type: 'text', text: `${head}:\n${buf.toString('utf8').slice(0, LIMIT)}` }] };
  return { content: [{ type: 'text', text: `${head}: такой формат не читаю — нужен PDF, фото (JPG, PNG) или текстовый файл` }] };
}
async function fileContent(id) {
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(String(id || ''))) throw new Error('Нужен file_id из сообщения: document.file_id или file_id самого большого photo');
  await pace();
  const m = await fetch(buildUrl(BASE, 'getFile', { file_id: id }), { headers: { Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(30000) }), j = await m.json().catch(() => null);
  if (!j?.ok) return `HTTP ${m.status}\n${clean(JSON.stringify(j || {}))}`;
  const fp = String(j.result?.file_path || ''); if (!/^[A-Za-z0-9_\-./]+$/.test(fp) || fp.split('/').includes('..')) throw new Error('Телеграм вернул непонятный путь файла');
  if ((j.result.file_size || 0) > FILE_MAX) return `Файл ${Math.round(j.result.file_size / 1048576)} МБ — больше 10 МБ, не скачиваю`;
  const u = new URL(`${BASE.href.replace(/\/?$/, '/')}file/bot${encodeURIComponent(KEY).replace(/%3A/gi, ':')}/${fp}`); if (u.origin !== BASE.origin) throw new Error('Выход за пределы адреса сервиса запрещён');
  await pace();
  const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(60000) }); if (!r.ok) return `HTTP ${r.status}\nФайл не скачался`;
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > FILE_MAX) return 'Файл больше 10 МБ, не читаю';
  return describeFile(buf, fp);
}

async function request(args, again = true) {
  let { method = 'GET', path, query, body } = args;
  method = String(method).toUpperCase(); gate(AUTH, METHODS, method, path, NAME, body);
  const [pp, pq = ''] = String(path || '').split('?'), sp = new URLSearchParams(pq);
  const pick = method === 'GET' && /^\/*\$metadata$/i.test(pp) && (query?.entity !== undefined || sp.has('entity')) ? String(query?.entity ?? sp.get('entity')) : null;
  if (pick !== null) { query = { ...(query || {}) }; delete query.entity; sp.delete('entity'); path = pp + (sp.toString() ? '?' + sp : ''); }
  if (AUTH === 'path:bot' && method === 'GET' && pp.replace(/^\/+/, '') === 'getFileContent') return fileContent(query?.file_id ?? sp.get('file_id'));
  const u = buildUrl(BASE, path, query);
  await pace();
  const h = { Accept: 'application/json', ...authHeaders(), ...(AUTH === 'google' ? { Authorization: 'Bearer ' + (await googleToken()) } : {}) };
  let payload; if (body !== undefined && method !== 'GET') { payload = typeof body === 'string' ? body : JSON.stringify(body); h['Content-Type'] = typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json'; }
  const r = await fetch(u, { method: wire(AUTH, method), headers: h, body: payload, redirect: 'manual', signal: AbortSignal.timeout(30000) });
  if (r.status === 429) { // слишком часто: пауза для всех запусков этого подключения, один повтор, если пауза короткая
    const ra = Number(r.headers.get('retry-after')), ms = Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 5000, 60000);
    await hold(again ? ms : 60000); await r.body?.cancel().catch(() => {});
    if (again && ms <= 15000) return request(args, false);
    return `HTTP 429\n«${NAME}» просит реже. Модуль поставил паузу; повторите позже и запрашивайте меньше.`;
  }
  if (r.status >= 300 && r.status < 400) throw new Error(`Сервис ответил переадресацией (${r.status}) — переход на другой адрес запрещён`);
  let text = await r.text(); if (pick !== null && r.ok) text = entity(text, pick); text = clean(text); const cut = text.length > LIMIT; if (cut) text = text.slice(0, LIMIT);
  return `HTTP ${r.status}${cut ? ' (ответ обрезан)' : ''}\n${text}`;
}

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
async function handle(m) {
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'canvas-api', version: '0.3.0' } } });
  if (m.method === 'ping') return send({ jsonrpc: '2.0', id: m.id, result: {} });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [TOOL] } });
  if (m.method === 'tools/call') {
    if (m.params?.name !== 'request') return send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Нет такого инструмента' } });
    try { const r = await request(m.params.arguments || {}); return send({ jsonrpc: '2.0', id: m.id, result: typeof r === 'string' ? { content: [{ type: 'text', text: r }] } : { content: r.content.map((x) => (x.type === 'text' ? { ...x, text: clean(x.text) } : x)) } }); }
    catch (e) { return send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: clean(e.name === 'TimeoutError' ? 'Сервис не ответил за 30 секунд' : e.message) }] } }); }
  }
  if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Метод не поддерживается' } });
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()) && !process.env.CANVAS_MCP_IMPORT) {
  readline.createInterface({ input: process.stdin }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } handle(m).catch((e) => send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: clean(e.message) } })); });
}
export const TOOL_DEF = TOOL;
