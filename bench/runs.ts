import { performance } from 'node:perf_hooks'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { IngestTransactions } from '../src/application/transaction/use-cases/ingest-transactions.ts'
import { RunReconciliation } from '../src/application/reconciliation/use-cases/run-reconciliation.ts'
import { ReconciliationPolicy } from '../src/domain/reconciliation/value-objects/reconciliation-policy.ts'
import { SourcePair } from '../src/domain/reconciliation/value-objects/source-pair.ts'
import { Money } from '../src/domain/transaction/value-objects/money.ts'
import { Transaction } from '../src/domain/transaction/entities/transaction.ts'
import { migrate } from '../src/infrastructure/postgres/migrate.ts'
import { PostgresReconciliationUnitOfWork } from '../src/infrastructure/postgres/reconciliation/postgres-reconciliation-unit-of-work.ts'
import { PostgresTransactionRepository } from '../src/infrastructure/postgres/transaction/repositories/postgres-transaction-repository.ts'

const HISTORY = [10_000, 100_000]
const NEW_REFERENCES = 100
const SAMPLES = 10
const pair = new SourcePair('ledger', 'bank')
const policy = new ReconciliationPolicy(new Date('2026-01-10T12:00:00Z'), 60_000)

const container = await new PostgreSqlContainer('postgres:17-alpine').start()
const pool = new pg.Pool({ connectionString: container.getConnectionUri() })
const db = drizzle(pool)
const ingestTransactions = new IngestTransactions(new PostgresTransactionRepository(db))
const runReconciliation = new RunReconciliation(new PostgresReconciliationUnitOfWork(db))

try {
  await migrate(db)
  for (const size of HISTORY) {
    await pool.query('TRUNCATE transactions, runs, items, item_events RESTART IDENTITY')
    await seed(size)
    const first = await time(() => runReconciliation.execute(pair, policy, false))
    await pool.query('VACUUM ANALYZE')

    const timings = { full: [] as number[], incremental: [] as number[] }
    for (let i = 0; i < SAMPLES * 2; i++) {
      await ingestTransactions.execute(newPairs(`${size}-${i}`))
      const full = i % 2 === 0
      const elapsed = await time(async () => {
        const { changed } = await runReconciliation.execute(pair, policy, full)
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
    ['ledger', 'bank'].map(
      (source) =>
        new Transaction({
          source,
          externalId: `${source}-${label}-${n}`,
          reference: `new-${label}-${n}`,
          money: new Money(1000n, 'USD'),
          occurredAt: new Date('2026-01-10T10:00:00Z'),
        }),
    ),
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
