// Обновляет VERSION в sw.js: версия из package.json + хэш всех файлов оболочки (SHELL).
// Если файлы оболочки изменились, меняется версия, и установленные приложения получают обновление.
// Запуск: npm run stamp        Проверка без записи: node tools/stamp-sw.mjs --check
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SW = path.join(ROOT, 'sw.js');

export function readShell(swSource) {
  const m = swSource.match(/const SHELL = \[([\s\S]*?)\];/);
  if (!m) throw new Error('В sw.js не найден список SHELL');
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

export function computeVersion() {
  const src = fs.readFileSync(SW, 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const hash = crypto.createHash('sha256');
  for (const entry of readShell(src)) {
    const file = entry === './' ? 'index.html' : entry;
    hash.update(entry + '\0');
    hash.update(fs.readFileSync(path.join(ROOT, file)));
  }
  // Логика самого sw.js тоже входит в версию (без строки VERSION).
  hash.update(src.replace(/const VERSION = '[^']*';/, ''));
  return `${pkg.version}-${hash.digest('hex').slice(0, 8)}`;
}

export function currentVersion() {
  const m = fs.readFileSync(SW, 'utf8').match(/const VERSION = '([^']*)';/);
  return m ? m[1] : null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const next = computeVersion();
  const cur = currentVersion();
  if (process.argv.includes('--check')) {
    if (cur !== next) { console.error(`sw.js VERSION устарела: ${cur} → нужно ${next}. Запустите npm run stamp`); process.exit(1); }
    console.log('sw.js VERSION актуальна:', cur);
  } else {
    const src = fs.readFileSync(SW, 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${next}';`);
    fs.writeFileSync(SW, src);
    console.log(cur === next ? `Без изменений: ${next}` : `sw.js VERSION: ${cur} → ${next}`);
  }
}
