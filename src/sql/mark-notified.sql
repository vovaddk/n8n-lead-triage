UPDATE leads
SET status = 'notified',
    telegram_message_id = $3::bigint,
    notified_at = now(),
    claim_token = NULL,
    last_error = NULL
WHERE id = $1::uuid AND claim_token = $2::uuid
RETURNING id
