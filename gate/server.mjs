// The address the website talks to. It forwards leads to n8n and passes an answer on only
// when the intake workflow itself gave it, which the workflow shows with a header.
//
// n8n cannot be exposed directly without losing leads: while it starts it answers 200
// "starting up" or 404 to a webhook, and the sender takes both as final. Here everything
// that is not a real answer becomes a 503, which the sender retries.
import { createServer } from 'node:http';

const PATH = '/webhook/lead-intake';
const N8N_URL = process.env.N8N_URL ?? 'http://n8n:5678';
const MAX_BYTES = 1024 * 1024;
// The sender waits 10 seconds, so a later answer reaches nobody.
const TIMEOUT_MS = 9_000;
const FORWARDED = ['content-type', 'x-leadwire-timestamp', 'x-leadwire-signature', 'idempotency-key'];

const reply = (response, status, body, headers = {}) => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  response.end(body);
};
const unavailable = (response) =>
  reply(response, 503, '{"error":"lead was not stored, please retry"}', { 'Retry-After': '30' });

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    // The rest is still read, so that the sender gets the answer and not a reset connection.
    if (size <= MAX_BYTES) chunks.push(chunk);
  }
  return size <= MAX_BYTES ? Buffer.concat(chunks) : null;
}

createServer(async (request, response) => {
  try {
    if (request.url === '/health') return reply(response, 200, '{"status":"ok"}');
    if (request.url !== PATH) return reply(response, 404, '{"error":"not found"}');
    if (request.method !== 'POST') return reply(response, 405, '{"error":"use POST"}', { Allow: 'POST' });

    const body = await readBody(request);
    if (!body) return reply(response, 413, '{"error":"body is too large"}');
    const headers = Object.fromEntries(FORWARDED.filter((name) => name in request.headers).map((name) => [name, request.headers[name]]));
    const answer = await fetch(`${N8N_URL}${PATH}`, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await answer.text();
    // 422 is n8n's own answer to a body that is not JSON. Sending it again would not help.
    const fromWorkflow = answer.headers.has('x-lead-intake');
    if ((fromWorkflow && answer.status !== 503) || answer.status === 422) return reply(response, answer.status, text);
    console.error(`${fromWorkflow ? 'The intake workflow' : 'n8n itself'} answered ${answer.status}`);
  } catch (error) {
    console.error(`n8n did not answer: ${error.cause?.code ?? error.name}`);
  }
  if (!response.headersSent) unavailable(response);
}).listen(process.env.PORT || 8080, process.env.HOST, () => console.log(`Forwarding ${PATH} to ${N8N_URL}`));
