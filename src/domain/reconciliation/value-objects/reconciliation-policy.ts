import type { Transaction } from '../../transaction/entities/transaction.ts'

export class ReconciliationPolicy {
  readonly asOf: Date
  private readonly graceMs: number

  constructor(asOf: Date, graceMs: number) {
    this.asOf = asOf
    this.graceMs = graceMs
  }

  isWithinGrace(transaction: Transaction): boolean {
    return this.asOf.getTime() - transaction.occurredAt.getTime() <= this.graceMs
  }
}
