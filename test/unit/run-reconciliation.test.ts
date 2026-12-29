import { expect, test, vi } from 'vitest'
import type { ReconciliationUnitOfWork } from '../../src/application/reconciliation/ports/reconciliation-unit-of-work.ts'
import type { ReconciliationRepository } from '../../src/application/reconciliation/repositories/reconciliation-repository.ts'
import { RunReconciliation } from '../../src/application/reconciliation/use-cases/run-reconciliation.ts'
import { ReconciliationPolicy } from '../../src/domain/reconciliation/value-objects/reconciliation-policy.ts'
import { SourcePair } from '../../src/domain/reconciliation/value-objects/source-pair.ts'

const pair = new SourcePair('ledger', 'bank')
const policy = new ReconciliationPolicy(new Date('2026-01-10T12:00:00Z'), 60_000)

test.each([
  { full: false, expected: { mode: 'affected', revisitStatuses: ['pending', 'missing_left', 'missing_right'] } },
  { full: true, expected: { mode: 'all' } },
])('passes the transaction selection explicitly when full is $full', async ({ full, expected }) => {
  const repository = {
    loadTransactions: vi.fn<ReconciliationRepository['loadTransactions']>().mockResolvedValue({ left: [], right: [] }),
    findItems: async () => [],
    saveRun: async () => '1',
  } satisfies ReconciliationRepository
  const unitOfWork: ReconciliationUnitOfWork = {
    execute: (_pair, work) => work(repository),
  }

  await new RunReconciliation(unitOfWork).execute(pair, policy, full)

  expect(repository.loadTransactions).toHaveBeenCalledExactlyOnceWith(expected)
})
