// Paperclip 2026.11 при запуске узнаёт версию glibc вызовом `getconf GNU_LIBC_VERSION` с пределом 1 с — в то время,
// пока грузит сотни своих модулей. На медленном сервере (2 ядра) не успевает, считает систему неизвестной и выключает
// Paperclip Runner — изоляцию агентов. Этот файл (NODE_OPTIONS=--import) даёт этому одному вызову 15 с. Больше ничего:
// остальные вызовы execFile, в том числе через util.promisify, идут как были.
import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module'; import { promisify } from 'node:util';
const orig = cp.execFile, origP = orig[promisify.custom];
const fix = (file, args, opts) => (file === 'getconf' && Array.isArray(args) && args[0] === 'GNU_LIBC_VERSION' && opts && typeof opts === 'object' && opts.timeout ? { ...opts, timeout: Math.max(opts.timeout, 15000) } : opts);
function execFile(file, args, opts, ...rest) { return orig.call(this, file, args, fix(file, args, opts), ...rest); }
if (origP) Object.defineProperty(execFile, promisify.custom, { value: (file, args, opts, ...rest) => origP(file, args, fix(file, args, opts), ...rest) });
cp.execFile = execFile;
syncBuiltinESMExports();
