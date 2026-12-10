// Opt-in: AEVUM_FORK=1 runs the whole scripted demo on an anvil fork of Aevum Testnet with the real tUSD8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAnvil, tmp } from './helpers.js';
import { runDemo } from '../src/demo.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('scripted demo on an Aevum fork with real tUSD8', { skip: !process.env.AEVUM_FORK, timeout: 300_000 }, async () => {
  const anvil = await startAnvil(['--fork-url', 'https://rpc-test.qday.info', '--retries', '20', '--fork-retry-backoff', '2000']);
  try {
    const r = await runDemo({ rpcUrl: anvil.url, chainId: 44005, fork: true, repoRoot, secretsDir: tmp('ps-fork-'), outDir: tmp('ps-fork-out-'), print: () => {} });
    assert.equal(r.contracts.token.toLowerCase(), '0x456569838f1d43009a91eba4263147afd7233483');
    assert.equal(r.identity.registration.payeesure.released, 2);
    assert.ok(r.steps.some((s) => s.refused === 'PayeeNotAllowed'));
  } finally {
    anvil.stop();
  }
});
