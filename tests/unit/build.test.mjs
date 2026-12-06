// Сборка для Netlify (tools/build.mjs): в dist/ только файлы приложения и нет секретов.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, findSecrets } from '../../tools/build.mjs';
import { readShell } from '../../tools/stamp-sw.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = path.join(ROOT, 'dist');

test('findSecrets находит ключ Google и значения секретов', () => {
  assert.deepEqual(findSecrets('const k = "AIza' + 'x'.repeat(35) + '"'), ['Google API key']);
  assert.deepEqual(findSecrets('abc very-secret-value-123 def', { TOKEN_SECRET: 'very-secret-value-123' }), ['TOKEN_SECRET']);
  assert.deepEqual(findSecrets('ничего'), []);
});

test('dist: только приложение, без тестов, инструментов, функций, .env и примеров', () => {
  const n = build();
  assert.ok(n > 20);
  for (const banned of ['tests', 'tools', 'netlify', 'node_modules', 'samples', 'docs', 'lab', '.env', 'package.json', 'SECURITY.md']) {
    assert.ok(!fs.existsSync(path.join(DIST, banned)), banned);
  }
  // Все файлы оболочки service worker попали в сборку (иначе установка SW упадёт на сайте)
  for (const f of readShell(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'))) {
    assert.ok(fs.existsSync(path.join(DIST, f === './' ? 'index.html' : f)), f);
  }
  assert.match(fs.readFileSync(path.join(DIST, 'index.html'), 'utf8'), /<meta name="aliya-server" content="netlify">/);
  assert.ok(!fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').includes('aliya-server'), 'в исходнике метки нет: локально сервер не используется');
  for (const f of ['models/kk-raya.onnx', 'models/kk-iseke.onnx', 'vendor/ort/ort-wasm-simd-threaded.wasm', 'voices/clips.json', 'models/README.md', 'vendor/ort/LICENSE.md']) {
    assert.ok(fs.existsSync(path.join(DIST, f)), f);
  }
});

test('сборка останавливается, если в файлах приложения оказался секрет', () => {
  const old = process.env.TOKEN_SECRET;
  const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  // Ищем «секрет», который точно есть в app.js — сборка обязана отказаться
  process.env.TOKEN_SECRET = 'requireConsent();';
  try {
    assert.ok(appJs.includes(process.env.TOKEN_SECRET));
    assert.throws(() => build(), /секреты/);
    assert.ok(!fs.existsSync(DIST), 'неполная сборка удалена');
  } finally {
    if (old === undefined) delete process.env.TOKEN_SECRET; else process.env.TOKEN_SECRET = old;
    build();
  }
});

test('netlify.toml: публикуется dist, есть CSP, Permissions-Policy и функции', () => {
  const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  assert.match(toml, /publish = "dist"/);
  assert.match(toml, /directory = "netlify\/functions"/);
  assert.match(toml, /Content-Security-Policy = "default-src 'self'/);
  assert.match(toml, /frame-ancestors 'none'/);
  assert.match(toml, /Permissions-Policy = "camera=\(self\), microphone=\(self\), geolocation=\(self\)/);
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.ok(!/<script>/.test(html) && !/ on[a-z]+="/.test(html), 'нет встроенных скриптов (CSP без unsafe-inline)');
});

test('.gitignore закрывает .env и dist', () => {
  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gi, /^\.env$/m);
  assert.match(gi, /^dist\/$/m);
});
