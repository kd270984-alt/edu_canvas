// Отпечаток версии: какие файлы холста вышли в выпуске и какие у них хеши (release.json). canvas check сверяет установленное
// с отпечатком: правку кода руками видно сразу. Править можно — на свою ответственность: обновление холста её сотрёт.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';

export const PARTS = ['src', 'web', 'themes', 'bin', 'examples', 'package.json', 'docs/BUILDER.md', 'docs/DEV.md']; // то же, что копирует deploy/install.sh
const walk = (root, rel) => { const p = path.join(root, rel), st = fs.statSync(p, { throwIfNoEntry: false }); if (!st) return []; if (st.isFile()) return [rel]; return fs.readdirSync(p).sort().flatMap((n) => walk(root, path.posix.join(rel, n))); };
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 32);
export function fingerprint(root) { return Object.fromEntries(PARTS.flatMap((x) => walk(root, x)).filter((f) => !/(^|\/)\.|\.DS_Store$/.test(f)).map((f) => [f, hash(path.join(root, f))])); }
export function manifest(root) { const v = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; return { version: v, files: fingerprint(root) }; }
// Что изменено, добавлено или пропало по сравнению с выпуском
export function verify(root) {
  let m; try { m = JSON.parse(fs.readFileSync(path.join(root, 'release.json'), 'utf8')); } catch { return { version: null, missing: true, changed: [], added: [], gone: [] }; }
  const now = fingerprint(root), want = m.files || {};
  return { version: m.version, missing: false, changed: Object.keys(want).filter((f) => f in now && now[f] !== want[f]), added: Object.keys(now).filter((f) => !(f in want)), gone: Object.keys(want).filter((f) => !(f in now)) };
}
