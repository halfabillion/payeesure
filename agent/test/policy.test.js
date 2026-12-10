import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, formatUsd8 } from '../src/policy.js';

const now = 1_000n;
const inv = (o = {}) => ({ payeeId: 1n, amount: 40_000_000n, expiresAt: 2_000n, status: 1, ...o });
const ses = (o = {}) => ({ owner: '0x1', payeeId: 1n, budget: 100_000_000n, spent: 0n, perPaymentMax: 60_000_000n, expiresAt: 5_000n, revoked: false, ...o });
const book = { payeeId: 1, name: 'Acme Ltd' };

test('pays only on exact match within limits', () => {
  assert.deepEqual(decide({ invoice: inv(), session: ses(), bookEntry: book, cop: 1, now }), { pay: true, reason: 'exact-match-within-limits' });
});

test('refusal reasons', () => {
  const cases = [
    [{ invoice: inv({ status: 2 }) }, 'invoice-paid'],
    [{ invoice: inv({ expiresAt: 999n }) }, 'invoice-expired'],
    [{ session: ses({ revoked: true }) }, 'session-revoked'],
    [{ session: ses({ expiresAt: 1_000n }) }, 'session-expired'],
    [{ bookEntry: undefined }, 'payee-not-in-approved-book'],
    [{ invoice: inv({ payeeId: 2n }) }, 'payee-not-allowed-by-session'],
    [{ cop: 2 }, 'cop-closematch'],
    [{ cop: 3 }, 'cop-nomatch'],
    [{ cop: 4 }, 'cop-addressmismatch'],
    [{ invoice: inv({ amount: 70_000_000n }) }, 'over-per-payment-cap'],
    [{ session: ses({ spent: 70_000_000n }) }, 'over-session-budget'],
    [{ bookEntry: { ...book, maxAmount: '10000000' } }, 'over-book-limit'],
  ];
  for (const [patch, reason] of cases) {
    const d = decide({ invoice: inv(), session: ses(), bookEntry: book, cop: 1, now, ...patch });
    assert.equal(d.pay, false, reason);
    assert.equal(d.reason, reason);
  }
});

test('session with payeeId 0 allows any book payee', () => {
  const d = decide({ invoice: inv({ payeeId: 7n }), session: ses({ payeeId: 0n }), bookEntry: { payeeId: 7, name: 'X Co' }, cop: 1, now });
  assert.equal(d.pay, true);
});

test('formatUsd8 handles 6 decimals', () => {
  assert.equal(formatUsd8(50_000_000n), '50');
  assert.equal(formatUsd8(1_500_000n), '1.5');
  assert.equal(formatUsd8(1n), '0.000001');
  assert.equal(formatUsd8(0n), '0');
});
