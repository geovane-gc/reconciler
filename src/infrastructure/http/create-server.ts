import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { handleError } from './error-handler.ts'

const rejectInsteadOfConvertingOrDropping = { coerceTypes: false, removeAdditional: false } as const

export function createServer(logger: NonNullable<FastifyServerOptions['logger']>): FastifyInstance {
  const app = Fastify({
    logger,
    genReqId: () => randomUUID(),
    ajv: { customOptions: rejectInsteadOfConvertingOrDropping },
  })
  app.setErrorHandler(handleError)
  return app
}
