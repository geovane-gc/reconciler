CREATE TABLE IF NOT EXISTS transactions (
  source       text        NOT NULL,
  external_id  text        NOT NULL,
  reference    text        NOT NULL,
  amount       bigint      NOT NULL,
  currency     text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  occurred_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  -- The database transaction that stored the row. Runs use it to find what is new.
  ingested_xid xid8        NOT NULL DEFAULT pg_current_xact_id(),
  PRIMARY KEY (source, external_id)
);
CREATE INDEX IF NOT EXISTS transactions_by_ingestion ON transactions (source, ingested_xid);
CREATE INDEX IF NOT EXISTS transactions_by_reference ON transactions (source, reference);

CREATE TABLE IF NOT EXISTS runs (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  left_source   text        NOT NULL,
  right_source  text        NOT NULL,
  as_of         timestamptz NOT NULL,
  -- Every database transaction below this one was already visible to the run.
  watermark     xid8        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS runs_by_pair ON runs (left_source, right_source, id);

-- Current state of each reference.
CREATE TABLE IF NOT EXISTS items (
  left_source   text   NOT NULL,
  right_source  text   NOT NULL,
  reference     text   NOT NULL,
  status        text   NOT NULL,
  left_ids      text[] NOT NULL,
  right_ids     text[] NOT NULL,
  run_id        bigint NOT NULL REFERENCES runs (id),
  PRIMARY KEY (left_source, right_source, reference)
);
CREATE INDEX IF NOT EXISTS items_waiting ON items (left_source, right_source, reference)
  WHERE status IN ('pending', 'missing_left', 'missing_right');
CREATE INDEX IF NOT EXISTS items_unresolved ON items (status) WHERE status <> 'matched';

-- Append-only history: one row each time an item changes.
CREATE TABLE IF NOT EXISTS item_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  left_source   text   NOT NULL,
  right_source  text   NOT NULL,
  reference     text   NOT NULL,
  from_status   text,
  to_status     text   NOT NULL,
  run_id        bigint NOT NULL REFERENCES runs (id)
);
