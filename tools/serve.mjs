// Простой статический сервер для разработки и тестов (без внешних библиотек).
// Запуск: node tools/serve.mjs [порт]   → http://localhost:8080
// localhost считается безопасным контекстом, поэтому камера, микрофон и service worker работают.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.md': 'text/plain; charset=utf-8'
};
// Не отдаём служебные папки и секреты.
const BLOCKED = /^\/(node_modules|tests|tools|\.git|\.env|\.netlify)(\/|$)/;

export function createServer({ root = ROOT, override = null } = {}) {
  return http.createServer((req, res) => {
    let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (BLOCKED.test(urlPath)) { res.writeHead(404).end('Not found'); return; }
    if (override) {
      const o = override(urlPath, req);
      if (o) { res.writeHead(o.status || 200, o.headers || {}); res.end(o.body); return; }
    }
    if (urlPath.endsWith('/')) urlPath += 'index.html';
    const file = path.join(root, urlPath);
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2]) || 8080;
  createServer().listen(port, '127.0.0.1', () => console.log(`Алия: http://localhost:${port}  (Ctrl+C — остановить)`));
}
