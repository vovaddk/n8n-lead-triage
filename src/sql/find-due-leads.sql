SELECT id
FROM leads
WHERE status IN ('received', 'processing', 'retry')
  AND next_attempt_at <= now()
ORDER BY received_at
LIMIT 20
