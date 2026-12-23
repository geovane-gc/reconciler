import { textWithoutNul } from '../text-without-nul.ts'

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
