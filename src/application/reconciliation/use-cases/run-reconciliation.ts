import { Reconciler } from '../../../domain/reconciliation/services/reconciler.ts'
import type { ReconciliationItem } from '../../../domain/reconciliation/entities/reconciliation-item.ts'
import type { ItemStatus } from '../../../domain/reconciliation/value-objects/item-status.ts'
import type { ReconciliationPolicy } from '../../../domain/reconciliation/value-objects/reconciliation-policy.ts'
import type { SourcePair } from '../../../domain/reconciliation/value-objects/source-pair.ts'
import type { ReconciliationUnitOfWork } from '../ports/reconciliation-unit-of-work.ts'

const revisitStatuses = ['pending', 'missing_left', 'missing_right'] as const satisfies readonly ItemStatus[]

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
    return this.unitOfWork.execute(pair, async (repository) => {
      const { left, right } = await repository.loadTransactions(
        full ? { mode: 'all' } : { mode: 'affected', revisitStatuses },
      )
      const items = new Reconciler(policy).reconcile(left, right)
      const stored = await repository.findItems(items.map((item) => item.reference))
      const previous = new Map(stored.map((item) => [item.reference, item]))

      const changes = items
        .filter((item) => item.differsFrom(previous.get(item.reference)))
        .map((item) => ({ item, previousStatus: previous.get(item.reference)?.status ?? null }))
      const runId = await repository.saveRun(policy.asOf, changes)

      return { runId, changed: changes.map(({ item }) => item), examined: items.length }
    })
  }
}
