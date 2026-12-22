// Compares a full run with an incremental one as the stored history grows.
import { performance } from 'node:perf_hooks'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import pg from 'pg'
import type { Transaction } from '../src/reconcile.ts'
import { ingest, migrate, run } from '../src/store.ts'

const HISTORY = [10_000, 100_000]
const NEW_REFERENCES = 100
const SAMPLES = 10
const options = { asOf: new Date('2026-01-10T12:00:00Z'), graceMs: 60_000 }

const container = await new PostgreSqlContainer('postgres:17-alpine').start()
const pool = new pg.Pool({ connectionString: container.getConnectionUri() })

try {
  await migrate(pool)
  for (const size of HISTORY) {
    await pool.query('TRUNCATE transactions, runs, items, item_events RESTART IDENTITY')
    await seed(size)
    const first = await time(() => run(pool, 'ledger', 'bank', options))
    await pool.query('VACUUM ANALYZE')

    const timings = { full: [] as number[], incremental: [] as number[] }
    for (let i = 0; i < SAMPLES * 2; i++) {
      await ingest(pool, newPairs(`${size}-${i}`))
      const full = i % 2 === 0
      const elapsed = await time(async () => {
        const { changed } = await run(pool, 'ledger', 'bank', { ...options, full })
        if (changed.length !== NEW_REFERENCES) throw new Error(`unexpected changes: ${changed.length}`)
      })
      timings[full ? 'full' : 'incremental'].push(elapsed)
    }
    console.log(
      `${size} references stored, ${NEW_REFERENCES} new per run | first run ${first.toFixed(0)} ms | ` +
        `full ${summary(timings.full)} | incremental ${summary(timings.incremental)}`,
    )
  }
} finally {
  await pool.end()
  await container.stop()
}

async function seed(size: number): Promise<void> {
  await pool.query(
    `INSERT INTO transactions (source, external_id, reference, amount, currency, occurred_at)
     SELECT source, source || n, 'seed-' || n, 1000, 'USD', '2026-01-01'
     FROM generate_series(1, $1::int) n, unnest(ARRAY['ledger', 'bank']) source`,
    [size],
  )
}

function newPairs(label: string): Transaction[] {
  return Array.from({ length: NEW_REFERENCES }, (_, n) => n).flatMap((n) =>
    ['ledger', 'bank'].map((source) => ({
      source,
      externalId: `${source}-${label}-${n}`,
      reference: `new-${label}-${n}`,
      amount: 1000n,
      currency: 'USD',
      occurredAt: new Date('2026-01-10T10:00:00Z'),
    })),
  )
}

async function time(work: () => Promise<unknown>): Promise<number> {
  const start = performance.now()
  await work()
  return performance.now() - start
}

function summary(values: number[]): string {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = sorted.length / 2
  const median = (sorted[Math.floor(middle)]! + sorted[Math.ceil(middle) - 1]!) / 2
  return `median ${median.toFixed(1)} ms (${sorted[0]!.toFixed(1)}-${sorted.at(-1)!.toFixed(1)})`
}
