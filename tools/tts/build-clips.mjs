// Список постоянных казахских фраз интерфейса (i18n.js → I18N.kk, только строки без параметров)
// для заранее записанной озвучки голосами ISSAI high Raya и Iseke (качество выше, чем у голоса в браузере).
// Результат: voices/clips.json  { voices, clips: { id: { text, spoken } } }. Звук делает tools/tts/piper_clips.py.
// Запуск: node tools/tts/build-clips.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeKk } from '../../lib/normalize-kk.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
import '../../lib/clip-key.js'; // задаёт globalThis.AliyaClip
const { clipId } = globalThis.AliyaClip;

export const CLIP_VOICES = [
  { folder: 'kk-raya', model: 'kk_KZ-issai-high', speaker: 3, label: 'Raya' },
  { folder: 'kk-iseke', model: 'kk_KZ-issai-high', speaker: 1, label: 'Iseke' }
];

export function staticKkStrings() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8'), ctx);
  const out = new Set();
  const walk = o => {
    for (const v of Object.values(o)) {
      if (typeof v === 'string') { if (/[а-яәіңғүұқөһ]/i.test(v)) out.add(v); }
      else if (Array.isArray(v)) v.forEach(x => typeof x === 'string' && out.add(x));
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(ctx.window.I18N.kk);
  return [...out];
}

export function build() {
  const clips = {};
  for (const text of staticKkStrings()) clips[clipId(text)] = { text, spoken: normalizeKk(text.replace(/[«»]/g, '')) };
  return { voices: CLIP_VOICES, clips };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = build();
  fs.writeFileSync(path.join(ROOT, 'voices', 'clips.json'), JSON.stringify(data, null, 1));
  console.log('Фраз:', Object.keys(data.clips).length);
}
