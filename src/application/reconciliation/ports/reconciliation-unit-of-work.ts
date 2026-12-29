import type { SourcePair } from '../../../domain/reconciliation/value-objects/source-pair.ts'
import type { ReconciliationRepository } from '../repositories/reconciliation-repository.ts'

export interface ReconciliationUnitOfWork {
  execute<T>(pair: SourcePair, work: (repository: ReconciliationRepository) => Promise<T>): Promise<T>
}
