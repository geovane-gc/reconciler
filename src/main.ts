import { drizzle } from 'drizzle-orm/node-postgres'
import { buildApp } from './app.ts'
import { migrate } from './infrastructure/postgres/migrate.ts'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is required')

const db = drizzle({ connection: { connectionString, connectionTimeoutMillis: 5_000 } })
const app = buildApp(db, { level: process.env.LOG_LEVEL ?? 'info' })

const logInsteadOfCrashing = (error: Error) =>
  app.log.error({ err: error }, 'idle database connection failed')
db.$client.on('error', logInsteadOfCrashing)
app.addHook('onClose', () => db.$client.end())

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down')
    void app.close()
  })
}

await migrate(db)
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3000) })
