import type { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'
import type { ItemFilter, ReconciliationItemRepository } from '../repositories/reconciliation-item-repository.ts'

export type ItemPage = { items: ReconciliationItem[]; next: string | null }

export class ListItems {
  private readonly repository: ReconciliationItemRepository

  constructor(repository: ReconciliationItemRepository) {
    this.repository = repository
  }

  async execute(leftSource: string, rightSource: string, filter: ItemFilter): Promise<ItemPage> {
    const items = await this.repository.list(leftSource, rightSource, filter)
    const isFull = items.length === filter.limit
    return { items, next: isFull ? items.at(-1)!.reference : null }
  }
}
