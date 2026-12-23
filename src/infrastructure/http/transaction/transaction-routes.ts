import type { FastifyInstance } from 'fastify'
import type { IngestTransactions } from '../../../application/transaction/use-cases/ingest-transactions.ts'
import { Money } from '../../../domain/transaction/value-objects/money.ts'
import { Transaction } from '../../../domain/transaction/entities/transaction.ts'
import type { PrometheusMetrics } from '../../metrics/prometheus-metrics.ts'
import { ingestSchema } from './request-schemas.ts'

type IngestRequest = {
  Params: { source: string }
  Body: {
    transactions: {
      externalId: string
      reference: string
      amount: string
      currency: string
      occurredAt: string
    }[]
  }
}

export function registerTransactionRoutes(
  app: FastifyInstance,
  ingestTransactions: IngestTransactions,
  metrics: PrometheusMetrics,
): void {
  app.post<IngestRequest>(
    '/sources/:source/transactions',
    { schema: ingestSchema },
    async (request) => {
      const { source } = request.params
      const batch = request.body.transactions.map(
        ({ externalId, reference, amount, currency, occurredAt }) =>
          new Transaction({
            source,
            externalId,
            reference,
            money: new Money(BigInt(amount), currency),
            occurredAt: new Date(occurredAt),
          }),
      )

      const report = await ingestTransactions.execute(batch)
      metrics.ingested.inc({ result: 'inserted' }, report.inserted)
      metrics.ingested.inc({ result: 'replayed' }, report.replayed)
      metrics.ingested.inc({ result: 'conflict' }, report.conflicts.length)
      if (report.conflicts.length > 0) {
        request.log.warn(
          { source, externalIds: report.conflicts },
          'known ids arrived with different content',
        )
      }
      return report
    },
  )
}
