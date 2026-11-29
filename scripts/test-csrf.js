// Статическая проверка CSRF-защиты без запуска проекта и без внешних зависимостей.
// Запуск: node scripts/test-csrf.js
//
// Проверяет:
// 1) Все state-changing auth/payment POST-роуты импортируют и вызывают verifyCsrfToken.
// 2) csrf.ts использует timingSafeEqual и double-submit cookie.
// 3) csrf-client.ts сбрасывает кэш при 403 и повторяет запрос один раз.
// 4) Клиентские формы используют csrfFetch.

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
let failures = 0;
let checks = 0;

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function assert(condition, message) {
  checks += 1;
  if (condition) {
    console.log(`OK  ${message}`);
  } else {
    failures += 1;
    console.error(`FAIL ${message}`);
  }
}

function assertIncludes(content, needle, message) {
  assert(content.includes(needle), message);
}

// 1) Серверные роуты с CSRF-guard.
const protectedRoutes = [
  'src/app/api/auth/login/route.ts',
  'src/app/api/auth/register/route.ts',
  'src/app/api/auth/logout/route.ts',
  'src/app/api/payments/create/route.ts',
];

for (const rel of protectedRoutes) {
  const content = read(rel);
  assertIncludes(content, "import { verifyCsrfToken } from '@/lib/csrf'", `${rel}: импортирует verifyCsrfToken`);
  assertIncludes(content, 'verifyCsrfToken(req.headers)', `${rel}: проверяет CSRF-токен`);
  assertIncludes(content, "status: 403", `${rel}: возвращает 403 при неверном токене`);
}

// 2) Базовая реализация CSRF.
const csrfLib = read('src/lib/csrf.ts');
assertIncludes(csrfLib, "export const CSRF_COOKIE = 'chesslens_csrf'", 'csrf.ts: имя cookie задано');
assertIncludes(csrfLib, "export const CSRF_HEADER = 'x-csrf-token'", 'csrf.ts: имя header задано');
assertIncludes(csrfLib, "import { randomBytes, timingSafeEqual } from 'crypto'", 'csrf.ts: использует crypto randomBytes/timingSafeEqual');
assertIncludes(csrfLib, 'timingSafeEqual(Buffer.from(provided), Buffer.from(expected))', 'csrf.ts: сравнение токена timing-safe');
assertIncludes(csrfLib, 'httpOnly: true', 'csrf.ts: cookie httpOnly');
assertIncludes(csrfLib, "sameSite: 'lax'", 'csrf.ts: cookie sameSite=lax');

const csrfRoute = read('src/app/api/csrf-token/route.ts');
assertIncludes(csrfRoute, 'export async function GET()', 'csrf-token route: экспортирует GET');
assertIncludes(csrfRoute, 'getCsrfToken()', 'csrf-token route: выдаёт токен');

// 3) Клиентский csrfFetch.
const csrfClient = read('src/lib/csrf-client.ts');
assertIncludes(csrfClient, "headers.set('X-CSRF-Token', token)", 'csrf-client: ставит X-CSRF-Token');
assertIncludes(csrfClient, "credentials: 'include'", 'csrf-client: отправляет cookie');
assertIncludes(csrfClient, 'response.status === 403', 'csrf-client: обрабатывает 403');
assertIncludes(csrfClient, 'cachedToken = null', 'csrf-client: сбрасывает кэш при 403');
assertIncludes(csrfClient, 'return doFetch(fresh)', 'csrf-client: повторяет запрос со свежим токеном');
// Проверяем, что нет двойного spread headers из init в fetch после buildHeaders.
assert(!/headers:\s*buildHeaders\(token\),\s*\n\s*\.\.\.init/.test(csrfClient),
  'csrf-client: нет дублирования headers через ...init после buildHeaders');

// 4) Клиенты используют csrfFetch.
const clients = [
  'src/app/(auth)/login/page.tsx',
  'src/app/(auth)/register/page.tsx',
  'src/components/auth/user-menu.tsx',
  'src/app/(main)/pricing/page.tsx',
];
for (const rel of clients) {
  const content = read(rel);
  assertIncludes(content, 'csrfFetch', `${rel}: использует csrfFetch`);
}

// 5) Webhook/callback роуты не должны требовать browser CSRF (отдельные секреты).
const webhookRoutes = [
  'src/app/api/payments/webhook/route.ts',
];
for (const rel of webhookRoutes) {
  if (fs.existsSync(path.join(root, rel))) {
    const content = read(rel);
    assert(!content.includes('verifyCsrfToken'), `${rel}: webhook не использует browser CSRF`);
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
