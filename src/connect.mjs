// Подключение агента к сервису по ключу из сейфа. Холст делает три вещи в Paperclip:
// 1) одобренный шаблон модуля «API по ключу» с адресом и правами этого подключения (без ключа);
// 2) подключение, которому Paperclip при запуске передаёт ключ из сейфа в переменной API_KEY;
// 3) профиль доступа, привязанный к одному агенту. Агент вызывает инструмент request, ключа он не видит.
// Если ключа в сейфе ещё нет — подключение ждёт и достраивается само, когда ученик положит ключ.
// Запись (POST, PUT, PATCH, DELETE) нейросеть только просит: модуль пускает её после «Разрешить запись» ученика в карточке.
// Почта (--auth smtp) — свой модуль «Почта»: ключ «адрес:пароль приложения», отправка писем — это запись (POST), её тоже разрешает ученик.
// До этого агент только читает. Разрешил — холст пересобирает подключение с записью; запретил — обратно на чтение.
import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { toolDef, rate, RATE } from '../bin/canvas-api-mcp.mjs'; import { toolDefs as mailTools, MAIL_RATE } from '../bin/canvas-mail-mcp.mjs';
import { kindOf } from './keys.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MODULE = process.env.CANVAS_MCP_PATH || path.join(ROOT, 'bin', 'canvas-api-mcp.mjs');
export const MAIL_MODULE = path.join(path.dirname(MODULE), 'canvas-mail-mcp.mjs');
export const AUTHS = /^(bearer|basic|none|google|smtp|path|path:[a-z0-9]{1,10}|header:[A-Za-z0-9-]{1,60}|query:[A-Za-z0-9_-]{1,60})$/;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const short = () => crypto.randomBytes(3).toString('hex');
export const writes = (methods) => String(methods || 'GET').split(',').filter((m) => m && m !== 'GET');
// Что модуль пускает сейчас. У подключений до 02.12.2026 поля allowWrite нет: они построены с записью — так и считаем.
export const live = (c) => (writes(c.methods).length && c.allowWrite === false ? 'GET' : c.methods || 'GET');

export function cleanSpec(x, Bad) {
  const service = String(x.service || '').trim().slice(0, 80); if (!service) throw new Bad('Заполните: сервис');
  const auth = String(x.auth || 'bearer').trim(); if (!AUTHS.test(auth)) throw new Bad('Способ ключа: bearer, basic, google, path, path:bot, header:Имя, query:имя, smtp (почта) или none');
  const mail = auth === 'smtp', url = String(x.url || '').trim(); let u = null;
  // Почта: адрес сервера не нужен у Яндекса, Mail.ru и Gmail (модуль знает их сервер сам), у своего домена — smtps://сервер:465
  if (!mail || url) { try { u = new URL(url); } catch { throw new Bad(mail ? `Адрес сервера почты «${service}»: smtps://сервер:465 или без --url` : `Адрес «${service}»: нужен полный https://…`); } }
  if (mail ? u && u.protocol !== 'smtps:' : u.protocol !== 'https:') throw new Bad(mail ? `Адрес сервера почты «${service}»: только smtps:// (порт 465)` : `Адрес «${service}»: только https://`);
  const methods = [...new Set(String(x.methods || (mail ? 'GET,POST' : 'GET')).toUpperCase().split(/[,\s]+/).filter(Boolean))]; if (!methods.length || methods.some((m) => !METHODS.includes(m))) throw new Bad('Методы: GET, POST, PUT, PATCH, DELETE');
  if (mail && methods.some((m) => m !== 'GET' && m !== 'POST')) throw new Bad('Почта: GET — только проверка входа, POST — отправка писем');
  const key = String(x.key || '').trim(); if (auth !== 'none' && !/^[a-zA-Z0-9_.-]{2,120}$/.test(key)) throw new Bad('Нужно имя ключа из сейфа (латиница, цифры, точка, дефис)');
  const R = mail ? MAIL_RATE : RATE;
  return { service, url: u ? u.href.replace(/\/$/, '') : '', auth, methods: methods.join(','), perMinute: rate(x.perMinute, R.minute), perHour: rate(x.perHour, R.hour), key: auth === 'none' ? '' : key, note: String(x.note || '').trim().slice(0, 400), check: mail ? '' : String(x.check || '').trim().slice(0, 300), scope: mail ? '' : String(x.scope || '').trim().slice(0, 300) };
}

// Ответ сервиса для ученика: HTML-страницу не показываем (только код и пояснение); у Google Таблиц — название таблицы и листов
export function tidy(text, ok, sheets) {
  const m = text.match(/^HTTP (\d{3})[^\n]*\n?([\s\S]*)$/); if (!m) return text; const [, code, body] = m, b = body.trim();
  let j = null; try { j = JSON.parse(b); } catch {}
  // без «Работает.» в начале: его дописывает canvas agent check, а карточка показывает меткой «работает»
  if (ok && sheets && j) return `Таблица «${j.properties?.title || 'без названия'}», листы: ${(j.sheets || []).map((x) => x.properties?.title).filter(Boolean).join(', ') || 'нет'}`;
  if (/^\s*<(!doctype|html|head|body)/i.test(b)) return `HTTP ${code}. Сервис ответил веб-страницей, а не данными: ${code === '400' ? 'адрес запроса неполный' : code === '401' || code === '403' ? `нет доступа (проверьте ключ${sheets ? ' и доступ к таблице' : ''})` : code === '404' ? 'такого адреса нет' : 'проверьте адрес и ключ'}`;
  if (!ok && j?.error) return `HTTP ${code}. ${String(j.error.message || j.error.status || '').slice(0, 200)}`.trim() + (sheets && (code === '403' || code === '404') ? ' (проверьте, что таблица открыта для почты сервисного аккаунта)' : '');
  return text;
}
export class Connector {
  constructor({ store, pc, engine, custom = null }) { this.store = store; this.pc = pc; this.engine = engine; this.custom = custom; }
  agentName(id) { return this.engine.view().agents.find((a) => a.id === id)?.name || 'агент'; }
  list(agentId) { return this.store.node(agentId)?.connections || []; }
  save(agentId, list) { this.store.saveNode({ agent_id: agentId, connections: list }); }

  // Подключить или заменить подключение агента к сервису (по названию сервиса)
  async connect(agentId, raw, Bad, who = 'нейросеть') {
    // Ключ положен через форму сервиса — холст уже знает адрес и способ: нейросети их можно не писать
    const m = raw.key ? this.store.one('select * from keymeta where key=?', String(raw.key).trim()) : null, K = m && kindOf(m.kind, this.custom);
    if (K?.auth) raw = { ...raw, url: raw.url || m.url, auth: raw.auth || K.auth, perMinute: raw.perMinute ?? K.perMinute };
    const spec = cleanSpec(raw, Bad), name = this.agentName(agentId), list = this.list(agentId), old = list.find((c) => c.service === spec.service);
    const secret = spec.key ? (await this.pc.secrets()).find((s) => s.key === spec.key) : null;
    // Прежнее разрешение ученика остаётся, только если это то же подключение (адрес, вход, ключ, область) и нейросеть
    // не просит новых видов записи. Сменился адрес или ключ — запись снова разрешает ученик.
    const same = !!old && old.url === spec.url && old.auth === spec.auth && (old.key || '') === (spec.key || '') && (old.scope || '') === (spec.scope || '');
    const want = writes(spec.methods), had = same ? writes(live(old)) : [];
    // «Писать другим» (anyone) ставит только ученик кнопкой: из того, что прислала нейросеть, поле не берётся; прежнее остаётся лишь у того же подключения (тот же ключ)
    const entry = { ...spec, anyone: spec.auth === 'smtp' && same && old.anyone === true, allowWrite: same && want.every((m) => had.includes(m)), status: spec.key && !secret ? 'нужен ключ' : 'подключаю', connectionId: null, profileId: null, templateId: null, at: new Date().toISOString() };
    // Сначала новое, потом снимаем старое: не собралось — у агента остаётся прежнее рабочее подключение
    if (entry.status === 'подключаю') Object.assign(entry, await this.build(agentId, name, entry, secret));
    if (old?.connectionId) await this.drop(agentId, old).catch(() => {});
    this.save(agentId, [...list.filter((c) => c.service !== spec.service), entry]);
    this.store.log(who, entry.status === 'подключено' ? 'подключён сервис' : 'подключение ждёт ключа', `${name} · ${spec.service}`, agentId);
    return entry;
  }
  async build(agentId, name, spec, secret) {
    const m = live(spec), tid = `canvas.api.${agentId.slice(0, 8)}.${short()}`;
    if (spec.auth === 'smtp') { // почта: свой модуль, ключ — «адрес:пароль приложения», отправка — только если ученик разрешил (POST)
      const pm = rate(spec.perMinute, MAIL_RATE.minute), ph = rate(spec.perHour, MAIL_RATE.hour);
      const args = [MAIL_MODULE, '--name', spec.service, '--methods', m, '--per-minute', String(pm), '--per-hour', String(ph), '--to-self', spec.anyone === true ? '0' : '1', ...(spec.url ? ['--url', spec.url] : [])];
      await this.pc.addStdioTemplate({ templateId: tid, name: `Холст: ${spec.service} · ${name} · ${tid.slice(-6)}`, description: `Почта для «${name}»: ${m.includes('POST') ? 'отправка писем' : 'только проверка входа'}, не чаще ${pm} писем в минуту и ${ph} в час`, command: process.execPath, args, envKeys: ['API_KEY'], tools: mailTools(spec.service, m.split(','), pm, ph, spec.anyone !== true) });
    } else {
      const args = [MODULE, '--base', spec.url, '--auth', spec.auth, '--methods', m, '--name', spec.service, '--per-minute', String(rate(spec.perMinute, RATE.minute)), '--per-hour', String(rate(spec.perHour, RATE.hour)), ...(spec.scope ? ['--scope', spec.scope] : [])];
      await this.pc.addStdioTemplate({ templateId: tid, name: `Холст: ${spec.service} · ${name} · ${tid.slice(-6)}`, description: `API по ключу для «${name}»: ${spec.url}, можно ${m}, не чаще ${rate(spec.perMinute, RATE.minute)} в минуту`, command: process.execPath, args, envKeys: ['API_KEY'], tools: [toolDef(spec.service, m.split(','), rate(spec.perMinute, RATE.minute), rate(spec.perHour, RATE.hour), spec.auth, spec.url)] });
    }
    const conn = await this.pc.addToolConnection({ name: `${spec.service} · ${name} · ${tid.slice(-6)}`, connectionPurpose: 'tool', transport: 'local_stdio', authKind: secret ? 'api_key' : 'none', credentialPolicy: 'shared', status: 'active', enabled: true, config: { templateId: tid }, ...(secret ? { credentialSecretRefs: [{ secretId: secret.id, configPath: 'env.API_KEY', required: true, label: spec.service }] } : {}) });
    await this.pc.refreshCatalog(conn.id).catch(() => {}); // Paperclip запускает модуль и узнаёт его инструмент request
    const prof = await this.pc.addToolProfile({ profileKey: `canvas-${conn.id.slice(0, 8)}-${short()}`, name: `Холст: ${spec.service} для «${name}» · ${tid.slice(-6)}`, status: 'active', defaultAction: 'deny', entries: [{ selectorType: 'connection', effect: 'include', connectionId: conn.id }] });
    await this.pc.bindToolProfile(prof.id, agentId);
    await this.pc.installConnection(conn.id, agentId); // доступ выдан сразу: агент не встанет посреди работы с вопросом
    await this.own(conn.id).catch(() => {}); // только этому агенту, не всей компании (не вышло — доберёт ownAll)
    return { status: 'подключено', connectionId: conn.id, profileId: prof.id, templateId: tid };
  }
  async drop(agentId, c) { if (c.profileId) await this.pc.unbindToolProfile(c.profileId, agentId).catch(() => {}); if (c.connectionId) { await this.pc.archiveToolConnection(c.connectionId).catch(() => {}); await this.own(c.connectionId).catch(() => {}); } }
  // Снять с подключения общую привязку ко всей компании, которую Paperclip ставит сам (профиль «app:<подключение>»)
  async own(connectionId, list) {
    const p = (list || await this.pc.profiles()).find((x) => x.profileKey === 'app:' + connectionId);
    if (!p || !(p.bindings || []).some((b) => b.targetType === 'company')) return false;
    await this.pc.unbindCompany(p.id); return true;
  }
  // Раз в 5 минут: подключения холста (шаблон canvas.api.…), открытые всей компании, — только своему агенту
  async ownAll(now = Date.now()) {
    if (now - (this.ownedAt || 0) < 300000) return 0;
    const mine = new Set((await this.pc.toolConnections()).filter((c) => String(c.config?.templateId || '').startsWith('canvas.api.')).map((c) => c.id));
    const list = await this.pc.profiles(); let n = 0;
    for (const p of list) { const id = p.profileKey.startsWith('app:') ? p.profileKey.slice(4) : ''; if (mine.has(id) && await this.own(id, list)) n++; }
    this.ownedAt = now; if (n) this.store.log('холст', 'подключения закрыты от других агентов', `${n} шт.`); return n;
  }
  async disconnect(agentId, service, Bad, who = 'нейросеть') {
    const list = this.list(agentId), c = list.find((x) => x.service === service); if (!c) throw new Bad('Такого подключения у агента нет', 404);
    await this.drop(agentId, c); this.save(agentId, list.filter((x) => x !== c)); this.store.log(who, 'отключён сервис', `${this.agentName(agentId)} · ${service}`, agentId); return { ok: true };
  }
  // «Разрешить запись» / «Запретить запись» — только ученик, кнопкой в карточке. Новое подключение собирается раньше, чем
  // снимается старое: если сборка не удалась, агент остаётся с прежним. Пока агент работает — не трогаем.
  async setWrite(agentId, service, on, who, Bad) {
    const c = this.list(agentId).find((x) => x.service === service); if (!c) throw new Bad('Такого подключения у агента нет', 404);
    const w = writes(c.methods); if (!w.length) throw new Bad('Нейросеть подключила только чтение: разрешать нечего', 409);
    if ((live(c) !== 'GET') === on) return c;
    if (this.engine.view().agents.find((a) => a.id === agentId)?.state === 'run') throw new Bad('Агент сейчас работает. Дождитесь, пока закончит, и нажмите ещё раз', 409);
    const next = { ...c, allowWrite: on, lastCheck: undefined };
    if (c.connectionId) {
      const secret = c.key ? (await this.pc.secrets()).find((s) => s.key === c.key) : null; if (c.key && !secret) throw new Bad(`Ключа «${c.key}» нет в сейфе`, 409);
      Object.assign(next, await this.build(agentId, this.agentName(agentId), next, secret)); await this.drop(agentId, c).catch(() => {});
    }
    this.save(agentId, this.list(agentId).map((x) => (x.service === service ? next : x)));
    this.store.log(who, on ? 'разрешена запись' : 'запрещена запись', `${this.agentName(agentId)} · ${service}: ${w.join(', ')}`, agentId);
    return next;
  }
  // «Писать другим» / «Писать только на мой адрес» — тумблер почты, только ученик. Пересборка как в setWrite
  async setAnyone(agentId, service, on, who, Bad) {
    const c = this.list(agentId).find((x) => x.service === service); if (!c) throw new Bad('Такого подключения у агента нет', 404);
    if (c.auth !== 'smtp') throw new Bad('Этот тумблер только у почты', 409);
    if ((c.anyone === true) === on) return c;
    if (this.engine.view().agents.find((a) => a.id === agentId)?.state === 'run') throw new Bad('Агент сейчас работает. Дождитесь, пока закончит, и нажмите ещё раз', 409);
    const next = { ...c, anyone: on };
    if (c.connectionId) {
      const secret = c.key ? (await this.pc.secrets()).find((s) => s.key === c.key) : null; if (c.key && !secret) throw new Bad(`Ключа «${c.key}» нет в сейфе`, 409);
      Object.assign(next, await this.build(agentId, this.agentName(agentId), next, secret)); await this.drop(agentId, c).catch(() => {});
    }
    this.save(agentId, this.list(agentId).map((x) => (x.service === service ? next : x)));
    this.store.log(who, on ? 'разрешено писать другим' : 'письма только на адрес ученика', `${this.agentName(agentId)} · ${service}`, agentId);
    return next;
  }
  // Ученик положил ключ — подключения, которые его ждали, достраиваются сами
  async finishPending(key) {
    const secret = (await this.pc.secrets()).find((s) => s.key === key); if (!secret) return [];
    const done = [];
    for (const n of this.store.all("select agent_id from nodes where kind='agent' and connections like ?", `%"key":"${key}"%`)) {
      const list = this.list(n.agent_id), name = this.agentName(n.agent_id);
      for (const c of list.filter((x) => x.key === key && x.status === 'нужен ключ')) {
        try { Object.assign(c, await this.build(n.agent_id, name, c, secret)); done.push(`${name} · ${c.service}`); this.store.event(`${name}: подключён «${c.service}»`, n.agent_id); }
        catch (e) { c.status = 'ошибка: ' + e.message.slice(0, 120); }
      }
      this.save(n.agent_id, list);
    }
    return done;
  }
  // Пробный запрос от имени агента через Paperclip — так же, как сделает сам агент
  async test(agentId, service, p, Bad) {
    const c = this.list(agentId).find((x) => x.service === service); if (!c) throw new Bad('Такого подключения у агента нет', 404);
    if (!c.connectionId) throw new Bad(c.status === 'нужен ключ' ? `Сначала положите ключ «${c.key}» в сейф` : 'Подключение не готово', 409);
    // Google Таблицы без пути: у базового адреса нет id таблицы (Google отвечает HTML-страницей), поэтому id берём из ссылки ключа в Сейфе
    const sheets = c.auth === 'google' && p?.path === undefined && !c.check; let sid = '';
    if (sheets) {
      sid = String(this.store.one('select link from keymeta where key=?', c.key || '')?.link || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/)?.[1] || '';
      if (!sid) { const text = 'В Сейфе у ключа нет ссылки на таблицу — проверьте с --path ID_ТАБЛИЦЫ'; c.lastCheck = { at: new Date().toISOString(), ok: false, text }; this.save(agentId, this.list(agentId).map((x) => (x.service === service ? c : x))); return { ok: false, text }; }
    }
    const mail = c.auth === 'smtp', path_ = sheets ? sid : p?.path ?? c.check ?? '', args = mail ? {} : { method: 'GET', path: path_, ...(sheets ? { query: { fields: 'properties.title,sheets.properties.title' } } : p?.query ? { query: p.query } : {}) };
    // Paperclip мог ещё не узнать инструмент модуля: обновляем список и пробуем ещё раз
    const once = () => this.pc.testToolCall(c.connectionId, agentId, args, mail ? 'check_mail' : 'request').catch((e) => ({ error: { message: e.message } }));
    let r = await once(); if (/not found/i.test(r?.error?.message || '')) { await this.pc.refreshCatalog(c.connectionId).catch(() => {}); r = await once(); }
    let text = r?.result?.content ?? r?.error?.message ?? JSON.stringify(r).slice(0, 400);
    const ok = !r?.error && (mail ? /^Почта работает/ : /^HTTP 2/).test(String(text));
    if (!mail) text = tidy(String(text), ok, sheets);
    // метку «работает / проверка не прошла» в карточке ставит только обычная проверка; пробный запрос по другому пути — нет
    if (p?.path === undefined || p.path === (c.check ?? '')) { c.lastCheck = { at: new Date().toISOString(), ok, text: String(text).slice(0, 300) }; this.save(agentId, this.list(agentId).map((x) => (x.service === service ? c : x))); }
    return { decision: r?.decision, ok, text: String(text).slice(0, 4000) };
  }
}
