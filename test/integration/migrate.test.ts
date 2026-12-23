import { readFile } from 'node:fs/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { migrate } from '../../src/infrastructure/postgres/migrate.ts'
import { startDatabase } from '../support/database.ts'

let database: Awaited<ReturnType<typeof startDatabase>>

async function emptyDatabase(name: string): Promise<string> {
  await database.pool.query(`CREATE DATABASE ${name}`)
  const url = new URL(database.pool.options.connectionString!)
  url.pathname = `/${name}`
  return url.toString()
}

beforeAll(async () => {
  database = await startDatabase()
}, 120_000)

afterAll(() => database?.stop())

test('keeps the data of a database created before there were migrations', async () => {
  const pool = new pg.Pool({ connectionString: await emptyDatabase('before_migrations') })
  try {
    await pool.query(
      await readFile(
        new URL(
          '../../src/infrastructure/postgres/migrations/0000_baseline.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    )
    await pool.query(
      `INSERT INTO runs (left_source, right_source, as_of, watermark)
       VALUES ('ledger', 'bank', now(), pg_current_xact_id())`,
    )

    await migrate(drizzle(pool))
    await migrate(drizzle(pool))

    expect((await pool.query('SELECT id FROM runs')).rows).toEqual([{ id: '1' }])
  } finally {
    await pool.end()
  }
})

test('several instances can start at once on an empty database', async () => {
  const connectionString = await emptyDatabase('started_together')
  const instances = [1, 2, 3].map(() => new pg.Pool({ connectionString }))
  try {
    const starts = await Promise.allSettled(instances.map((pool) => migrate(drizzle(pool))))
    expect(starts.map((start) => start.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled'])
  } finally {
    await Promise.all(instances.map((pool) => pool.end()))
  }
})
