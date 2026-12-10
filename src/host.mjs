// Состояние сервера: загрузка, память, диск, службы, последняя копия. Только чтение; внешняя программа одна и только на Mac (vm_stat на стенде).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';

let prev = null;
export function cpuPercent() {
  const c = os.cpus().reduce((a, x) => { const s = Object.values(x.times).reduce((m, n) => m + n, 0); return { idle: a.idle + x.times.idle, all: a.all + s }; }, { idle: 0, all: 0 });
  const p = prev; prev = c; if (!p || c.all === p.all) return null;
  return Math.max(0, Math.min(100, Math.round(100 * (1 - (c.idle - p.idle) / (c.all - p.all)))));
}
// На Mac «свободно» без кеша бессмысленно мало: прибавляем страницы, которые система отдаст по первому требованию
function macFree() {
  if (process.platform !== 'darwin') return os.freemem();
  try { const t = execFileSync('/usr/bin/vm_stat', { encoding: 'utf8', timeout: 2000 }), size = +(t.match(/page size of (\d+)/)?.[1] || 4096), n = (k) => +(t.match(new RegExp(k + ':\\s+(\\d+)'))?.[1] || 0); return (n('Pages free') + n('Pages inactive') + n('Pages speculative') + n('Pages purgeable')) * size; } catch { return os.freemem(); }
}
export function memory() {
  try { const m = Object.fromEntries(fs.readFileSync('/proc/meminfo', 'utf8').split('\n').map((l) => l.match(/^(\w+):\s+(\d+)/)).filter(Boolean).map((x) => [x[1], +x[2] * 1024])); return { total: m.MemTotal, used: m.MemTotal - m.MemAvailable, swapTotal: m.SwapTotal || 0, swapUsed: (m.SwapTotal || 0) - (m.SwapFree || 0) }; }
  catch { return { total: os.totalmem(), used: os.totalmem() - macFree(), swapTotal: 0, swapUsed: 0 }; }
}
export function disk(dir = '/') { try { const s = fs.statfsSync(dir); return { total: s.blocks * s.bsize, used: (s.blocks - s.bavail) * s.bsize }; } catch { return null; } }
export function lastBackup(dir) {
  if (!dir) return null;
  try { const f = fs.readdirSync(dir).map((n) => ({ n, s: fs.statSync(path.join(dir, n)) })).filter((x) => x.s.isFile() && /\.(tar\.gz|sql\.gz)$/.test(x.n)).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)[0]; return f ? { name: f.n, at: f.s.mtime.toISOString(), size: f.s.size } : null; } catch { return null; }
}
export class Host {
  constructor({ backupDir = '' } = {}) { this.backupDir = backupDir; this.hist = []; this.cpu = null; cpuPercent(); this.timer = setInterval(() => this.tick(), 5000); this.timer.unref?.(); }
  tick() { this.cpu = cpuPercent(); const m = memory(); this.hist.push({ t: Date.now(), cpu: this.cpu ?? 0, mem: Math.round((100 * m.used) / m.total) }); if (this.hist.length > 360) this.hist.shift(); }
  // Лёгкий замер для шапки «CRM»: только процессор и память этого сервера, без Paperclip и других серверов
  now() { return { cpu: this.cpu, cores: os.cpus().length, mem: memory() }; }
  async view(pc) {
    let health = null; try { health = await pc.health(); } catch { /* не отвечает */ }
    return { host: os.hostname(), os: `${os.type()} ${os.release()}`, cores: os.cpus().length, uptime: Math.round(os.uptime()), load: os.loadavg().map((x) => Math.round(x * 100) / 100), cpu: this.cpu, mem: memory(), disk: disk('/'), hist: this.hist.slice(-180),
      services: [
        { name: 'Холст', level: 'ok', note: 'Node ' + process.versions.node },
        { name: 'Paperclip', level: health?.status === 'ok' ? 'ok' : 'bad', note: health?.version || (health ? 'отвечает' : 'не отвечает') },
        ...(health ? [{ name: 'Вход в Paperclip', level: health.deploymentMode === 'authenticated' ? 'ok' : 'bad', note: health.deploymentMode === 'authenticated' ? 'по ключу' : 'открыт любой программе на этом сервере' }] : []),
        ...(health?.databaseBackup ? [{ name: 'Копия базы Paperclip', level: health.databaseBackup.status === 'ok' ? 'ok' : 'warn', note: health.databaseBackup.latestBackup?.mtime || 'свежей копии нет' }] : []),
      ], ...(this.backupDir ? { backup: lastBackup(this.backupDir) } : {}) }; // папка копий не задана — строки «Ночной архив» нет
  }
  stop() { clearInterval(this.timer); }
}
