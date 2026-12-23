-- Applied by scripts/setup.mjs on every run, so every statement must be repeatable.
SET client_min_messages = warning;

CREATE TABLE IF NOT EXISTS leads (
  id                  uuid PRIMARY KEY,
  delivery_id         uuid NOT NULL,
  form_id             text NOT NULL,
  submitted_at        timestamptz NOT NULL,
  name                text NOT NULL,
  email               text,
  phone               text,
  message             text,
  locale              text NOT NULL,
  page_url            text,
  tracking            jsonb NOT NULL DEFAULT '{}',
  received_at         timestamptz NOT NULL DEFAULT now(),

  status              text NOT NULL DEFAULT 'received'
                      CHECK (status IN ('received', 'processing', 'retry', 'notified', 'failed')),
  attempts            integer NOT NULL DEFAULT 0,
  claim_token         uuid,
  -- When the sweeper may take the lead: a minute after arrival, when a lease runs out,
  -- or when a retry is due.
  next_attempt_at     timestamptz NOT NULL DEFAULT now() + interval '1 minute',
  last_error          text,

  triage_status       text CHECK (triage_status IN ('ok', 'manual_review')),
  triage_reason       text,
  triage              jsonb,
  model               text,
  usage               jsonb,
  triaged_at          timestamptz,

  telegram_message_id bigint,
  notified_at         timestamptz
);

CREATE INDEX IF NOT EXISTS leads_due_idx ON leads (next_attempt_at)
  WHERE status IN ('received', 'processing', 'retry');

-- Settings that are not secrets. The single row is written by scripts/setup.mjs from .env.
CREATE TABLE IF NOT EXISTS settings (
  only_row         boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  claude_url       text NOT NULL,
  claude_model     text NOT NULL,
  claude_effort    text NOT NULL,
  summary_language text NOT NULL,
  telegram_chat_id text NOT NULL,
  -- Claude is asked in the first three attempts. Later ones only have to reach the manager.
  max_attempts     integer NOT NULL CHECK (max_attempts BETWEEN 5 AND 100)
);
