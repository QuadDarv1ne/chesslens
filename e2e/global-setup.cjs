// Глобальный setup для e2e: пересоздаёт тестовую БД с нуля (drop + migrate),
// чтобы схема всегда соответствовала prisma/migrations. Playwright требует,
// чтобы модуль экспортировал одну функцию.
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dbPath = path.join(root, 'db', 'e2e-test.db');

async function globalSetup() {
  for (const f of [dbPath, dbPath + '-journal', dbPath + '-wal', dbPath + '-shm']) {
    if (fs.existsSync(f)) fs.rmSync(f);
  }
  execSync('npx prisma migrate deploy', {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'file:../db/e2e-test.db',
    },
  });
  console.log('[e2e-setup] test database recreated');
}

module.exports = globalSetup;
