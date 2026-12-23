import type { ItemStatus } from '../../../domain/reconciliation/value-objects/item-status.ts'
import type { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'
import type { Transaction } from '../../../domain/transaction/entities/transaction.ts'

export type ItemChange = { item: ReconciliationItem; previousStatus: ItemStatus | null }

export interface ReconciliationSession {
  loadTransactions(scope: 'all' | 'affected'): Promise<{ left: Transaction[]; right: Transaction[] }>
  findItems(references: string[]): Promise<ReconciliationItem[]>
  saveRun(asOf: Date, changes: ItemChange[]): Promise<string>
}
