// POST /api/gemini — запрос к Gemini с общим ключом сервера (GEMINI_API_KEY). Ключ в браузер не попадает.
//
// Приложение присылает только вид запроса и данные пользователя по строгой схеме; модель и инструкции
// задаёт сервер (lib/prompts.js). Любое поле сверх схемы, лишний размер или неизвестный вид — 400.
// Лимиты (минута / сутки на адрес / сутки и месяц на всё приложение) — 429 с кодом причины.
// Если бесплатная квота Gemini исчерпана — 429 'provider': сервер НЕ переключается ни на что платное.
import '../../lib/prompts.js';
import { verifyRequest, charge, originAllowed, json, log, GuardError } from '../lib/guard.mjs';

const P = globalThis.AliyaPrompts;
export const MAX_BODY = 2 * 1024 * 1024;
export const MAX_IMAGE = 1.5 * 1024 * 1024;
export const MAX_AUDIO = 1024 * 1024;
export const MAX_TEXT = 2000;
export const MAX_SIDE = 2048;
const KINDS = ['chat', 'vision', 'find', 'stt'];
const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/aac'];
const FIELDS = { kind: 1, lang: 1, text: 1, task: 1, image: 1, audio: 1, history: 1, tools: 1 };

const bad = code => { throw new GuardError(400, code); };
const isStr = (v, max) => typeof v === 'string' && v.length <= max;

/** Размеры JPEG из маркера SOF (без библиотек). */
export function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
function decodeB64(s, max, code) {
  if (typeof s !== 'string' || !s || s.length > Math.ceil(max / 3) * 4 + 4 || !B64.test(s)) bad(code);
  const buf = Buffer.from(s, 'base64');
  if (buf.length > max) bad(code);
  return buf;
}

/** Строгая проверка тела запроса. Возвращает нормализованный объект. */
export function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) bad('schema');
  for (const k of Object.keys(body)) if (!FIELDS[k]) bad('schema');
  const { kind, lang = 'ru' } = body;
  if (!KINDS.includes(kind)) bad('kind');
  if (!['ru', 'kk'].includes(lang)) bad('lang');
  const out = { kind, lang };
  if (kind !== 'stt') {
    if (!isStr(body.text, MAX_TEXT) || !body.text.trim()) bad('text');
    out.text = body.text.trim();
  }
  if (kind === 'vision' || kind === 'find') {
    const img = decodeB64(body.image, MAX_IMAGE, 'image');
    const size = jpegSize(img);
    if (!size || size.w > MAX_SIDE || size.h > MAX_SIDE || !size.w || !size.h) bad('image');
    out.image = body.image;
  } else if (body.image !== undefined) bad('schema');
  if (kind === 'vision') {
    if (!P.VISION_TASKS.includes(body.task)) bad('task');
    out.task = body.task;
  } else if (body.task !== undefined) bad('schema');
  if (kind === 'find' && out.text.length > 100) bad('text');
  if (kind === 'stt') {
    const a = body.audio;
    if (!a || typeof a !== 'object' || Object.keys(a).some(k => k !== 'mime' && k !== 'data')) bad('audio');
    const mime = String(a.mime || '').split(';')[0].trim().toLowerCase();
    if (!AUDIO_TYPES.includes(mime)) bad('audio');
    decodeB64(a.data, MAX_AUDIO, 'audio');
    out.audio = { mime, data: a.data };
    if (body.text !== undefined || body.history !== undefined) bad('schema');
  } else if (body.audio !== undefined) bad('schema');
  if (body.history !== undefined) {
    if (kind !== 'chat' && kind !== 'vision') bad('schema');
    if (!Array.isArray(body.history) || body.history.length > 8) bad('history');
    out.history = body.history.map(h => {
      if (!h || typeof h !== 'object' || Object.keys(h).some(k => k !== 'role' && k !== 'text')) bad('history');
      if (!['user', 'model'].includes(h.role) || !isStr(h.text, MAX_TEXT)) bad('history');
      return { role: h.role, text: h.text };
    });
  }
  if (body.tools !== undefined) {
    if (kind !== 'chat' || typeof body.tools !== 'boolean') bad('schema');
    out.tools = body.tools;
  }
  return out;
}

/** Тело запроса к Gemini: инструкции — только серверные. */
export function buildRequest(q) {
  const history = (q.history || []).map(h => ({ role: h.role, parts: [{ text: h.text }] }));
  let parts, json = false;
  if (q.kind === 'chat') parts = [{ text: q.text }];
  if (q.kind === 'vision') parts = [{ text: P.visionText(q.task, q.text) }, { inline_data: { mime_type: 'image/jpeg', data: q.image } }];
  if (q.kind === 'find') { parts = [{ text: P.findText(q.text) }, { inline_data: { mime_type: 'image/jpeg', data: q.image } }]; json = true; }
  if (q.kind === 'stt') parts = [{ text: P.STT[q.lang] }, { inline_data: { mime_type: q.audio.mime, data: q.audio.data } }];
  const generationConfig = { temperature: q.kind === 'stt' ? 0 : 0.4, maxOutputTokens: json ? 250 : 1000 };
  if (json) generationConfig.responseMimeType = 'application/json';
  const body = {
    system_instruction: { parts: [{ text: q.kind === 'stt' ? P.STT[q.lang] : P.systemFor(q.lang) }] },
    contents: [...(q.kind === 'find' || q.kind === 'stt' ? [] : history), { role: 'user', parts }],
    generationConfig
  };
  if (q.kind === 'chat' && q.tools) body.tools = P.TOOLS;
  return body;
}

async function callGemini(body, model, fetchImpl) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GuardError(503, 'nokey');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: ctrl.signal
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  } catch (_) {
    throw new GuardError(504, 'upstream');
  } finally { clearTimeout(timer); }
}

export function handler({ fetchImpl = globalThis.fetch } = {}) {
  return async (req, context) => {
    const started = Date.now();
    let kind = '-';
    try {
      if (req.method !== 'POST') return json(405, { error: 'method' });
      if (!originAllowed(req.headers.get('origin'), req.url)) return json(403, { error: 'origin' });
      if (!/^application\/json\b/.test(req.headers.get('content-type') || '')) return json(415, { error: 'type' });
      const len = Number(req.headers.get('content-length') || 0);
      if (len > MAX_BODY) return json(413, { error: 'size' });
      const text = await req.text();
      if (Buffer.byteLength(text) > MAX_BODY) return json(413, { error: 'size' });
      await verifyRequest(req.headers, text, context.ip);
      let body;
      try { body = JSON.parse(text); } catch (_) { bad('json'); }
      const q = validate(body);
      kind = q.kind;
      await charge(context.ip, q.kind);
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const gbody = buildRequest(q);
      if (/2\.5-flash/.test(model)) gbody.generationConfig.thinkingConfig = { thinkingBudget: 0 };
      let r = await callGemini(gbody, model, fetchImpl);
      if (r.status === 404 && model !== 'gemini-flash-latest') {
        delete gbody.generationConfig.thinkingConfig;
        r = await callGemini(gbody, 'gemini-flash-latest', fetchImpl);
      }
      if (r.status === 429) throw new GuardError(429, 'provider'); // бесплатная квота Gemini исчерпана
      if (r.status === 400 || r.status === 403) throw new GuardError(502, 'provider_auth');
      if (r.status !== 200) throw new GuardError(502, 'upstream');
      const parts = (r.data.candidates && r.data.candidates[0] && r.data.candidates[0].content && r.data.candidates[0].content.parts) || [];
      const call = parts.find(p => p.functionCall || p.function_call);
      const out = call
        ? { call: { name: (call.functionCall || call.function_call).name, args: (call.functionCall || call.function_call).args || {} } }
        : { text: parts.map(p => p.text || '').join(' ').trim() };
      if (!out.call && !out.text && q.kind !== 'stt') throw new GuardError(502, 'empty');
      log({ fn: 'gemini', kind, status: 200, ms: Date.now() - started });
      return json(200, out);
    } catch (e) {
      const status = e instanceof GuardError ? e.status : 500;
      const code = e.code || 'server';
      log({ fn: 'gemini', kind, status, code, ms: Date.now() - started });
      const extra = status === 429 ? { 'Retry-After': code === 'minute' ? '60' : '3600' } : {};
      return json(status, { error: code }, extra);
    }
  };
}

export default handler();
export const config = { path: '/api/gemini' };
