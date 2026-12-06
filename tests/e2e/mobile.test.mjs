// Этап C: мобильная вёрстка, установка, камера при сворачивании и возвращении — в Chromium (эмуляция).
// Это НЕ проверка на реальном телефоне. Сворачивание приложения имитируется: в headless Chromium
// переключение вкладок не меняет document.visibilityState, поэтому подменяем его и шлём событие.
// Камера — встроенное тестовое устройство Chromium (--use-fake-device-for-media-stream).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from '../../tools/serve.mjs';

let browser, server, base;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

before(async () => {
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${server.address().port}/`;
});
after(async () => { await browser.close(); server.close(); });

// Учёт вызовов камеры и живых дорожек + имитация сворачивания.
const CAM_PROBE = () => {
  window.__cam = { calls: 0, tracks: [], delay: 0, fail: null };
  window.__live = () => window.__cam.tracks.filter(t => t.readyState === 'live').length;
  const md = navigator.mediaDevices;
  const orig = md.getUserMedia.bind(md);
  md.getUserMedia = async c => {
    window.__cam.calls++;
    if (window.__cam.delay) await new Promise(r => setTimeout(r, window.__cam.delay));
    if (window.__cam.fail) throw new DOMException('test', window.__cam.fail);
    const s = await orig(c);
    window.__cam.tracks.push(...s.getTracks());
    return s;
  };
  window.__setHidden = hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  };
};

async function openPage({ ua, width = 390, height = 844, mobile = true, init, permissions = ['camera', 'microphone'], lang } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
    userAgent: ua, permissions, serviceWorkers: 'block'
  });
  await ctx.addInitScript(CAM_PROBE);
  // Согласие на облачную обработку уже дано (вернувшийся пользователь); сам сценарий согласия — в fhi.test.mjs
  await ctx.addInitScript(l => {
    const c = JSON.parse(localStorage.getItem('aliya_v2') || '{}');
    localStorage.setItem('aliya_v2', JSON.stringify({ consent: true, ...c, ...(l ? { lang: l } : {}) }));
  }, lang || '');
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(base);
  return { ctx, page };
}

const ask = async (page, text) => {
  await page.fill('#askInput', text);
  await page.press('#askInput', 'Enter');
};
const live = page => page.evaluate(() => window.__live());
const answer = page => page.textContent('#answer');

// ---------- Вёрстка ----------

const WIDTHS = [[320, 568], [360, 740], [390, 844], [412, 915], [768, 1024], [1024, 768]];

for (const lang of ['ru', 'kk']) {
  test(`вёрстка (${lang}): нет горизонтальной прокрутки на 320–1024 px, «Говорить» крупная`, async () => {
    for (const [width, height] of WIDTHS) {
      const mobile = width < 768;
      const { ctx, page } = await openPage({ width, height, mobile, ua: mobile ? ANDROID_UA : undefined, lang });
      await page.click('#settings > summary'); // раскрытые настройки тоже не должны вылезать за край
      const r = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const over = [...document.querySelectorAll('body *')].filter(el => {
          const b = el.getBoundingClientRect();
          return b.width && b.right > vw + 1 && !el.closest('.sr-only, .skip');
        }).map(el => `${el.tagName.toLowerCase()}#${el.id}.${el.className}`).slice(0, 5);
        const t = document.getElementById('talkBtn').getBoundingClientRect();
        return { scroll: document.documentElement.scrollWidth, vw, over, talkH: t.height, talkW: t.width, vh: innerHeight };
      });
      assert.ok(r.scroll <= r.vw, `${width}px: ширина документа ${r.scroll} > ${r.vw}`);
      assert.deepEqual(r.over, [], `${width}px: вылезают за край`);
      assert.ok(r.talkH >= 0.4 * r.vh, `${width}px: «Говорить» ${r.talkH}px из ${r.vh}`);
      assert.ok(r.talkW >= Math.min(r.vw, 760) - 40, `${width}px: «Говорить» узкая (${r.talkW})`);
      assert.deepEqual(page.errors, []);
      await ctx.close();
    }
  });
}

test('вёрстка: телефон горизонтально (740×360) и 320 px с карточкой установки', async () => {
  for (const [width, height] of [[740, 360], [640, 320], [320, 568]]) {
    const { ctx, page } = await openPage({ width, height, ua: ANDROID_UA });
    const r = await page.evaluate(() => {
      const t = document.getElementById('talkBtn').getBoundingClientRect();
      return { scroll: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth,
               talkH: t.height, vh: innerHeight, card: !document.getElementById('installCard').hidden };
    });
    assert.ok(r.scroll <= r.vw, `${width}×${height}: горизонтальная прокрутка`);
    assert.ok(r.talkH >= Math.min(160, 0.45 * r.vh), `${width}×${height}: «Говорить» ${r.talkH}px`);
    assert.ok(r.card, 'на Android-телефоне видна карточка установки');
    await ctx.close();
  }
});

test('кнопки и поля не меньше 44 px на узком экране (полная проверка 64 px — этап J)', async () => {
  const { ctx, page } = await openPage({ width: 320, height: 568, ua: ANDROID_UA });
  await page.click('#settings > summary');
  const small = await page.evaluate(() => [...document.querySelectorAll('button, input, select, summary')]
    .filter(el => el.offsetParent && el.type !== 'checkbox' && el.type !== 'radio')
    .filter(el => { const b = el.getBoundingClientRect(); return b.height < 44 || b.width < 44; })
    .map(el => el.id || el.textContent.trim().slice(0, 20)));
  assert.deepEqual(small, []);
  await ctx.close();
});

// ---------- Установка ----------

test('установка: Android — карточка, системное окно по кнопке, «Не сейчас» запоминается', async () => {
  const { ctx, page } = await openPage({ ua: ANDROID_UA });
  assert.equal(await page.isVisible('#installCard'), true);
  assert.equal(await page.isVisible('#installNowBtn'), false, 'без beforeinstallprompt — только инструкция');
  await page.click('#installHowBtn');
  assert.match(await page.textContent('#installText'), /меню браузера/);
  // Браузер разрешил установку
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = async () => { window.__prompted = true; };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  });
  assert.equal(await page.isVisible('#installNowBtn'), true);
  await page.click('#installNowBtn');
  await page.waitForFunction(() => window.__prompted === true);
  await page.waitForFunction(() => /установлена/.test(document.getElementById('answer').textContent));
  // «Не сейчас» — карточка скрыта и после перезагрузки, кнопка в настройках остаётся
  await page.click('#installLaterBtn');
  assert.equal(await page.isVisible('#installCard'), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'talkBtn', 'фокус возвращается на «Говорить»');
  await page.reload();
  assert.equal(await page.isVisible('#installCard'), false);
  await page.click('#settings > summary');
  assert.equal(await page.isVisible('#installBtn'), true);
  await ctx.close();
});

test('установка: iPhone — инструкция «Поделиться → На экран Домой» (ru и kk), голосовая команда', async () => {
  const { ctx, page } = await openPage({ ua: IPHONE_UA });
  assert.equal(await page.isVisible('#installCard'), true);
  await page.click('#installHowBtn');
  assert.match(await page.textContent('#installText'), /Поделиться.*На экран Домой/);
  assert.match(await answer(page), /Поделиться/, 'инструкция ещё и произносится (попадает в ответ)');
  await page.click('#langBtn');
  assert.match(await page.textContent('#installText'), /Бөлісу.*Басты экранға қосу/);
  assert.match(await page.textContent('#installTitle'), /орнатыңыз/);
  await ask(page, 'Қолданбаны қалай орнатамын?');
  await page.waitForFunction(() => /Safari/.test(document.getElementById('answer').textContent));
  await ctx.close();
});

test('установка: запущено с домашнего экрана (standalone) — предложение не показывается', async () => {
  const { ctx, page } = await openPage({
    ua: ANDROID_UA,
    init: () => {
      const om = window.matchMedia.bind(window);
      window.matchMedia = q => (/standalone/.test(q)
        ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
        : om(q));
    }
  });
  assert.equal(await page.isVisible('#installCard'), false);
  assert.equal(await page.evaluate(() => document.body.classList.contains('standalone')), true);
  await page.click('#settings > summary');
  assert.equal(await page.isVisible('#installBtn'), false);
  await ask(page, 'установи приложение');
  await page.waitForFunction(() => /уже установлена/.test(document.getElementById('answer').textContent));
  await ctx.close();
});

test('установка: компьютер без окна установки — карточка не мешает', async () => {
  const { ctx, page } = await openPage({ width: 1280, height: 800, mobile: false });
  assert.equal(await page.isVisible('#installCard'), false);
  await ctx.close();
});

// ---------- Камера ----------

test('камера: включается по команде, закрывается кнопкой, ресурсы освобождаются', async () => {
  const { ctx, page } = await openPage({});
  await ask(page, 'открой камеру');
  await page.waitForFunction(() => window.__live() === 1);
  assert.equal(await page.isVisible('#camPanel'), true);
  await page.waitForFunction(() => /Камера включена/.test(document.getElementById('answer').textContent));
  await page.click('#camCloseBtn');
  await page.waitForFunction(() => window.__live() === 0);
  assert.equal(await page.isVisible('#camPanel'), false);
  assert.equal(await page.evaluate(() => document.getElementById('video').srcObject), null);
  // Повторное включение работает
  await ask(page, 'камераны қос');
  await page.waitForFunction(() => window.__live() === 1);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

test('камера: сворачивание выключает, возвращение НЕ включает и сообщает голосом (ru и kk)', async () => {
  for (const [lang, re] of [['ru', /камера выключилась/], ['kk', /камера өшірілді/]]) {
    const { ctx, page } = await openPage({ lang });
    await ask(page, lang === 'ru' ? 'открой камеру' : 'камераны қос');
    await page.waitForFunction(() => window.__live() === 1);
    await page.evaluate(() => window.__setHidden(true));
    assert.equal(await live(page), 0, 'дорожка камеры остановлена при сворачивании');
    assert.equal(await page.isVisible('#camPanel'), false);
    const calls = await page.evaluate(() => window.__cam.calls);
    await page.evaluate(() => window.__setHidden(false));
    await page.waitForTimeout(1200);
    assert.equal(await live(page), 0, 'камера не включилась сама');
    assert.equal(await page.evaluate(() => window.__cam.calls), calls, 'новых запросов камеры нет');
    assert.match(await answer(page), re);
    assert.deepEqual(page.errors, []);
    await ctx.close();
  }
});

test('камера: свернули, пока ждали разрешения — полученный поток сразу останавливается', async () => {
  const { ctx, page } = await openPage({});
  await page.evaluate(() => { window.__cam.delay = 600; });
  await ask(page, 'открой камеру');
  await page.waitForFunction(() => window.__cam.calls === 1);
  await page.evaluate(() => window.__setHidden(true));
  await page.waitForTimeout(900);
  assert.equal(await page.evaluate(() => window.__cam.tracks.length), 1, 'поток был получен…');
  assert.equal(await live(page), 0, '…и сразу остановлен');
  assert.equal(await page.isVisible('#camPanel'), false);
  await page.evaluate(() => window.__setHidden(false));
  await page.waitForTimeout(800);
  assert.equal(await live(page), 0);
  await ctx.close();
});

test('камера: «Закрыть камеру» во время включения отменяет включение', async () => {
  const { ctx, page } = await openPage({});
  await page.evaluate(() => { window.__cam.delay = 500; });
  await page.click('[data-intent="scene"]');
  await page.waitForFunction(() => window.__cam.calls === 1);
  await page.click('#stopBtn');
  await ask(page, 'закрой камеру');
  await page.waitForTimeout(900);
  assert.equal(await live(page), 0);
  assert.equal(await page.isVisible('#camPanel'), false);
  await ctx.close();
});

test('камера: заморозка фоновой вкладки (freeze) и уход со страницы (pagehide) освобождают камеру', async () => {
  const { ctx, page } = await openPage({});
  await ask(page, 'открой камеру');
  await page.waitForFunction(() => window.__live() === 1);
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')));
  assert.equal(await live(page), 0, 'freeze');

  await ask(page, 'открой камеру');
  await page.waitForFunction(() => window.__live() === 1);
  // pagehide с persisted=true — так браузер уводит страницу в кэш «назад/вперёд» (bfcache), где она
  // продолжает жить. При полной выгрузке страницы камеру освобождает сам браузер.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  assert.equal(await live(page), 0, 'pagehide');
  assert.equal(await page.isVisible('#camPanel'), false);
  await ctx.close();
});

test('камера: система отключила камеру (track ended) — панель закрывается, пользователь слышит сообщение', async () => {
  const { ctx, page } = await openPage({});
  await ask(page, 'открой камеру');
  await page.waitForFunction(() => window.__live() === 1);
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const t = window.__cam.tracks[0];
    t.stop(); t.dispatchEvent(new Event('ended')); // stop() сам ended не шлёт — имитируем отключение системой
  });
  await page.waitForFunction(() => /Камера отключилась/.test(document.getElementById('answer').textContent));
  assert.equal(await page.isVisible('#camPanel'), false);
  await ctx.close();
});

const DENIALS = [
  ['NotAllowedError', /нет разрешения на камеру/, 1],
  ['NotReadableError', /камера занята другим приложением/, 1],
  ['NotFoundError', /камера не найдена/, 3]
];
for (const [name, re, calls] of DENIALS) {
  test(`камера: ${name} — понятное сообщение, без лишних повторных запросов`, async () => {
    const { ctx, page } = await openPage({});
    await page.evaluate(n => { window.__cam.fail = n; }, name);
    await page.click('[data-intent="scene"]');
    await page.waitForFunction(r => new RegExp(r).test(document.getElementById('answer').textContent), re.source);
    assert.equal(await page.evaluate(() => window.__cam.calls), calls);
    assert.equal(await page.isVisible('#camPanel'), false);
    assert.deepEqual(page.errors, []);
    await ctx.close();
  });
}

test('камера: браузер без окна разрешений (headless, NotSupportedError) — общее сообщение, один запрос', async () => {
  // Без флага fake-ui headless Chromium не может спросить разрешение и отвечает NotSupportedError.
  // Настоящий отказ пользователя здесь воспроизвести нельзя — его имена ошибок проверены выше подменой.
  const br = await chromium.launch({ args: ['--use-fake-device-for-media-stream'] });
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await ctx.addInitScript(CAM_PROBE);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  await page.click('[data-intent="hand"]');
  await page.waitForFunction(() => /не удалось включить камеру/.test(document.getElementById('answer').textContent));
  assert.equal(await page.evaluate(() => window.__cam.calls), 1);
  assert.equal(await page.isVisible('#camPanel'), false);
  assert.deepEqual(errors, []);
  await br.close();
});

// ---------- Основные функции после изменений ----------

test('основные функции на телефоне: время, справка, язык, погода без города, стоп, «Говорить»', async () => {
  const { ctx, page } = await openPage({ ua: ANDROID_UA });
  await page.click('[data-intent="time"]');
  await page.waitForFunction(() => /^Сейчас \d\d:\d\d/.test(document.getElementById('answer').textContent));
  await ask(page, 'что ты умеешь');
  await page.waitForFunction(() => /Скажите, например/.test(document.getElementById('answer').textContent));
  await page.click('#langBtn');
  assert.equal(await page.textContent('#talkLabel'), 'Сөйлеу');
  await page.click('[data-intent="time"]');
  await page.waitForFunction(() => /^Қазір/.test(document.getElementById('answer').textContent));
  await page.click('#langBtn');
  assert.equal(await page.textContent('#talkLabel'), 'Говорить');
  await page.click('#stopBtn');
  await page.click('#talkBtn'); // распознавание речи в headless может отсутствовать — главное, без ошибок
  assert.deepEqual(page.errors, []);
  await ctx.close();
});
