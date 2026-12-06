// Этапы F + H2 + I в Chromium (эмулятор, не реальное устройство):
//  - режим без своего ключа: настоящие обработчики netlify/functions подключены к странице через page.route,
//    Gemini заменён поддельным ответом — проверяется вся цепочка «пропуск → подпись → проверка → лимиты»;
//  - согласие, переспрос перед камерой, лимит → понятное сообщение;
//  - казахский голос Piper в браузере: каждый фрагмент звучит один раз, «Стоп» прерывает;
//  - облачное распознавание казахской речи (поддельный микрофон Chromium).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from '../../tools/serve.mjs';
import * as guard from '../../netlify/lib/guard.mjs';
import tokenFn from '../../netlify/functions/token.mjs';
import { handler } from '../../netlify/functions/gemini.mjs';

process.env.TOKEN_SECRET = 'e2e-secret-'.padEnd(40, 'z');
process.env.GEMINI_API_KEY = 'AIzaFAKE_e2e_key_000000000000000000000000';
let browser, server, base;
const geminiCalls = [];

// Поддельный Gemini: отвечает по виду запроса
const fakeGemini = async (url, opts) => {
  const body = JSON.parse(opts.body);
  geminiCalls.push(body);
  const parts = body.contents.at(-1).parts;
  const audio = parts.find(p => p.inline_data && p.inline_data.mime_type.startsWith('audio/'));
  const image = parts.find(p => p.inline_data && p.inline_data.mime_type === 'image/jpeg');
  let out;
  if (audio) out = [{ text: 'Сағат неше?' }];
  else if (image) out = [{ text: 'Перед вами стол, на нём кружка.' }];
  else if (body.tools && /куда/.test(parts[0].text)) out = [{ functionCall: { name: 'look_with_camera', args: { task: 'scene' } } }];
  else out = [{ text: 'Абай Кунанбаев — казахский поэт.' }];
  return { status: 200, json: async () => ({ candidates: [{ content: { parts: out } }] }) };
};
const geminiFn = handler({ fetchImpl: fakeGemini });

async function bridge(route, fn) {
  const r = route.request();
  const req = new Request(r.url(), { method: r.method(), headers: r.headers(), body: r.method() === 'POST' ? r.postDataBuffer() : undefined });
  const res = await fn(req, { ip: '127.0.0.1' });
  await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
}

before(async () => {
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}/`;
});
after(async () => { await browser.close(); server.close(); });

const PROBE = () => {
  window.__spoken = [];
  window.__starts = 0;
  const synth = {
    speaking: false, pending: false, paused: false,
    getVoices: () => [], addEventListener() {}, removeEventListener() {},
    speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); },
    cancel() {}, pause() {}, resume() {}
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) { window.__starts++; return start.apply(this, a); };
};

async function openPage(cfg = {}, { routeApi = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera', 'microphone'], serviceWorkers: 'block' });
  await ctx.addInitScript(PROBE);
  await ctx.addInitScript(c => { if (!localStorage.getItem('aliya_v2')) localStorage.setItem('aliya_v2', JSON.stringify(c)); }, cfg);
  if (routeApi) {
    // Как в сборке для Netlify (tools/build.mjs): метка «есть сервер Алии» в index.html
    await ctx.route(u => new URL(u).pathname === '/', async route => {
      const res = await route.fetch();
      const html = (await res.text()).replace('<meta name="theme-color"', '<meta name="aliya-server" content="netlify">\n  <meta name="theme-color"');
      await route.fulfill({ response: res, body: html });
    });
    await ctx.route('**/api/token', route => bridge(route, tokenFn));
    await ctx.route('**/api/gemini', route => bridge(route, geminiFn));
  }
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(base);
  return { ctx, page };
}
const ask = async (page, text) => { await page.fill('#askInput', text); await page.press('#askInput', 'Enter'); };
const answerMatches = (page, re, timeout = 15000) => page.waitForFunction(r => new RegExp(r).test(document.getElementById('answer').textContent), re.source, { timeout });

test('без своего ключа: согласие кнопкой, затем ответ через сервер Алии (подпись проверена сервером)', async () => {
  guard.setStore(guard.memoryStore());
  geminiCalls.length = 0;
  const { ctx, page } = await openPage({});
  await ask(page, 'Кто такой Абай?');
  await answerMatches(page, /нужно ваше согласие/);
  assert.equal(await page.isVisible('#consentCard'), true);
  assert.equal(geminiCalls.length, 0, 'до согласия в Gemini ничего не ушло');
  await page.click('#consentYesBtn');
  await answerMatches(page, /казахский поэт/);
  assert.equal(geminiCalls.length, 1);
  assert.match(geminiCalls[0].system_instruction.parts[0].text, /^Ты Алия/);
  // Ключ сервера не попал на страницу
  const html = await page.content();
  assert.ok(!html.includes(process.env.GEMINI_API_KEY));
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

test('Gemini предлагает камеру → переспрос → «да» → камера и описание; фото ушло на сервер как JPEG', async () => {
  guard.setStore(guard.memoryStore());
  geminiCalls.length = 0;
  const { ctx, page } = await openPage({ consent: true });
  await ask(page, 'Подскажи, куда мне идти?');
  await answerMatches(page, /Включить камеру\?/);
  assert.equal(await page.isVisible('#camPanel'), false, 'камера не включена до ответа');
  await ask(page, 'да');
  await answerMatches(page, /Перед вами стол/);
  assert.equal(await page.isVisible('#camPanel'), true);
  const vision = geminiCalls.find(b => b.contents.at(-1).parts.some(p => p.inline_data));
  assert.ok(vision, 'запрос с фото');
  assert.match(vision.contents.at(-1).parts[0].text, /^Опиши, что перед камерой/);
  await ctx.close();
});

test('лимит исчерпан → понятное сообщение, без повторов', async () => {
  guard.setStore(guard.memoryStore());
  process.env.LIMIT_PER_DAY_ALL = '1';
  try {
    const { ctx, page } = await openPage({ consent: true });
    await ask(page, 'Кто такой Абай?');
    await answerMatches(page, /казахский поэт/);
    const before = geminiCalls.length;
    await ask(page, 'А кто такой Шокан?');
    await answerMatches(page, /бесплатный лимит сервиса на сегодня исчерпан/);
    assert.equal(geminiCalls.length, before, 'Gemini не вызывался');
    await ctx.close();
  } finally { delete process.env.LIMIT_PER_DAY_ALL; }
});

test('без сервера (локально) и без ключа — прежняя подсказка «нужен ключ»', async () => {
  const { ctx, page } = await openPage({ consent: true }, { routeApi: false });
  await ask(page, 'Кто такой Абай?');
  await answerMatches(page, /ключ Gemini/);
  await ctx.close();
});

test('казахский голос Raya: модель загружается по выбору, каждый фрагмент звучит один раз, «Стоп» прерывает', async () => {
  const { ctx, page } = await openPage({ lang: 'kk', consent: true, voices: { kk: 'piper:raya' } }, { routeApi: false });
  await page.click('#talkLabel').catch(() => {}); // жест пользователя: разблокировать звук
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.AliyaVoice && AliyaVoice.state === 'ready', null, { timeout: 60000 });
  const r = await page.evaluate(async () => {
    window.__starts = 0;
    const chunks = ['Сәлеметсіз бе!', 'Бүгін ауа райы жақсы.', 'Сыртта он бес градус.'];
    const done = await AliyaVoice.speakKk(chunks, { voice: 'raya' });
    const starts = window.__starts;
    // прерывание: после начала первого фрагмента — стоп
    window.__starts = 0;
    const p = AliyaVoice.speakKk(['Бұл өте ұзақ сөйлем, оны соңына дейін оқымаймыз.', 'Екінші сөйлем.', 'Үшінші сөйлем.'], { voice: 'raya' });
    while (window.__starts === 0) await new Promise(res => setTimeout(res, 20));
    AliyaVoice.stop();
    const stopped = await p;
    await new Promise(res => setTimeout(res, 600));
    return { done, starts, stopped, startsAfterStop: window.__starts };
  });
  assert.deepEqual(r, { done: true, starts: 3, stopped: false, startsAfterStop: 1 });
  // В приложении: ответ на казахском звучит своим голосом, а не системным
  const sysBefore = await page.evaluate(() => window.__spoken.length);
  await ask(page, 'Сағат неше?');
  await answerMatches(page, /^Қазір сағат/);
  await page.waitForFunction(() => window.__starts > 1, null, { timeout: 20000 });
  assert.equal(await page.evaluate(() => window.__spoken.length), sysBefore, 'системный синтезатор не использовался');
  // Файлы голоса лежат в кэше aliya-media (переживут обновление приложения)
  const cached = await page.evaluate(async () => (await (await caches.open('aliya-media')).keys()).map(r => new URL(r.url).pathname));
  assert.ok(cached.some(p => p.endsWith('/models/kk-raya.onnx')) && cached.some(p => p.endsWith('.wasm')));
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

test('постоянная фраза интерфейса звучит заранее записанным файлом (без модели)', async () => {
  const { ctx, page } = await openPage({ lang: 'kk', consent: true, voices: { kk: 'piper:iseke' } }, { routeApi: false });
  const mp3 = [];
  page.on('request', r => { if (/voices\/kk-iseke\/.+\.mp3$/.test(r.url())) mp3.push(r.url()); });
  await page.waitForFunction(() => window.AliyaVoice);
  await page.evaluate(() => AliyaVoice.clipsReady());
  await ask(page, 'рахмет');
  await answerMatches(page, /.+/);
  await page.waitForFunction(() => window.__starts > 0, null, { timeout: 20000 });
  assert.ok(mp3.length >= 1, 'загружен записанный файл');
  await ctx.close();
});

test('облачное распознавание казахской речи: запись WAV → сервер → команда выполнена', async () => {
  guard.setStore(guard.memoryStore());
  geminiCalls.length = 0;
  const { ctx, page } = await openPage({ lang: 'kk', consent: true, kkCloudStt: true });
  await page.click('#talkBtn');
  await answerMatches(page, /^Қазір сағат/, 30000);
  const stt = geminiCalls.find(b => b.contents.at(-1).parts.some(p => p.inline_data && p.inline_data.mime_type === 'audio/wav'));
  assert.ok(stt, 'аудио ушло на расшифровку');
  assert.match(stt.system_instruction.parts[0].text, /сөзбе-сөз/);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});
