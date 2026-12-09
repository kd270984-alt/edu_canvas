// Связи по-настоящему: агент А закончил задачу — агент Б получает новую задачу с текстом связи и результатом А.
// Передаёт код холста, а не слова в инструкции. Предохранители: одна задача передаётся один раз; цепочка не длиннее
// MAX_DEPTH (иначе это круг — останавливаем и пишем ученику); по одной связи не больше PER_HOUR передач в час.
export const MAX_DEPTH = 5, PER_HOUR = 20;
const DONE = new Set(['done']);
const t = (x) => (x ? Date.parse(x) || 0 : 0);

export class Handoffs {
  constructor({ store, pc, engine }) { this.store = store; this.pc = pc; this.engine = engine; this.busy = false; }
  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      const S = this.store, links = S.all('select * from links where real=1 and enabled=1'); if (!links.length) return;
      const agents = new Map(this.engine.s.agents.map((a) => [a.id, a])), issues = this.engine.s.issues;
      for (const l of links) {
        const from = agents.get(l.from_id), to = agents.get(l.to_id); if (!from || !to) continue;
        const since = t(l.since);
        for (const i of issues) {
          if (/^CRM-\d+ · /.test(i.title || '')) continue; // задачи CRM ставит и ведёт сам холст: связь дала бы дубли
          if (i.assigneeAgentId !== l.from_id || !DONE.has(i.status) || t(i.completedAt || i.updatedAt) < since) continue;
          if (S.one('select id from handoffs where src_issue=? and link_id=?', i.id, l.id)) continue;
          await this.pass(l, i, from, to);
        }
      }
    } catch (e) { this.store.event('Связи: не вышло проверить готовые задачи — ' + e.message, null, 'warn'); }
    finally { this.busy = false; }
  }
  async pass(l, src, from, to) {
    const S = this.store, prev = S.one('select depth from handoffs where dst_issue=?', src.id), depth = (prev?.depth || 0) + 1;
    const hour = S.one("select count(*) n from handoffs where link_id=? and at > ? and result='ok'", l.id, new Date(Date.now() - 36e5).toISOString()).n;
    const stop = (why) => { S.run('insert into handoffs(link_id,src_issue,depth,at,result) values(?,?,?,?,?)', l.id, src.id, depth, new Date().toISOString(), why); S.event(`Связь «${from.name} → ${to.name}» остановлена: ${why}`, l.id, 'warn'); S.log('холст', 'связь остановлена', `${from.name} → ${to.name}: ${why}`); };
    if (depth > MAX_DEPTH) return stop(`цепочка длиннее ${MAX_DEPTH} шагов, похоже на круг`);
    // Предел часа — пауза, а не отказ: задача уйдёт, когда час освободится. Предупреждение — раз в час на связь.
    if (hour >= PER_HOUR) { this.warned ||= new Map(); if (Date.now() - (this.warned.get(l.id) || 0) > 36e5) { this.warned.set(l.id, Date.now()); S.event(`Связь «${from.name} → ${to.name}» на паузе: больше ${PER_HOUR} передач за час, остальное уйдёт позже`, l.id, 'warn'); S.log('холст', 'связь на паузе', `${from.name} → ${to.name}: больше ${PER_HOUR} передач за час`); } return; }
    // Запись до создания задачи: если холст упадёт посередине, задача не уйдёт дважды
    S.run('insert into handoffs(link_id,src_issue,depth,at) values(?,?,?,?)', l.id, src.id, depth, new Date().toISOString());
    let result = ''; try { const c = await this.pc.comments(src.id); result = String(c.filter((x) => x.authorAgentId).at(-1)?.body || c.at(-1)?.body || ''); } catch { /* без результата */ }
    const desc = [`Передано от агента «${from.name}» по связи на холсте: ${l.text || 'без описания'}.`, `Исходная задача: ${src.identifier} «${src.title}».`, result ? `Результат «${from.name}»:\n\n${result.slice(0, 6000)}` : 'Результат смотрите в исходной задаче.'].join('\n\n');
    try {
      const i = await this.pc.createIssue({ title: `${l.text || 'Передача'}: ${src.title}`.slice(0, 200), description: desc, assigneeAgentId: to.id, status: 'todo', parentId: src.id });
      S.run('update handoffs set dst_issue=? where src_issue=? and link_id=?', i.id, src.id, l.id);
      S.event(`${from.name} → ${to.name}: передана задача ${i.identifier}`, l.id, 'pass'); S.log('холст', 'передана работа по связи', `${src.identifier} → ${i.identifier}`, to.id);
    } catch (e) { S.run("update handoffs set result=? where src_issue=? and link_id=?", 'ошибка: ' + e.message.slice(0, 200), src.id, l.id); S.event(`Связь «${from.name} → ${to.name}»: не вышло передать — ${e.message}`, l.id, 'warn'); }
  }
}
