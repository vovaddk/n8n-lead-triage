// Sends one signed lead, the way the leadwire plugin does.
//   npm run send
//   npm run send -- "Text of the message"
import { randomUUID } from 'node:crypto';
import { commandLine, loadEnv, signedHeaders } from './lib.mjs';

const { envFile, positionals } = commandLine();
const env = loadEnv(envFile);
const deliveryId = randomUUID();
const body = JSON.stringify({
  event: 'lead.created',
  version: 1,
  delivery_id: deliveryId,
  lead: {
    id: randomUUID(),
    form_id: 'contact',
    created_at: `${new Date().toISOString().slice(0, 19)}Z`,
    name: 'Олена Коваль',
    email: 'olena.koval@example.com',
    phone: null,
    message: positionals[0] ?? 'Добрий день! Потрібен інтернет-магазин на WooCommerce, близько 300 товарів. Скільки це коштує і коли можна почати?',
    locale: 'uk',
    page_url: 'https://example.com/contact',
    tracking: { utm_source: 'google' },
  },
});

const response = await fetch(`http://localhost:${env.GATE_PORT || 5680}/webhook/lead-intake`, {
  method: 'POST',
  headers: signedHeaders(env.LEADWIRE_WEBHOOK_SECRET, body, deliveryId),
  body,
});
console.log(`HTTP ${response.status} ${await response.text()}`);
process.exitCode = response.ok ? 0 : 1;
