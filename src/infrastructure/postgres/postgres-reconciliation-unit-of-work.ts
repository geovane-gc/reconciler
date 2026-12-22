import type { Pool, PoolClient } from 'pg'
import { RunInProgressError } from '../../application/errors/run-in-progress-error.ts'
import type { ReconciliationSession } from '../../application/ports/reconciliation-session.ts'
import type { ReconciliationUnitOfWork } from '../../application/ports/reconciliation-unit-of-work.ts'
import type { SourcePair } from '../../domain/reconciliation/source-pair.ts'
import { PostgresReconciliationSession } from './postgres-reconciliation-session.ts'
import { withTransaction } from './with-transaction.ts'

export class PostgresReconciliationUnitOfWork implements ReconciliationUnitOfWork {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  execute<T>(pair: SourcePair, work: (session: ReconciliationSession) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, async (client) => {
      await this.lockPairUntilCommit(client, pair)
      return work(await PostgresReconciliationSession.open(client, pair))
    })
  }

  private async lockPairUntilCommit(client: PoolClient, pair: SourcePair): Promise<void> {
    const { rows } = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired',
      [JSON.stringify([pair.left, pair.right])],
    )
    if (!rows[0]!.acquired) throw new RunInProgressError()
  }
}
