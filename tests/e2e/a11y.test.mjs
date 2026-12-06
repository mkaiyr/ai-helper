// Этап J: доступность в Chromium — axe, доступные названия, размеры, клавиатура, одна озвучка на событие.
// Это автоматическая проверка в эмуляторе. Она НЕ заменяет проверку незрячими людьми с TalkBack,
// VoiceOver и Narrator на реальных устройствах.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../../tools/serve.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
let browser, server, base;

before(async () => {
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}/`;
});
after(async () => { await browser.close(); server.close(); });

// Записываем, что произнесла Алия (speechSynthesis) и что получил live-регион экранного диктора.
const SPEECH_PROBE = () => {
  window.__spoken = [];
  window.__sr = [];
  const synth = {
    speaking: false, pending: false, paused: false,
    getVoices: () => [], addEventListener() {}, removeEventListener() {},
    speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 5); },
    cancel() {}, pause() {}, resume() {}
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
  document.addEventListener('DOMContentLoaded', () => {
    const sr = document.getElementById('sr');
    new MutationObserver(() => { if (sr.textContent) window.__sr.push(sr.textContent); }).observe(sr, { childList: true, characterData: true, subtree: true });
  });
};

async function openPage({ width = 390, height = 844, cfg = {}, ua = ANDROID_UA, permissions = ['camera', 'microphone'] } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, userAgent: ua, permissions, serviceWorkers: 'block' });
  await ctx.addInitScript(SPEECH_PROBE);
  await ctx.addInitScript(c => { if (!localStorage.getItem('aliya_v2')) localStorage.setItem('aliya_v2', JSON.stringify({ consent: true, ...c })); }, cfg);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(base);
  return { ctx, page };
}
const ask = async (page, text) => { await page.fill('#askInput', text); await page.press('#askInput', 'Enter'); };
const answerMatches = (page, re) => page.waitForFunction(r => new RegExp(r).test(document.getElementById('answer').textContent), re.source);

async function axe(page) {
  // Через evaluate, а не <script>: политика CSP приложения запрещает встроенные скрипты (и это правильно)
  await page.evaluate(AXE);
  const r = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
  return r.violations.map(v => `${v.id} [${v.impact}]: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

// ---------- axe ----------

for (const lang of ['ru', 'kk']) {
  test(`axe (${lang}): нет нарушений WCAG 2.2 AA и best-practice — главный экран, настройки, карточки, камера, офлайн`, async () => {
    const { ctx, page } = await openPage({ cfg: { lang } });
    await page.click('#settings > summary');
    // Показываем всё, что обычно скрыто: карточку обновления, «нет интернета», камеру
    await page.evaluate(() => { document.getElementById('updateCard').hidden = false; document.getElementById('net').hidden = false; });
    await ask(page, lang === 'ru' ? 'открой камеру' : 'камераны қос');
    await page.waitForFunction(() => !document.getElementById('camPanel').hidden);
    assert.deepEqual(await axe(page), []);
    assert.deepEqual(page.errors, []);
    await ctx.close();
  });
}

// ---------- Названия и состояния ----------

test('доступные названия: «Говорить» без повторов, язык = видимый текст, у всех кнопок и полей есть имя', async () => {
  const { ctx, page } = await openPage();
  const cdp = await ctx.newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const named = role => nodes.filter(n => !n.ignored && n.role && n.role.value === role);
  const talk = named('button').find(n => n.name && /Говорить/.test(n.name.value));
  // Раньше подсказка была и в имени, и в описании (aria-describedby) — диктор читал её дважды.
  assert.equal(talk.name.value, 'Говорить Нажмите и скажите, что нужно', 'подсказка звучит один раз, распознанный текст не читается');
  assert.ok(!talk.description || !talk.description.value, 'нет отдельного описания, повторяющего подсказку');
  const lang = named('button').find(n => n.name && /Қазақша/.test(n.name.value));
  assert.ok(lang, 'видимый текст «Қазақша» входит в имя кнопки (голосовое управление)');
  const empty = [...named('button'), ...named('textbox'), ...named('checkbox'), ...named('radio'), ...named('combobox')]
    .filter(n => !n.name || !n.name.value.trim()).map(n => n.role.value);
  assert.deepEqual(empty, []);
  await ctx.close();
});

test('состояния: aria-busy во время работы, aria-pressed у фонарика, панель камеры подписана', async () => {
  const { ctx, page } = await openPage({ cfg: { city: 'Алматы' } });
  await page.route('https://geocoding-api.open-meteo.com/**', async r => { await new Promise(x => setTimeout(x, 1200)); r.fulfill({ json: { results: [] } }); });
  await page.click('[data-intent="weather"]');
  assert.equal(await page.getAttribute('#answerPanel', 'aria-busy'), 'true');
  await answerMatches(page, /не найден/);
  assert.equal(await page.getAttribute('#answerPanel', 'aria-busy'), 'false');
  assert.equal(await page.getAttribute('#torchBtn', 'aria-pressed'), 'false');
  assert.equal(await page.getAttribute('#camPanel', 'aria-label'), 'Камера');
  await ctx.close();
});

// ---------- Размеры ----------

for (const width of [320, 390]) {
  test(`все нажимаемые элементы не меньше 64×64 px (${width} px, настройки раскрыты)`, async () => {
    const { ctx, page } = await openPage({ width, height: 800 });
    await page.click('#settings > summary');
    await page.evaluate(() => { document.getElementById('updateCard').hidden = false; });
    const small = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('button, input, select, summary, a[href]')) {
        if (!el.offsetParent && el.tagName !== 'A') continue;
        if (el.classList.contains('skip')) continue; // ссылка-переход видна только при фокусе
        // Флажок и переключатель нажимаются вместе со своей подписью — меряем подпись
        const target = (el.type === 'checkbox' || el.type === 'radio') ? el.closest('label') : el;
        const r = target.getBoundingClientRect();
        if (r.width < 64 || r.height < 64) out.push(`${el.id || el.name || el.textContent.trim().slice(0, 20)} ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      return out;
    });
    assert.deepEqual(small, []);
    await ctx.close();
  });
}

// ---------- Контраст ----------

test('контраст: у фокуса видимая рамка, состояние «слушаю» отличается не только цветом', async () => {
  const { ctx, page } = await openPage();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth);
  assert.match(outline, /solid 4px/);
  await page.evaluate(() => document.body.classList.add('listening'));
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('talkBtn')).borderStyle), 'dashed');
  await ctx.close();
});

// ---------- Клавиатура ----------

test('клавиатура: логичный порядок Tab', async () => {
  const { ctx, page } = await openPage({ ua: undefined, width: 1024, height: 900, cfg: { installDismissed: true } });
  const order = [];
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => {
      const a = document.activeElement;
      return a.id || a.dataset.intent || a.getAttribute('href');
    }));
  }
  assert.deepEqual(order, ['#talkBtn', 'langBtn', 'stopBtn', 'talkBtn', 'scene', 'hand', 'read', 'money', 'color']);
  await ctx.close();
});

test('клавиатура без мыши: режимы, язык, состояние, стоп, настройки, ввод вопроса', async () => {
  const { ctx, page } = await openPage({ ua: undefined, width: 1024, height: 900 });
  await page.focus('[data-intent="time"]');
  await page.keyboard.press('Enter');
  await answerMatches(page, /^Сейчас \d\d:\d\d/);
  await page.keyboard.press('Alt+L');
  await page.waitForFunction(() => document.getElementById('talkLabel').textContent === 'Сөйлеу');
  await page.keyboard.press('Alt+L');
  await page.keyboard.press('Alt+S');
  await answerMatches(page, /Интернет есть.*камера выключена/);
  await page.keyboard.press('Escape');
  assert.equal(await page.textContent('#status'), 'Остановлено');
  // Настройки: открыть и переключить флажок с клавиатуры
  await page.focus('#settings > summary');
  await page.keyboard.press('Enter');
  await page.focus('#vibrate');
  await page.keyboard.press('Space');
  assert.equal(await page.isChecked('#vibrate'), false);
  // Вопрос с клавиатуры (Alt+Q)
  await page.keyboard.press('Alt+Q');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'askInput');
  await page.keyboard.type('который час');
  await page.keyboard.press('Enter');
  await answerMatches(page, /^Сейчас/);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

test('закрытие камеры кнопкой не теряет фокус', async () => {
  const { ctx, page } = await openPage();
  await ask(page, 'открой камеру');
  await page.waitForFunction(() => !document.getElementById('camPanel').hidden);
  await page.waitForTimeout(800);
  await page.focus('#camCloseBtn');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('camPanel').hidden);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'talkBtn');
  await ctx.close();
});

// ---------- Одна озвучка на событие ----------

test('режим «голос Алии»: ответ звучит один раз и не дублируется в live-регион диктора', async () => {
  const { ctx, page } = await openPage();
  await page.click('[data-intent="time"]');
  await answerMatches(page, /^Сейчас/);
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({ spoken: window.__spoken, sr: window.__sr }));
  assert.equal(r.spoken.filter(t => t.startsWith('Сейчас')).length, 1);
  assert.deepEqual(r.sr, [], 'live-регион не используется, когда говорит Алия');
  assert.equal(await page.getAttribute('#status', 'aria-live'), 'off');
  await ctx.close();
});

test('режим экранного диктора: ответ один раз в live-регион, синтез речи Алии молчит', async () => {
  const { ctx, page } = await openPage({ cfg: { speechMode: 'reader' } });
  await page.click('[data-intent="time"]');
  await answerMatches(page, /^Сейчас/);
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => ({ spoken: window.__spoken, sr: window.__sr }));
  assert.deepEqual(r.spoken, []);
  assert.equal(r.sr.filter(t => t.startsWith('Сейчас')).length, 1);
  assert.equal(await page.getAttribute('#status', 'aria-live'), 'off', 'строка состояния не дублирует ответ');
  await ctx.close();
});

test('длинная подсказка про ключ не повторяется полностью при каждом нажатии', async () => {
  const { ctx, page } = await openPage();
  await page.click('[data-intent="scene"]');
  await answerMatches(page, /Для этого нужен ключ Gemini/);
  await page.click('[data-intent="read"]');
  await answerMatches(page, /^Нужен ключ Gemini — он вводится в настройках\.$/);
  await ctx.close();
});

test('долгая операция: сначала «Думаю…», через 10 с — «Всё ещё работаю», без повторов (диктор)', async () => {
  const { ctx, page } = await openPage({ cfg: { speechMode: 'reader', city: 'Алматы' } });
  await page.clock.install();
  await page.route('https://geocoding-api.open-meteo.com/**', () => {}); // ответ не приходит
  await page.click('[data-intent="weather"]');
  await page.clock.runFor(800);
  await page.waitForFunction(() => window.__sr.includes('Думаю…'));
  await page.clock.runFor(10000);
  await page.waitForFunction(() => window.__sr.some(t => /Всё ещё работаю/.test(t)));
  await page.clock.runFor(5000); // тайм-аут сети 15 с — интерфейс не зависает
  await answerMatches(page, /сервер долго не отвечает/);
  const sr = await page.evaluate(() => window.__sr);
  assert.equal(sr.filter(t => t === 'Думаю…').length, 1);
  assert.equal(sr.filter(t => /Всё ещё работаю/.test(t)).length, 1);
  assert.equal(await page.getAttribute('#answerPanel', 'aria-busy'), 'false');
  await ctx.close();
});

// ---------- Настройки голосом ----------

test('настройки голосом (ru): вибрация, звуки, громкость, постоянный режим, режим диктора, статус — и сохраняются', async () => {
  const { ctx, page } = await openPage();
  await ask(page, 'выключи вибрацию'); await answerMatches(page, /Вибрация выключена/);
  assert.equal(await page.isChecked('#vibrate'), false);
  await ask(page, 'выключи звуки'); await answerMatches(page, /сигналы выключены/);
  assert.equal(await page.isChecked('#sounds'), false);
  await ask(page, 'тише'); await answerMatches(page, /Громкость 80 процентов/);
  await ask(page, 'громче'); await answerMatches(page, /Громкость 100 процентов/);
  await ask(page, 'слушай постоянно'); await answerMatches(page, /Постоянный режим включён|распознавания речи/);
  await ask(page, 'выключи постоянный режим'); await answerMatches(page, /Постоянный режим выключен/);
  assert.equal(await page.isChecked('#handsFree'), false);
  await ask(page, 'статус'); await answerMatches(page, /Интернет есть.*вибрация выключена.*звуки выключены/);
  await ask(page, 'режим диктора');
  await page.waitForFunction(() => window.__sr.some(t => /экранный диктор/.test(t)));
  assert.equal(await page.isChecked('input[name=speechMode][value=reader]'), true);
  await ask(page, 'говори сама'); await answerMatches(page, /своим голосом/);
  await page.reload();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aliya_v2')));
  assert.equal(saved.vibrate, false); assert.equal(saved.sounds, false); assert.equal(saved.speechMode, 'tts'); assert.equal(saved.volume, 1);
  await ctx.close();
});

test('настройки голосом (kk)', async () => {
  const { ctx, page } = await openPage({ cfg: { lang: 'kk' } });
  await ask(page, 'дірілді өшір'); await answerMatches(page, /Діріл өшірілді/);
  await ask(page, 'дыбыстарды қос'); await answerMatches(page, /белгілер қосылды/);
  await ask(page, 'ақырынырақ'); await answerMatches(page, /Дыбыс деңгейі 80 пайыз/);
  await ask(page, 'жағдай қандай'); await answerMatches(page, /Интернет бар/);
  await ask(page, 'диктор режимі');
  await page.waitForFunction(() => window.__sr.some(t => /экрандық диктор/.test(t)));
  await ctx.close();
});

test('распознавание речи без сети (Chrome): сообщение голосом один раз, постоянный режим не крутится по кругу', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await ctx.addInitScript(SPEECH_PROBE);
  await ctx.addInitScript(() => {
    localStorage.setItem('aliya_v2', JSON.stringify({ consent: true, handsFree: true, wakeWord: false }));
    window.__recStarts = 0;
    window.SpeechRecognition = class {
      start() {
        window.__recStarts++;
        setTimeout(() => { this.onstart && this.onstart(); }, 10);
        setTimeout(() => { this.onerror && this.onerror({ error: 'network' }); this.onend && this.onend(); }, 30);
      }
      stop() {} abort() {}
    };
  });
  const page = await ctx.newPage();
  await page.goto(base);
  await page.keyboard.press('Shift'); // первое касание запускает постоянный режим
  await page.waitForTimeout(3000);
  const r = await page.evaluate(() => ({ starts: window.__recStarts, spoken: window.__spoken }));
  assert.equal(r.spoken.filter(t => /распознавания речи нужен интернет/.test(t)).length, 1, JSON.stringify(r.spoken));
  assert.ok(r.starts <= 2, `микрофон перезапускался ${r.starts} раз`);
  await ctx.close();
});
