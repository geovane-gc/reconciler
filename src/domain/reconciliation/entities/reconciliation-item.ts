import type { ItemStatus } from '../value-objects/item-status.ts'

export class ReconciliationItem {
  readonly reference: string
  readonly status: ItemStatus
  readonly leftIds: readonly string[]
  readonly rightIds: readonly string[]

  constructor(
    reference: string,
    status: ItemStatus,
    leftIds: readonly string[],
    rightIds: readonly string[],
  ) {
    this.reference = reference
    this.status = status
    this.leftIds = leftIds
    this.rightIds = rightIds
  }

  differsFrom(previous: ReconciliationItem | undefined): boolean {
    return (
      !previous ||
      previous.status !== this.status ||
      !sameList(previous.leftIds, this.leftIds) ||
      !sameList(previous.rightIds, this.rightIds)
    )
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}
