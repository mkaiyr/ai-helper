// Образцы казахского голоса В БРАУЗЕРЕ (Piper x_low + lib/g2p-kk.mjs, без eSpeak) для проверки носителем языка.
// Те же 14 фраз, что в samples/tts/short (там — ISSAI high с eSpeak): можно сравнить, сильно ли проигрывает
// голос, который приложение строит само на телефоне. Запуск: node tools/tts/browser-samples.mjs
// Результат: samples/tts/browser/<raya|iseke>/<id>.wav
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../serve.mjs';
import { PHRASES } from './build-short.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'samples', 'tts', 'browser');

function wav(pcm, rate) {
  const data = Buffer.alloc(pcm.length * 2);
  pcm.forEach((x, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const server = createServer();
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
const index = [];
for (const voice of ['raya', 'iseke']) {
  fs.mkdirSync(path.join(OUT, voice), { recursive: true });
  const res = await page.evaluate(async ({ voice, phrases }) => {
    const w = new Worker('lib/piper-worker.mjs', { type: 'module' });
    const call = msg => new Promise(r => { w.onmessage = e => r(e.data); w.postMessage(msg); });
    await call({ type: 'load', voice });
    const out = [];
    for (const p of phrases) {
      // как в приложении: текст делится на предложения, каждое синтезируется отдельно
      const parts = p.raw.match(/[^.!?]+[.!?]*/g);
      let pcm = [], rate = 16000;
      for (const s of parts) {
        const a = await call({ type: 'synth', id: 1, text: s.trim() });
        rate = a.rate; pcm = pcm.concat(Array.from(a.pcm), Array(Math.round(rate * 0.2)).fill(0));
      }
      out.push({ id: p.id, rate, pcm });
    }
    w.terminate();
    return out;
  }, { voice, phrases: PHRASES });
  for (const r of res) {
    fs.writeFileSync(path.join(OUT, voice, `${r.id}.wav`), wav(r.pcm, r.rate));
    index.push({ voice, id: r.id, seconds: +(r.pcm.length / r.rate).toFixed(2) });
  }
}
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({
  note: 'Piper x_low в браузере, фонемы — lib/g2p-kk.mjs (без eSpeak). Естественность не оценивалась: нужна проверка носителем языка.',
  phrases: PHRASES.map(p => ({ id: p.id, focus: p.focus, raw: p.raw })), files: index
}, null, 1));
await browser.close(); server.close();
console.log('Готово:', index.length, 'файлов');
