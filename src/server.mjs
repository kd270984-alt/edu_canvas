// Холст агентов: один процесс Node без зависимостей. Слушает только 127.0.0.1; наружу — через туннель или Caddy.
// Два входа: человек в браузере (кука) и нейросеть-строитель (ключ строителя, /api/b/*). Ученик рисует черновики и пишет
// пожелания, строит нейросеть. Ученику оставлены выключатели (стоп-кран), задача агенту и ключи в сейф.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { Store, draftId } from './store.mjs'; import { Paperclip, PaperclipError, AIKEY, repairLegacy } from './paperclip.mjs'; import { Engine, journal } from './engine.mjs'; import { Host } from './host.mjs';
import { Bad, str, opt, ID, areaSpot, nodeSpot } from './util.mjs'; import { builderRoutes, silent } from './builder.mjs'; import { KINDS, kindOf, parse as keyParse, check as keyCheck } from './keys.mjs'; import { Custom, cleanRecord, LIM, FILE_RE, CUSTOM_DIR } from './custom.mjs'; import { Handoffs } from './handoff.mjs'; import { Connector } from './connect.mjs'; import { AiLogin } from './ai.mjs'; import { Schedules } from './schedule.mjs'; import { Servers } from './servers.mjs'; import { runCheck, budget } from './check.mjs'; import { Crm } from './crm.mjs'; import { pendingQuestion, answerIssue } from './ask.mjs'; import { ASKABLE } from './engine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8' };
const RAW = Symbol('raw');
// Картинка агента: только PNG, JPEG и WebP, узнаём по первым байтам, а не по словам браузера. SVG нельзя: в нём бывает код.
export function pictureType(b) {
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const KEYNAME = /^[a-zA-Z0-9_.-]{2,120}$/;
// Пауза перед следующей попыткой входа после n ошибок подряд: до 5 — без паузы, дальше 1, 2, 4, 8, 16, 30 с
export const loginPause = (n) => (n < 5 ? 0 : Math.min(1000 * 2 ** (n - 5), 30000));

export function createApp({ store, pc, engine, host, themesDir = path.join(ROOT, 'themes'), webDir = path.join(ROOT, 'web'), guideFile = path.join(ROOT, 'docs', 'BUILDER.md'), secure = false, setupFile = '', builderFile = '', handoffs = null, onCrm = null, servers = null, root = ROOT, customDir = '', devGuideFile = path.join(ROOT, 'docs', 'DEV.md') }) {
  const fails = new Map(); // логин+адрес → {n, until}
  if (!store.one('select id from users limit 1') && !store.meta('setup')) {
    const code = crypto.randomBytes(12).toString('base64url'); store.meta('setup', crypto.createHash('sha256').update(code).digest('hex'));
    if (setupFile) fs.writeFileSync(setupFile, code + '\n', { mode: 0o600 });
  }
  // Ключ строителя: в базе только его отпечаток, сам ключ — в файле, который читает команда canvas на сервере
  if (builderFile && (!store.meta('builder') || !fs.existsSync(builderFile))) {
    const t = 'cb_' + crypto.randomBytes(24).toString('base64url'); store.meta('builder', crypto.createHash('sha256').update(t).digest('hex'));
    fs.writeFileSync(builderFile, t + '\n', { mode: 0o600 });
  }
  const routes = [];
  const on = (m, re, fn, open = false) => routes.push({ m, re, fn, open });
  const cookie = (req) => Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]))['canvas_s'];
  const setCookie = (res, v, age) => res.setHeader('Set-Cookie', `canvas_s=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`);
  const send = (res, d, s = 200) => { const b = Buffer.from(JSON.stringify(d)); res.writeHead(s, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b); };
  const read = (req) => new Promise((ok, no) => { let n = 0; const c = []; req.on('data', (x) => { n += x.length; if (n > 262144) { no(new Bad('Слишком большой запрос', 413)); req.destroy(); } else c.push(x); }); req.on('end', () => { try { const t = Buffer.concat(c).toString('utf8'); ok(t ? JSON.parse(t) : {}); } catch { no(new Bad('Непонятный запрос')); } }); req.on('error', no); });
  const builderOk = (req) => { const t = String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''), w = store.meta('builder') || ''; if (!t || !w) return false; const h = crypto.createHash('sha256').update(t).digest('hex'); return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(w)); };

  // --- общее для обоих входов ---
  const known = (id) => { const a = engine.view().agents.find((x) => x.id === id); if (!a) throw new Bad('Такого агента нет', 404); return a; };
  const card = (id) => { const n = store.node(id); if (n && n.kind === 'draft') return { draft: true, node: n, name: n.name }; const a = known(id); return { draft: false, node: n, agent: a, name: a.name }; };
  const area = (id) => { const a = store.one('select * from areas where id=?', id); if (!a) throw new Bad('Такой области нет', 404); return a; };
  // Карточку ставим в свободное место области; область при нужде растёт вниз
  const placeIn = (areaId) => { if (!areaId) return { x: 0, y: 0 }; const a = area(areaId), s = nodeSpot(a, store.all('select * from nodes')); if (s.need > a.h) store.saveArea({ ...a, h: s.need }); return { x: s.x, y: s.y }; };
  // Новый холст (ни областей, ни карточек) получает заготовку: область «Продажи» и в ней черновик «Поисковик» — для шага «Первый агент».
  // Один раз: после этого, даже если ученик всё удалил, не возвращаем
  const starter = () => {
    if (store.meta('starter')) return; store.meta('starter', '1');
    if (store.one('select 1 x from areas') || store.one('select 1 x from nodes')) return;
    const a = store.saveArea({ title: 'Продажи', note: '', ...areaSpot([], 560, 320), w: 560, h: 320, status: 'draft' }, 'холст'), pos = placeIn(a.id);
    const n = store.saveNode({ agent_id: draftId(), area_id: a.id, ...pos, name: 'Поисковик', title: 'Ищет компании', brief: '', icon: 'robot' });
    store.run('update nodes set by=? where agent_id=?', 'холст', n.agent_id); store.log('холст', 'заготовка: область «Продажи» и черновик «Поисковик»', a.title);
  };
  const custom = new Custom(customDir), connector = new Connector({ store, pc, engine, custom }), ai = new AiLogin({ store, pc, engine }), sched = new Schedules({ store, pc, engine }), crm = new Crm({ store, pc, engine, connector });
  onCrm?.(crm);
  engine.after?.('slow', () => connector.ownAll().catch(() => {})); // старые подключения, открытые всей компании
  servers ||= new Servers({ store, dataDir: path.dirname(builderFile || setupFile || path.join(ROOT, 'data', '-')) });
  const version = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch { return '?'; } })();
  const check = () => runCheck({ engine, host, pc, servers, connector, root, store, custom });
  // Образец агента для черновика: поля образца подставляются, что передали явно — важнее
  const fromTemplate = (b) => { const id = String(b.template || '').trim(); if (!id) return { name: b.name, title: b.title, brief: b.brief, icon: b.icon, template: '' }; const t = custom.template(id); if (!t) throw new Bad('Такого образца нет'); return { name: b.name || t.name, title: b.title ?? t.title, brief: b.brief ?? t.brief, icon: b.icon || t.icon, template: t.id }; };
  // Записи своих разделов: один набор правил и для ученика (кука), и для нейросети (ключ строителя)
  const section = (sid) => custom.section(sid) || (() => { throw new Bad('Такого раздела нет', 404); })();
  const recOf = (sid, n) => { const r = store.record(sid, +n); if (!r) throw new Bad('Такой записи нет', 404); return r; };
  // Замена и дописывание тоже держат общий предел 50 МБ: запись могла вырасти
  const save = (sid, n, cur, data) => { const st = store.recordStats(), grow = Buffer.byteLength(JSON.stringify(data)) - Buffer.byteLength(JSON.stringify(cur.data)); if (grow > 0 && st.bytes + grow > LIM.totalBytes) throw new Bad('В разделах холста слишком много записей: уберите ненужные', 409); return store.saveRecord(sid, +n, data); };
  const records = {
    list(sid, url) { const sec = section(sid), q = url.searchParams; return { ...store.records(sid, { limit: q.get('limit') || LIM.page, offset: q.get('offset') || 0 }), max: sec.maxRecords }; },
    add(sid, body, who) {
      const sec = section(sid), data = cleanRecord(sec, body.data, Bad), st = store.recordStats();
      if ((st.sections[sid]?.n || 0) >= sec.maxRecords) throw new Bad(`В разделе уже ${sec.maxRecords} записей — это предел`, 409);
      if (st.n >= LIM.total || st.bytes + Buffer.byteLength(JSON.stringify(data)) > LIM.totalBytes) throw new Bad('В разделах холста слишком много записей: уберите ненужные', 409);
      return store.addRecord(sid, data, who);
    },
    put(sid, n, body) { const sec = section(sid), cur = recOf(sid, n); return save(sid, n, cur, cleanRecord(sec, body.data, Bad)); },
    patch(sid, n, body) { const sec = section(sid), cur = recOf(sid, n); return save(sid, n, cur, cleanRecord(sec, body.data, Bad, cur.data)); },
    remove(sid, n, who, only) {
      const sec = section(sid), r = recOf(sid, n); if (only && r.by !== only) throw new Bad('Эту запись удаляет ученик в разделе', 409);
      store.dropRecord(sid, +n); store.log(who, 'удалена запись раздела', `${sec.title} · №${n}`); return { ok: true };
    },
  };
  // Правила доработок (docs/DEV.md): без шапки — ученику; нейросети шапка с числом подхваченного
  const devText = () => (fs.existsSync(devGuideFile) ? fs.readFileSync(devGuideFile, 'utf8') : '');
  const devGuide = () => { const a = custom.active, bad = custom.bad(); return `Холст ${version} — доработки (правила этой версии; правила стройки агентов — canvas guide)\n` + (a.exists ? `Папка доработок: ${custom.dir} · подхватилось: форм Сейфа ${a.keys.length}, образцов ${a.templates.length}, разделов ${a.sections.length}; пропущено ${bad} (canvas custom check)` : 'Папки доработок нет — поставьте холст заново (install.sh создаст её)') + '\n\n' + devText(); };
  const ctx = { custom, store, pc, engine, known, card, area, placeIn, Bad, handoffs, connector, ai, sched, crm, servers, check, version, fromTemplate, records, devGuide };
  engine.after?.('slow', () => sched.heal(engine.s?.routines).catch(() => {}));

  // --- вход ---
  on('GET', /^\/api\/me$/, (c) => ({ user: c.user, setup: !store.one('select id from users limit 1'), theme: theme() }), true);
  on('POST', /^\/api\/setup$/, (c) => {
    if (store.one('select id from users limit 1')) throw new Bad('Владелец уже есть', 403);
    const h = crypto.createHash('sha256').update(String(c.body.code || '').trim()).digest('hex'), w = store.meta('setup') || '';
    if (h.length !== w.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(w))) throw new Bad('Код установки не подошёл', 403);
    const login = str(c.body.login, 40, 'логин').toLowerCase(); if (!/^[a-z0-9._-]+$/.test(login)) throw new Bad('Логин: латиница, цифры, точка, дефис');
    if (String(c.body.password || '').length < 10) throw new Bad('Пароль: не короче 10 знаков');
    const u = store.addUser(login, str(c.body.name || login, 60, 'имя'), String(c.body.password)); store.meta('setup', ''); if (setupFile) fs.rmSync(setupFile, { force: true });
    setCookie(c.res, store.openSession(u.id), 14 * 86400); store.log(u.name, 'создан вход владельца'); starter(); return { ok: true };
  }, true);
  on('POST', /^\/api\/login$/, (c) => {
    // Подбор пароля: после 5 ошибок подряд — пауза между попытками, растёт до 30 с. Навсегда не запирает: владелец с верным
    // паролем войдёт после короткой паузы, даже если кто-то чужой ошибается (за прокси у всех один адрес).
    const now = Date.now(), k = String(c.body.login || '').toLowerCase().slice(0, 60) + '|' + (c.req.socket.remoteAddress || ''), f0 = fails.get(k), f = f0 && f0.until > now ? f0 : null;
    if (f && f.next > now) throw new Bad(`Много неверных попыток. Подождите ${Math.ceil((f.next - now) / 1000)} с и попробуйте снова`, 429);
    const u = store.one('select * from users where login=?', String(c.body.login || '').toLowerCase());
    if (!u || !Store.check(String(c.body.password || ''), u.pass)) {
      const n = (f?.n || 0) + 1; fails.delete(k); fails.set(k, { n, until: now + 6e5, next: now + loginPause(n) });
      if (fails.size > 5000) for (const [x, v] of fails) { if (v.until < now || fails.size > 4000) fails.delete(x); }
      throw new Bad('Логин или пароль не подошли', 401);
    }
    fails.delete(k); setCookie(c.res, store.openSession(u.id), 14 * 86400); return { ok: true };
  }, true);
  on('POST', /^\/api\/logout$/, (c) => { store.closeSession(c.sid); for (const [r, id] of streams) if (id === c.sid) r.end(); setCookie(c.res, '', 0); return { ok: true }; });

  // --- холст: ученик рисует замысел ---
  on('GET', /^\/api\/state$/, () => ({ canvas: store.canvas(), live: engine.view(), theme: store.meta('theme') || 'makeapp', company: store.meta('title') || pc.companyName || '' }));
  on('PUT', /^\/api\/areas$/, (c) => {
    const b = c.body; if (!b.id) { const a = store.saveArea({ title: str(b.title, 60, 'название'), note: opt(b.note, 2000), ...areaSpot(store.all('select * from areas'), 560, 320), ...(b.x !== undefined ? { x: +b.x, y: +b.y } : {}), w: 560, h: 320, status: 'draft' }, 'ученик'); store.log(c.user.name, 'нарисована область', a.title); return a; }
    const cur = area(b.id), p = { id: cur.id, x: b.x ?? cur.x, y: b.y ?? cur.y, w: b.w ?? cur.w, h: b.h ?? cur.h, color: b.color ?? cur.color };
    // Название и описание ученик правит, пока область черновик; построенную меняет нейросеть по пожеланию
    if (cur.status === 'draft') { if (b.title !== undefined) p.title = str(b.title, 60, 'название'); if (b.note !== undefined) p.note = opt(b.note, 2000); }
    else if ((b.title !== undefined && b.title !== cur.title) || (b.note !== undefined && b.note !== cur.note)) throw new Bad('Область уже построена. Напишите пожелание — нейросеть поменяет', 409);
    return store.saveArea(p);
  });
  on('DELETE', /^\/api\/areas\/([^/]+)$/, (c) => {
    const a = area(c.id); if (store.one("select agent_id from nodes where area_id=? and kind='agent'", c.id)) throw new Bad('В области работают агенты. Убрать её может нейросеть по вашему пожеланию', 409);
    for (const d of store.all("select agent_id from nodes where area_id=? and kind='draft'", c.id)) store.dropNode(d.agent_id);
    store.dropArea(c.id); store.log(c.user.name, 'убрана область', a.title); return { ok: true };
  });
  on('POST', /^\/api\/areas\/([^/]+)\/switch$/, async (c) => {
    const a = area(c.id); if (a.status === 'draft') throw new Bad('Область ещё черновик: включит её нейросеть, когда построит', 409);
    const want = !!c.body.on, ids = store.all("select agent_id from nodes where area_id=? and kind='agent'", c.id).map((x) => x.agent_id).filter((id) => engine.view().agents.some((g) => g.id === id));
    const bad = []; for (const id of ids) { try { await pc[want ? 'resume' : 'pause'](id); } catch (e) { if (e.status !== 409) bad.push(e.message); } }
    store.saveArea({ id: a.id, status: want ? 'on' : 'off' }); store.log(c.user.name, want ? 'включена область' : 'выключена область', a.title); await engine.fast();
    return { ok: !bad.length, errors: bad };
  });
  on('POST', /^\/api\/drafts$/, (c) => {
    const b = c.body, t = fromTemplate(b), aid = b.area_id ? area(b.area_id).id : null, pos = b.x !== undefined ? { x: +b.x, y: +b.y } : placeIn(aid);
    const n = store.saveNode({ agent_id: draftId(), area_id: aid, ...pos, name: str(t.name, 60, 'имя'), title: opt(t.title, 80), brief: opt(t.brief, 4000), icon: opt(t.icon, 24) || 'robot', template: t.template });
    store.log(c.user.name, 'нарисован черновик агента', n.name, n.agent_id); return n;
  });
  on('DELETE', /^\/api\/drafts\/([^/]+)$/, (c) => { const k = card(c.id); if (!k.draft) throw new Bad('Это настоящий агент: выключите его или напишите пожелание', 409); store.dropNode(c.id); store.log(c.user.name, 'убран черновик агента', k.name); return { ok: true }; });
  on('PUT', /^\/api\/nodes$/, (c) => {
    const b = c.body; if (!ID.test(b.agent_id || '')) throw new Bad('Нет агента'); const k = card(b.agent_id), p = { agent_id: b.agent_id };
    for (const f of ['x', 'y', 'icon']) if (b[f] !== undefined) p[f] = b[f]; if (b.area_id !== undefined) p.area_id = b.area_id ? area(b.area_id).id : null;
    if (k.draft) { if (b.name !== undefined) p.name = str(b.name, 60, 'имя'); if (b.title !== undefined) p.title = opt(b.title, 80); if (b.brief !== undefined) p.brief = opt(b.brief, 4000); }
    return store.saveNode(p);
  });
  on('PUT', /^\/api\/links$/, (c) => {
    const b = c.body, cur = b.id ? store.one('select * from links where id=?', b.id) : null; if (b.id && !cur) throw new Bad('Такой связи нет', 404);
    if (cur?.real) throw new Bad('Связь уже работает. Напишите пожелание или выключите её', 409);
    card(b.from_id); card(b.to_id);
    try { const l = store.saveLink({ id: b.id, from_id: b.from_id, to_id: b.to_id, text: opt(b.text, 600) }, 'ученик'); if (!b.id) store.log(c.user.name, 'нарисована связь', l.text.slice(0, 60)); return l; } catch (e) { throw new Bad(e.message); }
  });
  on('POST', /^\/api\/links\/([^/]+)\/switch$/, (c) => { const l = store.one('select * from links where id=?', c.id); if (!l) throw new Bad('Такой связи нет', 404); if (!l.real) throw new Bad('Связь ещё замысел: включит её нейросеть', 409); const r = store.saveLink({ ...l, enabled: !!c.body.on }); if (c.body.on && !l.enabled) store.run('update links set since=? where id=?', new Date().toISOString(), l.id); /* включили — передаётся только новое */ store.log(c.user.name, c.body.on ? 'включена связь' : 'выключена связь', l.text.slice(0, 60)); return r; });
  on('DELETE', /^\/api\/links\/([^/]+)$/, (c) => { const l = store.one('select * from links where id=?', c.id); if (!l) throw new Bad('Такой связи нет', 404); if (l.real) throw new Bad('Связь уже работает: выключите её или напишите пожелание', 409); store.dropLink(c.id); store.log(c.user.name, 'убрана связь'); return { ok: true }; });
  // Пожелания: ученик пишет, нейросеть отвечает и закрывает
  on('POST', /^\/api\/notes$/, (c) => {
    const t = ['area', 'agent', 'link', 'canvas'].includes(c.body.target) ? c.body.target : 'canvas', id = String(c.body.target_id || '');
    if (t === 'area') area(id); else if (t === 'agent') card(id); else if (t === 'link' && !store.one('select id from links where id=?', id)) throw new Bad('Такой связи нет', 404);
    return store.addNote(t, t === 'canvas' ? '' : id, str(c.body.text, 2000, 'пожелание'), 'ученик');
  });
  on('POST', /^\/api\/notes\/(\d+)\/cancel$/, (c) => { const n = store.one("select * from notes where id=? and status='open'", +c.id); if (!n) throw new Bad('Такого открытого пожелания нет', 404); store.run("update notes set status='cancelled', done_at=? where id=?", new Date().toISOString(), +c.id); store.changed(); return { ok: true }; });

  // --- агенты: ученику — выключатель, задача и просмотр; строит и меняет нейросеть ---
  on('POST', /^\/api\/agents\/([^/]+)\/(pause|resume|retry)$/, async (c) => { const a = known(c.id); await pc[c.m[2]](c.id); store.log(c.user.name, { pause: 'выключен агент', resume: 'включён агент', retry: 'запрошена проверка' }[c.m[2]], a.name, c.id); await engine.fast(); return { ok: true }; });
  on('POST', /^\/api\/agents\/([^/]+)\/task$/, async (c) => { const a = known(c.id); const i = await pc.createIssue({ title: str(c.body.title, 200, 'что сделать'), description: String(c.body.text || '').slice(0, 20000), assigneeAgentId: c.id, status: 'todo' }); store.log(c.user.name, 'поставлена задача', `${i.identifier} · ${a.name}`, c.id); await engine.refresh(); return { key: i.identifier }; });
  on('POST', /^\/api\/agents\/([^/]+)\/check$/, async (c) => { known(c.id); return connector.test(c.id, String(c.body.service || ''), null, Bad); });
  // Запись в чужую систему разрешает только человек: нейросеть её просит, модуль пускает после этой кнопки
  on('POST', /^\/api\/agents\/([^/]+)\/write$/, async (c) => { known(c.id); const r = await connector.setWrite(c.id, String(c.body.service || ''), c.body.on === true, c.user.name, Bad); store.changed(); return { ok: true, allowWrite: r.allowWrite !== false }; });
  on('POST', /^\/api\/agents\/([^/]+)\/anyone$/, async (c) => { known(c.id); const r = await connector.setAnyone(c.id, String(c.body.service || ''), c.body.on === true, c.user.name, Bad); store.changed(); return { ok: true, anyone: r.anyone === true }; });
  // Расписание: ученик сам ставит, меняет, ставит на паузу и убирает; задачу в срок ставит Paperclip
  on('GET', /^\/api\/agents\/([^/]+)\/schedules$/, async (c) => { known(c.id); return { items: await sched.list(c.id) }; });
  on('POST', /^\/api\/agents\/([^/]+)\/schedules$/, async (c) => { known(c.id); const r = await sched.add(c.id, c.body, c.user.name, Bad); store.changed(); return r; });
  on('PUT', /^\/api\/schedules\/([^/]+)$/, async (c) => { const r = await sched.edit(c.id, c.body, c.user.name, Bad); store.changed(); return r; });
  on('POST', /^\/api\/schedules\/([^/]+)\/(on|off)$/, async (c) => { const r = await sched.set(c.id, c.m[2] === 'on', c.user.name, Bad); store.changed(); return r; });
  on('DELETE', /^\/api\/schedules\/([^/]+)$/, async (c) => { const r = await sched.remove(c.id, c.user.name, Bad); store.changed(); return r; });
  // Вход в ChatGPT: ученик входит по коду на странице OpenAI, холст привязывает агентов
  // CRM-демо: доска лидов; агентам колонок задачи ставит холст, письмо отправляет только человек
  on('GET', /^\/api\/crm$/, () => crm.view());
  on('POST', /^\/api\/crm\/leads$/, (c) => crm.add(c.body, c.user.name));
  on('PUT', /^\/api\/crm\/leads\/(\d+)$/, (c) => crm.edit(c.id, c.body));
  on('POST', /^\/api\/crm\/leads\/(\d+)\/move$/, (c) => crm.move(c.id, String(c.body.stage || ''), c.user.name));
  on('POST', /^\/api\/crm\/leads\/(\d+)\/retry$/, (c) => crm.retry(c.id));
  on('POST', /^\/api\/crm\/leads\/(\d+)\/send$/, (c) => crm.send(c.id, c.user.name));
  on('DELETE', /^\/api\/crm\/leads\/(\d+)$/, (c) => crm.remove(c.id, c.user.name));
  on('POST', /^\/api\/crm\/start$/, (c) => crm.start(c.user.name));
  on('POST', /^\/api\/crm\/find$/, (c) => crm.find(c.user.name));
  on('POST', /^\/api\/crm\/replies$/, () => crm.replies());
  on('PUT', /^\/api\/crm\/settings$/, (c) => crm.configure(c.body, c.user.name));
  on('GET', /^\/api\/ai$/, () => ai.view());
  on('POST', /^\/api\/ai\/login$/, (c) => ai.start(c.user.name, Bad));
  on('GET', /^\/api\/ai\/attempt$/, () => ai.pending());
  on('POST', /^\/api\/ai\/check$/, async () => { const r = await ai.check(); if (r.status === 'готово') store.changed(); return r; });
  on('POST', /^\/api\/ai\/cancel$/, () => ai.cancel());
  // Ключ API OpenAI кладёт только ученик, с экрана «Сейф»: в чат и нейросети ключ не попадает
  on('POST', /^\/api\/ai\/key$/, async (c) => { const r = await ai.setKey(c.body.value, c.user.name, Bad); store.changed(); return r; });
  on('DELETE', /^\/api\/ai\/key$/, async (c) => { const r = await ai.dropKey(c.user.name, Bad); store.changed(); return r; });
  // Агент думает по подписке ChatGPT (по умолчанию) или по ключу API OpenAI ({ way: 'api' })
  on('POST', /^\/api\/agents\/([^/]+)\/ai$/, async (c) => {
    const a = known(c.id), way = c.body?.way === 'api' ? 'api' : 'subscription'; await ai.use(c.id, way, Bad);
    store.log(c.user.name, way === 'api' ? 'агент переведён на ключ API OpenAI' : 'агент подключён к ChatGPT по подписке', a.name, c.id); await engine.fast(); return { ok: true, way };
  });
  // Последняя задача агента и его итог (последний комментарий агента) — для вкладки «Сейчас»
  on('GET', /^\/api\/agents\/([^/]+)\/last$/, async (c) => {
    known(c.id); const t = (i) => Date.parse(i.completedAt || i.updatedAt || i.createdAt || 0) || 0;
    const mine = (await pc.issues()).filter((x) => x.assigneeAgentId === c.id && x.status !== 'cancelled').sort((x, y) => t(y) - t(x));
    // задача с вопросом агента — первой; иначе ждущая человека, иначе последняя
    const i = mine.find((x) => engine.s.asks?.has(x.id)) || mine.find((x) => ['in_review', 'blocked'].includes(x.status)) || mine[0]; if (!i) return { task: null };
    let question = null; if (ASKABLE.has(i.status)) { try { question = pendingQuestion(await pc.interactions(i.id)); } catch { /* без вопроса */ } }
    let result = '', noAnswer = false; try { const cm = await pc.comments(i.id); result = String(cm.filter((x) => x.authorAgentId === c.id).at(-1)?.body || ''); noAnswer = silent(i, cm, c.id); } catch { /* без итога */ }
    return { task: { key: i.identifier, title: i.title, status: i.status, at: i.completedAt || i.updatedAt || null, result: result.slice(0, 6000), noAnswer, ...(question ? { question } : {}) } };
  });
  // Ответ на вопрос агента (его задавал агент инструментом Paperclip): {key, interactionId, answers: {id вопроса: текст или вариант}}
  on('POST', /^\/api\/agents\/([^/]+)\/answer$/, async (c) => {
    known(c.id); const i = await pc.issue(str(c.body.key, 40, 'задача'));
    if (i.assigneeAgentId !== c.id) throw new Bad('Это задача другого агента', 409);
    await answerIssue(pc, i, str(c.body.interactionId, 80, 'вопрос'), c.body.answers, Bad); engine.forgetAsk(i.id); engine.answered(c.id);
    store.log(c.user.name, 'Ответ на вопрос агента', `${i.identifier} · ${i.title}`.slice(0, 160)); store.changed(); await engine.slow(); return { ok: true };
  });
  // Задача ждёт человека (на приёмке или остановлена): «Принять» — готово, «Закрыть» — отменена. Другие задачи не трогаем
  on('POST', /^\/api\/agents\/([^/]+)\/task-close$/, async (c) => {
    known(c.id); const status = c.body.status === 'cancelled' ? 'cancelled' : 'done', i = await pc.issue(str(c.body.key, 40, 'задача'));
    if (i.assigneeAgentId !== c.id) throw new Bad('Это задача другого агента', 409);
    if (!['in_review', 'blocked'].includes(i.status)) throw new Bad('Задача уже не ждёт человека — обновите карточку', 409);
    await pc.updateIssue(i.id, { status }); store.log(c.user.name, status === 'done' ? 'Задача принята' : 'Задача закрыта', `${i.identifier} · ${i.title}`.slice(0, 160)); store.changed(); return { ok: true, status };
  });
  on('GET', /^\/api\/agents\/([^/]+)\/instruction$/, async (c) => { known(c.id); return { ...(await pc.instruction(c.id)), revisions: store.revisions(c.id) }; });
  on('GET', /^\/api\/revisions\/(\d+)$/, (c) => store.one('select * from revisions where id=?', +c.id) || (() => { throw new Bad('Нет такой версии', 404); })());
  on('PUT', /^\/api\/avatars\/([^/]+)$/, (c) => {
    const k = card(c.id), b = Buffer.from(String(c.body.data || ''), 'base64'), type = pictureType(b);
    if (!type) throw new Bad('Подойдёт картинка PNG, JPEG или WebP');
    if (b.length > 150000) throw new Bad('Картинка больше 150 КБ', 413);
    const v = crypto.createHash('sha256').update(b).digest('hex').slice(0, 12);
    store.run('insert into avatars(agent_id,data,type,v,at) values(?,?,?,?,?) on conflict(agent_id) do update set data=excluded.data,type=excluded.type,v=excluded.v,at=excluded.at', c.id, b, type, v, new Date().toISOString());
    store.log(c.user.name, 'своя картинка агента', k.name, c.id); store.changed(); return { v };
  });
  on('DELETE', /^\/api\/avatars\/([^/]+)$/, (c) => { const k = card(c.id); store.run('delete from avatars where agent_id=?', c.id); store.log(c.user.name, 'убрана картинка агента', k.name, c.id); store.changed(); return { ok: true }; });
  on('GET', /^\/api\/avatars\/([^/]+)$/, (c) => {
    const r = store.one('select data, type from avatars where agent_id=?', c.id); if (!r) throw new Bad('Картинки нет', 404);
    c.res.writeHead(200, { 'Content-Type': r.type, 'Content-Length': r.data.length, 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Disposition': 'inline' });
    c.res.end(Buffer.from(r.data)); return RAW;
  });

  // --- сейф: ключ уходит в хранилище Paperclip, обратно его не отдаёт никто ---
  on('GET', /^\/api\/keys$/, async () => { const M = new Map(store.all('select * from keymeta').map((m) => [m.key, m])); return { items: (await pc.secrets()).map((s) => { const m = M.get(s.key); return m ? { ...s, kind: m.kind, url: m.url, link: m.link, info: m.info, ok: m.ok === null ? null : !!m.ok, note: m.note, checkedAt: m.at } : { ...s, kind: null, link: '', ok: null }; }) }; });
  // Положить ключ: вид сервиса → разбор → проверка у сервиса → сейф Paperclip. Проверка не прошла — ключ не кладём (ученик
  // правит и жмёт ещё раз, поля формы остаются), если он сам не выбрал «Положить без проверки».
  const metaSave = (key, kind, p, r) => store.run('insert into keymeta(key,kind,url,link,info,ok,note,at) values(?,?,?,?,?,?,?,?) on conflict(key) do update set kind=excluded.kind,url=excluded.url,link=excluded.link,info=excluded.info,ok=excluded.ok,note=excluded.note,at=excluded.at', key, kind, p.url || '', p.link || '', p.info || '', r.ok === null ? null : r.ok ? 1 : 0, String(r.text || '').slice(0, 600), new Date().toISOString());
  const verify = async (kind, p, force) => { const r = await keyCheck(kind, p, custom); if (r.ok === false && !force) throw new Bad(r.text, 422); return r; };
  on('POST', /^\/api\/keys$/, async (c) => {
    const kind = kindOf(c.body.kind, custom) ? c.body.kind : 'other', K = kindOf(kind, custom), have = await pc.secrets(), p = keyParse(kind, c.body, Bad, custom);
    const name = kind === 'other' ? str(c.body.name, 120, 'название') : opt(c.body.name, 120) || K.title;
    let key = String(c.body.key || '').trim() || (kind === 'other' ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : K.key);
    if (kind !== 'other' && !c.body.key) { const base = key; for (let i = 2; have.some((s) => s.key === key); i++) key = `${base}-${i}`; }
    if (!KEYNAME.test(key) || AIKEY.test(key)) throw new Bad('Имя для нейросети: латиница, цифры, точка, дефис'); if (p.value.length > 8000) throw new Bad('Ключ слишком длинный');
    if (have.some((s) => s.key === key)) throw new Bad('Ключ с таким именем уже есть: замените его', 409);
    const r = await verify(kind, p, c.body.force === true);
    const s = await pc.addSecret({ name, key, value: p.value, description: opt(c.body.description, 400) }); metaSave(key, kind, p, r);
    store.log(c.user.name, 'положен ключ в сейф', `${name}${r.ok ? ' · проверен' : r.ok === false ? ' · без проверки' : ''}`);
    const connected = await connector.finishPending(key).catch(() => []); store.changed(); return { ...s, check: r, connected };
  });
  on('POST', /^\/api\/keys\/([^/]+)\/rotate$/, async (c) => {
    const s = (await pc.secrets()).find((x) => x.id === c.id); if (!s) throw new Bad('Такого ключа нет', 404);
    const m = store.one('select * from keymeta where key=?', s.key), kind = m?.kind && kindOf(m.kind, custom) ? m.kind : 'other';
    const p = kind === 'other' ? { value: String(c.body.value || ''), url: '', link: opt(c.body.link, 600) || m?.link || '', info: '' } : keyParse(kind, c.body, Bad, custom); if (!p.value.trim()) throw new Bad('Вставьте новый ключ');
    const r = await verify(kind, p, c.body.force === true); await pc.rotateSecret(c.id, p.value); if (m || kind !== 'other' || p.link) metaSave(s.key, kind, p, r);
    store.log(c.user.name, 'заменён ключ', `${s.name}${r.ok ? ' · проверен' : ''}`); store.changed(); return { ok: true, check: r };
  });
  on('DELETE', /^\/api\/keys\/([^/]+)$/, async (c) => {
    const s = (await pc.secrets()).find((x) => x.id === c.id); if (!s) throw new Bad('Такого ключа нет', 404);
    const users = store.all("select agent_id from nodes where instr(connections, ?) > 0", `"key":"${s.key}"`); /* точное совпадение: «_» в LIKE — любой знак */ if (users.length) throw new Bad('Ключ нужен агентам. Сначала попросите нейросеть отключить их от него', 409);
    await pc.archiveSecret(c.id); store.run('delete from keymeta where key=?', s.key); store.log(c.user.name, 'убран ключ из сейфа', s.name); store.changed(); return { ok: true };
  });

  // --- журнал, сервер, темы ---
  on('GET', /^\/api\/journal$/, async () => { const [a, r] = await Promise.allSettled([pc.activity(100), pc.runs(60)]); return { items: journal(a.value || [], r.value || [], store.all('select * from audit order by id desc limit 100'), engine.s.agents), error: a.status === 'rejected' ? a.reason.message : null }; });
  // Сервер: этот сервер, другие серверы ученика (датчик по SSH), банки подписок и расход по API (если задан бюджет для банки)
  on('GET', /^\/api\/server\/now$/, () => host.now?.() || {}); // лёгкий замер для шапки «CRM»: без Paperclip и SSH
  on('GET', /^\/api\/server$/, async () => { const [h, o] = await Promise.all([host.view(pc), servers.poll()]), b = budget(store), sp = engine.s.spend;
    return { ...h, quota: engine.view().quota, servers: o.map(({ id, name, role, host: addr, port, ok, error, cpu, mem, disk, uptime, cores, hostname, os }) => ({ id, name, role, addr, port, ok, error, cpu, mem, disk, uptime, cores, hostname, os })), spend: b ? { budget: b, spent: Math.round(sp?.spendCents || 0) / 100 } : null }; });
  on('DELETE', /^\/api\/servers\/([^/]+)$/, (c) => servers.remove(c.id, c.user.name, Bad));
  const themes = () => { const o = {}; for (const f of fs.existsSync(themesDir) ? fs.readdirSync(themesDir) : []) if (f.endsWith('.json')) { try { const t = JSON.parse(fs.readFileSync(path.join(themesDir, f), 'utf8')); o[t.id] = { ...t, own: false }; } catch { /* битую тему пропускаем */ } } for (const r of store.all('select * from themes')) { try { o[r.id] = { ...JSON.parse(r.json), own: true }; } catch { /* пропускаем */ } } return Object.values(o); };
  const theme = () => { const T = themes(); return T.find((t) => t.id === store.meta('theme')) || T.find((t) => t.id === 'makeapp') || T[0]; };
  on('GET', /^\/api\/themes$/, () => ({ current: store.meta('theme') || 'makeapp', items: themes() }));
  on('PUT', /^\/api\/theme$/, (c) => { const t = themes().find((x) => x.id === c.body.id); if (!t) throw new Bad('Нет такой темы', 404); store.meta('theme', t.id); return t; });
  on('PUT', /^\/api\/themes$/, (c) => { const t = cleanTheme(c.body); if (themes().some((x) => x.id === t.id && !x.own)) throw new Bad('Это имя занято встроенной темой'); store.run('insert into themes(id,json) values(?,?) on conflict(id) do update set json=excluded.json', t.id, JSON.stringify(t)); return t; });
  on('DELETE', /^\/api\/themes\/([^/]+)$/, (c) => { store.run('delete from themes where id=?', c.id); if (store.meta('theme') === c.id) store.meta('theme', 'makeapp'); return { ok: true }; });
  on('PUT', /^\/api\/title$/, (c) => { store.meta('title', String(c.body.title || '').slice(0, 60)); store.changed(); return { ok: true }; });
  // Инструкция для нейросети-строителя: её же видит ученик, чтобы понимать, по каким правилам строят
  on('GET', /^\/api\/guide$/, (c) => ({ text: c.url.searchParams.get('topic') === 'dev' ? devText() : fs.existsSync(guideFile) ? fs.readFileSync(guideFile, 'utf8') : '' }));

  // --- доработки из папки (формы Сейфа, образцы агентов, свои разделы): то, что холст подхватил при запуске ---
  on('GET', /^\/api\/custom$/, () => {
    const a = custom.active;
    return { keys: a.keys.map((k) => ({ id: k.id, title: k.title, sub: k.sub, icon: k.icon, auth: k.auth, key: k.key, token: k.token, login: k.login, password: k.password, site: k.site, how: k.how, lost: k.lost, link: k.link, check: !!k.check })),
      templates: a.templates.map(({ file, ...t }) => t), sections: a.sections.map((x) => ({ id: x.id, title: x.title, icon: x.icon, order: x.order, about: x.about, fields: x.fields, maxRecords: x.maxRecords, files: x.files, v: x.v })) };
  });
  on('GET', /^\/api\/custom\/sections\/([^/]+)\/records$/, (c) => records.list(c.id, c.url));
  on('POST', /^\/api\/custom\/sections\/([^/]+)\/records$/, (c) => records.add(c.id, c.body, c.user.name));
  on('PUT', /^\/api\/custom\/sections\/([^/]+)\/records\/(\d+)$/, (c) => records.put(c.id, c.m[2], c.body));
  on('PATCH', /^\/api\/custom\/sections\/([^/]+)\/records\/(\d+)$/, (c) => records.patch(c.id, c.m[2], c.body));
  on('DELETE', /^\/api\/custom\/sections\/([^/]+)\/records\/(\d+)$/, (c) => records.remove(c.id, c.m[2], c.user.name));
  // Статус задачи по ключу (X-12): раздел ученика спрашивает, чем кончилось у агента. Только задачи агентов холста
  on('GET', /^\/api\/tasks\/([^/]+)$/, async (c) => {
    let i; try { i = await pc.issue(c.id); } catch (e) { if (e.status === 404) throw new Bad('Такой задачи нет', 404); throw e; }
    const aid = i.assigneeAgentId; if (!aid || !engine.view().agents.some((a) => a.id === aid)) throw new Bad('Такой задачи нет у агентов холста', 404);
    let result = '', noAnswer = false; try { const cm = await pc.comments(i.id); result = String(cm.filter((x) => x.authorAgentId === aid).at(-1)?.body || ''); noAnswer = silent(i, cm, aid); } catch { /* без итога */ }
    return { key: i.identifier, title: i.title, status: i.status, agentId: aid, at: i.completedAt || i.updatedAt || null, result: result.slice(0, 6000), noAnswer };
  });

  // --- вход нейросети-строителя ---
  const bRoutes = []; builderRoutes((m, re, fn) => bRoutes.push({ m, re, fn }), { ...ctx, topicGuide: (t) => (t === 'dev' ? devGuide() : null), guide: () => `Холст ${version} — правила этой версии (их печатает установленный холст; после стройки — canvas check).\n\n` + (fs.existsSync(guideFile) ? fs.readFileSync(guideFile, 'utf8') : '') });

  // --- живые обновления: состояние агентов от Paperclip и изменения холста сразу ---
  const streams = new Map();
  const push = (ev, v) => { const s = `event: ${ev}\ndata: ${JSON.stringify(v)}\n\n`; for (const r of streams.keys()) r.write(s); };
  engine.on((v) => push('live', v));
  let pending = null; store.onChange((hint) => { if (pending) { if (hint) pending.push(hint); return; } pending = hint ? [hint] : []; setTimeout(() => { const h = pending; pending = null; push('canvas', { canvas: store.canvas(), company: store.meta('title') || pc.companyName || '', hints: h }); }, 120); });
  const beat = setInterval(() => { for (const r of streams.keys()) r.write(': .\n\n'); }, 20000); beat.unref?.();

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    const url = new URL(req.url, 'http://x');
    try {
      // Файлы своего раздела из папки доработок: только вошедшему, обычные файлы из списка при запуске, без выхода за папку раздела
      if (url.pathname.startsWith('/custom/')) {
        const m = url.pathname.match(/^\/custom\/sections\/([a-z][a-z0-9-]{1,30})\/([^/]+)$/), nf = () => new Bad('Нет такой страницы', 404);
        if ((req.method !== 'GET' && req.method !== 'HEAD') || !m || !store.session(cookie(req))) throw nf();
        const sec = custom.section(m[1]); if (!sec || !FILE_RE.test(m[2]) || !sec.files.includes(m[2])) throw nf();
        let f; try {
          const dir = path.join(custom.dir, 'sections', m[1]), real = fs.realpathSync(dir); f = path.join(dir, m[2]);
          if (real !== path.join(fs.realpathSync(custom.dir), 'sections', m[1]) || fs.realpathSync(f) !== path.join(real, m[2])) throw nf();
          const st = fs.lstatSync(f); if (!st.isFile() || st.size > LIM.file) throw nf();
        } catch (e) { throw e instanceof Bad ? e : nf(); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f)], 'Cache-Control': 'no-cache' }); return res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(f));
      }
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new Bad('Нет такого адреса', 404);
        const f = path.join(webDir, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '')), ext = path.extname(f);
        if (!f.startsWith(webDir + path.sep) || !MIME[ext] || !fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Bad('Нет такой страницы', 404);
        res.writeHead(200, { 'Content-Type': MIME[ext], 'Cache-Control': ext === '.woff2' ? 'max-age=604800' : 'no-cache' }); return res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(f));
      }
      // Нейросеть: только по ключу строителя, без куки; ключ браузеру не выдаётся
      if (url.pathname.startsWith('/api/b/')) {
        if (!builderOk(req)) throw new Bad('Нужен ключ строителя', 401);
        for (const r of bRoutes) {
          const m = r.m === req.method && url.pathname.match(r.re); if (!m) continue;
          const id = m[1] ? decodeURIComponent(m[1]) : ''; if (id && !ID.test(id)) throw new Bad('Непонятный адрес');
          const body = req.method === 'GET' ? {} : await read(req);
          return send(res, await r.fn({ req, res, url, m, id, body, user: { name: 'нейросеть' } }));
        }
        throw new Bad('Нет такой команды строителя', 404);
      }
      const sid = cookie(req), user = store.session(sid);
      if (req.method !== 'GET') {
        if (req.headers['x-requested-with'] !== 'canvas') throw new Bad('Запрос не с холста', 403);
        const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) throw new Bad('Запрос с чужого сайта', 403);
      }
      if (url.pathname === '/api/stream' && req.method === 'GET') {
        if (!user) throw new Bad('Нужен вход', 401);
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' }); res.write(`event: live\ndata: ${JSON.stringify(engine.view())}\n\n`); streams.set(res, sid); req.on('close', () => streams.delete(res)); return;
      }
      for (const r of routes) {
        const m = r.m === req.method && url.pathname.match(r.re); if (!m) continue;
        if (!r.open && !user) throw new Bad('Нужен вход', 401);
        const id = m[1] ? decodeURIComponent(m[1]) : ''; if (id && !ID.test(id)) throw new Bad('Непонятный адрес');
        const body = req.method === 'GET' ? {} : await read(req);
        const out = await r.fn({ req, res, url, m, id, body, user, sid }); if (out !== RAW) send(res, out); return;
      }
      throw new Bad('Нет такого адреса', 404);
    } catch (e) {
      const st = e instanceof Bad ? e.status : e instanceof PaperclipError ? (e.status === 409 ? 409 : 502) : 500;
      if (st === 500) console.error('ошибка', e.message);
      if (!res.headersSent) send(res, { error: st === 500 ? 'Внутренняя ошибка холста' : e.message }, st); else res.end();
    }
  });
  server.on('close', () => clearInterval(beat));
  return server;
}

const COLOR = /^#[0-9a-f]{6}$/i;
export function cleanTheme(t) {
  const id = String(t.id || '').toLowerCase(); if (!/^[a-z0-9-]{2,30}$/.test(id)) throw new Bad('Имя темы: латиница, цифры и дефис');
  const out = { id, title: str(t.title, 40, 'название темы'), dark: !!t.dark, colors: {}, shape: ['round', 'square', 'hex'].includes(t.shape) ? t.shape : 'round', link: ['curve', 'line', 'step'].includes(t.link) ? t.link : 'curve', grid: ['dots', 'lines', 'none'].includes(t.grid) ? t.grid : 'dots', motion: ['calm', 'lively', 'none'].includes(t.motion) ? t.motion : 'calm' };
  for (const k of ['bg', 'surface', 'text', 'muted', 'line', 'accent', 'run', 'idle', 'ask', 'err', 'off', 'a', 'b', 'c', 'd', 'e']) { if (!COLOR.test(t.colors?.[k] || '')) throw new Bad(`Тема: цвет «${k}» нужен в виде #aabbcc`); out.colors[k] = t.colors[k].toLowerCase(); }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const E = process.env, dataDir = E.CANVAS_DATA || path.join(ROOT, 'data'), port = +(E.CANVAS_PORT || 3200);
  const store = new Store(path.join(dataDir, 'canvas.sqlite')), pc = new Paperclip({ url: E.PAPERCLIP_URL || 'http://127.0.0.1:3100', keyFile: E.PAPERCLIP_KEY_FILE || path.join(dataDir, 'paperclip.key'), company: E.PAPERCLIP_COMPANY || '' });
  const engine = new Engine(pc), host = new Host({ backupDir: E.CANVAS_BACKUP_DIR || '/var/backups/agents' }), handoffs = new Handoffs({ store, pc, engine });
  engine.after('slow', () => handoffs.tick());
  // 0.4.8: Телеграма в холсте больше нет (решение 10.12). Приём из группы, настроенный до обновления, снимаем один раз;
  // ключ бота в Сейфе и подключение у агента остаются — их ученик убирает сам, если не нужны
  if (store.meta('telegram')) { store.meta('telegram', ''); store.log('холст', 'Приём из Телеграма снят: в 0.4.8 раздела «Телеграм» нет'); }
  // Один раз после запуска: агентам холста запасного пути (до 0.4.3) — флаг доверия, иначе они не проходят самопроверку
  let repaired = false; engine.after('fast', async () => { if (repaired) return; repaired = true; const L = await repairLegacy(pc, engine.s.agents, (id) => store.node(id)?.kind === 'agent'); if (L.length) store.log('холст', 'агентам дописан флаг доверия песочницы', L.join(', ')); });
  createApp({ store, pc, engine, host, handoffs, onCrm: (crm) => engine.after('slow', () => crm.tick()), secure: E.CANVAS_SECURE === '1', setupFile: path.join(dataDir, 'setup-code.txt'), builderFile: path.join(dataDir, 'builder.token'), customDir: E.CANVAS_CUSTOM || CUSTOM_DIR }).listen(port, '127.0.0.1', () => console.log(`холст: http://127.0.0.1:${port}`));
  engine.start();
}
