// Статическая проверка service worker: список оболочки, версия, что не кэшируется.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readShell, computeVersion, currentVersion } from '../../tools/stamp-sw.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const shell = readShell(sw);

test('все файлы оболочки существуют', () => {
  for (const f of shell) {
    const file = f === './' ? 'index.html' : f;
    assert.ok(fs.existsSync(path.join(ROOT, file)), `нет файла ${f}`);
  }
});

test('в оболочке есть всё, что подключает index.html и манифест', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const local = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map(m => m[1]).filter(h => !h.startsWith('http'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  const needed = [...local, ...manifest.icons.map(i => i.src)];
  for (const n of needed) assert.ok(shell.includes(n), `${n} не входит в SHELL — без интернета не загрузится`);
});

test('в оболочке нет внешних адресов и серверных функций', () => {
  for (const f of shell) {
    assert.ok(!/^https?:/.test(f), `внешний адрес в кэше: ${f}`);
    assert.ok(!f.startsWith('api/'), `/api в кэше: ${f}`);
  }
});

test('VERSION в sw.js соответствует текущим файлам (npm run stamp)', () => {
  assert.equal(currentVersion(), computeVersion(), 'Файлы оболочки изменились, а версия нет — запустите npm run stamp');
});

test('кэш пишется только при установке и только для успешных ответов', () => {
  const puts = sw.match(/cache\.put\(/g) || [];
  assert.equal(puts.length, 1, 'cache.put должен вызываться только в install');
  assert.match(sw, /if \(!response\.ok \|\| response\.type === 'opaque'\)/);
});

test('другие домены и /api/ не перехватываются', () => {
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  assert.match(sw, /scope \+ 'api\/'/);
  assert.match(sw, /request\.method !== 'GET'/);
});

test('для стилей и скриптов без сети не подставляется HTML', () => {
  assert.match(sw, /status: 504/);
});
