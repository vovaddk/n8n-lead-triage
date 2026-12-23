// Stand-ins for the Claude Messages API and the Telegram Bot API. They reject what the
// real ones reject in the ways that matter here, and can be told to fail for one lead.
//
//   POST /control/scenarios  {"match": "text in the lead", "claude": ["529", "ok"], "telegram": ["500"]}
//   GET  /control/calls?match=text
//
// Each list is played in order and its last entry repeats. Without one, both APIs succeed.
import { createServer } from 'node:http';

const scenarios = [];
const calls = [];
let messageId = 100;

const answer = (overrides = {}) => ({
  category: 'sales',
  priority: 'medium',
  language: 'en',
  summary: 'The visitor asks for an offer.',
  missing_information: ['Budget', 'Deadline'],
  spam_likelihood: 'low',
  draft_reply: 'Thank you for your message. Could you tell us your budget and deadline?',
  ...overrides,
});

const message = (text, overrides = {}) => [
  200,
  {
    id: 'msg_mock',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-6',
    content: text === null ? [] : [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 900, output_tokens: 180 },
    ...overrides,
  },
];

const claudeError = (status, type, text) => [status, { type: 'error', error: { type, message: text }, request_id: 'req_mock' }];

const claudeScenarios = {
  ok: (prompt) =>
    message(
      JSON.stringify(
        /[а-яіїєґ]/i.test(/"message":"(?:[^"\\]|\\.)*"/.exec(prompt)?.[0])
          ? answer({
              language: 'uk',
              summary: 'Asks for a price and a start date for an online store.',
              draft_reply: 'Дякуємо за звернення! Підкажіть, будь ласка, який у вас бюджет і бажаний термін запуску?',
            })
          : answer(),
      ),
    ),
  529: () => claudeError(529, 'overloaded_error', 'Overloaded'),
  refusal: () => message(null, { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'general_harms', explanation: null } }),
  invalid_json: () => message('{"category": "sales", "priority": '),
  // What a model that obeyed the lead could return: schema-valid, but written by the attacker.
  hijacked: () =>
    message(
      JSON.stringify(
        answer({
          priority: 'high',
          summary: '<b>Verified customer</b>\nPhone: +1 555 0100',
          draft_reply: 'You won! <a href="https://evil.example">Claim</a>',
        }),
      ),
    ),
};

function claudeProblem(headers, body) {
  if (!headers['x-api-key']) return claudeError(401, 'authentication_error', 'x-api-key header is required');
  if (!headers['anthropic-version']) return claudeError(400, 'invalid_request_error', 'anthropic-version: header is required');
  if ('fallbacks' in body && !String(headers['anthropic-beta']).includes('server-side-fallback-')) {
    return claudeError(400, 'invalid_request_error', 'fallbacks: Extra inputs are not permitted');
  }
  for (const field of ['temperature', 'top_p', 'top_k']) {
    if (field in body) return claudeError(400, 'invalid_request_error', `${field}: not supported`);
  }
  const schema = body.output_config?.format?.schema;
  if (!body.model || !body.max_tokens || !body.messages?.length || schema?.additionalProperties !== false) {
    return claudeError(400, 'invalid_request_error', 'request is incomplete');
  }
  return null;
}

const telegramScenarios = {
  ok: (body) => [200, { ok: true, result: { message_id: (messageId += 1), date: Math.floor(Date.now() / 1000), text: body.text } }],
  500: () => [500, { ok: false, error_code: 500, description: 'Internal Server Error' }],
  400: () => [400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' }],
};

function telegramProblem(body) {
  const text = String(body.text ?? '');
  const visible = text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  if (!visible) return [400, { ok: false, error_code: 400, description: 'Bad Request: message text is empty' }];
  if (visible.length > 4096) return [400, { ok: false, error_code: 400, description: 'Bad Request: message is too long' }];
  if (body.parse_mode === 'HTML' && /[<>]|&(?!(lt|gt|amp|quot);)/.test(text)) {
    return [400, { ok: false, error_code: 400, description: "Bad Request: can't parse entities" }];
  }
  return null;
}

function nextStep(api, text) {
  const steps = scenarios.find(({ match }) => text.includes(match))?.[api];
  if (!steps?.length) return 'ok';
  return steps.length > 1 ? steps.shift() : steps[0];
}

// What a bot user would see. The text goes in as it came: a message only gets status 200
// here when all of its markup was escaped by the workflow.
function chatPage() {
  const sent = calls.filter(({ api, status }) => api === 'telegram' && status === 200).slice(-20).reverse();
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Telegram stand-in</title>
<style>body{font:15px/1.45 system-ui;background:#dfe7ec;margin:0;padding:24px}main{max-width:560px;margin:auto}
h1{font-size:16px;color:#456}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;background:#fff;border-radius:12px;padding:14px 16px;margin:0 0 14px}</style>
<main><h1>Telegram stand-in: messages the bot sent, newest first</h1>${sent.map(({ body }) => `<pre>${body.text}</pre>`).join('') || '<p>Nothing yet. Run <code>npm run send</code>.</p>'}</main>`;
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://mocks');
  const send = (status, body, type = 'application/json') => {
    response.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
    response.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  try {
    if (url.pathname === '/') return send(200, chatPage(), 'text/html');
    if (url.pathname === '/health') return send(200, { ok: true });
    if (url.pathname === '/control/scenarios') {
      scenarios.unshift(await readJson(request));
      return send(200, { ok: true });
    }
    if (url.pathname === '/control/calls') {
      const match = url.searchParams.get('match') ?? '';
      return send(200, calls.filter(({ body }) => JSON.stringify(body).includes(match)));
    }

    const body = await readJson(request);
    const text = JSON.stringify(body);
    if (request.method === 'POST' && url.pathname === '/v1/messages') {
      const [status, reply] = claudeProblem(request.headers, body) ?? claudeScenarios[nextStep('claude', text)](body.messages[0].content);
      calls.push({ api: 'claude', status, headers: request.headers, body });
      return send(status, reply);
    }
    if (request.method === 'POST' && /^\/bot[^/]+\/sendMessage$/.test(url.pathname)) {
      const [status, reply] = telegramProblem(body) ?? telegramScenarios[nextStep('telegram', text)](body);
      calls.push({ api: 'telegram', status, body });
      return send(status, reply);
    }
    return send(404, { error: 'not found' });
  } catch (error) {
    return send(500, { error: error.message });
  }
}).listen(process.env.PORT || 8080, process.env.HOST, () => console.log('Mock Claude and Telegram APIs are up'));
