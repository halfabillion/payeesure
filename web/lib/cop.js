// Confirmation of Payee outcomes, in plain language (modelled on UK CoP wording).
export const COP = ['Unregistered', 'Match', 'CloseMatch', 'NoMatch', 'AddressMismatch'];
export const COP_INFO = {
  Match: { tone: 'good', title: 'Match', body: 'The name and payout address match the registered payee. Safe to pay.' },
  CloseMatch: { tone: 'warn', title: 'Close match', body: 'The name is similar but not exact. Check with the payee before paying.' },
  NoMatch: { tone: 'bad', title: 'No match — do not pay', body: 'The name you entered does not match the registered payee. This is how invoice fraud starts.' },
  AddressMismatch: { tone: 'bad', title: 'Address mismatch — do not pay', body: 'The payout address is not the one registered for this payee (it may have been changed after the invoice was issued).' },
  Unregistered: { tone: 'muted', title: 'Payee not registered', body: 'No active payee with this id. Only pay if you can verify the address another way.' },
};
export const ERRORS = {
  CopFailed: 'Blocked by Confirmation of Payee — no tUSD8 moved.',
  CloseMatchNotAcknowledged: 'Close match needs your explicit acknowledgement.',
  NameTaken: 'That name (ignoring case, spaces and punctuation) is already registered.',
  NameLength: 'Names must be 2–64 characters and contain letters or digits.',
  NotPayeeOwner: 'Only the payee owner can do this.',
  NotOpen: 'This invoice is no longer open.',
  Expired: 'This invoice has expired.',
  CoolingOffActive: 'Still in the cooling-off window.',
  CoolingOffOver: 'The cooling-off window has ended — it can no longer be recalled.',
  NotPayer: 'Only the payer can recall this payment.',
  NotAgent: 'This wallet is not the session agent.',
  SessionInactive: 'The session is revoked or expired.',
  OverPerPaymentCap: 'Above the session per-payment cap.',
  OverBudget: 'Above the remaining session budget.',
  PayeeNotAllowed: 'This session may not pay that payee.',
  NotSessionOwner: 'Only the session owner can revoke it.',
  ChangeNotReady: 'Payout change is still time-locked.',
  BadExpiry: 'Expiry must be in the future.',
  ZeroAmount: 'Amount must be above zero.',
  InactivePayee: 'Unknown or inactive payee.',
  TransferFailed: 'Token transfer failed — check your tUSD8 balance and allowance.',
};
