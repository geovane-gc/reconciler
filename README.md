# Reconciler

Compares transactions from two systems that should agree, such as your ledger and a bank or payment
provider, and tells you where they do not. Written in TypeScript on PostgreSQL.

It is built for what goes wrong in practice: events that arrive twice, arrive late, arrive with
different content, or are processed by two workers at once.

> **Status:** early. The engine and its storage work and are tested. There is no HTTP API yet.

| Status | Meaning |
|---|---|
| `matched` | Both sides agree |
| `pending` | One side is missing, still inside the grace period |
| `missing_left` / `missing_right` | That side never arrived |
| `amount_mismatch` / `currency_mismatch` | Both arrived and disagree |
| `duplicate` | A side has the same reference more than once, so a person must decide |

## Run the tests

Needs Node.js 24+ and Docker, which the storage tests use to start a real PostgreSQL.

```sh
npm install
npm run typecheck
npm test
npm run bench   # optional, under a minute
```

## How it works

- `src/reconcile.ts`: the rules, as a pure function with no database or clock.
- `src/store.ts`: idempotent ingestion, and incremental runs that record only what changed.
- `src/schema.sql`: the tables.

The reasoning and trade-offs are in [docs/decisions.md](docs/decisions.md).

## Next

1. HTTP API to ingest transactions and list open mismatches
2. Metrics and structured logs
3. Batched writes, to speed up the first run

## License

[MIT](LICENSE)
