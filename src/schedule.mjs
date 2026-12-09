// Расписание агента: «по будням в 9:00 — задача такая-то». Хранит и запускает Paperclip (routine + trigger «schedule»):
// в нужное время он сам ставит агенту задачу. Холст переводит дни и время в cron и обратно и показывает словами.
// Пропущенные запуски (сервер был выключен) не догоняются; пока прошлая задача идёт, новая не дублируется.
export const DAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const CRON_DAY = [1, 2, 3, 4, 5, 6, 0]; // пн…вс → номер дня в cron
const DAYRE = [/^(пн|пон)/, /^вт/, /^ср/, /^(чт|чет)/, /^(пт|пят)/, /^(сб|суб)/, /^(вс|вос)/];
export const TZ = 'Europe/Moscow', MAX = 5;

// Дни словами или списком: «каждый день», «по будням», «по выходным», «пн-пт», «пн, ср, пт», [1, 3, 5] (1 — пн … 7 — вс)
export function parseDays(x) {
  if (Array.isArray(x)) { const d = [...new Set(x.map(Number))].filter((n) => n >= 1 && n <= 7).sort(); if (!d.length) throw new Error('Отметьте хотя бы один день'); return d; }
  const s = String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s || /ежедневно|каждый день|все дни/.test(s)) return [1, 2, 3, 4, 5, 6, 7];
  if (/будн/.test(s)) return [1, 2, 3, 4, 5];
  if (/выходн/.test(s)) return [6, 7];
  const out = new Set(), num = (w) => DAYRE.findIndex((re) => re.test(w)) + 1;
  for (const part of s.split(/[\s,;]+/).filter((w) => w && !['по', 'в', 'и'].includes(w))) {
    const [a, b = a] = part.split('-').map(num); if (!a || !b) throw new Error(`Не понял день «${part}»: пишите пн, вт, ср, чт, пт, сб, вс`);
    for (let i = a; ; i = (i % 7) + 1) { out.add(i); if (i === b) break; }
  }
  return [...out].sort();
}
export function parseTime(t) {
  const m = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(String(t || '').trim()); if (!m) throw new Error('Время — ЧЧ:ММ, например 09:00');
  return { h: +m[1], m: +m[2] };
}
export function toCron(days, time) { const d = parseDays(days), { h, m } = parseTime(time); return `${m} ${h} * * ${d.length === 7 ? '*' : d.map((x) => CRON_DAY[x - 1]).join(',')}`; }
// cron холста обратно в дни и время; чужой cron (поставлен в Paperclip руками) — null, показываем как есть
export function fromCron(cron) {
  const r = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-7](?:[,-][0-7])*)$/.exec(String(cron || '').trim()); if (!r) return null;
  const days = new Set();
  if (r[3] === '*') [1, 2, 3, 4, 5, 6, 7].forEach((d) => days.add(d));
  else for (const p of r[3].split(',')) { const [a, b = a] = p.split('-').map(Number); for (let i = a; i <= b; i++) days.add(i === 0 ? 7 : i); }
  return { days: [...days].sort(), time: `${String(r[2]).padStart(2, '0')}:${String(r[1]).padStart(2, '0')}` };
}
export function daysWords(d) {
  const k = d.join(',');
  if (k === '1,2,3,4,5,6,7') return 'каждый день'; if (k === '1,2,3,4,5') return 'по будням'; if (k === '6,7') return 'по выходным';
  const one = { 1: 'по понедельникам', 2: 'по вторникам', 3: 'по средам', 4: 'по четвергам', 5: 'по пятницам', 6: 'по субботам', 7: 'по воскресеньям' };
  return d.length === 1 ? one[d[0]] : 'по ' + d.map((x) => DAYS[x - 1]).join(', ');
}
export function words(cron) { const c = fromCron(cron); return c ? `${daysWords(c.days)} в ${c.time.replace(/^0/, '')}` : `по расписанию ${cron}`; }

// Что холст показывает про одно расписание (routine Paperclip с её триггером)
export function view(r) {
  const t = (r.triggers || []).find((x) => x.kind === 'schedule' && !x.archived) || null, c = t ? fromCron(t.cronExpression) : null;
  return { id: r.id, agent: r.assigneeAgentId, title: r.title, text: r.description && r.description !== r.title ? r.description : '', on: r.status === 'active' && !!t?.enabled, when: t ? words(t.cronExpression) : 'без времени', days: c?.days || null, time: c?.time || null, tz: t?.timezone || TZ, next: r.status === 'active' && t?.enabled ? t.nextRunAt || null : null, last: r.lastTriggeredAt || null, triggerId: t?.id || null };
}

// Paperclip не запускает задачу без описания («input.task.description must be a non-empty string»): пустой текст — берём название
const desc = (x) => (String(x.text || '').trim() ? x.text : x.title);

export class Schedules {
  constructor({ store, pc, engine }) { this.store = store; this.pc = pc; this.engine = engine; }
  name(id) { return this.engine.view().agents.find((a) => a.id === id)?.name || ''; }
  // Расписание с пустым текстом (поставлено до 0.3 или прямо в Paperclip): дописываем название, иначе каждый запуск — сбой агента
  async heal(list = []) { for (const r of list || []) if (r.status !== 'archived' && r.title && !String(r.description || '').trim()) { await this.pc.patchRoutine(r.id, { description: r.title }); r.description = r.title; } }
  async list(agentId) { return (await this.pc.routines()).filter((r) => r.assigneeAgentId === agentId).map(view); }
  async one(id, Bad) { const r = (await this.pc.routines()).find((x) => x.id === id); if (!r) throw new Bad('Такого расписания нет', 404); return r; }
  input(b, Bad) {
    const title = String(b.title || '').trim().slice(0, 200); if (!title) throw new Bad('Напишите, что сделать: это станет названием задачи');
    try { return { title, text: String(b.text || '').slice(0, 20000), cron: toCron(b.days, b.time) }; } catch (e) { throw new Bad(e.message); }
  }
  async add(agentId, b, who, Bad) {
    const x = this.input(b, Bad);
    if ((await this.list(agentId)).length >= MAX) throw new Bad(`У агента уже ${MAX} расписаний — уберите лишнее`, 409);
    const r = await this.pc.addRoutine({ title: x.title, description: desc(x), assigneeAgentId: agentId, status: 'active', concurrencyPolicy: 'coalesce_if_active', catchUpPolicy: 'skip_missed' });
    try { await this.pc.addTrigger(r.id, { kind: 'schedule', cronExpression: x.cron, timezone: this.store.meta('tz') || TZ, label: 'холст' }); }
    catch (e) { await this.pc.patchRoutine(r.id, { status: 'archived' }).catch(() => {}); throw e; }
    this.store.log(who, 'поставлено расписание', `${this.name(agentId)} · ${words(x.cron)} · ${x.title}`, agentId); await this.engine.slow?.();
    return view({ ...r, triggers: [{ kind: 'schedule', cronExpression: x.cron, enabled: true }] });
  }
  async edit(id, b, who, Bad) {
    const r = await this.one(id, Bad), x = this.input(b, Bad), t = view(r).triggerId;
    await this.pc.patchRoutine(id, { title: x.title, description: desc(x) });
    if (t) await this.pc.patchTrigger(t, { cronExpression: x.cron }); else await this.pc.addTrigger(id, { kind: 'schedule', cronExpression: x.cron, timezone: this.store.meta('tz') || TZ, label: 'холст' });
    this.store.log(who, 'изменено расписание', `${this.name(r.assigneeAgentId)} · ${words(x.cron)} · ${x.title}`, r.assigneeAgentId); await this.engine.slow?.(); return { ok: true };
  }
  async set(id, on, who, Bad) {
    const r = await this.one(id, Bad); await this.pc.patchRoutine(id, { status: on ? 'active' : 'paused' });
    this.store.log(who, on ? 'расписание включено' : 'расписание на паузе', `${this.name(r.assigneeAgentId)} · ${view(r).when}`, r.assigneeAgentId); await this.engine.slow?.(); return { ok: true };
  }
  async remove(id, who, Bad) {
    const r = await this.one(id, Bad); await this.pc.patchRoutine(id, { status: 'archived' });
    this.store.log(who, 'убрано расписание', `${this.name(r.assigneeAgentId)} · ${view(r).when} · ${r.title}`, r.assigneeAgentId); await this.engine.slow?.(); return { ok: true };
  }
}
