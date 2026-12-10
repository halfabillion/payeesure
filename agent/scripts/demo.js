#!/usr/bin/env node
// Usage:
//   node scripts/demo.js --local                 # fresh anvil required at --rpc (default http://127.0.0.1:8545)
//   node scripts/demo.js --fork                  # anvil --fork-url https://rpc-test.qday.info at --rpc
//   node scripts/demo.js --aevum [--full] [--onchain-reverts]   # live testnet, needs a funded deployer
// --deployment-root DIR reads DIR/broadcast/Deploy.s.sol/<chain>/run-latest.json instead of the repo's (rehearsals).
// Keys: --secrets-dir (default ../../secrets), deployer key: --deployer-key-file. Keys are never printed.
import { parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDemo } from '../src/demo.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const { values: f } = parseArgs({ options: {
  local: { type: 'boolean' }, fork: { type: 'boolean' }, aevum: { type: 'boolean' }, rpc: { type: 'string' },
  'secrets-dir': { type: 'string' }, 'deployer-key-file': { type: 'string' }, deploy: { type: 'boolean' },
  full: { type: 'boolean' }, 'onchain-reverts': { type: 'boolean' }, 'merchant-name': { type: 'string' }, out: { type: 'string' },
  'deployment-root': { type: 'string' },
} });
const mode = f.aevum ? 'aevum' : f.fork ? 'fork' : 'local';
const rpcUrl = f.rpc ?? (mode === 'aevum' ? 'https://rpc-test.qday.info' : 'http://127.0.0.1:8545');
const chainId = mode === 'local' ? 31337 : 44005;
const secretsDir = resolve(f['secrets-dir'] ?? join(repoRoot, '..', 'secrets'));

runDemo({
  rpcUrl, chainId, repoRoot, fork: mode === 'fork', deploy: f.deploy, full: f.full, onchainReverts: f['onchain-reverts'],
  secretsDir: mode === 'aevum' ? secretsDir : join(secretsDir, `demo-${mode}`),
  deployerKeyFile: f['deployer-key-file'] ?? (mode === 'aevum' ? join(secretsDir, 'deployer.key') : undefined),
  merchantName: f['merchant-name'], deploymentRoot: f['deployment-root'] && resolve(f['deployment-root']), outDir: f.out && resolve(f.out),
}).catch((e) => { console.error(`demo failed: ${e.shortMessage ?? e.message}`); process.exit(1); });
