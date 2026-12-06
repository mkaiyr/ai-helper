// Переход с прежнего service worker (версия 2.0.0, до этапа B) на новый: старый кэш удаляется.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from '../../tools/serve.mjs';
import { currentVersion } from '../../tools/stamp-sw.mjs';

// Прежний sw.js (сокращённо, та же логика: кэш 'aliya-v2.0.0', skipWaiting, сеть-затем-кэш, кэширование всего подряд).
const OLD_SW = `
const CACHE = 'aliya-v2.0.0';
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', 'index.html'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});`;

test('пользователь со старой версией получает новую, старый кэш удаляется', async () => {
  let serveOld = true;
  const server = createServer({ override: p => (p === '/sw.js' && serveOld) ? { headers: { 'Content-Type': 'text/javascript' }, body: OLD_SW } : null });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://localhost:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliya-up-'));
  const ctx = await chromium.launchPersistentContext(dir, { headless: true });
  try {
    const page = ctx.pages()[0] || await ctx.newPage();
    await page.goto(base);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    assert.ok((await page.evaluate(() => caches.keys())).includes('aliya-v2.0.0'), 'старая версия установилась');

    serveOld = false; // на сервере выложена новая версия
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
      const sw = reg.installing || reg.waiting;
      if (sw && sw.state !== 'installed') await new Promise(r => sw.addEventListener('statechange', () => sw.state === 'installed' && r()));
    });
    // Новая версия ждёт закрытия старой. Закрываем все окна (как пользователь закрывает приложение) и открываем снова.
    await page.close();
    const page2 = await ctx.newPage();
    await page2.goto(base);
    let keys = [];
    for (let i = 0; i < 50; i++) {
      keys = await page2.evaluate(() => caches.keys());
      if (keys.length === 1 && !keys.includes('aliya-v2.0.0')) break;
      await page2.waitForTimeout(100);
    }
    assert.deepEqual(keys, ['aliya-shell-' + currentVersion()]);
    assert.equal(await page2.textContent('#talkLabel'), 'Говорить');
  } finally {
    await ctx.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
