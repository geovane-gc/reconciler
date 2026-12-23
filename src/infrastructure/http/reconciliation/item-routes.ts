import type { FastifyInstance } from 'fastify'
import type { ListItems } from '../../../application/reconciliation/use-cases/list-items.ts'
import type { ItemStatus } from '../../../domain/reconciliation/value-objects/item-status.ts'
import { listSchema } from './request-schemas.ts'

type ListRequest = {
  Querystring: { left: string; right: string; status?: ItemStatus; after?: string; limit?: string }
}

export function registerItemRoutes(app: FastifyInstance, listItems: ListItems): void {
  app.get<ListRequest>('/items', { schema: listSchema }, async (request) => {
    const { left, right, status, after, limit } = request.query
    return listItems.execute(left, right, { status, after, limit: Number(limit ?? 100) })
  })
}
