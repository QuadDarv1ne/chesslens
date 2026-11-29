// Клиентская утилита для fetch с CSRF-токеном.
// Использует паттерн "double-submit cookie": токен кладется в HTTP-only cookie
// и передается в заголовке X-CSRF-Token. При 403 ошибке пытается обновить токен.
import { useEffect, useState } from 'react';

let cachedToken: string | null = null;
let tokenPromise: Promise<string | null> | null = null;

/** Получить текущий CSRF-токен (из кэша или с сервера). */
async function getToken(): Promise<string | null> {
  if (cachedToken) return cachedToken;
  if (!tokenPromise) {
    tokenPromise = (async () => {
      try {
        const res = await fetch('/api/csrf-token', { credentials: 'include' });
        if (!res.ok) return null;
        const { token } = await res.json();
        cachedToken = token;
        return token;
      } catch {
        return null;
      }
    })();
  }
  const t = await tokenPromise;
  tokenPromise = null;
  return t;
}

/** Выполнять fetch с автоматическим добавлением CSRF-заголовка. */
export async function csrfFetch(
  input: RequestInfo,
  init: RequestInit = {}
): Promise<Response> {
  let headers = new Headers(init.headers);
  const token = await getToken();
  if (token) {
    headers.set('X-CSRF-Token', token);
  }
  const initWithHeaders: RequestInit = {
    ...init,
    headers,
    credentials: 'include', // важно: cookie отправляется автоматически при same-origin
  };
  const response = await fetch(input, initWithHeaders);

  // Если получили 403 — возможно, токен устарел. Обновляем и повторяем запрос 1 раз.
  if (response.status === 403) {
    cachedToken = null; // сбрасываем кэш
    const newToken = await getToken();
    if (newToken) {
      const headers2 = new Headers(init.headers ?? {});
      headers2.set('X-CSRF-Token', newToken);
      const response2 = await fetch(input, {
        ...initWithHeaders,
        headers: headers2,
      });
      return response2;
    }
  }
  return response;
}

// Хуук для получения заголовков (для компонентов, делающих fetch вручную)
export function useCsrfHeaders(): { headers: HeadersInit } {
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    ;(async () => {
      const t = await getToken();
      setToken(t);
    })();
  }, []);

  return { headers: token ? { 'X-CSRF-Token': token } : {} };
}
