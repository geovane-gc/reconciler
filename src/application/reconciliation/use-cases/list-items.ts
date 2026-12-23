import type { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'
import type { ItemFilter, ItemQueries } from '../ports/item-queries.ts'

export type ItemPage = { items: ReconciliationItem[]; next: string | null }

export class ListItems {
  private readonly queries: ItemQueries

  constructor(queries: ItemQueries) {
    this.queries = queries
  }

  async execute(leftSource: string, rightSource: string, filter: ItemFilter): Promise<ItemPage> {
    const items = await this.queries.list(leftSource, rightSource, filter)
    const isFull = items.length === filter.limit
    return { items, next: isFull ? items.at(-1)!.reference : null }
  }
}
