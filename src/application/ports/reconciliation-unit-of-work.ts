import type { SourcePair } from '../../domain/reconciliation/source-pair.ts'
import type { ReconciliationSession } from './reconciliation-session.ts'

export interface ReconciliationUnitOfWork {
  execute<T>(pair: SourcePair, work: (session: ReconciliationSession) => Promise<T>): Promise<T>
}
