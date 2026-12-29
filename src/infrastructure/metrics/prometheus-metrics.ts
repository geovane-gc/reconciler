import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client'
import type { ReconciliationItemRepository } from '../../application/reconciliation/repositories/reconciliation-item-repository.ts'

export class PrometheusMetrics {
  readonly registry = new Registry()
  readonly requests: Histogram<'method' | 'route' | 'status'>
  readonly ingested: Counter<'result'>
  readonly runs: Histogram<'mode' | 'outcome'>
  readonly changes: Counter<'status'>

  constructor(itemRepository: ReconciliationItemRepository, reportAndKeepServing: (error: unknown) => void) {
    const registers = [this.registry]
    collectDefaultMetrics({ register: this.registry })

    new Gauge({
      name: 'reconciler_unresolved_items',
      help: 'References that are not matched, by status',
      labelNames: ['status'],
      registers,
      async collect() {
        this.reset()
        try {
          for (const { status, count } of await itemRepository.countUnresolved()) {
            this.set({ status }, count)
          }
        } catch (error) {
          reportAndKeepServing(error)
        }
      },
    })

    this.requests = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration',
      labelNames: ['method', 'route', 'status'],
      registers,
    })
    this.ingested = new Counter({
      name: 'reconciler_transactions_total',
      help: 'Transactions received, by result',
      labelNames: ['result'],
      registers,
    })
    this.runs = new Histogram({
      name: 'reconciler_run_duration_seconds',
      help: 'Run duration, by mode and outcome',
      labelNames: ['mode', 'outcome'],
      buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 30, 60],
      registers,
    })
    this.changes = new Counter({
      name: 'reconciler_item_changes_total',
      help: 'Items that changed, by new status',
      labelNames: ['status'],
      registers,
    })
  }
}
