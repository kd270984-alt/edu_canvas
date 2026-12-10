// Вопрос агента человеку. Агент спрашивает инструментом Paperclip «request_human_input»: на задаче появляется «взаимодействие»
// (ask_user_questions, status pending), задача встаёт в blocked. Холст показывает вопрос и отправляет ответ ученика обратно.
// Формат ответа Paperclip 2026.1117.0 (POST /issues/:id/interactions/:interactionId/respond):
//   { answers: [{ questionId, optionIds: [id варианта…], otherText?: "свой текст" }] }
// Текстовый вопрос (answerMode: text) — optionIds пустой, текст в otherText; свой текст к вопросу с вариантами — только если allowOther.
const LIM = 2000;
const clean = (x) => String(x ?? '').replace(/\r\n?/g, '\n').trim();

// Из списка взаимодействий задачи — ожидающий вопрос (последний) в виде, удобном экрану; нет вопроса — null
export function pendingQuestion(list) {
  // вопрос другому агенту (addresseeAgentId) — не ученику: его не показываем и не отвечаем (так же делает Paperclip)
  const x = (Array.isArray(list) ? list : []).filter((i) => i?.kind === 'ask_user_questions' && i.status === 'pending' && !i.addresseeAgentId && Array.isArray(i.payload?.questions)).sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0))[0];
  if (!x) return null;
  const sets = new Map((x.payload.questionSet?.questions || []).map((q) => [q.id, q]));
  return { interactionId: x.id, questions: x.payload.questions.map((q) => {
    const s = sets.get(q.id), text = s?.answerMode === 'text' || q.answerMode === 'text', options = text ? [] : (q.options || []).map((o) => ({ id: o.id, label: o.label, ...(o.description ? { description: o.description } : {}), ...(o.freeText ? { freeText: true } : {}) }));
    return { id: q.id, prompt: String(q.prompt || ''), ...(q.helpText ? { helpText: String(q.helpText) } : {}), ...(options.length ? { options } : {}), multi: q.selectionMode === 'multi' || s?.answerMode === 'multi_select', allowOther: text || q.allowOther === true || options.some((o) => o.freeText) || s?.customAnswer?.enabled === true, required: s ? s.required === true : q.required === true };
  }) };
}

// Ответы ученика {id вопроса: текст или вариант (можно несколько в списке)} → тело для Paperclip; Bad — ошибка для ученика
export function answerBody(question, answers, Bad) {
  const A = answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : null; if (!A) throw new Bad('Нужен ответ');
  for (const k of Object.keys(A)) if (!question.questions.some((q) => q.id === k)) throw new Bad('Такого вопроса у агента нет');
  const out = [];
  for (const q of question.questions) {
    const raw = A[q.id], opt = (v) => (q.options || []).find((p) => !p.freeText && (p.id === v || p.label.toLowerCase() === v.toLowerCase()));
    let vals = (Array.isArray(raw) ? raw : [raw]).map(clean).filter(Boolean);
    // несколько вариантов одной строкой («Касса 1, Касса 2») — так их передаёт команда canvas; не варианты — остаётся как текст
    if (q.multi && vals.length === 1 && !opt(vals[0])) { const parts = vals[0].split(/\s*[,;\n]\s*/).filter(Boolean); if (parts.length > 1 && parts.every(opt)) vals = parts; }
    if (!vals.length) { if (q.required) throw new Bad('Ответьте на вопрос агента'); continue; }
    if (vals.some((v) => v.length > LIM)) throw new Bad(`Ответ длиннее ${LIM} знаков`);
    if (!q.multi && vals.length > 1) throw new Bad('На этот вопрос нужен один ответ');
    const ids = [], other = [];
    for (const v of vals) { const o = (q.options || []).find((p) => !p.freeText && p.id === v) || opt(v); if (o) ids.push(o.id); else other.push(v); }
    if (other.length && !q.allowOther) throw new Bad('Выберите один из вариантов агента');
    const free = (q.options || []).find((p) => p.freeText);
    out.push({ questionId: q.id, optionIds: [...new Set([...ids, ...(other.length && free ? [free.id] : [])])], ...(other.length ? { otherText: other.join('\n') } : {}) });
  }
  if (!out.length) throw new Bad('Ответьте на вопрос агента');
  return { answers: out };
}

// Ответить на ожидающий вопрос задачи. Задача — агента холста (проверяет вызывающий); вопрос уже закрыт — 409
export async function answerIssue(pc, issue, interactionId, answers, Bad) {
  const list = await pc.interactions(issue.id), cur = (Array.isArray(list) ? list : []).find((i) => i.id === interactionId);
  if (!cur || cur.kind !== 'ask_user_questions') throw new Bad('Такого вопроса у задачи нет — обновите карточку', 404);
  if (cur.status !== 'pending') throw new Bad('На этот вопрос уже ответили или он закрыт — обновите карточку', 409);
  const q = pendingQuestion([cur]); if (!q) throw new Bad('Этот вопрос задан не вам — ответить на него с холста нельзя', 409);
  const body = answerBody(q, answers, Bad);
  // Paperclip отказал: 409 — уже ответили (например, в самом Paperclip); 400/422 — ответ не подошёл под условия вопроса
  try { await pc.respond(issue.id, interactionId, body); } catch (e) {
    if (e?.status === 409) throw new Bad('На этот вопрос уже ответили или он закрыт — обновите карточку', 409);
    if (e?.status === 400 || e?.status === 422) throw new Bad('Paperclip не принял ответ: ' + String(e.message || '').slice(0, 300));
    throw e;
  }
  return { ok: true };
}
