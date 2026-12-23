export const WINDOW_SECONDS = 300;

// Splits the request into what the Crypto node signs and what the check needs later.
// Never throws: a missing or odd header becomes a `problem` and ends as a 401.
export function readSignedRequest(headers, rawBody, nowMs) {
  const timestamp = String(headers['x-leadwire-timestamp'] ?? '');
  const match = /^v1=([0-9a-f]{64})$/i.exec(String(headers['x-leadwire-signature'] ?? ''));

  let problem = null;
  if (!/^\d{1,12}$/.test(timestamp) || !match) {
    problem = 'missing or malformed signature headers';
  } else if (Math.abs(nowMs / 1000 - Number(timestamp)) > WINDOW_SECONDS) {
    problem = 'timestamp outside the allowed window';
  }

  return {
    problem,
    signature: match ? match[1].toLowerCase() : '',
    signedContent: `${timestamp}.${rawBody}`,
    rawBody,
  };
}

// Compares every character even after a mismatch, so timing does not reveal
// how much of a guessed signature was right.
export function sameSignature(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== 64 || b.length !== 64) return false;
  let difference = 0;
  for (let i = 0; i < 64; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
