export const textWithoutNul = { type: 'string', minLength: 1, maxLength: 200, pattern: '^[^\\u0000]+$' }
