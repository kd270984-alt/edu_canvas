// Хранилище холста: SQLite из самого Node, без зависимостей. Здесь оформление, черновики, пожелания и вход:
// настоящие агенты, задачи, инструкции, ключи и журнал живут в Paperclip, холст их не копирует.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { clash } from './util.mjs';

const SCHEMA = `
create table if not exists meta(k text primary key, v text not null);
create table if not exists users(id integer primary key, login text unique not null, name text not null, pass text not null, created text not null);
create table if not exists sessions(id text primary key, user_id integer not null, expires integer not null);
create table if not exists areas(id text primary key, title text not null, note text not null default '', x real not null, y real not null, w real not null, h real not null, color text not null default 'a', sort integer not null default 0);
create table if not exists nodes(agent_id text primary key, area_id text, x real not null, y real not null, icon text not null default 'robot');
create table if not exists links(id text primary key, from_id text not null, to_id text not null, when_kind text not null default 'done', text text not null default '', enabled integer not null default 0);
create table if not exists revisions(id integer primary key, agent_id text not null, at text not null, who text not null, content text not null);
create table if not exists audit(id integer primary key, at text not null, who text not null, what text not null, ref text not null default '', agent text);
create table if not exists themes(id text primary key, json text not null);
create table if not exists avatars(agent_id text primary key, data blob not null, type text not null, v text not null, at text not null);
create table if not exists notes(id integer primary key, target text not null, target_id text not null, text text not null, by text not null, at text not null, status text not null default 'open', answer text not null default '', done_at text);
create table if not exists events(id integer primary key, at text not null, text text not null, target text, kind text not null default 'say');
create table if not exists keymeta(key text primary key, kind text not null, url text not null default '', link text not null default '', info text not null default '', ok integer, note text not null default '', at text not null);
create table if not exists handoffs(id integer primary key, link_id text not null, src_issue text not null unique, dst_issue text, depth integer not null default 1, at text not null, result text not null default 'ok');
create table if not exists custom_records(id integer primary key autoincrement, section text not null, data text not null, by text not null, at text not null, updated text not null);
create index if not exists custom_records_section on custom_records(section, id);
create table if not exists crm(id integer primary key autoincrement, company text not null, site text not null default '', city text not null default '', contacts text not null default '', email text not null default '', source text not null default '', stage text not null default 'new', check_text text not null default '', analysis text not null default '', subject text not null default '', letter text not null default '', reply text not null default '', reply_at text, sent_at text, sent_to text not null default '', note text not null default '', issue_id text, tries integer not null default 0, at text not null, moved_at text not null, by text not null default '');
`;
// Новые столбцы старых таблиц: добавляем по одному, у кого уже есть — пропускаем
const COLUMNS = [
  ['areas', "status text not null default 'draft'"], ['areas', "by text not null default 'ученик'"],
  ['nodes', "kind text not null default 'agent'"], ['nodes', "name text not null default ''"], ['nodes', "title text not null default ''"],
  ['nodes', "brief text not null default ''"], ['nodes', "by text not null default 'ученик'"], ['nodes', 'connections text'],
  ['links', "real integer not null default 0"], ['links', "by text not null default 'ученик'"], ['links', 'since text'],
  ['audit', 'agent text'], ['nodes', "template text not null default ''"],
];
const now = () => new Date().toISOString();
export const newId = () => crypto.randomBytes(8).toString('hex');
export const draftId = () => 'd-' + crypto.randomBytes(8).toString('hex');
export const isDraft = (id) => /^d-[0-9a-f]{16}$/.test(String(id));
const cut = (v, n) => String(v ?? '').trim().slice(0, n);

export class Store {
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec('pragma journal_mode=WAL; pragma foreign_keys=on;' + SCHEMA);
    let areasStatusNew = false;
    for (const [t, c] of COLUMNS) { try { this.db.exec(`alter table ${t} add column ${c}`); if (t === 'areas' && c.startsWith('status')) areasStatusNew = true; } catch { /* столбец уже есть */ } }
    // Холст из версии 0.1: области уже с настоящими агентами — построены
    if (areasStatusNew) this.run("update areas set status='on' where id in (select distinct area_id from nodes where area_id is not null)");
    if (file !== ':memory:') fs.chmodSync(file, 0o600);
    this.listeners = new Set();
  }
  all(sql, ...a) { return this.db.prepare(sql).all(...a).map((r) => ({ ...r })); }
  one(sql, ...a) { const r = this.db.prepare(sql).get(...a); return r ? { ...r } : null; }
  run(sql, ...a) { return this.db.prepare(sql).run(...a); }
  // Холст изменился — браузеры узнают сразу, без ожидания опроса
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed(hint = null) { for (const f of this.listeners) f(hint); }
  meta(k, v) {
    if (v === undefined) return this.one('select v from meta where k=?', k)?.v ?? null;
    this.run('insert into meta(k,v) values(?,?) on conflict(k) do update set v=excluded.v', k, String(v)); return v;
  }
  log(who, what, ref = '', agent = null) { this.run('insert into audit(at,who,what,ref,agent) values(?,?,?,?,?)', now(), who, what, String(ref), agent); }

  // --- вход ---
  static hash(pass) { const s = crypto.randomBytes(16); return 's1$' + s.toString('base64') + '$' + crypto.scryptSync(pass, s, 32).toString('base64'); }
  static check(pass, rec) {
    const [v, s, h] = String(rec).split('$'); if (v !== 's1') return false;
    const want = Buffer.from(h, 'base64'); return crypto.timingSafeEqual(crypto.scryptSync(pass, Buffer.from(s, 'base64'), 32), want);
  }
  addUser(login, name, pass) { this.run('insert into users(login,name,pass,created) values(?,?,?,?)', login, name, Store.hash(pass), now()); return this.one('select * from users where login=?', login); }
  openSession(userId, days = 14) { const id = crypto.randomBytes(32).toString('hex'); this.run('insert into sessions values(?,?,?)', crypto.createHash('sha256').update(id).digest('hex'), userId, Date.now() + days * 864e5); return id; }
  session(id) {
    if (!/^[0-9a-f]{64}$/.test(id || '')) return null;
    return this.one('select u.id,u.login,u.name from sessions s join users u on u.id=s.user_id where s.id=? and s.expires>?', crypto.createHash('sha256').update(id).digest('hex'), Date.now());
  }
  closeSession(id) { this.run('delete from sessions where id=?', crypto.createHash('sha256').update(String(id)).digest('hex')); }

  // --- холст ---
  canvas() {
    const nodes = this.all('select * from nodes').map((n) => ({ ...n, connections: n.connections ? JSON.parse(n.connections) : [] }));
    return {
      areas: this.all('select * from areas order by sort,title'), nodes, links: this.all('select * from links'),
      avatars: Object.fromEntries(this.all('select agent_id, v from avatars').map((r) => [r.agent_id, r.v])),
      notes: this.all("select * from notes where status='open' or done_at > ? order by id", new Date(Date.now() - 14 * 864e5).toISOString()),
      events: this.all('select * from events order by id desc limit 30').reverse(),
    };
  }
  saveArea(a, by = 'ученик') {
    const id = a.id || newId(), cur = this.one('select * from areas where id=?', id) || { title: 'Новая область', note: '', x: 0, y: 0, w: 520, h: 340, color: 'a', sort: 0, status: 'draft', by };
    const v = { ...cur, ...a, id }, status = ['draft', 'on', 'off'].includes(v.status) ? v.status : 'draft';
    this.run('insert into areas(id,title,note,x,y,w,h,color,sort,status,by) values(?,?,?,?,?,?,?,?,?,?,?) on conflict(id) do update set title=excluded.title,note=excluded.note,x=excluded.x,y=excluded.y,w=excluded.w,h=excluded.h,color=excluded.color,sort=excluded.sort,status=excluded.status',
      id, cut(v.title, 60) || 'Область', cut(v.note, 2000), +v.x || 0, +v.y || 0, Math.max(240, +v.w || 520), Math.max(160, +v.h || 340), String(v.color || 'a').slice(0, 1), +v.sort || 0, status, cur.by || by);
    if (['x', 'y', 'w', 'h'].some((k) => a[k] !== undefined)) this.unclash(id);
    this.changed({ area: id }); return this.one('select * from areas where id=?', id);
  }
  // Области не налезают друг на друга: выросшая или сдвинутая раздвигает соседей вниз или вправо, вместе с их агентами
  unclash(id, depth = 0) {
    const A = this.one('select * from areas where id=?', id); if (!A || depth > 12) return;
    for (const B of this.all('select * from areas where id<>?', id)) {
      if (!clash(A, B)) continue;
      const down = A.y + A.h + 40 - B.y, right = A.x + A.w + 40 - B.x, canR = B.x >= A.x, canD = B.y >= A.y || !canR;
      const [dx, dy] = canD && canR ? (down <= right ? [0, down] : [right, 0]) : canD ? [0, down] : [right, 0];
      this.run('update areas set x=x+?, y=y+? where id=?', dx, dy, B.id); this.run('update nodes set x=x+?, y=y+? where area_id=?', dx, dy, B.id);
      this.unclash(B.id, depth + 1);
    }
  }
  dropArea(id) { this.run('update nodes set area_id=null where area_id=?', id); this.run("delete from notes where target='area' and target_id=?", id); this.run('delete from areas where id=?', id); this.changed(); }
  node(id) { const n = this.one('select * from nodes where agent_id=?', id); return n && { ...n, connections: n.connections ? JSON.parse(n.connections) : [] }; }
  saveNode(n) {
    const cur = this.node(n.agent_id) || { area_id: null, x: 0, y: 0, icon: 'robot', kind: isDraft(n.agent_id) ? 'draft' : 'agent', name: '', title: '', brief: '', by: 'ученик', connections: [], template: '' }, v = { ...cur, ...n };
    this.run('insert into nodes(agent_id,area_id,x,y,icon,kind,name,title,brief,by,connections,template) values(?,?,?,?,?,?,?,?,?,?,?,?) on conflict(agent_id) do update set area_id=excluded.area_id,x=excluded.x,y=excluded.y,icon=excluded.icon,name=excluded.name,title=excluded.title,brief=excluded.brief,connections=excluded.connections,template=excluded.template',
      n.agent_id, v.area_id ?? null, +v.x || 0, +v.y || 0, cut(v.icon || 'robot', 24), cur.kind, cut(v.name, 60), cut(v.title, 80), cut(v.brief, 4000), cur.by, JSON.stringify(Array.isArray(v.connections) ? v.connections.slice(0, 30) : []), cut(v.template, 41));
    this.changed({ node: n.agent_id }); return this.node(n.agent_id);
  }
  // Черновик стал настоящим агентом: место, значок, описание и связи переходят к нему, черновик исчезает
  promote(draft, agentId, extra = {}) {
    const d = this.node(draft) || {};
    this.run('delete from nodes where agent_id=?', agentId);
    this.run('insert into nodes(agent_id,area_id,x,y,icon,kind,name,title,brief,by,connections,template) values(?,?,?,?,?,?,?,?,?,?,?,?)', agentId, extra.area_id ?? d.area_id ?? null, extra.x ?? d.x ?? 0, extra.y ?? d.y ?? 0, cut(extra.icon || d.icon || 'robot', 24), 'agent', '', '', cut(d.brief || extra.brief, 4000), d.by || 'нейросеть', '[]', cut(d.template, 41));
    if (d.agent_id) {
      this.run('update links set from_id=? where from_id=?', agentId, draft); this.run('update links set to_id=? where to_id=?', agentId, draft);
      this.run("update notes set target_id=? where target='agent' and target_id=?", agentId, draft); this.run('update avatars set agent_id=? where agent_id=?', agentId, draft);
      this.run('delete from nodes where agent_id=?', draft);
    }
    this.changed({ node: agentId, from: draft }); return this.node(agentId);
  }
  dropNode(id) { this.run('delete from nodes where agent_id=?', id); this.run('delete from links where from_id=? or to_id=?', id, id); this.run("delete from notes where target='agent' and target_id=?", id); this.run('delete from avatars where agent_id=?', id); this.changed(); }
  saveLink(l, by = 'ученик') {
    if (l.from_id === l.to_id) throw new Error('Агент не может передавать работу сам себе');
    const id = l.id || newId(), cur = this.one('select * from links where id=?', id) || { when_kind: 'done', text: '', enabled: 0, real: 0, by }, v = { ...cur, ...l, id };
    if (!cur.id && this.one('select id from links where from_id=? and to_id=?', v.from_id, v.to_id)) throw new Error('Такая связь уже есть');
    this.run('insert into links(id,from_id,to_id,when_kind,text,enabled,real,by) values(?,?,?,?,?,?,?,?) on conflict(id) do update set when_kind=excluded.when_kind,text=excluded.text,enabled=excluded.enabled,real=excluded.real',
      id, v.from_id, v.to_id, 'done', cut(v.text, 600), v.enabled ? 1 : 0, v.real ? 1 : 0, cur.by || by);
    this.changed({ link: id }); return this.one('select * from links where id=?', id);
  }
  dropLink(id) { this.run("delete from notes where target='link' and target_id=?", id); this.run('delete from links where id=?', id); this.changed(); }
  revision(agentId, who, content) { this.run('insert into revisions(agent_id,at,who,content) values(?,?,?,?)', agentId, now(), who, content); }
  revisions(agentId) { return this.all('select id,at,who,length(content) size from revisions where agent_id=? order by id desc limit 50', agentId); }

  // --- пожелания ученика и ответы нейросети ---
  addNote(target, targetId, text, by) { const r = this.run('insert into notes(target,target_id,text,by,at) values(?,?,?,?,?)', target, targetId, cut(text, 2000), by, now()); this.changed({ note: Number(r.lastInsertRowid) }); return this.one('select * from notes where id=?', Number(r.lastInsertRowid)); }
  closeNote(id, answer) { this.run("update notes set status='done', answer=?, done_at=? where id=?", cut(answer, 2000), now(), id); this.changed({ note: id }); return this.one('select * from notes where id=?', id); }

  // --- записи своих разделов (папка доработок): общая таблица, раздел — столбец section ---
  record(section, id) { const r = this.one('select * from custom_records where section=? and id=?', section, id); return r && { id: r.id, data: JSON.parse(r.data), by: r.by, at: r.at, updated: r.updated }; }
  records(section, { limit = 200, offset = 0 } = {}) {
    const lim = Math.min(Math.max(Math.floor(+limit) || 200, 1), 1000), off = Math.max(Math.floor(+offset) || 0, 0);
    return { items: this.all('select * from custom_records where section=? order by id desc limit ? offset ?', section, lim, off).map((r) => ({ id: r.id, data: JSON.parse(r.data), by: r.by, at: r.at, updated: r.updated })), total: this.one('select count(*) n from custom_records where section=?', section).n };
  }
  addRecord(section, data, by) { const t = now(), r = this.run('insert into custom_records(section,data,by,at,updated) values(?,?,?,?,?)', section, JSON.stringify(data), by, t, t); this.changed({ custom: section }); return this.record(section, Number(r.lastInsertRowid)); }
  saveRecord(section, id, data) { this.run('update custom_records set data=?, updated=? where section=? and id=?', JSON.stringify(data), now(), section, id); this.changed({ custom: section }); return this.record(section, id); }
  dropRecord(section, id) { this.run('delete from custom_records where section=? and id=?', section, id); this.changed({ custom: section }); }
  // Сколько записей и байт в каждом разделе и всего — для лимитов и canvas custom check
  recordStats() {
    const by = Object.fromEntries(this.all('select section, count(*) n, sum(length(cast(data as blob))) bytes from custom_records group by section').map((r) => [r.section, { n: r.n, bytes: r.bytes || 0 }]));
    return { sections: by, n: Object.values(by).reduce((a, x) => a + x.n, 0), bytes: Object.values(by).reduce((a, x) => a + x.bytes, 0) };
  }

  // --- лента стройки: что нейросеть делает прямо сейчас ---
  event(text, target = null, kind = 'say') { this.run('insert into events(at,text,target,kind) values(?,?,?,?)', now(), cut(text, 300), target, kind); this.run('delete from events where id < (select max(id) - 500 from events)'); this.changed({ event: true, target }); }
}
