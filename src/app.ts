import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import { IngestTransactions } from './application/use-cases/ingest-transactions.ts'
import { ListItems } from './application/use-cases/list-items.ts'
import { RunReconciliation } from './application/use-cases/run-reconciliation.ts'
import { createServer } from './infrastructure/http/create-server.ts'
import { registerItemRoutes } from './infrastructure/http/routes/item-routes.ts'
import { registerOperationsRoutes } from './infrastructure/http/routes/operations-routes.ts'
import { registerRunRoutes } from './infrastructure/http/routes/run-routes.ts'
import { registerTransactionRoutes } from './infrastructure/http/routes/transaction-routes.ts'
import { PrometheusMetrics } from './infrastructure/metrics/prometheus-metrics.ts'
import { ping } from './infrastructure/postgres/ping.ts'
import { PostgresItemQueries } from './infrastructure/postgres/postgres-item-queries.ts'
import { PostgresReconciliationUnitOfWork } from './infrastructure/postgres/postgres-reconciliation-unit-of-work.ts'
import { PostgresTransactionRepository } from './infrastructure/postgres/postgres-transaction-repository.ts'

export function buildApp(
  db: NodePgDatabase,
  logger: NonNullable<FastifyServerOptions['logger']> = false,
): FastifyInstance {
  const app = createServer(logger)
  const itemQueries = new PostgresItemQueries(db)
  const metrics = new PrometheusMetrics(itemQueries, (error) =>
    app.log.error({ err: error }, 'could not count unresolved items'),
  )
  const ingestTransactions = new IngestTransactions(new PostgresTransactionRepository(db))
  const runReconciliation = new RunReconciliation(new PostgresReconciliationUnitOfWork(db))

  registerTransactionRoutes(app, ingestTransactions, metrics)
  registerRunRoutes(app, runReconciliation, metrics)
  registerItemRoutes(app, new ListItems(itemQueries))
  registerOperationsRoutes(app, () => ping(db), metrics)

  return app
}
