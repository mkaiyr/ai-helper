// Короткий набор фраз для сравнения двух голосов носителем языка (сокращённый этап H1).
// Исходный текст (как его могло бы выдать приложение) → модуль lib/normalize-kk.mjs → текст для озвучки.
// Результат: samples/tts/short/phrases.json и samples/tts/short/data.js (для страницы, работающей без сервера).
// Звук делает tools/tts/piper_short.py по полю "spoken".
//
// Запуск: node tools/tts/build-short.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeKk } from '../../lib/normalize-kk.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'samples', 'tts', 'short');

// Два голоса из уже сделанных 288 примеров (обоснование: docs/H1-tts-report.md, раздел «Сокращённое завершение»).
export const VOICES = [
  { folder: 'raya', model: 'kk_KZ-issai-high', speaker: 3, label: 'Piper ISSAI high — Raya (жен.)', kind: 'Әйел дауысы / Женский голос', fromSet: 'piper-issai-raya' },
  { folder: 'iseke', model: 'kk_KZ-issai-high', speaker: 1, label: 'Piper ISSAI high — Iseke (муж.)', kind: 'Ер дауысы / Мужской голос', fromSet: 'piper-issai-iseke' }
];

// Тексты составлены для проверки, без персональных данных. Носителем языка не вычитаны.
export const PHRASES = [
  { id: 's01', focus: 'Буквы ә, ғ, қ, ң, ө, і', raw: 'Әсем ағаш қасында көңілді өлең айтты.' },
  { id: 's02', focus: 'Буквы ұ, ү, һ, і, ә, қ', raw: 'Ұлым үйге қаһарман туралы кітап әкелді.' },
  { id: 's03', focus: 'Сумма в тенге', raw: 'Бұл 5000 теңгелік купюра. Барлығы 12 500 ₸.' },
  { id: 's04', focus: 'Тенге и тиын', raw: 'Бағасы 1 250,50 ₸. Сізге 750 тг қайтарады.' },
  { id: 's05', focus: 'Дата', raw: 'Бүгін 2026 жылғы 6 желтоқсан, жексенбі.' },
  { id: 's06', focus: 'Время и дата цифрами', raw: 'Қазір сағат 14:05. Дәрігерге жазылу: 15.01.2027, сағат 9:30.' },
  { id: 's07', focus: 'Адрес', raw: 'Сіз шамамен осындасыз: Абай даңғ., 150-үй, Алматы қ.' },
  { id: 's08', focus: 'Адрес с квартирой', raw: 'Мекенжай: Достық көш., 5-үй, 12-пәтер.' },
  { id: 's09', focus: 'Отрицательная температура, проценты', raw: 'Алматыда қазір −12 °C, ертең −3 °C болады. Заряд 87%.' },
  { id: 's10', focus: 'Дробные проценты', raw: 'Сүттің майлылығы 3,2%, жеңілдік 15%.' },
  { id: 's11', focus: 'Короткое предупреждение', raw: 'Абайлаңыз! Алда баспалдақ бар.' },
  { id: 's12', focus: 'Короткое предупреждение', raw: 'Тоқтаңыз! Көлік жақындап келеді.' },
  { id: 's13', focus: 'Инструкция', raw: 'Телефонды сәл солға бұрыңыз да, баяу жоғары көтеріңіз.' },
  { id: 's14', focus: 'Инструкция с расстоянием', raw: 'Дүкенге дейін 1,2 км, жаяу 15 мин. Бағдаршамнан кейін оңға бұрылыңыз.' }
];

export function build() {
  return PHRASES.map(p => ({ ...p, spoken: normalizeKk(p.raw) }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const phrases = build();
  fs.mkdirSync(OUT, { recursive: true });
  const about = 'Короткий набор (сокращённый этап H1). raw — исходный текст, spoken — после lib/normalize-kk.mjs; озвучен spoken. Тексты и нормализация носителем языка не проверены.';
  fs.writeFileSync(path.join(OUT, 'phrases.json'), JSON.stringify({ about, voices: VOICES, phrases }, null, 2) + '\n');
  fs.writeFileSync(path.join(OUT, 'data.js'),
    '// Сгенерировано tools/tts/build-short.mjs — не редактировать вручную.\nwindow.SHORT_DATA = ' +
    JSON.stringify({ voices: VOICES.map(({ folder, label, kind }) => ({ folder, label, kind })), phrases }, null, 2) + ';\n');
  for (const p of phrases) console.log(`${p.id}  ${p.raw}\n      → ${p.spoken}`);
}
