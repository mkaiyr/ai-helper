// Общие функции для скриптов аудиопримеров (этап H1).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = path.join(ROOT, 'samples', 'tts');
export const PHRASES = JSON.parse(fs.readFileSync(path.join(OUT, 'phrases.json'), 'utf8')).phrases;

// Читает .env (ключи хранятся только там; файл не попадает в Git — см. .gitignore).
export function loadEnv() {
  const file = path.join(ROOT, '.env');
  const env = {};
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return { ...env, ...process.env };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const escapeXml = s => s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

export function requireFlag(flag, message) {
  if (!process.argv.includes(flag)) {
    console.error(message + `\n\nЕсли условия выполнены, запустите ещё раз с флагом ${flag}`);
    process.exit(2);
  }
}
