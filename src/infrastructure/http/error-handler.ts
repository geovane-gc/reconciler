import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify'
import { RunInProgressError } from '../../application/reconciliation/errors/run-in-progress-error.ts'
import { DomainError } from '../../domain/errors/domain-error.ts'

export function handleError(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof DomainError) return reply.code(400).send({ error: error.message })
  if (error instanceof RunInProgressError) return reply.code(409).send({ error: error.message })
  const status = error.statusCode ?? 500
  if (status < 500) return reply.code(status).send({ error: error.message })
  request.log.error({ err: error }, 'request failed')
  return reply.code(500).send({ error: 'internal error', requestId: request.id })
}
