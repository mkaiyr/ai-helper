// Этап H1: страница сравнения голосов и тестовая страница голосов устройства — в Chromium.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../../tools/serve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { phrases } = JSON.parse(fs.readFileSync(path.join(ROOT, 'samples/tts/phrases.json'), 'utf8'));
let browser, server, base;

before(async () => {
  browser = await chromium.launch();
  server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}/`;
});
after(async () => { await browser.close(); server.close(); });

test('compare.html открывается двойным щелчком (file://), все примеры на месте и воспроизводимы', async () => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(ROOT, 'samples/tts/compare.html')).href);
  const voices = await page.evaluate(() => window.TTS_DATA.voices.length);
  assert.equal(await page.locator('section.phrase').count(), phrases.length);
  assert.equal(await page.locator('audio').count(), phrases.length * voices);
  // Аудиофайл реально декодируется браузером
  const duration = await page.evaluate(() => new Promise((res, rej) => {
    const a = document.querySelector('audio'); a.preload = 'metadata';
    a.onloadedmetadata = () => res(a.duration); a.onerror = () => rej(new Error('audio error')); a.load();
  }));
  assert.ok(duration > 0.3, `длительность ${duration}`);
  // Оценка, слепой режим и выгрузка
  await page.locator('.score label').first().click();
  await page.selectOption('#hideNames', 'hide');
  assert.match(await page.locator('section.phrase td').first().textContent(), /^Голос A$/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportBtn')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  assert.match(csv, /понятность/);
  assert.equal(csv.trim().split(/\r?\n/).length, 2, 'одна оценка — одна строка');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('voice-lab.html работает и честно сообщает, есть ли казахский голос', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + 'lab/voice-lab.html');
  await page.waitForTimeout(1800);
  const verdict = await page.textContent('#verdict');
  assert.match(verdict, /Казахский голос есть|Казахского голоса \(kk-KZ\) нет|не поддерживает/);
  assert.match(await page.inputValue('#report'), /Казахские:/);
  assert.equal(await page.locator('#phraseSel option').count(), phrases.length);
  assert.deepEqual(errors, []);
  await page.close();
});

test('short/index.html (сравнение двух голосов) работает без сервера: звук, выбор, сохранение, итог, CSV', async () => {
  const short = JSON.parse(fs.readFileSync(path.join(ROOT, 'samples/tts/short/phrases.json'), 'utf8'));
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const url = pathToFileURL(path.join(ROOT, 'samples/tts/short/index.html')).href;
  await page.goto(url);
  const n = short.phrases.length;
  assert.equal(await page.locator('section[data-id]').count(), n);
  assert.equal(await page.locator('button[data-play]').count(), n * 2);

  // Каждая кнопка ведёт на существующий файл, который браузер декодирует
  const durations = await page.evaluate(async () => {
    const out = [];
    for (const p of window.SHORT_DATA.phrases) for (const v of window.SHORT_DATA.voices) {
      out.push(await new Promise(res => {
        const a = new Audio(`${v.folder}/${p.id}.mp3`);
        a.onloadedmetadata = () => res(a.duration); a.onerror = () => res(-1);
      }));
    }
    return out;
  });
  assert.equal(durations.length, n * 2);
  assert.ok(durations.every(d => d > 0.5), `длительности: ${durations}`);

  // Нажатие «▶ A» включает воспроизведение и отмечает кнопку
  const first = page.locator('section[data-id] button[data-play="A"]').first();
  await first.click();
  assert.equal(await first.getAttribute('aria-pressed'), 'true');
  await first.click();
  assert.equal(await first.getAttribute('aria-pressed'), 'false', 'повторное нажатие останавливает');

  // Выбор в первых двух фразах, ошибка, комментарий, общий выбор
  const cards = page.locator('section[data-id]');
  await cards.nth(0).locator('input[value="A"]').check();
  await cards.nth(1).locator('input[value="same"]').check();
  await cards.nth(1).locator('input[data-err="B"]').check();
  await cards.nth(1).locator('input[data-comment]').fill('сан қате');
  await page.locator('#overall input[value="1"]').check();
  assert.match(await page.textContent('#progress'), /2 из 14|2 из \d+/);

  // Ответы переживают перезагрузку
  await page.reload();
  assert.ok(await page.locator('section[data-id]').nth(0).locator('input[value="A"]').isChecked());
  assert.equal(await page.locator('section[data-id]').nth(1).locator('input[data-comment]').inputValue(), 'сан қате');

  // Итог называет оба голоса
  await page.click('#resultBtn');
  const result = await page.textContent('#result');
  for (const v of short.voices) assert.ok(result.includes(v.label), `в итоге нет ${v.label}`);
  assert.match(result, /Без ответа\s*12/);

  // CSV: заголовок + строка на фразу + общий итог, реальные имена голосов
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csvBtn')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, '');
  const lines = csv.trim().split(/\r?\n/);
  assert.equal(lines.length, n + 2);
  assert.match(lines[2], /"same";"одинаково";"";"да";"сан қате"/);
  assert.match(lines[n + 1], /"итог";"общий выбор".*Iseke/);

  // Доступность: у каждого поля есть подпись, кнопки не меньше 64 px
  const unlabeled = await page.evaluate(() => [...document.querySelectorAll('input[type=text], textarea')]
    .filter(el => !document.querySelector(`label[for="${el.id}"]`)).length);
  assert.equal(unlabeled, 0);
  const small = await page.evaluate(() => [...document.querySelectorAll('button')]
    .filter(b => { const r = b.getBoundingClientRect(); return r.height < 64 || r.width < 64; }).length);
  assert.equal(small, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('stt-lab.html (этап I): фразы на обоих языках, метрики и CSV, все поля подписаны', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + 'lab/stt-lab.html');
  assert.ok(await page.locator('#phrase option').count() >= 20);
  await page.selectOption('#lang', 'ru');
  assert.ok(await page.locator('#phrase option').count() >= 10);
  await page.selectOption('#lang', 'kk');
  await page.evaluate(() => { window.__addRow('Gemini', 'Сағат неше', 900); window.__addRow('Web Speech', 'сагат неше', 700); });
  await page.click('#csvBtn');
  const csv = await page.inputValue('#csv');
  assert.equal(csv.trim().split('\n').length, 3);
  assert.match(await page.textContent('#summary'), /Web Speech: фраз 1, средний WER 0\.500/);
  const unlabeled = await page.evaluate(() => [...document.querySelectorAll('input, select, textarea')]
    .filter(el => !document.querySelector(`label[for="${el.id}"]`)).length);
  assert.equal(unlabeled, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
