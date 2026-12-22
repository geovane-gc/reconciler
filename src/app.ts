import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify'
import type { Pool } from 'pg'
import { createMetrics } from './metrics.ts'
import type { Status } from './reconcile.ts'
import { ingest, listItems, run, RunInProgressError } from './store.ts'

const STATUSES: Status[] = [
  'matched',
  'pending',
  'missing_left',
  'missing_right',
  'amount_mismatch',
  'currency_mismatch',
  'duplicate',
]

// PostgreSQL text cannot hold a NUL character.
const text = { type: 'string', minLength: 1, maxLength: 200, pattern: '^[^\\u0000]+$' }

const ingestSchema = {
  params: { type: 'object', required: ['source'], properties: { source: text } },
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
            externalId: text,
            reference: text,
            // A string, because JSON numbers lose precision. 18 digits always fit in a bigint.
            amount: { type: 'string', pattern: '^-?[0-9]{1,18}$' },
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            occurredAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  },
}

const runSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['left', 'right', 'graceSeconds'],
    properties: {
      left: text,
      right: text,
      graceSeconds: { type: 'integer', minimum: 0, maximum: 31_536_000 },
      full: { type: 'boolean' },
    },
  },
}

const listSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    required: ['left', 'right'],
    properties: {
      left: text,
      right: text,
      status: { enum: STATUSES },
      after: text,
      limit: { type: 'string', pattern: '^([1-9][0-9]{0,2}|1000)$' },
    },
  },
}

type IngestRequest = {
  Params: { source: string }
  Body: {
    transactions: {
      externalId: string
      reference: string
      amount: string
      currency: string
      occurredAt: string
    }[]
  }
}
type RunRequest = { Body: { left: string; right: string; graceSeconds: number; full?: boolean } }
type ListRequest = {
  Querystring: { left: string; right: string; status?: Status; after?: string; limit?: string }
}

export function buildApp(
  pool: Pool,
  logger: NonNullable<FastifyServerOptions['logger']> = false,
): FastifyInstance {
  const app = Fastify({
    logger,
    genReqId: () => randomUUID(),
    // Reject wrong input instead of quietly converting or dropping it.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })
  const metrics = createMetrics(pool, (error) =>
    app.log.error({ err: error }, 'could not count unresolved items'),
  )

  app.addHook('onResponse', async (request, reply) => {
    metrics.requests.observe(
      {
        method: request.method,
        route: request.routeOptions.url ?? 'unmatched',
        status: reply.statusCode,
      },
      reply.elapsedTime / 1000,
    )
  })

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500
    if (status < 500) return reply.code(status).send({ error: error.message })
    request.log.error({ err: error }, 'request failed')
    return reply.code(500).send({ error: 'internal error', requestId: request.id })
  })

  app.post<IngestRequest>(
    '/sources/:source/transactions',
    { schema: ingestSchema },
    async (request, reply) => {
      const { source } = request.params
      const batch = request.body.transactions.map((t) => ({
        ...t,
        source,
        amount: BigInt(t.amount),
        occurredAt: new Date(t.occurredAt),
      }))
      // The format allows leap seconds, which Date does not.
      if (batch.some((t) => Number.isNaN(t.occurredAt.getTime()))) {
        return reply.code(400).send({ error: 'occurredAt is not a valid date' })
      }

      const report = await ingest(pool, batch)
      metrics.ingested.inc({ result: 'inserted' }, report.inserted)
      metrics.ingested.inc({ result: 'replayed' }, report.replayed)
      metrics.ingested.inc({ result: 'conflict' }, report.conflicts.length)
      if (report.conflicts.length > 0) {
        request.log.warn(
          { source, externalIds: report.conflicts },
          'known ids arrived with different content',
        )
      }
      return report
    },
  )

  app.post<RunRequest>('/runs', { schema: runSchema }, async (request, reply) => {
    const { left, right, graceSeconds, full = false } = request.body
    if (left === right) return reply.code(400).send({ error: 'left and right must be different' })

    const mode = full ? 'full' : 'incremental'
    const stop = metrics.runs.startTimer({ mode })
    try {
      const report = await run(pool, left, right, {
        asOf: new Date(),
        graceMs: graceSeconds * 1000,
        full,
      })
      const seconds = stop({ outcome: 'ok' })

      const changed: Partial<Record<Status, number>> = {}
      for (const { status } of report.changed) changed[status] = (changed[status] ?? 0) + 1
      for (const [status, count] of Object.entries(changed)) metrics.changes.inc({ status }, count)

      const summary = { runId: report.runId, examined: report.examined, changed }
      request.log.info({ left, right, mode, seconds, ...summary }, 'run finished')
      return summary
    } catch (error) {
      if (error instanceof RunInProgressError) {
        stop({ outcome: 'busy' })
        return reply.code(409).send({ error: error.message })
      }
      stop({ outcome: 'failed' })
      throw error
    }
  })

  app.get<ListRequest>('/items', { schema: listSchema }, async (request) => {
    const { left, right, status, after, limit } = request.query
    const size = Number(limit ?? 100)
    const items = await listItems(pool, left, right, { status, after, limit: size })
    return { items, next: items.length === size ? items.at(-1)!.reference : null }
  })

  app.get('/health', { logLevel: 'warn' }, async (request, reply) => {
    try {
      await pool.query('SELECT 1')
      return { status: 'ok' }
    } catch (error) {
      request.log.error({ err: error }, 'database unreachable')
      return reply.code(503).send({ status: 'unavailable' })
    }
  })

  app.get('/metrics', { logLevel: 'warn' }, async (_request, reply) => {
    const body = await metrics.registry.metrics()
    return reply.type(metrics.registry.contentType).send(body)
  })

  return app
}
