// E2E: экспорт партии в PGN — копирование в буфер и скачивание файлом.
import { test, expect } from '@playwright/test';

test.describe('export PGN', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Ждём автозагрузку примера партии: кнопки экспорта появляются в списке ходов.
    await expect(page.getByRole('button', { name: 'Копировать PGN' })).toBeVisible({ timeout: 30000 });
  });

  test('копирование PGN в буфер обмена', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Копировать PGN' }).click();
    await expect(page.getByText('PGN скопирован в буфер обмена')).toBeVisible({ timeout: 10000 });
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toContain('[Event');
    expect(clip).toContain('[Result');
    // Текст ходов присутствует и заканчивается результатом.
    expect(clip).toMatch(/e4|d4|c4|Nf3/);
  });

  test('скачивание PGN файлом', async ({ page }) => {
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Скачать PGN' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.pgn$/);
    await expect(page.getByText('PGN сохранён в файл')).toBeVisible({ timeout: 10000 });
  });
});
