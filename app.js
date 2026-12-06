/* Алия — голосовой помощник для незрячих и слабовидящих (русский и казахский). */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const STORE = 'aliya_v2';
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const I18N = window.I18N;

  // ---------- Настройки ----------
  const cfg = {
    key: '', model: 'gemini-2.5-flash', city: '', rate: 1.0, voices: {}, lang: 'ru',
    speechMode: 'tts', handsFree: false, wakeWord: true, vibrate: true, sounds: true, sosPhone: '',
    installDismissed: false, volume: 1.0, consent: false, kkCloudStt: false
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
    if (saved && typeof saved === 'object') Object.assign(cfg, saved);
  } catch (_) {}
  if (!I18N[cfg.lang]) cfg.lang = 'ru';
  if (!cfg.voices || typeof cfg.voices !== 'object') cfg.voices = {};
  if (!(cfg.volume >= 0.2 && cfg.volume <= 1)) cfg.volume = 1.0;
  const saveCfg = () => { try { localStorage.setItem(STORE, JSON.stringify(cfg)); } catch (_) {} };
  const L = () => I18N[cfg.lang];

  const st = {
    busy: false, speaking: false, listening: false, rec: null, recMode: null,
    awakeUntil: 0, lastAnswer: '', history: [], task: 0, pendingFind: false, warnedVoice: false, noKeyAt: 0, handsPaused: false,
    pendingConfirm: null, pendingConsent: null
  };

  // ---------- Обратная связь: статус, вибрация, звуки ----------
  function setStatus(t) { $('status').textContent = t; }
  function setBodyState() {
    document.body.classList.toggle('listening', st.listening);
    document.body.classList.toggle('busy', st.busy);
    document.body.classList.toggle('speaking', st.speaking);
    $('talkLabel').textContent = st.listening ? L().talkListening : L().talk;
    $('talkHint').textContent = st.listening ? L().talkHintListening : L().talkHint;
    $('answerPanel').setAttribute('aria-busy', String(st.busy));
    busyFeedback(st.busy);
  }

  // «Операция выполняется»: через 0,7 с — сигнал (или «Думаю…» экранному диктору), затем тихое тиканье
  // каждые 2,5 с и один раз, через 10 с, — «Всё ещё работаю…». Мгновенные ответы (время) ничего не издают.
  let busyTimers = [];
  function busyFeedback(on) {
    if (!on) { busyTimers.forEach(t => clearTimeout(t) || clearInterval(t)); busyTimers = []; return; }
    if (busyTimers.length) return;
    busyTimers.push(setTimeout(() => {
      if (!st.busy) return;
      if (cfg.speechMode === 'reader') notify(L().thinking); else earcon.think();
      busyTimers.push(setInterval(() => { if (st.busy && !st.speaking) earcon.tick(); }, 2500));
    }, 700));
    busyTimers.push(setTimeout(() => { if (st.busy && !st.speaking) notify(L().busyLong); }, 10000));
  }
  function buzz(p) { if (cfg.vibrate && navigator.vibrate) { try { navigator.vibrate(p); } catch (_) {} } }

  let actx = null;
  function unlockAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!actx && AC) { try { actx = new AC(); } catch (_) {} }
    if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
    if (actx && window.AliyaVoice) AliyaVoice.setAudioContext(actx);
    // iPhone: без этого звук Web Audio (казахский голос) глушится переключателем «бесшумно».
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (_) {}
  }
  function tone(freqs, dur = 0.09) {
    if (!cfg.sounds || !actx) return;
    let t = actx.currentTime;
    for (const f of freqs) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.2 * cfg.volume), t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
      t += dur;
    }
  }
  // Каждое событие — свой короткий сигнал и (на Android) свой рисунок вибрации.
  const earcon = {
    listen: () => { tone([660, 990]); buzz(40); },
    stopListen: () => tone([990, 660]),
    think: () => tone([520], 0.06),
    tick: () => tone([440], 0.03),
    done: () => tone([880], 0.07),
    error: () => { tone([300, 220], 0.14); buzz([80, 60, 80]); },
    offline: () => { tone([500, 350, 250], 0.12); buzz([150, 80, 150, 80, 150]); },
    online: () => { tone([400, 600, 800], 0.08); buzz(60); },
    camOn: () => { tone([700, 1050], 0.05); buzz(30); },
    camOff: () => tone([1050, 700], 0.05),
    update: () => tone([600, 900, 600], 0.08)
  };

  // Короткие сообщения о состоянии идут ОДНИМ путём — через speak(): голосом Алии или, в режиме
  // экранного диктора, через live-регион. Одно и то же сообщение за 4 с не повторяется.
  let lastNotice = { text: '', at: 0 };
  function notify(text) {
    if (!text) return;
    const now = Date.now();
    if (text === lastNotice.text && now - lastNotice.at < 4000) return;
    lastNotice = { text, at: now };
    speak(text, { show: false });
  }
  // Сообщение, которое не должно перебивать ответ или микрофон: ждём, пока Алия освободится (до 30 с).
  function notifyWhenIdle(text, waited = 0) {
    if (!st.busy && !st.speaking && !st.listening) return notify(text);
    if (waited < 30000) setTimeout(() => notifyWhenIdle(text, waited + 500), 500);
  }

  // ---------- Речь ----------
  // Ответ делится на фразы: так Chrome не обрывает длинную речь,
  // а микрофон включается только после того, как Алия договорила (иначе она слышит сама себя).
  function splitText(text) {
    const parts = text.replace(/[*#_`]+/g, '').match(/[^.!?…\n]+[.!?…]*\s*/g) || [text];
    const out = [];
    let buf = '';
    for (const p of parts) {
      if ((buf + p).length > 220 && buf) { out.push(buf.trim()); buf = ''; }
      buf += p;
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
  }

  function allVoices() {
    return ('speechSynthesis' in window && speechSynthesis.getVoices()) || [];
  }
  function pickVoice() {
    const voices = allVoices();
    const lang = cfg.lang;
    const chosen = voices.find(v => v.voiceURI === cfg.voices[lang]);
    if (chosen) return chosen;
    const own = voices.find(v => v.lang.toLowerCase().startsWith(lang));
    if (own) return own;
    // Казахского голоса часто нет — читаем русским голосом (кириллица звучит близко).
    return voices.find(v => /^ru/i.test(v.lang)) || null;
  }

  let speakToken = 0;
  function stopSpeaking() {
    speakToken++;
    if (window.AliyaVoice) AliyaVoice.stop();
    if ('speechSynthesis' in window) { try { speechSynthesis.cancel(); } catch (_) {} }
    st.speaking = false; setBodyState();
  }

  function speak(text, { show = true } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return Promise.resolve();
    if (show) { $('answer').textContent = clean; st.lastAnswer = clean; }

    // Режим экранного диктора: текст уходит в live-регион, его читает TalkBack / VoiceOver / NVDA.
    if (cfg.speechMode === 'reader' || !('speechSynthesis' in window)) {
      const sr = $('sr');
      sr.textContent = '';
      setTimeout(() => { sr.textContent = clean; }, 60);
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(afterTurn, Math.min(20000, 1500 + clean.length * 70));
      return Promise.resolve();
    }

    const wasSpeaking = speechSynthesis.speaking || speechSynthesis.pending;
    stopSpeaking();
    stopListening();
    const my = ++speakToken;
    st.speaking = true; setBodyState();

    // Свой казахский голос (Raya / Iseke): записанные фразы и Piper в браузере.
    const kkOwn = ownKkVoice();
    if (kkOwn) {
      const parts = splitText(clean);
      if (AliyaVoice.canSpeakKk(parts, kkOwn)) {
        return AliyaVoice.speakKk(parts, { voice: kkOwn, rate: cfg.rate, volume: cfg.volume })
          .catch(() => 'failed')
          .then(done => {
            if (my !== speakToken) return;
            if (done === 'failed') { // модель не смогла — договариваем системным голосом
              st.speaking = false;
              return speakSystem(clean, my, wasSpeaking);
            }
            st.speaking = false; setBodyState();
            afterTurn();
          });
      }
    }
    return speakSystem(clean, my, wasSpeaking);
  }

  function ownKkVoice() {
    if (cfg.lang !== 'kk' || !window.AliyaVoice) return null;
    const m = /^piper:([a-z]+)$/.exec(cfg.voices.kk || '');
    return m && AliyaVoice.VOICES.includes(m[1]) ? m[1] : null;
  }

  function speakSystem(clean, my, wasSpeaking) {
    let text;
    st.speaking = true; setBodyState();
    const voice = pickVoice();
    if (cfg.lang === 'kk' && voice && !/^kk/i.test(voice.lang) && !ownKkVoice() && !st.warnedVoice && L().noLangVoice) {
      st.warnedVoice = true;
      text = L().noLangVoice + ' ' + clean;
    } else text = clean;

    return new Promise(resolve => {
      const chunks = splitText(text);
      let i = 0;
      const finish = () => {
        st.speaking = false; setBodyState();
        resolve();
        afterTurn();
      };
      const next = () => {
        if (my !== speakToken) return resolve();
        if (i >= chunks.length) return finish();
        // Синтезатору — текст с числами и знаками словами; на экране остаётся исходный.
        const u = new SpeechSynthesisUtterance(window.AliyaVoice ? AliyaVoice.normalize(chunks[i++], cfg.lang) : chunks[i++]);
        u.lang = voice ? voice.lang : (cfg.lang === 'kk' ? 'kk-KZ' : 'ru-RU');
        u.rate = cfg.rate;
        u.volume = cfg.volume; // на iPhone Safari не учитывается — там громкость кнопками телефона
        if (voice) u.voice = voice;
        let moved = false, wd = null;
        const go = () => { if (!moved) { moved = true; clearTimeout(wd); next(); } };
        u.onend = go;
        u.onerror = go;
        // Сторож: если браузер не прислал onend, ждём, пока речь действительно закончится.
        const limit = (u.text.length * 110) / cfg.rate + 4000;
        const started = Date.now();
        const check = () => {
          if (moved) return;
          if (speechSynthesis.speaking && Date.now() - started < limit * 3) wd = setTimeout(check, 700);
          else go();
        };
        wd = setTimeout(check, limit);
        speechSynthesis.speak(u);
      };
      // После cancel() Chrome иногда «теряет» следующую фразу — небольшая пауза это лечит.
      setTimeout(next, wasSpeaking ? 120 : 0);
    });
  }

  // ---------- Распознавание речи ----------
  const WAKE = /(?:^|\s)(алия|әлия|алие|алию|алиё|алла|алина|аля|aliya|alia)[\s,.!?]*/i;

  // ---------- Облачное распознавание (запасной путь) ----------
  // Нужен там, где браузер не распознаёт казахский (iPhone Safari: kk-KZ нет) или распознавания нет вовсе.
  // Запись — WAV 16 кГц моно (до 12 с, ≈ 380 КБ): этот формат Gemini принимает везде. Запись останавливается
  // сама после паузы в речи. Только по нажатию кнопки: постоянное прослушивание через облако не делаем —
  // это отправляло бы в Google всё, что звучит рядом, и быстро расходовало бы бесплатный лимит.
  const useCloudStt = () => !Rec || st.cloudStt || (cfg.lang === 'kk' && cfg.kkCloudStt);

  function encodeWav(chunks, inRate) {
    const outRate = 16000, ratio = inRate / outRate;
    let total = 0;
    for (const c of chunks) total += c.length;
    const n = Math.floor(total / ratio);
    const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, outRate, true); v.setUint32(28, outRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    // простое усреднение при понижении частоты
    const all = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { all.set(c, off); off += c.length; }
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * ratio), b = Math.min(total, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = a; j < b; j++) sum += all[j];
      const x = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    return new Uint8Array(buf);
  }
  function bytesToB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  // Можно ли сразу слушать ответ, не вызвав сообщение «нет распознавания»?
  function canListenNow() {
    if (!useCloudStt()) return Boolean(Rec);
    return canAI() && cfg.consent && Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
      Boolean(window.AudioContext || window.webkitAudioContext);
  }

  async function startCloudListening(mode) {
    const T = L();
    if (mode !== 'ptt') { cfg.handsFree = false; saveCfg(); fillSettings(); speak(T.sttNoHands); return; }
    if (!canAI()) { speak(Rec ? T.noRecKk : T.noRec); return; }
    if (!cfg.consent) { st.pendingConsent = { intent: 'listenCloud' }; showConsent(true); speak(T.consentAsk); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { speak(T.noRec); return; }
    if (!isOnline()) { earcon.error(); notify(T.netNeeded + '.'); return; }
    unlockAudio();
    if (!actx) { speak(T.noRec); return; }
    clearTimeout(resumeTimer);
    const job = { cancelled: false, done: false };
    st.rec = { abort: () => { job.cancelled = true; finish(); }, stop: () => finish() };
    st.listening = true; st.recMode = mode; setBodyState();
    let stream, src, proc, mute;
    const chunks = [];
    let started = Date.now(), speechAt = 0, lastVoice = 0, noise = 0, frames = 0;
    function cleanup() {
      try { proc && proc.disconnect(); src && src.disconnect(); mute && mute.disconnect(); } catch (_) {}
      if (stream) stream.getTracks().forEach(t => t.stop());
    }
    async function finish() {
      if (job.done) return;
      job.done = true;
      cleanup();
      st.listening = false; st.rec = null; st.recMode = null; setBodyState();
      $('heard').textContent = '';
      if (job.cancelled) { afterTurn(); return; }
      earcon.stopListen();
      if (!speechAt) { st.pendingFind = false; setStatus(T.noSpeech); afterTurn(); return; }
      const wav = encodeWav(chunks, actx.sampleRate);
      setStatus(T.recognizing);
      st.busy = true; setBodyState();
      let text = '';
      try {
        text = String(await gemini({ kind: 'stt', audio: { mime: 'audio/wav', data: bytesToB64(wav) }, history: false }) || '').trim();
      } catch (e) {
        st.busy = false; setBodyState();
        earcon.error();
        speak(e.message === 'CONSENT' ? T.consentAsk : T.errPrefix + (e.message === 'NO_KEY' ? T.noKeyShort : e.message) + '.');
        return;
      }
      st.busy = false; setBodyState();
      text = text.replace(/^["«]|["»]$/g, '').trim();
      if (!text) { st.pendingFind = false; setStatus(T.noSpeech); speak(T.noSpeech, { show: false }); return; }
      if (st.pendingFind) { st.pendingFind = false; handleCommand({ intent: 'find', arg: text, text }); }
      else handleCommand(text);
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (e) {
      job.done = true;
      st.listening = false; st.rec = null; st.recMode = null; setBodyState();
      earcon.error();
      speak(T.micDenied);
      return;
    }
    if (job.cancelled) { cleanup(); return; }
    if (actx.state === 'suspended') { try { await actx.resume(); } catch (_) {} }
    src = actx.createMediaStreamSource(stream);
    proc = actx.createScriptProcessor(4096, 1, 1);
    mute = actx.createGain(); mute.gain.value = 0;
    proc.onaudioprocess = ev => {
      if (job.done) return;
      const data = ev.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(data));
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      const now = Date.now();
      if (now - started < 250) return; // не принимать сигнал «слушаю» за речь
      frames++;
      if (frames <= 3) { noise = Math.max(noise, rms); return; } // первые ~0,3 с — уровень шума
      const voiced = rms > Math.max(0.015, noise * 2.5);
      if (voiced) { lastVoice = now; if (!speechAt) speechAt = now; }
      if (speechAt && now - lastVoice > 1200) finish();      // пауза после речи
      else if (!speechAt && now - started > 6000) finish();  // так и не заговорили
      else if (now - started > 12000) finish();              // не длиннее 12 секунд
    };
    src.connect(proc); proc.connect(mute); mute.connect(actx.destination);
    started = Date.now();
    earcon.listen();
    setStatus(T.listening);
  }

  function startListening(mode) {
    if (useCloudStt()) { startCloudListening(mode); return; }
    if (st.listening || st.rec) return;
    clearTimeout(resumeTimer);
    const r = new Rec();
    r.lang = cfg.lang === 'kk' ? 'kk-KZ' : 'ru-RU';
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.continuous = mode === 'hands' && !isIOS;
    let handled = false;

    r.onstart = () => {
      st.listening = true; st.recMode = mode; setBodyState();
      if (mode === 'ptt') { earcon.listen(); setStatus(L().listening); }
      else setStatus(cfg.wakeWord ? L().listeningWake : L().listeningHands);
    };
    r.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const t = ((res[0] && res[0].transcript) || '').trim();
        if (!res.isFinal) { interim += t + ' '; continue; }
        if (!t || handled) continue;
        if (mode === 'ptt') {
          handled = true;
          $('heard').textContent = '';
          try { r.stop(); } catch (_) {}
          if (st.pendingFind) { st.pendingFind = false; handleCommand({ intent: 'find', arg: t, text: t }); }
          else handleCommand(t);
          return;
        }
        onHandsFree(t);
      }
      $('heard').textContent = interim.trim();
    };
    r.onerror = e => {
      if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) {
        handled = true;
        cfg.handsFree = false; saveCfg(); $('handsFree').checked = false;
        earcon.error();
        speak(L().micDenied);
      } else if (e.error === 'no-speech' && mode === 'ptt') {
        handled = true; st.pendingFind = false;
        setStatus(L().noSpeech);
        earcon.stopListen();
      } else if (e.error === 'network') {
        // Распознавание в Chrome облачное: без сети говорим об этом голосом, а не только строкой на экране.
        handled = true;
        st.handsPaused = true; // постоянный режим не перезапускает микрофон по кругу, пока нет сети
        setStatus(L().netNeeded);
        earcon.error();
        notify(L().netNeeded + '.');
      } else if (e.error === 'language-not-supported') {
        // Браузер не знает казахского (iPhone Safari) — переходим на облачное распознавание до конца сеанса.
        handled = true;
        st.cloudStt = true;
        setTimeout(() => startCloudListening(mode), 300);
      }
    };
    r.onend = () => {
      st.listening = false; st.rec = null; st.recMode = null; setBodyState();
      $('heard').textContent = '';
      if (!handled && !st.busy && !st.speaking && !cfg.handsFree) setStatus(L().ready);
      afterTurn();
    };
    st.rec = r;
    try { r.start(); } catch (_) { st.rec = null; }
  }

  function stopListening() {
    if (st.rec) { try { st.rec.abort(); } catch (_) {} }
  }

  let resumeTimer = null;
  function afterTurn() {
    clearTimeout(resumeTimer);
    if (!cfg.handsFree || st.busy || st.speaking || st.listening || st.handsPaused) return;
    resumeTimer = setTimeout(() => {
      if (cfg.handsFree && !st.busy && !st.speaking && !st.listening && !document.hidden) startListening('hands');
    }, isIOS ? 500 : 300);
  }

  function onHandsFree(text) {
    if (st.busy || st.speaking) return;
    const m = text.match(WAKE);
    const awake = Date.now() < st.awakeUntil;
    if (cfg.wakeWord && !m && !awake) return;
    const rest = m ? text.slice(m.index + m[0].length).trim() : text;
    st.awakeUntil = Date.now() + 25000;
    stopListening();
    if (!rest) { earcon.listen(); speak(L().listenShort, { show: false }); return; }
    handleCommand(rest);
  }

  function onTalkButton() {
    unlockAudio();
    st.handsPaused = false;
    if (st.listening && st.recMode === 'ptt') { stopListening(); earcon.stopListen(); return; }
    stopAll(false);
    if (cfg.handsFree) {
      // В постоянном режиме кнопка просто «будит» Алию без слова «Алия».
      st.awakeUntil = Date.now() + 25000;
      earcon.listen();
      setStatus(L().listening);
      if (!st.listening) startListening('hands');
      return;
    }
    startListening('ptt');
  }

  // ---------- Камера ----------
  // gen — номер «сеанса» камеры: closeCamera() его увеличивает, и запоздавший getUserMedia
  // (например, приложение свернули, пока шёл запрос разрешения) сразу останавливает полученный поток.
  const cam = { stream: null, track: null, torch: false, wake: null, gen: 0, opening: null, autoClosed: false };

  function openCamera() {
    if (cam.stream) { $('camPanel').hidden = false; return Promise.resolve(); }
    if (!cam.opening) {
      const p = startCamera().finally(() => { if (cam.opening === p) cam.opening = null; });
      cam.opening = p;
    }
    return cam.opening;
  }

  // Ошибка getUserMedia → понятная фраза. Отказ в разрешении не повторяем другими вариантами:
  // браузер может снова показать запрос или молча отказать, а пользователь услышит лишнее.
  function camError(e) {
    const T = L(), n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return T.camDenied;
    if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return T.camBusy;
    if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') return T.camNone;
    return T.camFail;
  }
  const RETRYABLE = new Set(['OverconstrainedError', 'ConstraintNotSatisfiedError', 'NotFoundError', 'TypeError']);

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error(L().camNoApi);
    if (document.hidden) throw new Error(L().camHidden);
    const gen = cam.gen;
    const variants = [
      { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
      { video: { facingMode: 'environment' }, audio: false },
      { video: true, audio: false }
    ];
    let stream = null, err = null;
    for (const c of variants) {
      try { stream = await navigator.mediaDevices.getUserMedia(c); break; } catch (e) {
        err = e;
        if (!RETRYABLE.has(e && e.name)) break;
      }
    }
    if (!stream) throw new Error(camError(err));
    // Пока ждали разрешения, приложение свернули, ушли со страницы или нажали «Закрыть камеру».
    if (gen !== cam.gen || document.hidden) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
      throw new Error(L().camHidden);
    }
    cam.stream = stream;
    cam.track = stream.getVideoTracks()[0];
    // Система сама отключила камеру (звонок, другое приложение, отзыв разрешения).
    cam.track.addEventListener('ended', () => {
      if (cam.stream !== stream) return;
      closeCamera();
      if (!document.hidden) speak(L().camLost);
    });
    const v = $('video');
    v.srcObject = stream;
    $('camPanel').hidden = false;
    try { await v.play(); } catch (_) {}
    if (!v.videoWidth) {
      await new Promise(res => { v.addEventListener('loadedmetadata', res, { once: true }); setTimeout(res, 1500); });
    }
    // Даём автофокусу и экспозиции настроиться.
    await new Promise(r => setTimeout(r, 700));
    if (cam.stream !== stream) throw new Error(L().camHidden); // закрыли за эти доли секунды
    const caps = cam.track.getCapabilities ? cam.track.getCapabilities() : {};
    $('torchBtn').hidden = !caps.torch;
    keepAwake(true);
    earcon.camOn();
  }

  function closeCamera() {
    stopFind();
    cam.gen++;            // отменяет и ещё не завершившееся включение…
    cam.opening = null;   // …а следующая команда «открой камеру» начнёт новое, а не получит отменённое
    if (cam.stream) earcon.camOff();
    // Фокус был на кнопке внутри панели камеры — не теряем его вместе со скрытой панелью.
    if ($('camPanel').contains(document.activeElement)) $('talkBtn').focus();
    if (cam.stream) cam.stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
    cam.stream = cam.track = null; cam.torch = false;
    const v = $('video');
    try { v.pause(); } catch (_) {}
    v.srcObject = null;
    $('camPanel').hidden = true;
    $('torchBtn').setAttribute('aria-pressed', 'false');
    keepAwake(false);
  }

  async function setTorch(on) {
    if (!cam.track) return false;
    try {
      await cam.track.applyConstraints({ advanced: [{ torch: on }] });
      cam.torch = on;
      $('torchBtn').setAttribute('aria-pressed', String(on));
      return true;
    } catch (_) { return false; }
  }

  async function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator && !cam.wake) {
        cam.wake = await navigator.wakeLock.request('screen');
        cam.wake.addEventListener('release', () => { cam.wake = null; });
      }
      if (!on && cam.wake) { await cam.wake.release(); cam.wake = null; }
    } catch (_) {}
  }

  function grabFrame(maxW = 1280) {
    const v = $('video');
    if (!cam.stream || !v.videoWidth) throw new Error(L().camNotReady);
    const c = document.createElement('canvas');
    const scale = Math.min(1, maxW / v.videoWidth);
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(v, 0, 0, c.width, c.height);
    // Средняя яркость: чёрный кадр нет смысла отправлять в ИИ.
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 40) { sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114; n++; }
    return { canvas: c, brightness: n ? sum / n : 0 };
  }

  function localColor() {
    const { canvas } = grabFrame(640);
    const w = canvas.width, h = canvas.height;
    const d = canvas.getContext('2d').getImageData(Math.floor(w * .4), Math.floor(h * .4),
      Math.max(1, Math.floor(w * .2)), Math.max(1, Math.floor(h * .2))).data;
    let r = 0, g = 0, b = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    r /= n; g /= n; b /= n;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), dl = max - min, l = (max + min) / 2;
    let hue = 0;
    if (dl) {
      if (max === r) hue = (60 * ((g - b) / dl) + 360) % 360;
      else if (max === g) hue = 60 * ((b - r) / dl) + 120;
      else hue = 60 * ((r - g) / dl) + 240;
    }
    const C = L().colors;
    let name, chromatic = true;
    if (max < 40) { name = C.black; chromatic = false; }
    else if (dl < 22) { name = max > 210 ? C.white : max > 120 ? C.lightGray : C.darkGray; chromatic = false; }
    else if (hue < 12 || hue >= 345) name = C.red;
    else if (hue < 40) name = l < 110 ? C.brown : C.orange;
    else if (hue < 68) name = C.yellow;
    else if (hue < 160) name = C.green;
    else if (hue < 195) name = C.teal;
    else if (hue < 250) name = C.blue;
    else if (hue < 290) name = C.violet;
    else name = C.pink;
    if (chromatic && name !== C.brown) {
      if (l > 180) name = C.light + ' ' + name;
      else if (l < 70) name = C.dark + ' ' + name;
    }
    return L().colorAnswer(name);
  }

  // ---------- Gemini ----------
  // Инструкции для Gemini общие с сервером: lib/prompts.js (window.AliyaPrompts).
  const AP = window.AliyaPrompts;

  const hasKey = () => Boolean(cfg.key);

  // ---------- Сеть ----------
  // navigator.onLine === false надёжно значит «сети нет»; true — ещё не гарантия, поэтому
  // каждый запрос дополнительно ограничен по времени и ошибки переводятся в понятные слова.
  const isOnline = () => navigator.onLine !== false;
  function requireNet() { if (!isOnline()) throw new Error(L().needNet); }
  async function netJson(url, { timeout = 15000, failMsg } = {}) {
    requireConsent();
    requireNet();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    let res;
    try {
      res = await fetch(url, { signal: ctrl.signal });
    } catch (e) {
      throw new Error(e && e.name === 'AbortError' ? L().errTimeout : (isOnline() ? (failMsg || L().errOffline) : L().needNet));
    } finally { clearTimeout(timer); }
    if (!res.ok) throw new Error(failMsg || `HTTP ${res.status}`);
    try { return await res.json(); } catch (_) { throw new Error(failMsg || L().errUnknown); }
  }

  // ---------- Сервер Алии (общий ключ на Netlify) ----------
  // Если свой ключ не указан, запросы идут через /api/gemini. Пропуск (30 мин) и ключ подписи живут только
  // в памяти страницы. Сервер есть только в сборке для Netlify: tools/build.mjs добавляет <meta name="aliya-server">.
  // Без этой метки (локальный запуск) — «нужен ключ», как раньше, и никаких запросов к /api/.
  const server = {
    state: document.querySelector('meta[name="aliya-server"]') ? 'unknown' : 'none',
    token: '', key: null, exp: 0, getting: null
  };
  const canAI = () => hasKey() || server.state !== 'none';

  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const b64urlDecode = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

  async function serverToken(force) {
    if (!force && server.token && Date.now() < server.exp - 60000) return;
    if (server.getting) return server.getting;
    server.getting = (async () => {
      let res;
      try { res = await fetch('api/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); }
      catch (_) { throw new Error(isOnline() ? L().errOffline : L().needNet); }
      if (res.status === 404 || res.status === 405) { server.state = 'none'; throw new Error('NO_KEY'); }
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(serverError(res.status, d.error));
      server.token = d.token; server.exp = d.exp; server.state = 'ok';
      server.key = await crypto.subtle.importKey('raw', b64urlDecode(d.key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    })().finally(() => { server.getting = null; });
    return server.getting;
  }

  function serverError(status, code) {
    const T = L();
    if (status === 429) return code === 'provider' || code === 'global' || code === 'month' ? T.limitService : code === 'minute' ? T.errLimit : T.limitDay;
    if (code === 'nokey' || code === 'provider_auth' || code === 'misconfigured') return T.serverOff;
    if (status === 413 || code === 'image' || code === 'audio') return T.errTooBig;
    return T.serverFail;
  }

  async function serverCall(body, signal, retried) {
    await serverToken();
    const text = JSON.stringify(body);
    const ts = String(Date.now());
    const nonce = b64url(crypto.getRandomValues(new Uint8Array(18)));
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('');
    const sig = b64url(await crypto.subtle.sign('HMAC', server.key, new TextEncoder().encode(`${ts}|${nonce}|${digest}`)));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 35000);
    if (signal) signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    let res;
    try {
      res = await fetch('api/gemini', {
        method: 'POST', body: text, signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'X-Aliya-Token': server.token, 'X-Aliya-Ts': ts, 'X-Aliya-Nonce': nonce, 'X-Aliya-Sig': sig }
      });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw new Error(e.name === 'AbortError' ? L().errTimeout : (isOnline() ? L().errOffline : L().needNet));
    } finally { clearTimeout(timer); }
    if (res.status === 404) { server.state = 'none'; throw new Error('NO_KEY'); }
    const d = await res.json().catch(() => ({}));
    if (res.status === 401 && !retried) { server.token = ''; return serverCall(body, signal, true); } // пропуск истёк
    if (!res.ok) throw new Error(serverError(res.status, d.error));
    return d;
  }

  const jpeg = canvas => canvas.toDataURL('image/jpeg', 0.85).split(',')[1];

  /**
   * Запрос к Gemini. kind: chat | vision (task) | find | stt (audio). Возвращает текст;
   * для chat с tools — может вернуть { call: { name, args } } (модель предлагает камеру или GPS).
   * Со своим ключом — напрямую в Google; без ключа — через сервер Алии. Ни в каком случае не переключается
   * на платное: при исчерпании лимита — понятная ошибка.
   */
  async function gemini({ kind = 'chat', text = '', task = null, image = null, audio = null, history = true, tools = false, signal = null }) {
    if (!canAI()) throw new Error('NO_KEY');
    await requireConsent();
    requireNet();
    const hist = history ? st.history.slice(-8).map(h => ({ role: h.role, text: h.text })) : [];
    if (!hasKey()) {
      const body = { kind, lang: cfg.lang };
      if (kind !== 'stt') body.text = text;
      if (image) body.image = jpeg(image);
      if (kind === 'vision') body.task = task;
      if (audio) body.audio = audio;
      if (hist.length && (kind === 'chat' || kind === 'vision')) body.history = hist;
      if (tools) body.tools = true;
      const d = await serverCall(body, signal);
      if (d.call) return { call: d.call };
      if (!d.text && kind !== 'stt') throw new Error(L().errEmpty);
      return d.text || '';
    }
    return geminiDirect({ kind, text, task, image, audio, hist, tools, signal }, cfg.model);
  }

  async function geminiDirect(q, model) {
    const { kind, text, task, image, audio, hist, tools, signal } = q;
    let parts;
    if (kind === 'chat') parts = [{ text }];
    if (kind === 'vision') parts = [{ text: AP.visionText(task, text) }];
    if (kind === 'find') parts = [{ text: AP.findText(text) }];
    if (kind === 'stt') parts = [{ text: AP.STT[cfg.lang] }, { inline_data: { mime_type: audio.mime, data: audio.data } }];
    if (image) parts.push({ inline_data: { mime_type: 'image/jpeg', data: jpeg(image) } });
    const json = kind === 'find';
    const contents = [...(kind === 'find' || kind === 'stt' ? [] : hist.map(h => ({ role: h.role, parts: [{ text: h.text }] }))), { role: 'user', parts }];
    const generationConfig = { temperature: kind === 'stt' ? 0 : 0.4, maxOutputTokens: json ? 250 : 1000 };
    if (json) generationConfig.responseMimeType = 'application/json';
    if (/2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const body = { system_instruction: { parts: [{ text: kind === 'stt' ? AP.STT[cfg.lang] : AP.systemFor(cfg.lang) }] }, contents, generationConfig };
    if (tools) body.tools = AP.TOOLS;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 35000);
    if (signal) signal.addEventListener('abort', () => ctrl.abort(), { once: true });
    let res;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw new Error(e.name === 'AbortError' ? L().errTimeout : L().errOffline);
    } finally { clearTimeout(timer); }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data.error && data.error.message) || '';
      // Модель устарела или указана с ошибкой — пробуем актуальный псевдоним.
      if (res.status === 404 && model !== 'gemini-flash-latest') return geminiDirect(q, 'gemini-flash-latest');
      if ((res.status === 400 || res.status === 403) && /api key|API_KEY/i.test(msg)) throw new Error(L().errKey);
      if (res.status === 429) throw new Error(L().errLimit);
      throw new Error(msg || `HTTP ${res.status}`);
    }
    const outParts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    const call = outParts.find(p => p.functionCall);
    if (call) return { call: { name: call.functionCall.name, args: call.functionCall.args || {} } };
    const out = outParts.map(p => p.text || '').join(' ').trim();
    if (!out && kind !== 'stt') throw new Error(L().errEmpty);
    return out;
  }

  // ---------- Согласие на обработку в облаке ----------
  // Фото с камеры, записи голоса и вопросы уходят в Google Gemini; координаты — в OpenStreetMap и Open-Meteo.
  // Без согласия эти функции не работают; время, цвет без сети, заряд, SOS и настройки — работают.
  function requireConsent() {
    if (cfg.consent) return Promise.resolve();
    showConsent(true);
    throw new Error('CONSENT');
  }
  function showConsent(show) {
    $('consentCard').hidden = !show;
  }
  function giveConsent() {
    cfg.consent = true; saveCfg(); showConsent(false); fillSettings();
    const pending = st.pendingConsent;
    st.pendingConsent = null;
    if (pending && pending.intent === 'listenCloud') startListening('ptt');
    else if (pending) handleCommand(pending);
    else speak(L().consentGiven);
  }
  function revokeConsent() {
    cfg.consent = false; saveCfg(); fillSettings();
    speak(L().consentRevoked);
  }

  function remember(user, model) {
    st.history.push({ role: 'user', text: user }, { role: 'model', text: model });
    if (st.history.length > 16) st.history = st.history.slice(-16);
  }

  async function vision(kind, userText, retried = false) {
    if (canAI() && !isOnline() && kind !== 'color') throw new Error(L().needNet);
    if (canAI() && !cfg.consent && kind !== 'color') requireConsent(); // не включаем камеру зря
    await openCamera();
    if (!canAI() || (kind === 'color' && !cfg.consent)) return kind === 'color' ? localColor() : L().noKey;
    if (!isOnline()) return L().offlineColor + localColor(); // только kind === 'color'
    earcon.think();
    const { canvas, brightness } = grabFrame();
    if (brightness < 18) {
      if (!retried && !cam.torch && !$('torchBtn').hidden && await setTorch(true)) {
        await new Promise(r => setTimeout(r, 800));
        return vision(kind, userText, true);
      }
      return L().dark;
    }
    let answer;
    try {
      answer = await gemini({ kind: 'vision', task: kind, text: userText, image: canvas });
    } catch (e) {
      if (e.message === 'NO_KEY' && kind === 'color') return localColor(); // сервера нет — цвет определяем сами
      throw e;
    }
    remember(userText, answer);
    return answer;
  }

  // ---------- Поиск предмета ----------
  let findCtrl = null, findTimer = null;
  function stopFind() {
    if (findCtrl) { findCtrl.abort(); findCtrl = null; }
    clearTimeout(findTimer);
  }

  async function findObject(what) {
    what = String(what || '').replace(/[?.!]+$/, '').trim();
    if (!what) return L().findAsk;
    if (!canAI()) return L().noKey;
    requireConsent();
    await openCamera();
    stopFind();
    const ctrl = findCtrl = new AbortController();
    const started = Date.now();
    const T = L();
    await speak(T.findStart(what));
    const loop = async () => {
      if (ctrl.signal.aborted) return;
      if (Date.now() - started > 90000) { stopFind(); speak(T.findFail(what)); return; }
      try {
        const { canvas } = grabFrame(640);
        const raw = await gemini({ kind: 'find', text: what.slice(0, 100), image: canvas, history: false, signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        let r = {};
        try { r = JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()); } catch (_) {}
        if (r.found) {
          buzz([60, 40, 60]); earcon.done();
          const where = T.where[r.where] || '';
          const dist = T.dist[r.distance] || '';
          await speak(`${what}: ${where}, ${dist}. ${r.note || ''}`.replace(/\s+/g, ' ').replace(/,\s*\./, '.'));
          if (ctrl.signal.aborted) return;
          if (r.where === 'center' && (r.distance === 'hand' || r.distance === 'near')) { stopFind(); speak(T.findDone); return; }
        } else {
          tone([400], 0.05);
        }
      } catch (e) {
        if (ctrl.signal.aborted) return;
        stopFind(); speak(T.findStopped + e.message); return;
      }
      // Через общий сервер — реже: так поиск меньше расходует общий бесплатный лимит.
      if (!ctrl.signal.aborted) findTimer = setTimeout(loop, hasKey() ? 1500 : 3000);
    };
    loop();
    return null;
  }

  // ---------- Функции без ИИ ----------
  function getPosition() {
    return new Promise((res, rej) => {
      if (!navigator.geolocation) return rej(new Error(L().geoNo));
      navigator.geolocation.getCurrentPosition(res,
        e => rej(new Error(e.code === 1 ? L().geoDenied : L().geoFail)),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 });
    });
  }

  async function whereAmI() {
    const pos = await getPosition();
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    // Без сети адрес не найти, но координаты GPS есть — говорим их честно, без выдуманного адреса.
    if (!isOnline()) return L().whereOffline(lat.toFixed(5), lon.toFixed(5), Math.round(accuracy));
    const data = await netJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&accept-language=${cfg.lang},ru`, { failMsg: L().addrFail });
    const a = data.address || {};
    const road = a.road || a.pedestrian || a.footway || '';
    const street = road && a.house_number ? `${road}, ${L().house} ${a.house_number}` : road;
    const area = a.suburb || a.neighbourhood || a.quarter || '';
    const city = a.city || a.town || a.village || '';
    const place = [street, area, city].filter(Boolean).join('. ');
    if (!place) return L().noAddr;
    return L().youAreHere(place) + (accuracy > 60 ? L().lowAcc(Math.round(accuracy)) : '');
  }

  function wmo(c) {
    const W = L().wmo;
    return c === 0 ? W[0] : c <= 2 ? W[1] : c === 3 ? W[2] : c <= 48 ? W[3] : c <= 57 ? W[4]
      : c <= 67 ? W[5] : c <= 77 ? W[6] : c <= 82 ? W[7] : c <= 86 ? W[8] : W[9];
  }

  async function weather() {
    requireNet(); // не ждём геолокацию, если погоду всё равно не получить
    let lat, lon, name = '';
    if (cfg.city) {
      const g = await netJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cfg.city)}&count=1&language=${cfg.lang}`, { failMsg: L().noWeather });
      const p = g.results && g.results[0];
      if (!p) throw new Error(L().cityNotFound(cfg.city));
      ({ latitude: lat, longitude: lon, name } = p);
    } else {
      const pos = await getPosition();
      lat = pos.coords.latitude; lon = pos.coords.longitude;
    }
    const w = await netJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=1&wind_speed_unit=ms&timezone=auto`, { failMsg: L().noWeather });
    const c = w.current, d = w.daily;
    if (!c) throw new Error(L().noWeather);
    const R = Math.round;
    let s = L().weatherNow(name, R(c.temperature_2m), R(c.apparent_temperature), wmo(c.weather_code), R(c.wind_speed_10m));
    const pr = d && d.precipitation_probability_max ? (d.precipitation_probability_max[0] ?? 0) : 0;
    if (d) s += L().weatherDay(R(d.temperature_2m_min[0]), R(d.temperature_2m_max[0]), pr);
    const code = c.weather_code;
    const rainy = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
    if (pr >= 50 && rainy) s += L().umbrella;
    return s;
  }

  function timeDate() {
    const n = new Date();
    const hm = n.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    if (cfg.lang === 'kk') {
      const T = L();
      return `Қазір сағат ${hm}. Бүгін ${n.getFullYear()} жылғы ${n.getDate()} ${T.months[n.getMonth()]}, ${T.weekdays[n.getDay()]}.`;
    }
    const date = n.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      .replace(/\s*г\.?$/, ' года');
    return `Сейчас ${hm}. Сегодня ${date}.`;
  }

  async function battery() {
    if (!navigator.getBattery) return L().noBattery;
    const b = await navigator.getBattery();
    return L().battery(Math.round(b.level * 100), b.charging);
  }

  const sosNumber = () => (cfg.sosPhone || '').replace(/[^\d+]/g, '');

  async function sos() {
    const phone = sosNumber();
    if (!phone) return L().noSosPhone;
    buzz([200, 100, 200]);
    let where = '';
    try {
      const p = await getPosition();
      where = ` ${L().sosHere} https://maps.google.com/?q=${p.coords.latitude.toFixed(6)},${p.coords.longitude.toFixed(6)}`;
    } catch (_) {}
    const body = encodeURIComponent(L().sosText + where);
    await speak(L().sosOpen);
    location.href = `sms:${phone}${isIOS ? '&' : '?'}body=${body}`;
    return null;
  }

  async function callClose() {
    const phone = sosNumber();
    if (!phone) return L().noSosPhone;
    await speak(L().callOpen);
    location.href = `tel:${phone}`;
    return null;
  }

  function changeVolume(d) {
    cfg.volume = Math.min(1, Math.max(0.2, Math.round((cfg.volume + d) * 10) / 10));
    saveCfg();
    return L().volume(Math.round(cfg.volume * 100)) + (isIOS ? L().volumeIos : '');
  }

  async function statusReport() {
    let mic = Rec ? 'ok' : 'none';
    try {
      if (Rec && navigator.permissions) {
        const p = await navigator.permissions.query({ name: 'microphone' });
        if (p.state === 'denied') mic = 'denied';
      }
    } catch (_) {}
    return L().statusReport({
      online: isOnline(), cam: Boolean(cam.stream), mic, reader: cfg.speechMode === 'reader',
      hands: cfg.handsFree, vibrate: cfg.vibrate, sounds: cfg.sounds,
      rate: Math.round(cfg.rate * 100), volume: Math.round(cfg.volume * 100), update: Boolean(upd.waiting)
    });
  }

  function changeRate(d) {
    cfg.rate = Math.min(1.8, Math.max(0.6, Math.round((cfg.rate + d) * 100) / 100));
    saveCfg();
    return L().rate(Math.round(cfg.rate * 100));
  }

  // ---------- Распознавание намерений (русский + казахский) ----------
  // Казахский — язык с порядком «объект + глагол», поэтому глагол часто стоит в конце фразы.
  const E = '(?:$|[\\s,.!?])'; // конец слова (\b не работает с кириллицей)
  const RX = (s) => new RegExp(s);
  const ROUTES = [
    ['stop', RX(`^(стоп|хватит|замолчи|тихо|тоқта|жетер|үндеме)${E}`)],
    ['langKk', RX(`(говори|отвечай|разговаривай) (по-казахски|на казахском)|^по-казахски${E}|қазақша сөйле|^қазақша${E}`)],
    ['langRu', RX(`(говори|отвечай|разговаривай) (по-русски|на русском)|^по-русски${E}|орысша сөйле|^орысша${E}`)],
    ['repeat', RX(`повтори${E}|қайтала`)],
    ['slower', RX('(говори |сөйле )?(помедленнее|медленнее)|баяу сөйле|баяуырақ|ақырын сөйле')],
    ['faster', RX('говори быстрее|^быстрее|жылдам сөйле|жылдамырақ|тезірек сөйле')],
    // Настройки голосом (этап J): всё, что есть на экране настроек в виде переключателей
    ['louder', RX('громче|қаттырақ|дауысты (көтер|қатт)|дыбысты (көбейт|көтер)')],
    ['quieter', RX('(^|\\s)(по)?тише|ақырынырақ|дауысты (азайт|бәсеңдет)|дыбысты азайт')],
    ['vibrateOff', RX('(выключи|отключи|убери).*вибрац|дірілді өшір')],
    ['vibrateOn', RX('включи.*вибрац|дірілді қос')],
    ['soundsOff', RX('(выключи|отключи|убери).*(звуки|звуковые|сигнал)|дыбыстарды өшір|белгілерді өшір')],
    ['soundsOn', RX('включи.*(звуки|звуковые|сигнал)|дыбыстарды қос|белгілерді қос')],
    ['handsOff', RX('(выключи|отключи).*постоянн|не слушай постоянно|үнемі тыңдауды өшір|үнемі тыңдама')],
    ['handsOn', RX('слушай постоянно|постоянный режим|включи постоянн|үнемі тыңда')],
    ['readerMode', RX('режим (экранного )?диктора|через (экранный )?диктор|диктор режимі|диктор арқылы')],
    ['ttsMode', RX('говори сама|отвечай (сама|своим голосом)|голосом алии|өз дауысыңмен')],
    ['status', RX(`^(статус|состояние)${E}|что (сейчас )?включено|есть ли интернет|^жағдай${E}|жағдай қандай|не қосулы|интернет бар ма`)],
    ['update', RX('^(обнови|обновись|обнови приложение|обнови алию|установи обновление)[.!?]*$|қолданбаны жаңарт|^жаңарт[.!?]*$')],
    ['help', RX(`что (ты )?умеешь|какие (есть )?команды|справка|^помощь${E}|не істей аласың|қандай командалар|^көмек${E}`)],
    ['install', RX('(установ|инсталл)\\S*\\s.*(приложени|алию|на телефон|на экран)|как установить|добав\\S*\\s.*(главный|домашний) экран|(қолданба|алия)\\S*\\s+орнат|қалай орнат')],
    ['sos', RX(`^sos${E}|^сос${E}|срочно помоги|экстренн|шұғыл көмек|жедел көмек`)],
    ['call', RX(`^позвони${E}|позвони (близк|родн)|набери (номер )?близк|қоңырау шал|телефон соқ`)],
    ['time', RX(`который час|сколько (сейчас )?времени|какое (сегодня )?число|какой (сегодня )?день|^время${E}|^дата${E}|сағат неше|уақыт қанша|бүгін қай күн|бүгін нешесі|қай күн`)],
    ['weather', RX('погод|температур|нужен ли зонт|ауа райы|қолшатыр')],
    ['where', RX(`где я${E}|где мы${E}|мой адрес|мое местоположение|мен қайдамын|қай жердемін|мекенжайым|қайда тұрмын`)],
    ['battery', RX('заряд|батаре')],
    ['torchOff', RX('(выключи|погаси).*(фонар|свет|подсвет)|(фонар|шам).*(өшір)')],
    ['torchOn', RX('(включи).*(фонар|свет|подсвет)|(фонар|шам).*(қос)')],
    ['camClose', RX('(закрой|выключи|убери).*камер|камераны (жап|өшір)')],
    ['camOpen', RX('(открой|включи).*камер|камераны (аш|қос)')],
    ['identify', RX(`что это(?=$|[\\s,.!?])(?!\\s+(значит|означает|за слово))|угадай|что за предмет|какой (это )?предмет|бұл не${E}|бұл қандай зат`)],
    ['find', RX(`^(найди|ищи|поищи|где (мой|моя|мое|мои))${E}`), q => q.replace(/^(найди|ищи|поищи|где)\s*(мне\s*)?/, '')],
    ['find', RX(`\\s(тап|тапшы|тауып бер|ізде|іздеші)[.!?]*$`), q => q.replace(/\s(тап|тапшы|тауып бер|ізде|іздеші)[.!?]*$/, '')],
    ['find', RX('\\sқайда[?.!]*$'), q => q.replace(/\sқайда[?.!]*$/, '')],
    ['read', RX(`прочитай|прочти|что (тут |здесь |там )?написано|^читай|срок годности|(^|\\s)(оқы|оқышы|оқып бер|оқыңыз)${E}|не жазылған|жарамдылық мерзімі`)],
    ['money', RX('деньг|денег|купюр|монет|тенге|теңге|рубл|ақша|тиын')],
    ['color', RX('какого цвета|какой (это )?цвет|определи цвет|қандай түс|түсі қандай|түсін анықта|түсі не')],
    ['hand', RX('в руке|на руке|запясть|на ладони|что я держу|қолымда|қолымдағы|білегімде|алақанымда|ұстап тұрмын')],
    ['scene', RX('вокруг|передо мной|осмотр|опиши|что ты видишь|что видно|айнала|алдымда|сипатта|не көріп тұрсың|не көрінеді|қоршаған')],
    ['who', RX('как тебя зовут|кто ты|сенің атың кім|сен кімсің')],
    ['hello', RX(`^(привет|здравствуй|салем|сәлем|сәлеметсіз)`)],
    ['thanks', RX('^(большое )?(спасибо|благодарю|рахмет)')]
  ];

  // Распознаватель (особенно русский, слушающий казахскую речь) и люди при наборе часто пишут
  // казахские буквы русскими: «токта», «калай», «колымда». Второй проход сравнивает без различия ә/а, қ/к и т.д.
  const FOLD = { 'ә': 'а', 'ғ': 'г', 'қ': 'к', 'ң': 'н', 'ө': 'о', 'ұ': 'у', 'ү': 'у', 'һ': 'х', 'і': 'и' };
  const fold = s => s.replace(/[әғқңөұүһі]/g, c => FOLD[c]);
  const ROUTES_FOLDED = ROUTES.map(([intent, re, argFn]) => [intent, new RegExp(fold(re.source), re.flags), argFn]);

  function detectIntent(q) {
    for (const [intent, re, argFn] of ROUTES) {
      if (re.test(q)) return { intent, arg: argFn ? argFn(q).trim() : '' };
    }
    const f = fold(q);
    for (const [intent, re, argFn] of ROUTES_FOLDED) {
      if (re.test(f)) {
        let arg = '';
        if (argFn) { arg = argFn(q).trim(); if (arg === q.trim()) arg = argFn(f).trim(); }
        return { intent, arg };
      }
    }
    return { intent: 'chat', arg: '' };
  }
  // конец распознавания намерений

  const BUTTON_TEXT = {
    scene: 'm_scene', hand: 'm_hand', read: 'm_read', money: 'm_money', color: 'm_color',
    where: 'm_where', weather: 'm_weather', time: 'm_time', sos: 'm_sos', more: 'more',
    slower: 'slower', faster: 'faster', findAsk: 'm_find'
  };

  // ---------- Переспрос перед камерой и геолокацией ----------
  // Если в разговоре Gemini предлагает включить камеру или узнать место, Алия сначала спрашивает
  // пользователя. Ответ «да» / «иә» выполняет действие, «нет» / «жоқ» — отменяет, любой другой вопрос — тоже отменяет.
  const YES = /^(да|давай|ага|угу|конечно|включи|включай|можно|хорошо|согласен|согласна|иә|ия|йә|иа|әрине|қос|қоса бер|жарайды|болады|келісемін)(?:$|[\s,.!?])/;
  const NO = /^(нет|не надо|не нужно|не включай|отмена|отмени|жоқ|керек емес|қажет емес|қоспа|болмайды)(?:$|[\s,.!?])/;
  const CALLS = { look_with_camera: 'camera', get_location: 'where', get_weather: 'weather' };
  function proposeAction(call, text) {
    const kind = CALLS[call.name];
    if (!kind) return L().errEmpty;
    let intent = kind;
    if (kind === 'camera') intent = AP.VISION_TASKS.includes(call.args && call.args.task) && call.args.task !== 'chatCam' ? call.args.task : 'scene';
    st.pendingConfirm = { intent, text, at: Date.now() };
    return kind === 'camera' ? L().confirmCam : kind === 'where' ? L().confirmGeo : L().confirmWeather;
  }

  async function runIntent(intent, arg, text) {
    const T = L();
    switch (intent) {
      case 'stop': stopAll(true); return null;
      case 'repeat': return st.lastAnswer || T.welcome;
      case 'slower': return changeRate(-0.15);
      case 'faster': return changeRate(0.15);
      case 'help': return T.help;
      case 'who': return T.who;
      case 'hello': return T.hello;
      case 'thanks': return T.thanks;
      case 'langKk': setLang('kk'); return L().langSet;
      case 'langRu': setLang('ru'); return L().langSet;
      case 'install': return installByVoice();
      case 'louder': return changeVolume(0.2);
      case 'quieter': return changeVolume(-0.2);
      case 'vibrateOn': case 'vibrateOff':
        cfg.vibrate = intent === 'vibrateOn'; saveCfg(); fillSettings(); buzz(60);
        return cfg.vibrate ? T.vibrateOn : T.vibrateOff;
      case 'soundsOn': case 'soundsOff':
        cfg.sounds = intent === 'soundsOn'; saveCfg(); fillSettings();
        return cfg.sounds ? T.soundsOn : T.soundsOff;
      case 'handsOn':
        if (!Rec) return T.noRec;
        cfg.handsFree = true; saveCfg(); fillSettings(); // слушать начнёт, когда договорит ответ
        return T.handsOn(cfg.wakeWord);
      case 'handsOff':
        cfg.handsFree = false; saveCfg(); fillSettings(); stopListening();
        return T.handsOff;
      case 'readerMode': case 'ttsMode':
        cfg.speechMode = intent === 'readerMode' ? 'reader' : 'tts'; saveCfg(); fillSettings(); applySpeechMode();
        return intent === 'readerMode' ? T.readerOn : T.ttsOn;
      case 'status': return statusReport();
      case 'update': return updateByVoice();
      case 'sos': return sos();
      case 'call': return callClose();
      case 'time': return timeDate();
      case 'weather': return weather();
      case 'where': return whereAmI();
      case 'battery': return battery();
      case 'torchOn':
      case 'torchOff': {
        await openCamera();
        const on = intent === 'torchOn';
        return (await setTorch(on)) ? (on ? T.torchOn : T.torchOff) : T.torchNo;
      }
      case 'camClose': closeCamera(); return T.camOff;
      case 'camOpen': await openCamera(); return T.camOn;
      case 'find': return findObject(arg);
      case 'findAsk':
        if (!Rec) { const w = window.prompt(T.findWhat); return w ? findObject(w) : null; }
        st.pendingFind = true;
        await speak(T.findWhat, { show: false });
        if (st.pendingFind) startListening('ptt');
        return null;
      case 'read': case 'money': case 'color': case 'hand': case 'scene': case 'identify':
        return vision(intent, text);
      case 'more':
        if (!canAI()) return T.noKey;
        if (cam.stream) return vision('chatCam', T.moreText);
        { const a = await gemini({ text: T.moreText }); remember(T.moreText, a); return a; }
      default: // свободный разговор
        if (!canAI()) return T.noKey;
        if (cam.stream) return vision('chatCam', text);
        earcon.think();
        {
          const a = await gemini({ text, tools: true });
          if (a && a.call) return proposeAction(a.call, text);
          remember(text, a); return a;
        }
    }
  }

  // input: строка (сказанная или написанная фраза) или { intent, arg, text } от кнопки.
  async function handleCommand(input) {
    let intent, arg, text;
    if (typeof input === 'string') {
      text = input.trim();
      if (!text) return;
      const q = text.toLowerCase().replace(/ё/g, 'е');
      const fq = fold(q);
      // Ответ на «Включить камеру?» (действует 60 секунд)
      const pc = st.pendingConfirm;
      st.pendingConfirm = null;
      if (pc && Date.now() - pc.at < 60000 && (YES.test(q) || YES.test(fq))) return handleCommand({ intent: pc.intent, text: pc.text });
      if (pc && Date.now() - pc.at < 60000 && (NO.test(q) || NO.test(fq))) { unlockAudio(); speak(L().confirmNo); return; }
      // Ответ на вопрос о согласии
      if (!cfg.consent && st.pendingConsent && !$('consentCard').hidden) {
        if (YES.test(q) || YES.test(fq)) { giveConsent(); return; }
        if (NO.test(q) || NO.test(fq)) { st.pendingConsent = null; showConsent(false); unlockAudio(); speak(L().consentDeclined); return; }
      }
      ({ intent, arg } = detectIntent(q));
    } else {
      ({ intent, arg = '' } = input);
      text = input.text || (BUTTON_TEXT[intent] ? L()[BUTTON_TEXT[intent]] : intent);
    }
    unlockAudio();
    if (intent !== 'repeat') stopFind();
    stopSpeaking();
    stopListening();
    if (intent !== 'find') st.pendingFind = false;
    const my = ++st.task;
    st.busy = true; setBodyState();
    setStatus(L().thinking);
    $('heard').textContent = '«' + text + '»';

    let reply;
    try {
      reply = await runIntent(intent, arg, text);
    } catch (e) {
      if (my !== st.task) return;
      if (e.message !== 'CONSENT') earcon.error();
      if (e.message === 'CONSENT') {
        st.pendingConsent = input; // после «Согласен» команда выполнится сама
        reply = L().consentAsk;
      } else reply = e.message === 'NO_KEY' ? L().noKey : L().errPrefix + (e.message || L().errUnknown) + '.';
    }
    if (my !== st.task) return; // уже пришла новая команда или нажали «Стоп»
    // Длинная подсказка про ключ — полностью один раз, при повторе в течение 2 минут — коротко.
    if (reply === L().noKey) {
      if (Date.now() - st.noKeyAt < 120000) reply = L().noKeyShort;
      else st.noKeyAt = Date.now();
    }
    st.busy = false; setBodyState();
    $('heard').textContent = '';
    if (!st.listening) setStatus(cfg.handsFree ? L().listeningHands : L().ready);
    if (reply) {
      earcon.done();
      await speak(reply);
      // Задали вопрос («Включить камеру?», «Согласны?») — сразу слушаем ответ.
      if ((st.pendingConfirm || (st.pendingConsent && !cfg.consent)) && my === st.task && !cfg.handsFree && !st.listening &&
        cfg.speechMode === 'tts' && canListenNow() && !(st.pendingConsent && useCloudStt())) startListening('ptt');
    } else afterTurn();
  }

  function stopAll(announce) {
    st.task++;
    st.pendingFind = false;
    stopFind();
    stopSpeaking();
    stopListening();
    st.busy = false; setBodyState();
    setStatus(L().stopped);
    if (announce) buzz(30);
  }

  // ---------- Язык интерфейса ----------
  function setLang(lang) {
    if (!I18N[lang] || lang === cfg.lang) return;
    cfg.lang = lang;
    st.warnedVoice = false;
    saveCfg();
    stopListening(); // перезапустится уже с новым языком распознавания
    applyLang();
    prepareKkVoice(false);
  }

  function applyLang() {
    const T = L();
    document.documentElement.lang = cfg.lang;
    document.title = T.title;
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const v = T[el.dataset.i18n];
      if (typeof v === 'string') el.textContent = v;
    });
    $('modes').setAttribute('aria-label', T.modes);
    $('camPanel').setAttribute('aria-label', T.camera);
    const lb = $('langBtn');
    lb.textContent = T.langBtn; // доступное имя = видимый текст (для голосового управления); пояснение — #langHint
    lb.setAttribute('lang', cfg.lang === 'kk' ? 'ru' : 'kk');
    const ans = $('answer');
    if (!st.lastAnswer || Object.values(I18N).some(x => x.welcome === ans.textContent)) {
      ans.textContent = T.welcome;
    }
    if (!st.busy && !st.listening) setStatus(T.ready);
    setBodyState();
    fillVoices();
    $('kkCloudSttRow').hidden = cfg.lang !== 'kk';
    showEnvHints();
    updateInstallUI();
    if (!$('updateCard').hidden) showUpdateCard($('updateCard').dataset.mode);
  }

  // ---------- Интерфейс ----------
  $('talkBtn').addEventListener('click', onTalkButton);
  $('stopBtn').addEventListener('click', () => { unlockAudio(); stopAll(true); });
  $('langBtn').addEventListener('click', () => {
    unlockAudio();
    setLang(cfg.lang === 'kk' ? 'ru' : 'kk');
    speak(L().langSet, { show: false });
  });
  document.querySelectorAll('[data-intent]').forEach(b =>
    b.addEventListener('click', () => handleCommand({ intent: b.dataset.intent })));
  $('camCloseBtn').addEventListener('click', () => handleCommand({ intent: 'camClose', text: L().camClose }));
  $('torchBtn').addEventListener('click', () => handleCommand({ intent: cam.torch ? 'torchOff' : 'torchOn', text: L().torch }));
  $('repeatBtn').addEventListener('click', () => { unlockAudio(); speak(st.lastAnswer || L().welcome); });
  $('askForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('askInput').value.trim();
    if (v) { $('askInput').value = ''; handleCommand(v); }
  });

  // Настройки
  function fillSettings() {
    document.querySelectorAll('input[name=speechMode]').forEach(r => { r.checked = r.value === cfg.speechMode; });
    $('handsFree').checked = cfg.handsFree;
    $('wakeWord').checked = cfg.wakeWord;
    $('vibrate').checked = cfg.vibrate;
    $('sounds').checked = cfg.sounds;
    $('sosPhone').value = cfg.sosPhone;
    $('city').value = cfg.city;
    $('apiKey').value = cfg.key;
    $('model').value = cfg.model;
    $('kkCloudStt').checked = cfg.kkCloudStt;
    $('consentRevokeBtn').hidden = !cfg.consent;
  }
  function applySpeechMode() {
    // Строка состояния не объявляется сама: в режиме диктора важное идёт через notify()/speak(),
    // иначе диктор читал бы одно событие дважды (строку состояния и ответ).
    if (cfg.speechMode === 'reader') stopSpeaking();
  }
  function readSettings() {
    const mode = document.querySelector('input[name=speechMode]:checked');
    cfg.speechMode = mode ? mode.value : 'tts';
    cfg.wakeWord = $('wakeWord').checked;
    cfg.vibrate = $('vibrate').checked;
    cfg.sounds = $('sounds').checked;
    cfg.sosPhone = $('sosPhone').value.trim();
    cfg.city = $('city').value.trim();
    cfg.key = $('apiKey').value.trim();
    cfg.model = $('model').value.trim() || 'gemini-2.5-flash';
    cfg.kkCloudStt = $('kkCloudStt').checked;
    const prevVoice = cfg.voices[cfg.lang];
    cfg.voices[cfg.lang] = $('voiceSel').value;
    if (cfg.voices[cfg.lang] !== prevVoice) prepareKkVoice(true);
    const hf = $('handsFree').checked;
    if (hf !== cfg.handsFree) {
      cfg.handsFree = hf;
      if (hf) afterTurn(); else stopListening();
    }
    applySpeechMode();
    saveCfg();
    showEnvHints();
  }
  document.querySelectorAll('#settings input, #settings select').forEach(el => el.addEventListener('change', readSettings));
  $('saveBtn').addEventListener('click', () => { unlockAudio(); readSettings(); speak(L().saved); });
  $('consentYesBtn').addEventListener('click', () => { unlockAudio(); giveConsent(); });
  $('consentNoBtn').addEventListener('click', () => { unlockAudio(); st.pendingConsent = null; showConsent(false); speak(L().consentDeclined); });
  $('consentRevokeBtn').addEventListener('click', () => { unlockAudio(); revokeConsent(); });
  $('testVoiceBtn').addEventListener('click', () => { unlockAudio(); readSettings(); speak(L().testVoiceText, { show: false }); });

  // Казахский голос Алии: модель (~28 МБ) и движок (~15 МБ) скачиваются один раз — только после того,
  // как пользователь сам выбрал Raya или Iseke в настройках.
  function prepareKkVoice(announce) {
    const v = ownKkVoice();
    if (!v) return;
    let downloading = false;
    AliyaVoice.prepare(v, {
      onDownload: () => {
        downloading = true;
        if (announce || cfg.lang === 'kk') notifyWhenIdle(isOnline() ? L().kkVoiceLoading : L().kkVoiceOffline);
      }
    }).then(() => { if (downloading) notifyWhenIdle(L().kkVoiceReady); })
      .catch(e => { if (announce || downloading) notifyWhenIdle(e && e.code === 'unsupported' ? L().kkVoiceUnsupported : L().kkVoiceFailed); });
  }

  function fillVoices() {
    const sel = $('voiceSel');
    sel.length = 1;
    sel.options[0].textContent = L().voiceDefault;
    if (cfg.lang === 'kk' && window.AliyaVoice) {
      for (const v of AliyaVoice.VOICES) {
        const o = new Option(L().kkVoiceName(v), 'piper:' + v);
        o.selected = cfg.voices.kk === 'piper:' + v;
        sel.add(o);
      }
    }
    const voices = allVoices()
      .filter(v => /^(ru|kk)/i.test(v.lang))
      .sort((a, b) => (b.lang.toLowerCase().startsWith(cfg.lang) ? 1 : 0) - (a.lang.toLowerCase().startsWith(cfg.lang) ? 1 : 0));
    for (const v of voices) {
      const o = new Option(`${v.name} (${v.lang})`, v.voiceURI);
      o.selected = v.voiceURI === cfg.voices[cfg.lang];
      sel.add(o);
    }
  }
  if ('speechSynthesis' in window && speechSynthesis.addEventListener) {
    speechSynthesis.addEventListener('voiceschanged', fillVoices);
  }

  function showEnvHints() {
    const E = L().env, notes = [];
    if (location.protocol === 'file:') notes.push(E.file);
    else if (!window.isSecureContext) notes.push(E.insecure);
    if (!Rec) notes.push(E.noRec);
    if (!canAI()) notes.push(E.noKey);
    $('envHint').textContent = notes.join(' ');
  }

  // Горячие клавиши — по физической клавише, работают в любой раскладке.
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); stopAll(true); return; }
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const map = {
      KeyM: onTalkButton,
      KeyR: () => speak(st.lastAnswer || L().welcome),
      KeyD: () => handleCommand({ intent: 'scene' }),
      KeyH: () => handleCommand({ intent: 'hand' }),
      KeyT: () => handleCommand({ intent: 'read' }),
      KeyL: () => $('langBtn').click(),
      KeyQ: () => $('askInput').focus(),
      KeyS: () => handleCommand({ intent: 'status', text: 'status' })
    };
    if (map[e.code]) { e.preventDefault(); unlockAudio(); map[e.code](); }
  });

  // Сворачивание, блокировка экрана, переход в другое приложение или вкладку: микрофон и камеру отпускаем.
  // При возвращении камера сама НЕ включается — только голосом сообщаем, что она выключена.
  function releaseCamera() {
    if (!cam.stream && !cam.opening) return;
    cam.autoClosed = true;
    stopAll(false);      // отменяет и ответ по кадру, который ещё не пришёл
    closeCamera();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopListening(); stopFind(); releaseCamera(); keepAwake(false); return; }
    if (cam.autoClosed) {
      cam.autoClosed = false;
      setStatus(L().ready);
      speak(L().camAutoOff);
      return;
    }
    afterTurn();
  });
  // freeze — браузер «замораживает» фоновую вкладку (Chrome на Android); pagehide — уход со страницы.
  document.addEventListener('freeze', releaseCamera);
  window.addEventListener('pagehide', () => { stopAll(false); closeCamera(); });

  // ---------- Установка как приложения (PWA) ----------
  // Chrome/Edge/Samsung на Android и компьютере: системное окно через beforeinstallprompt.
  // iPhone/iPad: такого окна нет — только инструкция «Поделиться → На экран Домой».
  // Уже установленное приложение (запуск с домашнего экрана) предложение не показывает.
  let installEvt = null;
  const platform = isIOS ? 'ios' : /Android/i.test(navigator.userAgent) ? 'android' : 'desktop';
  const mq = q => (window.matchMedia ? window.matchMedia(q) : { matches: false, addEventListener() {} });
  const standaloneMQ = mq('(display-mode: standalone)'), fullscreenMQ = mq('(display-mode: fullscreen)');
  const isStandalone = () => standaloneMQ.matches || fullscreenMQ.matches || navigator.standalone === true;
  const installSteps = () => L()[{ ios: 'installIos', android: 'installAndroid', desktop: 'installDesktop' }[platform]];

  function updateInstallUI() {
    const installed = isStandalone();
    document.body.classList.toggle('standalone', installed);
    const card = $('installCard');
    card.hidden = installed || cfg.installDismissed || (!installEvt && platform === 'desktop');
    $('installNowBtn').hidden = !installEvt;
    $('installHowBtn').hidden = !!installEvt;
    if (!card.dataset.steps) $('installText').textContent = L().installText;
    else $('installText').textContent = installSteps();
    $('installBtn').hidden = installed; // в настройках кнопка есть всегда, пока приложение не установлено
  }

  async function doInstall() {
    unlockAudio();
    if (isStandalone()) { speak(L().installDone); return; }
    if (!installEvt) { showInstallSteps(); return; }
    const evt = installEvt;
    installEvt = null;
    try {
      await evt.prompt();
      const choice = await evt.userChoice;
      if (choice && choice.outcome === 'accepted') speak(L().installOk);
    } catch (_) { showInstallSteps(); }
    updateInstallUI();
  }

  function showInstallSteps() {
    const card = $('installCard');
    card.dataset.steps = '1';
    if (!isStandalone()) card.hidden = false;
    $('installText').textContent = installSteps();
    speak(installSteps());
  }

  // Голосовая команда: системное окно установки браузер разрешает открыть только по нажатию,
  // поэтому голосом подсказываем, где кнопка, или читаем инструкцию.
  function installByVoice() {
    if (isStandalone()) return L().installDone;
    cfg.installDismissed = false; saveCfg();
    if (installEvt) { updateInstallUI(); return L().installPress; }
    $('installCard').dataset.steps = '1';
    updateInstallUI();
    return installSteps();
  }

  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; updateInstallUI(); });
  window.addEventListener('appinstalled', () => { installEvt = null; updateInstallUI(); });
  if (standaloneMQ.addEventListener) standaloneMQ.addEventListener('change', updateInstallUI);
  $('installBtn').addEventListener('click', doInstall);
  $('installNowBtn').addEventListener('click', doInstall);
  $('installHowBtn').addEventListener('click', showInstallSteps);
  $('installLaterBtn').addEventListener('click', () => {
    unlockAudio();
    cfg.installDismissed = true; saveCfg();
    updateInstallUI();
    $('talkBtn').focus();
    speak(L().installLaterSaid, { show: false });
  });
  // ---------- Сеть: пропала / вернулась ----------
  // Сообщаем один раз на изменение, с паузой 1,5 с — чтобы короткие «мигания» сети не вызывали лишних сообщений.
  let netShown = isOnline(), netTimer = null;
  function showNet() { $('net').hidden = isOnline(); }
  function onNetChange() {
    clearTimeout(netTimer);
    netTimer = setTimeout(() => {
      const online = isOnline();
      showNet();
      if (online === netShown) return;
      netShown = online;
      if (online) { st.handsPaused = false; earcon.online(); notifyWhenIdle(L().online); }
      else { earcon.offline(); stopFind(); notifyWhenIdle(L().offline); }
    }, 1500);
  }
  window.addEventListener('online', onNetChange);
  window.addEventListener('offline', onNetChange);

  // ---------- Обновления приложения ----------
  // Новая версия скачивается в фоне (service worker) и НЕ включается сама посреди работы.
  // Алия сообщает о ней голосом и кнопкой; включается по команде пользователя или при следующем запуске.
  // Другие открытые окна не перезагружаются: они узнают, что версия обновлена, и предлагают перезапуск.
  const upd = { reg: null, waiting: null, requested: false, lastCheck: Date.now(), hadController: false };
  function showUpdateCard(mode) {
    const T = L();
    $('updateCard').dataset.mode = mode;
    $('updateText').textContent = mode === 'elsewhere' ? T.updateElsewhere : T.updateText;
    $('updateNowBtn').textContent = mode === 'elsewhere' ? T.updateRestart : T.updateNow;
    $('updateCard').hidden = false;
  }
  function onUpdateReady(sw) {
    if (upd.waiting === sw) return;
    upd.waiting = sw;
    showUpdateCard('ready');
    earcon.update();
    notifyWhenIdle(L().updateReady);
  }
  function applyUpdate() {
    unlockAudio();
    if ($('updateCard').dataset.mode === 'elsewhere') { location.reload(); return; }
    if (!upd.waiting) { speak(L().noUpdate); return; }
    stopAll(false);
    upd.requested = true;
    upd.waiting.postMessage({ type: 'SKIP_WAITING' });
    // Страховка: если браузер не прислал controllerchange, перезагружаемся сами.
    setTimeout(() => location.reload(), 5000);
  }
  function updateByVoice() {
    if (upd.waiting) { setTimeout(applyUpdate, 1200); return L().updating; }
    if ($('updateCard').dataset.mode === 'elsewhere') { setTimeout(() => location.reload(), 1200); return L().updating; }
    if (upd.reg && isOnline()) upd.reg.update().catch(() => {});
    return L().noUpdate;
  }
  $('updateNowBtn').addEventListener('click', applyUpdate);
  $('updateLaterBtn').addEventListener('click', () => {
    unlockAudio();
    $('updateCard').hidden = true;
    $('talkBtn').focus();
    speak(L().updateLaterSaid, { show: false });
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const swc = navigator.serviceWorker;
    upd.hadController = Boolean(swc.controller); // первая установка тоже даёт controllerchange — это не обновление
    // updateViaCache: 'none' — браузер всегда проверяет свежий sw.js, минуя HTTP-кэш.
    swc.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      upd.reg = reg;
      if (reg.waiting && swc.controller) onUpdateReady(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const sw = reg.installing;
        if (!sw) return;
        sw.addEventListener('statechange', () => {
          if (sw.state === 'installed' && swc.controller) onUpdateReady(sw);
        });
      });
    }).catch(() => {});
    swc.addEventListener('controllerchange', () => {
      if (upd.requested) { location.reload(); return; }
      if (!upd.hadController) { upd.hadController = true; return; }
      // Обновление включили в другом окне: эту страницу НЕ перезагружаем посреди работы.
      upd.waiting = null;
      showUpdateCard('elsewhere');
      notifyWhenIdle(L().updateElsewhere);
    });
    // Установленное приложение может жить днями: проверяем обновление при возвращении, не чаще раза в час.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !upd.reg || !isOnline() || Date.now() - upd.lastCheck < 3600000) return;
      upd.lastCheck = Date.now();
      upd.reg.update().catch(() => {});
    });
  }

  // Старт
  fillSettings();
  applyLang();
  applySpeechMode();
  prepareKkVoice(false);

  showNet();

  // Первое касание: разблокируем звук и, если включено, постоянное прослушивание.
  // Без интернета при запуске сообщаем об этом при первом касании (раньше браузер не даст говорить).
  const first = () => {
    unlockAudio();
    document.removeEventListener('pointerdown', first);
    document.removeEventListener('keydown', first);
    if (!isOnline()) { netShown = false; setTimeout(() => { earcon.offline(); notifyWhenIdle(L().offline); }, 300); }
    afterTurn();
  };
  document.addEventListener('pointerdown', first);
  document.addEventListener('keydown', first);
})();
