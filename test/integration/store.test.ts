import { drizzle } from 'drizzle-orm/node-postgres'
import * as fc from 'fast-check'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { RunInProgressError } from '../../src/application/reconciliation/errors/run-in-progress-error.ts'
import { IngestTransactions } from '../../src/application/transaction/use-cases/ingest-transactions.ts'
import { RunReconciliation } from '../../src/application/reconciliation/use-cases/run-reconciliation.ts'
import { ReconciliationPolicy } from '../../src/domain/reconciliation/value-objects/reconciliation-policy.ts'
import { SourcePair } from '../../src/domain/reconciliation/value-objects/source-pair.ts'
import { PostgresReconciliationUnitOfWork } from '../../src/infrastructure/postgres/reconciliation/postgres-reconciliation-unit-of-work.ts'
import { DrizzleTransactionRepository } from '../../src/infrastructure/postgres/transaction/repositories/drizzle-transaction-repository.ts'
import { startDatabase } from '../support/database.ts'
import { toTransaction, type TransactionFields } from '../support/transaction.ts'

let database: Awaited<ReturnType<typeof startDatabase>>
let pool: pg.Pool

const options = { asOf: new Date('2026-01-10T12:00:00Z'), graceMs: 60_000 }

function tx(source: string, n: number, overrides: Partial<TransactionFields> = {}): TransactionFields {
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

function ingest(pool: pg.Pool, batch: TransactionFields[]) {
  const useCase = new IngestTransactions(new DrizzleTransactionRepository(drizzle(pool)))
  return useCase.execute(batch.map(toTransaction))
}

function run(
  pool: pg.Pool,
  left: string,
  right: string,
  { asOf, graceMs, full = false }: { asOf: Date; graceMs: number; full?: boolean },
) {
  const useCase = new RunReconciliation(new PostgresReconciliationUnitOfWork(drizzle(pool)))
  return useCase.execute(new SourcePair(left, right), new ReconciliationPolicy(asOf, graceMs), full)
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
  database = await startDatabase()
  pool = database.pool
}, 120_000)

afterAll(() => database?.stop())

beforeEach(async () => {
  await database.clear()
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
  const attempts = await Promise.allSettled(
    Array.from({ length: 5 }, () => run(pool, 'ledger', 'bank', options)),
  )
  expect(attempts.some((a) => a.status === 'fulfilled')).toBe(true)
  for (const a of attempts) {
    if (a.status === 'rejected') expect(a.reason).toBeInstanceOf(RunInProgressError)
  }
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
  expect(await run(pool, 'ledger', 'bank', options)).toMatchObject({ examined: 2 })
})

test('the repository revisits the statuses supplied by its caller', async () => {
  await ingest(pool, [tx('ledger', 1), tx('bank', 1), tx('ledger', 2)])
  await run(pool, 'ledger', 'bank', options)
  await run(pool, 'ledger', 'bank', options)

  const unitOfWork = new PostgresReconciliationUnitOfWork(drizzle(pool))
  const pair = new SourcePair('ledger', 'bank')
  const { left, right } = await unitOfWork.execute(pair, (repository) =>
    repository.loadTransactions({ mode: 'affected', revisitStatuses: ['matched'] }),
  )

  expect(left.map(({ reference }) => reference)).toEqual(['order-1'])
  expect(right.map(({ reference }) => reference)).toEqual(['order-1'])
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

test('finds stored items among more references than a statement can bind one by one', async () => {
  await ingest(pool, [tx('ledger', 1), tx('bank', 1)])
  await run(pool, 'ledger', 'bank', options)
  const references = Array.from({ length: 70_000 }, (_, i) => `order-${i}`)

  const found = await new PostgresReconciliationUnitOfWork(drizzle(pool)).execute(
    new SourcePair('ledger', 'bank'),
    (repository) => repository.findItems(references),
  )

  expect(found).toMatchObject([{ reference: 'order-1', status: 'matched' }])
})

test.each([
  '0000-01-01T00:00:00+23:59',
  '0000-02-29T12:00:00Z',
  '0001-01-01T00:00:00Z',
  '0049-12-31T23:59:59.999Z',
  '0050-06-15T12:34:56.789Z',
  '0099-12-31T23:59:59Z',
  '0100-01-01T00:00:00Z',
  '1900-01-01T00:00:00Z',
  '1969-12-31T23:59:59.999Z',
  '9999-12-31T23:59:59.999Z',
  '9999-12-31T23:59:59-23:59',
])('stores and reads back %s as the driver does', async (text) => {
  const occurredAt = new Date(text)
  const repository = new DrizzleTransactionRepository(drizzle(pool))
  const received = toTransaction(tx('bank', 1, { occurredAt }))
  await repository.addNew([received])
  await pool.query(
    `INSERT INTO transactions (source, external_id, reference, amount, currency, occurred_at)
     VALUES ('oracle', 'oracle', 'oracle', 1, 'USD', $1)`,
    [occurredAt],
  )

  const [known] = await repository.addNew([received])

  const { rows } = await pool.query(
    `SELECT occurred_at, occurred_at::text AS stored FROM transactions ORDER BY source`,
  )
  expect(rows[0].stored).toBe(rows[1].stored)
  expect(known!.stored.occurredAt).toEqual(rows[1].occurred_at)
})
