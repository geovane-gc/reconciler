import type { PoolClient } from 'pg'
import type {
  ItemChange,
  ReconciliationSession,
} from '../../application/ports/reconciliation-session.ts'
import type { ReconciliationItem } from '../../domain/reconciliation/reconciliation-item.ts'
import type { SourcePair } from '../../domain/reconciliation/source-pair.ts'
import type { Transaction } from '../../domain/transaction/transaction.ts'
import { toItem, type ItemRow } from './item-row.ts'
import { toTransaction, type TransactionRow } from './transaction-row.ts'

export class PostgresReconciliationSession implements ReconciliationSession {
  private readonly client: PoolClient
  private readonly pair: SourcePair
  private readonly watermarkTakenBeforeReading: string

  private constructor(client: PoolClient, pair: SourcePair, watermarkTakenBeforeReading: string) {
    this.client = client
    this.pair = pair
    this.watermarkTakenBeforeReading = watermarkTakenBeforeReading
  }

  static async open(client: PoolClient, pair: SourcePair): Promise<PostgresReconciliationSession> {
    const { rows } = await client.query<{ watermark: string }>(
      'SELECT pg_snapshot_xmin(pg_current_snapshot()) AS watermark',
    )
    return new PostgresReconciliationSession(client, pair, rows[0]!.watermark)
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
    const { rows } = await this.client.query<ItemRow>(
      `SELECT reference, status, left_ids, right_ids FROM items
       WHERE left_source = $1 AND right_source = $2 AND reference = ANY($3)`,
      [this.pair.left, this.pair.right, references],
    )
    return rows.map(toItem)
  }

  async saveRun(asOf: Date, changes: ItemChange[]): Promise<string> {
    const { left, right } = this.pair
    const created = await this.client.query<{ id: string }>(
      `INSERT INTO runs (left_source, right_source, as_of, watermark)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [left, right, asOf, this.watermarkTakenBeforeReading],
    )
    const runId = created.rows[0]!.id

    for (const { item, previousStatus } of changes) {
      await this.client.query(
        `INSERT INTO items (left_source, right_source, reference, status, left_ids, right_ids, run_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (left_source, right_source, reference) DO UPDATE
         SET status = EXCLUDED.status, left_ids = EXCLUDED.left_ids,
             right_ids = EXCLUDED.right_ids, run_id = EXCLUDED.run_id`,
        [left, right, item.reference, item.status, item.leftIds, item.rightIds, runId],
      )
      await this.client.query(
        `INSERT INTO item_events (left_source, right_source, reference, from_status, to_status, run_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [left, right, item.reference, previousStatus, item.status, runId],
      )
    }
    return runId
  }

  private async lastWatermark(): Promise<string | undefined> {
    const { rows } = await this.client.query<{ watermark: string }>(
      `SELECT watermark FROM runs WHERE left_source = $1 AND right_source = $2
       ORDER BY id DESC LIMIT 1`,
      [this.pair.left, this.pair.right],
    )
    return rows[0]?.watermark
  }

  private async readAllInOneSnapshot(): Promise<Transaction[]> {
    const { rows } = await this.client.query<TransactionRow>(
      'SELECT * FROM transactions WHERE source IN ($1, $2)',
      [this.pair.left, this.pair.right],
    )
    return rows.map(toTransaction)
  }

  private async readAffectedInOneSnapshot(since: string): Promise<Transaction[]> {
    const { rows } = await this.client.query<TransactionRow>(
      `WITH affected AS (
         SELECT reference FROM transactions WHERE source IN ($1, $2) AND ingested_xid >= $3
         UNION
         SELECT reference FROM items
         WHERE left_source = $1 AND right_source = $2
           AND status IN ('pending', 'missing_left', 'missing_right')
       )
       SELECT t.* FROM transactions t JOIN affected USING (reference) WHERE t.source IN ($1, $2)`,
      [this.pair.left, this.pair.right, since],
    )
    return rows.map(toTransaction)
  }
}
