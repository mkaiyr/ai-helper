// Проверки PWA в настоящем Chromium (Playwright, без окна).
// Это браузер на компьютере разработчика — не телефон. Реальные устройства проверяются на этапе K.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../../tools/serve.mjs';
import { readShell, currentVersion } from '../../tools/stamp-sw.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SW_SRC = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const SHELL = readShell(SW_SRC);
const VERSION = currentVersion();

// Сервер с подменами для тестов: /api/ping и «новая версия» sw.js.
const state = { nextSw: null };
const server = createServer({
  override: p => {
    if (p === '/api/ping') return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: Date.now() }) };
    if (p === '/sw.js' && state.nextSw) return { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }, body: state.nextSw };
    return null;
  }
});
let base, ctx, page, userDir;
const problems = [];
let expectNetworkErrors = false; // в офлайн-тестах ошибки сети вызываются намеренно

before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}/`;
  // Постоянный профиль: в режиме инкогнито Chrome не считает сайт устанавливаемым.
  userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliya-pw-'));
  ctx = await chromium.launchPersistentContext(userDir, { headless: true, viewport: { width: 412, height: 915 } });
  page = ctx.pages()[0] || await ctx.newPage();
  // Согласие на облачную обработку уже дано (сценарий согласия проверяет fhi.test.mjs)
  await ctx.addInitScript(() => { const c = JSON.parse(localStorage.getItem("aliya_v2") || "{}"); if (!c.consent) localStorage.setItem("aliya_v2", JSON.stringify({ ...c, consent: true })); });
  page.on('pageerror', e => problems.push('JS: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (expectNetworkErrors && /Failed to load resource/.test(m.text())) return;
    problems.push('console: ' + m.text());
  });
  page.on('response', r => {
    if (r.status() < 400 || !r.url().startsWith(base)) return;
    if (expectNetworkErrors && r.status() === 504) return;
    problems.push(`HTTP ${r.status()} ${r.url()}`);
  });
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
});

after(async () => {
  await ctx?.close();
  server.close();
  fs.rmSync(userDir, { recursive: true, force: true });
});

const cacheState = () => page.evaluate(async () => {
  const out = {};
  for (const key of await caches.keys()) {
    const c = await caches.open(key);
    out[key] = (await c.keys()).map(r => r.url);
  }
  return out;
});

test('Chrome считает приложение устанавливаемым (ошибок установки нет)', async () => {
  const cdp = await ctx.newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors.map(e => e.errorId), []);
  const m = await cdp.send('Page.getAppManifest');
  assert.deepEqual(m.errors, [], 'ошибки разбора манифеста: ' + JSON.stringify(m.errors));
});

test('service worker зарегистрирован и управляет страницей после перезагрузки', async () => {
  await page.reload();
  const info = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return { controlled: !!navigator.serviceWorker.controller, scope: reg.scope, updateViaCache: reg.updateViaCache };
  });
  assert.equal(info.controlled, true);
  assert.equal(info.scope, base);
  assert.equal(info.updateViaCache, 'none');
});

test('в кэше ровно файлы оболочки текущей версии', async () => {
  const caches = await cacheState();
  assert.deepEqual(Object.keys(caches), ['aliya-shell-' + VERSION]);
  const urls = caches['aliya-shell-' + VERSION].sort();
  const expected = SHELL.map(p => new URL(p, base).href).sort();
  assert.deepEqual(urls, expected);
});

test('внешние запросы (погода) и /api/ не попадают в кэш', async () => {
  await page.route('https://geocoding-api.open-meteo.com/**', r => r.fulfill({ json: { results: [{ latitude: 43.2, longitude: 76.9, name: 'Алматы' }] } }));
  await page.route('https://api.open-meteo.com/**', r => r.fulfill({ json: { current: { temperature_2m: 1, apparent_temperature: 0, weather_code: 0, wind_speed_10m: 1 }, daily: { temperature_2m_min: [0], temperature_2m_max: [2], precipitation_probability_max: [0] } } }));
  await page.click('#settings summary');
  await page.fill('#city', 'Алматы');
  await page.dispatchEvent('#city', 'change');
  await page.click('[data-intent="weather"]');
  await page.waitForFunction(() => document.getElementById('answer').textContent.includes('Алматы'));
  const api = await page.evaluate(async () => (await fetch('api/ping')).ok);
  assert.equal(api, true);
  const all = Object.values(await cacheState()).flat();
  assert.ok(!all.some(u => u.includes('open-meteo')), 'погода попала в кэш');
  assert.ok(!all.some(u => u.includes('/api/')), '/api попал в кэш');
});

test('без интернета приложение открывается и локальные функции работают', async () => {
  await ctx.setOffline(true);
  try {
    await page.reload();
    assert.equal(await page.textContent('#talkLabel'), 'Говорить');
    const css = await page.evaluate(() => getComputedStyle(document.getElementById('talkBtn')).borderRadius);
    assert.equal(css, '32px', 'стили не загрузились без сети');
    await page.click('[data-intent="time"]');
    await page.waitForFunction(() => document.getElementById('answer').textContent.startsWith('Сейчас'));
    // Иконки и манифест доступны без сети
    for (const f of ['manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png', 'favicon.ico']) {
      const ok = await page.evaluate(async u => (await fetch(u)).ok, f);
      assert.equal(ok, true, f + ' недоступен без сети');
    }
  } finally {
    await ctx.setOffline(false);
  }
});

test('без интернета: файлы вне оболочки — честная ошибка, а не HTML; /api не отдаётся из кэша', async () => {
  await ctx.setOffline(true);
  expectNetworkErrors = true;
  try {
    const r = await page.evaluate(async () => {
      const res = await fetch('docs/PLAN.md');
      return { status: res.status, type: res.headers.get('content-type') };
    });
    assert.equal(r.status, 504);
    assert.ok(!String(r.type).includes('html'));
    const api = await page.evaluate(async () => { try { await fetch('api/ping'); return 'ok'; } catch { return 'network-error'; } });
    assert.equal(api, 'network-error');
    // Переход на несуществующий адрес без сети — оболочка, а не ошибка браузера
    await page.goto(base + 'neizvestno');
    assert.equal(await page.textContent('#talkLabel'), 'Говорить');
    await page.goto(base);
  } finally {
    await ctx.setOffline(false);
    expectNetworkErrors = false;
  }
});

test('обновление: новая версия ждёт, затем включается и удаляет старый кэш', async () => {
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  state.nextSw = SW_SRC.replace(/const VERSION = '[^']*';/, "const VERSION = 'test-next';");
  try {
    const waiting = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
      const sw = reg.installing || reg.waiting;
      if (sw && sw.state !== 'installed') await new Promise(r => sw.addEventListener('statechange', () => sw.state === 'installed' && r()));
      return !!reg.waiting;
    });
    assert.equal(waiting, true, 'новая версия должна ждать, а не включаться посреди работы');
    let keys = Object.keys(await cacheState()).sort();
    assert.deepEqual(keys, ['aliya-shell-' + VERSION, 'aliya-shell-test-next'].sort(), 'пока новая версия ждёт, старый кэш на месте');

    const active = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const changed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      await changed;
      const ch = new MessageChannel();
      const v = new Promise(r => { ch.port1.onmessage = e => r(e.data.version); });
      navigator.serviceWorker.controller.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
      return v;
    });
    assert.equal(active, 'test-next');
    // controllerchange наступает в момент активации, а очистка кэша идёт сразу после — ждём её.
    for (let i = 0; i < 50 && Object.keys(await cacheState()).length > 1; i++) await page.waitForTimeout(100);
    keys = Object.keys(await cacheState());
    assert.deepEqual(keys, ['aliya-shell-test-next'], 'старый кэш должен удалиться');
  } finally {
    state.nextSw = null;
  }
});

test('обновление не удаляет кэш казахского голоса aliya-media и отдаёт файлы из него', async () => {
  await page.evaluate(async () => {
    const c = await caches.open('aliya-media');
    await c.put(new URL('models/kk-test.onnx', location.href).href, new Response('model-bytes'));
  });
  state.nextSw = SW_SRC.replace(/const VERSION = '[^']*';/, "const VERSION = 'test-next2';");
  try {
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
      const sw = reg.installing || reg.waiting;
      if (sw && sw.state !== 'installed') await new Promise(r => sw.addEventListener('statechange', () => sw.state === 'installed' && r()));
      const changed = new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      await changed;
    });
    for (let i = 0; i < 50 && Object.keys(await cacheState()).length > 2; i++) await page.waitForTimeout(100);
    assert.deepEqual(Object.keys(await cacheState()).sort(), ['aliya-media', 'aliya-shell-test-next2']);
    // Файл, которого нет на сервере, отдаётся service worker из aliya-media (работает без сети)
    assert.equal(await page.evaluate(async () => (await fetch('models/kk-test.onnx')).text()), 'model-bytes');
  } finally {
    state.nextSw = null;
    await page.evaluate(() => caches.delete('aliya-media'));
  }
});

test('нет ошибок JavaScript и ответов 4xx/5xx при работе', () => {
  // /neizvestno запрашивался намеренно без сети — он не попадает сюда, т.к. ответ дал service worker.
  assert.deepEqual(problems, []);
});
