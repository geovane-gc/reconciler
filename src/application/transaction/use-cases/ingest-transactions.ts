import type { Transaction } from '../../../domain/transaction/entities/transaction.ts'
import type { TransactionRepository } from '../repositories/transaction-repository.ts'

export type IngestReport = {
  inserted: number
  replayed: number
  conflicts: string[]
}

export class IngestTransactions {
  private readonly repository: TransactionRepository

  constructor(repository: TransactionRepository) {
    this.repository = repository
  }

  async execute(batch: readonly Transaction[]): Promise<IngestReport> {
    const known = await this.repository.addNew(batch)
    const conflicts = known
      .filter(({ received, stored }) => !stored.hasSameContentAs(received))
      .map(({ received }) => received.externalId)

    return {
      inserted: batch.length - known.length,
      replayed: known.length - conflicts.length,
      conflicts,
    }
  }
}
