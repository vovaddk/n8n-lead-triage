// Brings the whole stack up from a clean checkout. Safe to run again after editing
// .env, src/ or the workflows: every step replaces what it finds.
//   npm run setup    real Claude and Telegram
//   npm run demo     the same workflows against local stand-ins, no keys needed
// setup:local and demo:local do the same without Docker. The choice is kept in .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { commandLine, fail, loadEnv, psql, root, sqlString } from './lib.mjs';
import { stackFor } from './stack.mjs';

const { demo, local, project, envFile } = commandLine({
  demo: { type: 'boolean', default: false },
  local: { type: 'boolean', default: false },
});
const step = (text) => console.log(`- ${text}`);

if (!existsSync(envFile)) {
  const example = readFileSync(path.join(root, '.env.example'), 'utf8');
  // n8n asks for a password with a capital letter and a digit; the prefix guarantees both.
  writeFileSync(envFile, example.replace(/=generate$/gm, () => `=K1${randomBytes(24).toString('hex')}`), { mode: 0o600 });
  step(`Created ${path.relative(process.cwd(), envFile) || envFile} with generated passwords`);
}

if (local) {
  const text = readFileSync(envFile, 'utf8');
  writeFileSync(envFile, /^RUN_WITH=/m.test(text) ? text.replace(/^RUN_WITH=.*$/m, 'RUN_WITH=local') : `${text}\nRUN_WITH=local\n`);
}

const env = loadEnv(envFile);
if (demo) {
  env.ANTHROPIC_API_KEY = 'demo-key';
  env.TELEGRAM_BOT_TOKEN = '1000000000:demo-token';
  env.TELEGRAM_CHAT_ID = '1000';
}
const missing = ['ANTHROPIC_API_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'].filter((key) => !env[key]);
if (missing.length > 0) {
  fail(`Fill in ${missing.join(', ')} in ${envFile} and run the same command again.\nTo look around without any keys, run "npm run demo${local ? ':local' : ''}".`);
}

const stack = stackFor({ project, envFile, demo });
const claudeUrl = demo ? `${stack.mocksUrl}/v1/messages` : 'https://api.anthropic.com/v1/messages';
const telegramUrl = demo ? stack.mocksUrl : 'https://api.telegram.org';
const intakeUrl = `http://localhost:${env.GATE_PORT || 5680}/webhook/lead-intake`;
const editorUrl = `http://localhost:${env.N8N_PORT || 5679}`;

const credentials = [
  {
    id: 'leadTriagePostgres',
    name: 'Lead database',
    type: 'postgres',
    data: { ...stack.database, database: 'lead_triage', user: 'lead_triage', password: env.LEADS_DB_PASSWORD, ssl: 'disable' },
  },
  { id: 'leadTriageWebhook', name: 'Leadwire webhook secret', type: 'crypto', data: { hmacSecret: env.LEADWIRE_WEBHOOK_SECRET } },
  {
    id: 'leadTriageClaude',
    name: 'Claude API key',
    type: 'httpHeaderAuth',
    // The key can only be sent to this host, whatever URL a workflow is given.
    data: {
      name: 'x-api-key',
      value: env.ANTHROPIC_API_KEY,
      allowedHttpRequestDomains: 'domains',
      allowedDomains: new URL(claudeUrl).hostname,
    },
  },
  { id: 'leadTriageTelegram', name: 'Telegram bot', type: 'telegramApi', data: { accessToken: env.TELEGRAM_BOT_TOKEN, baseUrl: telegramUrl } },
];
const workflows = ['triage.json', 'intake.json', 'sweeper.json'].map((file) =>
  JSON.parse(readFileSync(path.join(root, 'workflows', file), 'utf8')),
);

function n8nImport(kind, items) {
  const output = stack.importItems(kind, items);
  // The command logs a failure but still exits with 0.
  if (!output.includes(`Successfully imported ${items.length} `)) fail(`n8n import:${kind} failed:\n${output}`);
}

async function createOwner() {
  const settings = await (await fetch(`${editorUrl}/rest/settings`)).json();
  if (!settings.data?.userManagement?.showSetupOnFirstLoad) return;
  const response = await fetch(`${editorUrl}/rest/owner/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: env.N8N_OWNER_EMAIL, firstName: 'Lead', lastName: 'Triage', password: env.N8N_OWNER_PASSWORD }),
  });
  if (!response.ok) fail(`n8n did not create the owner account (HTTP ${response.status}): ${await response.text()}`);
}

// An unsigned request must be turned away by the workflow itself: that proves the
// webhook is registered and that Code nodes run.
async function waitForWebhook() {
  const deadline = Date.now() + 90_000;
  let last = 'no answer';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(intakeUrl, { method: 'POST', signal: AbortSignal.timeout(15_000) });
      if (response.status === 401) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`The webhook did not come up in time (${last}). Logs: ${stack.logs}`);
}

step('Starting Postgres');
await stack.startPostgres();

step('Preparing the lead database');
const password = sqlString(env.LEADS_DB_PASSWORD);
psql(
  stack,
  'n8n',
  `SELECT 'CREATE ROLE lead_triage' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'lead_triage') \\gexec
ALTER ROLE lead_triage LOGIN PASSWORD ${password};
SELECT 'CREATE DATABASE lead_triage OWNER lead_triage' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'lead_triage') \\gexec
`,
);
const settings = {
  claude_url: claudeUrl,
  claude_model: env.CLAUDE_MODEL || 'claude-opus-5-6',
  claude_effort: env.CLAUDE_EFFORT || 'medium',
  summary_language: env.SUMMARY_LANGUAGE || 'English',
  telegram_chat_id: env.TELEGRAM_CHAT_ID,
  max_attempts: Number.parseInt(env.MAX_ATTEMPTS || '20', 10),
};
const columns = Object.keys(settings);
psql(
  stack,
  'lead_triage',
  `SET ROLE lead_triage;
${readFileSync(path.join(root, 'db', 'schema.sql'), 'utf8')}
INSERT INTO settings (${columns.join(', ')}) VALUES (${Object.values(settings).map(sqlString).join(', ')})
ON CONFLICT (only_row) DO UPDATE SET ${columns.map((column) => `${column} = excluded.${column}`).join(', ')};`,
);

step('Starting n8n (the first start takes a minute)');
await stack.startN8n();
await createOwner();

step('Importing credentials and workflows');
n8nImport('credentials', credentials);
n8nImport('workflow', workflows);

step('Publishing the workflows');
stack.publish(workflows.map(({ id }) => id));
await waitForWebhook();

console.log(`
Ready.
  Editor     ${editorUrl}  (${env.N8N_OWNER_EMAIL}, password: N8N_OWNER_PASSWORD in ${path.basename(envFile)})
  Webhook    ${intakeUrl}  (secret: LEADWIRE_WEBHOOK_SECRET in ${path.basename(envFile)})
  Try it     npm run send${demo ? `\n  Telegram   http://localhost:${env.MOCK_PORT || 5690}  (stand-in: shows what the bot would send)` : ''}`);
