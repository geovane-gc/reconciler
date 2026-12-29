import type { Transaction } from '../../../domain/transaction/entities/transaction.ts'

export type KnownTransaction = { received: Transaction; stored: Transaction }

export abstract class TransactionRepository {
  abstract addNew(transactions: readonly Transaction[]): Promise<KnownTransaction[]>
}
