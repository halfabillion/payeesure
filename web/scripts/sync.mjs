#!/usr/bin/env node
// Copies contract ABIs into the web app and writes public/deployments/aevum.json from the
// deploy record (../deployments/44005.json or ../broadcast/Deploy.s.sol/44005/run-latest.json).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDeployment } from '../../agent/src/contracts.js';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(web, '..');
mkdirSync(join(web, 'src', 'abi'), { recursive: true });
for (const n of ['PayeeRegistry', 'PayeeSureEscrow', 'PayeeIdentityView']) {
  const { abi } = JSON.parse(readFileSync(join(repo, 'agent', 'abi', `${n}.json`), 'utf8'));
  writeFileSync(join(web, 'src', 'abi', `${n}.json`), JSON.stringify({ abi }) + '\n');
}
console.log('ABIs synced');

mkdirSync(join(web, 'public', 'deployments'), { recursive: true });
const dep = loadDeployment(repo, 44005);
const out = join(web, 'public', 'deployments', 'aevum.json');
if (dep) {
  writeFileSync(out, JSON.stringify({
    network: 'aevum', chainId: 44005, rpcUrl: 'https://rpc-test.qday.info', explorer: 'https://explorer-test.qday.info',
    registry: dep.registry, escrow: dep.escrow, identity: dep.identity, token: '0x456569838f1d43009A91ebA4263147Afd7233483',
    burner: false, payees: {}, invoices: {},
  }, null, 2) + '\n');
  console.log('aevum deployment written');
} else if (!existsSync(out)) {
  writeFileSync(out, JSON.stringify({ network: 'aevum', chainId: 44005, rpcUrl: 'https://rpc-test.qday.info', explorer: 'https://explorer-test.qday.info', deployed: false }, null, 2) + '\n');
  console.log('no Aevum deploy record yet — wrote a placeholder');
}
