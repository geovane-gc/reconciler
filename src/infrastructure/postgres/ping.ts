import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { rethrowDriverError } from './rethrow-driver-error.ts'

export async function ping(db: NodePgDatabase): Promise<void> {
  await db.execute(sql`SELECT 1`).catch(rethrowDriverError)
}
