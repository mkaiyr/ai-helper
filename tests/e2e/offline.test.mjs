// Этап E: офлайн-работа и обновления — 7 сценариев из задачи, в Chromium (Playwright).
// Это браузер на компьютере, а не телефон: потеря сети имитируется (context.setOffline),
// «новая версия» — подменённый sw.js с другим номером версии.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../../tools/serve.mjs';
import { currentVersion } from '../../tools/stamp-sw.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SW_SRC = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const VERSION = currentVersion();
const state = { nextSw: null };
const server = createServer({
  override: p => (p === '/sw.js' && state.nextSw)
    ? { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }, body: state.nextSw } : null
});
let base, ctx, userDir;

const SPEECH_PROBE = () => {
  window.__spoken = [];
  window.__marker = Math.random(); // меняется только при перезагрузке страницы
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      speaking: false, pending: false, getVoices: () => [], addEventListener() {}, removeEventListener() {},
      speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); }, cancel() {}
    }
  });
};

before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}/`;
  userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliya-off-'));
  ctx = await chromium.launchPersistentContext(userDir, {
    headless: true, viewport: { width: 412, height: 915 },
    permissions: ['geolocation'], geolocation: { latitude: 43.238949, longitude: 76.889709, accuracy: 25 },
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  });
  await ctx.addInitScript(SPEECH_PROBE);
});
after(async () => {
  await ctx?.close();
  server.close();
  fs.rmSync(userDir, { recursive: true, force: true });
});

async function newPage() {
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  return page;
}
const closeAll = async () => { for (const p of ctx.pages()) await p.close(); };
const ask = async (page, text) => { await page.fill('#askInput', text); await page.press('#askInput', 'Enter'); };
const answerMatches = (page, re, timeout = 5000) =>
  page.waitForFunction(r => new RegExp(r).test(document.getElementById('answer').textContent), re.source, { timeout });
const spokenCount = (page, re) => page.evaluate(r => window.__spoken.filter(t => new RegExp(r).test(t)).length, re.source);
const cacheKeys = page => page.evaluate(() => caches.keys());
const swVersion = page => page.evaluate(() => new Promise(res => {
  const ch = new MessageChannel();
  ch.port1.onmessage = e => res(e.data.version);
  navigator.serviceWorker.controller.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
}));

test('1. первый запуск с интернетом: оболочка в кэше, нет сообщений о сети и обновлении', async () => {
  const page = await newPage();
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  assert.deepEqual(await cacheKeys(page), ['aliya-shell-' + VERSION]);
  assert.equal(await page.isVisible('#net'), false);
  assert.equal(await page.isVisible('#updateCard'), false, 'первая установка — не «обновление»');
  // Сохраним настройки — их не должно сбросить ни офлайн, ни обновление
  await page.evaluate(() => {
    const c = JSON.parse(localStorage.getItem('aliya_v2') || '{}');
    localStorage.setItem('aliya_v2', JSON.stringify({ consent: true, ...c, lang: 'ru', rate: 1.15, sosPhone: '+77000000000', key: 'test-key-not-real' }));
  });
  assert.deepEqual(page.errors, []);
  await closeAll();
});

test('2. повторный запуск без интернета: приложение открывается, сообщает об этом, локальное работает, сетевое честно отказывает', async () => {
  await ctx.setOffline(true);
  try {
    const page = await newPage();
    await page.goto(base);
    assert.equal(await page.textContent('#talkLabel'), 'Говорить');
    assert.equal(await page.isVisible('#net'), true, 'видно «Нет интернета»');
    await page.click('#talkLabel', { trial: true });
    await page.keyboard.press('Shift'); // первое касание разблокирует звук → голосовое сообщение
    await page.waitForFunction(() => window.__spoken.some(t => t.startsWith('Нет интернета')));
    // Локальные функции
    await page.click('[data-intent="time"]');
    await answerMatches(page, /^Сейчас \d\d:\d\d/);
    await ask(page, 'заряд батареи');
    await answerMatches(page, /Заряд|недоступ/i);
    // Сетевые — понятный отказ, без зависания и без выдуманного результата
    const t0 = Date.now();
    await page.click('[data-intent="weather"]');
    await answerMatches(page, /нужен интернет, а сейчас его нет/);
    assert.ok(Date.now() - t0 < 3000, 'ответ сразу, а не после долгого ожидания');
    await ask(page, 'расскажи анекдот');
    await answerMatches(page, /нужен интернет/);
    await page.click('[data-intent="scene"]');
    await answerMatches(page, /нужен интернет/);
    assert.equal(await page.isVisible('#camPanel'), false, 'без сети камеру зря не включаем');
    // «Где я» — координаты без адреса; цвет — без ИИ
    await page.click('[data-intent="where"]');
    await answerMatches(page, /адрес определить нельзя. Ваши координаты: 43\.23895, 76\.88971/);
    await page.click('[data-intent="color"]');
    await answerMatches(page, /Интернета нет, определяю цвет без ИИ\. В центре кадра/, 8000);
    assert.equal(await page.getAttribute('#answerPanel', 'aria-busy'), 'false');
    assert.deepEqual(page.errors, []);
  } finally {
    await ctx.setOffline(false);
    await closeAll();
  }
});

test('3–4. потеря и возвращение интернета во время работы: по одному сообщению, сетевое снова доступно', async () => {
  const page = await newPage();
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.click('[data-intent="time"]');
  await answerMatches(page, /^Сейчас/);

  await ctx.setOffline(true);
  await page.evaluate(() => { window.dispatchEvent(new Event('offline')); }); // «мигание» — второе событие не даёт второго сообщения
  await page.waitForFunction(() => window.__spoken.some(t => t.startsWith('Нет интернета')), null, { timeout: 5000 });
  assert.equal(await page.isVisible('#net'), true);
  await page.click('[data-intent="weather"]');
  await answerMatches(page, /нужен интернет/);

  await ctx.setOffline(false);
  await page.waitForFunction(() => window.__spoken.includes('Интернет снова есть.'), null, { timeout: 5000 });
  assert.equal(await page.isVisible('#net'), false);
  assert.equal(await spokenCount(page, /^Нет интернета/), 1, 'одно сообщение на одну потерю сети');
  assert.equal(await spokenCount(page, /^Интернет снова есть/), 1);
  // Сеть вернулась — сетевая функция работает (погода подменена, наружу запрос не уходит)
  await page.route('https://api.open-meteo.com/**', r => r.fulfill({ json: {
    current: { temperature_2m: 5, apparent_temperature: 2, weather_code: 0, wind_speed_10m: 3 },
    daily: { temperature_2m_min: [0], temperature_2m_max: [7], precipitation_probability_max: [0] } } }));
  await page.click('[data-intent="weather"]');
  await answerMatches(page, /5 градусов/);
  assert.deepEqual(page.errors, []);
  await closeAll();
});

test('5. новая версия: сообщение голосом и кнопкой, без перезагрузки посреди работы; по кнопке — обновление, настройки целы, старый кэш удалён', async () => {
  const page = await newPage();
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const marker = await page.evaluate(() => window.__marker);
  state.nextSw = SW_SRC.replace(/const VERSION = '[^']*';/, "const VERSION = 'test-v2';");
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.waitForFunction(() => !document.getElementById('updateCard').hidden, null, { timeout: 10000 });
  await page.waitForFunction(() => window.__spoken.some(t => /Доступна новая версия/.test(t)));
  assert.equal(await page.evaluate(() => window.__marker), marker, 'страница не перезагрузилась сама');
  assert.equal(await swVersion(page), VERSION, 'пока пользователь не решил, работает прежняя версия');
  // Работа продолжается
  await page.click('[data-intent="time"]');
  await answerMatches(page, /^Сейчас/);
  // Обновить по кнопке
  await Promise.all([page.waitForEvent('load'), page.click('#updateNowBtn')]);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  assert.notEqual(await page.evaluate(() => window.__marker), marker, 'перезагрузка — только по решению пользователя');
  assert.equal(await swVersion(page), 'test-v2');
  for (let i = 0; i < 50 && (await cacheKeys(page)).length > 1; i++) await page.waitForTimeout(100);
  assert.deepEqual(await cacheKeys(page), ['aliya-shell-test-v2']);
  const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem('aliya_v2')));
  assert.equal(cfg.rate, 1.15); assert.equal(cfg.sosPhone, '+77000000000'); assert.equal(cfg.key, 'test-key-not-real');
  assert.equal(await page.isVisible('#updateCard'), false);
  assert.deepEqual(page.errors, []);
  await closeAll();
});

test('5б. голосовая команда «обнови приложение» и кнопка «Позже»', async () => {
  const page = await newPage();
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  state.nextSw = SW_SRC.replace(/const VERSION = '[^']*';/, "const VERSION = 'test-v3';");
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.waitForFunction(() => !document.getElementById('updateCard').hidden, null, { timeout: 10000 });
  await page.click('#updateLaterBtn');
  assert.equal(await page.isVisible('#updateCard'), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'talkBtn');
  await ask(page, 'статус');
  await answerMatches(page, /Доступна новая версия/);
  await Promise.all([page.waitForEvent('load', { timeout: 10000 }), ask(page, 'обнови приложение')]);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  assert.equal(await swVersion(page), 'test-v3');
  await closeAll();
});

test('6. несколько вкладок: обновление в одной не перезагружает другую — там предложение перезапуска', async () => {
  const a = await newPage();
  await a.goto(base);
  await a.evaluate(() => navigator.serviceWorker.ready);
  const b = await newPage();
  await b.goto(base);
  await b.evaluate(() => navigator.serviceWorker.ready);
  const markerB = await b.evaluate(() => window.__marker);
  state.nextSw = SW_SRC.replace(/const VERSION = '[^']*';/, "const VERSION = 'test-v4';");
  await a.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  for (const p of [a, b]) await p.waitForFunction(() => !document.getElementById('updateCard').hidden, null, { timeout: 10000 });
  await Promise.all([a.waitForEvent('load'), a.click('#updateNowBtn')]);
  await a.waitForFunction(() => navigator.serviceWorker.controller);
  assert.equal(await swVersion(a), 'test-v4');
  // Вкладка B: не перезагружена, знает о новой версии и предлагает перезапуск
  await b.waitForFunction(() => document.getElementById('updateCard').dataset.mode === 'elsewhere', null, { timeout: 5000 });
  assert.equal(await b.evaluate(() => window.__marker), markerB, 'вторая вкладка не перезагрузилась посреди работы');
  assert.match(await b.textContent('#updateText'), /установлена в другом окне/);
  await b.click('[data-intent="time"]');
  await answerMatches(b, /^Сейчас/); // продолжает работать
  await Promise.all([b.waitForEvent('load'), b.click('#updateNowBtn')]); // «Перезапустить»
  assert.equal(await swVersion(b), 'test-v4');
  await closeAll();
});

test('7. после обновления: Chrome считает приложение устанавливаемым, запуск без интернета — новая версия', async () => {
  const page = await newPage();
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await ctx.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors, []);
  await ctx.setOffline(true);
  try {
    await page.reload();
    assert.equal(await page.textContent('#talkLabel'), 'Говорить');
    assert.equal(await swVersion(page), 'test-v4');
    assert.deepEqual(await cacheKeys(page), ['aliya-shell-test-v4']);
  } finally {
    await ctx.setOffline(false);
    state.nextSw = null;
    await closeAll();
  }
});

test('кэш не содержит ответов API, координат и других данных — только файлы оболочки', async () => {
  const page = await newPage();
  await page.goto(base);
  const urls = await page.evaluate(async () => {
    const out = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url);
    return out;
  });
  const origin = new URL(base).origin;
  assert.ok(urls.length > 0);
  for (const u of urls) {
    assert.ok(u.startsWith(origin), `чужой адрес в кэше: ${u}`);
    assert.doesNotMatch(u, /api|nominatim|open-meteo|googleapis|\?/, u);
  }
  await closeAll();
});
