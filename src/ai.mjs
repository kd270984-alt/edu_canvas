// Вход в ChatGPT по подписке — с холста, без Paperclip. Ученик нажимает «Подключить ChatGPT», открывает страницу
// входа OpenAI и вводит код; Paperclip хранит вход у себя (холст и нейросеть его не видят). Затем холст привязывает
// к входу агентов Codex: доступ агента к подключению + runtimeConfig.aiConnection + повторная проверка агента.
// Без привязки Paperclip не может запустить агента (harness_auth_failed), без доступа — «not permitted for this agent».
// Второй способ — ключ API OpenAI: ученик кладёт его в сейф холста, Paperclip проверяет ключ у OpenAI и хранит сам.
// По ключу агент платит со счёта OpenAI за каждое слово. На ключ холст переводит агента только явно (кнопка ученика
// или canvas agent ai ID api после его «да»); новые агенты и повторный вход по подписке агентов с ключа не уводят.
const OPENAI = /^https:\/\/auth\.openai\.com\/[^\s"'<>]*$/;
const NAME = 'ChatGPT — холст', NAME_API = 'OpenAI API — холст';
const KEYLIKE = /^sk-[A-Za-z0-9_-]{20,400}$/;
// Ответ Paperclip на ключ — словами ученика. Сам ключ в текст ошибки не попадает никогда.
function keyError(e) {
  const m = String(e?.message || '');
  if (/rejected this API key/i.test(m)) return 'OpenAI не принял ключ. Проверьте, что скопировали его целиком и он не удалён на platform.openai.com → API keys';
  if (/could not verify|Try again/i.test(m)) return 'OpenAI сейчас не ответил на проверку ключа. Попробуйте ещё раз через минуту';
  if (/changed\. Start reconnect again/i.test(m)) return 'Ключ как раз меняли. Попробуйте ещё раз';
  return 'Paperclip не сохранил ключ: ' + m.replace(/sk-[A-Za-z0-9_-]+/g, 'sk-…').slice(0, 200);
}
export const isCodex = (a) => (a?.adapterType === 'paperclip_runner' && (a.adapterConfig?.provider ?? 'codex') === 'codex') || a?.adapterType === 'codex_local';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// 0.4.5 (прогон 07.12.2026): закрытое окно вход не отменяет — холст сам ждёт его до 10 минут и подключает агентов;
// пока ждёт, в «Сейфе» видно «ждём вход» и кнопку «Показать код» (код и ссылка — только ученику, не нейросети).
export const WAIT_MS = 10 * 60 * 1000;

export class AiLogin {
  constructor({ store, pc, engine, pause = 1500, every = 4000, wait = WAIT_MS }) {
    Object.assign(this, { store, pc, engine, pause, every, wait }); this.attempt = null; this.last = null; this.busy = null; this.timer = 0;
  }
  // Подключения OpenAI, общие: по подписке (sub) и по ключу API (api) — рабочие, свои (холста) первыми; mine — ключ холста в любом состоянии
  async both() {
    const l = (await this.pc.aiConnections()).filter((c) => c.provider === 'openai' && c.ownership === 'shared');
    const pick = (m, n) => { const x = l.filter((c) => c.method === m && c.status === 'connected'); return x.find((c) => c.name === n) || x[0] || null; };
    return { sub: pick('subscription', NAME), api: pick('api_key', NAME_API), mine: l.find((c) => c.method === 'api_key' && c.name === NAME_API) || null };
  }
  // Вход, к которому холст привязывает агентов по умолчанию: ChatGPT по подписке
  async current() { return (await this.both()).sub; }
  // Агенты холста на Codex (построенные нейросетью), из живого списка Paperclip
  ours() { return this.engine.s.agents.filter((a) => a.status !== 'terminated' && isCodex(a) && this.store.node(a.id)?.kind === 'agent'); }
  async view() {
    let c = null, k = null, mine = null, error = null; try { ({ sub: c, api: k, mine } = await this.both()); } catch (e) { error = e.message; }
    const list = this.ours(), id = (a) => a.runtimeConfig?.aiConnection?.connectionId, on = (a) => !!c && id(a) === c.id, onk = (a) => !!k && id(a) === k.id;
    return { connected: !!c, name: c?.name || '', account: c?.accountLabel || '', bound: list.filter(on).map((a) => a.name), unbound: list.filter((a) => !on(a) && !onk(a)).map((a) => ({ id: a.id, name: a.name })),
      api: { connected: !!k, broken: !k && !!mine, bound: list.filter(onk).map((a) => a.name) }, waiting: !!this.attempt?.code, left: this.left(), error };
  }
  // Положить или заменить ключ API OpenAI. Paperclip сначала проверяет ключ у OpenAI; агенты на ключе остаются на нём.
  async setKey(value, who, Bad) {
    const key = String(value ?? '').trim();
    if (!KEYLIKE.test(key)) throw new Bad('Это не похоже на ключ API OpenAI: он начинается с sk- и длиной несколько десятков знаков, без пробелов', 400);
    const { mine } = await this.both();
    try { await this.pc.aiCreate({ provider: 'openai', method: 'api_key', name: NAME_API, ownership: 'shared', apiKey: key, ...(mine ? { connectionId: mine.id } : {}), agentIds: [], allAgents: false }); }
    catch (e) { throw new Bad(keyError(e), e?.status === 422 || e?.status === 400 ? 400 : 502); }
    const { api } = await this.both(); if (!api) throw new Bad('Paperclip сохранил ключ, но не показывает подключение. Обновите страницу', 502);
    this.store.log(who, mine ? 'ключ API OpenAI заменён' : 'в сейф положен ключ API OpenAI', 'проверен у OpenAI');
    return { ok: true, again: !!mine };
  }
  // Убрать ключ API OpenAI из сейфа. Агентов на ключе сначала переводят на подписку — иначе они встанут.
  async dropKey(who, Bad) {
    const { api, mine } = await this.both(), c = mine || api; if (!c) throw new Bad('Ключа API OpenAI в сейфе нет', 404);
    const on = this.ours().filter((a) => a.runtimeConfig?.aiConnection?.connectionId === c.id).map((a) => a.name);
    if (on.length) throw new Bad(`На ключе работают: ${on.join(', ')}. Сначала переведите их на подписку ChatGPT — в карточке агента`, 409);
    await this.pc.toolDelete(c.id); this.store.log(who, 'убран ключ API OpenAI', ''); return { ok: true };
  }
  // Перевести агента: way 'api' — на ключ API OpenAI, иначе — на подписку ChatGPT
  async use(agentId, way, Bad) {
    const { sub, api } = await this.both(), c = way === 'api' ? api : sub;
    if (!c) throw new Bad(way === 'api' ? 'Ключа API OpenAI в сейфе нет. Ученик кладёт его сам: «Сейф» → «Ключ API OpenAI»' : 'Сначала подключите ChatGPT', 409);
    await this.bind(agentId, c); return c;
  }
  // Начать вход: Paperclip запускает вход Codex по коду и отдаёт ссылку OpenAI и код. Уже есть вход — это «войти заново».
  async start(who, Bad) {
    const c = await this.current();
    if (this.attempt) { await this.pc.aiCancel(this.attempt.sid).catch(() => {}); this.attempt = null; }
    this.last = null; clearTimeout(this.timer);
    const intent = { provider: 'openai', method: 'subscription', name: c?.name || NAME, ownership: 'shared', ...(c ? { connectionId: c.id } : {}), agentIds: c ? [] : this.ours().map((a) => a.id).slice(0, 1000), allAgents: false };
    const a = await this.pc.aiStart(intent); if (!a?.sessionId) throw new Bad('Paperclip не начал вход. Попробуйте ещё раз', 502);
    this.attempt = { sid: a.sessionId, intent, who, again: !!c };
    for (let i = 0; i < 20; i++) {
      const r = await this.pc.aiCheck(intent, a.sessionId);
      if (r.code && OPENAI.test(r.authorizationUrl || '')) {
        if (this.attempt?.sid !== a.sessionId) throw new Bad('Вход начали заново в другом окне', 409);
        Object.assign(this.attempt, { url: r.authorizationUrl, code: String(r.code).slice(0, 40), until: Date.now() + this.wait }); this.watch();
        return this.pending();
      }
      if (r.status === 'expired' || r.error) { this.attempt = null; throw new Bad(r.error ? 'OpenAI: ' + String(r.error).slice(0, 200) : 'Вход не начался. Попробуйте ещё раз', 502); }
      await sleep(this.pause);
    }
    await this.cancel(); throw new Bad('OpenAI не выдал код. Попробуйте ещё раз через минуту', 504);
  }
  // Сколько секунд холст ещё ждёт вход (0 — не ждёт)
  left() { const t = this.attempt; return t?.until ? Math.max(0, Math.round((t.until - Date.now()) / 1000)) : 0; }
  // Код и ссылка ожидающего входа — для «Показать код» в Сейфе (только ученику)
  pending() { const t = this.attempt; return t?.code ? { url: t.url, code: t.code, again: t.again, left: this.left() } : { none: true }; }
  // Холст ждёт вход сам, даже если окно закрыли: каждые несколько секунд спрашивает Paperclip, пока не выйдет время
  watch() {
    const t = this.attempt; clearTimeout(this.timer);
    const tick = async () => { if (this.attempt !== t) return; await this.check().catch(() => {}); if (this.attempt === t) { this.timer = setTimeout(tick, this.every); this.timer.unref?.(); } };
    this.timer = setTimeout(tick, this.every); this.timer.unref?.();
  }
  // Ученик ввёл код? Готово → сохранить вход и привязать агентов холста. Окно и сам холст спрашивают одновременно —
  // поэтому один проход за раз; итог помнится, чтобы окно, открытое позже, его увидело.
  check() { if (!this.busy) this.busy = this.step().finally(() => { this.busy = null; }); return this.busy; }
  done(r) { this.attempt = null; clearTimeout(this.timer); this.last = r; return r; }
  async step() {
    const t = this.attempt; if (!t) return this.last || { status: 'нет' };
    if (t.until && Date.now() > t.until) {
      await this.pc.aiCancel(t.sid).catch(() => {}); this.store.log(t.who, 'вход в ChatGPT не завершён', 'прошло 10 минут');
      return this.done({ status: 'не вышло', text: 'Десять минут на вход прошли. Нажмите «Подключить ChatGPT» и начните заново' });
    }
    const r = await this.pc.aiCheck(t.intent, t.sid);
    if (r.status === 'sign_in_required' && !r.error) return { status: 'ждём', left: this.left() };
    if (r.status !== 'ready') { await this.pc.aiCancel(t.sid).catch(() => {}); return this.done({ status: 'не вышло', text: r.error ? String(r.error).slice(0, 200) : 'Время на вход вышло. Начните заново' }); }
    await this.pc.aiSave(t.intent, t.sid); this.done(null);
    const c = await this.current(); if (!c) return this.done({ status: 'не вышло', text: 'Paperclip сохранил вход, но не показывает его. Обновите страницу' });
    this.store.log(t.who, t.again ? 'вход в ChatGPT обновлён' : 'подключён ChatGPT', c.accountLabel || c.name);
    // Агентов на рабочем ключе API не трогаем: на ключ их перевели нарочно
    const { api } = await this.both().catch(() => ({})), keep = (x) => !!api && x.runtimeConfig?.aiConnection?.connectionId === api.id;
    const bound = []; for (const a of this.ours().filter((x) => x.runtimeConfig?.aiConnection?.connectionId !== c.id && !keep(x))) { try { await this.bind(a.id, c); bound.push(a.name); } catch { /* агент останется с кнопкой в карточке */ } }
    await this.engine.fast(); this.store.changed?.();
    return this.done({ status: 'готово', account: c.accountLabel || '', bound });
  }
  async cancel() { const t = this.attempt; this.attempt = null; this.last = null; clearTimeout(this.timer); if (t) await this.pc.aiCancel(t.sid).catch(() => {}); return { ok: true }; }
  // Привязать одного агента к входу (кнопка в карточке, новый агент при стройке)
  async bind(agentId, c) { c ||= await this.current(); if (!c) return null; await this.pc.bindAi(agentId, c); this.follow(agentId); return c; }
  // Paperclip мог начать проверку агента раньше привязки и остановиться на «нет входа»: тогда одна повторная проверка
  follow(agentId, ms = 120000, every = 3000) {
    const end = Date.now() + ms, tick = async () => {
      let a; try { a = await this.pc.agent(agentId); } catch { return; }
      if (a.lifecycleError) { await this.pc.retry(agentId).catch(() => {}); return; }
      if (a.lifecycleState !== 'ready' && Date.now() < end) setTimeout(tick, every).unref?.();
    };
    setTimeout(tick, every).unref?.();
  }
}
