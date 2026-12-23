import { once } from 'node:events'
import net, { type AddressInfo } from 'node:net'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { RunReconciliation } from '../../src/application/reconciliation/use-cases/run-reconciliation.ts'
import { IngestTransactions } from '../../src/application/transaction/use-cases/ingest-transactions.ts'
import { ReconciliationPolicy } from '../../src/domain/reconciliation/value-objects/reconciliation-policy.ts'
import { SourcePair } from '../../src/domain/reconciliation/value-objects/source-pair.ts'
import { PostgresReconciliationUnitOfWork } from '../../src/infrastructure/postgres/reconciliation/postgres-reconciliation-unit-of-work.ts'
import { PostgresTransactionRepository } from '../../src/infrastructure/postgres/transaction/repositories/postgres-transaction-repository.ts'
import { startDatabase } from '../support/database.ts'
import { toTransaction } from '../support/transaction.ts'

let database: Awaited<ReturnType<typeof startDatabase>>

const received = toTransaction({
  source: 'bank',
  externalId: 'bank-1',
  reference: 'order-1',
  amount: 1000n,
  currency: 'USD',
  occurredAt: new Date('2026-01-10T10:00:00Z'),
})

const operations = [
  {
    name: 'an ingest',
    call: (pool: pg.Pool) =>
      new IngestTransactions(new PostgresTransactionRepository(drizzle(pool))).execute([received]),
    succeeded: { inserted: 1, replayed: 0, conflicts: [] },
  },
  {
    name: 'a run',
    call: (pool: pg.Pool) =>
      new RunReconciliation(new PostgresReconciliationUnitOfWork(drizzle(pool))).execute(
        new SourcePair('ledger', 'bank'),
        new ReconciliationPolicy(new Date('2026-01-10T12:00:00Z'), 60_000),
        false,
      ),
    succeeded: { examined: 0, changed: [] },
  },
]

async function startProxyToDatabase() {
  const target = new URL(database.pool.options.connectionString!)
  const proxy = { dieOnBegin: false, connectionString: '', close: () => server.close() }
  const server = net.createServer((client) => {
    const upstream = net.connect(Number(target.port), target.hostname)
    const drop = () => {
      client.destroy()
      upstream.destroy()
    }
    client.on('data', (chunk) => {
      if (proxy.dieOnBegin && chunk.includes('begin')) drop()
      else upstream.write(chunk)
    })
    upstream.pipe(client)
    client.on('error', drop).on('close', drop)
    upstream.on('error', drop).on('close', drop)
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')

  const url = new URL(target)
  url.hostname = '127.0.0.1'
  url.port = String((server.address() as AddressInfo).port)
  proxy.connectionString = url.toString()
  return proxy
}

beforeAll(async () => {
  database = await startDatabase()
}, 120_000)

afterAll(() => database?.stop())

beforeEach(async () => {
  await database.clear()
})

test.each(operations)(
  '$name rejects when its connection dies during a statement, and the pool still works',
  async ({ call, succeeded }) => {
    const pool = new pg.Pool({ connectionString: database.pool.options.connectionString, max: 1 })
    const locker = await database.pool.connect()
    try {
      await locker.query('BEGIN; LOCK TABLE transactions IN ACCESS EXCLUSIVE MODE')
      const rejected = expect(call(pool)).rejects.toThrow(/terminat/i)
      await vi.waitFor(async () => {
        const { rowCount } = await database.pool.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE wait_event_type = 'Lock'`,
        )
        expect(rowCount).toBe(1)
      })
      await rejected
    } finally {
      await locker.query('ROLLBACK')
      locker.release()
    }

    expect(await call(pool)).toMatchObject(succeeded)
    await pool.end()
  },
)

test.each(operations)(
  '$name keeps working after more connections die on BEGIN than the pool holds',
  async ({ call, succeeded }) => {
    const proxy = await startProxyToDatabase()
    const max = 2
    const pool = new pg.Pool({
      connectionString: proxy.connectionString,
      max,
      connectionTimeoutMillis: 2_000,
    })

    proxy.dieOnBegin = true
    for (let death = 0; death <= max; death++) {
      await expect(call(pool)).rejects.toThrow(/terminat/i)
    }
    proxy.dieOnBegin = false

    expect(await call(pool)).toMatchObject(succeeded)
    await pool.end()
    proxy.close()
  },
)
