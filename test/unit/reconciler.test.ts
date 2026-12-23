import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { Reconciler } from '../../src/domain/reconciliation/services/reconciler.ts'
import { ReconciliationPolicy } from '../../src/domain/reconciliation/value-objects/reconciliation-policy.ts'
import { toTransaction, type TransactionFields } from '../support/transaction.ts'

const asOf = new Date('2026-01-10T12:00:00Z')
const options = { asOf, graceMs: 60_000 }

function tx(source: string, overrides: Partial<TransactionFields> = {}): TransactionFields {
  return {
    source,
    externalId: `${source}-1`,
    reference: 'order-1',
    amount: 1000n,
    currency: 'USD',
    occurredAt: new Date('2026-01-10T10:00:00Z'),
    ...overrides,
  }
}

const reconcile = (left: TransactionFields[], right: TransactionFields[], { asOf, graceMs }: typeof options) =>
  new Reconciler(new ReconciliationPolicy(asOf, graceMs)).reconcile(
    left.map(toTransaction),
    right.map(toTransaction),
  )

const statusOf = (left: TransactionFields[], right: TransactionFields[]) =>
  reconcile(left, right, options).map((r) => r.status)

describe('reconcile', () => {
  test('matches equal transactions', () => {
    expect(statusOf([tx('ledger')], [tx('bank')])).toEqual(['matched'])
  })

  test('sees a one-cent difference on amounts a float cannot hold', () => {
    const big = 9_007_199_254_740_993n
    expect(statusOf([tx('ledger', { amount: big })], [tx('bank', { amount: big - 1n })])).toEqual([
      'amount_mismatch',
    ])
  })

  test('does not match equal amounts in different currencies', () => {
    expect(statusOf([tx('ledger')], [tx('bank', { currency: 'BRL' })])).toEqual(['currency_mismatch'])
  })

  test('waits for the other side until the grace period ends', () => {
    const at = (age: number) => tx('ledger', { occurredAt: new Date(asOf.getTime() - age) })
    expect(statusOf([at(60_000)], [])).toEqual(['pending'])
    expect(statusOf([at(60_001)], [])).toEqual(['missing_right'])
  })

  test('says which side is missing', () => {
    expect(statusOf([], [tx('bank')])).toEqual(['missing_left'])
  })

  test('flags a repeated reference instead of picking a winner', () => {
    const twice = [tx('bank'), tx('bank', { externalId: 'bank-2' })]
    expect(statusOf([tx('ledger')], twice)).toEqual(['duplicate'])
  })
})

describe('for any input', () => {
  const side = (source: string) =>
    fc.uniqueArray(
      fc.record({
        source: fc.constant(source),
        externalId: fc.string(),
        reference: fc.constantFrom('a', 'b', 'c', '__proto__'),
        amount: fc.bigInt({ min: 0n, max: 3n }),
        currency: fc.constantFrom('USD', 'BRL'),
        occurredAt: fc.constantFrom(asOf, new Date(0)),
      }),
      { selector: (t) => t.externalId, maxLength: 8 },
    )

  test('every transaction appears in exactly one result', () => {
    fc.assert(
      fc.property(side('ledger'), side('bank'), (left, right) => {
        const results = reconcile(left, right, options)
        expect(results.flatMap((r) => r.leftIds).sort()).toEqual(left.map((t) => t.externalId).sort())
        expect(results.flatMap((r) => r.rightIds).sort()).toEqual(right.map((t) => t.externalId).sort())
      }),
    )
  })

  test('arrival order does not change the result', () => {
    fc.assert(
      fc.property(side('ledger'), side('bank'), (left, right) => {
        expect(reconcile(left.toReversed(), right.toReversed(), options)).toEqual(
          reconcile(left, right, options),
        )
      }),
    )
  })
})
