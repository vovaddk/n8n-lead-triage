-- Waits 1, 2, 4 ... minutes, then hourly, until the attempt limit is reached.
UPDATE leads
SET status = CASE WHEN attempts >= (SELECT max_attempts FROM settings) THEN 'failed' ELSE 'retry' END,
    next_attempt_at = now() + make_interval(mins => least(60, power(2, least(attempts - 1, 6)))::int),
    claim_token = NULL,
    last_error = $3
WHERE id = $1::uuid AND claim_token = $2::uuid
RETURNING id, status
