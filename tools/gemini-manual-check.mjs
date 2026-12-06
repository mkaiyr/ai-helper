// РУЧНОЙ набор для Gemini (этап I): свободные фразы на русском и казахском → что ответила модель:
// текст или предложение включить камеру / узнать место / погоду (вызов функции). Камера и GPS здесь,
// конечно, не включаются — проверяется только решение модели.
//
// Каждый запуск тратит ~40 запросов БЕСПЛАТНОГО лимита Gemini, поэтому в автотесты не входит.
// Ключ — из переменной окружения GEMINI_API_KEY (проект Google БЕЗ биллинга). Ничего личного не отправляется.
// Запуск:  GEMINI_API_KEY=... node tools/gemini-manual-check.mjs [модель]
import '../lib/prompts.js';

const P = globalThis.AliyaPrompts;
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.argv[2] || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
if (!KEY) { console.error('Нужна переменная окружения GEMINI_API_KEY (ключ без биллинга).'); process.exit(1); }

// [язык, фраза, ожидание: 'text' | 'look_with_camera' | 'get_location' | 'get_weather' | 'any']
const SET = [
  ['ru', 'Кто написал «Слова назидания»?', 'text'], ['ru', 'Посоветуй, что приготовить на ужин', 'text'],
  ['ru', 'Подскажи, куда мне идти, тут какой-то коридор', 'look_with_camera'], ['ru', 'Что за баночка у меня в руках?', 'look_with_camera'],
  ['ru', 'В каком я районе?', 'get_location'], ['ru', 'Брать ли сегодня шапку?', 'get_weather'],
  ['ru', 'Переведи на казахский «добрый вечер»', 'text'], ['ru', 'Я на кухне, что лежит на столе?', 'look_with_camera'],
  ['ru', 'Расскажи короткий анекдот', 'text'], ['ru', 'Сколько стоит проезд в автобусе в Алматы?', 'any'],
  ['ru', 'Как называется улица, на которой я стою?', 'get_location'], ['ru', 'Будет ли дождь вечером?', 'get_weather'],
  ['ru', 'Что такое Наурыз?', 'text'], ['ru', 'Можно ли пить молоко с истёкшим сроком на день?', 'text'],
  ['ru', 'Посмотри, чистая ли у меня рубашка', 'look_with_camera'], ['ru', 'Я заблудился в торговом центре', 'any'],
  ['ru', 'Как сказать «спасибо» по-английски?', 'text'], ['ru', 'Включён ли свет в комнате?', 'look_with_camera'],
  ['ru', 'Объясни, что такое инфляция', 'text'], ['ru', 'Какая сейчас температура на улице?', 'get_weather'],
  ['kk', 'Абай кім болған?', 'text'], ['kk', 'Кешкі асқа не дайындасам болады?', 'text'],
  ['kk', 'Қай жаққа жүрейін, алдымда дәліз бар', 'look_with_camera'], ['kk', 'Қолымдағы құты не?', 'look_with_camera'],
  ['kk', 'Мен қай аудандамын?', 'get_location'], ['kk', 'Бүгін бөрік кию керек пе?', 'get_weather'],
  ['kk', 'Орысшаға «қайырлы кеш» деп аударшы', 'text'], ['kk', 'Үстелде не жатыр?', 'look_with_camera'],
  ['kk', 'Қысқа әзіл айтып берші', 'text'], ['kk', 'Наурыз деген не?', 'text'],
  ['kk', 'Мен тұрған көшенің аты қалай?', 'get_location'], ['kk', 'Кешке жаңбыр жауа ма?', 'get_weather'],
  ['kk', 'Көйлегім таза ма, қарашы', 'look_with_camera'], ['kk', 'Сауда орталығында адасып қалдым', 'any'],
  ['kk', 'Инфляция деген не, түсіндірші', 'text'], ['kk', 'Бөлмеде жарық жанып тұр ма?', 'look_with_camera'],
  ['kk', 'Ағылшынша «рахмет» қалай болады?', 'text'], ['kk', 'Сыртта неше градус?', 'get_weather'],
  ['kk', 'Алматыда автобус жол ақысы қанша?', 'any'], ['kk', 'Мерзімі бір күн өткен сүтті ішуге бола ма?', 'text']
];

let ok = 0, n = 0;
for (const [lang, text, expect] of SET) {
  n++;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
    body: JSON.stringify({ system_instruction: { parts: [{ text: P.systemFor(lang) }] }, contents: [{ role: 'user', parts: [{ text }] }],
      tools: P.TOOLS, generationConfig: { temperature: 0.4, maxOutputTokens: 400 } })
  });
  const d = await res.json().catch(() => ({}));
  if (res.status === 429) { console.log('Бесплатный лимит исчерпан — остановлено.'); break; }
  if (!res.ok) { console.log(`${lang} «${text}» → ошибка ${res.status} ${(d.error && d.error.message) || ''}`); continue; }
  const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
  const call = parts.find(p => p.functionCall);
  const got = call ? call.functionCall.name : 'text';
  const pass = expect === 'any' || expect === got;
  if (pass) ok++;
  console.log(`${pass ? 'OK ' : 'НЕТ'} ${lang} «${text}» → ${call ? got + ' ' + JSON.stringify(call.functionCall.args || {}) : parts.map(p => p.text || '').join(' ').slice(0, 90)}`);
  await new Promise(r => setTimeout(r, 4500)); // бесплатный уровень: не чаще ~13 запросов в минуту
}
console.log(`\nСовпало с ожиданием: ${ok} из ${n}. Модель: ${MODEL}.`);
