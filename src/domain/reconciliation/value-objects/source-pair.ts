import { SameSourceError } from '../errors/same-source-error.ts'

export class SourcePair {
  readonly left: string
  readonly right: string

  constructor(left: string, right: string) {
    if (left === right) throw new SameSourceError()
    this.left = left
    this.right = right
  }
}
