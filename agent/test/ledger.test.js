import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from '../src/ledger.js';

const file = () => join(mkdtempSync(join(tmpdir(), 'ledger-')), 'l.json');

test('persists and reloads entries atomically', () => {
  const p = file();
  const l = new Ledger(p, '44005:0xAbc');
  l.set(3, { state: 'pending', txHash: '0xabc' });
  l.set(3, { state: 'paid' });
  const again = new Ledger(p, '44005:0xabc'); // scope is case-insensitive
  assert.equal(again.get(3).state, 'paid');
  assert.equal(again.get(3).txHash, '0xabc');
  assert.ok(again.isFinal(3));
  assert.ok(!again.isFinal(4));
  assert.ok(JSON.parse(readFileSync(p, 'utf8')).scopes['44005:0xabc']['3']);
});

test('a different escrow (redeploy) does not inherit entries', () => {
  const p = file();
  new Ledger(p, '44005:0xold').set(3, { state: 'paid' });
  const fresh = new Ledger(p, '44005:0xnew');
  assert.equal(fresh.get(3), undefined);
  assert.ok(!fresh.isFinal(3));
  assert.ok(new Ledger(p, '44005:0xold').isFinal(3), 'old scope kept');
});
