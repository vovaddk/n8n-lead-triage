import { sameSignature } from '../signature.js';
import { parseLead } from '../lead.js';

const { problem, signature, expected, rawBody } = $input.first().json;

if (problem) return [{ json: { ok: false, status: 401, error: problem } }];
if (!sameSignature(signature, expected)) {
  return [{ json: { ok: false, status: 401, error: 'signature does not match' } }];
}
const { lead, error } = parseLead(rawBody);
if (error) return [{ json: { ok: false, status: 400, error } }];
return [{ json: { ok: true, lead } }];
