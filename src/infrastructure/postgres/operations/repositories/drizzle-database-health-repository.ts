import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { DatabaseHealthRepository } from '../../../../application/operations/repositories/database-health-repository.ts'
import { rethrowDriverError } from '../../rethrow-driver-error.ts'

export class DrizzleDatabaseHealthRepository extends DatabaseHealthRepository {
  private readonly db: NodePgDatabase

  constructor(db: NodePgDatabase) {
    super()
    this.db = db
  }

  async ping(): Promise<void> {
    await this.db.execute(sql`SELECT 1`).catch(rethrowDriverError)
  }
}
