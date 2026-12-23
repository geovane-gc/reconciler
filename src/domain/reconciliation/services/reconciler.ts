import type { Transaction } from '../../transaction/entities/transaction.ts'
import type { ItemStatus } from '../value-objects/item-status.ts'
import { ReconciliationItem } from '../entities/reconciliation-item.ts'
import type { ReconciliationPolicy } from '../value-objects/reconciliation-policy.ts'

export class Reconciler {
  private readonly policy: ReconciliationPolicy

  constructor(policy: ReconciliationPolicy) {
    this.policy = policy
  }

  reconcile(left: readonly Transaction[], right: readonly Transaction[]): ReconciliationItem[] {
    const leftByReference = Map.groupBy(left, (t) => t.reference)
    const rightByReference = Map.groupBy(right, (t) => t.reference)
    const references = new Set([...leftByReference.keys(), ...rightByReference.keys()])

    return [...references].sort().map((reference) => {
      const l = leftByReference.get(reference) ?? []
      const r = rightByReference.get(reference) ?? []
      return new ReconciliationItem(reference, this.classify(l, r), sortedIds(l), sortedIds(r))
    })
  }

  private classify(left: Transaction[], right: Transaction[]): ItemStatus {
    if (left.length > 1 || right.length > 1) return 'duplicate'

    const [l] = left
    const [r] = right
    if (l && r) {
      if (l.money.currency !== r.money.currency) return 'currency_mismatch'
      return l.money.equals(r.money) ? 'matched' : 'amount_mismatch'
    }

    const only = l ?? r
    if (!only) throw new Error('a reference must have at least one transaction')
    if (this.policy.isWithinGrace(only)) return 'pending'
    return l ? 'missing_right' : 'missing_left'
  }
}

function sortedIds(transactions: Transaction[]): string[] {
  return transactions.map((t) => t.externalId).sort()
}
