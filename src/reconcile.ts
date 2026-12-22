export type Transaction = {
  source: string
  externalId: string
  /** The key both sources share, such as an order or payment id. */
  reference: string
  /** Minor units (cents). A bigint, so money never goes through a float. */
  amount: bigint
  currency: string
  occurredAt: Date
}

export type Status =
  | 'matched'
  | 'pending'
  | 'missing_left'
  | 'missing_right'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'duplicate'

export type Result = {
  reference: string
  status: Status
  leftIds: string[]
  rightIds: string[]
}

export type Options = {
  asOf: Date
  /** How long one side may lag behind the other before it counts as missing. */
  graceMs: number
}

export function reconcile(left: Transaction[], right: Transaction[], options: Options): Result[] {
  const leftByReference = Map.groupBy(left, (t) => t.reference)
  const rightByReference = Map.groupBy(right, (t) => t.reference)
  const references = new Set([...leftByReference.keys(), ...rightByReference.keys()])

  return [...references].sort().map((reference) => {
    const l = leftByReference.get(reference) ?? []
    const r = rightByReference.get(reference) ?? []
    return { reference, status: classify(l, r, options), leftIds: ids(l), rightIds: ids(r) }
  })
}

function classify(left: Transaction[], right: Transaction[], options: Options): Status {
  if (left.length > 1 || right.length > 1) return 'duplicate'

  const [l] = left
  const [r] = right
  if (l && r) {
    if (l.currency !== r.currency) return 'currency_mismatch'
    return l.amount === r.amount ? 'matched' : 'amount_mismatch'
  }

  const only = l ?? r
  if (!only) throw new Error('a reference must have at least one transaction')
  const age = options.asOf.getTime() - only.occurredAt.getTime()
  if (age <= options.graceMs) return 'pending'
  return l ? 'missing_right' : 'missing_left'
}

function ids(transactions: Transaction[]): string[] {
  return transactions.map((t) => t.externalId).sort()
}
