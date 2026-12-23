import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLead } from '../../src/lead.js';

const valid = (lead = {}, body = {}) =>
  JSON.stringify({
    event: 'lead.created',
    version: 1,
    delivery_id: '7b0c1c52-6c1f-4f0e-9d53-0d2f5f1f8a11',
    lead: {
      id: 'C56A4180-65AA-42EC-A945-5FD21DEC0538',
      form_id: 'contact',
      created_at: '2026-12-23T18:04:05Z',
      name: 'Олена Коваль',
      email: 'olena@example.com',
      phone: null,
      message: 'Потрібен сайт',
      locale: 'uk',
      page_url: 'https://example.com/contact',
      tracking: { utm_source: 'google' },
      ...lead,
    },
    ...body,
  });

test('accepts the contract and lowercases the ids', () => {
  const { lead, error } = parseLead(valid());
  assert.equal(error, undefined);
  assert.equal(lead.id, 'c56a4180-65aa-42ec-a945-5fd21dec0538');
  assert.equal(lead.name, 'Олена Коваль');
  assert.deepEqual(lead.tracking, { utm_source: 'google' });
});

test('accepts nulls where the contract allows them, and unknown extra fields', () => {
  const { lead } = parseLead(valid({ email: null, message: null, page_url: null, tracking: {}, extra: 1 }));
  assert.equal(lead.email, null);
  assert.equal(lead.message, null);
  assert.equal('extra' in lead, false);
});

test('names the first broken field', () => {
  const cases = [
    ['not json', /JSON/],
    ['[]', /object/],
    ['null', /object/],
    [valid({}, { event: 'lead.updated' }), /event/],
    [valid({}, { version: 2 }), /version/],
    [valid({}, { delivery_id: 'x' }), /delivery_id/],
    [valid({}, { lead: null }), /lead must/],
    [valid({ id: '1; DROP TABLE leads' }), /lead\.id/],
    [valid({ created_at: 'yesterday' }), /created_at/],
    [valid({ created_at: '2026-13-45T99:99:99Z' }), /created_at/],
    [valid({ created_at: '2026-02-30T00:00:00Z' }), /created_at/],
    [valid({ created_at: '0000-01-01T00:00:00Z' }), /created_at/],
    [valid({ name: null }), /name/],
    [valid({ email: 5 }), /email/],
    [valid({ message: undefined }), /message/],
    [valid({ tracking: [] }), /tracking/],
    [valid({ tracking: { utm_source: 1 } }), /tracking/],
  ];
  for (const [body, pattern] of cases) assert.match(parseLead(body).error ?? '', pattern, body);
});

test('removes characters Postgres cannot store', () => {
  const { lead } = parseLead(valid({ message: 'a\u0000b\ud800c', tracking: { utm_source: '\u0000x' } }));
  assert.equal(lead.message, 'ab\ufffdc');
  assert.equal(lead.tracking.utm_source, 'x');
});
