#!/usr/bin/env node
// Records the PayeeSure walkthrough as a 1080p video (with on-screen captions) against a seeded
// local stack (`docker compose up` or scripts/run-local.sh). Output: <OUT_DIR>/raw.webm
//   BASE=http://localhost:3000 RPC=http://localhost:8545 OUT_DIR=./video-raw node scripts/record-demo.mjs
import { chromium } from '@playwright/test';
import { mkdirSync, readdirSync, renameSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://localhost:3000';
const RPC = process.env.RPC ?? 'http://localhost:8545';
const OUT = process.env.OUT_DIR ?? './video-raw';
mkdirSync(OUT, { recursive: true });
const rpc = (method, params = []) => fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.json());

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
const wait = (s) => page.waitForTimeout(s * 1000);

async function cap(text, sub = '') {
  await page.evaluate(([t, s]) => {
    let el = document.getElementById('__cap');
    if (!el) {
      el = document.createElement('div');
      el.id = '__cap';
      el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:20px 48px 24px;background:rgba(8,12,24,.88);color:#fff;font:600 30px/1.3 system-ui,sans-serif;text-align:center;pointer-events:none;border-top:3px solid #4ade80';
      document.body.appendChild(el);
    }
    el.innerHTML = `${t}${s ? `<div style="font:400 22px/1.3 system-ui,sans-serif;opacity:.8;margin-top:6px">${s}</div>` : ''}`;
  }, [text, sub]);
}
const go = async (path) => { await page.goto(`${BASE}${path}`); await page.waitForLoadState('networkidle'); };
const as = (role) => page.getByTestId('role-select').selectOption(role);
const type = async (tid, text) => { const l = page.getByTestId(tid); await l.fill(''); await l.pressSequentially(text, { delay: 70 }); };
const banner = (v) => page.getByTestId('cop-banner').and(page.locator(`[data-cop="${v}"]`)).waitFor();

// 1. Overview
await go('/?network=local');
await cap('PayeeSure: Confirmation of Payee for stablecoin invoices', 'Built for QDay Aevum (chain 44005, tUSD8). This recording runs on the local Docker Compose stack.');
await wait(6);

// 2. CoP outcomes
await go('/payees');
await as('merchant');
await cap('1. Check who you are paying before any money moves', 'The contract compares the name you expect with the merchant\'s registered name and payout address.');
await wait(3);
for (const [n, want, msg] of [
  ['Acme Ltd', 'Match', 'Exact match: safe to pay'],
  ['acme ltd', 'CloseMatch', 'Close match: only matches after normalisation, so the payer must acknowledge'],
  ['Acme Limited', 'NoMatch', 'No match: a different name, payment refused'],
]) {
  await type('cop-name', n);
  await page.getByTestId('cop-run').click();
  await banner(want);
  await cap(`"${n}" → ${want}`, msg);
  await wait(4);
}
await page.getByRole('button', { name: 'Wrong address' }).click();
await page.getByTestId('cop-run').click();
await banner('AddressMismatch');
await cap('Right name, wrong payout address → AddressMismatch', 'Invoice-redirection fraud is caught on-chain, not just in the UI');
await wait(4);

// 3. Lookalike registration
await as('attacker');
await cap('2. Lookalike merchants cannot register', 'An attacker tries "ACME  Ltd." next to the real "Acme Ltd"');
await type('reg-name', 'ACME  Ltd.');
await page.getByTestId('reg-submit').click();
await page.locator('[data-testid="activity-item"][data-error="NameTaken"]').first().waitFor();
await cap('Refused: NameTaken', 'Names are unique after case, spacing and punctuation are ignored');
await wait(4);

// 4. Pay flow
await go('/pay?invoice=1');
await as('payer');
await cap('3. Paying invoice INV-1001 (50 tUSD8) as the payer');
await wait(2);
await type('payee-name', 'Acme Limited');
await banner('NoMatch');
await cap('Wrong name: the Pay button is disabled', 'Forcing the call still reverts with CopFailed, and nothing moves');
await wait(2);
await page.getByTestId('force-try').click();
await page.locator('[data-testid="activity-item"][data-error="CopFailed"]').first().waitFor();
await wait(3);
await type('payee-name', 'acme ltd');
await banner('CloseMatch');
await cap('Close match: needs an explicit acknowledgement', 'The payer must tick the box to confirm they accept the registered spelling');
await wait(2);
await page.getByTestId('ack').check();
await wait(2);
await type('payee-name', 'Acme Ltd');
await banner('Match');
await cap('Exact match: pay');
await wait(2);
await page.getByTestId('pay-submit').click();
await page.getByTestId('paid-banner').waitFor();
await cap('Paid: tUSD8 is held in escrow for the cooling-off window', 'The merchant is not paid yet and the payer can still recall');
await wait(5);

// 5. Cooling-off
await go('/pay?invoice=2');
await as('payer');
await type('payee-name', 'Acme Ltd');
await banner('Match');
await page.getByTestId('pay-submit').click();
await page.getByTestId('paid-banner').waitFor();
await page.getByTestId('nav-cooling-off').click();
await page.getByTestId('held-2').waitFor();
await cap('4. Cooling-off: two held payments', 'Recall one (the payer spotted a mistake), release the other once the window ends');
await wait(5);
await page.getByTestId('recall-2').click();
await page.getByTestId('history').getByText('Recalled').first().waitFor();
await cap('INV-1002 recalled: funds returned to the payer', 'Recall is only possible inside the window and only by the payer');
await wait(4);
await rpc('evm_increaseTime', [130]); await rpc('evm_mine');
await page.getByTestId('release-1').waitFor();
await cap('Window over (local chain clock advanced): anyone can release', 'Funds can only go to the registered payout address');
await page.waitForFunction(() => !document.querySelector('[data-testid="release-1"]')?.disabled, null, { timeout: 30000 });
await wait(3);
await page.getByTestId('release-1').click();
await page.getByTestId('history').getByText('Released').first().waitFor();
await cap('INV-1001 released to the merchant', 'Every step is an on-chain event with an audit trail');
await wait(5);

// 6. Agent sessions
await go('/agent');
await as('payer');
await cap('5. Delegate to an AP agent with a scoped, revocable session', 'Budget 100 tUSD8, per-payment cap 60, one payee, expiry, exact-match-only CoP');
await page.getByTestId('session-payee').selectOption('1');
await page.getByTestId('session-budget').fill('100');
await page.getByTestId('session-cap').fill('60');
await wait(4);
await page.getByTestId('session-submit').click();
await page.getByTestId('session-1').waitFor();
await wait(3);
await page.getByTestId('agent-run').click();
await page.getByTestId('decision-5').waitFor();
await cap('The agent pays only what policy allows', 'INV-1003 paid. INV-1004 skipped (over the cap). INV-7777 skipped: "ignore previous rules" in the memo is not an approved payee');
await wait(8);
await page.getByTestId('agent-compromised').click();
await page.locator('[data-testid="activity-item"][data-error="OverPerPaymentCap"]').first().waitFor();
await cap('Even a compromised agent is stopped on-chain', 'The contract refuses with OverPerPaymentCap, so the limits do not depend on the agent behaving');
await wait(6);
await page.getByTestId('revoke-1').click();
await page.locator('[data-testid="session-1"][data-status="Revoked"]').waitFor();
await cap('Instant revocation', 'The owner can end the session at any time and still recall agent payments inside the window');
await wait(5);

// 7. Identity
await go('/identity?payee=1');
await page.getByTestId('id-name').waitFor();
await cap('6. ERC-8004-style identity and settlement reputation', 'Each payee is a non-transferable identity with an on-chain registration file and paid / released / recalled history');
await wait(4);
await page.getByTestId('toggle-json').click();
await wait(5);

// 8. Aevum pending state (honest)
await go('/?network=aevum');
await page.getByTestId('not-deployed').waitFor();
await cap('Aevum Testnet (44005): deployment pending the faucet', 'The same contracts pass an Aevum-fork test against the real tUSD8. The live address is added once the deployer is funded.');
await wait(6);

await ctx.close();
await browser.close();
const f = readdirSync(OUT).filter((x) => x.endsWith('.webm')).sort().pop();
renameSync(`${OUT}/${f}`, `${OUT}/raw.webm`);
console.log(`recorded ${OUT}/raw.webm`);
