#!/usr/bin/env node
// Copies ABIs (and bytecode, for local deployments) from Foundry's out/ into agent/abi/.
// Run `forge build` in the repo root first.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', '..', 'out');
const dest = join(here, '..', 'abi');
mkdirSync(dest, { recursive: true });

const contracts = [
  ['PayeeRegistry.sol', 'PayeeRegistry'],
  ['PayeeSureEscrow.sol', 'PayeeSureEscrow'],
  ['PayeeIdentityView.sol', 'PayeeIdentityView'],
  ['MockUSD8.sol', 'MockUSD8'],
];
for (const [file, name] of contracts) {
  const art = JSON.parse(readFileSync(join(out, file, `${name}.json`), 'utf8'));
  writeFileSync(join(dest, `${name}.json`), JSON.stringify({ abi: art.abi, bytecode: art.bytecode.object }, null, 1) + '\n');
  console.log(`exported ${name}`);
}
