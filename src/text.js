// Characters that can hide or reorder text in a chat message: control characters
// (tab and newline are kept), zero-width marks and bidirectional overrides.
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

// Postgres rejects NUL in text and unpaired surrogates in jsonb. An insert that fails
// for such a lead would be retried by the sender forever, so both are removed first.
export function storableText(value) {
  return value.toWellFormed().replaceAll('\u0000', '');
}

export function visibleText(value) {
  return value.toWellFormed().replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(INVISIBLE, '');
}

export function truncate(value, max) {
  if (value.length <= max) return value;
  let end = max - 1;
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${value.slice(0, end)}…`;
}

export function oneLine(value, max) {
  return truncate(visibleText(value).replace(/\s+/g, ' ').trim(), max);
}

export function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
