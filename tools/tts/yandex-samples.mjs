// Аудиопримеры Yandex SpeechKit v3 (Амира, Мади, Сауле, Жанар) для этапа H1.
//
// Условие владельца проекта: использовать ТОЛЬКО при наличии бесплатного гранта.
// Документация Yandex противоречива (на 06.12.2026): английская страница пишет, что грант
// новым клиентам недоступен, казахстанская — что грант 38 400 ₸ на 60 дней доступен резидентам РК.
// Проверить наличие гранта можно только в консоли Yandex Cloud — поэтому нужен явный флаг.
//
// .env:  YANDEX_API_KEY=...   (API-ключ сервисного аккаунта с ролью ai.speechkit-tts.user)
// Запуск: node tools/tts/yandex-samples.mjs --dry-run
//         node tools/tts/yandex-samples.mjs --i-confirm-grant
import fs from 'node:fs';
import path from 'node:path';
import { OUT, PHRASES, loadEnv, sleep, requireFlag } from './common.mjs';

const VOICES = [
  { folder: 'yandex-amira', voice: 'amira' },
  { folder: 'yandex-madi', voice: 'madi' },
  { folder: 'yandex-saule', voice: 'saule', role: 'neutral' },
  { folder: 'yandex-zhanar', voice: 'zhanar', role: 'neutral' }
];
const PRICE_PER_UNIT_USD = 0.0013327867; // API v3, единица = до 250 символов (страница тарифов, 06.12.2026, без НДС)

const units = VOICES.length * PHRASES.reduce((n, p) => n + Math.ceil(p.text.length / 250), 0);
console.log(`Запросов: ${VOICES.length * PHRASES.length}, тарифных единиц: ${units}, стоимость ≈ $${(units * PRICE_PER_UNIT_USD).toFixed(3)} (без НДС) — списывается из гранта.`);
if (process.argv.includes('--dry-run')) process.exit(0);

requireFlag('--i-confirm-grant',
  'Подтвердите: в консоли Yandex Cloud на платёжном аккаунте есть активный стартовый грант, его хватает на расчёт выше.');

const env = loadEnv();
if (!env.YANDEX_API_KEY) { console.error('В .env нет YANDEX_API_KEY.'); process.exit(1); }

// Формат заголовка авторизации и потока ответа нужно подтвердить первым запросом (в документации API-справки не показан).
async function synth(text, voice, role) {
  const hints = [{ voice }];
  if (role) hints.push({ role });
  const res = await fetch('https://tts.api.cloud.yandex.net/tts/v3/utteranceSynthesis', {
    method: 'POST',
    headers: { Authorization: `Api-Key ${env.YANDEX_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, hints, outputAudioSpec: { containerAudio: { containerAudioType: 'MP3' } } })
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${body.slice(0, 300)}`);
  const chunks = [];
  for (const line of body.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const obj = JSON.parse(line);
    const data = obj.result?.audioChunk?.data ?? obj.audioChunk?.data;
    if (data) chunks.push(Buffer.from(data, 'base64'));
  }
  if (!chunks.length) throw new Error('В ответе нет аудио: ' + body.slice(0, 300));
  return Buffer.concat(chunks);
}

for (const v of VOICES) {
  fs.mkdirSync(path.join(OUT, v.folder), { recursive: true });
  for (const p of PHRASES) {
    const file = path.join(OUT, v.folder, `${p.id}.mp3`);
    if (fs.existsSync(file)) continue;
    try {
      fs.writeFileSync(file, await synth(p.text, v.voice, v.role));
      console.log(v.folder, p.id);
    } catch (e) {
      console.error('Остановка:', e.message); // при ошибке оплаты/доступа ничего не обходим
      process.exit(1);
    }
    await sleep(300);
  }
}
console.log('Готово.');
