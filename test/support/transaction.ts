import { Money } from '../../src/domain/transaction/money.ts'
import { Transaction } from '../../src/domain/transaction/transaction.ts'

export type TransactionFields = {
  source: string
  externalId: string
  reference: string
  amount: bigint
  currency: string
  occurredAt: Date
}

export function toTransaction({ amount, currency, ...fields }: TransactionFields): Transaction {
  return new Transaction({ ...fields, money: new Money(amount, currency) })
}
