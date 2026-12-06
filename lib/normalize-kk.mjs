/* Нормализация казахского текста перед озвучкой (не зависит от голосового движка).
 *
 * Переводит в слова: числа (в т.ч. «12 500», «1,2», «-3»), суммы (₸, тг, теңге, $, €, ₽),
 * даты (15.01.2027, 2027-01-15, «2026 ж.»), время (14:05), проценты, температуру (−12 °C),
 * единицы после чисел (км, м, кг, л, мин …), порядковые с дефисом (150-үй, 5-ші),
 * числа с падежным окончанием через дефис (10-нан, 14-ке), частые сокращения (т.б., көш., даңғ., қ.).
 *
 * СТАТУС: черновик этапа H1. Формы для чисел и дат выбраны по нормам литературного языка,
 * но НЕ проверены носителем казахского языка (см. docs/H1-tts-report.md). В приложение пока не подключён.
 */

const ONES = ['нөл', 'бір', 'екі', 'үш', 'төрт', 'бес', 'алты', 'жеті', 'сегіз', 'тоғыз'];
const TENS = ['', 'он', 'жиырма', 'отыз', 'қырық', 'елу', 'алпыс', 'жетпіс', 'сексен', 'тоқсан'];
const SCALES = [[1e9, 'миллиард'], [1e6, 'миллион'], [1e3, 'мың']];

// Порядковые формы последнего слова числа. Таблица вместо общих правил:
// в казахском есть исключения (қырық → қырқыншы, жиырма → жиырмасыншы).
const ORDINAL = {
  'нөл': 'нөлінші', 'бір': 'бірінші', 'екі': 'екінші', 'үш': 'үшінші', 'төрт': 'төртінші', 'бес': 'бесінші',
  'алты': 'алтыншы', 'жеті': 'жетінші', 'сегіз': 'сегізінші', 'тоғыз': 'тоғызыншы', 'он': 'оныншы',
  'жиырма': 'жиырмасыншы', 'отыз': 'отызыншы', 'қырық': 'қырқыншы', 'елу': 'елуінші', 'алпыс': 'алпысыншы',
  'жетпіс': 'жетпісінші', 'сексен': 'сексенінші', 'тоқсан': 'тоқсаныншы', 'жүз': 'жүзінші', 'мың': 'мыңыншы',
  'миллион': 'миллионыншы', 'миллиард': 'миллиардыншы'
};

export const MONTHS = ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'];

function under1000(n) {
  const words = [];
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), o = n % 10;
  if (h) words.push(h === 1 ? 'жүз' : ONES[h] + ' жүз');
  if (t) words.push(TENS[t]);
  if (o) words.push(ONES[o]);
  return words.join(' ');
}

/** Целое число словами: 12500 → «он екі мың бес жүз». */
export function cardinal(n) {
  n = Math.trunc(Number(n));
  if (!Number.isFinite(n)) return String(n);
  if (n < 0) return 'минус ' + cardinal(-n);
  if (n === 0) return ONES[0];
  const words = [];
  let rest = n;
  for (const [value, name] of SCALES) {
    const count = Math.floor(rest / value);
    if (count) {
      // «мың» без «бір» (1000 → мың), но «бір миллион», «бір миллиард»
      words.push(count === 1 && value === 1e3 ? name : `${cardinal(count)} ${name}`);
      rest %= value;
    }
  }
  if (rest) words.push(under1000(rest));
  return words.join(' ');
}

/** Порядковое: 2026 → «екі мың жиырма алтыншы». */
export function ordinal(n) {
  const words = cardinal(n).split(' ');
  const last = words.pop();
  return [...words, ORDINAL[last] || last + 'інші'].join(' ');
}

/** Десятичная дробь: «2,5» → «екі бүтін оннан бес», «0,25» → «нөл бүтін жүзден жиырма бес». */
export function decimal(intPart, fracDigits) {
  const frac = fracDigits.replace(/0+$/, '');
  if (!frac) return cardinal(intPart);
  const denom = { 1: 'оннан', 2: 'жүзден', 3: 'мыңнан' }[frac.length];
  if (!denom) return `${cardinal(intPart)} бүтін ${frac.split('').map(d => ONES[d]).join(' ')}`;
  return `${cardinal(intPart)} бүтін ${denom} ${cardinal(Number(frac))}`;
}

// Число в тексте: 12 500 | 12500 | 1,2 | 2.5 | -3 | −3
const NUM = String.raw`[+-]?(?:\d{1,3}(?: \d{3})+|\d+)(?:[,.]\d+)?`;

function parseNum(raw) {
  const s = raw.replace(/ /g, '');
  const m = s.match(/^([+-]?)(\d+)(?:[,.](\d+))?$/);
  if (!m) return raw;
  const sign = m[1] === '-' ? 'минус ' : m[1] === '+' ? 'плюс ' : '';
  return sign + (m[3] ? decimal(Number(m[2]), m[3]) : cardinal(Number(m[2])));
}

const UNITS = [
  ['км/сағ', 'километр сағатына'], ['км/ч', 'километр сағатына'], ['м/с', 'метр секундына'],
  ['км', 'километр'], ['см', 'сантиметр'], ['мм', 'миллиметр'], ['м', 'метр'],
  ['кг', 'килограмм'], ['мг', 'миллиграмм'], ['г', 'грамм'], ['мл', 'миллилитр'], ['л', 'литр'],
  ['мин', 'минут'], ['сағ', 'сағат'], ['сек', 'секунд'], ['с', 'секунд'], ['мАч', 'миллиампер-сағат']
];
const CURRENCY_AFTER = [['₸', 'теңге'], ['тг', 'теңге'], ['теңге', 'теңге'], ['тенге', 'теңге'], ['тиын', 'тиын'],
  ['$', 'доллар'], ['USD', 'доллар'], ['€', 'еуро'], ['EUR', 'еуро'], ['₽', 'рубль'], ['руб', 'рубль'], ['рубль', 'рубль']];
const CURRENCY_BEFORE = { '₸': 'теңге', '$': 'доллар', '€': 'еуро', '₽': 'рубль' };

// Окончания, которые пишут через дефис после цифры: 10-нан, 14-ке, 5-ші, 2026-жылы.
const ORDINAL_SUFFIX = /^(ші|шы|інші|ыншы|нші|ншы)$/;
const CASE_SUFFIX = /^(ға|ге|қа|ке|на|не|а|е|ны|ні|ды|ді|ты|ті|да|де|та|те|нда|нде|дан|ден|тан|тен|нан|нен|мен|бен|пен|ның|нің|дың|дің|тың|тің|сы|сі|ы|і|дай|дей|тай|тей|ден|нан|ға дейін|ге дейін|ке дейін|қа дейін)$/;

const esc = s => s.replace(/[.*+?^${}()|[\]\\/$]/g, '\\$&');

// \b в JavaScript не знает кириллицу, поэтому границы слова задаём явно.
const LETTERS = 'a-zA-Zа-яА-ЯёЁәғқңөұүһіӘҒҚҢӨҰҮҺІ';
const UPPER = 'A-ZА-ЯЁӘҒҚҢӨҰҮҺІ';
const NOT_AFTER_LETTER = `(?<![${LETTERS}])`;
// Точка сокращения в конце предложения одновременно закрывает предложение: её нужно сохранить.
// Смотрим на текст после совпадения (необязательная группа, совпавшая с пустой строкой, в JS даёт undefined).
const SENTENCE_END_RE = new RegExp(String.raw`^(\s*$|\s+[${UPPER}])`);
function withEnd(word, args) {
  const m = args[0], offset = args[args.length - 2], str = args[args.length - 1];
  return SENTENCE_END_RE.test(str.slice(offset + m.length)) ? word + '.' : word;
}

function abbr(t, pattern, word) {
  return t.replace(new RegExp(NOT_AFTER_LETTER + pattern, 'g'), (...a) => withEnd(word, a));
}

/** Главная функция: казахский текст → текст для озвучки. */
export function normalizeKk(input) {
  let t = String(input ?? '');
  t = t.replace(/[    ]/g, ' ')   // неразрывные и тонкие пробелы
       .replace(/[−‒–](?=\d)/g, '-');   // знак минуса и тире перед цифрой → дефис-минус

  // Телефоны Казахстана/России (+7 701 123 45 67, 8 (701) 123-45-67): читаем группами, а не одним числом
  t = t.replace(/(\+7|\b8)[\s-]?\(?(\d{3})\)?[\s-]?(\d{3})[\s-]?(\d{2})[\s-]?(\d{2})\b/g,
    (m, c, a, b, d, e) => [c === '+7' ? 'плюс жеті' : 'сегіз', ...[a, b, d, e].map(groupWords)].join(', '));

  // Даты: 15.01.2027, 2027-01-15
  t = t.replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g, (m, d, mo, y) => dateWords(+d, +mo, +y) ?? m);
  t = t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => dateWords(+d, +mo, +y) ?? m);
  // «6 желтоқсан» — день перед названием месяца → порядковое
  t = t.replace(new RegExp(String.raw`\b(\d{1,2})\s+(${MONTHS.join('|')})`, 'gi'), (m, d, mon) => `${ordinal(+d)} ${mon}`);

  // Время: 14:05, 9:30 (после слова «сағат» не повторяем его)
  t = t.replace(/(сағат\s+)?\b([01]?\d|2[0-3]):([0-5]\d)\b(?:-(да|де|та|те))?/gi, (m, sagat, h, min, loc) => {
    const hh = cardinal(+h), mm = +min ? ` ${cardinal(+min)} минут` : '';
    // «9:30-да» → «тоғыз, отыз минутта» (жатыс септік: минут → минутта, сағат → сағатта)
    const tail = loc ? 'та' : '';
    if (sagat) return `${sagat}${hh}${mm ? ',' + mm + tail : (loc ? '-' + loc : '')}`;
    return `${hh} сағат${mm ? mm + tail : tail}`;
  });

  // Температура: −12 °C, +5°, 20 °С (кириллическая С тоже)
  t = t.replace(new RegExp(String.raw`(${NUM})\s?°\s?[CС]?`, 'g'), (m, n) => `${parseNum(n)} градус`);

  // Проценты
  t = t.replace(new RegExp(String.raw`(${NUM})\s?%`, 'g'), (m, n) => `${parseNum(n)} пайыз`);

  // Деньги: знак перед числом ($5, ₸1 000)
  t = t.replace(new RegExp(String.raw`([₸$€₽])\s?(${NUM})`, 'g'), (m, cur, n) => money(n, CURRENCY_BEFORE[cur]));
  // Деньги: число + валюта (12 500 ₸, 150,50 тг, 5000 теңге)
  for (const [sym, word] of CURRENCY_AFTER) {
    const after = /^[a-zа-яәғқңөұүһі]/i.test(sym) ? String.raw`(?![а-яәғқңөұүһіa-z])` : '';
    t = t.replace(new RegExp(String.raw`(${NUM})\s?${esc(sym)}${after}`, 'g'), (m, n) => money(n, word));
  }

  // Год: «2026 ж.» → «…жылы», «2026 жылы», «2026 жылғы» → порядковое
  t = t.replace(/\b(\d{3,4})\s?ж\.(?=\s|$|[,;])/g, (...a) => withEnd(`${ordinal(+a[1])} жылы`, a));
  t = t.replace(/\b(\d{3,4})(\s?-?\s?)(жыл[а-яәғқңөұүһі]*)/g, (m, y, sp, w) => `${ordinal(+y)} ${w}`);

  // Единицы после числа
  for (const [abbr, word] of UNITS) {
    t = t.replace(new RegExp(String.raw`(${NUM})\s?${esc(abbr)}(?![${LETTERS}])(?:\.(?=\s+[а-яёәғқңөұүһіa-z]))?`, 'g'), (m, n) => `${parseNum(n)} ${word}`);
  }

  // № 5 → нөмір бес
  t = t.replace(/№\s?(\d+)/g, (m, n) => `нөмір ${cardinal(+n)}`);

  // Число-дефис-слово: порядковое (150-үй, 5-ші) или падежное окончание (10-нан, 14-ке)
  t = t.replace(/\b(\d+)-([а-яәғқңөұүһі]+(?: дейін)?)/gi, (m, n, w) => {
    const low = w.toLowerCase();
    if (ORDINAL_SUFFIX.test(low)) return ordinal(+n);
    if (CASE_SUFFIX.test(low)) return cardinal(+n) + w;
    return `${ordinal(+n)} ${w}`;
  });

  // Сокращения
  t = abbr(t, String.raw`т\.с\.с\.`, 'тағы сол сияқты');
  t = abbr(t, String.raw`т\.б\.`, 'тағы басқалар');
  t = abbr(t, String.raw`көш\.`, 'көшесі');
  t = abbr(t, String.raw`даңғ\.`, 'даңғылы');
  t = abbr(t, String.raw`ш\.а\.`, 'шағын ауданы');
  t = abbr(t, String.raw`пәт\.`, 'пәтер');
  t = t.replace(/([А-ЯӘҒҚҢӨҰҮҺІ][а-яәғқңөұүһі]+)\s+қ\./g, (...a) => withEnd(`${a[1]} қаласы`, a));

  // Остальные числа
  t = t.replace(new RegExp(String.raw`(^|[^\dа-яәғқңөұүһіa-z])(${NUM})(?![\d])`, 'gi'), (m, pre, n) => pre + parseNum(n));

  return t.replace(/ {2,}/g, ' ').trim();
}

// Группа цифр телефона: «701» → «жеті жүз бір», «05» → «нөл бес» (ведущий ноль произносится)
function groupWords(g) {
  return g.startsWith('0') ? g.split('').map(d => ONES[d]).join(' ') : cardinal(+g);
}

function dateWords(d, mo, y) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${ordinal(y)} жылғы ${ordinal(d)} ${MONTHS[mo - 1]}`;
}

function money(n, unit) {
  const s = n.replace(/ /g, '');
  const m = s.match(/^([+-]?)(\d+)(?:[,.](\d{1,2}))?$/);
  if (!m) return `${parseNum(n)} ${unit}`;
  const sign = m[1] === '-' ? 'минус ' : '';
  let out = `${sign}${cardinal(+m[2])} ${unit}`;
  if (m[3] && +m[3] && unit === 'теңге') out += ` ${cardinal(+m[3].padEnd(2, '0'))} тиын`;
  else if (m[3] && +m[3]) out = `${sign}${decimal(+m[2], m[3])} ${unit}`;
  return out;
}
