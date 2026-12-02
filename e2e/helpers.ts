// Хелперы для E2E-тестов: регистрация уникального пользователя, CSRF, вебхуки.

/** Уникальный email для теста (каждый запуск — новый пользователь). */
export function uniqueEmail(prefix = 'e2e'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
}

export const TEST_PASSWORD = 'e2e-Passw0rd!42';

/** GET /api/csrf-token — возвращает свежий CSRF-токен (cookie ставится автоматически). */
export async function getCsrfToken(request: import('@playwright/test').APIRequestContext): Promise<string> {
  const res = await request.get('/api/csrf-token');
  if (!res.ok()) throw new Error(`csrf-token failed: ${res.status()}`);
  const data = await res.json();
  return data.token as string;
}

/** POST с CSRF-заголовком. */
export async function postWithCsrf(
  request: import('@playwright/test').APIRequestContext,
  url: string,
  data: unknown,
): Promise<import('@playwright/test').APIResponse> {
  const token = await getCsrfToken(request);
  return request.post(url, {
    data,
    headers: { 'X-CSRF-Token': token },
  });
}

/** DELETE с CSRF-заголовком. */
export async function deleteWithCsrf(
  request: import('@playwright/test').APIRequestContext,
  url: string,
  data?: unknown,
): Promise<import('@playwright/test').APIResponse> {
  const token = await getCsrfToken(request);
  return request.delete(url, { data, headers: { 'X-CSRF-Token': token } });
}

/** Регистрирует пользователя и возвращает его email. */
export async function registerUser(
  request: import('@playwright/test').APIRequestContext,
  email = uniqueEmail(),
): Promise<string> {
  const res = await postWithCsrf(request, '/api/auth/register', { email, password: TEST_PASSWORD });
  if (!res.ok()) throw new Error(`register failed: ${res.status()} ${await res.text()}`);
  return email;
}

/** Минимальный валидный PGN партии в несколько ходов. */
export const SAMPLE_PGN = `[Event "E2E Test Game"]
[White "Tester"]
[Black "Engine"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 1-0`;
