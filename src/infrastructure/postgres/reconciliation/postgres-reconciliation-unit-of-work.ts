import type { ReconciliationUnitOfWork } from '../../../application/reconciliation/ports/reconciliation-unit-of-work.ts'
import type { ReconciliationRepository } from '../../../application/reconciliation/repositories/reconciliation-repository.ts'
import type { SourcePair } from '../../../domain/reconciliation/value-objects/source-pair.ts'
import { inTransaction, type PooledDatabase } from '../in-transaction.ts'
import { DrizzleReconciliationRepository } from './repositories/drizzle-reconciliation-repository.ts'

export class PostgresReconciliationUnitOfWork implements ReconciliationUnitOfWork {
  private readonly db: PooledDatabase

  constructor(db: PooledDatabase) {
    this.db = db
  }

  execute<T>(pair: SourcePair, work: (repository: ReconciliationRepository) => Promise<T>): Promise<T> {
    return inTransaction(this.db, async (tx) =>
      work(await DrizzleReconciliationRepository.open(tx, pair)),
    )
  }
}
