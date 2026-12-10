// Chain + client setup. Private keys are read from files and never logged.
import { readFileSync, statSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createPublicClient, createWalletClient, createTestClient, http, defineChain } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';

export const AEVUM_TESTNET_ID = 44005;
export const TUSD8 = '0x456569838f1d43009A91ebA4263147Afd7233483';

export const aevumTestnet = defineChain({
  id: AEVUM_TESTNET_ID,
  name: 'QDay Aevum Testnet',
  nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc-test.qday.info'], webSocket: ['wss://rpc-test.qday.info'] } },
  blockExplorers: { default: { name: 'QDay Explorer', url: 'https://explorer-test.qday.info' } },
  testnet: true,
});

export function chainFor(chainId, rpcUrl) {
  if (chainId === AEVUM_TESTNET_ID) return { ...aevumTestnet, rpcUrls: { default: { http: [rpcUrl] } } };
  return defineChain({
    id: chainId,
    name: `local-${chainId}`,
    nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
}

export function explorerTx(chainId, hash) {
  return chainId === AEVUM_TESTNET_ID ? `https://explorer-test.qday.info/tx/${hash}` : `local:${hash}`;
}
export function explorerAddress(chainId, addr) {
  return chainId === AEVUM_TESTNET_ID ? `https://explorer-test.qday.info/address/${addr}` : `local:${addr}`;
}

/** Reads a hex private key from a file. Refuses group/world-readable files. */
export function loadAccount(keyFile) {
  const mode = statSync(keyFile).mode & 0o777;
  if (mode & 0o077) throw new Error(`key file ${keyFile} must be chmod 600 (is ${mode.toString(8)})`);
  let hex = readFileSync(keyFile, 'utf8').trim();
  if (!hex.startsWith('0x')) hex = `0x${hex}`;
  return privateKeyToAccount(hex);
}

/** Loads a key file, creating a fresh random key (mode 600) if it does not exist. Returns the account only. */
export function loadOrCreateAccount(keyFile) {
  if (!existsSync(keyFile)) {
    mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
    writeFileSync(keyFile, generatePrivateKey() + '\n', { mode: 0o600 });
  }
  return loadAccount(keyFile);
}

export function makeClients({ rpcUrl, chainId, anvil = chainId !== AEVUM_TESTNET_ID }) {
  const chain = chainFor(chainId, rpcUrl);
  const transport = http(rpcUrl, { retryCount: 2, timeout: 20_000 });
  const pollingInterval = anvil ? 100 : 2_000;
  const publicClient = createPublicClient({ chain, transport, pollingInterval });
  const wallet = (account) => createWalletClient({ account, chain, transport, pollingInterval });
  const testClient = !anvil ? null : createTestClient({ mode: 'anvil', chain, transport });
  return { chain, publicClient, wallet, testClient };
}

export async function assertChain(publicClient, expected) {
  const id = await publicClient.getChainId();
  if (id !== expected) throw new Error(`RPC chain id ${id} does not match expected ${expected}; refusing to continue`);
}
