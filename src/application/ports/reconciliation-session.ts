import type { ItemStatus } from '../../domain/reconciliation/item-status.ts'
import type { ReconciliationItem } from '../../domain/reconciliation/reconciliation-item.ts'
import type { Transaction } from '../../domain/transaction/transaction.ts'

export type ItemChange = { item: ReconciliationItem; previousStatus: ItemStatus | null }

export interface ReconciliationSession {
  loadTransactions(scope: 'all' | 'affected'): Promise<{ left: Transaction[]; right: Transaction[] }>
  findItems(references: string[]): Promise<ReconciliationItem[]>
  saveRun(asOf: Date, changes: ItemChange[]): Promise<string>
}
