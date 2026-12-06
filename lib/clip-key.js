/* Ключ заранее записанной фразы: одинаков при сборке (tools/tts/build-clips.mjs) и в приложении (voice.js).
 * Регистр, пробелы и знаки в конце фразы не важны: «Нет интернета.» и «нет интернета» — одна запись. */
(function (root) {
  function clipKey(text) {
    return String(text).trim().toLowerCase().replace(/\s+/g, ' ').replace(/[\s.!?…:;,]+$/u, '');
  }
  // FNV-1a 32 бита → имя файла (короткое и одинаковое в Node и в браузере)
  function clipId(text) {
    let h = 0x811c9dc5;
    for (const ch of clipKey(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }
  root.AliyaClip = { clipKey, clipId };
})(typeof self !== 'undefined' ? self : globalThis);
