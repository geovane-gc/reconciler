# Decisions

## The rules do not know about PostgreSQL or HTTP
The domain and use cases do not import database libraries. Database access goes through abstract
repository classes in the application layer with Drizzle implementations in infrastructure.
`test/unit/dependency-rule.test.ts` guards those boundaries.

The unit of work owns the transaction and passes a transaction-scoped `ReconciliationRepository`
to the run. That repository takes the pair lock and captures the watermark before reading.
Item listing, metrics, transaction ingestion and database health also use repositories. Connection
lifecycle and schema migrations stay in database infrastructure.
The cost: more files, and a new stored field has to be mapped in each layer that uses it.

There is no injection container, generic repository or event bus. `src/app.ts` creates a handful of
objects by hand, each port has only the methods its callers need, and nothing reacts to events yet.

## Money is a bigint in minor units
Floats lose cents on large values. The cost: callers must convert to minor units before sending.

## The same id with different content is a conflict, not an update
Overwriting would hide that a provider changed history. The original is kept and the conflict is
reported to the caller. The cost: a legitimate correction needs a new id. Conflicts are not stored yet.

## A batch is inserted in a fixed order
Two overlapping batches that insert the same ids in opposite orders would each wait for a row the
other holds, and PostgreSQL would abort one with a deadlock. Sorting by source and id before inserting
makes the second batch wait instead. The cost: conflicts are found in that order, not in the order sent.

## Duplicated references are never resolved automatically
Two entries may be a double charge or a valid split payment, and the data cannot tell which. The
cost: split payments always need a person.

## A missing side is `pending` first
Sources settle at different speeds, so an immediate alert would mostly be noise. The cost: a real
problem is reported only after the grace period.

## One run at a time per pair of sources, under READ COMMITTED
Two workers comparing against the same old state would both record the same change, so a run takes
an advisory lock. If the lock is taken the run fails at once, and the API answers `409`. Waiting
would be friendlier, but each waiting run holds a database connection, and a few of them would stop
ingestion too. The cost: callers must retry.

REPEATABLE READ looks safer and would be wrong here: its snapshot is taken by the first statement,
which is the lock itself. A run could take the lock just after another one commits and still read the
state from before it. Under READ COMMITTED each statement sees fresh data, and both sources are read
in a single statement so they still come from one snapshot.

## Runs read only what may have changed
A run looks at references with new transactions, plus those still `pending` or missing, because time
or a different grace period can change them. Everything else keeps its last status.

`npm run bench`, 100 new references per run, median of 10 runs on one development machine:

| References stored | Full run | Incremental run |
|---|---|---|
| 10,000 | 127 ms | 26 ms |
| 100,000 | 790 ms | 26 ms |

The cost: an incremental run still grows with the number of unresolved items, and the benchmark has
none. A full run is available with `full: true`, and a test checks that both end in the same state.

## "New" is decided by database transaction, not by time or id
Timestamps and sequence ids are assigned before the commit. A slow transaction can commit after a run
with a value lower than what that run already saw, and would be skipped forever. Each row stores its
PostgreSQL transaction id, and a run saves the oldest one still open. The next run starts there, so
it may read a row twice but never skips one.

The cost: a long open transaction makes runs reread more. After restoring a dump into another
database the ids no longer compare, so the next run must be a full one.

## The first migration is written by hand
`0000_baseline.sql` creates each table and index only if it does not exist, so a database from before
there were migrations keeps its data. The SQL that `drizzle-kit` generates has no such check and would
fail there. Later migrations are generated from `schema.ts`.

The cost: Drizzle's migrator needs `CREATE` on the database at every start, which the service did not
need before.

## Not solved: the first run is slow
It writes items one at a time: about 24 s for 100,000 references in the same benchmark. Writing in
batches is the next improvement.

## The API takes amounts as strings and never fixes input
JSON numbers lose precision on large values, so `"1000"` is accepted and `1000` is not. Unknown
fields are rejected too: a typo should fail, not be dropped. The cost: clients must format amounts.

## Metrics carry no source or reference, and logs carry no amounts
Callers choose source names, and each new label value is a new time series forever. The logs have the
source and ids needed to investigate. The cost: finding which source is failing takes a log search.

## Not solved: authentication
Anyone who reaches the port can read and write. The server listens on `127.0.0.1` by default and must
stay behind something that authenticates callers.
