import { sql } from 'drizzle-orm'
import { RunInProgressError } from '../../../application/reconciliation/errors/run-in-progress-error.ts'
import type { ReconciliationSession } from '../../../application/reconciliation/ports/reconciliation-session.ts'
import type { ReconciliationUnitOfWork } from '../../../application/reconciliation/ports/reconciliation-unit-of-work.ts'
import type { SourcePair } from '../../../domain/reconciliation/value-objects/source-pair.ts'
import { PostgresReconciliationSession } from './postgres-reconciliation-session.ts'
import { inTransaction, type OpenTransaction, type PooledDatabase } from '../in-transaction.ts'

export class PostgresReconciliationUnitOfWork implements ReconciliationUnitOfWork {
  private readonly db: PooledDatabase

  constructor(db: PooledDatabase) {
    this.db = db
  }

  execute<T>(pair: SourcePair, work: (session: ReconciliationSession) => Promise<T>): Promise<T> {
    return inTransaction(this.db, async (tx) => {
      await this.lockPairUntilCommit(tx, pair)
      return work(await PostgresReconciliationSession.open(tx, pair))
    })
  }

  private async lockPairUntilCommit(tx: OpenTransaction, pair: SourcePair): Promise<void> {
    const { rows } = await tx.execute<{ acquired: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${JSON.stringify([pair.left, pair.right])}, 0)) AS acquired`,
    )
    if (!rows[0]!.acquired) throw new RunInProgressError()
  }
}
