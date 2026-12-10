// Pure decision logic for the AP agent. The agent never derives the expected payee name from
// invoice content (which is untrusted and may contain prompt-injection text); it uses only the
// human-approved payee book. The contract enforces the same limits again on-chain.

export const COP = ['Unregistered', 'Match', 'CloseMatch', 'NoMatch', 'AddressMismatch'];
export const STATUS = ['None', 'Open', 'Paid', 'Released', 'Cancelled', 'Recalled'];

/**
 * @param {object} p
 * @param {{payeeId:bigint, amount:bigint, expiresAt:bigint, status:number}} p.invoice
 * @param {{owner:string, payeeId:bigint, budget:bigint, spent:bigint, perPaymentMax:bigint, expiresAt:bigint, revoked:boolean}} p.session
 * @param {{payeeId:number|string, name:string, maxAmount?:string|number}|undefined} p.bookEntry
 * @param {number|undefined} p.cop  CoP result for bookEntry.name (undefined if no book entry)
 * @param {bigint} p.now  chain timestamp (seconds)
 * @returns {{pay:boolean, reason:string, final?:boolean}}
 */
export function decide({ invoice, session, bookEntry, cop, now }) {
  if (STATUS[invoice.status] !== 'Open') return { pay: false, reason: `invoice-${STATUS[invoice.status]?.toLowerCase() ?? 'unknown'}`, final: true };
  if (now >= invoice.expiresAt) return { pay: false, reason: 'invoice-expired', final: true };
  if (session.revoked) return { pay: false, reason: 'session-revoked' };
  if (now >= session.expiresAt) return { pay: false, reason: 'session-expired' };
  if (!bookEntry) return { pay: false, reason: 'payee-not-in-approved-book' };
  if (session.payeeId !== 0n && session.payeeId !== invoice.payeeId) return { pay: false, reason: 'payee-not-allowed-by-session' };
  if (cop !== 1) return { pay: false, reason: `cop-${(COP[cop] ?? 'unknown').toLowerCase()}` };
  if (invoice.amount > session.perPaymentMax) return { pay: false, reason: 'over-per-payment-cap' };
  if (session.spent + invoice.amount > session.budget) return { pay: false, reason: 'over-session-budget' };
  if (bookEntry.maxAmount !== undefined && invoice.amount > BigInt(bookEntry.maxAmount)) return { pay: false, reason: 'over-book-limit' };
  return { pay: true, reason: 'exact-match-within-limits' };
}

export function formatUsd8(units) {
  const v = BigInt(units);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
