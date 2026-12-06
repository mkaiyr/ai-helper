// Сборка для публикации: копирует в dist/ только файлы приложения (без тестов, инструментов, документов,
// примеров H1 и node_modules) и проверяет, что в dist/ нет секретов. Запускается Netlify (netlify.toml)
// или вручную: node tools/build.mjs. Публикацию эта команда НЕ выполняет.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

export const FILES = [
  'index.html', 'styles.css', 'app.js', 'i18n.js', 'voice.js', 'sw.js', 'manifest.webmanifest', 'favicon.ico',
  'lib/prompts.js', 'lib/clip-key.js', 'lib/normalize-kk.mjs', 'lib/normalize-ru.mjs', 'lib/g2p-kk.mjs', 'lib/piper-worker.mjs'
];
export const DIRS = ['icons', 'vendor', 'models', 'voices'];

// Похоже на ключ Google API или на секрет из окружения
export function findSecrets(text, env = process.env) {
  const hits = [];
  if (/AIza[0-9A-Za-z_-]{35}/.test(text)) hits.push('Google API key');
  for (const name of ['GEMINI_API_KEY', 'TOKEN_SECRET']) {
    const v = env[name];
    if (v && v.length >= 8 && text.includes(v)) hits.push(name);
  }
  return hits;
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

export function build() {
  fs.rmSync(DIST, { recursive: true, force: true });
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(DIST, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(DIST, f));
  }
  for (const d of DIRS) copyDir(path.join(ROOT, d), path.join(DIST, d));
  // Метка «есть сервер Алии»: только в сборке для Netlify приложение пользуется /api/ (общий ключ).
  const indexFile = path.join(DIST, 'index.html');
  const html = fs.readFileSync(indexFile, 'utf8');
  if (!html.includes('<meta name="theme-color"')) throw new Error('index.html: не найдено место для метки сервера');
  fs.writeFileSync(indexFile, html.replace('<meta name="theme-color"', '<meta name="aliya-server" content="netlify">\n  <meta name="theme-color"'));
  const problems = [];
  for (const file of walk(DIST)) {
    if (/\.(onnx|wasm|mp3|png|ico)$/.test(file)) continue;
    const hits = findSecrets(fs.readFileSync(file, 'utf8'));
    if (hits.length) problems.push(`${path.relative(DIST, file)}: ${hits.join(', ')}`);
  }
  if (problems.length) {
    fs.rmSync(DIST, { recursive: true, force: true });
    throw new Error('В сборке найдены секреты, сборка остановлена:\n' + problems.join('\n'));
  }
  return walk(DIST).length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('dist: файлов', build());
}
