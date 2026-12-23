import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { union } from 'drizzle-orm/pg-core'
import type {
  ItemChange,
  ReconciliationSession,
} from '../../../application/reconciliation/ports/reconciliation-session.ts'
import type { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'
import type { SourcePair } from '../../../domain/reconciliation/value-objects/source-pair.ts'
import type { Transaction } from '../../../domain/transaction/entities/transaction.ts'
import { itemColumns, toItem } from './item-row.ts'
import { isWaiting, itemEvents, items, runs, transactions } from '../schema.ts'
import { toTransaction, transactionColumns } from '../transaction/transaction-row.ts'

export type OpenTransaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

export class PostgresReconciliationSession implements ReconciliationSession {
  private readonly tx: OpenTransaction
  private readonly pair: SourcePair
  private readonly watermarkTakenBeforeReading: string

  private constructor(tx: OpenTransaction, pair: SourcePair, watermarkTakenBeforeReading: string) {
    this.tx = tx
    this.pair = pair
    this.watermarkTakenBeforeReading = watermarkTakenBeforeReading
  }

  static async open(tx: OpenTransaction, pair: SourcePair): Promise<PostgresReconciliationSession> {
    const { rows } = await tx.execute<{ watermark: string }>(
      sql`SELECT pg_snapshot_xmin(pg_current_snapshot()) AS watermark`,
    )
    return new PostgresReconciliationSession(tx, pair, rows[0]!.watermark)
  }

  async loadTransactions(
    scope: 'all' | 'affected',
  ): Promise<{ left: Transaction[]; right: Transaction[] }> {
    const since = scope === 'affected' ? await this.lastWatermark() : undefined
    const transactions = since
      ? await this.readAffectedInOneSnapshot(since)
      : await this.readAllInOneSnapshot()
    return {
      left: transactions.filter((t) => t.source === this.pair.left),
      right: transactions.filter((t) => t.source === this.pair.right),
    }
  }

  async findItems(references: string[]): Promise<ReconciliationItem[]> {
    const rows = await this.tx
      .select(itemColumns)
      .from(items)
      .where(
        and(
          eq(items.leftSource, this.pair.left),
          eq(items.rightSource, this.pair.right),
          sql`${items.reference} = ANY(${sql.param(references)})`,
        ),
      )
    return rows.map(toItem)
  }

  async saveRun(asOf: Date, changes: ItemChange[]): Promise<string> {
    const { left, right } = this.pair
    const created = await this.tx
      .insert(runs)
      .values({
        leftSource: left,
        rightSource: right,
        asOf,
        watermark: this.watermarkTakenBeforeReading,
      })
      .returning({ id: runs.id })
    const runId = created[0]!.id

    const key = { leftSource: left, rightSource: right, reference: sql.placeholder('reference') }
    const upsertItem = this.tx
      .insert(items)
      .values({
        ...key,
        status: sql.placeholder('status'),
        leftIds: sql.placeholder('leftIds'),
        rightIds: sql.placeholder('rightIds'),
        runId,
      })
      .onConflictDoUpdate({
        target: [items.leftSource, items.rightSource, items.reference],
        set: {
          status: sql`excluded.status`,
          leftIds: sql`excluded.left_ids`,
          rightIds: sql`excluded.right_ids`,
          runId: sql`excluded.run_id`,
        },
      })
      .prepare('')
    const insertEvent = this.tx
      .insert(itemEvents)
      .values({
        ...key,
        fromStatus: sql.placeholder('fromStatus'),
        toStatus: sql.placeholder('toStatus'),
        runId,
      })
      .prepare('')

    for (const { item, previousStatus } of changes) {
      const { reference, status, leftIds, rightIds } = item
      await upsertItem.execute({ reference, status, leftIds, rightIds })
      await insertEvent.execute({ reference, fromStatus: previousStatus, toStatus: status })
    }
    return runId.toString()
  }

  private async lastWatermark(): Promise<string | undefined> {
    const rows = await this.tx
      .select({ watermark: runs.watermark })
      .from(runs)
      .where(and(eq(runs.leftSource, this.pair.left), eq(runs.rightSource, this.pair.right)))
      .orderBy(desc(runs.id))
      .limit(1)
    return rows[0]?.watermark
  }

  private async readAllInOneSnapshot(): Promise<Transaction[]> {
    const rows = await this.tx
      .select(transactionColumns)
      .from(transactions)
      .where(inArray(transactions.source, [this.pair.left, this.pair.right]))
    return rows.map(toTransaction)
  }

  private async readAffectedInOneSnapshot(since: string): Promise<Transaction[]> {
    const fromEitherSource = inArray(transactions.source, [this.pair.left, this.pair.right])
    const affected = this.tx.$with('affected').as(
      union(
        this.tx
          .select({ reference: transactions.reference })
          .from(transactions)
          .where(and(fromEitherSource, gte(transactions.ingestedXid, since))),
        this.tx
          .select({ reference: items.reference })
          .from(items)
          .where(
            and(
              eq(items.leftSource, this.pair.left),
              eq(items.rightSource, this.pair.right),
              isWaiting,
            ),
          ),
      ),
    )
    const rows = await this.tx
      .with(affected)
      .select(transactionColumns)
      .from(transactions)
      .innerJoin(affected, eq(transactions.reference, affected.reference))
      .where(fromEitherSource)
    return rows.map(toTransaction)
  }
}
