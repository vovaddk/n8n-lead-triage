UPDATE leads
SET status = 'failed',
    claim_token = NULL,
    last_error = coalesce(last_error, 'attempt limit reached')
WHERE status IN ('received', 'processing', 'retry')
  AND next_attempt_at <= now()
  AND attempts >= (SELECT max_attempts FROM settings)
RETURNING id
