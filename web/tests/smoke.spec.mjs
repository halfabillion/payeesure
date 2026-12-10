// Smoke tests for the PayeeSure web app against a freshly seeded local anvil chain.
// Also captures screenshots for the demo video into SHOTS_DIR.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.SHOTS_DIR ?? '/workspace/money/hackathons/qday-aevum/media/m3-screenshots';
mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};
const rpc = (method, params = []) => fetch('http://127.0.0.1:8545', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.json());

test.describe.configure({ mode: 'serial' });

async function as(page, role) {
  await page.getByTestId('role-select').selectOption(role);
}
const lastActivity = (page) => page.getByTestId('activity-item').first();

test('overview shows the seeded network', async ({ page }) => {
  await page.goto('/?network=local');
  await expect(page.getByTestId('hero')).toBeVisible();
  await expect(page.getByTestId('stats')).toContainText('2');
  await expect(page.getByTestId('stats')).toContainText('Open invoices');
  await expect(page.getByTestId('my-usd8')).not.toHaveText('—');
  await shot(page, '01-overview');
});

test('payee check shows all four outcomes and blocks a lookalike', async ({ page }) => {
  await page.goto('/payees');
  const name = page.getByTestId('cop-name');
  const banner = page.getByTestId('cop-banner');
  await expect(page.getByTestId('cop-address')).not.toHaveValue('');
  for (const [n, want, file] of [['Acme Ltd', 'Match', '02-cop-match'], ['acme ltd', 'CloseMatch', '03-cop-close'], ['Acme Limited', 'NoMatch', '04-cop-nomatch']]) {
    await name.fill(n);
    await page.getByTestId('cop-run').click();
    await expect(banner).toHaveAttribute('data-cop', want);
    await shot(page, file);
  }
  await page.getByRole('button', { name: 'Wrong address' }).click();
  await page.getByTestId('cop-run').click();
  await expect(banner).toHaveAttribute('data-cop', 'AddressMismatch');
  await shot(page, '05-cop-address-mismatch');

  await as(page, 'attacker');
  await page.getByTestId('reg-name').fill('ACME  Ltd.');
  await page.getByTestId('reg-submit').click();
  await expect(lastActivity(page)).toHaveAttribute('data-error', 'NameTaken');
  await shot(page, '06-lookalike-refused');
});

test('pay invoice #1: no match is blocked, close match needs acknowledgement, match pays', async ({ page }) => {
  await page.goto('/pay?invoice=1');
  await as(page, 'payer');
  await expect(page.getByTestId('invoice-status')).toHaveText('Open');
  const input = page.getByTestId('payee-name');
  const pay = page.getByTestId('pay-submit');

  await input.fill('Acme Limited');
  await expect(page.getByTestId('cop-banner')).toHaveAttribute('data-cop', 'NoMatch');
  await expect(pay).toBeDisabled();
  await page.getByTestId('force-try').click();
  await expect(lastActivity(page)).toHaveAttribute('data-error', 'CopFailed');
  await shot(page, '07-pay-nomatch-refused');

  await input.fill('acme ltd');
  await expect(page.getByTestId('cop-banner')).toHaveAttribute('data-cop', 'CloseMatch');
  await expect(pay).toBeDisabled();
  await page.getByTestId('ack').check();
  await expect(pay).toBeEnabled();
  await shot(page, '08-pay-closematch-ack');

  await input.fill('Acme Ltd');
  await expect(page.getByTestId('cop-banner')).toHaveAttribute('data-cop', 'Match');
  await shot(page, '09-pay-match');
  await pay.click();
  await expect(page.getByTestId('paid-banner')).toBeVisible();
  await expect(page.getByTestId('invoice-status')).toHaveText('Held in escrow');
  await shot(page, '10-paid');
});

test('cooling-off: recall one payment, release another after the window', async ({ page }) => {
  await page.goto('/pay?invoice=2');
  await as(page, 'payer');
  await page.getByTestId('payee-name').fill('Acme Ltd');
  await expect(page.getByTestId('cop-banner')).toHaveAttribute('data-cop', 'Match');
  await page.getByTestId('pay-submit').click();
  await expect(page.getByTestId('paid-banner')).toBeVisible();

  await page.getByTestId('nav-cooling-off').click();
  await expect(page.getByTestId('held-1')).toBeVisible();
  await expect(page.getByTestId('held-2')).toBeVisible();
  await shot(page, '11-cooling-off');
  await page.getByTestId('recall-2').click();
  await expect(page.getByTestId('held-2')).toHaveCount(0);
  await expect(page.getByTestId('history')).toContainText('Recalled');

  await rpc('evm_increaseTime', [125]);
  await rpc('evm_mine');
  await expect(page.getByTestId('release-1')).toBeEnabled({ timeout: 20_000 });
  await shot(page, '12-releasable');
  await page.getByTestId('release-1').click();
  await expect(page.getByTestId('history')).toContainText('Released');
  await shot(page, '13-settled');
});

test('agent session: grant, agent pays within limits, compromised agent refused, revoke', async ({ page }) => {
  await page.goto('/agent');
  await as(page, 'payer');
  await page.getByTestId('session-payee').selectOption('1');
  await page.getByTestId('session-budget').fill('100');
  await page.getByTestId('session-cap').fill('60');
  await page.getByTestId('session-submit').click();
  await expect(page.getByTestId('session-1')).toHaveAttribute('data-status', 'Active');
  await shot(page, '14-session-created');

  await page.getByTestId('agent-run').click();
  await expect(page.getByTestId('decision-3')).toHaveAttribute('data-action', 'paid');
  await expect(page.getByTestId('decision-4')).toContainText('over per-payment cap');
  await expect(page.getByTestId('decision-5')).toContainText('payee not in approved book');
  await expect(page.getByTestId('session-1').getByTestId('session-spent')).toContainText('25');
  await shot(page, '15-agent-decisions');

  await page.getByTestId('agent-compromised').click();
  await expect(lastActivity(page)).toHaveAttribute('data-error', 'OverPerPaymentCap');
  await page.getByTestId('revoke-1').click();
  await expect(page.getByTestId('session-1')).toHaveAttribute('data-status', 'Revoked');
  await shot(page, '16-session-revoked');
});

test('identity card shows ERC-8004 registration and settlement reputation', async ({ page }) => {
  await page.goto('/identity?payee=1');
  await expect(page.getByTestId('id-name')).toHaveText('Acme Ltd');
  await expect(page.getByTestId('id-registry')).toContainText('eip155:31337:0x');
  await expect(page.getByTestId('m-paid')).toHaveText('3');
  await expect(page.getByTestId('m-released')).toHaveText('1');
  await expect(page.getByTestId('m-recalled')).toHaveText('1');
  await page.getByTestId('toggle-json').click();
  await expect(page.getByTestId('reg-json')).toContainText('registration-v1');
  await shot(page, '17-identity');
});

test('Aevum network shows the pending-deployment state', async ({ page }) => {
  await page.goto('/?network=aevum');
  await expect(page.getByTestId('not-deployed')).toBeVisible();
  await shot(page, '18-aevum-pending');
  await page.getByTestId('network-select').selectOption('local');
});

test('mobile layout of the pay screen', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto('/pay?invoice=4&network=local');
  await page.getByTestId('payee-name').fill('acme ltd');
  await expect(page.getByTestId('cop-banner')).toHaveAttribute('data-cop', 'CloseMatch');
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, 'mobile pay screen must not overflow horizontally').toBe(390);
  await shot(page, '19-mobile-pay');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS}/19b-mobile-pay-viewport.png` }); // no fullPage
  await ctx.close();
});
