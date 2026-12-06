// Собирает samples/tts/data.js для страницы сравнения (compare.html).
// Данные встраиваются в JS-файл, чтобы страница открывалась двойным щелчком (file://) без сервера.
// Запуск: node tools/tts/build-compare.mjs
import fs from 'node:fs';
import path from 'node:path';
import { OUT, PHRASES } from './common.mjs';

const LABELS = {
  'azure-aigul': 'Azure Aigul (жен.)', 'azure-daulet': 'Azure Daulet (муж.)',
  'yandex-amira': 'Yandex Амира (жен.)', 'yandex-madi': 'Yandex Мади (муж.)',
  'yandex-saule': 'Yandex Сауле (жен.)', 'yandex-zhanar': 'Yandex Жанар (жен.)'
};
const ORDER = ['azure', 'yandex', 'piper'];
const metricsFile = path.join(OUT, 'piper-metrics.json');
const piper = fs.existsSync(metricsFile) ? JSON.parse(fs.readFileSync(metricsFile, 'utf8')).voices : [];
for (const v of piper) LABELS[v.folder] = v.label;

const voices = fs.readdirSync(OUT, { withFileTypes: true })
  .filter(d => d.isDirectory())
  .map(d => {
    const files = new Set(fs.readdirSync(path.join(OUT, d.name)).filter(f => f.endsWith('.mp3')).map(f => f.slice(0, -4)));
    return { folder: d.name, label: LABELS[d.name] || d.name, have: PHRASES.filter(p => files.has(p.id)).map(p => p.id) };
  })
  .filter(v => v.have.length)
  .sort((a, b) => ORDER.indexOf(a.folder.split('-')[0]) - ORDER.indexOf(b.folder.split('-')[0]) || a.folder.localeCompare(b.folder));

const data = { built: new Date().toISOString().slice(0, 10), phrases: PHRASES, voices };
fs.writeFileSync(path.join(OUT, 'data.js'), '// Создано tools/tts/build-compare.mjs — не редактировать вручную.\nwindow.TTS_DATA = ' + JSON.stringify(data, null, 1) + ';\n');
console.log(`data.js: ${PHRASES.length} фраз, голоса: ${voices.map(v => `${v.folder} (${v.have.length})`).join(', ')}`);
