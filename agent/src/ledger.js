// Idempotency ledger: remembers every payment the agent submitted, keyed by invoice id within a
// scope (chain id + escrow address), so a crash or retry never submits a second payment for the
// same invoice, and a redeployed escrow never inherits stale entries.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export class Ledger {
  /**
   * @param {string|null} path  null = in-memory only
   * @param {string} [scope]    e.g. `${chainId}:${escrow}`; entries are kept separately per scope
   */
  constructor(path, scope = 'default') {
    this.path = path;
    this.scope = scope.toLowerCase();
    this.data = { version: 2, scopes: {} };
    if (path && existsSync(path)) {
      const d = JSON.parse(readFileSync(path, 'utf8'));
      this.data = d.version === 2 ? d : { version: 2, scopes: { legacy: d.invoices ?? {} } };
    }
    this.data.scopes[this.scope] ??= {};
  }

  get invoices() {
    return this.data.scopes[this.scope];
  }

  get(invoiceId) {
    return this.invoices[String(invoiceId)];
  }

  set(invoiceId, patch) {
    const key = String(invoiceId);
    this.invoices[key] = { ...(this.invoices[key] ?? {}), ...patch, updatedAt: new Date().toISOString() };
    this.save();
    return this.invoices[key];
  }

  isFinal(invoiceId) {
    const e = this.get(invoiceId);
    return !!e && ['paid', 'closed'].includes(e.state);
  }

  save() {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n');
    renameSync(tmp, this.path); // atomic replace
  }
}
