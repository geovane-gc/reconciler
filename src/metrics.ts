import type { Pool } from 'pg'
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client'

export type Metrics = ReturnType<typeof createMetrics>

// Labels never hold sources or references: callers choose those, so the series would grow forever.
export function createMetrics(pool: Pool, onError: (error: unknown) => void) {
  const registry = new Registry()
  const registers = [registry]
  collectDefaultMetrics({ register: registry })

  new Gauge({
    name: 'reconciler_unresolved_items',
    help: 'References that are not matched, by status',
    labelNames: ['status'],
    registers,
    async collect() {
      this.reset()
      try {
        const { rows } = await pool.query<{ status: string; count: number }>(
          `SELECT status, count(*)::int AS count FROM items WHERE status <> 'matched' GROUP BY status`,
        )
        for (const { status, count } of rows) this.set({ status }, count)
      } catch (error) {
        // The other metrics matter most when the database is down, so keep serving them.
        onError(error)
      }
    },
  })

  return {
    registry,
    requests: new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration',
      labelNames: ['method', 'route', 'status'],
      registers,
    }),
    ingested: new Counter({
      name: 'reconciler_transactions_total',
      help: 'Transactions received, by result',
      labelNames: ['result'],
      registers,
    }),
    runs: new Histogram({
      name: 'reconciler_run_duration_seconds',
      help: 'Run duration, by mode and outcome',
      labelNames: ['mode', 'outcome'],
      buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 30, 60],
      registers,
    }),
    changes: new Counter({
      name: 'reconciler_item_changes_total',
      help: 'Items that changed, by new status',
      labelNames: ['status'],
      registers,
    }),
  }
}
