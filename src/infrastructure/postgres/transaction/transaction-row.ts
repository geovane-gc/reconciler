import { Money } from '../../../domain/transaction/value-objects/money.ts'
import { Transaction } from '../../../domain/transaction/entities/transaction.ts'
import { transactions } from '../schema.ts'

export const transactionColumns = {
  source: transactions.source,
  externalId: transactions.externalId,
  reference: transactions.reference,
  amount: transactions.amount,
  currency: transactions.currency,
  occurredAt: transactions.occurredAt,
}

export function toTransaction({
  amount,
  currency,
  ...row
}: Pick<typeof transactions.$inferSelect, keyof typeof transactionColumns>): Transaction {
  return new Transaction({ ...row, money: new Money(amount, currency) })
}
