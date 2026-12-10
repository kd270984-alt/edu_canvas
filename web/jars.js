// Подписи внутри банки: внизу «использовано N %», вверху «осталось 100−N %». Чистая функция — без страницы, её проверяют тесты.
export const JAR_WORDS = { use: ['использовано', 'осталось'], disk: ['занято', 'свободно'] };
export function jarText(p, kind = 'use') {
  const n = Math.max(0, Math.min(100, Math.round(+p || 0))), [a, b] = JAR_WORDS[kind] || JAR_WORDS.use;
  return { used: n, left: 100 - n, low: `${a} ${n} %`, top: `${b} ${100 - n} %`, lowWord: a, lowNum: `${n} %`, topWord: b, topNum: `${100 - n} %` };
}
