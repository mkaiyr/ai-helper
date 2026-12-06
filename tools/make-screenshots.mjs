// Скриншоты для окна установки (manifest.screenshots): телефон и компьютер.
// Запуск: npm run screenshots
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from './serve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

const server = createServer();
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const shots = [
  { file: 'phone-ru.png', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { file: 'desktop-ru.png', viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }
];
for (const s of shots) {
  const ctx = await browser.newContext({ ...s, file: undefined, serviceWorkers: 'block', locale: 'ru-RU' });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, s.file) });
  console.log('screenshots/' + s.file);
  await ctx.close();
}
await browser.close();
server.close();
