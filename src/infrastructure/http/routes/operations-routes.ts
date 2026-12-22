import type { FastifyInstance } from 'fastify'
import type { PrometheusMetrics } from '../../metrics/prometheus-metrics.ts'

export function registerOperationsRoutes(
  app: FastifyInstance,
  ping: () => Promise<unknown>,
  metrics: PrometheusMetrics,
): void {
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

  app.get('/health', { logLevel: 'warn' }, async (request, reply) => {
    try {
      await ping()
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
}
