// End-to-end on a local anvil chain: full scripted demo, agent idempotency, crash recovery, flaky RPC.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256, toHex } from 'viem';
import { startAnvil, startFlakyProxy, tmp } from './helpers.js';
import { runDemo } from '../src/demo.js';
import { createAgent } from '../src/agent.js';
import { Ledger } from '../src/ledger.js';
import { makeClients, loadAccount } from '../src/chain.js';
import { artifacts } from '../src/contracts.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const E = artifacts.PayeeSureEscrow.abi;
let anvil, report, secrets, clients;

before(async () => {
  anvil = await startAnvil();
  secrets = tmp('ps-secrets-');
  report = await runDemo({ rpcUrl: anvil.url, chainId: 31337, repoRoot, secretsDir: secrets, outDir: tmp('ps-out-'), print: () => {} });
  clients = makeClients({ rpcUrl: anvil.url, chainId: 31337 });
});
after(() => anvil?.stop());

const refused = (label) => report.steps.find((s) => s.label.includes(label))?.refused;

test('demo: CoP outcomes and refusals', () => {
  assert.equal(refused('lookalike'), 'NameTaken');
  assert.equal(refused('as "Acme Limited"'), 'CopFailed');
  assert.equal(refused('without acknowledging'), 'CloseMatchNotAcknowledged');
  assert.equal(report.steps.find((s) => s.label === 'CoP preview "Acme Limited"').cop, 'NoMatch');
  assert.equal(report.steps.find((s) => s.label === 'CoP preview "acme ltd"').cop, 'CloseMatch');
  assert.equal(report.steps.find((s) => s.label === 'CoP preview "Acme Ltd"').cop, 'Match');
  assert.ok(report.steps.find((s) => s.label.startsWith('no tUSD8 moved')).ok);
});

test('demo: agent pays only the in-policy invoice and the chain blocks the rest', () => {
  const [run1, run2] = report.agent.runs;
  const by = Object.fromEntries(run1.results.map((r) => [r.amount, r]));
  assert.equal(by['40'].action, 'paid');
  assert.equal(by['70'].reason, 'over-per-payment-cap');
  assert.equal(by['10'].reason, 'payee-not-in-approved-book');
  assert.ok(!run2.results.some((r) => r.action === 'paid'));
  assert.equal(refused('injected attacker invoice'), 'PayeeNotAllowed');
  assert.equal(refused('over-cap invoice'), 'OverPerPaymentCap');
  assert.equal(refused('after revocation'), 'SessionInactive');
});

test('demo: release, reputation, payout-redirect defence', () => {
  assert.equal(report.identity.registration.payeesure.released, 2);
  assert.equal(report.identity.registration.payeesure.recalled, 1);
  assert.equal(report.identity.registration.type, 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1');
  assert.match(report.identity.agentRegistry, /^eip155:31337:0x[0-9a-f]{40}$/);
  assert.equal(refused('immediate finalise'), 'ChangeNotReady');
  assert.equal(report.steps.find((s) => s.label.startsWith('CoP preview on INV-C')).cop, 'AddressMismatch');
  assert.equal(refused('after the redirect'), 'CopFailed');
});

test('demo re-run on the same contracts reuses the payee and restores a redirected payout', async () => {
  const { registry, escrow, identity } = report.contracts;
  // the first run ended with the payout redirected to the attacker and a restore pending
  const r2 = await runDemo({ rpcUrl: anvil.url, chainId: 31337, repoRoot, secretsDir: secrets, outDir: tmp('ps-out2-'), print: () => {},
    deployment: { registry, escrow, identity } });
  assert.ok(r2.steps.some((s) => s.label.includes('already registered')));
  assert.ok(r2.steps.some((s) => s.label === 'payout restored to merchant'));
  assert.equal(r2.agent.runs[0].results.find((x) => x.action === 'paid')?.amount, '40');
  assert.equal(r2.identity.registration.payeesure.released, 4);
  report = r2; // later tests continue from the latest state
});

async function freshSession(budget = 100_000_000n) {
  const { publicClient, wallet } = clients;
  const k = (r) => loadAccount(join(secrets, `demo-${r}.key`));
  const payer = wallet(k('payer'));
  const merchant = wallet(k('merchant'));
  const escrow = report.contracts.escrow;
  const payeeId = BigInt(report.payee.payeeId);
  const ts = (await publicClient.getBlock()).timestamp;
  const tx = async (wc, fn, args) => {
    const { request, result } = await publicClient.simulateContract({ account: wc.account, address: escrow, abi: E, functionName: fn, args });
    await publicClient.waitForTransactionReceipt({ hash: await wc.writeContract(request) });
    return result;
  };
  // the redirect section left a pending restore; payee payout is now the attacker's → restore first
  const R = artifacts.PayeeRegistry.abi;
  const reg = report.contracts.registry;
  const pending = await publicClient.readContract({ address: reg, abi: R, functionName: 'hasPendingPayoutChange', args: [payeeId] });
  if (pending) {
    await clients.testClient.increaseTime({ seconds: 601 });
    await clients.testClient.mine({ blocks: 1 });
    const { request } = await publicClient.simulateContract({ account: merchant.account, address: reg, abi: R, functionName: 'finalizePayoutChange', args: [payeeId] });
    await publicClient.waitForTransactionReceipt({ hash: await merchant.writeContract(request) });
  }
  const now2 = (await publicClient.getBlock()).timestamp;
  const sessionId = await tx(payer, 'grantSession', [k('agent').address, payeeId, budget, 60_000_000n, now2 + 3600n]);
  const inv = await tx(merchant, 'createInvoice', [payeeId, 5_000_000n, now2 + 86400n, keccak256(toHex(`T-${ts}`))]);
  return { sessionId, inv, agentAccount: k('agent'), escrow };
}

test('agent recovers from a crash after broadcasting (no double payment)', async () => {
  const { sessionId, inv, agentAccount, escrow } = await freshSession();
  const { publicClient, wallet } = clients;
  const aw = wallet(agentAccount);
  // simulate: the agent sent the tx, then crashed before recording the hash
  const ledger = new Ledger(null);
  ledger.set(inv, { state: 'submitting', expectedName: 'Acme Ltd' });
  const { request } = await publicClient.simulateContract({ account: agentAccount, address: escrow, abi: E, functionName: 'payAsAgent', args: [sessionId, inv, 'Acme Ltd'] });
  await publicClient.waitForTransactionReceipt({ hash: await aw.writeContract(request) });

  const agent = createAgent({ publicClient, walletClient: aw, escrow, sessionId, ledger, only: [inv], book: { payees: [{ payeeId: report.payee.payeeId, name: 'Acme Ltd' }] } });
  const r = await agent.runOnce();
  assert.equal(r.results.length, 0, 'reconciled invoice is not re-processed');
  assert.equal(ledger.get(inv).state, 'paid');
  const s = await publicClient.readContract({ address: escrow, abi: E, functionName: 'getSession', args: [sessionId] });
  assert.equal(s.spent, 5_000_000n, 'charged exactly once');
});

test('agent completes a payment through a flaky RPC (every 3rd request fails)', async () => {
  const { sessionId, inv, agentAccount, escrow } = await freshSession();
  const proxy = await startFlakyProxy(anvil.url, 3);
  try {
    const flaky = makeClients({ rpcUrl: proxy.url, chainId: 31337 });
    const events = [];
    const agent = createAgent({
      publicClient: flaky.publicClient, walletClient: flaky.wallet(agentAccount), escrow, sessionId, ledger: new Ledger(null),
      only: [inv], book: { payees: [{ payeeId: report.payee.payeeId, name: 'Acme Ltd' }] }, retry: { baseMs: 10, retries: 6 }, log: (e) => events.push(e),
    });
    const r = await agent.runOnce();
    assert.equal(r.results[0].action, 'paid');
    assert.ok(proxy.stats.failed > 0, 'proxy actually injected failures');
    const s = await clients.publicClient.readContract({ address: escrow, abi: E, functionName: 'getSession', args: [sessionId] });
    assert.equal(s.spent, 5_000_000n);
  } finally {
    proxy.stop();
  }
});
