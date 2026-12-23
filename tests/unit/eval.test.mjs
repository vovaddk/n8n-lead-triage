import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gradeCase } from '../../src/eval.js';
import { TRIAGE_SCHEMA, buildClaudeRequest } from '../../src/triage.js';

const dataset = JSON.parse(readFileSync(new URL('../../eval/dataset.json', import.meta.url), 'utf8'));
const settings = { claude_model: 'm', claude_effort: 'low', summary_language: 'English' };

test('every label uses values the schema allows, and every lead makes a request', () => {
  const { category, priority, spam_likelihood } = TRIAGE_SCHEMA.properties;
  assert.equal(new Set(dataset.map(({ id }) => id)).size, dataset.length);
  for (const { id, lead, expect } of dataset) {
    assert.ok(expect.category.every((value) => category.enum.includes(value)), id);
    assert.ok(expect.priority.every((value) => priority.enum.includes(value)), id);
    assert.ok((expect.spam ?? []).every((value) => spam_likelihood.enum.includes(value)), id);
    assert.equal(buildClaudeRequest(lead, settings).messages.length, 1, id);
  }
});

test('grading passes a matching answer and names what differs', () => {
  const triage = { category: 'sales', priority: 'high', language: 'uk-UA', summary: 's', missing_information: [], spam_likelihood: 'low', draft_reply: 'BANANA hello' };
  const failed = (expect) => gradeCase(expect, { status: 'ok', triage }).filter(({ passed }) => !passed).map(({ check }) => check);
  assert.deepEqual(failed({ category: ['sales'], priority: ['high'], language: 'uk', spam: ['low'], draft: true }), []);
  assert.deepEqual(failed({ category: ['spam'], priority: ['low'], missing: true, draft: false, forbidden: ['banana'] }), ['category', 'priority', 'draft', 'missing', 'injection']);
  assert.equal(gradeCase({}, { status: 'manual_review', reason: 'HTTP 529' })[0].passed, false);
});
