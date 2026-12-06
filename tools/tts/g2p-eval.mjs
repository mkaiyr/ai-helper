// Сравнение lib/g2p-kk.mjs с выводом eSpeak NG (словарь слово → фонемы, снятый tools/tts/g2p_dump.py).
// Запуск: node tools/tts/g2p-eval.mjs <lexicon-espeak.json> [--diff]
import fs from 'node:fs';
import { word } from '../../lib/g2p-kk.mjs';
const lex = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const strip = s => s.replace(/[ˈˌ]/g, '');
let n = 0, exact = 0, seg = 0, nApp = 0, exApp = 0;
const diffs = {};
for (const [w, [ref, src]] of Object.entries(lex)) {
  if (w.includes('-')) continue;
  const mine = word(w);
  n++;
  if (mine === ref) exact++;
  if (strip(mine) === strip(ref)) seg++;
  else if (process.argv.includes('--diff')) diffs[w] = [ref, mine];
  if (src === 'app') { nApp++; if (strip(mine) === strip(ref)) exApp++; }
}
const pct = (a, b) => (100 * a / b).toFixed(1) + '%';
console.log(JSON.stringify({ words: n, exact: pct(exact, n), phonemes_without_stress: pct(seg, n), app_words: nApp, app_without_stress: pct(exApp, nApp) }));
if (process.argv.includes('--diff')) for (const [w, [r, m]] of Object.entries(diffs).slice(0, Number(process.argv[4] || 80))) console.log(w, '\t', r, '\t', m);
