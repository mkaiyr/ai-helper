// POST /api/token → { token, key, exp }: короткий пропуск (30 минут) для запросов к /api/gemini.
// Пропуск — не аутентификация (его получит любой, кто откроет приложение); он нужен для подписи
// и одноразовых номеров запросов и для ограничения частоты. См. SECURITY.md.
import { issueToken, originAllowed, json, log, GuardError } from '../lib/guard.mjs';

export default async (req, context) => {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  if (!originAllowed(req.headers.get('origin'), req.url)) return json(403, { error: 'origin' });
  try {
    const t = await issueToken(context.ip);
    return json(200, t);
  } catch (e) {
    const status = e instanceof GuardError ? e.status : 500;
    const code = e.code || 'server';
    log({ fn: 'token', status, code });
    return json(status, { error: code }, status === 429 ? { 'Retry-After': '3600' } : {});
  }
};

export const config = { path: '/api/token' };
