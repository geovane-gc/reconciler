import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import { IngestTransactions } from './application/transaction/use-cases/ingest-transactions.ts'
import { ListItems } from './application/reconciliation/use-cases/list-items.ts'
import { RunReconciliation } from './application/reconciliation/use-cases/run-reconciliation.ts'
import { createServer } from './infrastructure/http/create-server.ts'
import { registerItemRoutes } from './infrastructure/http/reconciliation/item-routes.ts'
import { registerOperationsRoutes } from './infrastructure/http/operations-routes.ts'
import { registerRunRoutes } from './infrastructure/http/reconciliation/run-routes.ts'
import { registerTransactionRoutes } from './infrastructure/http/transaction/transaction-routes.ts'
import { PrometheusMetrics } from './infrastructure/metrics/prometheus-metrics.ts'
import type { PooledDatabase } from './infrastructure/postgres/in-transaction.ts'
import { ping } from './infrastructure/postgres/ping.ts'
import { PostgresItemQueries } from './infrastructure/postgres/reconciliation/postgres-item-queries.ts'
import { PostgresReconciliationUnitOfWork } from './infrastructure/postgres/reconciliation/postgres-reconciliation-unit-of-work.ts'
import { PostgresTransactionRepository } from './infrastructure/postgres/transaction/repositories/postgres-transaction-repository.ts'

export function buildApp(
  db: PooledDatabase,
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
