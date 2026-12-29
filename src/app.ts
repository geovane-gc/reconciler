import type { FastifyInstance } from 'fastify'
import { IngestTransactions } from './application/transaction/use-cases/ingest-transactions.ts'
import { ListItems } from './application/reconciliation/use-cases/list-items.ts'
import { RunReconciliation } from './application/reconciliation/use-cases/run-reconciliation.ts'
import { createServer, type LoggerOptions } from './infrastructure/http/create-server.ts'
import { registerItemRoutes } from './infrastructure/http/reconciliation/item-routes.ts'
import { registerOperationsRoutes } from './infrastructure/http/operations-routes.ts'
import { registerRunRoutes } from './infrastructure/http/reconciliation/run-routes.ts'
import { registerTransactionRoutes } from './infrastructure/http/transaction/transaction-routes.ts'
import { PrometheusMetrics } from './infrastructure/metrics/prometheus-metrics.ts'
import type { PooledDatabase } from './infrastructure/postgres/in-transaction.ts'
import { DrizzleDatabaseHealthRepository } from './infrastructure/postgres/operations/repositories/drizzle-database-health-repository.ts'
import { DrizzleReconciliationItemRepository } from './infrastructure/postgres/reconciliation/repositories/drizzle-reconciliation-item-repository.ts'
import { PostgresReconciliationUnitOfWork } from './infrastructure/postgres/reconciliation/postgres-reconciliation-unit-of-work.ts'
import { DrizzleTransactionRepository } from './infrastructure/postgres/transaction/repositories/drizzle-transaction-repository.ts'

export function buildApp(
  db: PooledDatabase,
  logger: LoggerOptions = false,
): FastifyInstance {
  const app = createServer(logger)
  const itemRepository = new DrizzleReconciliationItemRepository(db)
  const metrics = new PrometheusMetrics(itemRepository, (error) =>
    app.log.error({ err: error }, 'could not count unresolved items'),
  )
  const ingestTransactions = new IngestTransactions(new DrizzleTransactionRepository(db))
  const runReconciliation = new RunReconciliation(new PostgresReconciliationUnitOfWork(db))

  registerTransactionRoutes(app, ingestTransactions, metrics)
  registerRunRoutes(app, runReconciliation, metrics)
  registerItemRoutes(app, new ListItems(itemRepository))
  registerOperationsRoutes(app, new DrizzleDatabaseHealthRepository(db), metrics)

  return app
}
