import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { migrate } from '../../src/infrastructure/postgres/migrate.ts'

export async function startDatabase() {
  const container = await new PostgreSqlContainer('postgres:17-alpine').start()
  const pool = new pg.Pool({ connectionString: container.getConnectionUri() })
  await migrate(drizzle(pool))
  return {
    pool,
    clear: () => pool.query('TRUNCATE transactions, runs, items, item_events RESTART IDENTITY'),
    async stop() {
      await pool.end()
      await container.stop()
    },
  }
}
