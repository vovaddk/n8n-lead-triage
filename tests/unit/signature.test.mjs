import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { readSignedRequest, sameSignature } from '../../src/signature.js';

const NOW = 1_800_000_000_000;
const TS = String(NOW / 1000);
const HEX = 'a'.repeat(64);
const headers = (timestamp = TS, signature = `v1=${HEX}`) => ({
  'x-leadwire-timestamp': timestamp,
  'x-leadwire-signature': signature,
});

test('signs the timestamp, a dot and the raw body', () => {
  const request = readSignedRequest(headers(), '{"name":"Олена"}', NOW);
  assert.equal(request.problem, null);
  assert.equal(request.signedContent, `${TS}.{"name":"Олена"}`);
  assert.equal(request.signature, HEX);
});

test('accepts clocks that differ by up to five minutes in either direction', () => {
  for (const offset of [-300, 0, 300]) {
    assert.equal(readSignedRequest(headers(String(NOW / 1000 + offset)), '', NOW).problem, null);
  }
  for (const offset of [-301, 301]) {
    assert.match(readSignedRequest(headers(String(NOW / 1000 + offset)), '', NOW).problem, /window/);
  }
});

test('reports missing and malformed headers instead of throwing', () => {
  const bad = [
    {},
    headers(''),
    headers('1e9'),
    headers('-5'),
    headers(`${TS}, ${TS}`),
    headers(TS, HEX),
    headers(TS, `v2=${HEX}`),
    headers(TS, `v1=${HEX}0`),
    headers(TS, `v1=${'z'.repeat(64)}`),
    headers(TS, 'v1='),
  ];
  for (const item of bad) assert.match(readSignedRequest(item, '', NOW).problem, /malformed/, JSON.stringify(item));
});

test('compares signatures exactly', () => {
  const sign = (key) => createHmac('sha256', key).update('1.body').digest('hex');
  assert.equal(sameSignature(sign('k'), sign('k')), true);
  assert.equal(sameSignature(sign('k'), sign('other')), false);
  assert.equal(sameSignature(HEX, `${'a'.repeat(63)}b`), false);
  assert.equal(sameSignature(HEX, `b${'a'.repeat(63)}`), false);
});

test('never treats empty or missing signatures as equal', () => {
  assert.equal(sameSignature('', ''), false);
  assert.equal(sameSignature(undefined, undefined), false);
  assert.equal(sameSignature(HEX, undefined), false);
});
