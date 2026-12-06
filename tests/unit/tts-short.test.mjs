// Короткий набор для сравнения двух голосов (сокращённый этап H1).
// Проверяется полнота материалов, а НЕ качество произношения — его оценивает только носитель языка.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeKk } from '../../lib/normalize-kk.mjs';
import { PHRASES, VOICES, build } from '../../tools/tts/build-short.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHORT = path.join(ROOT, 'samples', 'tts', 'short');
const saved = JSON.parse(fs.readFileSync(path.join(SHORT, 'phrases.json'), 'utf8'));

test('в наборе 10–15 фраз и ровно два голоса', () => {
  assert.ok(PHRASES.length >= 10 && PHRASES.length <= 15, `фраз: ${PHRASES.length}`);
  assert.equal(VOICES.length, 2);
  assert.equal(new Set(PHRASES.map(p => p.id)).size, PHRASES.length);
});

test('сохранённый phrases.json совпадает с исходником и с результатом нормализации', () => {
  assert.deepEqual(saved.phrases, build());
  for (const p of saved.phrases) assert.equal(p.spoken, normalizeKk(p.raw), p.id);
});

test('покрыты все темы: буквы, тенге, дата, время, адрес, проценты, минус, предупреждения, инструкции', () => {
  const raw = PHRASES.map(p => p.raw).join(' ');
  for (const ch of 'әғқңөұүһі') assert.ok(raw.toLowerCase().includes(ch), `нет буквы ${ch}`);
  assert.match(raw, /₸/); assert.match(raw, /тг/); assert.match(raw, /,\d\d ₸/, 'тиын');
  assert.match(raw, /\d{2}\.\d{2}\.\d{4}/, 'дата цифрами'); assert.match(raw, /желтоқсан/, 'дата словами');
  assert.match(raw, /\d{1,2}:\d{2}/, 'время');
  assert.match(raw, /даңғ\./); assert.match(raw, /-пәтер/);
  assert.match(raw, /\d+%/); assert.match(raw, /−\d+ °C/);
  assert.ok(PHRASES.some(p => /!/.test(p.raw)), 'предупреждение');
  assert.ok(PHRASES.some(p => /ңыз[.,]/.test(p.raw)), 'инструкция');
});

test('в озвучиваемом тексте нет цифр и знаков валют', () => {
  for (const p of saved.phrases) assert.doesNotMatch(p.spoken, /[\d₸$€%°№]/, p.id);
});

test('для каждой фразы есть звук обоих голосов', () => {
  for (const v of VOICES) for (const p of PHRASES) {
    const f = path.join(SHORT, v.folder, `${p.id}.mp3`);
    assert.ok(fs.existsSync(f), `нет ${v.folder}/${p.id}.mp3`);
    const head = fs.readFileSync(f).subarray(0, 3);
    assert.ok(head.toString() === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0), `${f} — не MP3`);
  }
});

test('выбранные голоса взяты из уже созданного набора, а 288 прежних примеров сохранены', () => {
  for (const v of VOICES) assert.ok(fs.existsSync(path.join(ROOT, 'samples', 'tts', v.fromSet)), v.fromSet);
  const dirs = fs.readdirSync(path.join(ROOT, 'samples', 'tts')).filter(d => d.startsWith('piper-') && !d.endsWith('.json'));
  const count = dirs.reduce((n, d) => n + fs.readdirSync(path.join(ROOT, 'samples', 'tts', d)).filter(f => f.endsWith('.mp3')).length, 0);
  assert.equal(count, 288);
});

test('data.js для страницы соответствует phrases.json', () => {
  const js = fs.readFileSync(path.join(SHORT, 'data.js'), 'utf8');
  const data = JSON.parse(js.slice(js.indexOf('=') + 1).trim().replace(/;$/, ''));
  assert.deepEqual(data.phrases, saved.phrases);
  assert.deepEqual(data.voices.map(v => v.folder), VOICES.map(v => v.folder));
});

test('нет персональных данных в текстах', () => {
  for (const p of PHRASES) {
    assert.doesNotMatch(p.raw, /\+?\d[\d\s()-]{9,}\d/, `похоже на телефон: ${p.id}`);
    assert.doesNotMatch(p.raw, /@/, `e-mail: ${p.id}`);
  }
});
