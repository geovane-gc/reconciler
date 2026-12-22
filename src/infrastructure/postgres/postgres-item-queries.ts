import type { Pool } from 'pg'
import type {
  ItemFilter,
  ItemQueries,
  UnresolvedCount,
} from '../../application/ports/item-queries.ts'
import type { ReconciliationItem } from '../../domain/reconciliation/reconciliation-item.ts'
import { toItem, type ItemRow } from './item-row.ts'

export class PostgresItemQueries implements ItemQueries {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  async list(
    leftSource: string,
    rightSource: string,
    filter: ItemFilter,
  ): Promise<ReconciliationItem[]> {
    const { rows } = await this.pool.query<ItemRow>(
      `SELECT reference, status, left_ids, right_ids FROM items
       WHERE left_source = $1 AND right_source = $2
         AND ($3::text IS NULL OR status = $3)
         AND ($4::text IS NULL OR reference > $4)
       ORDER BY reference LIMIT $5`,
      [leftSource, rightSource, filter.status ?? null, filter.after ?? null, filter.limit],
    )
    return rows.map(toItem)
  }

  async countUnresolved(): Promise<UnresolvedCount[]> {
    const { rows } = await this.pool.query<UnresolvedCount>(
      `SELECT status, count(*)::int AS count FROM items WHERE status <> 'matched' GROUP BY status`,
    )
    return rows
  }
}
