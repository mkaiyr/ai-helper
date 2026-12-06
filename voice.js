/* Речь Алии, кроме системного синтезатора: нормализация текста и казахский голос.
 *
 *  1. Нормализация (числа, знаки, сокращения → слова): lib/normalize-kk.mjs и lib/normalize-ru.mjs.
 *  2. Казахский голос Raya или Iseke, если пользователь выбрал его в настройках:
 *     - постоянные фразы интерфейса — заранее записанные файлы voices/kk-<голос>/<id>.mp3 (ISSAI high);
 *     - любой другой текст — Piper x_low прямо в браузере (lib/piper-worker.mjs, без интернета после загрузки);
 *     - если ни то, ни другое недоступно — приложение читает системным голосом (решает app.js).
 *  Все загруженные файлы лежат в кэше браузера aliya-media; обновление приложения его не удаляет.
 */
(() => {
  'use strict';
  const MEDIA = 'aliya-media';
  const VOICES = ['raya', 'iseke'];
  const { clipKey, clipId } = window.AliyaClip;

  // ---------- Нормализация ----------
  let normKk = null, normRu = null;
  const normReady = Promise.all([import('./lib/normalize-kk.mjs'), import('./lib/normalize-ru.mjs')])
    .then(([k, r]) => { normKk = k.normalizeKk; normRu = r.normalizeRu; })
    .catch(() => {});
  function normalize(text, lang) {
    const fn = lang === 'kk' ? normKk : normRu;
    if (!fn) return text;
    try { return fn(text); } catch (_) { return text; }
  }

  // ---------- Кэш файлов ----------
  async function cachedResponse(path) {
    const url = new URL(path, document.baseURI).href;
    let cache = null;
    try { cache = await caches.open(MEDIA); } catch (_) {}
    const hit = cache && await cache.match(url);
    if (hit) return hit;
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error('http ' + res.status);
    if (cache) { try { await cache.put(url, res.clone()); } catch (_) {} }
    return res;
  }
  async function inCache(path) {
    try { return !!(await (await caches.open(MEDIA)).match(new URL(path, document.baseURI).href)); } catch (_) { return false; }
  }

  // ---------- Заранее записанные фразы ----------
  // Список записанных фраз грузится только когда выбран казахский голос (файл лежит в кэше оболочки).
  let clipIds = null, clipsLoading = null;
  function clipsReady() {
    if (!clipsLoading) {
      clipsLoading = fetch(new URL('voices/clips.json', document.baseURI)).then(r => r.json())
        .then(d => { clipIds = new Set(Object.keys(d.clips)); }).catch(() => { clipIds = null; clipsLoading = null; });
    }
    return clipsLoading;
  }
  const hasClip = text => !!clipIds && clipIds.has(clipId(text));

  // ---------- Piper в Web Worker ----------
  const piper = { worker: null, voice: null, state: 'none', loading: null, seq: 0, pending: new Map() };
  function worker() {
    if (piper.worker) return piper.worker;
    const w = new Worker(new URL('lib/piper-worker.mjs', document.baseURI), { type: 'module' });
    w.onmessage = ({ data }) => {
      const p = piper.pending.get(data.id ?? 'load');
      if (!p) return;
      piper.pending.delete(data.id ?? 'load');
      if (data.type === 'error') p.reject(Object.assign(new Error(data.message), { code: data.code }));
      else p.resolve(data);
    };
    w.onerror = () => { piper.state = 'error'; for (const p of piper.pending.values()) p.reject(new Error('worker')); piper.pending.clear(); };
    piper.worker = w;
    return w;
  }
  const call = (msg, id) => new Promise((resolve, reject) => { piper.pending.set(id, { resolve, reject }); worker().postMessage(msg); });

  async function isDownloaded(voice) {
    return (await inCache(`models/kk-${voice}.onnx`)) && (await inCache('vendor/ort/ort-wasm-simd-threaded.wasm'));
  }

  /** Подготовить голос: загрузить (если нужно) и запустить модель. onDownload — вызывается, если идёт загрузка из сети. */
  function prepare(voice, { onDownload } = {}) {
    if (!VOICES.includes(voice)) return Promise.reject(new Error('voice'));
    clipsReady();
    if (piper.state === 'ready' && piper.voice === voice) return Promise.resolve();
    if (piper.loading && piper.voice === voice) return piper.loading;
    if (typeof Worker !== 'function' || typeof WebAssembly !== 'object') {
      piper.state = 'error';
      return Promise.reject(Object.assign(new Error('unsupported'), { code: 'unsupported' }));
    }
    piper.voice = voice; piper.state = 'loading';
    const run = (async () => {
      if (!(await isDownloaded(voice)) && onDownload) onDownload();
      await call({ type: 'load', voice }, 'load');
      piper.state = 'ready';
      // Второй голос не храним: 28 МБ на телефоне лишние.
      try {
        const cache = await caches.open(MEDIA);
        for (const other of VOICES) if (other !== voice) {
          await cache.delete(new URL(`models/kk-${other}.onnx`, document.baseURI).href);
          await cache.delete(new URL(`models/kk-${other}.json`, document.baseURI).href);
        }
      } catch (_) {}
    })();
    piper.loading = run.catch(e => { piper.state = 'error'; throw e; }).finally(() => { if (piper.loading === wrapped) piper.loading = null; });
    const wrapped = piper.loading;
    return wrapped;
  }

  // ---------- Воспроизведение ----------
  let ctx = null;
  const play = { token: 0, sources: new Set(), gain: null };
  function setAudioContext(ac) { ctx = ac; }
  function stop() {
    play.token++;
    for (const s of play.sources) { try { s.stop(); } catch (_) {} }
    play.sources.clear();
  }
  function playBuffer(buf, token, { volume, rate }) {
    return new Promise(resolve => {
      if (token !== play.token || !ctx) return resolve(false);
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      g.gain.value = volume;
      src.buffer = buf;
      src.playbackRate.value = rate;
      src.connect(g).connect(ctx.destination);
      play.sources.add(src);
      src.onended = () => { play.sources.delete(src); resolve(token === play.token); };
      src.start();
    });
  }
  function pcmBuffer(pcm, rate) {
    const buf = ctx.createBuffer(1, Math.max(1, pcm.length), rate);
    buf.copyToChannel(pcm, 0);
    return buf;
  }
  async function clipBuffer(voice, text) {
    const res = await cachedResponse(`voices/kk-${voice}/${clipId(text)}.mp3`);
    const data = await res.arrayBuffer();
    return new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject));
  }
  function synthBuffer(text, rate) {
    const id = ++piper.seq;
    return call({ type: 'synth', id, text, lengthScale: 1 / rate }, id).then(d => pcmBuffer(d.pcm, d.rate));
  }

  /** Можно ли прочитать эти фрагменты своим казахским голосом прямо сейчас (без системного синтезатора)? */
  function canSpeakKk(chunks, voice) {
    if (!ctx || !VOICES.includes(voice)) return false;
    if (piper.state === 'ready' && piper.voice === voice) return true;
    return chunks.every(hasClip);
  }

  /**
   * Прочитать фрагменты казахским голосом. Каждый фрагмент звучит один раз; следующий готовится,
   * пока звучит текущий. Возвращает true, если дочитано до конца, false — если прервано stop().
   */
  async function speakKk(chunks, { voice, rate = 1, volume = 1 }) {
    stop();
    const token = play.token;
    if (ctx && ctx.state === 'suspended') { try { await ctx.resume(); } catch (_) {} }
    const make = text => (hasClip(text) ? clipBuffer(voice, text).catch(() => synthBuffer(text, rate))
      : synthBuffer(text, rate));
    // Piper сам нормализует текст в worker; для записанных фраз нормализация была при сборке.
    const clipRate = Math.min(1.25, Math.max(0.8, rate));
    let nextBuf = make(chunks[0]);
    for (let i = 0; i < chunks.length; i++) {
      let buf;
      try { buf = await nextBuf; } catch (e) { if (token !== play.token) return false; throw e; }
      if (token !== play.token) return false;
      if (i + 1 < chunks.length) { nextBuf = make(chunks[i + 1]); nextBuf.catch(() => {}); }
      const ok = await playBuffer(buf, token, { volume, rate: hasClip(chunks[i]) ? clipRate : 1 });
      if (!ok) return false;
    }
    return true;
  }

  window.AliyaVoice = {
    VOICES, normalize, normReady, clipsReady, hasClip, clipKey, isDownloaded, prepare,
    canSpeakKk, speakKk, stop, setAudioContext,
    get state() { return piper.state; }, get voice() { return piper.voice; }
  };
})();
