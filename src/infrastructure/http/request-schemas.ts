import { ITEM_STATUSES } from '../../domain/reconciliation/item-status.ts'

const textWithoutNul = { type: 'string', minLength: 1, maxLength: 200, pattern: '^[^\\u0000]+$' }

const amountAsStringThatFitsInBigint = { type: 'string', pattern: '^-?[0-9]{1,18}$' }

export const ingestSchema = {
  params: { type: 'object', required: ['source'], properties: { source: textWithoutNul } },
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['transactions'],
    properties: {
      transactions: {
        type: 'array',
        minItems: 1,
        maxItems: 1000,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['externalId', 'reference', 'amount', 'currency', 'occurredAt'],
          properties: {
            externalId: textWithoutNul,
            reference: textWithoutNul,
            amount: amountAsStringThatFitsInBigint,
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            occurredAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  },
}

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
