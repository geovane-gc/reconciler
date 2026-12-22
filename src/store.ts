import { readFile } from 'node:fs/promises'
import type { Pool, PoolClient } from 'pg'
import { reconcile, type Options, type Result, type Status, type Transaction } from './reconcile.ts'

export type IngestReport = {
  inserted: number
  replayed: number
  /** Ids that were already stored with different content. The stored version is kept. */
  conflicts: string[]
}

export type RunOptions = Options & {
  /** Reads the whole history instead of only what may have changed. */
  full?: boolean
}

export type RunReport = {
  runId: string
  changed: Result[]
  /** How many references this run looked at. */
  examined: number
}

export class RunInProgressError extends Error {
  constructor() {
    super('another run of these two sources is in progress')
  }
}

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

/**
 * Reconciles two sources and records only what changed since the last run.
 * Throws RunInProgressError if the same pair is already being reconciled.
 */
export async function run(
  pool: Pool,
  leftSource: string,
  rightSource: string,
  options: RunOptions,
): Promise<RunReport> {
  if (leftSource === rightSource) throw new Error('the two sources must be different')

  return inTransaction(pool, async (client) => {
    // One run at a time per pair. See docs/decisions.md for why this needs READ COMMITTED.
    const lock = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired',
      [JSON.stringify([leftSource, rightSource])],
    )
    if (!lock.rows[0]!.acquired) throw new RunInProgressError()

    const last = await client.query<{ watermark: string }>(
      `SELECT watermark FROM runs WHERE left_source = $1 AND right_source = $2
       ORDER BY id DESC LIMIT 1`,
      [leftSource, rightSource],
    )
    // Taken before reading: a row stored in between is read now and again next time, never skipped.
    const current = await client.query<{ watermark: string }>(
      'SELECT pg_snapshot_xmin(pg_current_snapshot()) AS watermark',
    )
    const watermark = current.rows[0]!.watermark

    const since = options.full ? undefined : last.rows[0]?.watermark
    const transactions = since
      ? await readAffected(client, leftSource, rightSource, since)
      : await readAll(client, leftSource, rightSource)
    const results = reconcile(
      transactions.filter((t) => t.source === leftSource),
      transactions.filter((t) => t.source === rightSource),
      options,
    )

    const stored = await client.query<ItemRow>(
      `SELECT reference, status, left_ids, right_ids FROM items
       WHERE left_source = $1 AND right_source = $2 AND reference = ANY($3)`,
      [leftSource, rightSource, results.map((result) => result.reference)],
    )
    const previous = new Map(stored.rows.map((item) => [item.reference, item]))

    const created = await client.query<{ id: string }>(
      `INSERT INTO runs (left_source, right_source, as_of, watermark)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [leftSource, rightSource, options.asOf, watermark],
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
    return { runId, changed, examined: results.length }
  })
}

export type ItemFilter = {
  status?: Status | undefined
  /** Only references after this one, to read the next page. */
  after?: string | undefined
  limit: number
}

export async function listItems(
  pool: Pool,
  leftSource: string,
  rightSource: string,
  filter: ItemFilter,
): Promise<Result[]> {
  const { rows } = await pool.query<ItemRow>(
    `SELECT reference, status, left_ids, right_ids FROM items
     WHERE left_source = $1 AND right_source = $2
       AND ($3::text IS NULL OR status = $3)
       AND ($4::text IS NULL OR reference > $4)
     ORDER BY reference LIMIT $5`,
    [leftSource, rightSource, filter.status ?? null, filter.after ?? null, filter.limit],
  )
  return rows.map((row) => ({
    reference: row.reference,
    status: row.status,
    leftIds: row.left_ids,
    rightIds: row.right_ids,
  }))
}

// Each reader gets both sides in one statement, so they come from the same snapshot.

async function readAll(client: PoolClient, left: string, right: string): Promise<Transaction[]> {
  const { rows } = await client.query<TransactionRow>(
    'SELECT * FROM transactions WHERE source IN ($1, $2)',
    [left, right],
  )
  return rows.map(toTransaction)
}

/**
 * Reads every transaction of the references whose status may differ from the last run: those with
 * new transactions, and those whose status depends on the time or the grace period.
 */
async function readAffected(
  client: PoolClient,
  left: string,
  right: string,
  since: string,
): Promise<Transaction[]> {
  const { rows } = await client.query<TransactionRow>(
    `WITH affected AS (
       SELECT reference FROM transactions WHERE source IN ($1, $2) AND ingested_xid >= $3
       UNION
       SELECT reference FROM items
       WHERE left_source = $1 AND right_source = $2
         AND status IN ('pending', 'missing_left', 'missing_right')
     )
     SELECT t.* FROM transactions t JOIN affected USING (reference) WHERE t.source IN ($1, $2)`,
    [left, right, since],
  )
  return rows.map(toTransaction)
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
