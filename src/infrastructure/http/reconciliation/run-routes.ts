import type { FastifyInstance } from 'fastify'
import { RunInProgressError } from '../../../application/reconciliation/errors/run-in-progress-error.ts'
import type { RunReconciliation } from '../../../application/reconciliation/use-cases/run-reconciliation.ts'
import type { ItemStatus } from '../../../domain/reconciliation/value-objects/item-status.ts'
import { ReconciliationPolicy } from '../../../domain/reconciliation/value-objects/reconciliation-policy.ts'
import { SourcePair } from '../../../domain/reconciliation/value-objects/source-pair.ts'
import type { PrometheusMetrics } from '../../metrics/prometheus-metrics.ts'
import { runSchema } from './request-schemas.ts'

type RunRequest = { Body: { left: string; right: string; graceSeconds: number; full?: boolean } }

export function registerRunRoutes(
  app: FastifyInstance,
  runReconciliation: RunReconciliation,
  metrics: PrometheusMetrics,
): void {
  app.post<RunRequest>('/runs', { schema: runSchema }, async (request) => {
    const { left, right, graceSeconds, full = false } = request.body
    const pair = new SourcePair(left, right)

    const mode = full ? 'full' : 'incremental'
    const stop = metrics.runs.startTimer({ mode })
    try {
      const policy = new ReconciliationPolicy(new Date(), graceSeconds * 1000)
      const report = await runReconciliation.execute(pair, policy, full)
      const seconds = stop({ outcome: 'ok' })

      const changed: Partial<Record<ItemStatus, number>> = {}
      for (const { status } of report.changed) changed[status] = (changed[status] ?? 0) + 1
      for (const [status, count] of Object.entries(changed)) metrics.changes.inc({ status }, count)

      const summary = { runId: report.runId, examined: report.examined, changed }
      request.log.info({ left, right, mode, seconds, ...summary }, 'run finished')
      return summary
    } catch (error) {
      stop({ outcome: error instanceof RunInProgressError ? 'busy' : 'failed' })
      throw error
    }
  })
}
