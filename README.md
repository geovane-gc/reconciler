# Reconciler

Compares transactions from two systems that should agree, such as your ledger and a bank or payment
provider, and tells you where they do not. Written in TypeScript on PostgreSQL.

It is built for what goes wrong in practice: events that arrive twice, arrive late, arrive with
different content, or are processed by two workers at once.

> **Status:** early. It works and is tested, but has no authentication: keep it on a private network.

| Status | Meaning |
|---|---|
| `matched` | Both sides agree |
| `pending` | One side is missing, still inside the grace period |
| `missing_left` / `missing_right` | That side never arrived |
| `amount_mismatch` / `currency_mismatch` | Both arrived and disagree |
| `duplicate` | A side has the same reference more than once, so a person must decide |

## Try it

Needs Node.js 24+ and Docker.

```sh
npm install
docker run -d --name reconciler-db -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=dev postgres:17-alpine
DATABASE_URL=postgres://postgres:dev@127.0.0.1:5432/postgres npm start
```

Send a transaction from each side, reconcile, and list the result. Amounts are strings in minor units:

```sh
post() { curl -s "http://127.0.0.1:3000$1" -H 'content-type: application/json' -d "$2"; echo; }

post /sources/ledger/transactions '{"transactions":[{"externalId":"l1","reference":"order-1","amount":"1000","currency":"USD","occurredAt":"2026-01-10T10:00:00Z"}]}'
post /sources/bank/transactions '{"transactions":[{"externalId":"b1","reference":"order-1","amount":"990","currency":"USD","occurredAt":"2026-01-10T10:05:00Z"}]}'
post /runs '{"left":"ledger","right":"bank","graceSeconds":3600}'
curl -s 'http://127.0.0.1:3000/items?left=ledger&right=bank&status=amount_mismatch'
```

| Endpoint | What it does |
|---|---|
| `POST /sources/:source/transactions` | Stores up to 1,000 transactions. Safe to retry |
| `POST /runs` | Reconciles two sources. `409` if that pair is already running |
| `GET /items` | Lists results by `status`. Pass `next` as `after` for the next page |
| `GET /metrics` | Prometheus metrics, such as `reconciler_unresolved_items` |
| `GET /health` | `503` when the database is unreachable |

Logs are JSON, one line per event, with a request id. Settings: `DATABASE_URL` (required), `HOST`,
`PORT` and `LOG_LEVEL`.

## Database permissions

The service applies its pending migrations each time it starts. A superuser, as in the example above,
or the owner of the database can already do that. Any other role needs these grants, run while connected
to the service's database:

```sql
GRANT CREATE ON DATABASE <database> TO <role>;
GRANT CREATE ON SCHEMA public TO <role>;
```

Keep the first grant after the first start. Drizzle's migrator runs `CREATE SCHEMA IF NOT EXISTS` every
time, and PostgreSQL checks the permission even when the schema exists. Without it, the service stops at
startup with `permission denied for database`.

## Change the tables

1. Edit `src/infrastructure/postgres/schema.ts`.
2. Generate the migration:

   ```sh
   npm run db:generate
   ```

3. Review the new SQL file in `src/infrastructure/postgres/migrations/`, and commit it with the `meta/`
   folder.

The next start applies it. Do not edit a migration that a database has already applied: the migrator
does not run it again.

## Run the tests

They use Docker to start a real PostgreSQL.

```sh
npm run typecheck
npm test
npm run bench   # optional, under a minute
```

## How it works

The code follows a hexagonal architecture. Dependencies point inward, and a test fails if the domain or
the application imports from an outer layer.

- `src/domain/`: transactions, money and the reconciliation rules, with no database or HTTP.
- `src/application/`: the use cases (ingest transactions, run a reconciliation, list items) and the
  ports they need.
- `src/infrastructure/`: the adapters for PostgreSQL, HTTP and Prometheus.
- `src/app.ts`: connects the adapters to the use cases.
- `src/main.ts`: starts and stops the process.

The reasoning and trade-offs are in [docs/decisions.md](docs/decisions.md).

## Next

1. Batched writes, to speed up the first run
2. Authentication

## License

[MIT](LICENSE)
