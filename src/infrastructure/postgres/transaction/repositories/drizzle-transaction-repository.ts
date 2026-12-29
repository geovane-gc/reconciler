import { and, eq, sql } from 'drizzle-orm'
import {
  TransactionRepository,
  type KnownTransaction,
} from '../../../../application/transaction/repositories/transaction-repository.ts'
import type { Transaction } from '../../../../domain/transaction/entities/transaction.ts'
import { inTransaction, type PooledDatabase } from '../../in-transaction.ts'
import { transactions } from '../../schema.ts'
import { toTransaction, transactionColumns } from '../transaction-row.ts'

export class DrizzleTransactionRepository extends TransactionRepository {
  private readonly db: PooledDatabase

  constructor(db: PooledDatabase) {
    super()
    this.db = db
  }

  addNew(batch: readonly Transaction[]): Promise<KnownTransaction[]> {
    const inDeadlockFreeOrder = batch.toSorted(
      (a, b) => compare(a.source, b.source) || compare(a.externalId, b.externalId),
    )

    return inTransaction(this.db, async (tx) => {
      const insertIfNew = tx
        .insert(transactions)
        .values({
          source: sql.placeholder('source'),
          externalId: sql.placeholder('externalId'),
          reference: sql.placeholder('reference'),
          amount: sql.placeholder('amount'),
          currency: sql.placeholder('currency'),
          occurredAt: sql.placeholder('occurredAt'),
        })
        .onConflictDoNothing()
        .prepare('')
      const findStored = tx
        .select(transactionColumns)
        .from(transactions)
        .where(
          and(
            eq(transactions.source, sql.placeholder('source')),
            eq(transactions.externalId, sql.placeholder('externalId')),
          ),
        )
        .prepare('')

      const known: KnownTransaction[] = []
      for (const received of inDeadlockFreeOrder) {
        const { source, externalId, reference, money, occurredAt } = received
        const { amount, currency } = money
        const { rowCount } = await insertIfNew.execute({
          source,
          externalId,
          reference,
          amount,
          currency,
          occurredAt,
        })
        if (rowCount === 1) continue

        const rows = await findStored.execute({ source, externalId })
        known.push({ received, stored: toTransaction(rows[0]!) })
      }
      return known
    })
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
