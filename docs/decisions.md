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

## Each run reads every transaction
This is simple and correct, and it lets a late transaction fix an old result. The cost: a run grows
with the whole history. Incremental runs come next, once a benchmark shows where it hurts.
