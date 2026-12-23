import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { rethrowDriverError } from './rethrow-driver-error.ts'

export type PooledDatabase = NodePgDatabase & { $client: ReturnType<typeof drizzle>['$client'] }

export type OpenTransaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

const theNextStatementRejects = () => {}

export async function inTransaction<T>(
  db: PooledDatabase,
  work: (tx: OpenTransaction) => Promise<T>,
): Promise<T> {
  const client = await db.$client.connect()
  client.on('error', theNextStatementRejects)
  try {
    return await drizzle(client)
      .transaction(work, { isolationLevel: 'read committed' })
      .catch(rethrowDriverError)
  } finally {
    client.removeListener('error', theNextStatementRejects)
    client.release()
  }
}
