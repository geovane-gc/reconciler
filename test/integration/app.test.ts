import { Writable } from 'node:stream'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { startDatabase } from '../support/database.ts'

let database: Awaited<ReturnType<typeof startDatabase>>
let app: FastifyInstance
let logs: string[]

function appWith(pool: pg.Pool): FastifyInstance {
  const stream = new Writable({
    write(chunk, _encoding, done) {
      logs.push(String(chunk))
      done()
    },
  })
  return buildApp(drizzle(pool), { level: 'info', stream })
}

function tx(n: number, overrides: Record<string, unknown> = {}) {
  return {
    externalId: `id-${n}`,
    reference: `order-${n}`,
    amount: '1000',
    currency: 'USD',
    occurredAt: '2026-01-10T10:00:00Z',
    ...overrides,
  }
}

const send = (source: string, ...transactions: unknown[]) =>
  app.inject({ method: 'POST', url: `/sources/${source}/transactions`, payload: { transactions } })

const reconcile = (overrides: Record<string, unknown> = {}) =>
  app.inject({
    method: 'POST',
    url: '/runs',
    payload: { left: 'ledger', right: 'bank', graceSeconds: 60, ...overrides },
  })

const items = (query = '') => app.inject(`/items?left=ledger&right=bank${query}`)

beforeAll(async () => {
  database = await startDatabase()
}, 120_000)

afterAll(() => database?.stop())

beforeEach(async () => {
  await database.clear()
  logs = []
  app = appWith(database.pool)
  return () => app.close()
})

test('ingests, reconciles and lists what does not match', async () => {
  expect((await send('ledger', tx(1), tx(2), tx(3))).json()).toEqual({
    inserted: 3,
    replayed: 0,
    conflicts: [],
  })
  await send('bank', tx(1), tx(2, { amount: '999' }))

  expect((await reconcile()).json()).toEqual({
    runId: '1',
    examined: 3,
    changed: { matched: 1, amount_mismatch: 1, missing_right: 1 },
  })
  expect((await items('&status=amount_mismatch')).json()).toEqual({
    items: [{ reference: 'order-2', status: 'amount_mismatch', leftIds: ['id-2'], rightIds: ['id-2'] }],
    next: null,
  })
})

test('pages through every item once', async () => {
  await send('ledger', ...[1, 2, 3, 4, 5].map((n) => tx(n)))
  await reconcile()
  const seen: string[] = []
  let after = ''
  do {
    const page = (await items(`&limit=2${after}`)).json()
    seen.push(...page.items.map((item: { reference: string }) => item.reference))
    after = page.next ? `&after=${page.next}` : ''
  } while (after)
  expect(seen).toEqual(['order-1', 'order-2', 'order-3', 'order-4', 'order-5'])
})

test.each([
  ['a number as amount', { amount: 1000 }],
  ['a decimal amount', { amount: '10.50' }],
  ['an amount too big for the database', { amount: '9'.repeat(19) }],
  ['a lowercase currency', { currency: 'usd' }],
  ['a date without a time', { occurredAt: '2026-01-10' }],
  ['a leap second', { occurredAt: '2016-12-31T23:59:60Z' }],
  ['a NUL character', { reference: 'a\u0000b' }],
  ['an unknown field', { note: 'hi' }],
])('rejects %s', async (_name, override) => {
  expect((await send('bank', tx(1, override))).statusCode).toBe(400)
})

test('rejects a run of a source against itself', async () => {
  expect((await reconcile({ right: 'ledger' })).statusCode).toBe(400)
})

test('answers 409 while another run of the same pair is going', async () => {
  const other = await database.pool.connect()
  try {
    await other.query('BEGIN')
    await other.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['["ledger","bank"]'])
    expect((await reconcile()).statusCode).toBe(409)
    expect((await reconcile({ right: 'provider' })).statusCode).toBe(200)
  } finally {
    await other.query('ROLLBACK')
    other.release()
  }
  expect((await reconcile()).statusCode).toBe(200)
})

test('exposes what an alert needs', async () => {
  await send('ledger', tx(1), tx(2))
  await send('bank', tx(1), tx(1), tx(1, { amount: '5' }))
  await reconcile()
  const { body } = await app.inject('/metrics')
  expect(body).toContain('reconciler_unresolved_items{status="missing_right"} 1')
  expect(body).toContain('reconciler_transactions_total{result="replayed"} 1')
  expect(body).toContain('reconciler_transactions_total{result="conflict"} 1')
  expect(body).toContain('reconciler_run_duration_seconds_count{mode="incremental",outcome="ok"} 1')
  expect(body).toContain('route="/sources/:source/transactions"')
})

test('logs conflicts and runs without amounts', async () => {
  await send('bank', tx(1, { amount: '123456' }))
  await send('bank', tx(1, { amount: '654321' }))
  await reconcile()
  const lines = logs.map((line) => JSON.parse(line))
  expect(lines).toContainEqual(expect.objectContaining({ level: 40, externalIds: ['id-1'] }))
  expect(lines).toContainEqual(expect.objectContaining({ msg: 'run finished', runId: '1' }))
  expect(logs.join('')).not.toMatch(/123456|654321/)
})

test('without a database, hides the cause from the caller and still serves metrics', async () => {
  const pool = new pg.Pool({ connectionString: 'postgres://nobody@127.0.0.1:1/none' })
  const broken = appWith(pool)
  try {
    const response = await broken.inject('/items?left=ledger&right=bank')
    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ error: 'internal error', requestId: expect.any(String) })
    expect(logs.join('')).toContain('ECONNREFUSED')
    expect((await broken.inject('/health')).statusCode).toBe(503)
    const metrics = await broken.inject('/metrics')
    expect(metrics.statusCode).toBe(200)
    expect(metrics.body).toContain('http_request_duration_seconds_count')
  } finally {
    await broken.close()
    await pool.end()
  }
})

test('logs why an ingest failed without its amounts', async () => {
  await database.pool.query(
    `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
     AS $$ BEGIN RAISE EXCEPTION 'disk on fire'; END $$`,
  )
  try {
    await database.pool.query(
      'CREATE TRIGGER refuse BEFORE INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION refuse()',
    )
    expect((await send('bank', tx(1, { amount: '918273645546' }))).statusCode).toBe(500)
  } finally {
    await database.pool.query('DROP FUNCTION refuse CASCADE')
  }
  expect(logs.join('')).toContain('disk on fire')
  expect(logs.join('')).not.toContain('918273645546')
})

test('logs a refused row without its amount, even when the database reports parameters', async () => {
  const pool = new pg.Pool({
    connectionString: database.pool.options.connectionString,
    options: '-c log_parameter_max_length_on_error=-1',
  })
  const reporting = appWith(pool)
  await database.pool.query(
    'ALTER TABLE transactions ADD CONSTRAINT boom CHECK (amount <> 918273645546)',
  )
  try {
    const response = await reporting.inject({
      method: 'POST',
      url: '/sources/bank/transactions',
      payload: { transactions: [tx(1, { amount: '918273645546' })] },
    })
    expect(response.statusCode).toBe(500)
  } finally {
    await database.pool.query('ALTER TABLE transactions DROP CONSTRAINT boom')
    await reporting.close()
    await pool.end()
  }
  expect(logs.join('')).toContain('boom')
  expect(logs.join('')).not.toContain('918273645546')
})

test('keeps an 18-digit amount exact', async () => {
  await send('bank', tx(1, { amount: '999999999999999999' }))
  expect((await send('bank', tx(1, { amount: '999999999999999999' }))).json()).toMatchObject({
    replayed: 1,
  })
  expect((await send('bank', tx(1, { amount: '999999999999999998' }))).json()).toMatchObject({
    conflicts: ['id-1'],
  })
})

test('lists ids exactly as they were sent', async () => {
  const ids = [' spaced ', 'NULL', 'a"b', 'c\\d', 'line\nbreak', '{e,f}', 'ção']
  await send('ledger', ...ids.map((externalId) => tx(1, { externalId })))
  await reconcile()
  const [item] = (await items()).json().items
  expect(item.leftIds).toEqual(ids.toSorted())
})
