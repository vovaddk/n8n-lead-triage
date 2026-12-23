-- One statement, so two runs can never both get the lead: the second one waits for the
-- row lock, re-checks the condition and finds that the lease was already taken.
UPDATE leads
SET status = 'processing',
    attempts = attempts + 1,
    claim_token = gen_random_uuid(),
    next_attempt_at = now() + interval '15 minutes'
WHERE id = $1::uuid
  AND attempts < (SELECT max_attempts FROM settings)
  AND (status = 'received' OR (status IN ('processing', 'retry') AND next_attempt_at <= now()))
RETURNING *, (SELECT to_jsonb(settings) FROM settings) AS settings
