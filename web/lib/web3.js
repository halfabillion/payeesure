'use client';
// App-wide chain + wallet context: network choice (local anvil / Aevum fork / Aevum Testnet),
// deploy record, viem clients, burner or injected wallet, live chain clock, and a tx runner
// that simulates first (so refusals cost nothing) and records every action in an activity log.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPublicClient, createWalletClient, custom, defineChain, http, BaseError, ContractFunctionRevertedError } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { BURNERS } from './burners.js';
import { ERRORS } from './cop.js';
import registryAbi from '../src/abi/PayeeRegistry.json';
import escrowAbi from '../src/abi/PayeeSureEscrow.json';
import identityAbi from '../src/abi/PayeeIdentityView.json';

export const ABI = { registry: registryAbi.abi, escrow: escrowAbi.abi, identity: identityAbi.abi };
export const ERC20 = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }, { name: 's', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 's', type: 'address' }, { name: 'v', type: 'uint256' }], outputs: [{ type: 'bool' }] },
];

export const NETWORKS = {
  local: { label: 'Local anvil', short: 'Local', file: 'local.json' },
  fork: { label: 'Aevum fork (local)', short: 'Fork', file: 'fork.json' },
  aevum: { label: 'QDay Aevum Testnet', short: 'Aevum', file: 'aevum.json' },
};

const Ctx = createContext(null);
export const useWeb3 = () => useContext(Ctx);

export function decodeError(err) {
  if (err instanceof BaseError) {
    const rev = err.walk((e) => e instanceof ContractFunctionRevertedError);
    const name = rev?.data?.errorName;
    if (name) return { name, message: ERRORS[name] ?? name, args: rev.data.args?.map(String) ?? [] };
    if (/User rejected|denied/i.test(err.message)) return { name: 'Rejected', message: 'You rejected the request in your wallet.' };
    return { name: 'Error', message: err.shortMessage ?? err.message };
  }
  return { name: 'Error', message: String(err?.message ?? err) };
}

export function Web3Provider({ children }) {
  const [networkKey, setNetworkKey] = useState(null);
  const [dep, setDep] = useState(null);
  const [mode, setMode] = useState('burner');
  const [role, setRole] = useState('payer');
  const [injectedAccount, setInjectedAccount] = useState(null);
  const [clock, setClock] = useState({ block: 0n, now: 0n, ok: false });
  const [activity, setActivity] = useState([]);
  const [tick, setTick] = useState(0);
  const idRef = useRef(0);

  // initial network: ?network= → localStorage → local
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('network');
    const saved = window.localStorage.getItem('ps.network');
    setNetworkKey(NETWORKS[q] ? q : NETWORKS[saved] ? saved : 'local');
    const r = window.localStorage.getItem('ps.role');
    if (r && BURNERS[r]) setRole(r);
  }, []);

  useEffect(() => {
    if (!networkKey) return;
    window.localStorage.setItem('ps.network', networkKey);
    setDep(null);
    fetch(`/deployments/${NETWORKS[networkKey].file}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { deployed: false }))
      .then((d) => setDep({ deployed: d.deployed !== false && !!d.escrow, ...d }))
      .catch(() => setDep({ deployed: false }));
    if (networkKey === 'aevum') setMode('injected');
  }, [networkKey]);

  useEffect(() => { window.localStorage.setItem('ps.role', role); }, [role]);

  const chain = useMemo(() => {
    if (!dep?.chainId) return null;
    return defineChain({
      id: dep.chainId, name: NETWORKS[networkKey]?.label ?? 'chain',
      nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
      rpcUrls: { default: { http: [dep.rpcUrl] } },
      blockExplorers: dep.explorer ? { default: { name: 'Explorer', url: dep.explorer } } : undefined,
    });
  }, [dep, networkKey]);

  const publicClient = useMemo(() => (chain ? createPublicClient({ chain, transport: http(dep.rpcUrl), pollingInterval: 1000 }) : null), [chain, dep]);

  const burnerAccount = useMemo(() => (dep?.burner ? privateKeyToAccount(BURNERS[role].key) : null), [dep, role]);
  const account = mode === 'burner' ? burnerAccount : injectedAccount ? { address: injectedAccount, type: 'json-rpc' } : null;
  const walletClient = useMemo(() => {
    if (!chain || !account) return null;
    if (mode === 'burner') return createWalletClient({ account: burnerAccount, chain, transport: http(dep.rpcUrl) });
    if (typeof window !== 'undefined' && window.ethereum) return createWalletClient({ account: injectedAccount, chain, transport: custom(window.ethereum) });
    return null;
  }, [chain, account, mode, burnerAccount, injectedAccount, dep]);

  const connectInjected = useCallback(async () => {
    if (!window.ethereum) throw new Error('No browser wallet found. Install MetaMask or use the burner wallet on a local chain.');
    const [addr] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const hex = `0x${dep.chainId.toString(16)}`;
    try {
      await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
    } catch {
      await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{
        chainId: hex, chainName: NETWORKS[networkKey].label, rpcUrls: [dep.rpcUrl],
        nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 }, blockExplorerUrls: dep.explorer ? [dep.explorer] : undefined }] });
    }
    setInjectedAccount(addr);
    setMode('injected');
  }, [dep, networkKey]);

  // live chain clock (block number + timestamp) drives countdowns and re-reads
  useEffect(() => {
    if (!publicClient) return;
    let stop = false;
    const poll = async () => {
      try {
        const b = await publicClient.getBlock();
        if (!stop) setClock((c) => (c.block === b.number && c.ok ? c : { block: b.number, now: b.timestamp, ok: true, observedAt: Date.now() }));
      } catch {
        if (!stop) setClock((c) => ({ ...c, ok: false }));
      }
    };
    poll();
    const t = setInterval(poll, 1500);
    return () => { stop = true; clearInterval(t); };
  }, [publicClient]);

  // wall-clock estimate between blocks (local chains only mine on demand)
  const [wall, setWall] = useState(0);
  useEffect(() => { const t = setInterval(() => setWall((w) => w + 1), 1000); return () => clearInterval(t); }, []);

  const log = useCallback((entry) => {
    const id = ++idRef.current;
    setActivity((a) => [{ id, at: new Date().toLocaleTimeString('en-GB'), ...entry }, ...a].slice(0, 30));
    return id;
  }, []);
  const patchLog = useCallback((id, patch) => setActivity((a) => a.map((e) => (e.id === id ? { ...e, ...patch } : e))), []);

  /** Simulate, then send, then wait. Returns { ok, hash, result } or { ok:false, error }. */
  const runTx = useCallback(async (label, call, { simulateOnly = false, as } = {}) => {
    const acct = as ?? account;
    const id = log({ label, state: 'pending' });
    try {
      if (!acct) throw new Error('Connect a wallet first.');
      const { request, result } = await publicClient.simulateContract({ account: as ?? (mode === 'burner' ? burnerAccount : injectedAccount), ...call });
      if (simulateOnly) {
        patchLog(id, { state: 'ok', note: 'simulation passed' });
        return { ok: true, result };
      }
      const wc = as ? createWalletClient({ account: as, chain, transport: http(dep.rpcUrl) }) : walletClient;
      const hash = await wc.writeContract(request);
      patchLog(id, { hash });
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== 'success') throw new Error('Transaction reverted');
      patchLog(id, { state: 'ok' });
      setTick((t) => t + 1);
      return { ok: true, hash, result };
    } catch (err) {
      const e = decodeError(err);
      patchLog(id, { state: e.name === 'Error' || e.name === 'Rejected' ? 'error' : 'refused', note: e.message, error: e.name });
      return { ok: false, error: e };
    }
  }, [account, burnerAccount, injectedAccount, mode, publicClient, walletClient, chain, dep, log, patchLog]);

  const explorerTx = (h) => (dep?.explorer ? `${dep.explorer}/tx/${h}` : null);
  const explorerAddr = (a) => (dep?.explorer ? `${dep.explorer}/address/${a}` : null);

  const value = {
    networkKey, setNetworkKey, dep, chain, publicClient, walletClient, account, mode, setMode, role, setRole,
    connectInjected, clock, wall,
    // estimated chain time between blocks (local chains only mine when a tx arrives)
    chainNow: clock.ok ? clock.now + BigInt(Math.floor((Date.now() - (clock.observedAt ?? Date.now())) / 1000)) : clock.now, activity, runTx, refresh: () => setTick((t) => t + 1), tick, explorerTx, explorerAddr,
    burnerAccountFor: (r) => (dep?.burner ? privateKeyToAccount(BURNERS[r].key) : null),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Re-runs `fn` whenever the block, the network or a tx changes. */
export function useChainData(fn, deps = []) {
  const { publicClient, dep, clock, tick } = useWeb3();
  const [state, setState] = useState({ data: undefined, error: null, loading: true });
  useEffect(() => {
    if (!publicClient || !dep?.deployed) return;
    let live = true;
    fn(publicClient, dep).then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState((s) => ({ ...s, error, loading: false })));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicClient, dep, clock.block, tick, ...deps]);
  return state;
}
