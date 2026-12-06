// Аудиопримеры Azure (kk-KZ Aigul и Daulet) для этапа H1.
//
// Условия (решение владельца проекта):
//  - только бесплатный аккаунт Azure с включённым лимитом расходов и ресурс Speech уровня F0;
//  - никакого перехода на оплату по факту без отдельного разрешения.
// Скрипт не может сам проверить тип подписки, поэтому требует явного подтверждения флагом.
//
// .env:  AZURE_SPEECH_KEY=...   AZURE_SPEECH_REGION=westeurope
// Запуск: node tools/tts/azure-samples.mjs --dry-run              (только расчёт, без запросов)
//         node tools/tts/azure-samples.mjs --i-confirm-free-account
import fs from 'node:fs';
import path from 'node:path';
import { OUT, PHRASES, loadEnv, sleep, escapeXml, requireFlag } from './common.mjs';

const VOICES = [
  { folder: 'azure-aigul', name: 'kk-KZ-AigulNeural' },
  { folder: 'azure-daulet', name: 'kk-KZ-DauletNeural' }
];
const FREE_MONTHLY_CHARS = 500_000;     // бесплатный объём нейронных голосов в месяц (страница цен Azure, 06.12.2026)
const MAX_RUN_CHARS = 50_000;           // этот скрипт не тратит больше 10% месячного бесплатного объёма
const F0_INTERVAL_MS = 3500;            // F0: не больше 20 запросов за 60 секунд

const ssml = (voice, text, lang) =>
  `<speak version='1.0' xml:lang='kk-KZ'><voice name='${voice}'>` +
  (lang === 'ru' ? `<lang xml:lang='ru-RU'>${escapeXml(text)}</lang>` : escapeXml(text)) +
  `</voice></speak>`;

const chars = VOICES.length * PHRASES.reduce((n, p) => n + p.text.length, 0);
console.log(`Фраз: ${PHRASES.length}, голосов: ${VOICES.length}, символов всего: ${chars}`);
console.log(`Это ${(chars / FREE_MONTHLY_CHARS * 100).toFixed(1)}% месячного бесплатного объёма (${FREE_MONTHLY_CHARS} символов).`);
if (chars > MAX_RUN_CHARS) { console.error('Слишком много символов для одного запуска — остановка.'); process.exit(1); }
if (process.argv.includes('--dry-run')) process.exit(0);

requireFlag('--i-confirm-free-account',
  'Подтвердите: ключ от ресурса Speech уровня F0 в БЕСПЛАТНОМ аккаунте Azure с включённым лимитом расходов (не pay-as-you-go).');

const env = loadEnv();
const key = env.AZURE_SPEECH_KEY, region = env.AZURE_SPEECH_REGION;
if (!key || !region) { console.error('В .env нет AZURE_SPEECH_KEY или AZURE_SPEECH_REGION.'); process.exit(1); }
const endpoint = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;

for (const v of VOICES) {
  fs.mkdirSync(path.join(OUT, v.folder), { recursive: true });
  for (const p of PHRASES) {
    const file = path.join(OUT, v.folder, `${p.id}.mp3`);
    if (fs.existsSync(file)) continue; // уже есть — повторно не тратим лимит
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
          'User-Agent': 'aliya-h1-samples'
        },
        body: ssml(v.name, p.text, p.lang)
      });
      if (res.ok) { fs.writeFileSync(file, Buffer.from(await res.arrayBuffer())); console.log(v.folder, p.id); break; }
      // 429 — лимит F0 по скорости: ждём и повторяем. 401/403 и прочее — останавливаемся, ничего не обходим.
      if (res.status === 429 && attempt < 4) { await sleep(20_000); continue; }
      console.error(`Остановка: HTTP ${res.status} ${await res.text().catch(() => '')}`);
      process.exit(1);
    }
    await sleep(F0_INTERVAL_MS);
  }
}
console.log('Готово.');
