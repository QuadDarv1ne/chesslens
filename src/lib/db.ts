import { PrismaClient } from '@prisma/client'
import { PrismaLibSQL } from '@prisma/adapter-libsql'

// Ленивый синглтон PrismaClient с выбором драйвера по окружению:
// - Turso (libSQL over HTTP) на Vercel/серверлесс, если задан TURSO_DATABASE_URL;
// - локальный SQLite-файл в остальных случаях (dev, Fly.io, e2e).
// Клиент создаётся только при первом реальном обращении, чтобы деплой
// не падал, если DATABASE_URL не задан (движок анализа работает без БД).

function createTursoClient(): PrismaClient {
  const url = process.env.TURSO_DATABASE_URL
  const authToken = process.env.TURSO_AUTH_TOKEN
  if (!url) throw new Error('TURSO_DATABASE_URL is not set')
  // adapter: @prisma/adapter-libsql закреплён на 6.11.1, клиент на 6.19.3 —
  // типы @prisma/driver-adapter-utils дублируются и несовместимы структурно,
  // поэтому приводим через unknown. Конфиг { url, authToken } совместим.
  const adapter = new PrismaLibSQL({ url, authToken }) as unknown as never
  return new PrismaClient({ adapter, log: ['error'] } as never)
}

function createLocalClient(): PrismaClient {
  return new PrismaClient({
    log: process.env.NODE_ENV === 'production' ? ['error'] : ['query', 'error'],
  })
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export function getDb(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = process.env.TURSO_DATABASE_URL
      ? createTursoClient()
      : createLocalClient()
  }
  return globalForPrisma.prisma
}

// Обратная совместимость со старым импортом `db`.
export const db = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getDb()
    const value = Reflect.get(client, prop, receiver)
    return typeof value === 'function' ? value.bind(client) : value
  },
})

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma ??= getDb()
