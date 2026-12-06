// Генерация PNG-иконок и favicon.ico из SVG через Chromium (Playwright).
// Запуск: npm run icons
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = path.join(ROOT, 'icons');
const svg = name => fs.readFileSync(path.join(ICONS, name), 'utf8');

// [файл, размер, исходник, прозрачный фон]
const JOBS = [
  ['favicon-16.png', 16, 'icon.svg', true],
  ['favicon-32.png', 32, 'icon.svg', true],
  ['icon-192.png', 192, 'icon.svg', true],
  ['icon-512.png', 512, 'icon.svg', true],
  ['apple-touch-icon.png', 180, 'icon-square.svg', false],   // iOS: без прозрачности, углы скругляет сама система
  ['icon-maskable-192.png', 192, 'icon-square.svg', false],  // Android: система сама обрезает по форме
  ['icon-maskable-512.png', 512, 'icon-square.svg', false]
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, size, src, transparent] of JOBS) {
  await page.setViewportSize({ width: size, height: size });
  const dataUrl = 'data:image/svg+xml;base64,' + Buffer.from(svg(src)).toString('base64');
  await page.setContent(`<html><body style="margin:0;background:transparent"><img src="${dataUrl}" width="${size}" height="${size}" style="display:block"></body></html>`);
  await page.waitForFunction(() => document.images[0].complete);
  await page.screenshot({ path: path.join(ICONS, file), omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
  console.log('icons/' + file, size + '×' + size);
}
await browser.close();

// favicon.ico с PNG 16 и 32 внутри (формат ICO допускает PNG-кадры).
const frames = [16, 32].map(s => ({ s, data: fs.readFileSync(path.join(ICONS, `favicon-${s}.png`)) }));
const header = Buffer.alloc(6 + 16 * frames.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(frames.length, 4);
let offset = header.length;
frames.forEach((f, i) => {
  const e = 6 + i * 16;
  header.writeUInt8(f.s, e); header.writeUInt8(f.s, e + 1); header.writeUInt8(0, e + 2); header.writeUInt8(0, e + 3);
  header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(f.data.length, e + 8); header.writeUInt32LE(offset, e + 12);
  offset += f.data.length;
});
fs.writeFileSync(path.join(ROOT, 'favicon.ico'), Buffer.concat([header, ...frames.map(f => f.data)]));
console.log('favicon.ico 16+32');
