// Вход в ChatGPT по подписке: ссылка на страницу OpenAI и код. Вход хранит Paperclip на вашем сервере;
// холст и нейросеть его не видят. Холст сам замечает, что вы вошли, и подключает к входу агентов.
import { $, h, esc, api, toast, modal } from '/ui.js';
// 0.4.5: закрытое окно вход не отменяет — холст ждёт его сам до 10 минут; resume — показать код уже идущего входа
// (кнопка «Показать код» в Сейфе), а не начинать новый.
const mins = (sec) => { const n = Math.max(1, Math.ceil((sec || 0) / 60)); return n + ' мин'; };
export function aiLogin(again = false, after = () => {}, resume = false) {
  let live = true, timer = 0;
  const end = () => { live = false; clearTimeout(timer); };
  const b = h(`<div class="ailogin"><p class="hint">${resume ? 'Достаю код…' : 'Прошу у OpenAI код для входа — до полуминуты…'}</p></div>`);
  const m = modal(again ? 'Войти в ChatGPT заново' : 'Подключить ChatGPT', b, { onClose: () => { const was = live; end(); if (was) after(); } });
  const poll = async () => {
    if (!live) return; let r; try { r = await api('POST', '/ai/check', {}); } catch { r = { status: 'ждём' }; } if (!live) return;
    if (r.status === 'готово') {
      end(); b.innerHTML = `<div class="howbox"><b>ChatGPT подключён</b><p>${r.account ? 'Аккаунт: ' + esc(r.account) + '. ' : ''}${r.bound?.length ? 'Подключены агенты: ' + r.bound.map(esc).join(', ') + '. ' : ''}Paperclip проверяет агентов — через минуту-другую они будут готовы.</p></div><div class="row end"><button class="primary" data-ok>Готово</button></div>`;
      $('[data-ok]', b).onclick = m.close; after(); return;
    }
    if (r.status === 'ждём') { const w = $('.wait', b); if (w && r.left) w.textContent = `Жду вход — ещё ${mins(r.left)}…`; timer = setTimeout(poll, 3000); return; }
    end(); b.innerHTML = `<p class="ferr">${esc(r.text || 'Вход уже не ждёт. Начните заново')}</p><div class="row end"><button class="primary" data-again>Начать заново</button></div>`;
    $('[data-again]', b).onclick = () => { m.close(); aiLogin(again, after); };
  };
  const show = (r) => {
    b.innerHTML = `<ol class="steps"><li>Откройте страницу входа OpenAI: <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.url.replace(/^https:\/\//, ''))}</a></li><li>Войдите в свой ChatGPT и введите этот код:<div class="code"><b>${esc(r.code)}</b><button type="button" data-copy>Скопировать</button></div><small class="hint">Лучше нажмите «Скопировать»: в коде бывают буква O и цифра 0 (у цифры — черта).</small></li><li>Вернитесь сюда — холст сам увидит вход.</li></ol><p class="hint">Окно можно закрыть: холст ждёт вход ещё ${mins(r.left)} и подключит агентов сам. Код снова — «Сейф» → «Показать код».</p><p class="hint">Вход хранится на вашем сервере в зашифрованном виде; холст и нейросеть его не видят. Агенты тратят лимит вашей подписки ChatGPT.</p><p class="hint wait">Жду вход…</p>`;
    $('[data-copy]', b).onclick = () => navigator.clipboard?.writeText(r.code).then(() => toast('Код скопирован'), () => toast('Не вышло скопировать — выделите код вручную', 'bad'));
    timer = setTimeout(poll, 3000);
  };
  (resume ? api('GET', '/ai/attempt') : api('POST', '/ai/login', {})).then((r) => {
    if (!live) return;
    if (!r.code) { b.innerHTML = '<p class="ferr">Код уже не действует: вход завершён или время вышло.</p><div class="row end"><button class="primary" data-again>Начать вход</button></div>'; $('[data-again]', b).onclick = () => { m.close(); aiLogin(again, after); }; return; }
    show(r);
  }).catch((e) => { end(); b.innerHTML = `<p class="ferr">${esc(e.message)}</p>`; });
}
// Какими словами сказать, что агент сможет делать в сервисе: POST — создавать, PUT/PATCH — менять, DELETE — удалять
export function verbs(methods) {
  const w = [...new Set(methods.map((m) => ({ POST: 'создавать', PUT: 'менять', PATCH: 'менять', DELETE: 'удалять' })[m]).filter(Boolean))];
  return w.length > 1 ? w.slice(0, -1).join(', ') + ' и ' + w.at(-1) : w[0] || '';
}
