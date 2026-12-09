// canvas check — сверка «подключено ↔ показано» и «установлено ↔ выпуск». Нейросеть ученика запускает её после любой
// стройки и исправляет найденное или говорит ученику. Ничего не меняет, только читает. Уровни: ok, warn (замечание), bad.
import { verify } from './release.mjs';

const NAME = { openai: 'ChatGPT', anthropic: 'Claude' };
export const pname = (p) => NAME[p] || p || 'нейросеть';

export async function runCheck({ engine, host, pc, servers, connector, tg, root, store }) {
  const out = [], add = (level, what, fix = '') => out.push({ level, what, fix });
  // 1. Paperclip и вход
  let health = null; try { health = await pc.health(); } catch { /* не отвечает */ }
  if (!health) add('bad', 'Paperclip не отвечает', 'проверьте службу Paperclip на сервере');
  else add(health.deploymentMode === 'authenticated' ? 'ok' : 'bad', health.deploymentMode === 'authenticated' ? `Paperclip ${health.version || ''} отвечает, вход по ключу` : 'Paperclip открыт любой программе на сервере', health.deploymentMode === 'authenticated' ? '' : 'режим authenticated — см. docs/DEPLOYMENT.md');
  // 1б. Изоляция агентов: Paperclip Runner. Без него холст строит агентов запасным путём (песочница Codex, сеть команд открыта)
  if (health) { let r = null; try { r = await pc.runners(); } catch { /* старый Paperclip — не проверяем */ }
    if (r) add(r.includes('paperclip') ? 'ok' : 'bad', r.includes('paperclip') ? 'Изоляция агентов: Paperclip Runner есть' : 'Paperclip Runner недоступен — новые агенты строятся в запасной песочнице', r.includes('paperclip') ? '' : 'поставить холст заново (install.sh ставит Paperclip подсказку для Runner и перезапускает его); см. docs/DEPLOYMENT.md'); }
  // 2. Нейросеть агентов и банки подписок
  const live = engine.view(); let ai = null; try { ai = await pc.aiConnections(); } catch { /* старый Paperclip */ }
  if (ai) {
    const on = ai.filter((c) => c.status === 'connected');
    if (!on.length) add('bad', 'Нейросеть агентов не подключена', 'ученик: кнопка «Подключить ChatGPT» в карточке агента');
    for (const c of ai.filter((x) => x.status !== 'connected')) add('warn', `Подписка «${c.name || pname(c.provider)}»: ${c.status}`, 'ученик переподключает её кнопкой «Подключить ChatGPT»');
    for (const p of new Set(on.filter((c) => c.usageProbeSupported).map((c) => c.provider))) add(live.quota.some((q) => q.provider === p) ? 'ok' : 'warn', live.quota.some((q) => q.provider === p) ? `Банка лимита ${pname(p)} на «Сервере» есть` : `Лимит ${pname(p)} пока не читается — банки нет`, live.quota.some((q) => q.provider === p) ? '' : 'Paperclip обновляет лимит раз в минуту; не появится за 5 минут — переподключить подписку');
  }
  const api = (engine.s.byProvider || []).filter((x) => x.billingType && !/subscription|unknown/.test(x.billingType) && (x.costCents > 0 || x.apiRunCount > 0));
  if (api.length && !budget(store)) add('warn', `Агенты тратят деньги по API (${[...new Set(api.map((x) => pname(x.provider)))].join(', ')}), а бюджета для банки нет`, 'canvas budget 20 — месячный бюджет в долларах: на «Сервере» появится банка расхода');
  // 3. Агенты
  for (const a of live.agents) {
    if (a.state === 'err') add('warn', `Агент «${a.name}» в сбое${a.reason ? ': ' + a.reason : ''}`, 'canvas agent show ' + a.id + ' — разобраться; повтор — новой задачей, не переоткрытием');
    if (a.ai === false) add('warn', `У агента «${a.name}» нет входа в нейросеть`, 'ученик: «Подключить ChatGPT» в карточке агента');
    for (const c of connector.list(a.id)) if (c.status && c.status !== 'подключено') add('bad', `«${a.name}» → ${c.service}: ${c.status}${c.key ? ` (ключ «${c.key}»)` : ''}`, c.status === 'нужен ключ' ? 'ученик кладёт ключ в «Сейф» под этим именем' : 'canvas agent check ' + a.id + ' --service "' + c.service + '"');
  }
  // 4. Этот сервер и другие серверы
  const h = await host.view(pc).catch(() => null), pct = (u, t) => (t ? Math.round((100 * u) / t) : 0);
  if (h?.disk && pct(h.disk.used, h.disk.total) >= 90) add('bad', `Диск этого сервера занят на ${pct(h.disk.used, h.disk.total)} %`, 'освободить место: старые копии, журналы');
  if (h?.mem && pct(h.mem.used, h.mem.total) >= 90) add('warn', `Оперативная память занята на ${pct(h.mem.used, h.mem.total)} %`, 'меньше одновременных агентов или сервер побольше');
  for (const s of servers ? await servers.poll() : []) add(s.ok ? 'ok' : 'bad', s.ok ? `Сервер «${s.name}» отвечает` : `Сервер «${s.name}» (${s.host}): ${s.error}`, s.ok ? '' : 'canvas server list — команда установки датчика; адрес и порт SSH верны?');
  // 5. Телеграм
  const t = tg?.conf?.() || {}; if (t.on && t.agentId && !tg.conn(t)) add('bad', 'Приём из Телеграма включён, а бот у агента не подключён', 'ученик: раздел «Телеграм», шаг 1');
  // 6. Код холста против выпуска
  const v = verify(root);
  if (v.missing) add('warn', 'Нет отпечатка выпуска (release.json): правки кода не видны', 'поставить холст заново из выпуска');
  else if (v.changed.length || v.added.length || v.gone.length) add('warn', `Код холста ${v.version} изменён вручную: ${[...v.changed, ...v.added.map((f) => f + ' (новый)'), ...v.gone.map((f) => f + ' (удалён)')].slice(0, 8).join(', ')}${v.changed.length + v.added.length + v.gone.length > 8 ? ' …' : ''}`, 'правки — на ответственности ученика: обновление холста их сотрёт; правила этой версии могут не описывать изменённое');
  else add('ok', `Код холста совпадает с выпуском ${v.version}`);
  return { version: v.version, items: out };
}
export const budget = (store) => { const n = +store.meta('budget') || 0; return n > 0 ? n : 0; }; // долларов в месяц, только для банки
