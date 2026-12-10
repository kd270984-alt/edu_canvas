// Живое состояние: опрашивает Paperclip и собирает один снимок для холста. Правило: на холсте только то,
// что действительно происходит; чего Paperclip не сказал, того снимок не выдумывает (null).
const OPEN = new Set(['todo', 'in_progress', 'in_review', 'blocked', 'backlog']);
const t = (x) => (x ? Date.parse(x) || 0 : 0);
import { view as schedView } from './schedule.mjs'; import { pendingQuestion } from './ask.mjs';
// Где у задачи бывает вопрос агента человеку: она остановлена или на приёмке
export const ASKABLE = new Set(['blocked', 'in_review']);

const PREP = new Set(['preparing', 'verifying', 'resuming']);
// Ответили на вопрос агента, а Paperclip ещё не перезапустил его (status=error остаётся): 10 минут считаем, что агент продолжит
export const ANSWER_WAIT = 600000, ANSWER_TEXT = 'ответ отправлен — агент продолжит';
export const continuing = (a, answered, now = Date.now()) => { const at = answered?.get?.(a.id) || 0; return !!at && a.status === 'error' && now - at < ANSWER_WAIT && t(a.lastHeartbeatAt) <= at; };
export function agentState(a, runs, issues, asks, answered) {
  // новый агент у Paperclip числится «на паузе», пока готовится; это не пауза от человека
  if (a.lifecycleState === 'resuming') return 'prep';
  if (a.lifecycleState === 'pausing') return 'off';
  if (PREP.has(a.lifecycleState) && !(a.lifecycleHolds || []).length) return a.lifecycleError ? 'err' : 'prep';
  if (a.status === 'paused' || a.status === 'terminated' || a.status === 'pending_approval') return a.status === 'pending_approval' ? 'ask' : 'off';
  // агент спросил человека и ждёт ответа: Paperclip при этом может держать его в status=error (оборвался запуск) — это не сбой
  if (asks?.size && issues.some((i) => i.assigneeAgentId === a.id && asks.has(i.id))) return 'ask';
  if (a.status === 'error') return continuing(a, answered) ? 'run' : 'err'; // новый запуск после ответа упал — обычный сбой
  if (a.status === 'running' || runs.some((r) => r.agentId === a.id && (r.status === 'running' || r.status === 'queued'))) return 'run';
  // ждёт человека: его задача сдана на проверку или заблокирована и ею владеет человек
  if (issues.some((i) => i.assigneeAgentId === a.id && i.status === 'blocked')) return 'ask';
  return 'idle';
}
const codex = (a) => (a.adapterType === 'paperclip_runner' && (a.adapterConfig?.provider ?? 'codex') === 'codex') || a.adapterType === 'codex_local';
const NOAI = 'нет входа в ChatGPT: кнопка «Подключить ChatGPT» во вкладке «Сейчас»';
// Вход агента в ChatGPT жив? Общий вход (shared) — по списку живых входов Paperclip (null — список ещё не получен);
// личный (responsible_user) не виден холсту — судим по ошибке агента. После смены владельца Paperclip (Claim) прежний
// вход пропадает, а настройка у агента остаётся: «подключён» по одной настройке было бы неправдой (testduo 07.12).
const DEADAI = /Connect an account|personal default|AI account is unavailable|account is unavailable/i;
export function aiOk(a, live) { const c = a.runtimeConfig?.aiConnection; if (!c) return false; if (c.connectionId && Array.isArray(live) && !live.includes(c.connectionId)) return false; return !DEADAI.test(`${a.lifecycleError || ''} ${a.errorReason || ''}`); }
const RU = [[DEADAI, 'вход в ChatGPT у агента не работает: «Подключить ChatGPT» во вкладке «Сейчас»'], [/Execution configuration check failed|execution test did not pass|harness_test_failed/i, 'агент не прошёл самопроверку Paperclip: «Проверить ещё раз»; повторится — canvas check'], [/no live execution path/i, 'Paperclip не смог запустить агента: «Проверить ещё раз»; повторится — canvas check'], [/Provider session ended|native_provider_terminal_failed|notification_transport_failed/i, 'запуск агента оборвался на стороне Paperclip; задача сохранена — откройте её в карточке']];
const ru = (t) => (RU.find(([r]) => r.test(t))?.[1]) || t;
const why = (a) => { const e = a.lifecycleError || ''; if (/Authentication failed|sign in|harness_auth|not permitted/i.test(e)) return codex(a) && !a.runtimeConfig?.aiConnection ? NOAI : 'Paperclip не смог войти в ChatGPT. Нажмите «Проверить ещё раз»; не поможет — «Войти заново» во вкладке «Сейчас»'; if (!e && codex(a) && !a.runtimeConfig?.aiConnection && PREP.has(a.lifecycleState)) return NOAI; const m = /^Process exited with code (-?\d+)/.exec(a.errorReason || ''); return ru(e) || (m ? `Программа завершилась с ошибкой, код ${m[1]}` : ru(a.errorReason || '') || ({ manual: 'выключен человеком', budget: 'кончился бюджет', setup: 'готовится' }[a.pauseReason] ?? a.pauseReason) || ''); };
const MODEL = { codex_local: 'Codex', claude_local: 'Claude', kimi_local: 'Kimi', gemini_local: 'Gemini', process: 'своя программа' };
// Окно лимита подписки по-русски: «5h limit» → «5 ч», «weekly» → «неделя»
export function windowName(l) { const t = String(l || ''); const h = t.match(/(\d+)\s*h/i), d = t.match(/(\d+)\s*d/i); return h ? h[1] + ' ч' : /week|7\s*d/i.test(t) ? 'неделя' : d ? d[1] + ' дн' : /month/i.test(t) ? 'месяц' : t.slice(0, 20); }
// Число для счётчика на карточке: до 1000 как есть, тысячи «110к», миллионы «1,1 м»
export function short(n) {
  n = Math.max(0, Math.round(Number(n) || 0)); if (n < 1000) return String(n);
  const f = (v, u) => { const r = v < 10 ? Math.round(v * 10) / 10 : Math.round(v); return String(r).replace('.', ',') + u; };
  if (n < 999500) return f(n / 1000, 'к');
  return f(n / 1e6, ' м');
}
export function snapshot({ agents, runs, issues, costs, quota, error, at, routines = [], ai = null, asks = new Map(), answered = new Map() }) {
  const inReview = issues.filter((i) => i.status === 'in_review');
  const list = agents.filter((a) => a.status !== 'terminated').map((a) => {
    const mine = issues.filter((i) => i.assigneeAgentId === a.id && OPEN.has(i.status));
    // что делает прямо сейчас: сначала задача из живого запуска, потом последняя начатая
    const on = runs.find((r) => r.agentId === a.id && r.issueId)?.issueId;
    const asking = a.status !== 'paused' && a.status !== 'terminated' && issues.find((i) => i.assigneeAgentId === a.id && asks.has(i.id)), state = agentState(a, runs, issues, asks, answered), cont = state === 'run' && continuing(a, answered);
    const cur = issues.find((i) => i.id === on) || (state === 'ask' && asking) || mine.filter((i) => i.status === 'in_progress').sort((x, y) => t(y.lastActivityAt) - t(x.lastActivityAt))[0];
    const c = costs.find((x) => x.agentId === a.id);
    return {
      id: a.id, name: a.name, title: a.title || '', role: a.role || '', state, asking: state === 'ask' && !!asking, reason: state === 'ask' && asking ? '' : cont ? ANSWER_TEXT : why(a), continuing: cont, unready: PREP.has(a.lifecycleState) && a.lifecycleState !== 'resuming',
      engine: MODEL[a.adapterType === 'paperclip_runner' ? (a.adapterConfig?.provider || 'codex') + '_local' : a.adapterType] || a.adapterType, model: a.adapterConfig?.model || '', effort: a.adapterConfig?.modelReasoningEffort || '', search: codex(a) ? a.adapterConfig?.search !== false : false, ai: codex(a) ? aiOk(a, ai) : null, aiWay: codex(a) && a.runtimeConfig?.aiConnection ? (a.runtimeConfig.aiConnection.method === 'api_key' ? 'api' : 'subscription') : null,
      task: cur ? { id: cur.id, key: cur.identifier, title: cur.title } : null,
      done: issues.filter((i) => i.assigneeAgentId === a.id && i.status === 'done').length, tokens: c && (c.inputTokens || c.outputTokens) ? short((c.inputTokens || 0) + (c.outputTokens || 0)) : null,
      queue: mine.length, last: a.lastHeartbeatAt || null, budgetCents: a.budgetMonthlyCents || 0,
      cost: c ? { sub: c.subscriptionRunCount || 0, api: c.apiRunCount || 0, cents: c.costCents || 0, input: c.inputTokens || 0, cached: c.cachedInputTokens || 0, output: c.outputTokens || 0 } : null,
      manager: a.reportsTo || null, editable: a.adapterType !== 'process',
      schedules: routines.filter((r) => r.assigneeAgentId === a.id).map(schedView),
    };
  });
  const q = (quota || []).filter((p) => p.ok).flatMap((p) => { const W = (p.windows || []).filter((w) => w.usedPercent !== null && w.usedPercent !== undefined); return W.map((w) => ({ provider: p.provider, window: W.length > 1 ? windowName(w.label) : '', percent: Math.round(w.usedPercent), resets: w.resetsAt || null })); });
  return { at, error: error || null, agents: list, quota: q, waiting: inReview.map((i) => ({ id: i.id, key: i.identifier, title: i.title, agent: i.assigneeAgentId })), counts: { agents: list.length, running: list.filter((x) => x.state === 'run').length, queue: list.reduce((n, x) => n + x.queue, 0) } };
}

export class Engine {
  constructor(pc, { fast = 2000, slow = 8000, rare = 60000 } = {}) { this.pc = pc; this.p = { fast, slow, rare }; this.s = { agents: [], runs: [], issues: [], costs: [], quota: [], error: 'Ещё не подключались', at: null, asks: new Map(), answered: new Map() }; this.askSeen = new Map(); this.subs = new Set(); this.json = ''; this.timers = []; this.busy = {}; this.hooks = {}; }
  view() { return snapshot(this.s); }
  on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
  // После удачного шага опроса (например, свежие задачи — проверить связи)
  after(name, fn) { (this.hooks[name] ||= []).push(fn); }
  emit() { const v = this.view(), j = JSON.stringify({ ...v, at: 0 }); if (j !== this.json) { this.json = j; for (const f of this.subs) f(v); } }
  async step(name, fn) {
    if (this.busy[name]) return; this.busy[name] = true; let ok = false;
    try { await this.pc.pickCompany(); if (!this.pc.company) throw new Error('В Paperclip нет компании'); await fn(); ok = true; if (name === 'fast') this.s.error = null; this.s.at = new Date().toISOString(); }
    catch (e) { if (name === 'fast') this.s.error = e.message; }
    finally { this.busy[name] = false; this.emit(); }
    if (ok) for (const h of this.hooks[name] || []) await Promise.resolve().then(h).catch(() => {});
  }
  fast() { return this.step('fast', async () => { const [a, r] = await Promise.all([this.pc.agents(), this.pc.liveRuns()]); this.s.agents = a; this.s.runs = r; }); }
  slow() { return this.step('slow', async () => { const [i, r, c] = await Promise.allSettled([this.pc.issues(), this.pc.routines ? this.pc.routines() : [], this.pc.aiConnections ? this.pc.aiConnections() : null]); if (i.status === 'rejected') throw i.reason; this.s.issues = i.value; await this.asking(i.value); if (r.status === 'fulfilled') this.s.routines = r.value; if (c.status === 'fulfilled' && Array.isArray(c.value)) this.s.ai = c.value.filter((x) => x.status === 'connected').map((x) => x.id); }); }
  rare() { return this.step('rare', async () => { const [c, q, m, b] = await Promise.allSettled([this.pc.costs(), this.pc.quota(), this.pc.costSummary?.(), this.pc.costsByProvider?.()]); if (c.status === 'fulfilled') this.s.costs = c.value; if (q.status === 'fulfilled') this.s.quota = q.value; if (m.status === 'fulfilled' && m.value) this.s.spend = m.value; if (b.status === 'fulfilled' && b.value) this.s.byProvider = b.value; }); }
  // Вопросы агентов человеку: спрашиваем Paperclip только про остановленные и сданные задачи, и только если задача изменилась
  // с прошлого раза (ключ — номер задачи + время изменения + статус): между опросами лишних запросов нет
  async asking(issues) {
    if (!this.pc.interactions) return;
    const mine = new Set(this.s.agents.map((a) => a.id)), seen = new Map(), drop = this.askDrop = new Set();
    for (const i of issues) {
      if (!ASKABLE.has(i.status) || !mine.has(i.assigneeAgentId)) continue;
      const key = `${i.updatedAt || ''}|${i.statusVersion ?? ''}|${i.status}`, old = this.askSeen.get(i.id);
      if (old && old.key === key) { seen.set(i.id, old); continue; }
      let q; try { q = pendingQuestion(await this.pc.interactions(i.id)); } catch { if (old) seen.set(i.id, old); continue; } // не вышло — оставляем прежнее до следующего раза
      seen.set(i.id, { key, q });
    }
    for (const id of drop) seen.delete(id); // пока шёл опрос, на вопрос ответили — прочитанное до ответа не берём
    this.askSeen = seen; this.askDrop = null; const m = new Map(); for (const [id, v] of seen) if (v.q) m.set(id, v.q); this.s.asks = m;
  }
  // Задачу трогали (ответили, закрыли): в следующий опрос спросим Paperclip заново
  // Ответили на вопрос агента: помним время, чтобы не показывать старый сбой, пока Paperclip не запустит агента снова
  answered(agentId, at = Date.now()) { this.s.answered.set(agentId, at); }
  forgetAsk(issueId) { this.askSeen.delete(issueId); this.s.asks.delete(issueId); this.askDrop?.add(issueId); }
  refresh() { return Promise.all([this.fast(), this.slow()]); }
  start() { this.fast().then(() => { this.slow(); this.rare(); }); this.timers = [setInterval(() => this.fast(), this.p.fast), setInterval(() => this.slow(), this.p.slow), setInterval(() => this.rare(), this.p.rare)]; for (const x of this.timers) x.unref?.(); }
  stop() { this.timers.forEach(clearInterval); this.timers = []; }
}

// --- журнал: события Paperclip и действия на холсте одной лентой, по-русски, без содержимого файлов ---
const WORD = { 'issue.created': 'поставлена задача', 'issue.updated': 'изменена задача', 'issue.comment_added': 'комментарий в задаче', 'agent.created': 'создан агент', 'agent.updated': 'изменён агент', 'agent.paused': 'агент на паузе', 'agent.resumed': 'агент снят с паузы', 'heartbeat.invoked': 'агент проснулся', 'heartbeat.completed': 'агент закончил', 'heartbeat.failed': 'запуск не удался', 'agent.instructions_file_updated': 'изменена инструкция', 'issue.document_updated': 'обновлён документ задачи', 'issue.attachment_added': 'приложен файл' };
const CODE = { native_provider_terminal_failed: 'запуск оборвался на стороне Paperclip', notification_transport_failed: 'запуск оборвался на стороне Paperclip', adapter_failed: 'программа завершилась с ошибкой', timeout: 'не уложился во время', process_lost: 'процесс пропал', agent_runner_unavailable: 'Runner недоступен', adapter_auth_required: 'нужен вход в нейросеть' };
// Действие с холста записывают и холст (с именем человека), и Paperclip (ключом холста): оставляем одну строку
const SAME = { 'поставлена задача': 'issue.created', 'создан агент': 'agent.created', 'поставлен на паузу': 'agent.paused', 'снят с паузы': 'agent.resumed', 'изменена инструкция': 'agent.instructions_file_updated', 'изменён агент': 'agent.updated' };
export function journal(activity, runs, audit, agents) {
  const left = audit.map((x) => ({ a: SAME[x.what], at: t(x.at) })).filter((x) => x.a);
  activity = activity.filter((e) => { if (e.actorType !== 'user') return true; const i = left.findIndex((x) => x.a === e.action && Math.abs(x.at - t(e.createdAt)) < 15000); if (i >= 0) left.splice(i, 1); return i < 0; });
  const name = (id) => agents.find((a) => a.id === id)?.name || '';
  const out = [];
  for (const e of activity) { const w = WORD[e.action]; if (!w) continue; out.push({ at: e.createdAt, who: e.actorType === 'agent' ? name(e.agentId || e.actorId) || 'агент' : e.actorType === 'user' ? 'человек' : 'система', what: w, ref: e.details?.identifier || e.details?.title || (e.agentId ? name(e.agentId) : '') || '', agent: e.agentId || null, kind: 'pc' }); }
  for (const r of runs) { if (!r.finishedAt) continue; const ok = r.status === 'succeeded', sec = Math.round((t(r.finishedAt) - t(r.startedAt)) / 1000); out.push({ at: r.finishedAt, who: name(r.agentId) || 'агент', what: ok ? 'закончил работу' : r.status === 'cancelled' ? 'запуск остановлен' : 'сбой запуска', ref: `${sec} с${!ok && r.errorCode ? ' · ' + (CODE[r.errorCode] || r.errorCode) : ''}`, agent: r.agentId, kind: ok ? 'ok' : r.status === 'cancelled' ? 'pc' : 'err' }); }
  for (const a of audit) out.push({ at: a.at, who: a.who, what: a.what, ref: a.ref, agent: a.agent || null, kind: 'me' });
  return out.sort((x, y) => t(y.at) - t(x.at)).slice(0, 200);
}
