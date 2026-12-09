// Телеграм-группа → один агент (например, Люся: счета из группы → 1С). Бот один, и читатель у него тоже один — сам агент:
// он забирает сообщения (getUpdates), отвечает в группе и подтверждает прочитанное (offset). Холст ключа бота не видит и
// ничего не подтверждает: он только заглядывает через подключение агента (getUpdates без offset) и, увидев новое
// сообщение в выбранной группе, ставит агенту задачу. Пока агент работает или его задача из группы не закрыта — не
// заглядывает: два одновременных getUpdates Телеграм не любит.
export const SERVICE = 'Телеграм';
const OPEN = new Set(['todo', 'in_progress', 'in_review', 'blocked', 'backlog']); // как в engine.mjs: задача не закрыта
const EVERY = 20000;
const body = (text) => { const s = String(text || ''); const i = s.indexOf('\n'); try { return JSON.parse(i >= 0 ? s.slice(i + 1) : s); } catch { return null; } };
const msgOf = (u) => u.message || u.edited_message || u.channel_post || u.my_chat_member || null;
export function chatsFrom(updates) {
  // группа стала супергруппой (бот стал администратором, включили темы) — у неё новый номер, старую не показываем
  const old = new Set((updates || []).flatMap((u) => { const x = msgOf(u); return x?.migrate_to_chat_id ? [x.chat?.id] : x?.migrate_from_chat_id ? [x.migrate_from_chat_id] : []; }).map(String));
  const m = new Map();
  for (const u of updates || []) { const x = msgOf(u), c = x?.chat; if (!c || c.type === 'private') continue; const prev = m.get(c.id); m.set(c.id, { id: c.id, title: c.title || String(c.id), type: c.type, date: Math.max(prev?.date || 0, x.date || 0), n: (prev?.n || 0) + (u.my_chat_member ? 0 : 1) }); }
  return [...m.values()].filter((c) => !old.has(String(c.id))).sort((a, b) => b.date - a.date);
}
// Новые сообщения выбранной группы после уже замеченных (по номеру; Телеграм после недели тишины начинает номера заново — тогда по дате)
export function fresh(updates, chatId, seen = 0, seenDate = 0) {
  return (updates || []).filter((u) => { const x = u.message || u.edited_message || u.channel_post; return x && String(x.chat?.id) === String(chatId) && (u.update_id > seen || (x.date || 0) > seenDate); });
}
export function taskText(conf, list) {
  const files = list.filter((u) => { const x = u.message || u.edited_message || u.channel_post; return x?.document || x?.photo; }).length;
  return `В группе «${conf.chatTitle}» новых сообщений: ${list.length}${files ? `, из них с файлами: ${files}` : ''}.\n\n`
    + `Группа: chat_id ${conf.chatId}. Номера сообщений (update_id): ${list[0].update_id} … ${list[list.length - 1].update_id}.\n`
    + 'Забери их сам (getUpdates, без offset), разбери по своей инструкции и ответь в группе (sendMessage с reply_to_message_id). '
    + 'В конце подтверди прочитанное: getUpdates с offset = последний update_id + 1. Сообщения из других чатов не разбирай.';
}

export class Telegram {
  constructor({ store, pc, engine, connector }) { this.store = store; this.pc = pc; this.engine = engine; this.connector = connector; this.last = 0; this.busy = false; }
  conf() { try { return JSON.parse(this.store.meta('telegram') || '{}'); } catch { return {}; } }
  save(c) { this.store.meta('telegram', JSON.stringify(c)); this.store.changed?.(); return c; }
  agent(id) { return this.engine.view().agents.find((a) => a.id === id); }
  conn(c = this.conf()) { return c.agentId ? this.connector.list(c.agentId).find((x) => x.service === SERVICE) : null; }
  // Запрос от имени агента через его подключение, ответ целиком (проверка подключения обрезает его до 4000 знаков,
  // а getUpdates с русскими названиями групп длиннее)
  async call(agentId, path, query, Bad) {
    const c = this.connector.list(agentId).find((x) => x.service === SERVICE); if (!c?.connectionId) throw new Bad('Бот не подключён к агенту', 409);
    const args = { method: 'GET', path, ...(query ? { query } : {}) }, once = () => this.pc.testToolCall(c.connectionId, agentId, args).catch((e) => ({ error: { message: e.message } }));
    let r = await once(); if (/not found/i.test(r?.error?.message || '')) { await this.pc.refreshCatalog(c.connectionId).catch(() => {}); r = await once(); }
    const text = String(r?.result?.content ?? r?.error?.message ?? ''); return { ok: !r?.error && /^HTTP 2/.test(text), data: body(text), text };
  }
  async updates(agentId, Bad) {
    for (const limit of [50, 10]) { const r = await this.call(agentId, 'getUpdates', { timeout: 0, limit }, Bad); if (r.data?.ok) return r.data.result; if (!r.ok) throw new Bad('Телеграм не ответил: ' + String(r.text).split('\n')[0].slice(0, 160), 502); }
    throw new Bad('Ответ Телеграма не разобрать — попробуйте ещё раз', 502);
  }

  async view() {
    const c = this.conf(), cn = this.conn(c), a = c.agentId ? this.agent(c.agentId) : null;
    let keys = []; try { keys = (await this.pc.secrets()).map((s) => ({ key: s.key, name: s.name })); } catch { /* сейф недоступен */ }
    return { ...c, agentName: a?.name || null, agentState: a?.state || null, connected: cn?.status === 'подключено', canReply: !!cn && cn.allowWrite !== false, agents: this.engine.view().agents.map((x) => ({ id: x.id, name: x.name })), keys };
  }
  // Человек в разделе «Телеграм» выбирает ключ бота и агента. Это и есть его согласие: агент читает и отвечает в группе.
  async connect(agentId, key, who, Bad) {
    const a = this.agent(agentId); if (!a) throw new Bad('Такого агента нет', 404);
    if (!/^[a-zA-Z0-9_.-]{2,120}$/.test(String(key || ''))) throw new Bad('Выберите ключ бота из сейфа');
    const old = this.conf(); if (old.agentId && old.agentId !== agentId && this.conn(old)) await this.connector.disconnect(old.agentId, SERVICE, Bad, who).catch(() => {});
    const e = await this.connector.connect(agentId, { service: SERVICE, url: 'https://api.telegram.org', auth: 'path:bot', key, methods: 'GET,POST', perMinute: 30, check: 'getMe', note: 'группа: читает сообщения и файлы, отвечает в группе' }, Bad, who);
    if (e.status !== 'подключено') throw new Bad(e.status === 'нужен ключ' ? `Ключа «${key}» нет в сейфе` : 'Подключение не собралось: ' + e.status, 409);
    await this.connector.setWrite(agentId, SERVICE, true, who, Bad);
    const me = await this.call(agentId, 'getMe', null, Bad); if (!me.ok || !me.data?.ok) throw new Bad('Телеграм не принял ключ: проверьте токен бота от @BotFather', 409);
    this.store.log(who, 'подключён Телеграм-бот', `@${me.data.result.username} → ${a.name}`, agentId); this.store.event(`${a.name}: подключён Телеграм-бот @${me.data.result.username}`, agentId);
    return this.save({ agentId, key, bot: me.data.result.username, chatId: old.agentId === agentId ? old.chatId : null, chatTitle: old.agentId === agentId ? old.chatTitle : null, on: false, seen: 0, seenDate: 0, lastTask: null, lastAt: null, note: '' });
  }
  async disconnect(who, Bad) {
    const c = this.conf(); if (c.agentId && this.conn(c)) await this.connector.disconnect(c.agentId, SERVICE, Bad, who).catch(() => {});
    this.store.log(who, 'отключён Телеграм-бот', c.bot ? '@' + c.bot : ''); return this.save({});
  }
  // Группы, где бот видел сообщения. Ничего не подтверждает — агент потом заберёт всё сам.
  async chats(Bad) {
    const c = this.conf(); if (!c.agentId) throw new Bad('Сначала подключите бота к агенту', 409);
    if (this.agent(c.agentId)?.state === 'run') throw new Bad('Агент сейчас работает с ботом. Нажмите ещё раз, когда закончит', 409);
    return { items: chatsFrom(await this.updates(c.agentId, Bad)) };
  }
  setChat(chatId, title, who, Bad) {
    const c = this.conf(); if (!c.agentId) throw new Bad('Сначала подключите бота к агенту', 409); if (!/^-?\d{3,20}$/.test(String(chatId))) throw new Bad('Непонятная группа');
    this.store.log(who, 'выбрана группа Телеграма', String(title || chatId)); return this.save({ ...c, chatId: String(chatId), chatTitle: String(title || chatId).slice(0, 120), seen: 0, seenDate: Math.floor(Date.now() / 1000) - 1 });
  }
  setOn(on, who, Bad) {
    const c = this.conf(); if (on && (!c.agentId || !c.chatId)) throw new Bad('Сначала подключите бота и выберите группу', 409);
    this.store.log(who, on ? 'включён приём из Телеграма' : 'выключен приём из Телеграма', c.chatTitle || ''); return this.save({ ...c, on, note: '' });
  }
  // Раз в 20 секунд: есть новые сообщения группы — задача агенту. Одна открытая задача из группы за раз.
  async tick(now = Date.now()) {
    const c = this.conf(); if (!c.on || !c.agentId || !c.chatId || this.busy || now - this.last < EVERY) return null;
    // Агент в сбое или ждёт человека — новых задач не копим: прошлые сообщения он ещё не подтвердил и разобрал бы их дважды
    const a = this.agent(c.agentId), open = c.lastTask && (this.engine.s.issues || []).find((i) => i.id === c.lastTask && OPEN.has(i.status));
    const wait = !a ? '' : a.state === 'err' ? `агент «${a.name}» в сбое — сообщения ждут` : a.state === 'ask' ? `агент «${a.name}» ждёт человека — сообщения ждут` : ['blocked', 'in_review'].includes(open?.status) ? `задача ${c.lastKey || ''} не закрыта — сообщения ждут` : '';
    if (wait && c.note !== wait) this.save({ ...c, note: wait }); // ученик видит в разделе «Телеграм», почему тихо
    if (!a || ['run', 'off', 'prep', 'err', 'ask'].includes(a.state) || open) return null;
    this.busy = true; this.last = now;
    // Пока шёл запрос, ученик мог выключить приём или сменить бота: сохраняем поверх свежих настроек и только если всё то же
    const same = () => { const n = this.conf(); return n.on && n.agentId === c.agentId && n.chatId === c.chatId ? n : null; };
    try {
      const list = fresh(await this.updates(c.agentId, Error), c.chatId, c.seen, c.seenDate); if (!list.length) { const n = same(); if (n?.note) this.save({ ...n, note: '' }); return null; }
      if (!same()) return null;
      const i = await this.pc.createIssue({ title: `Новые сообщения в группе «${c.chatTitle}»`, description: taskText(c, list), assigneeAgentId: c.agentId, status: 'todo' });
      const top = list[list.length - 1], x = top.message || top.edited_message || top.channel_post, n = this.conf();
      this.save({ ...n, seen: Math.max(c.seen || 0, ...list.map((u) => u.update_id)), seenDate: Math.max(c.seenDate || 0, x?.date || 0), lastTask: i.id, lastKey: i.identifier, lastAt: new Date().toISOString(), note: '' });
      this.store.event(`${a.name}: ${list.length} нов. сообщ. из «${c.chatTitle}» — задача ${i.identifier}`, c.agentId); this.store.log('холст', 'сообщения из Телеграма переданы агенту', `${i.identifier} · ${a.name}`, c.agentId);
      return i.identifier;
    } catch (e) { const n = same(); if (n) this.save({ ...n, note: String(e.message || e).slice(0, 160) }); return null; }
    finally { this.busy = false; }
  }
}
