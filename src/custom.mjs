// Папка доработок (/opt/agents-canvas-custom): формы Сейфа, образцы агентов и свои разделы — файлами, а не кодом.
// Серверный код из папки не исполняется никогда: холст только читает JSON и отдаёт вошедшему ученику файлы раздела (view.js, стили).
// scan() — чистая функция: ничего не пишет и не падает. Испорченный файл пропускается с пометкой, остальной холст работает.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { spawnSync } from 'node:child_process';
import { AIKEY } from './paperclip.mjs';

export const CUSTOM_DIR = '/opt/agents-canvas-custom';
export const ICONS = ['robot', 'pen', 'search', 'chart', 'mail', 'check', 'coin', 'image', 'chat', 'doc', 'cal', 'bell', 'cart', 'people', 'gear', 'lock', 'eye', 'list', 'log', 'board', 'send', 'task', 'link', 'save', 'server'];
export const LIM = { json: 64 * 1024, file: 200 * 1024, files: 10, keys: 30, templates: 100, sections: 6, record: 16 * 1024, maxRecords: 1000, maxRecordsCap: 5000, total: 20000, totalBytes: 50 * 1024 * 1024, page: 200, pageMax: 1000 };
export const BUILTIN_KINDS = ['google', 'amo', 'bitrix', 'onec', 'mail', 'other'];
export const FILE_RE = /^[a-z0-9][a-z0-9_.-]{0,60}\.(js|css)$/;
const FIX = 'исправьте файл, потом systemctl restart agents-canvas';
const QUIET = new Set(['README.md', '.git', '.keep', '.gitignore']); // служебное: пропускаем молча
const KEYID = /^[a-z][a-z0-9-]{1,30}$/, TPLID = /^[a-z0-9][a-z0-9-]{1,40}$/, SECID = /^[a-z][a-z0-9-]{1,30}$/, FIELD = /^[a-z][a-zA-Z0-9_]{0,39}$/, KEYNAME = /^[a-zA-Z0-9_.-]{2,120}$/;
const AUTH_OK = /^(bearer|basic|path|header:[A-Za-z0-9-]{1,60}|query:[A-Za-z0-9_-]{1,60})$/;
const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

class Err extends Error {}
const bad = (m) => { throw new Err(m); };
export const internalHost = (h) => { const x = String(h).toLowerCase(); return !x.includes('.') || x.startsWith('[') || /^(localhost$|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x) || /\.(local|internal|localhost|lan)$/.test(x); };

// Строка из файла: обязательна (req) или нет; обрезать не даём — слишком длинное это ошибка
const text = (o, k, max, req = false) => {
  const v = o[k]; if (v === undefined || v === null || v === '') { if (req) bad(`«${k}» нужно заполнить`); return undefined; }
  if (typeof v !== 'string') bad(`«${k}» — это текст`); const t = v.trim(); if (!t) { if (req) bad(`«${k}» нужно заполнить`); return undefined; }
  if (t.length > max) bad(`«${k}» — не длиннее ${max} знаков`); return t;
};
const obj = (o, k) => { const v = o[k]; if (v === undefined) return undefined; if (!v || typeof v !== 'object' || Array.isArray(v)) bad(`«${k}» — это объект { … }`); return v; };
const bool = (o, k) => { const v = o[k]; if (v === undefined) return undefined; if (typeof v !== 'boolean') bad(`«${k}» — true или false`); return v; };
const lines = (o, k) => { const v = o[k]; if (v === undefined) return undefined; if (!Array.isArray(v) || v.length > 10 || v.some((x) => typeof x !== 'string' || !x.trim() || x.length > 500)) bad(`«${k}» — список до 10 строк, каждая до 500 знаков`); return v.map((x) => x.trim()); };
const lab = (o, k) => { const v = obj(o, k); if (!v) return undefined; const r = {}; const l = text(v, 'label', 60), p = text(v, 'placeholder', 120); if (l) r.label = l; if (p) r.placeholder = p; return r; };
const icon = (o, dflt, warns) => { const v = o.icon; if (v === undefined || v === '') return dflt; if (typeof v === 'string' && ICONS.includes(v)) return v; warns.push(`«icon»: значка «${String(v).slice(0, 30)}» нет, показан «${dflt}». Есть: ${ICONS.join(', ')}`); return dflt; };
const noExtra = (o, known) => { const x = Object.keys(o).filter((k) => !known.includes(k)); return x.length ? `неизвестные поля пропущены: ${x.slice(0, 5).join(', ')}` : ''; };

function httpsUrl(s, what, allowSite) {
  const bads = () => bad(`«${what}» — только https:// и адрес в интернете`);
  if (typeof s !== 'string') bads(); const n = (s.match(/\{site\}/g) || []).length;
  if (n && !allowSite) bads(); if (n > 1) bad(`«${what}»: {site} допускается один раз`);
  if (n && !/^https:\/\/\{site\}(?=[/?#]|$)/.test(s)) bad(`«${what}»: {site} — только на месте адреса сайта, например https://{site}/api/v5`);
  let u; try { u = new URL(s.replace('{site}', 'site.example.com')); } catch { bads(); }
  if (u.protocol !== 'https:' || internalHost(u.hostname) || u.username || u.password) bads();
  return s.length > 300 ? bad(`«${what}» — не длиннее 300 знаков`) : s;
}

// ---------- формы Сейфа ----------
function keyForm(id, j, warns) {
  if (j.id !== undefined && j.id !== id) bad('«id» не совпадает с именем файла');
  if (BUILTIN_KINDS.includes(id)) bad('такая форма уже есть в холсте — назовите файл иначе');
  const f = { id, title: text(j, 'title', 40, true), sub: text(j, 'sub', 80) || '', icon: icon(j, 'lock', warns) };
  const key = text(j, 'key', 120) || id; if (!KEYNAME.test(key) || AIKEY.test(key)) bad('«key» — латиница, цифры, точка, дефис, от 2 знаков'); f.key = key;
  f.auth = text(j, 'auth', 80, true); if (!AUTH_OK.test(f.auth)) bad('«auth» — bearer, basic, path, header:Имя или query:имя');
  f.url = httpsUrl(j.url ?? bad('«url» нужно заполнить'), 'url', true);
  if (f.url.includes('{site}')) {
    const s = obj(j, 'site') || bad('«site» нужно заполнить: в «url» есть {site}'), d = s.domains;
    if (!Array.isArray(d) || d.length < 1 || d.length > 5 || d.some((x) => typeof x !== 'string' || !DOMAIN.test(x) || internalHost(x))) bad('«site.domains» — от 1 до 5 доменов вида example-crm.ru');
    f.site = { label: text(s, 'label', 60) || 'Адрес вашего аккаунта', placeholder: text(s, 'placeholder', 120) || '', domains: d };
  } else if (j.site !== undefined) warns.push('«site» не нужен: в «url» нет {site}');
  const pm = j.perMinute; if (pm !== undefined) { if (!Number.isInteger(pm) || pm < 1 || pm > 600) bad('«perMinute» — целое число от 1 до 600'); } f.perMinute = pm ?? 60;
  if (f.auth === 'basic') { f.login = lab(j, 'login') || {}; f.password = lab(j, 'password') || {}; } else f.token = lab(j, 'token') || {};
  for (const k of ['how', 'lost']) { const v = lines(j, k); if (v) f[k] = v; }
  const c = obj(j, 'check');
  if (c) {
    const p = text(c, 'path', 300, true); if (p.startsWith('/') || p.includes('..') || p.includes('://') || p.startsWith('//')) bad('«check.path» — относительный путь, без «..» и адреса сайта');
    const q = obj(c, 'query') || {}, qs = Object.entries(q); if (qs.length > 10 || qs.some(([k, v]) => typeof v !== 'string' || k.length > 60 || v.length > 200)) bad('«check.query» — до 10 пар «имя»: «значение»');
    f.check = { path: p, query: q, ok: text(c, 'ok', 120) || '' };
  }
  const l = text(j, 'link', 300); if (l) f.link = httpsUrl(l, 'link', true);
  const x = noExtra(j, ['id', 'title', 'sub', 'icon', 'key', 'auth', 'url', 'site', 'perMinute', 'token', 'login', 'password', 'how', 'lost', 'check', 'link']); if (x) warns.push(x);
  return f;
}

// ---------- образцы агентов ----------
function template(id, j, warns) {
  if (j.id !== undefined && j.id !== id) bad('«id» не совпадает с именем файла');
  const t = { id, name: text(j, 'name', 60, true), title: text(j, 'title', 80) || '', brief: text(j, 'brief', 4000, true), icon: icon(j, 'robot', warns), area: text(j, 'area', 60) || '', search: bool(j, 'search') ?? false, note: text(j, 'note', 400) || '', connections: [] };
  if (j.connections !== undefined) {
    if (!Array.isArray(j.connections) || j.connections.length > 10) bad('«connections» — список до 10 подключений');
    t.connections = j.connections.map((c, i) => {
      if (!c || typeof c !== 'object' || Array.isArray(c)) bad(`«connections[${i}]» — это объект { … }`);
      const key = text(c, 'key', 120); if (key && (!KEYNAME.test(key) || AIKEY.test(key))) bad(`«connections[${i}].key» — латиница, цифры, точка, дефис`);
      return { service: text(c, 'service', 80, true), key: key || '', why: text(c, 'why', 200) || '', write: bool(c, 'write') ?? false };
    });
  }
  const x = noExtra(j, ['id', 'name', 'title', 'brief', 'icon', 'area', 'connections', 'search', 'note']); if (x) warns.push(x);
  return t;
}

// ---------- разделы ----------
const TYPES = ['text', 'number', 'select', 'date', 'bool'];
function sectionDef(id, j, warns) {
  if (j.id !== undefined && j.id !== id) bad('«id» не совпадает с именем папки');
  const s = { id, title: text(j, 'title', 20, true), icon: icon(j, 'board', warns), about: text(j, 'about', 400) || '', fields: [] };
  const o = j.order; if (o !== undefined && (!Number.isInteger(o) || o < 0 || o > 999)) bad('«order» — целое число от 0 до 999'); s.order = o ?? 100;
  const m = j.maxRecords; if (m !== undefined && (!Number.isInteger(m) || m < 1 || m > LIM.maxRecordsCap)) bad(`«maxRecords» — целое число от 1 до ${LIM.maxRecordsCap}`); s.maxRecords = m ?? LIM.maxRecords;
  if (j.fields !== undefined) {
    if (!Array.isArray(j.fields) || j.fields.length > 30) bad('«fields» — список до 30 полей');
    const seen = new Set();
    for (const [i, f] of j.fields.entries()) {
      const at = `fields[${i}]`; if (!f || typeof f !== 'object' || Array.isArray(f)) bad(`«${at}» — это объект { … }`);
      if (typeof f.id !== 'string' || !FIELD.test(f.id)) bad(`«${at}.id» — латиница, начинается с буквы, до 40 знаков`); if (seen.has(f.id)) bad(`«${at}.id»: «${f.id}» повторяется`); seen.add(f.id);
      if (!TYPES.includes(f.type)) bad(`«${at}.type» — ${TYPES.join(', ')}`);
      const d = { id: f.id, title: text(f, 'title', 60, true), type: f.type }; if (f.required !== undefined) d.required = bool(f, 'required');
      if (f.type === 'text') { const mx = f.max ?? 1000; if (!Number.isInteger(mx) || mx < 1 || mx > 8000) bad(`«${at}.max» — число от 1 до 8000`); d.max = mx; }
      if (f.type === 'number') for (const k of ['min', 'max']) if (f[k] !== undefined) { if (typeof f[k] !== 'number' || !Number.isFinite(f[k])) bad(`«${at}.${k}» — число`); d[k] = f[k]; }
      if (f.type === 'select') { const op = f.options; if (!Array.isArray(op) || op.length < 1 || op.length > 30 || op.some((x) => typeof x !== 'string' || !x || x.length > 60)) bad(`«${at}.options» — от 1 до 30 строк до 60 знаков`); d.options = op; }
      s.fields.push(d);
    }
  }
  return s;
}

// ---------- проход по папке ----------
const empty = () => ({ exists: false, keys: [], templates: [], sections: [], items: [], sig: '' });
const syntaxCache = new Map();
function syntax(src, key) {
  if (syntaxCache.has(key)) return syntaxCache.get(key);
  // Обычный node --check пропускает ESM с ошибкой молча; через stdin и --input-type=module ловит. Код при этом не запускается
  const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: src, timeout: 5000, encoding: 'utf8' });
  let res = null;
  if (!r.error && r.status !== 0) { const e = String(r.stderr || ''), ln = e.match(/\[stdin\]:(\d+)/)?.[1], m = e.match(/^(\w*Error: .*)$/m)?.[1] || 'ошибка в коде'; res = `${m}${ln ? ` (строка ${ln})` : ''}`; }
  if (syntaxCache.size > 200) syntaxCache.clear(); syntaxCache.set(key, res); return res;
}
export function scan(dir) {
  const R = empty(), seen = [], add = (level, file, what, fix = '') => R.items.push({ level, file, what, fix });
  try {
    if (!dir) return R;
    let st; try { st = fs.lstatSync(dir); } catch { return R; }
    if (!st.isDirectory()) { add('bad', '', `${dir} — не папка`, 'папка доработок должна быть обычной папкой'); return R; }
    R.exists = true;
    const stat = (abs, rel) => { const s = fs.lstatSync(abs); seen.push(`${rel}|${s.size}|${s.mtimeMs}|${s.isSymbolicLink() ? 'l' : s.isDirectory() ? 'd' : 'f'}`); return s; };
    // Прочитать файл с проверками: не ссылка, обычный файл, не больше лимита, права на чтение
    const readFile = (abs, rel, limit) => {
      const s = stat(abs, rel); if (s.isSymbolicLink()) bad('это ссылка, а не файл — ссылки холст не читает');
      if (!s.isFile()) bad('это не файл'); if (s.size > limit) bad(`файл больше ${Math.round(limit / 1024)} КБ`);
      try { return fs.readFileSync(abs, 'utf8'); } catch (e) { if (e.code === 'EACCES' || e.code === 'EPERM') bad('не читается: нет прав'); throw e; }
    };
    const permFix = (e) => (/нет прав/.test(e.message) ? 'chmod -R a+rX /opt/agents-canvas-custom' : FIX);
    // Ошибка чтения одного файла или папки раздела (нет прав, файл исчез) — пометка у этого файла, остальная папка работает
    const why = (e) => (e instanceof Err ? e.message : e?.code === 'EACCES' || e?.code === 'EPERM' ? 'не читается: нет прав' : `не читается: ${e?.message || e}`);
    const readJson = (abs, rel) => { const t = readFile(abs, rel, LIM.json); try { const j = JSON.parse(t); if (!j || typeof j !== 'object' || Array.isArray(j)) bad('в файле должен быть один объект { … }'); return j; } catch (e) { if (e instanceof Err) throw e; bad(`битый JSON: ${e.message}`); } };
    let top; try { top = fs.readdirSync(dir).sort(); } catch (e) { add('bad', '', `Папка доработок не читается: ${e.code === 'EACCES' ? 'нет прав' : e.message}`, 'chmod -R a+rX /opt/agents-canvas-custom'); return R; }
    for (const n of top) {
      if (QUIET.has(n)) continue;
      if (!['keys', 'agents', 'sections'].includes(n)) { try { stat(path.join(dir, n), n); } catch { /* исчез */ } add('warn', n, 'холст не знает, что это — пропущено'); }
    }
    // Список файлов подпапки (одна ступень); ссылка вместо папки — пропуск с пометкой
    const list = (name) => {
      if (!top.includes(name)) return []; const abs = path.join(dir, name);
      try { const s = stat(abs, name); if (s.isSymbolicLink() || !s.isDirectory()) { add('bad', name, 'это не папка (или ссылка) — пропущена', FIX); return []; } return fs.readdirSync(abs).sort(); }
      catch (e) { add('bad', name, e.code === 'EACCES' ? 'не читается: нет прав' : `не читается: ${e.message}`, 'chmod -R a+rX /opt/agents-canvas-custom'); return []; }
    };
    const jsonKind = (sub, re, limit, label, build) => {
      for (const n of list(sub)) {
        const rel = `${sub}/${n}`; if (QUIET.has(n)) continue;
        if (!n.endsWith('.json')) { try { stat(path.join(dir, rel), rel); } catch { /* исчез */ } add('warn', rel, 'холст не знает, что это — пропущено'); continue; }
        const id = n.slice(0, -5);
        try {
          if (!re.test(id)) bad(`имя файла «${id}» не подходит: латиница, цифры, дефис`);
          const warns = [], j = readJson(path.join(dir, rel), rel), d = build(id, j, warns);
          if (R[sub === 'keys' ? 'keys' : 'templates'].length >= limit) bad(`больше ${limit} файлов — лишний пропущен`);
          R[sub === 'keys' ? 'keys' : 'templates'].push({ ...d, file: rel }); add('ok', rel, `${label} «${sub === 'agents' ? d.name : d.title}»`); for (const w of warns) add('warn', rel, w);
        } catch (e) { const m = why(e); add('bad', rel, m, permFix({ message: m })); }
      }
    };
    jsonKind('keys', KEYID, LIM.keys, 'Форма Сейфа', keyForm);
    jsonKind('agents', TPLID, LIM.templates, 'Образец агента', template);
    for (const n of list('sections')) {
      const rel = `sections/${n}`; if (QUIET.has(n)) continue;
      try {
        const abs = path.join(dir, rel), s = stat(abs, rel);
        if (s.isSymbolicLink()) bad('это ссылка, а не папка — ссылки холст не читает');
        if (!s.isDirectory()) { add('warn', rel, 'холст не знает, что это — пропущено'); continue; }
        if (!SECID.test(n)) bad(`имя папки «${n}» не подходит: латиница, цифры, дефис`);
        const names = fs.readdirSync(abs).sort().filter((x) => !QUIET.has(x));
        if (names.length > LIM.files) bad(`в разделе больше ${LIM.files} файлов`);
        const warns = [], files = [];
        for (const f of names) {
          const fr = `${rel}/${f}`, fs_ = stat(path.join(abs, f), fr);
          if (fs_.isSymbolicLink()) bad(`${f}: это ссылка, а не файл — ссылки холст не читает`);
          if (fs_.isDirectory()) { warns.push(`${f}: подпапки не читаются — пропущена`); continue; }
          if (f === 'section.json') continue;
          if (!FILE_RE.test(f)) { warns.push(`${f}: холст не знает, что это — пропущено`); continue; }
          files.push(f);
        }
        if (!names.includes('section.json')) bad('нет файла section.json');
        if (!files.includes('view.js')) bad('нет файла view.js — без него раздел нечем нарисовать');
        const def = sectionDef(n, readJson(path.join(abs, 'section.json'), `${rel}/section.json`), warns), src = readFile(path.join(abs, 'view.js'), `${rel}/view.js`, LIM.file);
        for (const f of files) if (f !== 'view.js') { const fs2 = fs.lstatSync(path.join(abs, f)); if (fs2.size > LIM.file) bad(`${f}: файл больше ${Math.round(LIM.file / 1024)} КБ`); }
        const err = syntax(src, crypto.createHash('sha256').update(src).digest('hex')); if (err) bad(`view.js: ${err}`);
        if (R.sections.length >= LIM.sections) bad(`больше ${LIM.sections} разделов — лишний пропущен`);
        R.sections.push({ ...def, files, v: crypto.createHash('sha256').update(src).digest('hex').slice(0, 8), file: rel }); add('ok', rel, `Раздел «${def.title}»`); for (const w of warns) add('warn', rel, w);
      } catch (e) { const m = why(e); add('bad', rel, m, permFix({ message: m })); }
    }
    R.sections.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'ru'));
    R.sig = crypto.createHash('sha256').update(seen.join('\n')).digest('hex');
  } catch (e) { return { ...empty(), exists: R.exists, items: [{ level: 'bad', file: '', what: `Папка доработок не прочиталась: ${e.message}`, fix: 'canvas custom check; journalctl -u agents-canvas -n 50 --no-pager' }] }; }
  return R;
}

// ---------- запись раздела ----------
const DEPTH = 6;
function shape(v, d, Bad) {
  if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) { if (typeof v === 'number' && !Number.isFinite(v)) throw new Bad('В записи есть недопустимое число'); return; }
  if (d > DEPTH) throw new Bad(`Запись вложена глубже ${DEPTH} уровней`);
  if (Array.isArray(v)) { if (v.length > 1000) throw new Bad('В записи слишком длинный список'); for (const x of v) shape(x, d + 1, Bad); return; }
  if (typeof v !== 'object') throw new Bad('В записи есть значение, которое нельзя сохранить');
  const k = Object.keys(v); if (k.length > 100) throw new Bad('В объекте записи больше 100 ключей'); if (k.includes('__proto__')) throw new Bad('Поле «__proto__» в записи недопустимо'); for (const x of k) shape(v[x], d + 1, Bad);
}
const empt = (v) => v === undefined || v === null || v === '' || (typeof v === 'string' && !v.trim());
// Привести запись к полям раздела. prev — прежнее содержимое: тогда data дописывается к нему (null убирает поле)
export function cleanRecord(section, data, Bad, prev) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Bad('Запись — это объект { "поле": "значение" }');
  let d = data; if (Object.hasOwn(data, '__proto__')) throw new Bad('Поле «__proto__» в записи недопустимо');
  if (prev) { d = { ...prev }; for (const [k, v] of Object.entries(data)) { if (v === null) delete d[k]; else d[k] = v; } }
  shape(d, 1, Bad);
  for (const f of section.fields || []) {
    const v = d[f.id];
    if (empt(v)) { delete d[f.id]; if (f.required) throw new Bad(`Заполните: ${f.title}`); continue; }
    if (f.type === 'number') {
      const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.')); if (!Number.isFinite(n) || (typeof v === 'string' && !/^\s*[-+]?\d*[.,]?\d+(e[-+]?\d+)?\s*$/i.test(v))) throw new Bad(`${f.title}: нужно число`);
      if (f.min !== undefined && n < f.min) throw new Bad(`${f.title}: не меньше ${f.min}`); if (f.max !== undefined && n > f.max) throw new Bad(`${f.title}: не больше ${f.max}`); d[f.id] = n;
    } else if (f.type === 'bool') {
      const t = typeof v === 'string' ? v.trim().toLowerCase() : v; if (t === true || t === 'true' || t === 'да') d[f.id] = true; else if (t === false || t === 'false' || t === 'нет') d[f.id] = false; else throw new Bad(`${f.title}: да или нет`);
    } else if (f.type === 'date') {
      const t = String(v).trim(); if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d\d:?\d\d)?)?$/.test(t) || Number.isNaN(Date.parse(t))) throw new Bad(`${f.title}: дата вида 2026-12-31`); d[f.id] = t;
    } else if (f.type === 'select') {
      if (!f.options.includes(String(v))) throw new Bad(`${f.title}: выберите из списка (${f.options.join(', ')})`); d[f.id] = String(v);
    } else {
      if (typeof v === 'object') throw new Bad(`${f.title}: нужен текст`); const t = String(v); if (t.length > f.max) throw new Bad(`${f.title}: не длиннее ${f.max} знаков`); d[f.id] = t;
    }
  }
  if (Buffer.byteLength(JSON.stringify(d)) > LIM.record) throw new Bad(`Запись больше ${LIM.record / 1024} КБ`, 413);
  return d;
}

export class Custom {
  constructor(dir = '') { this.dir = dir || ''; this.enabled = !!dir; this.active = scan(this.dir); }
  key(id) { return this.active.keys.find((k) => k.id === id) || null; }
  template(id) { return this.active.templates.find((t) => t.id === id) || null; }
  section(id) { return this.active.sections.find((s) => s.id === id) || null; }
  fresh() { return scan(this.dir); }
  stale(fresh = this.fresh()) { return this.active.sig !== fresh.sig; }
  bad(r = this.active) { return r.items.filter((x) => x.level === 'bad').length; }
  summary() { const a = this.active; return { keys: a.keys.length, templates: a.templates.length, sections: a.sections.length, bad: this.bad() }; }
}
