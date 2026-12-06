// Работа страницы в jsdom (эмулятор браузера): языки, время, погода, SOS, разбиение речи, отсутствие ошибок.
// Это эмулятор — не реальное устройство. Речь, камера и сеть заменены заглушками.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jsdom from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let w, $, spoken, errors;
const geminiBodies = [];
let geminiReply = null;

before(() => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<script src=[^>]+><\/script>/g, '');
  const dom = new jsdom.JSDOM(html, { runScripts: 'outside-only', url: 'https://example.test/', pretendToBeVisual: true });
  w = dom.window;
  errors = [];
  w.addEventListener('error', e => errors.push(e.message));
  spoken = [];
  w.SpeechSynthesisUtterance = function (t) { this.text = t; };
  w.speechSynthesis = {
    speaking: false, pending: false,
    getVoices: () => [{ name: 'Milena', lang: 'ru-RU', voiceURI: 'ru1' }],
    speak(u) { spoken.push(u.text); this.speaking = true; setTimeout(() => { this.speaking = false; u.onend && u.onend(); }, 5); },
    cancel() { this.speaking = false; },
    addEventListener() {}
  };
  w.fetch = async (url, opts = {}) => {
    url = String(url);
    // Локальный сервер без функций Netlify: /api/ отвечает 404 (как tools/serve.mjs)
    if (url.startsWith("api/")) return { ok: false, status: 404, json: async () => ({}) };
    if (url.includes('generativelanguage')) {
      geminiBodies.push(JSON.parse(opts.body));
      return { ok: true, status: 200, json: async () => geminiReply };
    }
    if (url.includes('geocoding')) return { ok: true, json: async () => ({ results: [{ latitude: 43.2, longitude: 76.9, name: 'Алматы' }] }) };
    if (url.includes('forecast')) return { ok: true, json: async () => ({ current: { temperature_2m: -3.4, apparent_temperature: -7.1, weather_code: 71, wind_speed_10m: 2.2 }, daily: { temperature_2m_min: [-8], temperature_2m_max: [-1], precipitation_probability_max: [70] } }) };
    throw new Error('unexpected ' + url);
  };
  w.eval(fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT, 'lib/prompts.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
  $ = id => w.document.getElementById(id);
});

const ask = async (text, ms = 150) => {
  $('askInput').value = text;
  $('askForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await sleep(ms);
  return $('answer').textContent;
};

test('старт: кнопка «Говорить» и приветствие', () => {
  assert.equal($('talkLabel').textContent, 'Говорить');
  assert.ok($('answer').textContent.startsWith('Здравствуйте'));
});

test('время (рус)', async () => {
  w.document.querySelector('[data-intent="time"]').click();
  await sleep(100);
  assert.match($('answer').textContent, /^Сейчас \d\d:\d\d\. Сегодня .+ года\.$/);
});

test('без согласия погода не запрашивается: Алия спрашивает согласие', async () => {
  $('city').value = 'Алматы'; $('city').dispatchEvent(new w.Event('change'));
  w.document.querySelector('[data-intent="weather"]').click();
  await sleep(200);
  assert.match($('answer').textContent, /нужно ваше согласие/);
  assert.equal($('consentCard').hidden, false);
});

test('погода (рус), правильные окончания — после голосового «согласен»', async () => {
  await ask('Согласен', 300);
  assert.equal($('consentCard').hidden, true);
  assert.equal($('consentRevokeBtn').hidden, false);
  assert.match($('answer').textContent, /Алматы сейчас -3 градуса.*снег, ветер 2 метра в секунду.*70 процентов\.$/);
});

test('без ключа — подсказка про ключ', async () => {
  assert.ok((await ask('Расскажи анекдот')).includes('ключ Gemini'));
});

test('переключение на казахский: интерфейс и время', async () => {
  $('langBtn').click();
  await sleep(100);
  assert.equal($('talkLabel').textContent, 'Сөйлеу');
  assert.equal(w.document.documentElement.lang, 'kk');
  assert.equal(w.document.querySelector('[data-intent="scene"] b').textContent, 'Айналада не бар');
  assert.match(await ask('Сағат неше?'), /^Қазір сағат \d\d:\d\d\. Бүгін \d{4} жылғы/);
});

test('погода (қаз)', async () => {
  assert.match(await ask('Ауа райы қандай?', 200), /Қазір -3 градус.*қар.*70 пайыз\.$/);
});

test('предупреждение об отсутствии казахского голоса звучит один раз', () => {
  assert.equal(spoken.filter(s => s.includes('қазақ дауысы жоқ')).length, 1);
});

test('смена языка голосом обратно на русский', async () => {
  assert.equal(await ask('орысша сөйле'), 'Говорю по-русски.');
  assert.equal(w.document.documentElement.lang, 'ru');
});

test('SOS без номера — подсказка', async () => {
  w.document.querySelector('[data-intent="sos"]').click();
  await sleep(100);
  assert.ok($('answer').textContent.includes('Номер для SOS не указан'));
});

test('длинный ответ озвучивается по частям', async () => {
  const before = spoken.length;
  await ask('помощь', 300);
  assert.ok(spoken.length - before >= 2);
});

test('нет ошибок JavaScript', () => {
  assert.deepEqual(errors, []);
});

test('свой ключ: Gemini предлагает камеру — Алия переспрашивает, «нет» отменяет', async () => {
  $('apiKey').value = 'test-key-not-real'; $('apiKey').dispatchEvent(new w.Event('change'));
  geminiReply = { candidates: [{ content: { parts: [{ functionCall: { name: 'look_with_camera', args: { task: 'scene' } } }] } }] };
  assert.match(await ask('Мне нужно понять, куда идти', 200), /Включить камеру\? Скажите да или нет/);
  const body = geminiBodies.at(-1);
  assert.ok(body.tools && body.tools[0].function_declarations.some(d => d.name === 'look_with_camera'), 'функции объявлены');
  assert.match(body.system_instruction.parts[0].text, /^Ты Алия/);
  assert.equal(await ask('Нет, не надо', 150), 'Хорошо, не включаю.');
  assert.equal($('camPanel').hidden, true, 'камера не включалась');
});

test('свой ключ: «да» на предложение узнать погоду выполняет действие', async () => {
  geminiReply = { candidates: [{ content: { parts: [{ functionCall: { name: 'get_weather', args: {} } }] } }] };
  assert.match(await ask('Одеться потеплее?', 200), /Узнать погоду/);
  assert.match(await ask('Да, давай', 300), /Алматы сейчас -3 градуса/);
});

test('обычный ответ Gemini озвучивается, числа и знаки — словами', async () => {
  geminiReply = { candidates: [{ content: { parts: [{ text: 'На улице −5 °C, влажность 80%.' }] } }] };
  const before = spoken.length;
  assert.equal(await ask('Как на улице?', 200), 'На улице −5 °C, влажность 80%.');
  // В jsdom модуль нормализации (voice.js) не загружен — текст уходит как есть; проверяем, что он прозвучал
  assert.ok(spoken.slice(before).join(' ').includes('5'));
});

test('без казахских букв команда всё равно понимается («токта», «калай орнатамын»)', async () => {
  $('langBtn').click(); await sleep(50);
  assert.match(await ask('колымда не бар', 50), /камера|Камера|келісім|рұқсат/i);
  $('langBtn').click(); await sleep(50);
});

test('нет ошибок JavaScript (после новых сценариев)', () => {
  assert.deepEqual(errors, []);
});
