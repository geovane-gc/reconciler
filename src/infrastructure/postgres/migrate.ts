import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate as applyMigrations } from 'drizzle-orm/node-postgres/migrator'
import { rethrowDriverError } from './rethrow-driver-error.ts'

export async function migrate(db: NodePgDatabase): Promise<void> {
  const migrationsFolder = fileURLToPath(new URL('./migrations', import.meta.url))
  await db
    .transaction(async (oneInstanceAtATime) => {
      await oneInstanceAtATime.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('reconciler migrations', 0))`,
      )
      await applyMigrations(db, { migrationsFolder })
    })
    .catch(rethrowDriverError)
}
