// E2E: healthcheck и базовая доступность страниц.
import { test, expect } from '@playwright/test';

test.describe('health & pages', () => {
  test('/api/health отвечает ok', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.ok()).toBeTruthy();
  });

  test('главная страница открывается', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/ChessLens/i);
  });

  test('страница тарифов открывается', async ({ page }) => {
    await page.goto('/pricing');
    await expect(page.getByText(/тариф|pro/i).first()).toBeVisible();
  });

  test('dashboard требует входа', async ({ page }) => {
    await page.goto('/dashboard');
    // Клиент грузит /api/auth/me; без сессии показывает «Доступ запрещён» + кнопку «Войти».
    const denied = page.getByText('Доступ запрещён');
    const loginButton = page.getByRole('button', { name: 'Войти' });
    await expect(denied.or(loginButton).first()).toBeVisible({ timeout: 20000 });
  });
});
