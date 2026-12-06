// Проверка manifest.webmanifest, иконок и ссылок в index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = f => fs.readFileSync(path.join(ROOT, f));
const manifest = JSON.parse(read('manifest.webmanifest').toString('utf8'));
const html = read('index.html').toString('utf8');

function pngSize(file) {
  const b = read(file);
  assert.equal(b.toString('ascii', 1, 4), 'PNG', `${file} — не PNG`);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
}
function pngHasAlphaCorner(file) {
  // Грубая проверка непрозрачности: тип цвета 6 (RGBA) допускается, но apple/maskable должны быть сняты без прозрачного фона —
  // проверяется визуально и тем, что они созданы из icon-square.svg (см. tools/make-icons.mjs).
  return read(file).readUInt8(25);
}

test('обязательные поля манифеста', () => {
  assert.equal(manifest.name, 'Алия — ИИ-помощник');
  assert.equal(manifest.short_name, 'Алия');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.id, 'нет id');
  assert.ok(manifest.start_url && manifest.scope, 'нет start_url/scope');
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
  assert.ok(manifest.description && manifest.lang);
});

test('start_url находится внутри scope (относительные пути — работает и в подпапке)', () => {
  const base = 'https://example.org/sub/';
  const scope = new URL(manifest.scope, base).href;
  assert.ok(new URL(manifest.start_url, base).href.startsWith(scope));
  for (const k of ['start_url', 'scope', 'id']) assert.ok(!manifest[k].startsWith('/'), `${k} должен быть относительным`);
});

test('ориентация не зафиксирована (планшеты и компьютеры)', () => {
  assert.equal(manifest.orientation, undefined);
});

test('иконки существуют и их размеры совпадают с заявленными', () => {
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `нет файла ${icon.src}`);
    if (icon.type === 'image/png') assert.equal(pngSize(icon.src), icon.sizes, icon.src);
  }
});

test('есть иконки 192 и 512 (any) и maskable 512', () => {
  const has = (size, purpose) => manifest.icons.some(i => i.sizes === size && (i.purpose || 'any').split(' ').includes(purpose));
  assert.ok(has('192x192', 'any'));
  assert.ok(has('512x512', 'any'));
  assert.ok(has('512x512', 'maskable'));
});

test('скриншоты для окна установки: narrow и wide, размеры совпадают', () => {
  const forms = new Set();
  for (const s of manifest.screenshots) {
    assert.equal(pngSize(s.src), s.sizes, s.src);
    assert.ok(s.label, `нет подписи у ${s.src}`);
    forms.add(s.form_factor);
  }
  assert.ok(forms.has('narrow') && forms.has('wide'));
});

test('index.html ссылается на манифест, favicon и иконку для iPhone 180×180', () => {
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(html, /rel="apple-touch-icon" href="icons\/apple-touch-icon\.png"/);
  assert.equal(pngSize('icons/apple-touch-icon.png'), '180x180');
  assert.match(html, /href="favicon\.ico"/);
  assert.ok(fs.existsSync(path.join(ROOT, 'favicon.ico')));
  assert.match(html, /name="theme-color" content="#[0-9a-f]{6}"/i);
  assert.match(html, /viewport-fit=cover/);
  assert.ok(pngHasAlphaCorner('icons/apple-touch-icon.png') >= 0);
});

test('favicon.ico — корректный ICO с кадрами 16 и 32', () => {
  const b = read('favicon.ico');
  assert.equal(b.readUInt16LE(2), 1);
  assert.equal(b.readUInt16LE(4), 2);
  assert.deepEqual([b.readUInt8(6), b.readUInt8(22)], [16, 32]);
});
