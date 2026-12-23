import { ITEM_STATUSES } from '../../../domain/reconciliation/value-objects/item-status.ts'
import { textWithoutNul } from '../text-without-nul.ts'

export const runSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['left', 'right', 'graceSeconds'],
    properties: {
      left: textWithoutNul,
      right: textWithoutNul,
      graceSeconds: { type: 'integer', minimum: 0, maximum: 31_536_000 },
      full: { type: 'boolean' },
    },
  },
}

export const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['left', 'right'],
    properties: {
      left: textWithoutNul,
      right: textWithoutNul,
      status: { enum: ITEM_STATUSES },
      after: textWithoutNul,
      limit: { type: 'string', pattern: '^([1-9][0-9]{0,2}|1000)$' },
    },
  },
}
