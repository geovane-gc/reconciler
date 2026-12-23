import { DrizzleQueryError } from 'drizzle-orm'

export function rethrowDriverError(error: unknown): never {
  throw error instanceof DrizzleQueryError ? error.cause : error
}
