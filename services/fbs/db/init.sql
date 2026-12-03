-- FBS: Finance and Budget System. Synthetic data only.
CREATE TABLE fund (
  org_ref    TEXT PRIMARY KEY CHECK (org_ref ~ '^ORG-[0-9]{3}$'),
  balance    NUMERIC(12,2) NOT NULL CHECK (balance >= 0),
  earmarked  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (earmarked >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Formats generated ids: zero-padded to a minimum width, never truncated (PRP-2026-0001 ... PRP-2026-10000).
CREATE FUNCTION fmt_id(prefix TEXT, n BIGINT, width INT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS
$$ SELECT prefix || CASE WHEN length(n::text) < width THEN lpad(n::text, width, '0') ELSE n::text END $$;

CREATE SEQUENCE disbursement_seq START 1;
CREATE SEQUENCE voucher_seq START 1;

CREATE TABLE disbursement (
  id                 TEXT PRIMARY KEY DEFAULT fmt_id('DSB-', nextval('disbursement_seq'), 5),
  proposal_id        TEXT NOT NULL UNIQUE,          -- second guard against duplicates (ADR-003)
  org_ref            TEXT NOT NULL REFERENCES fund(org_ref),
  amount             NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  requested_by       TEXT NOT NULL,                 -- officer id only, no name (QA8)
  approved_at        TIMESTAMPTZ NOT NULL,
  status             TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'RELEASED')),
  voucher_no         TEXT,
  released_at        TIMESTAMPTZ,
  liquidation_status TEXT CHECK (liquidation_status IN ('PENDING', 'LIQUIDATED')),
  receipts_total     NUMERIC(12,2),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE processed_messages (
  event_id     UUID PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE outbox (
  id         BIGSERIAL PRIMARY KEY,
  event_id   UUID NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at    TIMESTAMPTZ
);
CREATE INDEX outbox_unsent ON outbox (id) WHERE sent_at IS NULL;

-- Opening balances. In the demo these are loaded by scripts/etl/reconcile-orgs.js from the
-- messy SORS export; these rows are the fallback so the stack works without running the ETL.
INSERT INTO fund (org_ref, balance) VALUES
  ('ORG-017', 50000.00),
  ('ORG-021', 30000.00),
  ('ORG-008', 8000.00);
