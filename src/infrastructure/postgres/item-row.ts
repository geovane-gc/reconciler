import type { ItemStatus } from '../../domain/reconciliation/item-status.ts'
import { ReconciliationItem } from '../../domain/reconciliation/reconciliation-item.ts'

export type ItemRow = {
  reference: string
  status: ItemStatus
  left_ids: string[]
  right_ids: string[]
}

export function toItem(row: ItemRow): ReconciliationItem {
  return new ReconciliationItem(row.reference, row.status, row.left_ids, row.right_ids)
}
