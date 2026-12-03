-- AAWS: Activity Approval Workflow System. Synthetic data only.
-- Formats generated ids: zero-padded to a minimum width, never truncated (PRP-2026-0001 ... PRP-2026-10000).
CREATE FUNCTION fmt_id(prefix TEXT, n BIGINT, width INT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS
$$ SELECT prefix || CASE WHEN length(n::text) < width THEN lpad(n::text, width, '0') ELSE n::text END $$;

CREATE SEQUENCE proposal_seq START 1;

CREATE TABLE proposal (
  id              TEXT PRIMARY KEY DEFAULT fmt_id('PRP-' || to_char(now(), 'YYYY') || '-', nextval('proposal_seq'), 4),
  org_id          TEXT NOT NULL,
  org_name        TEXT NOT NULL,           -- cached from SORS for display; SORS stays the source
  title           TEXT NOT NULL,
  description     TEXT,
  activity_date   DATE NOT NULL,
  venue           TEXT NOT NULL,
  amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  submitted_by    TEXT NOT NULL,           -- officer id; no student number is stored (Part 10.4)
  status          TEXT NOT NULL,
  disbursement_id TEXT,
  voucher_no      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX proposal_org ON proposal (org_id);
CREATE INDEX proposal_status ON proposal (status);

CREATE TABLE approval_step (
  id          BIGSERIAL PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposal(id),
  step_order  INT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('adviser', 'dean', 'saso')),
  decision    TEXT CHECK (decision IN ('APPROVE', 'RETURN')),
  decided_by  TEXT,
  decided_at  TIMESTAMPTZ,
  remarks     TEXT,
  UNIQUE (proposal_id, step_order)
);

CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  proposal_id TEXT NOT NULL REFERENCES proposal(id),
  actor       TEXT NOT NULL,
  actor_role  TEXT NOT NULL,
  action      TEXT NOT NULL,
  old_status  TEXT,
  new_status  TEXT NOT NULL,
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_proposal ON audit_log (proposal_id, id);

CREATE TABLE idempotency_key (
  key          UUID PRIMARY KEY,
  officer_id   TEXT NOT NULL,
  proposal_id  TEXT NOT NULL REFERENCES proposal(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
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
