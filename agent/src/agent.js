// PayeeSure AP agent: pays invoices only inside its on-chain session, only to payees in a
// human-approved book, only on an exact Confirmation of Payee match. Idempotent and retrying.
import { artifacts, revertInfo } from './contracts.js';
import { decide, COP, STATUS, formatUsd8 } from './policy.js';
import { withRetry } from './retry.js';

const escrowAbi = artifacts.PayeeSureEscrow.abi;

/**
 * @param {object} cfg
 * @param {import('viem').PublicClient} cfg.publicClient
 * @param {import('viem').WalletClient} cfg.walletClient   agent's wallet
 * @param {`0x${string}`} cfg.escrow
 * @param {bigint} cfg.sessionId
 * @param {{payees: {payeeId:number|string, name:string, maxAmount?:string|number}[]}} cfg.book
 * @param {import('./ledger.js').Ledger} cfg.ledger
 * @param {(event:object)=>void} [cfg.log]
 * @param {object} [cfg.retry]               options for withRetry
 * @param {number} [cfg.receiptTimeoutMs]
 * @param {boolean} [cfg.unsafeSkipPolicy]   DEMO ONLY: skip off-chain policy to show the contract still refuses
 * @param {bigint[]} [cfg.only]              restrict to these invoice ids
 */
export function createAgent(cfg) {
  const { publicClient, walletClient, escrow, sessionId, book, ledger } = cfg;
  const log = cfg.log ?? (() => {});
  const retryOpts = {
    ...cfg.retry,
    onRetry: (i) => log({ type: 'retry', attempt: i.attempt, delayMs: i.delayMs, error: i.error?.shortMessage ?? String(i.error?.message ?? i.error) }),
  };
  const receiptTimeoutMs = cfg.receiptTimeoutMs ?? 120_000;
  const bookById = new Map((book?.payees ?? []).map((p) => [BigInt(p.payeeId), p]));
  const read = (functionName, args = []) =>
    withRetry(() => publicClient.readContract({ address: escrow, abi: escrowAbi, functionName, args }), retryOpts);

  async function snapshot() {
    const [session, count, block] = await Promise.all([
      read('getSession', [sessionId]),
      read('invoiceCount'),
      withRetry(() => publicClient.getBlock(), retryOpts),
    ]);
    return { session, count, now: block.timestamp };
  }

  /** Re-checks chain state for an invoice the ledger says is pending. */
  async function reconcile(id, entry) {
    if (entry?.txHash) {
      const receipt = await publicClient.getTransactionReceipt({ hash: entry.txHash }).catch(() => null);
      if (receipt?.status === 'success') return ledger.set(id, { state: 'paid', blockNumber: String(receipt.blockNumber) });
      if (receipt?.status === 'reverted') ledger.set(id, { state: 'failed', error: 'receipt reverted' });
    }
    const inv = await read('getInvoice', [id]);
    if (STATUS[inv.status] !== 'Open') {
      // "ours" only if this agent had started submitting for this invoice and the session owner is the payer
      const ours = !!entry && ['submitting', 'pending'].includes(entry.state) && inv.payer?.toLowerCase() === cfg.ownerHint?.toLowerCase();
      return ledger.set(id, { state: ours ? 'paid' : 'closed', chainStatus: STATUS[inv.status] });
    }
    return null;
  }

  async function payOne(id, expectedName) {
    const account = walletClient.account;
    // 1. simulate: a revert here is a permanent decision, never retried
    let request;
    try {
      ({ request } = await withRetry(
        () => publicClient.simulateContract({ address: escrow, abi: escrowAbi, functionName: 'payAsAgent', args: [sessionId, id, expectedName], account }),
        retryOpts,
      ));
    } catch (err) {
      const rev = revertInfo(err);
      if (rev) {
        ledger.set(id, { state: 'refused-onchain', error: rev.name, errorArgs: rev.args });
        return { ok: false, refusedOnChain: rev };
      }
      throw err;
    }
    ledger.set(id, { state: 'submitting', expectedName });
    // 2. send, with idempotency: on retry, first check whether a previous attempt already landed
    const hash = await withRetry(async (attempt) => {
      if (attempt > 0) {
        const done = await reconcile(id, ledger.get(id));
        if (done?.state === 'paid' || done?.state === 'closed') return done.txHash ?? null;
      }
      return walletClient.writeContract(request);
    }, retryOpts);
    if (!hash) return { ok: true, txHash: ledger.get(id)?.txHash, deduped: true };
    ledger.set(id, { state: 'pending', txHash: hash, expectedName });
    // 3. wait for the async confirmation; retry on timeouts / RPC hiccups
    const receipt = await withRetry(() => publicClient.waitForTransactionReceipt({ hash, timeout: receiptTimeoutMs }), retryOpts);
    if (receipt.status !== 'success') {
      ledger.set(id, { state: 'failed', error: 'receipt reverted' });
      return { ok: false, txHash: hash, reverted: true };
    }
    ledger.set(id, { state: 'paid', blockNumber: String(receipt.blockNumber) });
    return { ok: true, txHash: hash };
  }

  async function runOnce() {
    const { session, count, now } = await snapshot();
    cfg.ownerHint = session.owner;
    const results = [];
    if (session.agent.toLowerCase() !== walletClient.account.address.toLowerCase()) {
      throw new Error(`session ${sessionId} belongs to agent ${session.agent}, not this key (${walletClient.account.address})`);
    }
    let spent = session.spent;
    for (let id = 1n; id <= count; id++) {
      if (cfg.only && !cfg.only.includes(id)) continue;
      if (ledger.isFinal(id)) continue;
      const prior = ledger.get(id);
      if (prior?.state === 'pending' || prior?.state === 'submitting') {
        const r = await reconcile(id, prior);
        if (r?.state === 'paid' || r?.state === 'closed') continue;
      }
      const inv = await read('getInvoice', [id]);
      const bookEntry = bookById.get(inv.payeeId);
      const cop = bookEntry ? Number(await read('preview', [id, bookEntry.name])) : undefined;
      const decision = cfg.unsafeSkipPolicy && STATUS[inv.status] === 'Open'
        ? { pay: true, reason: 'UNSAFE-policy-skipped-for-demo' }
        : decide({ invoice: inv, session: { ...session, spent }, bookEntry, cop, now });

      const base = { invoiceId: String(id), payeeId: String(inv.payeeId), amount: formatUsd8(inv.amount), cop: cop === undefined ? null : COP[cop] };
      if (!decision.pay) {
        if (decision.final) ledger.set(id, { state: 'closed', reason: decision.reason });
        else if (prior?.reason !== decision.reason) ledger.set(id, { state: 'skipped', reason: decision.reason });
        log({ type: 'decision', action: 'skip', reason: decision.reason, ...base });
        results.push({ ...base, action: 'skip', reason: decision.reason });
        continue;
      }
      log({ type: 'decision', action: 'pay', reason: decision.reason, ...base });
      const name = bookEntry?.name ?? '';
      const r = await payOne(id, name);
      if (r.ok) spent += inv.amount;
      log({ type: 'payment', ...base, ...r, refusedOnChain: r.refusedOnChain ?? undefined });
      results.push({ ...base, action: r.ok ? 'paid' : 'refused', ...r });
    }
    return { sessionId: String(sessionId), results };
  }

  return { runOnce, snapshot };
}
