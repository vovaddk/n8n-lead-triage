-- No row comes back when the lease has passed to another run, and then this run stops.
UPDATE leads
SET triage_status = $3,
    triage_reason = $4,
    triage = $5::jsonb,
    model = $6,
    usage = $7::jsonb,
    triaged_at = now(),
    next_attempt_at = now() + interval '15 minutes'
WHERE id = $1::uuid AND claim_token = $2::uuid
RETURNING id, triage, triage_reason
