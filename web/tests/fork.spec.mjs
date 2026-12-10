// Opt-in: PAYEESURE_FORK=1 with an Aevum fork on :8546 seeded via `npm run seed:fork`.
import { test, expect } from '@playwright/test';
const SHOTS = process.env.SHOTS_DIR ?? '/workspace/money/hackathons/qday-aevum/media/m3-screenshots';
test.skip(!process.env.PAYEESURE_FORK, 'set PAYEESURE_FORK=1 to run against the Aevum fork');

test('fork: pay an invoice in real tUSD8 on a fork of Aevum testnet', async ({ page }) => {
  await page.goto('/pay?invoice=1&network=fork');
  await page.getByTestId('role-select').selectOption('payer');
  await page.getByTestId('payee-name').fill('Acme Ltd');
  await expect(page.getByTestId('cop-banner')).toHaveAttribute('data-cop', 'Match', { timeout: 30_000 });
  await page.getByTestId('pay-submit').click();
  await expect(page.getByTestId('paid-banner')).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: `${SHOTS}/20-fork-paid.png`, fullPage: true });
  await page.goto('/identity?payee=1&network=fork');
  await expect(page.getByTestId('id-registry')).toContainText('eip155:44005:0x');
});
