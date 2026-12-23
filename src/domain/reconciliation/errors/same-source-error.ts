import { DomainError } from '../../errors/domain-error.ts'

export class SameSourceError extends DomainError {
  constructor() {
    super('left and right must be different')
  }
}
