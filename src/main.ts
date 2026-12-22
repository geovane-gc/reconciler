import pg from 'pg'
import { buildApp } from './app.ts'
import { migrate } from './infrastructure/postgres/migrate.ts'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is required')

const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5_000 })
const app = buildApp(pool, { level: process.env.LOG_LEVEL ?? 'info' })

const logInsteadOfCrashing = (error: Error) =>
  app.log.error({ err: error }, 'idle database connection failed')
pool.on('error', logInsteadOfCrashing)
app.addHook('onClose', () => pool.end())

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down')
    void app.close()
  })
}

await migrate(pool)
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3000) })
