// Клиент Paperclip. Ключ читается из файла 0600 и никуда не отдаётся: браузер видит только ответы холста.
import fs from 'node:fs';

export const AIKEY = /^ai-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class PaperclipError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code || ''; } }

// Заперт ли агент: Runner с режимом never или Codex с явно включённой песочницей
// Запасной путь (нет Paperclip Runner): песочница Codex включается явно. В песочнице Codex требует «доверенную» папку
// (git-хранилище) — папка агента ею не является, и без --skip-git-repo-check агент не проходит самопроверку Paperclip
// (harness_test_failed; найдено на testduo 07.12). Сеть команд агента здесь открыта: через неё агент сдаёт работу в Paperclip.
export const SKIP_TRUST = '--skip-git-repo-check';
export const legacyCfg = (c) => ({ ...c, dangerouslyBypassApprovalsAndSandbox: false, extraArgs: [...new Set([...(Array.isArray(c.extraArgs) ? c.extraArgs : []), SKIP_TRUST])] });
// Агенты холста, построенные запасным путём до 0.4.3, — без флага доверия: дописываем его и просим Paperclip проверить заново
export async function repairLegacy(pc, agents, ours) {
  const out = [];
  for (const a of agents) {
    const c = a.adapterConfig || {};
    if (a.adapterType !== 'codex_local' || c.dangerouslyBypassApprovalsAndSandbox !== false || !ours(a.id) || (Array.isArray(c.extraArgs) && c.extraArgs.includes(SKIP_TRUST))) continue;
    try { await pc.patchAgent(a.id, { replaceAdapterConfig: true, adapterConfig: legacyCfg(c) }); if (a.lifecycleError || a.status === 'error') await pc.retry(a.id).catch(() => {}); out.push(a.name); } catch { /* попробуем при следующем запуске холста */ }
  }
  return out;
}
export function isolated(a) { const c = a?.adapterConfig || {}; return a?.adapterType === 'paperclip_runner' ? (c.provider ?? 'codex') === 'codex' && (c.codexPermissionMode ?? 'never') === 'never' : a?.adapterType === 'codex_local' ? c.dangerouslyBypassApprovalsAndSandbox === false : false; }

export class Paperclip {
  constructor({ url, key, keyFile, company }) { this.url = String(url || '').replace(/\/$/, ''); this.keyFile = keyFile; this._key = key; this.company = company || ''; }
  key() { return this._key ?? (this.keyFile && fs.existsSync(this.keyFile) ? fs.readFileSync(this.keyFile, 'utf8').trim() : ''); }
  async call(method, path, body, timeout = 15000) {
    const key = this.key(), headers = { Accept: 'application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let r;
    try { r = await fetch(this.url + '/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout), redirect: 'error' }); }
    catch { throw new PaperclipError(503, 'Paperclip не отвечает'); }
    // 403 с текстом — это запрет на действие (например, подключение установлено на чужого агента), а не плохой ключ
    const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { /* не JSON */ }
    if (!r.ok) throw new PaperclipError(r.status, r.status === 401 || (r.status === 403 && !d?.error) ? 'Paperclip не принял ключ холста' : r.status === 403 ? 'Paperclip не дал прав: ' + String(d.error).slice(0, 300) : (d?.error || 'Paperclip ответил ' + r.status), d?.code || d?.details?.code);
    return d;
  }
  list(x) { return Array.isArray(x) ? x : x?.items || x?.runs || x?.events || x?.issues || []; }
  // Компания холста, её имя и описание в Paperclip (имя — по умолчанию для шапки холста, пока ученик не назвал по-своему;
  // описание — «чем занимается» словами ученика из шага «Поставить Paperclip»: опора для писем агентов)
  async pickCompany() {
    if (!this.company || this.companyName === undefined) { const c = this.list(await this.call('GET', '/companies')); if (!this.company) this.company = c.find((x) => x.status !== 'archived')?.id || ''; const me = c.find((x) => x.id === this.company); this.companyName = me?.name || ''; this.companyAbout = String(me?.description || '').trim(); }
    return this.company;
  }
  // Каким способом Paperclip может запускать агентов Codex: ['paperclip', 'legacy'] — есть Paperclip Runner (изоляция)
  async runners() { const l = await this.call('GET', '/adapters'); return (Array.isArray(l) ? l : []).find((a) => a.type === 'codex_local')?.supportedRunners || []; }
  c(p) { return '/companies/' + encodeURIComponent(this.company) + p; }
  health() { return this.call('GET', '/health', undefined, 4000); }
  async agents() { return this.list(await this.call('GET', this.c('/agents'))); }
  async liveRuns() { return this.list(await this.call('GET', this.c('/live-runs'))); }
  async issues() { return this.list(await this.call('GET', this.c('/issues'))); }
  async activity(n = 60) { return this.list(await this.call('GET', this.c('/activity?limit=' + n))); }
  async runs(n = 60) { return this.list(await this.call('GET', this.c('/heartbeat-runs?limit=' + n))); }
  async costs() { return this.list(await this.call('GET', this.c('/costs/by-agent'))); }
  async quota() { return this.list(await this.call('GET', this.c('/costs/quota-windows'), undefined, 30000)); }
  // Расход за месяц (по API в деньгах; подписка — 0). Бюджет компании в Paperclip холст НЕ ставит: Paperclip сразу ставит
  // компанию на паузу (проверено на стенде 04.12, при расходе 0) — бюджет для банки хранится в холсте и ничего не останавливает
  costSummary() { return this.call('GET', this.c('/costs/summary')); }
  async costsByProvider() { return this.list(await this.call('GET', this.c('/costs/by-provider'))); }
  createAgent(a) { return this.call('POST', this.c('/agents'), a); }
  // Codex только в изоляции. Обычный путь — Paperclip Runner: он сам запирает агента в его папке без сети.
  // Если на этом сервере Runner не запускается, берём прежний способ и включаем песочницу Codex явно:
  // по умолчанию прежний способ её выключает. Проверка после создания — чтобы это не проскочило молча.
  // Поиск в интернете — встроенный поиск Codex (по кэшу поиска OpenAI; своя сеть агента закрыта всегда). В Paperclip Runner он
  // включён, если настройки search нет, и выключен при search: false; search: true Runner не принимает. Холст по умолчанию выключает.
  async createCodex({ model, effort, search, ...a }) {
    const cfg = { ...(model ? { model } : {}), modelReasoningEffort: effort, ...(search === true ? {} : { search: false }) };
    let r;
    try { r = await this.createAgent({ ...a, adapterType: 'codex_local', runner: 'paperclip', adapterConfig: cfg }); }
    catch (e) { if (e.code !== 'agent_runner_unavailable') throw e; r = await this.createAgent({ ...a, adapterType: 'codex_local', runner: 'legacy', adapterConfig: legacyCfg({ ...cfg, ...(search === true ? { search: true } : {}) }) }); }
    if (!isolated(r)) { await this.pause(r.id).catch(() => {}); throw new PaperclipError(409, 'Paperclip создал агента без изоляции. Он поставлен на паузу: проверьте его в Paperclip'); }
    return r;
  }
  async setSearch(id, on) {
    const a = await this.agent(id); if (!isolated(a)) throw new PaperclipError(409, 'Поиск включается только у агентов Codex в изоляции, построенных холстом');
    const { search: _, ...rest } = a.adapterConfig || {}, legacy = a.adapterType === 'codex_local';
    await this.patchAgent(id, { replaceAdapterConfig: true, adapterConfig: on === true ? (legacy ? { ...rest, search: true } : rest) : { ...rest, search: false } });
    const b = await this.agent(id); if (!isolated(b)) { await this.pause(id).catch(() => {}); throw new PaperclipError(409, 'После смены поиска агент оказался без изоляции. Он поставлен на паузу: проверьте его в Paperclip'); }
    return b;
  }
  // Сколько думать (low/medium/high) у построенного агента: меняем одно поле, изоляцию проверяем после
  async setEffort(id, effort) {
    const a = await this.agent(id); if (!isolated(a)) throw new PaperclipError(409, 'Менять можно только у агентов Codex в изоляции, построенных холстом');
    await this.patchAgent(id, { replaceAdapterConfig: true, adapterConfig: { ...(a.adapterConfig || {}), modelReasoningEffort: effort } });
    const b = await this.agent(id); if (!isolated(b)) { await this.pause(id).catch(() => {}); throw new PaperclipError(409, 'После смены агент оказался без изоляции. Он поставлен на паузу: проверьте его в Paperclip'); }
    return b;
  }
  patchAgent(id, p) { return this.call('PATCH', '/agents/' + encodeURIComponent(id), p); }
  updateIssue(id, p) { return this.call('PATCH', '/issues/' + encodeURIComponent(id), p); }
  pause(id) { return this.call('POST', '/agents/' + encodeURIComponent(id) + '/pause', {}); }
  resume(id) { return this.call('POST', '/agents/' + encodeURIComponent(id) + '/resume', {}); }
  // Новый агент сам проходит «готовится → проверяется → готов». Ждём здесь только на стенде; холст показывает это состояние живьём.
  async ready(id, ms = 60000) { for (const end = Date.now() + ms; Date.now() < end;) { const a = await this.call('GET', '/agents/' + encodeURIComponent(id)); if (a.lifecycleState === 'ready' || a.lifecycleError) return a; await new Promise((ok) => setTimeout(ok, 500)); } return null; }
  retry(id) { return this.call('POST', '/agents/' + encodeURIComponent(id) + '/lifecycle/retry', {}); }
  // Paperclip Runner не запускает задачу с пустым описанием («input.task.description must be a non-empty string»):
  // если подробностей нет, описанием становится сам заголовок
  createIssue(i) { return this.call('POST', this.c('/issues'), { ...i, description: String(i.description || '').trim() ? i.description : i.title }); }
  async instruction(id) {
    try { const r = await this.call('GET', '/agents/' + encodeURIComponent(id) + '/instructions-bundle/file?path=AGENTS.md'); return { content: r.content ?? '', base: r.revision?.id ?? null }; }
    catch (e) { if (e.status === 404 || e.status === 422) return { content: '', base: null }; throw e; }
  }
  saveInstruction(id, content, base) { return this.call('PUT', '/agents/' + encodeURIComponent(id) + '/instructions-bundle/file', { path: 'AGENTS.md', content, baseRevisionId: base ?? null }); }
  agent(id) { return this.call('GET', '/agents/' + encodeURIComponent(id)); }
  issue(id) { return this.call('GET', '/issues/' + encodeURIComponent(id)); }
  // Вопросы агента человеку («взаимодействия» задачи); ответ — формат в src/ask.mjs
  async interactions(id) { return this.list(await this.call('GET', '/issues/' + encodeURIComponent(id) + '/interactions')); }
  respond(id, interactionId, body) { return this.call('POST', '/issues/' + encodeURIComponent(id) + '/interactions/' + encodeURIComponent(interactionId) + '/respond', body); }
  async comments(id) { return this.list(await this.call('GET', '/issues/' + encodeURIComponent(id) + '/comments')); }

  // --- сейф: ключи лежат в хранилище Paperclip (зашифрованы ключом сервера); холст значения не хранит и не отдаёт ---
  // Вход в ChatGPT Paperclip хранит здесь же ключом «ai-<номер входа>»: в сейфе его не показываем и убрать не даём —
  // он меняется только кнопкой «Войти заново».
  async secrets() { return this.list(await this.call('GET', this.c('/secrets'))).filter((s) => s.status !== 'archived' && s.status !== 'deleted' && !AIKEY.test(s.key || '')).map(({ id, name, key, description, status, createdAt, updatedAt, provider }) => ({ id, name, key, description: description || '', status, createdAt, updatedAt, provider })); }
  async addSecret({ name, key, value, description }) { const s = await this.call('POST', this.c('/secrets'), { name, key, value, description: description || null, provider: 'local_encrypted', managedMode: 'paperclip_managed' }); return { id: s.id, name: s.name, key: s.key }; }
  async rotateSecret(id, value) { await this.call('POST', '/secrets/' + encodeURIComponent(id) + '/rotate', { value }); return { ok: true }; }
  async archiveSecret(id) { await this.call('PATCH', '/secrets/' + encodeURIComponent(id), { status: 'archived' }); return { ok: true }; }

  // --- подключения агентов к сервисам: одобренный шаблон модуля, подключение с ключом из сейфа, профиль доступа агента ---
  addStdioTemplate(t) { return this.call('POST', this.c('/tools/stdio-templates'), t); }
  addToolConnection(c) { return this.call('POST', this.c('/tools/connections'), c); }
  archiveToolConnection(id) { return this.call('DELETE', '/tool-connections/' + encodeURIComponent(id)); }
  addToolProfile(p) { return this.call('POST', this.c('/tools/profiles'), p); }
  bindToolProfile(id, agentId) { return this.call('POST', this.c('/tools/profiles/' + encodeURIComponent(id) + '/bind'), { targetType: 'agent', targetId: agentId }); }
  unbindToolProfile(id, agentId) { return this.call('POST', this.c('/tools/profiles/' + encodeURIComponent(id) + '/unbind'), { targetType: 'agent', targetId: agentId }); }
  // Доступ агента к подключению выдаётся сразу (как «Разрешить» человека). Без этого Paperclip спрашивает человека посреди
  // работы агента, а продолжение после ответа в 2026.1117.0 ломается (workspace_git_source_unproven).
  // Paperclip сам открывает новое подключение всей компании: профиль «app:<подключение>» с привязкой company. Холст эту
  // привязку снимает — подключение принадлежит одному агенту; иначе его инструмент разрешён всем агентам и при запуске
  // агенту может достаться чужой «request» (03.12: Люсе выдали пробные httpbin вместо её 1С и Телеграма).
  async profiles() { return (await this.call('GET', this.c('/tools/profiles'))).profiles || []; }
  async toolConnections() { return (await this.call('GET', this.c('/tools/connections'))).connections || []; }
  unbindCompany(profileId) { return this.call('POST', this.c('/tools/profiles/' + encodeURIComponent(profileId) + '/unbind'), { targetType: 'company', targetId: this.company }); }
  installConnection(id, agentId) { return this.call('PUT', '/tool-connections/' + encodeURIComponent(id) + '/installs', { installs: [{ targetType: 'agent', targetId: agentId }] }); }
  async installs(id) { return (await this.call('GET', '/tool-connections/' + encodeURIComponent(id) + '/installs')).installs || []; }

  // --- вход в нейросеть (ChatGPT по подписке): вход хранит Paperclip, агент работает по привязке к нему ---
  async aiConnections() { return (await this.call('GET', this.c('/ai-connections'))).connections || []; }
  aiStart(intent) { return this.call('POST', this.c('/ai-connections/local/attempts'), intent, 60000); }
  aiCheck(intent, sid) { return this.call('POST', this.c('/ai-connections/local/check'), { ...intent, localSessionId: sid }, 60000); }
  aiSave(intent, sid) { return this.call('POST', this.c('/ai-connections/local'), { ...intent, localSessionId: sid }, 60000); }
  // Ключ API OpenAI: Paperclip сам проверяет его у OpenAI и хранит зашифрованным; с connectionId — замена ключа того же подключения
  aiCreate(body) { return this.call('POST', this.c('/ai-connections'), body, 60000); }
  toolDelete(id) { return this.call('DELETE', '/tool-connections/' + encodeURIComponent(id)); }
  // Расписания (routines): Paperclip сам ставит агенту задачу по cron
  async routines() { return this.list(await this.call('GET', this.c('/routines'))).filter((r) => r.status !== 'archived'); }
  addRoutine(b) { return this.call('POST', this.c('/routines'), b); }
  addTrigger(id, b) { return this.call('POST', '/routines/' + encodeURIComponent(id) + '/triggers', b); }
  patchRoutine(id, b) { return this.call('PATCH', '/routines/' + encodeURIComponent(id), b); }
  patchTrigger(id, b) { return this.call('PATCH', '/routine-triggers/' + encodeURIComponent(id), b); }
  aiCancel(sid) { return this.call('DELETE', this.c('/ai-connections/local/attempts/' + encodeURIComponent(sid))); }
  // Привязка агента ко входу: доступ к подключению (PUT заменяет весь список — прежних оставляем), runtimeConfig.aiConnection,
  // и повторная проверка, если агент ещё не готов. Только у агентов Codex в изоляции.
  async bindAi(agentId, c) {
    const a = await this.agent(agentId); if (!isolated(a)) throw new PaperclipError(409, `«${a.name}» создан не холстом и работает без изоляции — холст не подключает к нему ChatGPT. Постройте агента через нейросеть (canvas build)`);
    const ins = await this.installs(c.id);
    if (!ins.some((i) => i.targetType === 'company' || (i.targetType === 'agent' && i.targetId === agentId))) await this.call('PUT', '/tool-connections/' + encodeURIComponent(c.id) + '/installs', { installs: [...ins.map(({ targetType, targetId }) => ({ targetType, targetId })), { targetType: 'agent', targetId: agentId }] });
    await this.patchAgent(agentId, { runtimeConfig: { ...(a.runtimeConfig || {}), aiConnection: { provider: c.provider, method: c.method, mode: 'shared', connectionId: c.id, grantId: c.grantId } } });
    const b = await this.agent(agentId); if (b.lifecycleState !== 'ready' || b.lifecycleError) await this.retry(agentId).catch(() => {});
    return b;
  }
  refreshCatalog(id) { return this.call('POST', '/tool-connections/' + encodeURIComponent(id) + '/catalog/refresh', {}, 60000); }
  testToolCall(connId, agentId, parameters, toolName = 'request') { return this.call('POST', '/tool-connections/' + encodeURIComponent(connId) + '/test-calls', { agentId, toolName, parameters }, 60000); }
}
