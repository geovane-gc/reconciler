import type { ItemStatus } from '../../../domain/reconciliation/value-objects/item-status.ts'
import type { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'
import type { Transaction } from '../../../domain/transaction/entities/transaction.ts'

export type ItemChange = { item: ReconciliationItem; previousStatus: ItemStatus | null }

export type TransactionScope =
  | { mode: 'all' }
  | { mode: 'affected'; revisitStatuses: readonly ItemStatus[] }

export abstract class ReconciliationRepository {
  abstract loadTransactions(scope: TransactionScope): Promise<{ left: Transaction[]; right: Transaction[] }>
  abstract findItems(references: string[]): Promise<ReconciliationItem[]>
  abstract saveRun(asOf: Date, changes: ItemChange[]): Promise<string>
}
