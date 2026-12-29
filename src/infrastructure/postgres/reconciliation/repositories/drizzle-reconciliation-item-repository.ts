import { and, count, eq, gt } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import {
  ReconciliationItemRepository,
  type ItemFilter,
  type UnresolvedCount,
} from '../../../../application/reconciliation/repositories/reconciliation-item-repository.ts'
import type { ReconciliationItem } from '../../../../domain/reconciliation/entities/reconciliation-item.ts'
import { itemColumns, toItem } from '../item-row.ts'
import { rethrowDriverError } from '../../rethrow-driver-error.ts'
import { isUnresolved, items } from '../../schema.ts'

export class DrizzleReconciliationItemRepository extends ReconciliationItemRepository {
  private readonly db: NodePgDatabase

  constructor(db: NodePgDatabase) {
    super()
    this.db = db
  }

  async list(
    leftSource: string,
    rightSource: string,
    filter: ItemFilter,
  ): Promise<ReconciliationItem[]> {
    const rows = await this.db
      .select(itemColumns)
      .from(items)
      .where(
        and(
          eq(items.leftSource, leftSource),
          eq(items.rightSource, rightSource),
          filter.status === undefined ? undefined : eq(items.status, filter.status),
          filter.after === undefined ? undefined : gt(items.reference, filter.after),
        ),
      )
      .orderBy(items.reference)
      .limit(filter.limit)
      .catch(rethrowDriverError)
    return rows.map(toItem)
  }

  countUnresolved(): Promise<UnresolvedCount[]> {
    return this.db
      .select({ status: items.status, count: count() })
      .from(items)
      .where(isUnresolved)
      .groupBy(items.status)
      .catch(rethrowDriverError)
  }
}
