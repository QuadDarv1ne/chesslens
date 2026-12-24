# ChessLens — анализ шахматных партий

Веб-сервис для разбора шахматных партий словами, а не сухими цифрами: движок Stockfish 19 работает **прямо в браузере** (WebAssembly), без серверных запросов — анализ не ограничен квотами и работает мгновенно.

## Возможности

- **Interactive-доска** — ходы мышью, перетаскивание фигур, переворот доски (`F`), навигация стрелками `←`/`→`, `Home`/`End`.
- **Сохранение партий** — залогиненный пользователь может сохранить партию с анализом в свой аккаунт и вернуться к ней позже из личного кабинета («Мои партии»); повторное открытие восстанавливает анализ без повторного прогона движка.
- **Темы оформления** — светлая, тёмная, синяя ночь, изумрудная, сепия + "системная" (следует за настройками ОС). Цвета доски, графика и значков ходов адаптируются под каждую тему; выбор сохраняется в браузере.
- **Импорт партий** — PGN-текст, партии игрока с lichess.org и chess.com по нику, готовые примеры.
- **Экспорт в PGN** — кнопки в списке ходов копируют или скачивают файлом партию с заголовками, оценками движка (`[%eval ...]`) и NAG-метками ошибок и бриллиантов; результат открывается в любом шахматном редакторе.
- **Классификация ходов** — от бриллианта и лучшего хода до зевка, с уникальными словесными комментариями к каждому ходу.
- **График оценки** — кривая перевеса по всей партии с цветными точками значимых событий (ошибки, зевки, упущенные маты, бриллианты) и подсказками при наведении.
- **Навигация по ошибкам** — кнопки «Предыдущая/Следующая ошибка» в панели доски и Shift+←/→ прыгают к значимым событиям партии, чтобы разобрать игру по ключевым моментам.
- **Точность игроков** — процент точности, потерянные сантипешки, статистика по категориям ходов.
- **Острота позиции** — оценка критичности момента (насколько ошибка меняла исход).
- **Engine-панель** — лучший ход, оценка, глубина, варианты в реальном времени.
- **Нейросеть Pawn** — альтернативный движок анализа (переключатель в панели): encoder-only трансформер на 0.94M параметров, один forward pass на ход без дерева поиска (~2000 Elo). Веса (2 МБ, safetensors) загружаются в браузер, инференс — в Web Worker, без сервера. Оценка — вероятность победы ходящей стороны, переведённая в сантипешки.
- **Аккаунты** — регистрация и вход по email/паролю, сессии в БД, личный кабинет.
- **Подписка Pro** — тарифы на месяц/квартал/год, оплата через ЮKassa, Т-Банк, СБП или mock-режим, история платежей.

## Стек

- **Next.js 16** (App Router, standalone-выход) + React 19 + TypeScript
- **Tailwind CSS 4** + shadcn/ui
- **chess.js** — правила, генерация ходов; **react-chessboard** — доска
- **Stockfish 19** в WebAssembly (`public/engine/`) — работает в браузере
- **Pawn** (`public/models/pawn/`) — нейросеть-альтернатива: TS-порт forward pass, воркер компилируется `tsc` на этапе сборки (`npm run build:worker`)
- **Prisma + SQLite** — аккаунты, сессии, подписки, платежи и сохранённые партии
- **bcryptjs** — хеширование паролей
- **Playwright** — e2e-тесты критичных сценариев
- **Bun** — локальная разработка и сборка Docker-образа

## Аккаунты и оплата

Регистрация и вход работают из коробки: сессия хранится в HTTP-only cookie, пользователь — в SQLite.

Тарифы и платежи настраиваются переменными окружения (см. `.env.example`):

| Переменная | Назначение |
| --- | --- |
| `PAYMENT_PROVIDER` | Провайдер по умолчанию: `yookassa`, `tbank`, `sbp` или `mock` |
| `YOOKASSA_SHOP_ID`, `YOOKASSA_API_KEY` | ЮKassa (магазин и API-ключ) |
| `TBANK_TOKEN`, `TBANK_MERCHANT_INN` | Т-Банк / СБП |
| `NEXT_PUBLIC_BASE_URL` | Базовый URL для редиректа после оплаты |

В режиме разработки (`NODE_ENV !== 'production'`) по умолчанию используется **mock**-провайдер — оплата имитируется, подписка активируется без реальных списаний. Вебхуки провайдеров принимает `POST /api/payments/webhook`.

## Локальный запуск

```bash
bun install
bun run db:deploy   # применить миграции Prisma к SQLite (migrate deploy)
bun run dev         # http://localhost:3000
```

Продакшен-сборка:

```bash
bun run build
bun run start              # node scripts/start.js (NODE_ENV=production)
# или напрямую:
node .next/standalone/server.js
```

Проверка данных (дебютный словарь и примеры партий), линтер и тесты:

```bash
bun run validate:chess
bun run lint
bun run test               # тесты классификации ходов
bun run test:e2e           # e2e-тесты Playwright (dev-сервер на порту 3100)
```

E2E-тесты используют изолированную SQLite-базу (`db/e2e-test.db`) и отключённые rate-лимиты — на продовую базу они не влияют. Первый прогон медленнее: Next.js компилирует страницы «на лету».

### Миграции базы данных

Схема Prisma применяется миграциями (`prisma migrate deploy`), а не `db push` — изменения схемы воспроизводимы и безопасны для существующих данных:

```bash
npm run db:deploy   # применить неприменённые миграции (локальный SQLite / VM-деплой)
npm run db:status   # статус миграций
npm run db:turso:migrate   # применить миграции к Turso (если задан TURSO_DATABASE_URL)
```

Новая миграция создаётся локально командой `npx prisma migrate dev --name <описание>` (нужен доступ к БД); в Docker и на платформах деплоя применяется только `migrate deploy` — он никогда не сбрасывает данные. Prisma Migrate не умеет подключаться к Turso по HTTP, поэтому для Turso миграции применяет `scripts/turso-migrate.mjs` (идемпотентно, с учётом в `_prisma_migrations`).

> `build` использует `node scripts/copy-standalone.js` — работает на Windows/macOS/Linux без `cp`.

## Деплой

### Vercel (серверлесс, ветка `vercel`)

На серверлесс-платформах локальный SQLite-файл недоступен для записи, поэтому используется [Turso](https://turso.tech) (libSQL over HTTP, есть бесплатный tier):

1. Создайте БД: `turso db create chesslens` → `turso db show chesslens` (URL) → `turso db tokens create chesslens` (токен).
2. В Vercel задайте переменные: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `NEXT_PUBLIC_BASE_URL`, `PAYMENT_WEBHOOK_SECRET` (и провайдера оплаты при необходимости).
3. Примените миграции один раз локально: `TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... npm run db:turso:migrate`.
4. `vercel --prod` или подключите репозиторий в дашборде — build-команда стандартная (`next build`).

Код слоя данных универсален (`src/lib/db.ts`): есть `TURSO_DATABASE_URL` → Turso через driver adapter `@prisma/adapter-libsql`; нет → обычный SQLite-файл.

### Netlify (серверлесс, ветка `netlify`)

Как и Vercel, использует Turso для БД (шаги 1–3 из раздела выше те же). Отличия:

1. В репозитории есть `netlify.toml` — build-команда и NODE_VERSION уже заданы, Next.js распознаётся автоматически (OpenNext adapter входит в платформу, пиновать ничего не нужно).
2. Переменные окружения: Site settings → Environment variables → те же `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `NEXT_PUBLIC_BASE_URL`, `PAYMENT_WEBHOOK_SECRET`.
3. `netlify deploy --prod` или подключите репозиторий в дашборде, ветка `netlify`.

### VM-платформы (Fly.io, Railway, Render)

Сервис готов к деплою на три платформы — подробные пошаговые инструкции в [DEPLOY.md](DEPLOY.md):

| Платформа | Конфиг в репозитории | Кратко |
| --- | --- | --- |
| [Fly.io](https://fly.io) | `fly.toml` | `fly launch` + `fly deploy` |
| [Railway](https://railway.app) | `railway.json` | Подключить репозиторий — деплой сам |
| [Render](https://render.com) | `render.yaml` | New → Blueprint → Apply |

Для всех платформ действует healthcheck `GET /api/health`.

## CI

GitHub Actions (`.github/workflows/ci.yml`) на каждый push и PR в `main`:

1. **lint-test** — `lint`, юнит-тесты и `validate:chess`;
2. **build** — production-сборка Next.js;
3. **e2e** — прогон Playwright-тестов с тестовой базой.

Деплой на Fly.io (`.github/workflows/fly-deploy.yml`) запускается только после успешного CI (`workflow_run`).

## Структура проекта

```
src/
  app/
    page.tsx                  # главная страница анализатора
    (auth)/                   # маршруты авторизации
      login/page.tsx          # вход
      register/page.tsx       # регистрация
    (main)/                   # защищённые маршруты
      dashboard/page.tsx      # личный кабинет
      pricing/page.tsx        # тарифы и оплата
    api/
      auth/                   # register, login, logout, me
      games/                  # список, сохранение и удаление партий с анализом
      payments/
        create/route.ts       # создание платежа
        orders/route.ts       # история платежей
        subscription/route.ts # статус подписки
        webhook/route.ts      # webhook от провайдеров
      health/route.ts         # healthcheck для платформ деплоя
      import/lichess/         # прокси к API lichess.org
      import/chesscom/        # прокси к API chess.com
  components/
    auth/user-menu.tsx        # меню пользователя в шапке
    chess/                    # доска, список ходов, график, панели
    ui/                       # shadcn/ui компоненты
  lib/
    auth/session.ts           # сессии (cookie + БД)
    auth/password.ts          # хеширование паролей
    payments/                 # тарифы, провайдеры (ЮKassa, Т-Банк, СБП, mock)
    chess/                    # разбор PGN, классификация ходов, дебюты, экспорт PGN
    engine/                   # обёртка над Stockfish WASM (Web Worker)
    games-client.ts           # клиент API сохранённых партий
    store.ts                  # zustand-хранилище анализа
e2e/                          # e2e-тесты Playwright
prisma/                       # схема и миграции (migrate deploy)
public/engine/                # stockfish.js + stockfish.wasm
public/models/pawn/           # веса нейросети Pawn + собранный воркер
```
