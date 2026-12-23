import type { Transaction } from '../../../domain/transaction/entities/transaction.ts'

export type KnownTransaction = { received: Transaction; stored: Transaction }

export interface TransactionRepository {
  addNew(transactions: readonly Transaction[]): Promise<KnownTransaction[]>
}
