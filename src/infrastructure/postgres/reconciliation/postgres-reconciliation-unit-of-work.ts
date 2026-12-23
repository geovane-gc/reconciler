import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { RunInProgressError } from '../../../application/reconciliation/errors/run-in-progress-error.ts'
import type { ReconciliationSession } from '../../../application/reconciliation/ports/reconciliation-session.ts'
import type { ReconciliationUnitOfWork } from '../../../application/reconciliation/ports/reconciliation-unit-of-work.ts'
import type { SourcePair } from '../../../domain/reconciliation/value-objects/source-pair.ts'
import {
  PostgresReconciliationSession,
  type OpenTransaction,
} from './postgres-reconciliation-session.ts'
import { rethrowDriverError } from '../rethrow-driver-error.ts'

export class PostgresReconciliationUnitOfWork implements ReconciliationUnitOfWork {
  private readonly db: NodePgDatabase

  constructor(db: NodePgDatabase) {
    this.db = db
  }

  execute<T>(pair: SourcePair, work: (session: ReconciliationSession) => Promise<T>): Promise<T> {
    return this.db
      .transaction(
        async (tx) => {
          await this.lockPairUntilCommit(tx, pair)
          return work(await PostgresReconciliationSession.open(tx, pair))
        },
        { isolationLevel: 'read committed' },
      )
      .catch(rethrowDriverError)
  }

  private async lockPairUntilCommit(tx: OpenTransaction, pair: SourcePair): Promise<void> {
    const { rows } = await tx.execute<{ acquired: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${JSON.stringify([pair.left, pair.right])}, 0)) AS acquired`,
    )
    if (!rows[0]!.acquired) throw new RunInProgressError()
  }
}
