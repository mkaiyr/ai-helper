// Этап H1: набор тестовых фраз, полнота аудиопримеров, защита скриптов облачных сервисов.
// Качество произношения здесь НЕ проверяется — только носитель языка на слух.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'samples', 'tts');
const { phrases } = JSON.parse(fs.readFileSync(path.join(OUT, 'phrases.json'), 'utf8'));
const kk = phrases.filter(p => p.lang === 'kk');

test('идентификаторы фраз уникальны', () => {
  assert.equal(new Set(phrases.map(p => p.id)).size, phrases.length);
});

test('все особые казахские буквы встречаются в тестах', () => {
  const all = kk.map(p => p.text.toLowerCase()).join(' ');
  for (const ch of 'әғқңөұүһі') assert.ok(all.includes(ch), `нет буквы ${ch}`);
});

test('есть адреса, суммы в тенге, время, даты, сокращения, длинные фразы, вопросы, смешанная речь', () => {
  const groups = new Set(kk.map(p => p.group));
  for (const g of ['Деньги', 'Время и дата', 'Адрес', 'Сокращения', 'Срок годности', 'Длинное', 'Вопросы', 'Смешанная речь', 'Погода']) {
    assert.ok(groups.has(g), `нет группы «${g}»`);
  }
  assert.ok(kk.some(p => /₸/.test(p.text)) && kk.some(p => /теңге/.test(p.text)));
  assert.ok(kk.some(p => p.text.length > 180), 'нет длинного предложения');
});

test('у каждой фразы с цифрами есть вариант «словами»', () => {
  for (const p of kk.filter(p => p.id.endsWith('r'))) {
    assert.ok(phrases.some(q => q.id === p.id.slice(0, -1) + 'n'), `нет пары для ${p.id}`);
  }
});

test('нет персональных данных: телефонов, e-mail, ИИН, номеров карт', () => {
  for (const p of phrases) {
    assert.doesNotMatch(p.text, /\+?\d[\d\s()-]{9,}\d/, `похоже на телефон/номер: ${p.id}`);
    assert.doesNotMatch(p.text, /@/, `e-mail: ${p.id}`);
    assert.doesNotMatch(p.text, /\b\d{12}\b/, `похоже на ИИН: ${p.id}`);
  }
});

test('у каждого голоса в data.js есть все фразы, файлы существуют', async () => {
  const src = fs.readFileSync(path.join(OUT, 'data.js'), 'utf8');
  const data = JSON.parse(src.slice(src.indexOf('{'), src.lastIndexOf('}') + 1));
  assert.ok(data.voices.length >= 1);
  for (const v of data.voices) {
    assert.equal(v.have.length, phrases.length, `${v.folder}: не все фразы`);
    for (const id of v.have) {
      const f = path.join(OUT, v.folder, id + '.mp3');
      assert.ok(fs.statSync(f).size > 1000, `пустой файл ${f}`);
    }
  }
});

test('замеры скорости Piper сохранены', () => {
  const m = JSON.parse(fs.readFileSync(path.join(OUT, 'piper-metrics.json'), 'utf8'));
  assert.ok(m.voices.length >= 1);
  for (const v of m.voices) assert.ok(v.real_time_factor > 0 && v.audio_seconds > 0);
});

const run = (script, args = []) => spawnSync(process.execPath, [path.join(ROOT, 'tools/tts', script), ...args], {
  cwd: ROOT, encoding: 'utf8', env: { ...process.env, AZURE_SPEECH_KEY: 'test', AZURE_SPEECH_REGION: 'test', YANDEX_API_KEY: 'test' }
});

test('Azure: без подтверждения бесплатного аккаунта скрипт ничего не отправляет', () => {
  const r = run('azure-samples.mjs');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /БЕСПЛАТНОМ аккаунте Azure/);
});

test('Yandex: без подтверждения гранта скрипт ничего не отправляет', () => {
  const r = run('yandex-samples.mjs');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /грант/);
});

test('расчёт (--dry-run) укладывается в бесплатные лимиты', () => {
  const az = run('azure-samples.mjs', ['--dry-run']);
  assert.equal(az.status, 0);
  const pct = parseFloat(az.stdout.match(/Это ([\d.]+)%/)[1]);
  assert.ok(pct < 10, `Azure: ${pct}% месячного объёма`);
  const ya = run('yandex-samples.mjs', ['--dry-run']);
  assert.equal(ya.status, 0);
  assert.ok(parseFloat(ya.stdout.match(/\$([\d.]+)/)[1]) < 1);
});

test('ключи не хранятся в файлах проекта (кроме .env, который не попадает в Git)', () => {
  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gi, /^\.env$/m);
  const ex = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.doesNotMatch(ex, /(KEY)=\S+/);
});
