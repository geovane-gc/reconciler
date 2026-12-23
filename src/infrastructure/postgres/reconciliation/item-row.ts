import { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'
import { items } from '../schema.ts'

export const itemColumns = {
  reference: items.reference,
  status: items.status,
  leftIds: items.leftIds,
  rightIds: items.rightIds,
}

export function toItem(
  row: Pick<typeof items.$inferSelect, keyof typeof itemColumns>,
): ReconciliationItem {
  return new ReconciliationItem(row.reference, row.status, row.leftIds, row.rightIds)
}
