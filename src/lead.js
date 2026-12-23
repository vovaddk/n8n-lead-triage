import { storableText } from './text.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|\+00:00)$/;

// Date.parse() turns February 30 into March 2, and Postgres has no year 0. Either would
// fail on insert, and the sender would repeat the delivery for nothing.
function isUtcTime(value) {
  if (typeof value !== 'string' || !ISO_UTC.test(value) || value.startsWith('0000')) return false;
  const time = new Date(value);
  return !Number.isNaN(time.getTime()) && time.toISOString().startsWith(value.slice(0, 19));
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNullableString = (value) => value === null || typeof value === 'string';

// A 4xx is final for the sender, so this checks the contract and nothing more:
// unknown fields are ignored, and an unusual but well-typed value is accepted.
export function parseLead(rawBody) {
  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { error: 'body is not valid JSON' };
  }

  if (!isObject(body)) return { error: 'body must be an object' };
  if (body.event !== 'lead.created') return { error: 'unsupported event' };
  if (body.version !== 1) return { error: 'unsupported version' };
  if (typeof body.delivery_id !== 'string' || !UUID.test(body.delivery_id)) {
    return { error: 'delivery_id must be a UUID' };
  }

  const { lead } = body;
  if (!isObject(lead)) return { error: 'lead must be an object' };
  if (typeof lead.id !== 'string' || !UUID.test(lead.id)) return { error: 'lead.id must be a UUID' };
  if (!isUtcTime(lead.created_at)) return { error: 'lead.created_at must be an ISO 8601 UTC time' };
  for (const field of ['form_id', 'name', 'locale']) {
    if (typeof lead[field] !== 'string') return { error: `lead.${field} must be a string` };
  }
  for (const field of ['email', 'phone', 'message', 'page_url']) {
    if (!isNullableString(lead[field])) return { error: `lead.${field} must be a string or null` };
  }
  if (!isObject(lead.tracking)) return { error: 'lead.tracking must be an object' };
  if (Object.values(lead.tracking).some((value) => typeof value !== 'string')) {
    return { error: 'lead.tracking values must be strings' };
  }

  const text = (value) => (value === null ? null : storableText(value));
  return {
    lead: {
      id: lead.id.toLowerCase(),
      delivery_id: body.delivery_id.toLowerCase(),
      form_id: text(lead.form_id),
      created_at: lead.created_at,
      name: text(lead.name),
      email: text(lead.email),
      phone: text(lead.phone),
      message: text(lead.message),
      locale: text(lead.locale),
      page_url: text(lead.page_url),
      tracking: Object.fromEntries(
        Object.entries(lead.tracking).map(([key, value]) => [storableText(key), storableText(value)]),
      ),
    },
  };
}
