CREATE TABLE IF NOT EXISTS transactions (
  source       text        NOT NULL,
  external_id  text        NOT NULL,
  reference    text        NOT NULL,
  amount       bigint      NOT NULL,
  currency     text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  occurred_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, external_id)
);

CREATE TABLE IF NOT EXISTS runs (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  left_source   text        NOT NULL,
  right_source  text        NOT NULL,
  as_of         timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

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
