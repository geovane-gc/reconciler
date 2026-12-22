import { Reconciler } from '../../domain/reconciliation/reconciler.ts'
import type { ReconciliationItem } from '../../domain/reconciliation/reconciliation-item.ts'
import type { ReconciliationPolicy } from '../../domain/reconciliation/reconciliation-policy.ts'
import type { SourcePair } from '../../domain/reconciliation/source-pair.ts'
import type { ReconciliationUnitOfWork } from '../ports/reconciliation-unit-of-work.ts'

export type RunReport = {
  runId: string
  changed: ReconciliationItem[]
  examined: number
}

export class RunReconciliation {
  private readonly unitOfWork: ReconciliationUnitOfWork

  constructor(unitOfWork: ReconciliationUnitOfWork) {
    this.unitOfWork = unitOfWork
  }

  execute(pair: SourcePair, policy: ReconciliationPolicy, full: boolean): Promise<RunReport> {
    return this.unitOfWork.execute(pair, async (session) => {
      const { left, right } = await session.loadTransactions(full ? 'all' : 'affected')
      const items = new Reconciler(policy).reconcile(left, right)
      const stored = await session.findItems(items.map((item) => item.reference))
      const previous = new Map(stored.map((item) => [item.reference, item]))

      const changes = items
        .filter((item) => item.differsFrom(previous.get(item.reference)))
        .map((item) => ({ item, previousStatus: previous.get(item.reference)?.status ?? null }))
      const runId = await session.saveRun(policy.asOf, changes)

      return { runId, changed: changes.map(({ item }) => item), examined: items.length }
    })
  }
}
