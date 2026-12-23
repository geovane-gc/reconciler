import { InvalidTransactionError } from '../errors/invalid-transaction-error.ts'
import type { Money } from '../value-objects/money.ts'

export class Transaction {
  readonly source: string
  readonly externalId: string
  readonly reference: string
  readonly money: Money
  readonly occurredAt: Date

  constructor(fields: {
    source: string
    externalId: string
    reference: string
    money: Money
    occurredAt: Date
  }) {
    if (Number.isNaN(fields.occurredAt.getTime())) {
      throw new InvalidTransactionError('occurredAt is not a valid date')
    }
    this.source = fields.source
    this.externalId = fields.externalId
    this.reference = fields.reference
    this.money = fields.money
    this.occurredAt = fields.occurredAt
  }

  hasSameContentAs(other: Transaction): boolean {
    return (
      this.reference === other.reference &&
      this.money.equals(other.money) &&
      this.occurredAt.getTime() === other.occurredAt.getTime()
    )
  }
}
