import { readFile } from 'node:fs/promises'
import type { Pool, PoolClient } from 'pg'
import { reconcile, type Options, type Result, type Status, type Transaction } from './reconcile.ts'

export type IngestReport = {
  inserted: number
  replayed: number
  /** Ids that were already stored with different content. The stored version is kept. */
  conflicts: string[]
}

export type RunReport = { runId: string; changed: Result[]; total: number }

type TransactionRow = {
  source: string
  external_id: string
  reference: string
  amount: string
  currency: string
  occurred_at: Date
}

type ItemRow = { reference: string; status: Status; left_ids: string[]; right_ids: string[] }

export async function migrate(pool: Pool): Promise<void> {
  await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'))
}

/** Safe to call again with the same batch: known ids are skipped. */
export async function ingest(pool: Pool, batch: Transaction[]): Promise<IngestReport> {
  // A fixed lock order, so two overlapping batches cannot deadlock.
  const ordered = batch.toSorted(
    (a, b) => compare(a.source, b.source) || compare(a.externalId, b.externalId),
  )

  return inTransaction(pool, async (client) => {
    const report: IngestReport = { inserted: 0, replayed: 0, conflicts: [] }
    for (const t of ordered) {
      const { rowCount } = await client.query(
        `INSERT INTO transactions (source, external_id, reference, amount, currency, occurred_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [t.source, t.externalId, t.reference, t.amount.toString(), t.currency, t.occurredAt],
      )
      if (rowCount === 1) {
        report.inserted++
        continue
      }
      const { rows } = await client.query<TransactionRow>(
        'SELECT * FROM transactions WHERE source = $1 AND external_id = $2',
        [t.source, t.externalId],
      )
      if (rows[0] && sameContent(toTransaction(rows[0]), t)) report.replayed++
      else report.conflicts.push(t.externalId)
    }
    return report
  })
}

/** Reconciles two sources and records only what changed since the last run. */
export async function run(
  pool: Pool,
  leftSource: string,
  rightSource: string,
  options: Options,
): Promise<RunReport> {
  if (leftSource === rightSource) throw new Error('the two sources must be different')

  return inTransaction(pool, async (client) => {
    // One run at a time per pair. See docs/decisions.md for why this needs READ COMMITTED.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      JSON.stringify([leftSource, rightSource]),
    ])

    // Both sides in one statement, so they come from the same snapshot.
    const { rows } = await client.query<TransactionRow>(
      'SELECT * FROM transactions WHERE source IN ($1, $2)',
      [leftSource, rightSource],
    )
    const transactions = rows.map(toTransaction)
    const results = reconcile(
      transactions.filter((t) => t.source === leftSource),
      transactions.filter((t) => t.source === rightSource),
      options,
    )

    const stored = await client.query<ItemRow>(
      `SELECT reference, status, left_ids, right_ids FROM items
       WHERE left_source = $1 AND right_source = $2`,
      [leftSource, rightSource],
    )
    const previous = new Map(stored.rows.map((item) => [item.reference, item]))

    const created = await client.query<{ id: string }>(
      'INSERT INTO runs (left_source, right_source, as_of) VALUES ($1, $2, $3) RETURNING id',
      [leftSource, rightSource, options.asOf],
    )
    const runId = created.rows[0]!.id

    const changed = results.filter((result) => hasChanged(previous.get(result.reference), result))
    for (const result of changed) {
      await client.query(
        `INSERT INTO items (left_source, right_source, reference, status, left_ids, right_ids, run_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (left_source, right_source, reference) DO UPDATE
         SET status = EXCLUDED.status, left_ids = EXCLUDED.left_ids,
             right_ids = EXCLUDED.right_ids, run_id = EXCLUDED.run_id`,
        [leftSource, rightSource, result.reference, result.status, result.leftIds, result.rightIds, runId],
      )
      await client.query(
        `INSERT INTO item_events (left_source, right_source, reference, from_status, to_status, run_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          leftSource,
          rightSource,
          result.reference,
          previous.get(result.reference)?.status ?? null,
          result.status,
          runId,
        ],
      )
    }
    return { runId, changed, total: results.length }
  })
}

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let broken = false
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    const value = await work(client)
    await client.query('COMMIT')
    return value
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {
      broken = true
    })
    throw error
  } finally {
    client.release(broken)
  }
}

function hasChanged(before: ItemRow | undefined, after: Result): boolean {
  return (
    !before ||
    before.status !== after.status ||
    !sameList(before.left_ids, after.leftIds) ||
    !sameList(before.right_ids, after.rightIds)
  )
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

function sameContent(a: Transaction, b: Transaction): boolean {
  return (
    a.reference === b.reference &&
    a.amount === b.amount &&
    a.currency === b.currency &&
    a.occurredAt.getTime() === b.occurredAt.getTime()
  )
}

function toTransaction(row: TransactionRow): Transaction {
  return {
    source: row.source,
    externalId: row.external_id,
    reference: row.reference,
    amount: BigInt(row.amount),
    currency: row.currency,
    occurredAt: row.occurred_at,
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
