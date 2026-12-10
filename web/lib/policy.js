// Same decision rules as agent/src/policy.js (the Node AP agent), for the in-browser agent pass.
export function decide({ invoice, session, bookName, cop, now }) {
  if (invoice.status !== 1) return { pay: false, reason: 'invoice not open' };
  if (now >= invoice.expiresAt) return { pay: false, reason: 'invoice expired' };
  if (session.revoked) return { pay: false, reason: 'session revoked' };
  if (now >= session.expiresAt) return { pay: false, reason: 'session expired' };
  if (!bookName) return { pay: false, reason: 'payee not in approved book' };
  if (session.payeeId !== 0n && session.payeeId !== invoice.payeeId) return { pay: false, reason: 'payee not allowed by session' };
  if (cop !== 1) return { pay: false, reason: `name check: ${['unregistered', 'match', 'close match', 'no match', 'address mismatch'][cop]}` };
  if (invoice.amount > session.perPaymentMax) return { pay: false, reason: 'over per-payment cap' };
  if (session.spent + invoice.amount > session.budget) return { pay: false, reason: 'over session budget' };
  return { pay: true, reason: 'exact match, within limits' };
}
