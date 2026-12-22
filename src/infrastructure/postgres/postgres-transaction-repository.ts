import type { Pool } from 'pg'
import type {
  KnownTransaction,
  TransactionRepository,
} from '../../application/ports/transaction-repository.ts'
import type { Transaction } from '../../domain/transaction/transaction.ts'
import { toTransaction, type TransactionRow } from './transaction-row.ts'
import { withTransaction } from './with-transaction.ts'

export class PostgresTransactionRepository implements TransactionRepository {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  addNew(transactions: readonly Transaction[]): Promise<KnownTransaction[]> {
    const inDeadlockFreeOrder = transactions.toSorted(
      (a, b) => compare(a.source, b.source) || compare(a.externalId, b.externalId),
    )

    return withTransaction(this.pool, async (client) => {
      const known: KnownTransaction[] = []
      for (const received of inDeadlockFreeOrder) {
        const { source, externalId, reference, money, occurredAt } = received
        const { rowCount } = await client.query(
          `INSERT INTO transactions (source, external_id, reference, amount, currency, occurred_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT DO NOTHING`,
          [source, externalId, reference, money.amount.toString(), money.currency, occurredAt],
        )
        if (rowCount === 1) continue

        const { rows } = await client.query<TransactionRow>(
          'SELECT * FROM transactions WHERE source = $1 AND external_id = $2',
          [source, externalId],
        )
        known.push({ received, stored: toTransaction(rows[0]!) })
      }
      return known
    })
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
