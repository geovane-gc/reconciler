import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  customType,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import pgTypes from 'pg-types'
import { ITEM_STATUSES } from '../../domain/reconciliation/value-objects/item-status.ts'

const parseAsTheDriverDoes = pgTypes.getTypeParser(pgTypes.builtins.TIMESTAMPTZ)

const timestamptzOfAnyYear = customType<{ data: Date; driverData: string }>({
  dataType: () => 'timestamp with time zone',
  fromDriver: (value) => parseAsTheDriverDoes(value),
})

const xid8 = customType<{ data: string }>({ dataType: () => 'xid8' })

export const isWaiting = sql`status IN ('pending', 'missing_left', 'missing_right')`
export const isUnresolved = sql`status <> 'matched'`

export const transactions = pgTable(
  'transactions',
  {
    source: text('source').notNull(),
    externalId: text('external_id').notNull(),
    reference: text('reference').notNull(),
    amount: bigint('amount', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    occurredAt: timestamptzOfAnyYear('occurred_at').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    ingestedXid: xid8('ingested_xid').notNull().default(sql`pg_current_xact_id()`),
  },
  (table) => [
    primaryKey({ name: 'transactions_pkey', columns: [table.source, table.externalId] }),
    check('transactions_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
    index('transactions_by_ingestion').on(table.source, table.ingestedXid),
    index('transactions_by_reference').on(table.source, table.reference),
  ],
)

export const runs = pgTable(
  'runs',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    leftSource: text('left_source').notNull(),
    rightSource: text('right_source').notNull(),
    asOf: timestamp('as_of', { withTimezone: true }).notNull(),
    watermark: xid8('watermark').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('runs_by_pair').on(table.leftSource, table.rightSource, table.id)],
)

export const items = pgTable(
  'items',
  {
    leftSource: text('left_source').notNull(),
    rightSource: text('right_source').notNull(),
    reference: text('reference').notNull(),
    status: text('status', { enum: ITEM_STATUSES }).notNull(),
    leftIds: text('left_ids').array().notNull(),
    rightIds: text('right_ids').array().notNull(),
    runId: bigint('run_id', { mode: 'bigint' }).notNull(),
  },
  (table) => [
    primaryKey({
      name: 'items_pkey',
      columns: [table.leftSource, table.rightSource, table.reference],
    }),
    foreignKey({ name: 'items_run_id_fkey', columns: [table.runId], foreignColumns: [runs.id] }),
    index('items_waiting')
      .on(table.leftSource, table.rightSource, table.reference)
      .where(isWaiting),
    index('items_unresolved').on(table.status).where(isUnresolved),
  ],
)

export const itemEvents = pgTable(
  'item_events',
  {
    id: bigint('id', { mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    leftSource: text('left_source').notNull(),
    rightSource: text('right_source').notNull(),
    reference: text('reference').notNull(),
    fromStatus: text('from_status', { enum: ITEM_STATUSES }),
    toStatus: text('to_status', { enum: ITEM_STATUSES }).notNull(),
    runId: bigint('run_id', { mode: 'bigint' }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'item_events_run_id_fkey',
      columns: [table.runId],
      foreignColumns: [runs.id],
    }),
  ],
)
