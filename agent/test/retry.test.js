import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, isRetryable } from '../src/retry.js';

const fast = { sleepFn: async () => {}, random: () => 1 };

test('retries transient errors then succeeds', async () => {
  let n = 0;
  const delays = [];
  const r = await withRetry(async () => { if (++n < 3) throw new Error('fetch failed: ECONNRESET'); return 'ok'; },
    { ...fast, baseMs: 100, onRetry: (i) => delays.push(i.delayMs) });
  assert.equal(r, 'ok');
  assert.equal(n, 3);
  assert.deepEqual(delays, [100, 200]); // exponential backoff
});

test('never retries a revert', async () => {
  let n = 0;
  await assert.rejects(withRetry(async () => { n++; throw new Error('execution reverted: CopFailed'); }, fast));
  assert.equal(n, 1);
});

test('gives up after the retry budget', async () => {
  let n = 0;
  await assert.rejects(withRetry(async () => { n++; throw new Error('request timed out'); }, { ...fast, retries: 2 }));
  assert.equal(n, 3);
});

test('caps the delay', async () => {
  const delays = [];
  let n = 0;
  await withRetry(async () => { if (++n < 6) throw new Error('HTTP request failed 503'); return 1; },
    { ...fast, retries: 6, baseMs: 1000, maxMs: 3000, onRetry: (i) => delays.push(i.delayMs) });
  assert.ok(delays.every((d) => d <= 3000));
});

test('classification looks through error causes', () => {
  assert.equal(isRetryable({ message: 'outer', cause: { message: 'socket hang up' } }), true);
  assert.equal(isRetryable({ message: 'insufficient funds for gas' }), false);
  assert.equal(isRetryable({ message: 'something odd' }), false);
});
