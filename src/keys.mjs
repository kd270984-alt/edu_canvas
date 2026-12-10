// Ключи по видам: ученик выбирает сервис, вставляет то, что ему дал сервис (файл Google, ссылку вебхука, токен), а холст
// сам раскладывает это на ключ, адрес и способ подключения и тут же проверяет у сервиса — без агентов и без нейросети.
// Значение ключа живёт только в этом запросе: дальше оно уходит в сейф Paperclip, обратно его не отдаёт никто.
import crypto from 'node:crypto';
import { buildUrl, authHeaders } from '../bin/canvas-api-mcp.mjs';
import { parseKey as mailKey, server as mailServer, smtp, login as smtpLogin, explain as mailExplain } from '../bin/canvas-mail-mcp.mjs';

export const KINDS = {
  google: { title: 'Google Таблицы', key: 'google', auth: 'google', url: 'https://sheets.googleapis.com/v4/spreadsheets', perMinute: 30 },
  amo: { title: 'amoCRM', key: 'amocrm', auth: 'bearer' },
  bitrix: { title: 'Битрикс24', key: 'bitrix24', auth: 'path' },
  onec: { title: '1С', key: '1c', auth: 'basic' },
  mail: { title: 'Почта', key: 'email', auth: 'smtp' },
  other: { title: 'Другой сервис' },
};

// Вид ключа по имени: сначала встроенный, потом своя форма из папки доработок (custom — реестр Custom). Нет такого — undefined
export function kindOf(id, custom) {
  if (KINDS[id]) return KINDS[id]; const d = custom?.key?.(id); if (!d) return undefined;
  return { title: d.title, key: d.key, auth: d.auth, url: d.url, perMinute: d.perMinute, custom: true, def: d };
}
const T = (v, n = 4000) => String(v ?? '').trim().slice(0, n);
const httpsUrl = (s, Bad, what) => {
  let u; try { u = new URL(/^[a-z]+:\/\//i.test(s) ? s : 'https://' + s); } catch { throw new Bad(`${what}: нужен адрес вида https://…`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Bad(`${what}: только https://`);
  if (/^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|\[?::1\]?$)/i.test(u.hostname)) throw new Bad(`${what}: адрес внутри сервера не годится — нужен адрес сервиса в интернете`);
  return u;
};
// Подсказки «если потеряли» — их показывает и форма, и ответ проверки
export const LOST = {
  google: 'Старый файл Google второй раз не отдаёт, новый делается за минуту: console.cloud.google.com/iam-admin/serviceaccounts → наверху свой проект → аккаунт ai-agents@… → вкладка Keys / Ключи → Add key → Create new key → JSON → Create. Таблицу заново открывать не нужно: почта аккаунта та же.',
  amo: (host) => `Токен можно скопировать заново: ${host ? `https://${host}/amo-market#category-installed` : 'amoCRM → amoМаркет → Установленные'} → ваша интеграция → «Ключи и доступы» → долгосрочный токен.`,
  bitrix: 'Ссылка вебхука видна в Битрикс24: «Разработчикам» → «Интеграции» (или «Другое») → «Входящий вебхук» → в списке ваш вебхук → «Вебхук для вызова rest api».',
  onec: 'Логин и пароль пользователя OData задаёт администратор 1С: «Администрирование» → «Синхронизация данных» → «Настройки стандартного интерфейса OData».',
};

// Разобрать то, что вставил ученик. Возвращает значение для сейфа, адрес и способ для подключения агентов, ссылку для кнопки «Открыть».
export function parse(kind, b, Bad, custom) {
  const K = kindOf(kind, custom); if (!K) throw new Bad('Выберите сервис');
  if (K.custom) return parseCustom(K.def, b, Bad);
  if (kind === 'google') {
    let j; try { j = JSON.parse(T(b.json, 20000)); } catch { throw new Bad('Это не файл служебного аккаунта Google: выберите JSON-файл, который скачался из Google Cloud (Keys → Add key → JSON)'); }
    if (j?.type !== 'service_account' || !j.client_email || !j.private_key) throw new Bad('В файле нет ключа служебного аккаунта (нужны "type": "service_account", client_email и private_key). Если потеряли файл — ниже, как сделать новый');
    const link = T(b.link, 600), id = link.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/)?.[1];
    if (!id) throw new Bad('Нужна ссылка на Google Таблицу: откройте таблицу и скопируйте адрес из браузера, вида https://docs.google.com/spreadsheets/d/…');
    return { value: JSON.stringify({ type: j.type, project_id: j.project_id, private_key_id: j.private_key_id, private_key: j.private_key, client_email: j.client_email, token_uri: j.token_uri }), url: K.url, link, info: j.client_email, sheet: id };
  }
  if (kind === 'amo') {
    const raw = T(b.portal, 300); if (!raw) throw new Bad('Вставьте адрес вашего amoCRM, например https://company.amocrm.ru');
    const host = (/^[a-z0-9-]+$/i.test(raw) ? `${raw}.amocrm.ru` : httpsUrl(raw, Bad, 'Адрес amoCRM').hostname).toLowerCase();
    if (!/^[a-z0-9-]+\.(amocrm\.(ru|com)|kommo\.com)$/.test(host)) throw new Bad('Адрес amoCRM — вида https://company.amocrm.ru (как в браузере, когда вы в amoCRM)');
    const value = T(b.token, 4000).replace(/^Bearer\s+/i, '').replace(/\s+/g, ''); if (value.length < 20) throw new Bad('Вставьте долгосрочный токен целиком — это длинная строка, начинается на eyJ');
    return { value, url: `https://${host}/api/v4`, link: `https://${host}`, info: host };
  }
  if (kind === 'bitrix') {
    const raw = T(b.webhook, 600), m = raw.match(/^(?:https?:\/\/)?([a-z0-9.-]+)\/rest\/(\d+)\/([a-z0-9]{6,})/i);
    if (!m) throw new Bad(/bitrix24\.|\/online|\/crm\//i.test(raw) ? 'Это адрес портала, а нужна ссылка входящего вебхука вида https://…bitrix24.ru/rest/1/abc…/ — где её взять, ниже' : 'Вставьте ссылку входящего вебхука целиком, вида https://company.bitrix24.ru/rest/1/abc123…/');
    httpsUrl(m[1], Bad, 'Адрес Битрикс24');
    return { value: m[3], url: `https://${m[1].toLowerCase()}/rest/${m[2]}`, link: `https://${m[1].toLowerCase()}/`, info: m[1].toLowerCase() };
  }
  if (kind === 'onec') {
    const u = httpsUrl(T(b.url, 600), Bad, 'Адрес 1С'); u.search = ''; u.hash = ''; let url = u.href.replace(/\/+$/, '');
    // Адрес из браузера (…/1234567/ru/ или …/ru_RU/что-то) → адрес OData: режем язык и хвост, дописываем /odata/standard.odata
    if (!/\/odata\/standard\.odata(\/|$)/i.test(url)) { const lg = u.pathname.match(/\/(?:ru|en|de|fr|es|it|uk|kk|be|az|hy|ka|ky|lv|lt|et|ro|tr|pl|bg|zh|vi|tg|uz|tk|mn)(?:[_-][A-Za-z]{2})?(?=\/|$)/i); if (lg) url = `${u.origin}${u.pathname.slice(0, lg.index)}`.replace(/\/+$/, '') + '/odata/standard.odata'; }
    if (!/\/odata\/standard\.odata$/i.test(url)) { if (/\/odata\/standard\.odata\//i.test(url)) url = url.replace(/(\/odata\/standard\.odata)\/.*$/i, '$1'); else throw new Bad('Вставьте адрес базы из браузера — с /ru/ на конце, холст сам допишет нужное. Или адрес OData целиком: https://msk1.1cfresh.com/a/sbm/1234567/odata/standard.odata'); }
    const login = T(b.login, 200), pass = String(b.password ?? ''); if (!login || !pass) throw new Bad('Нужны логин и пароль пользователя 1С, которому открыт OData');
    if (login.includes(':')) throw new Bad('В логине 1С не должно быть двоеточия');
    return { value: `${login}:${pass}`, url, link: url.replace(/\/odata\/standard\.odata$/i, '/'), info: login };
  }
  if (kind === 'mail') {
    const user = T(b.email, 200), pass = String(b.password ?? '').replace(/\s+/g, '');
    let p; try { p = mailKey(`${user}:${pass}`); mailServer(p.user, b.server ? T(b.server, 200) : undefined); } catch (e) { throw new Bad(String(e.message).replace(/В сейфе для «[^»]*» /, '')); }
    return { value: `${p.user}:${p.pass}`, url: b.server ? T(b.server, 200) : '', link: '', info: p.user };
  }
  const value = String(b.value ?? ''); if (!value.trim()) throw new Bad('Вставьте сам ключ');
  const link = T(b.link, 600); if (link) httpsUrl(link, Bad, 'Ссылка на сервис');
  return { value, url: '', link, info: '' };
}

// Своя форма из папки доработок: то, что вставил ученик, → значение для сейфа, адрес и ссылка (правила — в docs/DEV.md)
function parseCustom(D, b, Bad) {
  const nm = (x, d) => x?.label || d; let url = D.url, link = D.link || '', info = '', value;
  if (D.site) {
    const raw = T(b.site, 300), L = nm(D.site, 'Адрес аккаунта'); if (!raw) throw new Bad(`Вставьте: ${L}`);
    let host; if (/^[a-z0-9-]+$/i.test(raw)) host = `${raw}.${D.site.domains[0]}`.toLowerCase(); else { try { host = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : 'https://' + raw).hostname.toLowerCase(); } catch { throw new Bad(`${L}: нужен адрес вида https://company.${D.site.domains[0]}`); } }
    if (!D.site.domains.some((d) => host === d || host.endsWith('.' + d))) throw new Bad(`${L}: адрес должен быть на ${D.site.domains.join(' или ')} (как в браузере, когда вы в сервисе)`);
    url = url.replace('{site}', host); link = link.replace('{site}', host); info = host;
  }
  if (D.auth === 'basic') {
    const login = T(b.login, 200), pass = String(b.password ?? ''); if (!login || !pass) throw new Bad(`Нужны: ${nm(D.login, 'логин')} и ${nm(D.password, 'пароль')}`);
    if (login.includes(':')) throw new Bad('В логине не должно быть двоеточия'); value = `${login}:${pass}`; info ||= login;
  } else {
    const L = nm(D.token, 'ключ'); value = T(b.token, 8000).replace(D.auth === 'bearer' ? /^Bearer\s+/i : /^$/, '').replace(/\s+/g, '');
    if (value.length < (D.auth === 'bearer' ? 1 : 8)) throw new Bad(`Вставьте ${L} целиком`);
  }
  return { value, url, link, info };
}

// --- проверка у сервиса: ok — работает; text — что сказать ученику простыми словами ---
const TIMEOUT = 12000;
async function get(url, headers = {}) {
  const r = await fetch(url, { headers: { Accept: 'application/json', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) });
  let body = null; const t = await r.text(); try { body = JSON.parse(t); } catch { body = t.slice(0, 400); }
  return { status: r.status, body };
}
const net = (e) => /timeout|aborted/i.test(String(e?.name) + e?.message) ? 'сервис не ответил за 12 секунд' : `нет связи с сервисом (${String(e?.cause?.code || e?.message || e).slice(0, 80)})`;
export async function googleToken(sa, scope = 'https://www.googleapis.com/auth/spreadsheets') {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', typ: 'JWT' }), claim = b64({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600 });
  let sig; try { sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${claim}`), sa.private_key).toString('base64url'); } catch { return { error: 'bad_key' }; }
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }), signal: AbortSignal.timeout(TIMEOUT) });
  const j = await r.json().catch(() => ({})); return j.access_token ? { token: j.access_token } : { error: j.error || 'http_' + r.status, text: j.error_description || '' };
}
// Проверка своей формы: один GET только на чтение; адрес и ключ в текст ответа не попадают
async function checkCustom(D, p) {
  const C = D.check; if (!C) return { ok: null, text: 'Холст не знает, как проверить этот сервис: проверит нейросеть, когда подключит агента' };
  const u = buildUrl(new URL(p.url), C.path, C.query, D.auth, p.value), r = await fetch(u, { headers: { Accept: 'application/json', ...authHeaders(D.auth, p.value) }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) });
  await r.text().catch(() => ''); const s = r.status;
  if (s >= 200 && s < 300) return { ok: true, text: C.ok || `«${D.title}» принял ключ` };
  if (s === 401 || s === 403) return { ok: false, text: `«${D.title}» не принял ключ: скопирован не целиком, устарел или без прав.${D.lost?.length ? ' ' + D.lost.join(' ') : ''}` };
  if (s === 404 || (s >= 300 && s < 400)) return { ok: false, text: `По этому адресу нет «${D.title}»: проверьте адрес` };
  if (s === 429) return { ok: false, text: 'Сервис просит подождать — проверьте через минуту' };
  return { ok: false, text: `«${D.title}» ответил ${s}: попробуйте через минуту` };
}
export async function check(kind, p, custom) {
  try {
    const K = KINDS[kind] ? null : kindOf(kind, custom); if (K?.custom) return await checkCustom(K.def, p);
    if (kind === 'google') {
      const sa = JSON.parse(p.value), t = await googleToken(sa);
      if (!t.token) return { ok: false, text: `Google не принял ключ: файл испорчен или ключ удалён в Google Cloud. ${LOST.google}` };
      const r = await get(`https://sheets.googleapis.com/v4/spreadsheets/${p.sheet}?fields=properties.title`, { Authorization: 'Bearer ' + t.token });
      if (r.status === 200) return { ok: true, text: `Таблица «${r.body?.properties?.title || 'без названия'}» открыта для агентов` };
      const msg = JSON.stringify(r.body || '');
      if (r.status === 403 && /SERVICE_DISABLED|has not been used|is disabled/i.test(msg)) return { ok: false, text: 'В проекте Google Cloud не включён Google Sheets API: console.cloud.google.com → «APIs & Services» → «Enable APIs and services» → Google Sheets API → Enable. Через минуту нажмите «Проверить» ещё раз' };
      if (r.status === 403) return { ok: false, text: `Таблица не открыта для ${sa.client_email}: в таблице «Настройки доступа» впишите этот адрес, роль «Редактор», нажмите «Отправить». Потом «Проверить» ещё раз` };
      if (r.status === 404) return { ok: false, text: 'Таблицы по этой ссылке нет: откройте таблицу и скопируйте адрес из браузера заново' };
      return { ok: false, text: `Google ответил ${r.status}: попробуйте «Проверить» через минуту` };
    }
    if (kind === 'amo') {
      const r = await get(`${p.url}/account`, { Authorization: 'Bearer ' + p.value });
      if (r.status === 200) return { ok: true, text: `amoCRM принял токен: аккаунт «${r.body?.name || p.info}»` };
      if (r.status === 401) return { ok: false, text: `amoCRM не принял токен: он скопирован не целиком или устарел. ${LOST.amo(p.info)}` };
      if (r.status === 402) return { ok: false, text: 'Аккаунт amoCRM не оплачен — API закрыт, пока не продлите' };
      if (r.status === 403) return { ok: false, text: 'amoCRM закрыл доступ этому токену или адресу (403): проверьте, что интеграция установлена, и не повторяйте часто' };
      if (r.status >= 300 && r.status < 400) return { ok: false, text: 'По этому адресу нет amoCRM: проверьте адрес, вида https://company.amocrm.ru' };
      return { ok: false, text: `amoCRM ответил ${r.status}: попробуйте через минуту` };
    }
    if (kind === 'bitrix') {
      const r = await get(`${p.url}/${p.value}/scope.json`);
      const scopes = Array.isArray(r.body?.result) ? r.body.result : null;
      if (r.status === 200 && scopes) return { ok: true, text: `Вебхук работает. Права: ${scopes.slice(0, 12).join(', ') || 'базовые'}${scopes.includes('crm') ? '' : '. Нет права crm — для сделок и контактов добавьте его в настройках вебхука'}` };
      const err = String(r.body?.error || ''), d = String(r.body?.error_description || '');
      if (/INVALID_CREDENTIALS|invalid_token|NO_AUTH|expired|wrong_client/i.test(err + d) || r.status === 401) return { ok: false, text: `Битрикс24 не принял вебхук: он удалён или ссылка скопирована не целиком. ${LOST.bitrix}` };
      if (/PAYMENT_REQUIRED|ACCESS_DENIED/i.test(err)) return { ok: false, text: 'Битрикс24 закрыл REST на этом тарифе: включите пробный период или подходящий тариф' };
      if (r.status >= 300 && r.status < 400 || r.status === 404) return { ok: false, text: 'По этому адресу нет Битрикс24: проверьте ссылку вебхука' };
      return { ok: false, text: `Битрикс24 ответил ${r.status}${err ? ' (' + err + ')' : ''}: попробуйте через минуту` };
    }
    if (kind === 'onec') {
      const r = await get(`${p.url}/?$format=json`, { Authorization: 'Basic ' + Buffer.from(p.value).toString('base64') });
      if (r.status === 200 && Array.isArray(r.body?.value)) return { ok: true, text: `1С ответила: открыто разделов — ${r.body.value.length}${r.body.value.length ? '' : '. Пусто: в 1С не выбран состав OData («Настройки стандартного интерфейса OData»)'}` };
      if (r.status === 401) return { ok: false, text: `1С не приняла логин или пароль. ${LOST.onec}` };
      if (r.status === 403) return { ok: false, text: `У пользователя «${p.info}» нет прав на OData. ${LOST.onec}` };
      if (r.status === 404 || (r.status >= 300 && r.status < 400)) return { ok: false, text: 'По адресу нет интерфейса OData: проверьте адрес и что в 1С включён «Стандартный интерфейс OData»' };
      return { ok: false, text: `1С ответила ${r.status}: попробуйте через минуту` };
    }
    if (kind === 'mail') {
      const { user, pass } = mailKey(p.value), srv = mailServer(user, p.url || undefined); let c;
      try { c = await smtp({ host: srv.host, port: srv.port }); await smtpLogin(c, user, pass); return { ok: true, text: `Почта работает: вход в ${user} через ${srv.host} прошёл` }; }
      catch (e) { return { ok: false, text: mailExplain(e, srv) }; } finally { c?.close(); }
    }
    return { ok: null, text: 'Холст не знает, как проверить этот сервис: проверит нейросеть, когда подключит агента' };
  } catch (e) { return { ok: false, text: `Проверка не прошла: ${net(e)}. Попробуйте ещё раз через минуту` }; }
}
