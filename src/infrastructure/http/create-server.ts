import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { handleError } from './error-handler.ts'

const fieldsWherePostgresRepeatsTheRow = ['err.detail', 'err.where']

const rejectInsteadOfConvertingOrDropping = { coerceTypes: false, removeAdditional: false } as const

export type LoggerOptions = Exclude<NonNullable<FastifyServerOptions['logger']>, true>

export function createServer(logger: LoggerOptions): FastifyInstance {
  const app = Fastify({
    logger: logger && {
      ...logger,
      redact: { paths: fieldsWherePostgresRepeatsTheRow, remove: true },
    },
    genReqId: () => randomUUID(),
    ajv: { customOptions: rejectInsteadOfConvertingOrDropping },
  })
  app.setErrorHandler(handleError)
  return app
}
