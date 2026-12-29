import type { ItemStatus } from '../../../domain/reconciliation/value-objects/item-status.ts'
import type { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'

export type ItemFilter = {
  status?: ItemStatus | undefined
  after?: string | undefined
  limit: number
}

export type UnresolvedCount = { status: ItemStatus; count: number }

export abstract class ReconciliationItemRepository {
  abstract list(leftSource: string, rightSource: string, filter: ItemFilter): Promise<ReconciliationItem[]>
  abstract countUnresolved(): Promise<UnresolvedCount[]>
}
