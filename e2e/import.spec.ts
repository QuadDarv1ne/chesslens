// E2E: импорт партий — прокси lichess (мокается), партия из примеров, валидация.
import { test, expect } from '@playwright/test';
import { SAMPLE_PGN } from './helpers';

test.describe('import', () => {
  test('импорт без ника отклоняется', async ({ request }) => {
    const res = await request.get('/api/import/lichess?username=');
    expect(res.status()).toBe(400);
  });

  test('импорт с некорректным ником отклоняется', async ({ request }) => {
    const res = await request.get('/api/import/lichess?username=' + encodeURIComponent('!!invalid!!'));
    expect(res.status()).toBe(400);
  });

  test('главная страница загружается и анализирует пример', async ({ page }) => {
    await page.goto('/');
    // Заголовок приложения (два вхождения: шапка и подвал — берём точное совпадение).
    await expect(page.getByText('ChessLens', { exact: true })).toBeVisible();
    // Автозагрузка примера: список ходов не пуст (ход 1. e4 и т.п.).
    await expect(page.locator('body')).toContainText(/e4|d4|c4|Nf3/, { timeout: 30000 });
  });

  test('импорт PGN через UI работает', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Загрузить партию/i }).click();
    await page.getByLabel('Текст PGN').fill(SAMPLE_PGN);
    await page.getByRole('button', { name: /Загрузить и проанализировать/i }).click();
    // В списке ходов появился первый ход партии.
    await expect(page.locator('body')).toContainText('e4', { timeout: 15000 });
  });
});
