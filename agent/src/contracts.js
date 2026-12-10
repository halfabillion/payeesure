import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BaseError, ContractFunctionRevertedError } from 'viem';

const abiDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'abi');
const load = (n) => JSON.parse(readFileSync(join(abiDir, `${n}.json`), 'utf8'));

export const artifacts = {
  PayeeRegistry: load('PayeeRegistry'),
  PayeeSureEscrow: load('PayeeSureEscrow'),
  PayeeIdentityView: load('PayeeIdentityView'),
  MockUSD8: load('MockUSD8'),
};

export const erc20Abi = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }, { name: 's', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 's', type: 'address' }, { name: 'v', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ name: 't', type: 'address' }, { name: 'v', type: 'uint256' }], outputs: [{ type: 'bool' }] },
];

/** Extracts a readable custom-error name + args from a viem error, or null if not a revert. */
export function revertInfo(err) {
  if (!(err instanceof BaseError)) return null;
  const rev = err.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!rev) return /revert/i.test(err.message) ? { name: 'Reverted', args: [] } : null;
  return { name: rev.data?.errorName ?? rev.reason ?? 'Reverted', args: (rev.data?.args ?? []).map(String) };
}

/**
 * Finds deployed addresses: deployments/<chainId>.json (written by the demo) first,
 * then Foundry's broadcast/Deploy.s.sol/<chainId>/run-latest.json.
 */
export function loadDeployment(repoRoot, chainId) {
  const dj = join(repoRoot, 'deployments', `${chainId}.json`);
  if (existsSync(dj)) return JSON.parse(readFileSync(dj, 'utf8'));
  const bj = join(repoRoot, 'broadcast', 'Deploy.s.sol', String(chainId), 'run-latest.json');
  if (!existsSync(bj)) return null;
  const run = JSON.parse(readFileSync(bj, 'utf8'));
  const out = {};
  for (const tx of run.transactions ?? []) {
    if (tx.transactionType === 'CREATE' && tx.contractName) out[tx.contractName] = tx.contractAddress;
  }
  if (!out.PayeeSureEscrow) return null;
  return { registry: out.PayeeRegistry, escrow: out.PayeeSureEscrow, identity: out.PayeeIdentityView, source: 'forge-broadcast' };
}
