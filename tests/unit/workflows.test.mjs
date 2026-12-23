import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { N8N_SETTINGS, N8N_VERSION } from '../../scripts/stack.mjs';

const dir = new URL('../../workflows/', import.meta.url);
const workflows = readdirSync(dir).map((file) => ({ file, ...JSON.parse(readFileSync(new URL(file, dir), 'utf8')) }));
const nodes = workflows.flatMap((workflow) => workflow.nodes.map((node) => ({ ...node, file: workflow.file })));

test('connections only name nodes that exist', () => {
  for (const { file, nodes: own, connections } of workflows) {
    const names = new Set(own.map((node) => node.name));
    assert.equal(names.size, own.length, `${file}: duplicate node name`);
    for (const [from, { main }] of Object.entries(connections)) {
      assert.ok(names.has(from), `${file}: ${from}`);
      for (const { node } of main.flat()) assert.ok(names.has(node), `${file}: ${node}`);
    }
  }
});

test('workflow files carry no secrets, no environment access and no pinned data', () => {
  for (const { file, pinData } of workflows) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.equal(/sk-ant-|\d{8,}:[\w-]{30,}|\$env|process\.env/.test(text), false, file);
    assert.deepEqual(pinData, {}, file);
  }
});

test('queries take values as parameters, never through expressions', () => {
  const queries = nodes.filter((node) => node.type === 'n8n-nodes-base.postgres');
  assert.ok(queries.length >= 7);
  for (const { file, name, parameters } of queries) assert.equal(parameters.query.includes('{{'), false, `${file}: ${name}`);
});

test('success needs proof: a node that failed never leads to a duplicate or a delivered lead', () => {
  const next = (file, name, output) => workflows.find((workflow) => workflow.file === file).connections[name].main[output].map(({ node }) => node);
  assert.deepEqual(next('intake.json', 'Known lead?', 0), ['Respond 200 duplicate']);
  assert.deepEqual(next('intake.json', 'Known lead?', 1), ['Respond 503 not stored']);
  assert.deepEqual(next('triage.json', 'Delivered?', 0), ['Mark notified']);
  assert.deepEqual(next('triage.json', 'Delivered?', 1), ['Schedule retry']);
  // An error output is no such proof: n8n sends errors thrown by a node to its first output.
  for (const { name, onError } of nodes) assert.notEqual(onError, 'continueErrorOutput', name);
});

test('a triage run is stopped before its lease ends', () => {
  const triage = workflows.find((workflow) => workflow.file === 'triage.json');
  const claim = triage.nodes.find((node) => node.name === 'Claim lead').parameters.query;
  const leaseSeconds = Number(/interval '(\d+) minutes'/.exec(claim)[1]) * 60;
  assert.ok(triage.settings.executionTimeout < leaseSeconds);

  // n8n looks at the limit between nodes only, so the slowest calls have to fit in as well.
  const claude = triage.nodes.find((node) => node.name === 'Ask Claude');
  const claudeSeconds = (claude.parameters.options.timeout + claude.waitBetweenTries) / 1000 * claude.maxTries;
  // The Telegram node has no timeout option and gets the 300 seconds n8n gives every request.
  assert.equal(triage.nodes.find((node) => node.name === 'Send to Telegram').retryOnFail, undefined);
  assert.ok(claudeSeconds + 300 + 60 < triage.settings.executionTimeout);
});

test('both ways to run n8n use one version and the same settings', () => {
  const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const compose = read('docker-compose.yml');
  const versions = [...`${compose}${read('docker-compose.mock.yml')}`.matchAll(/image: n8nio\/\S+:(\S+)/g)].map(([, version]) => version);
  assert.equal(versions.length, 4);
  for (const version of versions) assert.equal(version, N8N_VERSION);
  for (const [key, value] of Object.entries(N8N_SETTINGS)) assert.ok(compose.includes(`${key}: "${value}"`), key);
});
