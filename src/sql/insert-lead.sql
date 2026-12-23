-- Always returns one row when the statement went through: "id" is set only for a new lead,
-- "stored" also for one that was there already. Without that row nothing is confirmed.
WITH inserted AS (
  INSERT INTO leads (id, delivery_id, form_id, submitted_at, name, email, phone, message, locale, page_url, tracking)
  VALUES ($1::uuid, $2::uuid, $3, $4::timestamptz, $5, $6, $7, $8, $9, $10, $11::jsonb)
  ON CONFLICT (id) DO NOTHING
  RETURNING id
)
SELECT (SELECT id FROM inserted) AS id, true AS stored
