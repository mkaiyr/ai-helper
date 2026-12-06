/* Service worker «Алии»: оболочка приложения работает без интернета.
 *
 * Принципы:
 *  - В кэш попадают ТОЛЬКО файлы оболочки из списка SHELL, при установке и только успешные ответы.
 *  - Динамические данные никогда не кэшируются: запросы к Gemini, погоде, адресам, картам
 *    (другие домены) и к /api/* проходят мимо service worker.
 *  - Оболочка отдаётся из кэша целиком одной версии, поэтому старый index.html никогда
 *    не смешивается с новым app.js.
 *  - Кэш aliya-media (казахский голос, записанные фразы — их кладёт само приложение по выбору пользователя)
 *    при обновлении НЕ удаляется: это десятки мегабайт, скачивать их заново после каждого обновления незачем.
 *  - Новая версия устанавливается в фоне и включается, когда все окна приложения закрыты
 *    (или по сообщению SKIP_WAITING из приложения). Старые кэши удаляются при активации.
 *
 * VERSION обновляется автоматически командой `npm run stamp` (хэш файлов оболочки).
 * Тест tests/unit/sw.test.mjs падает, если версию забыли обновить.
 */
const VERSION = '2.2.0-35df4a46';
const PREFIX = 'aliya-';
const CACHE = PREFIX + 'shell-' + VERSION;
const MEDIA = PREFIX + 'media';

const SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'i18n.js',
  'voice.js',
  'lib/prompts.js',
  'lib/clip-key.js',
  'lib/normalize-kk.mjs',
  'lib/normalize-ru.mjs',
  'lib/g2p-kk.mjs',
  'lib/piper-worker.mjs',
  'vendor/ort/ort.wasm.min.mjs',
  'vendor/ort/ort-wasm-simd-threaded.mjs',
  'voices/clips.json',
  'manifest.webmanifest',
  'favicon.ico',
  'icons/icon.svg',
  'icons/favicon-16.png',
  'icons/favicon-32.png',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png'
];

const scopeUrl = path => new URL(path, self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' — берём свежие файлы с сервера, минуя HTTP-кэш браузера.
    await Promise.all(SHELL.map(async path => {
      const request = new Request(scopeUrl(path), { cache: 'reload' });
      const response = await fetch(request);
      if (!response.ok || response.type === 'opaque') {
        throw new Error(`Не удалось сохранить ${path}: HTTP ${response.status}`);
      }
      await cache.put(request, response);
    }));
    // Первая установка: старой версии нет, ждать нечего.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE && k !== MEDIA).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'GET_VERSION' && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const scope = self.registration.scope;
  // Другие домены (Gemini, Open-Meteo, Nominatim, карты) и всё вне области приложения — мимо.
  if (url.origin !== self.location.origin || !url.href.startsWith(scope)) return;
  // Серверные функции (netlify/functions: /api/token, /api/gemini) никогда не кэшируются.
  if (url.href.startsWith(scope + 'api/')) return;

  event.respondWith(respond(request, url, scope));
});

async function respond(request, url, scope) {
  const cache = await caches.open(CACHE);

  if (request.mode === 'navigate') {
    // Открытие приложения: оболочка из кэша (мгновенно и без сети).
    const isShell = url.href.split(/[?#]/)[0] === scope || url.pathname.endsWith('/index.html');
    if (isShell) {
      const cached = await cache.match(scopeUrl('./')) || await cache.match(scopeUrl('index.html'));
      if (cached) return cached;
    }
    try {
      return await fetch(request);
    } catch (_) {
      const fallback = await cache.match(scopeUrl('./'));
      return fallback || offlineResponse();
    }
  }

  // aliya-media открываем, только если он уже есть (caches.open создал бы пустой кэш)
  const cached = await cache.match(request) || (await caches.has(MEDIA) && await (await caches.open(MEDIA)).match(request));
  if (cached) return cached;
  try {
    // Файлы вне списка оболочки берутся из сети и в кэш не записываются.
    return await fetch(request);
  } catch (_) {
    // Для стилей, скриптов и картинок НЕ подставляем index.html — честная сетевая ошибка.
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

function offlineResponse() {
  return new Response(
    '<!DOCTYPE html><html lang="ru"><meta charset="utf-8"><title>Алия</title>' +
    '<h1>Нет интернета</h1><p>Откройте приложение, когда появится связь. / Интернет жоқ.</p></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
