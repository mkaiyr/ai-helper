/* Казахский текст (кириллица) → фонемы в формате, на котором обучены голоса Piper kk_KZ.
 *
 * Свой код вместо eSpeak NG: eSpeak распространяется под GPL-3.0, и его встраивание в приложение
 * потребовало бы соблюдать GPL. Правила подобраны по наблюдаемому выводу eSpeak на тысячах слов
 * (tools/tts/g2p-eval.mjs показывает процент совпадения). Это приближение: где оно расходится с eSpeak,
 * голос может звучать чуть иначе, чем на заранее записанных фразах.
 *
 * Перед вызовом текст должен пройти lib/normalize-kk.mjs (числа и сокращения → слова).
 */

const FRONT = 'әеіөүэи';
const LETTERS = 'аәбвгғдеёжзийкқлмнңоөпрстуұүфхһцчшщъыіьэюя';

// Буква → фонема(ы). л, у, и, е зависят от окружения — см. word().
const MAP = {
  'а': 'ɑ', 'ә': 'æ', 'б': 'b', 'в': 'v', 'г': 'ɡ', 'ғ': 'ʀ', 'д': 'd', 'е': 'e', 'ё': 'jo',
  'ж': 'ʒ', 'з': 'z', 'и': 'əj', 'й': 'j', 'к': 'k', 'қ': 'q', 'л': 'ɫ', 'м': 'm', 'н': 'n',
  'ң': 'ŋ', 'о': 'o', 'ө': 'ɵ', 'п': 'p', 'р': 'ɾ', 'с': 's', 'т': 't', 'у': 'w', 'ұ': 'ʊ',
  'ү': 'u', 'ф': 'f', 'х': 'x', 'һ': 'h', 'ц': 'ts', 'ч': 'tʃ', 'ш': 'ʃ', 'щ': 'ʃʃ', 'ъ': 'ʔ',
  'ы': 'ə', 'і': 'ɪ', 'ь': 'ʔ', 'э': 'e', 'ю': 'ju', 'я': 'ja'
};

/** Одно слово (строчные буквы) → фонемы со знаком ударения. */
export function word(w) {
  const chars = [...w];
  const units = []; // { ph, vowel }
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i], next = chars[i + 1] || '', prev = chars[i - 1] || '';
    let ph = MAP[c];
    if (ph === undefined) continue;
    if (c === 'л') ph = next && next !== 'и' && FRONT.includes(next) ? 'l' : 'ɫ';
    if (c === 'и' && FRONT.includes(prev) && prev) ph = 'ɪj';
    units.push({ ph, vowel: /^(j?[ɑæeəɪoɵʊua])/.test(ph), weak: ph === 'ə' || ph === 'əj' });
  }
  // Слово без гласных (аббревиатура): eSpeak читает согласные с призвуком ə — «км» → kəmə.
  if (!units.some(u => u.vowel)) return units.some(u => u.ph === "w") ? units.map(u => u.ph).join("") : units.map(u => u.ph + "ə").join("");
  // Ударение: последний слог с «сильной» гласной (ы /ə/ ударение не принимает).
  let stress = -1;
  for (let i = units.length - 1; i >= 0; i--) if (units[i].vowel && !units[i].weak) { stress = i; break; }
  if (stress < 0) for (let i = units.length - 1; i >= 0; i--) if (units[i].vowel) { stress = i; break; }
  let out = '';
  units.forEach((u, i) => {
    if (i === stress) out += u.ph.startsWith('j') && u.ph.length > 1 ? 'j' + 'ˈ' + u.ph.slice(1) : 'ˈ' + u.ph;
    else out += u.ph;
  });
  return out;
}

const WORD_RE = new RegExp(`[${LETTERS}]+`, 'g');
const HYPHEN_RE = new RegExp(`([${LETTERS}])-(?=[${LETTERS}])`, 'g');
// Латиница (названия вроде Chrome, SOS) — грубое чтение по буквам; точнее — заменить словом в тексте.
const LATIN = [['sh', 'ʃ'], ['ch', 'tʃ'], ['ph', 'f'], ['th', 't'], ['ee', 'i'], ['oo', 'u'], ['c', 'k'], ['y', 'j'],
  ['q', 'k'], ['x', 'ks'], ['r', 'ɾ'], ['g', 'ɡ'], ['a', 'ɑ'], ['i', 'ɪ']];
function latin(w) {
  let out = w;
  for (const [a, b] of LATIN) out = out.split(a).join(b);
  const v = out.search(/[ɑeɪou][^ɑeɪou]*$/);
  return v < 0 ? out : out.slice(0, v) + 'ˈ' + out.slice(v);
}

/** Текст → строка фонем: слова через пробел, знаки препинания сохраняются (как у eSpeak). */
export function phonemize(text) {
  return String(text).toLowerCase()
    .replace(/[«»"“”„()]/g, '')
    .replace(/\s*[—–]\s*/g, '; ')
    .replace(HYPHEN_RE, '$1 ')
    .replace(/[a-z]+/g, w => latin(w))
    .replace(WORD_RE, w => word(w))
    .replace(/[^ˈɑæbvɡʀdejʒzəjkqɫlmnŋoɵpɾstwʊufxhʃɪəaʔ,.!?;:\s'-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Фонемы → номера символов модели: ^ _ (ф _)* $ — так же, как piper.phonemes_to_ids. */
export function toIds(phonemes, map) {
  const ids = [...map['^'], ...map['_']];
  for (const ch of phonemes.normalize('NFD')) {
    if (!map[ch]) continue;
    ids.push(...map[ch], ...map['_']);
  }
  ids.push(...map['$']);
  return ids;
}
