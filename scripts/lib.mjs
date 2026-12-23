import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function commandLine(options = {}) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'env-file': { type: 'string', default: path.join(root, '.env') },
      project: { type: 'string', default: 'n8n-lead-triage' },
      ...options,
    },
  });
  // It becomes a folder name.
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(values.project)) fail('--project takes lowercase letters, digits, "-" and "_".');
  return { ...values, envFile: path.resolve(values['env-file']), positionals };
}

export const loadEnv = (file) => parseEnv(readFileSync(file, 'utf8'));

export function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

export const sqlString = (value) => `'${String(value).replaceAll("'", "''")}'`;

export function psql(stack, database, sql) {
  const { file, args, env } = stack.psqlCommand(database);
  const result = spawnSync(file, [...args, '-v', 'ON_ERROR_STOP=1', '-qtA'], { input: sql, env, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`);
  return result.stdout.replaceAll('\r', '').trim();
}

export function signedHeaders(secret, body, deliveryId) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Leadwire-Timestamp': String(timestamp),
    'X-Leadwire-Signature': `v1=${signature}`,
    'Idempotency-Key': deliveryId,
  };
}
