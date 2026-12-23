import { escapeHtml, oneLine, truncate, visibleText } from './text.js';

// Telegram rejects messages over 4096 characters. The parts below add up to less than
// that, and the final cut is a safety net.
const TELEGRAM_LIMIT = 4096;
const MESSAGE_LIMIT = 1200;
const DRAFT_LIMIT = 1000;

// A bar in front of every line marks text written by the lead (or by the model), so it
// does not pass for one of our own headings. Long gaps are closed, because padding could
// push words to the start of a wrapped line, where there is no bar.
const GAP = /(?:[^\S\n]|[\u2800\u3164]){3,}/g;
const quote = (value, limit) =>
  truncate(
    visibleText(value)
      .trim()
      .split('\n')
      .map((line) => `│ ${line.replace(GAP, '  ')}`)
      .join('\n'),
    limit,
  );

export function notificationText(lead, result) {
  const { triage } = result;
  const lines = [];

  if (triage) {
    lines.push(`NEW LEAD · ${triage.priority.toUpperCase()} · ${triage.category.replaceAll('_', ' ')}`);
    if (triage.spam_likelihood !== 'low') lines.push(`Spam likelihood: ${triage.spam_likelihood}`);
  } else {
    lines.push('NEW LEAD · MANUAL REVIEW', `No AI triage: ${oneLine(result.reason ?? 'unknown reason', 200)}`);
  }

  lines.push('', `Name: ${oneLine(lead.name, 150) || '(empty)'}`);
  lines.push(`Email: ${lead.email ? oneLine(lead.email, 254) : '(none)'}`);
  lines.push(`Phone: ${lead.phone ? oneLine(lead.phone, 40) : '(none)'}`);

  if (triage) {
    lines.push('', 'Summary (AI):', quote(triage.summary, 400));
    if (triage.missing_information.length > 0) {
      lines.push('Missing (AI):', quote(triage.missing_information.join('\n'), 300));
    }
  }

  lines.push('', 'Message:', lead.message ? quote(lead.message, MESSAGE_LIMIT) : '(empty)');

  if (triage?.draft_reply) {
    lines.push('', 'Draft reply (AI, not sent):', quote(triage.draft_reply, DRAFT_LIMIT));
  }

  lines.push('', `Form: ${oneLine(lead.form_id, 80)}`);
  if (lead.page_url) lines.push(`Page: ${oneLine(lead.page_url, 200)}`);
  if (lead.tracking?.utm_source) lines.push(`Source: ${oneLine(lead.tracking.utm_source, 80)}`);
  lines.push(`Lead ID: ${lead.id}`);

  return truncate(lines.join('\n'), TELEGRAM_LIMIT);
}

// The Telegram node always sets a parse mode (Markdown when none is chosen), so plain
// text goes out as HTML with every special character escaped: no tag, no formatting.
export function notificationHtml(lead, result) {
  return escapeHtml(notificationText(lead, result));
}
