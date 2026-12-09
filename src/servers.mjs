// Другие серверы ученика на «Сервере» (например, сервер данных в России). Холст заходит туда по SSH своим ключом, которому
// на том сервере разрешено одно — напечатать цифры нагрузки (restrict + command=…): ни входа, ни других команд, ни туннелей.
// Нейросеть добавляет сервер командой canvas server add и ставит датчик одной командой на том сервере; вид рисует холст.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { execFile } from 'node:child_process';

export const MAX = 5;
// Что печатает датчик. Без кавычек: строка целиком стоит в command="…" файла authorized_keys
export const PROBE = 'echo @@v1; head -1 /proc/stat; grep ^Mem /proc/meminfo; cut -d. -f1 /proc/uptime; nproc; echo @@host $(hostname); df -Pk / | tail -1; . /etc/os-release; echo @@os $PRETTY_NAME';
export function installScript(pub) {
  const key = String(pub).trim(); if (!/^ssh-ed25519 [A-Za-z0-9+/=]+( [\w.@-]+)?$/.test(key)) throw new Error('Ключ датчика не похож на ssh-ed25519');
  return ['id canvas-probe >/dev/null 2>&1 || useradd -r -m -d /var/lib/canvas-probe -s /bin/sh canvas-probe',
    'install -d -m 700 -o canvas-probe -g canvas-probe /var/lib/canvas-probe/.ssh',
    `echo 'restrict,command="${PROBE}" ${key}' > /var/lib/canvas-probe/.ssh/authorized_keys`,
    'chown canvas-probe:canvas-probe /var/lib/canvas-probe/.ssh/authorized_keys && chmod 600 /var/lib/canvas-probe/.ssh/authorized_keys && echo датчик холста поставлен'].join('\n');
}
// Разбор ответа датчика; CPU — по разнице с прошлым замером
export function parseProbe(text, prev = null) {
  const L = String(text || '').split('\n').map((x) => x.trim()); if (L[0] !== '@@v1') throw new Error('Сервер ответил не как датчик холста');
  const cpuL = L.find((x) => /^cpu\s/.test(x)), n = cpuL ? cpuL.split(/\s+/).slice(1).map(Number) : [], all = n.reduce((a, b) => a + b, 0), idle = (n[3] || 0) + (n[4] || 0);
  const mem = Object.fromEntries(L.map((x) => x.match(/^(Mem\w+):\s+(\d+)/)).filter(Boolean).map((m) => [m[1], +m[2] * 1024]));
  const nums = L.filter((x) => /^\d+$/.test(x)).map(Number), df = L.map((x) => x.match(/^\S+\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+\/$/)).find(Boolean);
  const cpu = prev && all > prev.all ? Math.max(0, Math.min(100, Math.round(100 * (1 - (idle - prev.idle) / (all - prev.all))))) : null;
  return { tick: { all, idle }, cpu, uptime: nums[0] ?? null, cores: nums[1] ?? null, hostname: (L.find((x) => x.startsWith('@@host')) || '').slice(7).slice(0, 80), os: (L.find((x) => x.startsWith('@@os')) || '').slice(5).slice(0, 80),
    mem: mem.MemTotal ? { total: mem.MemTotal, used: mem.MemTotal - (mem.MemAvailable ?? mem.MemFree ?? 0) } : null, disk: df ? { total: +df[1] * 1024, used: (+df[1] - +df[3]) * 1024 } : null };
}
const HOST = /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/;
const run = (args, timeout) => new Promise((ok) => execFile('ssh', args, { timeout, maxBuffer: 64 * 1024 }, (e, out, err) => ok({ e, out: String(out || ''), err: String(err || '') })));
const why = (r) => { const t = (r.err || '').split('\n').map((x) => x.trim()).filter((x) => x && !/^Warning: Permanently added|Could not create directory|Failed to add the host/.test(x)).pop() || r.e?.message || '';
  if (r.e?.killed) return 'не отвечает';
  return /Permission denied/.test(t) ? 'датчик не поставлен или ключ не тот' : /Connection refused/.test(t) ? 'SSH на сервере не принимает' : /timed out|ETIMEDOUT|killed/i.test(t) ? 'не отвечает' : /Could not resolve/.test(t) ? 'адрес не найден' : /REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/.test(t) ? 'сервер сменил отпечаток (переустановлен?) — уберите и добавьте заново' : t.slice(0, 160) || 'не отвечает'; };

export class Servers {
  constructor({ store, dataDir, ssh = run }) { this.store = store; this.dir = dataDir; this.ssh = ssh; this.last = new Map(); this.prev = new Map(); }
  list() { try { const v = JSON.parse(this.store.meta('servers') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
  save(v) { this.store.meta('servers', JSON.stringify(v)); this.store.changed?.(); }
  key() { return path.join(this.dir, 'probe_ed25519'); }
  async pub() {
    const k = this.key(); if (!fs.existsSync(k + '.pub')) await new Promise((ok, no) => execFile('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'canvas-probe', '-f', k], { timeout: 15000 }, (e) => (e ? no(new Error('Не удалось сделать ключ датчика: ' + e.message)) : ok())));
    return fs.readFileSync(k + '.pub', 'utf8').trim();
  }
  async add({ name, host, port, role }, who, Bad) {
    name = String(name || '').trim().slice(0, 40); host = String(host || '').trim(); role = String(role || '').trim().slice(0, 40); port = +(port || 22);
    if (!name) throw new Bad('Назовите сервер, например «Россия · данные»'); if (!HOST.test(host)) throw new Bad('Адрес сервера: IP или имя, без http и пробелов');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Bad('Порт SSH — число от 1 до 65535');
    const L = this.list(); if (L.some((s) => s.host === host && s.port === port)) throw new Bad('Этот сервер уже на «Сервере»', 409); if (L.length >= MAX) throw new Bad(`Серверов уже ${MAX} — уберите лишний`, 409);
    const s = { id: crypto.randomBytes(6).toString('hex'), name, host, port, role, at: new Date().toISOString() }; const install = installScript(await this.pub());
    this.save([...L, s]); this.store.log(who, 'добавлен сервер', `${name} · ${host}`); return { ...s, install };
  }
  // Убрали сервер — забываем и его отпечаток: переустановленный сервер с тем же адресом добавится заново без ошибки
  forget(s) { const f = path.join(this.dir, 'probe_known_hosts'), tag = s.port === 22 ? s.host : `[${s.host}]:${s.port}`; try { fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('\n').filter((l) => !l.split(' ')[0].split(',').includes(tag)).join('\n'), { mode: 0o600 }); } catch { /* файла ещё нет */ } }
  remove(id, who, Bad) { const L = this.list(), s = L.find((x) => x.id === id); if (!s) throw new Bad('Такого сервера нет', 404); this.save(L.filter((x) => x !== s)); this.forget(s); this.last.delete(id); this.prev.delete(id); this.store.log(who, 'убран сервер', `${s.name} · ${s.host}`); return { ok: true }; }
  // Замер всех серверов; чаще раза в 4 с по одному серверу не ходим
  async poll(now = Date.now()) {
    return Promise.all(this.list().map(async (s) => {
      const c = this.last.get(s.id); if (c && now - c.t < 4000) return c.v;
      let v; if (!fs.existsSync(this.key())) v = { ...s, ok: false, error: 'датчик ещё не поставлен' };
      else {
        const r = await this.ssh(['-F', '/dev/null', '-i', this.key(), '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'UserKnownHostsFile=' + path.join(this.dir, 'probe_known_hosts'), '-o', 'ConnectTimeout=6', '-p', String(s.port), '--', `canvas-probe@${s.host}`], 12000);
        if (r.e) v = { ...s, ok: false, error: why(r) };
        else try { const p = parseProbe(r.out, this.prev.get(s.id)); this.prev.set(s.id, p.tick); const { tick, ...x } = p; v = { ...s, ok: true, ...x }; } catch (e) { v = { ...s, ok: false, error: e.message }; }
      }
      this.last.set(s.id, { t: now, v }); return v;
    }));
  }
}
