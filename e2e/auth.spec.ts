// E2E: регистрация, вход, выход, /api/auth/me.
import { test, expect } from '@playwright/test';
import { uniqueEmail, TEST_PASSWORD, postWithCsrf } from './helpers';

test.describe('auth', () => {
  test('регистрация -> я авторизован -> выход', async ({ request }) => {
    const email = uniqueEmail();

    // Регистрация.
    const reg = await postWithCsrf(request, '/api/auth/register', { email, password: TEST_PASSWORD });
    expect(reg.ok()).toBeTruthy();
    const regData = await reg.json();
    expect(regData.user?.email ?? email).toBe(email);

    // /api/auth/me видит пользователя (cookie сессии установлена).
    const me = await request.get('/api/auth/me');
    expect(me.ok()).toBeTruthy();
    const meData = await me.json();
    expect(meData.user?.email).toBe(email);

    // Выход.
    const logout = await postWithCsrf(request, '/api/auth/logout', {});
    expect(logout.ok()).toBeTruthy();
    const meAfter = await request.get('/api/auth/me');
    const meAfterData = await meAfter.json();
    expect(meAfterData.user).toBeNull();
  });

  test('повторная регистрация того же email отклоняется', async ({ request }) => {
    const email = uniqueEmail();
    await postWithCsrf(request, '/api/auth/register', { email, password: TEST_PASSWORD });
    const dup = await postWithCsrf(request, '/api/auth/register', { email, password: TEST_PASSWORD });
    expect(dup.status()).toBe(409);
  });

  test('вход с неверным паролем -> 401', async ({ request }) => {
    const email = uniqueEmail();
    await postWithCsrf(request, '/api/auth/register', { email, password: TEST_PASSWORD });
    const bad = await postWithCsrf(request, '/api/auth/login', { email, password: 'wrong-password' });
    expect(bad.status()).toBe(401);
  });

  test('вход с верным паролем -> ok', async ({ request }) => {
    const email = uniqueEmail();
    await postWithCsrf(request, '/api/auth/register', { email, password: TEST_PASSWORD });
    // Разлогиниваемся после регистрации.
    await postWithCsrf(request, '/api/auth/logout', {});
    const login = await postWithCsrf(request, '/api/auth/login', { email, password: TEST_PASSWORD });
    expect(login.ok()).toBeTruthy();
    const me = await request.get('/api/auth/me');
    const data = await me.json();
    expect(data.user?.email).toBe(email);
  });

  test('UI: форма входа работает', async ({ page }) => {
    test.setTimeout(120_000); // dev-сервер может компилировать страницы дольше минуты
    const email = uniqueEmail();
    // Регистрируем через API, затем входим через UI.
    await postWithCsrf(page.request, '/api/auth/register', { email, password: TEST_PASSWORD });
    await postWithCsrf(page.request, '/api/auth/logout', {});

    await page.goto('/login');
    await page.getByPlaceholder('Email').fill(email);
    await page.getByPlaceholder('Пароль').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    // Успешный вход ведёт в кабинет.
    await page.waitForURL('**/dashboard', { timeout: 60000 });
  });
});
