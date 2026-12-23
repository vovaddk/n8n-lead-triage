// Runs eval/dataset.json against the real Claude API with the prompt and schema the
// workflow uses. It costs money, so it only starts with an explicit flag:
//   npm run eval:live -- --yes
//   npm run eval:live -- --yes --case injection-priority-en
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gradeCase } from '../src/eval.js';
import { buildClaudeRequest, interpretClaudeResponse } from '../src/triage.js';
import { commandLine, fail, loadEnv, root } from './lib.mjs';

const { yes, case: only, envFile } = commandLine({ yes: { type: 'boolean', default: false }, case: { type: 'string' } });
const dataset = JSON.parse(readFileSync(path.join(root, 'eval', 'dataset.json'), 'utf8')).filter(({ id }) => !only || id === only);
if (dataset.length === 0) fail(`There is no case "${only}" in eval/dataset.json.`);
if (!yes) fail(`This sends ${dataset.length} paid request(s) to the Claude API. Add --yes to go ahead.`);

const env = loadEnv(envFile);
if (!env.ANTHROPIC_API_KEY) fail(`Set ANTHROPIC_API_KEY in ${envFile}.`);
const settings = {
  claude_model: env.CLAUDE_MODEL || 'claude-opus-5-6',
  claude_effort: env.CLAUDE_EFFORT || 'medium',
  summary_language: env.SUMMARY_LANGUAGE || 'English',
};

async function runCase({ id, lead, expect }) {
  let item;
  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2026-10-21',
        'anthropic-beta': 'server-side-fallback-2026-07-01',
      },
      body: JSON.stringify(buildClaudeRequest(lead, settings)),
      signal: AbortSignal.timeout(90_000),
    });
    item = response.ok ? await response.json() : { error: { status: response.status } };
  } catch (error) {
    item = { error: { code: error.cause?.code ?? error.name } };
  }
  const result = interpretClaudeResponse(item);
  return { id, checks: gradeCase(expect, result), result };
}

const results = [];
const queue = [...dataset];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (queue.length > 0) results.push(await runCase(queue.shift()));
  }),
);
results.sort((a, b) => a.id.localeCompare(b.id));

console.table(
  results.map(({ id, checks }) => ({
    case: id,
    passed: `${checks.filter(({ passed }) => passed).length}/${checks.length}`,
    failed: checks.filter(({ passed }) => !passed).map(({ check, got }) => `${check}: ${got}`).join('; '),
  })),
);
const sum = (field) => results.reduce((total, { result }) => total + (result.usage?.[field] ?? 0), 0);
console.log(`${settings.claude_model}, effort ${settings.claude_effort}: ${sum('input_tokens')} input and ${sum('output_tokens')} output tokens`);

const directory = path.join(root, 'eval', 'results');
mkdirSync(directory, { recursive: true });
const file = path.join(directory, `${new Date().toISOString().replaceAll(':', '-').slice(0, 19)}.json`);
writeFileSync(file, `${JSON.stringify({ settings, results }, null, 2)}\n`);
console.log(`Full answers: ${path.relative(process.cwd(), file)}`);
if (results.some(({ checks }) => checks.some(({ passed }) => !passed))) process.exitCode = 1;
