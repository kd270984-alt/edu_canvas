// Свои разделы ученика (папка доработок). Раздел — файл view.js, который холст подгружает и запускает с набором помощников (ctx).
// Ошибка в разделе показывается панелью на его странице и не роняет холст. Договор ctx — версия 1, правила — canvas guide dev.
import { $, h, esc, ico, api, toast, modal, form, ask, when, ago } from '/ui.js';

const q = (o) => { const s = new URLSearchParams(Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null)).toString(); return s ? '?' + s : ''; };

export function customView(root, app, s) {
  const el = h(`<section class="page x-page"><div class="phead"><h1>${esc(s.title)}</h1><span class="sp"></span><div class="x-tools"></div></div>${s.about ? `<p class="hint">${esc(s.about)}</p>` : ''}<div class="x-body"></div></section>`);
  root.append(el);
  const body = $('.x-body', el), tools = $('.x-tools', el), base = `/custom/sections/${encodeURIComponent(s.id)}`, rec = `${base}/records`;
  let view = null, closed = false;
  const fail = (e) => { body.replaceChildren(h(`<div class="panel warn"><b>Раздел «${esc(s.title)}» не открылся</b><p>${esc(e?.message || e)}</p><p>Скажите нейросети: «раздел ${esc(s.id)} не открывается — проверь canvas custom check и журнал».</p></div>`)); };
  const ctx = {
    version: 1, section: { id: s.id, title: s.title, icon: s.icon, about: s.about, fields: s.fields || [], maxRecords: s.maxRecords }, tools,
    records: {
      list: (o) => api('GET', rec + q({ limit: o?.limit, offset: o?.offset })),
      add: (data) => api('POST', rec, { data }), put: (id, data) => api('PUT', `${rec}/${id}`, { data }),
      patch: (id, data) => api('PATCH', `${rec}/${id}`, { data }), remove: (id) => api('DELETE', `${rec}/${id}`),
    },
    agents: () => (app.live?.agents || []).map((a) => ({ id: a.id, name: a.name, title: a.title, state: a.state })),
    areas: () => (app.canvas.areas || []).map((a) => ({ id: a.id, title: a.title })),
    templates: () => app.custom?.templates || [],
    task: (agentId, title, text) => api('POST', `/agents/${encodeURIComponent(agentId)}/task`, { title, text }),
    taskStatus: (key) => api('GET', '/tasks/' + encodeURIComponent(key)),
    taskClose: (agentId, key, status) => api('POST', `/agents/${encodeURIComponent(agentId)}/task-close`, { key, status }),
    addDraft: (d) => api('POST', '/drafts', d || {}),
    open: async (v, id) => { await app.go(v); if (id && v === 'canvas') app.select(id); },
    css: (file) => { const href = `/custom/sections/${encodeURIComponent(s.id)}/${encodeURIComponent(file)}`; if (![...document.querySelectorAll('link[rel=stylesheet]')].some((l) => l.getAttribute('href') === href)) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.append(l); } },
    ui: { h, esc, ico, toast, modal, form, ask, when, ago },
  };
  (async () => {
    try {
      const mod = await import(`${base}/view.js?v=${encodeURIComponent(s.v || '')}`), fn = mod.default || mod.view;
      if (typeof fn !== 'function') throw new Error('в view.js нет функции: нужен export default function view(root, ctx)');
      if (closed) return; view = (await fn(body, ctx)) || {};
    } catch (e) { if (!closed) fail(e); }
  })();
  return {
    update(hints) { try { view?.update?.(hints); } catch { /* ошибка раздела не роняет холст */ } },
    close() { closed = true; try { view?.close?.(); } catch { /* то же */ } },
  };
}
