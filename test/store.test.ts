import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import * as fc from 'fast-check'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Transaction } from '../src/reconcile.ts'
import { ingest, migrate, run } from '../src/store.ts'

let container: StartedPostgreSqlContainer
let pool: pg.Pool

const options = { asOf: new Date('2026-01-10T12:00:00Z'), graceMs: 60_000 }

function tx(source: string, n: number, overrides: Partial<Transaction> = {}): Transaction {
  return {
    source,
    externalId: `${source}-${n}`,
    reference: `order-${n}`,
    amount: 1000n,
    currency: 'USD',
    occurredAt: new Date('2026-01-10T10:00:00Z'),
    ...overrides,
  }
}

async function history(): Promise<string[]> {
  const { rows } = await pool.query('SELECT from_status, to_status FROM item_events ORDER BY id')
  return rows.map((r) => `${r.from_status ?? 'new'} -> ${r.to_status}`)
}

async function count(table: 'transactions' | 'runs' | 'items' | 'item_events'): Promise<number> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table}`)
  return rows[0].n
}

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start()
  pool = new pg.Pool({ connectionString: container.getConnectionUri() })
  await migrate(pool)
}, 120_000)

afterAll(async () => {
  await pool?.end()
  await container?.stop()
})

beforeEach(async () => {
  await pool.query('TRUNCATE transactions, runs, items, item_events RESTART IDENTITY')
})

test('replaying a batch stores nothing new', async () => {
  const batch = [tx('bank', 1), tx('bank', 2)]
  expect(await ingest(pool, batch)).toEqual({ inserted: 2, replayed: 0, conflicts: [] })
  expect(await ingest(pool, batch)).toEqual({ inserted: 0, replayed: 2, conflicts: [] })
  expect(await count('transactions')).toBe(2)
})

test('reports an id that comes back with different content and keeps the original', async () => {
  await ingest(pool, [tx('bank', 1)])
  const report = await ingest(pool, [tx('bank', 1, { amount: 999n })])
  expect(report.conflicts).toEqual(['bank-1'])
  const { rows } = await pool.query('SELECT amount FROM transactions')
  expect(rows).toEqual([{ amount: '1000' }])
})

test('overlapping batches sent at the same time in opposite orders all succeed', async () => {
  const batch = Array.from({ length: 50 }, (_, i) => tx('bank', i))
  const reports = await Promise.all(
    Array.from({ length: 6 }, (_, i) => ingest(pool, i % 2 ? batch : batch.toReversed())),
  )
  expect(reports.reduce((sum, r) => sum + r.inserted, 0)).toBe(50)
  expect(await count('transactions')).toBe(50)
})

test('a late transaction resolves a missing one and leaves a trail', async () => {
  await ingest(pool, [tx('ledger', 1)])
  await run(pool, 'ledger', 'bank', options)
  await ingest(pool, [tx('bank', 1)])
  await run(pool, 'ledger', 'bank', options)
  expect(await history()).toEqual(['new -> missing_right', 'missing_right -> matched'])
})

test('running again without new data changes nothing', async () => {
  await ingest(pool, [tx('ledger', 1), tx('bank', 1)])
  await run(pool, 'ledger', 'bank', options)
  const second = await run(pool, 'ledger', 'bank', options)
  expect(second).toMatchObject({ changed: [] })
  expect(await count('item_events')).toBe(1)
})

test('concurrent runs record each change once', async () => {
  await ingest(pool, [tx('ledger', 1), tx('bank', 1), tx('ledger', 2)])
  await Promise.all(Array.from({ length: 5 }, () => run(pool, 'ledger', 'bank', options)))
  expect(await history()).toEqual(['new -> matched', 'new -> missing_right'])
})

test('a run that fails halfway leaves nothing behind and can be repeated', async () => {
  await ingest(pool, [tx('ledger', 1), tx('bank', 1), tx('ledger', 2)])
  await pool.query(`ALTER TABLE item_events ADD CONSTRAINT boom CHECK (reference <> 'order-2')`)
  try {
    await expect(run(pool, 'ledger', 'bank', options)).rejects.toThrow('boom')
  } finally {
    await pool.query('ALTER TABLE item_events DROP CONSTRAINT boom')
  }
  expect([await count('runs'), await count('items'), await count('item_events')]).toEqual([0, 0, 0])

  await run(pool, 'ledger', 'bank', options)
  expect(await count('items')).toBe(2)
})

test('looks only at new and waiting references', async () => {
  await ingest(pool, [tx('ledger', 1), tx('bank', 1), tx('ledger', 2)])
  await run(pool, 'ledger', 'bank', options)
  await ingest(pool, [tx('ledger', 3), tx('bank', 3)])
  // 2 is still waiting for its other side and 3 is new. 1 is settled.
  expect(await run(pool, 'ledger', 'bank', options)).toMatchObject({ examined: 2 })
})

test('a pending item expires without any new data', async () => {
  await ingest(pool, [tx('ledger', 1, { occurredAt: options.asOf })])
  await run(pool, 'ledger', 'bank', options)
  const later = new Date(options.asOf.getTime() + options.graceMs + 1)
  await run(pool, 'ledger', 'bank', { ...options, asOf: later })
  expect(await history()).toEqual(['new -> pending', 'pending -> missing_right'])
})

test('does not skip a transaction that started before a run and committed after it', async () => {
  await ingest(pool, [tx('ledger', 1), tx('bank', 1)])
  await run(pool, 'ledger', 'bank', options)

  const slow = await pool.connect()
  try {
    await slow.query('BEGIN')
    await slow.query(
      `INSERT INTO transactions (source, external_id, reference, amount, currency, occurred_at)
       VALUES ('bank', 'bank-1b', 'order-1', 1000, 'USD', now())`,
    )
    await ingest(pool, [tx('ledger', 2), tx('bank', 2)])
    await run(pool, 'ledger', 'bank', options)
    await slow.query('COMMIT')
  } finally {
    slow.release()
  }

  const { changed } = await run(pool, 'ledger', 'bank', options)
  expect(changed).toMatchObject([{ reference: 'order-1', status: 'duplicate' }])
})

test('incremental runs end in the same state as a full run', async () => {
  const transaction = fc.record({
    source: fc.constantFrom('ledger', 'bank'),
    externalId: fc.integer({ min: 1, max: 12 }).map(String),
    reference: fc.constantFrom('a', 'b', 'c', 'd', 'e'),
    amount: fc.constantFrom(1n, 2n),
    currency: fc.constantFrom('USD', 'BRL'),
    occurredAt: fc.integer({ min: 0, max: 5 }).map((minute) => new Date(minute * 60_000)),
  })
  const step = fc.record({
    batch: fc.array(transaction, { maxLength: 4 }),
    minute: fc.integer({ min: 0, max: 10 }),
    graceMs: fc.constantFrom(0, 60_000, 180_000),
  })

  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 6 }), async (steps) => {
      await pool.query('TRUNCATE transactions, runs, items, item_events')
      for (const { batch, minute, graceMs } of steps) {
        await ingest(pool, batch)
        const at = { asOf: new Date(minute * 60_000), graceMs }
        await run(pool, 'ledger', 'bank', at)
        const check = await run(pool, 'ledger', 'bank', { ...at, full: true })
        expect(check.changed).toEqual([])
      }
    }),
    { numRuns: 60 },
  )
}, 60_000)
