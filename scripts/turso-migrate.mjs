// Применение Prisma-миграций к Turso (libSQL over HTTP).
// Prisma Migrate не умеет ходить по HTTP, поэтому SQL из prisma/migrations
// применяется этим скриптом: идемпотентно, с учётом в _prisma_migrations.
// Использование: node scripts/turso-migrate.mjs [--dry-run]
// Env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN.

import { createClient } from '@libsql/client'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const MIGRATIONS_DIR = join(process.cwd(), 'prisma', 'migrations')
const dryRun = process.argv.includes('--dry-run')

// Локально ключи часто только в .env; на Vercel/Netlify переменные уже в process.env.
if (!process.env.TURSO_DATABASE_URL && existsSync('.env')) {
  for (const raw of readFileSync('.env', 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (process.env[key] === undefined || process.env[key] === '') process.env[key] = value
  }
}

const url = process.env.TURSO_DATABASE_URL
const authToken = process.env.TURSO_AUTH_TOKEN
if (!url) {
  // На Vercel build-команда одна для всех окружений: без Turso-переменных
  // просто пропускаем (локальная разработка и preview без БД).
  console.log('[turso-migrate] TURSO_DATABASE_URL не задан — пропуск (локальный режим)')
  process.exit(0)
}
const db = createClient({ url, authToken })

async function ensureMigrationsTable() {
  await db.execute(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id" VARCHAR(36) NOT NULL PRIMARY KEY,
    "checksum" VARCHAR(64) NOT NULL,
    "finished_at" DATETIME,
    "migration_name" VARCHAR(255) NOT NULL,
    "logs" TEXT,
    "rolled_back_at" DATETIME,
    "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_steps_count" INTEGER UNSIGNED NOT NULL DEFAULT 0
  )`)
}

async function appliedMigrations() {
  const res = await db.execute(
    `SELECT migration_name FROM "_prisma_migrations" WHERE rolled_back_at IS NULL`
  )
  return new Set(res.rows.map((r) => String(r.migration_name)))
}

// Папки миграций сортируются по имени (timestamp в префиксе).
function listMigrations() {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
}

function splitStatements(sql) {
  // Prisma migration.sql: statement'ы через ";" в конце строки, перед ними
  // могут быть комментарии (-- CreateTable). Комментарии не отправляем в БД,
  // но statement после комментария сохраняем. Слитный блок "-- c1\n-- c2\nSQL"
  // — это один statement.
  const out = []
  let current = []
  for (const raw of sql.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('--')) continue // комментарий — пропускаем
    current.push(raw)
    if (line.endsWith(';')) {
      const stmt = current.join('\n').trim().replace(/;\s*$/, '')
      if (stmt.length > 0) out.push(stmt)
      current = []
    }
  }
  const tail = current.join('\n').trim()
  if (tail.length > 0 && !tail.startsWith('--')) out.push(tail)
  return out
}

async function tableExists(name) {
  const res = await db.execute({
    sql: `SELECT 1 FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
    args: [name],
  })
  return res.rows.length > 0
}

async function recordMigration(name, sql) {
  const crypto = await import('node:crypto')
  const statements = splitStatements(sql)
  const checksum = crypto.createHash('sha256').update(sql).digest('hex')
  await db.execute({
    sql: `INSERT INTO "_prisma_migrations"
          (id, checksum, finished_at, migration_name, logs, applied_steps_count)
          VALUES (?, ?, CURRENT_TIMESTAMP, ?, NULL, ?)`,
    args: [crypto.randomUUID(), checksum, name, statements.length],
  })
}

/**
 * Если схему создавали вручную (db push), не выполняем CREATE повторно.
 * Baseline считается полным, только когда есть ВСЕ ключевые таблицы миграции:
 * чужая БД с совпадающими именами части таблиц (например, общая User от другого
 * проекта) раньше помечала init применённым и молча пропускала создание
 * Subscription/PaymentOrder/Session — прод падал на register (P2010).
 */
const INIT_TABLES = ['User', 'Session', 'Subscription', 'PaymentOrder', 'PaymentWebhookEvent']

async function alreadyApplied(name) {
  if (name === '20241231000000_init') {
    const checks = await Promise.all(INIT_TABLES.map((t) => tableExists(t)))
    const missing = INIT_TABLES.filter((_, i) => !checks[i])
    if (missing.length > 0) {
      console.log(`[turso-migrate] init: отсутствуют таблицы ${missing.join(', ')} — применяем SQL`)
      return false
    }
    return true
  }
  if (name === '20261130145116_add_game_model') return tableExists('Game')
  return false
}

async function main() {
  await ensureMigrationsTable()
  const applied = await appliedMigrations()

  // Самопроверка журнала: init может быть записан как applied, но таблицы не созданы
  // (ранний baseline сверял только User, который мог принадлежать чужой схеме на общей БД).
  // В этом случае убираем init из applied, чтобы миграция применилась заново.
  if (applied.has('20241231000000_init') && process.env.TURSO_MIGRATE_TRUST_JOURNAL !== '1') {
    const checks = await Promise.all(INIT_TABLES.map((t) => tableExists(t)))
    const missing = INIT_TABLES.filter((_, i) => !checks[i])
    if (missing.length > 0) {
      console.log(`[turso-migrate] init помечен применённым, но нет таблиц ${missing.join(', ')} — переустанавливаем`)
      await db.execute({
        sql: `DELETE FROM "_prisma_migrations" WHERE migration_name = ?`,
        args: ['20241231000000_init'],
      })
      applied.delete('20241231000000_init')
    }
  }

  const pending = listMigrations().filter((name) => !applied.has(name))

  if (pending.length === 0) {
    console.log('[turso-migrate] база актуальна, применять нечего')
    return
  }

  console.log(`[turso-migrate] к применению: ${pending.join(', ')}`)
  if (dryRun) return

  for (const name of pending) {
    const sql = readFileSync(join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8')
    const statements = splitStatements(sql)
    if (await alreadyApplied(name)) {
      console.log(`[turso-migrate] ${name}: таблицы уже есть — записываем в журнал без SQL`)
      await recordMigration(name, sql)
      continue
    }
    console.log(`[turso-migrate] ${name}: ${statements.length} statements`)
    // CREATE переписываем в CREATE IF NOT EXISTS: часть таблиц/индексов может уже
    // быть (общая БД с чужими таблицами) — их не трогаем, недостающие досоздаём.
    const batch = statements
      .map((s) =>
        s
          .replace(/^\s*CREATE TABLE\s+"?(\w+)"?\s*\(/i, 'CREATE TABLE IF NOT EXISTS "$1" (')
          .replace(/^\s*CREATE (UNIQUE )?INDEX\s+"?(\w+)"?\s+/i, 'CREATE $1INDEX IF NOT EXISTS "$2" '),
      )
      .map((s) => ({ sql: s, args: [] }))
    await db.batch(batch, 'write')
    await recordMigration(name, sql)
    console.log(`[turso-migrate] ${name}: применена`)
  }
  console.log('[turso-migrate] готово')
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[turso-migrate] ошибка:', err.message ?? err)
    process.exit(1)
  })
