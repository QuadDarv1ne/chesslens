// Конфиг E2E-тестов Playwright.
// Локальный запуск: npm run test:e2e
// Поднимает dev-сервер Next.js с тестовой SQLite-базой (isolated от продовой).
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PORT ?? 3100);
// localhost, а не 127.0.0.1: Next.js 16 блокирует dev-ресурсы (HMR) для
// cross-origin 127.0.0.1, что ломает гидрацию страниц в тестах.
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.cjs',
  fullyParallel: false, // общая тестовая БД — гоняем последовательно
  forbidOnly: !!process.env.CI,
  // 1 ретрай и локально: холодная dev-компиляция Next иногда перезагружает
  // страницу прямо во время клика (флейк «element was detached»).
  retries: process.env.CI ? 2 : 1,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  use: {
    baseURL,
    trace: 'retain-on-failure',
    locale: 'ru-RU',
  },
  webServer: {
    // Dev-сервер; схему тестовой БД пересоздаёт globalSetup (global-setup.cjs).
    command: `npx next dev -p ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      // Изолированная тестовая БД, чтобы тесты не трогали db/custom.db.
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'file:../db/e2e-test.db',
      // Гарантированно отключаем Turso: иначе .env пробрасывает TURSO_* и
      // db.ts выбирает продовую Turso вместо изолированного SQLite-файла
      // (тестовые пользователи записывались в боевую базу).
      TURSO_DATABASE_URL: '',
      TURSO_AUTH_TOKEN: '',
      PAYMENT_WEBHOOK_SECRET: 'e2e-test-webhook-secret',
      // Лимиты запросов в тестах отключены: тесты регистрируют много пользователей.
      E2E_NO_RATE_LIMIT: '1',
      NODE_ENV: '',
    },
  },
  projects: [
    // Прогрев: компилирует страницы до основных тестов (см. e2e/warmup.spec.ts).
    { name: 'setup', testMatch: /warmup\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      testIgnore: /warmup\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
