import { notificationHtml } from '../notification.js';

const lead = $('Claim lead').first().json;
const stored = $input.first().json;
return [
  {
    json: {
      chat_id: lead.settings.telegram_chat_id,
      text: notificationHtml(lead, { triage: stored.triage, reason: stored.triage_reason }),
    },
  },
];
