// Казахский G2P (lib/g2p-kk.mjs) против эталона eSpeak NG и номера символов против piper.phonemes_to_ids.
// Звучание и естественность тест не оценивает — это проверка носителем языка.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { word, phonemize, toIds } from '../../lib/g2p-kk.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/g2p-espeak.json'), 'utf8'));
const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'models/kk-raya.json'), 'utf8')).phoneme_id_map;
const strip = s => s.replace(/[ˈˌ]/g, '');
const score = set => {
  const e = Object.entries(set);
  return { seg: e.filter(([w, r]) => strip(word(w)) === strip(r)).length / e.length, exact: e.filter(([w, r]) => word(w) === r).length / e.length };
};

test('слова интерфейса: фонемы совпадают с eSpeak ≥ 99%, вместе с ударением ≥ 60%', () => {
  const s = score(fx.app);
  assert.ok(s.seg >= 0.99, `фонемы ${(s.seg * 100).toFixed(1)}%`);
  assert.ok(s.exact >= 0.6, `с ударением ${(s.exact * 100).toFixed(1)}%`);
});

test('выборка слов Википедии: фонемы ≥ 98%', () => {
  const s = score(fx.wiki);
  assert.ok(s.seg >= 0.98, `фонемы ${(s.seg * 100).toFixed(1)}%`);
});

test('особые буквы: ә ғ қ ң ө ұ ү һ і', () => {
  assert.equal(strip(word('әже')), 'æʒe');
  assert.equal(strip(word('ғимарат')), 'ʀəjmɑɾɑt');
  assert.equal(strip(word('қала')), 'qɑɫɑ');
  assert.equal(strip(word('таң')), 'tɑŋ');
  assert.equal(strip(word('өте')), 'ɵte');
  assert.equal(strip(word('ұл')), 'ʊɫ');
  assert.equal(strip(word('үй')), 'uj');
  assert.equal(strip(word('қаһарман')), 'qɑhɑɾmɑn');
  assert.equal(strip(word('іні')), 'ɪnɪ');
});

test('предложение: пунктуация сохраняется, все символы есть в модели', () => {
  const ph = phonemize('Сәлеметсіз бе! Қалайсыз? Жақсы, рахмет.');
  assert.match(ph, /!.*\?.*,.*\.$/);
  for (const ch of ph.normalize('NFD')) assert.ok(map[ch], `символа «${ch}» нет в модели`);
});

test('латиница и аббревиатуры не ломают текст', () => {
  const ph = phonemize('Chrome, SOS және км');
  for (const ch of ph.normalize('NFD')) assert.ok(map[ch], `символа «${ch}» нет в модели`);
  assert.ok(ph.includes('kəmə'));
});

test('номера символов совпадают с piper.phonemes_to_ids', () => {
  assert.equal(phonemize(fx.sentence), fx.phonemes);
  assert.deepEqual(toIds(fx.phonemes, map), fx.ids);
});
