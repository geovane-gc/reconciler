# Decisions

## Money is a bigint in minor units
Floats lose cents on large values. The cost: callers must convert to minor units before sending.

## The same id with different content is a conflict, not an update
Overwriting would hide that a provider changed history. The original is kept and the conflict is
reported to the caller. The cost: a legitimate correction needs a new id. Conflicts are not stored yet.

## Duplicated references are never resolved automatically
Two entries may be a double charge or a valid split payment, and the data cannot tell which. The
cost: split payments always need a person.

## A missing side is `pending` first
Sources settle at different speeds, so an immediate alert would mostly be noise. The cost: a real
problem is reported only after the grace period.

## Runs take a lock per pair of sources, under READ COMMITTED
Two workers comparing against the same old state would both record the same change. An advisory lock
makes the second one wait.

REPEATABLE READ looks safer and would be wrong here: its snapshot is taken by the first statement,
which is the lock itself. A run that waited would then read the state from before the wait. Under
READ COMMITTED each statement sees fresh data, and both sources are read in a single statement so
they still come from one snapshot.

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

## Not solved: the first run is slow
It writes items one at a time: about 24 s for 100,000 references in the same benchmark. Writing in
batches is the next improvement.
