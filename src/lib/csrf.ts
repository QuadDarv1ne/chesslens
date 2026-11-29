// CSRF-защита для POST-запросов.
// Токен хранится в HTTP-only cookie и передаётся в заголовке X-CSRF-Token.
// Без совпадения токена POST-запрос отвергается.

import { cookies } from 'next/headers';
import { randomBytes, timingSafeEqual } from 'crypto';

export const CSRF_COOKIE = 'chesslens_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/** Генерирует новый CSRF-токен и ставит cookie. */
export async function getCsrfToken(): Promise<string> {
  const store = await cookies();
  let token = store.get(CSRF_COOKIE)?.value;
  if (!token) {
    token = randomBytes(32).toString('hex');
    store.set(CSRF_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
    });
  }
  return token;
}

/** Проверяет CSRF-токен из заголовков запроса (double-submit cookie). */
export async function verifyCsrfToken(headers: Headers): Promise<boolean> {
  const provided = headers.get(CSRF_HEADER);
  if (!provided) return false;

  const store = await cookies();
  const expected = store.get(CSRF_COOKIE)?.value ?? '';
  if (!expected || provided.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  } catch {
    return false;
  }
}
