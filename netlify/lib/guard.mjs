/* Защита серверных функций Алии: пропуска, подписи, одноразовые номера и лимиты запросов.
 *
 * ВАЖНО (см. SECURITY.md): всё это — защита от злоупотреблений и случайного перерасхода, а НЕ аутентификация.
 * Пропуск выдаётся любому, кто открыл приложение; проверка Origin и CORS подделываются вне браузера.
 * Настоящая граница расходов — лимиты ниже и то, что у проекта Google с ключом НЕ подключён биллинг.
 */
import crypto from 'node:crypto';

// ---------- Настройки (переменные окружения Netlify; значения по умолчанию — осторожные) ----------
const num = (name, def) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : def;
};
export const limits = () => ({
  perMinuteIp: num('LIMIT_PER_MINUTE_IP', 10),     // запросов в минуту с одного адреса
  perDayIp: num('LIMIT_PER_DAY_IP', 100),          // «единиц» в сутки с одного адреса
  perDayAll: num('LIMIT_PER_DAY_ALL', 500),        // единиц в сутки на всё приложение
  perMonthAll: num('LIMIT_PER_MONTH_ALL', 10000),  // единиц в месяц на всё приложение
  tokensPerHourIp: num('LIMIT_TOKENS_PER_HOUR_IP', 20)
});
export const COST = { chat: 1, stt: 1, find: 1, vision: 2 }; // фото дороже текста
export const TOKEN_TTL_MS = 30 * 60 * 1000;
export const SIG_WINDOW_MS = 2 * 60 * 1000;

const secret = () => {
  const s = process.env.TOKEN_SECRET || '';
  if (s.length < 32) throw Object.assign(new Error('TOKEN_SECRET не задан или короче 32 символов'), { code: 'misconfigured' });
  return s;
};

// ---------- Хранилище счётчиков (Netlify Blobs; в тестах — память) ----------
let store = null;
export function setStore(s) { store = s; }
async function getStoreLazy() {
  if (store) return store;
  const { getStore } = await import('@netlify/blobs');
  store = getStore({ name: 'aliya-limits', consistency: 'strong' });
  return store;
}
export function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async set(k, v) { m.set(k, String(v)); },
    _map: m
  };
}

// ---------- Вспомогательное ----------
const b64url = buf => Buffer.from(buf).toString('base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
export const sha256hex = data => crypto.createHash('sha256').update(data).digest('hex');
// Адрес не храним в открытом виде: только хэш с секретом (для счётчиков).
const ipKey = ip => sha256hex(secret() + '|ip|' + (ip || 'unknown')).slice(0, 24);
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const month = (t = Date.now()) => new Date(t).toISOString().slice(0, 7);
const minute = (t = Date.now()) => new Date(t).toISOString().slice(0, 16);

export class GuardError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

// Счётчики Blobs не атомарны: при одновременных запросах возможен небольшой перебор лимита.
// Поэтому лимиты по умолчанию заметно ниже бесплатной квоты Gemini.
async function bump(key, by, max) {
  const s = await getStoreLazy();
  const cur = Number(await s.get(key)) || 0;
  if (cur + by > max) return false;
  await s.set(key, String(cur + by));
  return true;
}
async function peek(key) { return Number(await (await getStoreLazy()).get(key)) || 0; }

// ---------- Пропуск ----------
// token = base64url(JSON{id, exp, ip}) + '.' + base64url(HMAC(secret, payload)); ключ подписи — HMAC(secret, 'k|'+id).
// Ключ подписи выдаётся вместе с пропуском и нигде не хранится: сервер вычисляет его заново.
export async function issueToken(ip, now = Date.now()) {
  const L = limits();
  if (!(await bump(`tok/${ipKey(ip)}/${new Date(now).toISOString().slice(0, 13)}`, 1, L.tokensPerHourIp))) {
    throw new GuardError(429, 'tokens');
  }
  const payload = b64url(JSON.stringify({ id: b64url(crypto.randomBytes(12)), exp: now + TOKEN_TTL_MS, ip: ipKey(ip) }));
  const token = payload + '.' + b64url(hmac(secret(), payload));
  const id = JSON.parse(Buffer.from(payload, 'base64url').toString()).id;
  return { token, key: b64url(hmac(secret(), 'k|' + id)), exp: now + TOKEN_TTL_MS };
}

function readToken(token, ip, now) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) throw new GuardError(401, 'token');
  const good = hmac(secret(), payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== good.length || !crypto.timingSafeEqual(given, good)) throw new GuardError(401, 'token');
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch (_) { throw new GuardError(401, 'token'); }
  if (!data.exp || data.exp < now) throw new GuardError(401, 'expired');
  // Пропуск привязан к адресу, с которого получен (сменилась сеть — приложение просто возьмёт новый).
  if (data.ip !== ipKey(ip)) throw new GuardError(401, 'token');
  return data;
}

/** Проверка подписанного запроса. Заголовки: x-aliya-token, x-aliya-ts, x-aliya-nonce, x-aliya-sig. */
export async function verifyRequest(headers, bodyText, ip, now = Date.now()) {
  const h = name => headers.get(name) || '';
  const data = readToken(h('x-aliya-token'), ip, now);
  const ts = Number(h('x-aliya-ts'));
  const nonce = h('x-aliya-nonce');
  if (!Number.isFinite(ts) || Math.abs(now - ts) > SIG_WINDOW_MS) throw new GuardError(401, 'clock');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) throw new GuardError(401, 'nonce');
  const key = hmac(secret(), 'k|' + data.id);
  const expected = hmac(key, `${ts}|${nonce}|${sha256hex(bodyText)}`);
  const given = Buffer.from(h('x-aliya-sig'), 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new GuardError(401, 'sig');
  // Одноразовый номер: повтор того же запроса отклоняется.
  const s = await getStoreLazy();
  const nk = `nonce/${minute(ts).slice(0, 13)}/${data.id}/${nonce}`;
  if (await s.get(nk)) throw new GuardError(401, 'replay');
  await s.set(nk, '1');
  return data;
}

/** Списать стоимость запроса со всех лимитов. Порядок: минута → адрес за сутки → всё приложение. */
export async function charge(ip, kind, now = Date.now()) {
  const L = limits();
  const cost = COST[kind] || 1;
  const k = ipKey(ip);
  if (!(await bump(`min/${k}/${minute(now)}`, 1, L.perMinuteIp))) throw new GuardError(429, 'minute');
  if (!(await bump(`day/${k}/${day(now)}`, cost, L.perDayIp))) throw new GuardError(429, 'day');
  if (await peek(`all/m/${month(now)}`) + cost > L.perMonthAll) throw new GuardError(429, 'month');
  if (!(await bump(`all/d/${day(now)}`, cost, L.perDayAll))) throw new GuardError(429, 'global');
  await bump(`all/m/${month(now)}`, cost, Infinity);
}

/** Проверка Origin — только чтобы чужие сайты не встраивали наш сервер в свои страницы. Это НЕ защита. */
export function originAllowed(origin, selfUrl) {
  if (!origin) return true; // запросы из того же источника браузер иногда шлёт без Origin
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  try { if (selfUrl && new URL(selfUrl).origin === origin) return true; } catch (_) {}
  return allowed.includes(origin);
}

export function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra }
  });
}

/** Журнал без содержимого запросов и без адресов. */
export function log(entry) {
  try { console.log(JSON.stringify({ t: new Date().toISOString(), ...entry })); } catch (_) {}
}
