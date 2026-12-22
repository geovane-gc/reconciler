export const ITEM_STATUSES = [
  'matched',
  'pending',
  'missing_left',
  'missing_right',
  'amount_mismatch',
  'currency_mismatch',
  'duplicate',
] as const

export type ItemStatus = (typeof ITEM_STATUSES)[number]
