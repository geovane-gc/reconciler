import { Money } from '../../domain/transaction/money.ts'
import { Transaction } from '../../domain/transaction/transaction.ts'

export type TransactionRow = {
  source: string
  external_id: string
  reference: string
  amount: string
  currency: string
  occurred_at: Date
}

export function toTransaction(row: TransactionRow): Transaction {
  return new Transaction({
    source: row.source,
    externalId: row.external_id,
    reference: row.reference,
    money: new Money(BigInt(row.amount), row.currency),
    occurredAt: row.occurred_at,
  })
}
